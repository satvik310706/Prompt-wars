import type { Express, NextFunction, Request, Response } from 'express';
import { CoordinatorAgent } from '../../agents/coordinatorAgent';
import { LLMOrchestrator } from '../../services/ai/llmOrchestrator';
import {
  buildDeterministicRagAnswer,
  buildLiveRagCorpus,
  evaluateRagGuardrails,
  retrieveRagChunks,
  toRagSourceRefs,
} from '../../services/ai/ragEngine';
import { searchLocations } from '../../services/locationService';
import { logger } from '../../services/loggingService';
import { AIProviderName, SwarmStateSnapshot } from '../../shared/types';
import { extractOperator, isWriteAuthorized, WriteRoleGuard } from '../rbac';
import { AnchorLocationSchema, ChatQuerySchema, RotationTestSchema, TickSchema } from '../schemas';

interface OperationsRouteDeps {
  app: Express;
  coordinator: CoordinatorAgent;
  llm: LLMOrchestrator;
  guardWriteRole: WriteRoleGuard;
  withDbSnapshot: (snapshot: SwarmStateSnapshot) => SwarmStateSnapshot;
  broadcastState: (snapshot: SwarmStateSnapshot) => Promise<SwarmStateSnapshot>;
}

/**
 * Registers fleet simulation, weather sync, location anchoring, AI rotation probes, and live RAG Copilot routes.
 */
export function registerOperationsRoutes({
  app,
  coordinator,
  llm,
  guardWriteRole,
  withDbSnapshot,
  broadcastState,
}: OperationsRouteDeps): void {
  app.post('/api/simulation/tick', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await guardWriteRole(req, res, 'simulation');
      if (!actor) return;
      const parsed = TickSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid tick step (must be 1..60 minutes)' });
        return;
      }
      const snapshot = await broadcastState(coordinator.advanceTick(parsed.data.minutesStep));
      res.json({ snapshot });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/simulation/weather-sync', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await guardWriteRole(req, res, 'weather-sync');
      if (!actor) return;
      const result = await coordinator.syncLiveWeather();
      const snapshot = await broadcastState(result.snapshot);
      res.json({ source: result.source, liveCount: result.liveCount, snapshot });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/location/search', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = String(req.query.q ?? '').trim();
      if (q.length < 2 || q.length > 80) {
        res.status(400).json({ error: 'Search query must be 2 to 80 characters' });
        return;
      }
      const results = await searchLocations(q);
      res.json({ results });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/location/anchor', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await guardWriteRole(req, res, 'location-anchor');
      if (!actor) return;
      const parsed = AnchorLocationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid location coordinates or region name' });
        return;
      }
      const { lat, lng, regionName, mode } = parsed.data;
      const result = await coordinator.anchorToLocation(lat, lng, regionName, mode);
      const snapshot = await broadcastState(result.snapshot);
      res.json({ source: result.source, liveCount: result.liveCount, snapshot });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/providers/test-rotation', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await guardWriteRole(req, res, 'provider-rotation');
      if (!actor) return;
      const parsed = RotationTestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid rotation test payload' });
        return;
      }

      const { simulateSkipProviders, samplePrompt } = parsed.data;
      const result = await llm.extractTriageIntent(
        samplePrompt,
        () => ({
          targetZoneId: 'zone-harbor',
          urgency: 'CRITICAL',
          coldChainRequired: true,
          headcount: 80,
          items: [
            { category: 'insulin_cold_chain', quantity: 40 },
            { category: 'potable_water', quantity: 100 },
          ],
          clarifyingQuestions: [],
          reasoning: 'Deterministic safety fallback verified.',
        }),
        { forceSkipProviders: simulateSkipProviders, timeoutMs: 10000 }
      );

      res.json({
        providerUsed: result.providerUsed,
        rotationTrace: result.rotationTrace,
        extraction: result.extraction,
        providers: llm.getHealthSnapshot().map(({ lastError: _lastError, ...safe }) => safe),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/chat', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = ChatQuerySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid chat request payload',
          details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
        return;
      }

      const startedAt = Date.now();
      const actor = extractOperator(req);
      const { question, currentPage, history, forceSkipProviders } = parsed.data;
      const snapshot = withDbSnapshot(coordinator.getSnapshot());
      const corpus = buildLiveRagCorpus(snapshot);
      const retrievedChunks = retrieveRagChunks(corpus, question, currentPage, 6);

      const guardrail = evaluateRagGuardrails(question, retrievedChunks, snapshot);
      if (!guardrail.allowed && guardrail.guardResponse) {
        if (isWriteAuthorized(actor.role)) {
          coordinator.recordAudit({
            actorRole: actor.role,
            actorName: actor.name,
            action: 'CHAT_GUARDRAIL_BLOCKED',
            entityType: 'RBAC',
            entityId: guardrail.reason ?? 'guardrail',
            summary: `Blocked unsafe or out-of-scope chat query (${guardrail.reason})`,
          });
          await broadcastState(coordinator.getSnapshot());
        } else {
          logger.warn('RagCopilot', 'Blocked unsafe/out-of-scope read-only chat query', {
            reason: guardrail.reason,
            actorRole: actor.role,
          });
        }
        res.json({
          answer: guardrail.guardResponse.answer,
          citations: guardrail.guardResponse.citations,
          retrievedSources: toRagSourceRefs(retrievedChunks.slice(0, 2)),
          suggestedFollowUps: guardrail.guardResponse.suggestedFollowUps,
          recommendedPage: guardrail.guardResponse.recommendedPage,
          providerUsed: 'deterministic',
          guardrailTriggered: guardrail.reason,
          latencyMs: Math.max(1, Date.now() - startedAt),
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const ragOutput = await llm.answerRagQuestion(
        {
          question,
          currentPage,
          history,
          chunks: retrievedChunks,
          deterministicFallback: () => buildDeterministicRagAnswer(question, retrievedChunks, snapshot),
        },
        { forceSkipProviders: forceSkipProviders as AIProviderName[] | undefined }
      );

      if (isWriteAuthorized(actor.role)) {
        coordinator.recordAudit({
          actorRole: actor.role,
          actorName: actor.name,
          action: 'CHAT_RAG_QUERY',
          entityType: 'PROVIDER',
          entityId: ragOutput.providerUsed,
          summary: `RAG query via ${ragOutput.providerUsed} (${retrievedChunks.length} live docs indexed)`,
        });
        await broadcastState(coordinator.getSnapshot());
      }

      res.json({
        answer: ragOutput.result.answer,
        citations: ragOutput.result.citations,
        retrievedSources: toRagSourceRefs(retrievedChunks),
        suggestedFollowUps: ragOutput.result.suggestedFollowUps,
        recommendedPage: ragOutput.result.recommendedPage ?? null,
        providerUsed: ragOutput.providerUsed,
        latencyMs: Math.max(1, Date.now() - startedAt),
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      next(err);
    }
  });
}
