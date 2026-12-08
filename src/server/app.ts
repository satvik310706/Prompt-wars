import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ConflictError, CoordinatorAgent, NotFoundError } from '../agents/coordinatorAgent';
import { calculateDemandEstimate } from '../agents/inventoryAgent';
import { LLMOrchestrator, ValidSupplyCategorySchema } from '../services/ai/llmOrchestrator';
import {
  buildDeterministicRagAnswer,
  buildLiveRagCorpus,
  evaluateRagGuardrails,
  retrieveRagChunks,
  toRagSourceRefs,
} from '../services/ai/ragEngine';
import { searchLocations } from '../services/locationService';
import { logger } from '../services/loggingService';
import { AIProviderName, OperatorRole, SwarmStateSnapshot } from '../shared/types';
import { HybridStateRepository } from './repository';

const ValidOperatorRoleSchema = z.enum([
  'SUPER_ADMIN',
  'EMERGENCY_COORDINATOR',
  'LOGISTICS_MANAGER',
  'VIEWER',
]);

const CreateOrderSchema = z.object({
  rawPrompt: z.string().trim().min(3, 'Please describe the relief request').max(1200),
  requesterName: z.string().trim().min(1).max(80).optional(),
  targetZoneId: z.string().trim().min(1).max(64).optional(),
  headcount: z.number().int().min(1).max(50000).optional(),
  urgencyOverride: z.enum(['CRITICAL', 'HIGH', 'MODERATE', 'LOW']).optional(),
  executionMode: z.enum(['auto', 'supervised']).optional(),
  idempotencyKey: z.string().trim().min(4).max(80).optional(),
  items: z
    .array(
      z.object({
        category: ValidSupplyCategorySchema,
        quantity: z.number().int().min(1).max(10000),
      })
    )
    .max(5)
    .optional(),
  forceSkipProviders: z
    .array(z.enum(['gemini', 'groq', 'openrouter', 'deterministic']))
    .max(4)
    .optional(),
});

const DecisionReasonSchema = z.object({
  reason: z.string().trim().min(2).max(300).optional(),
});

const ChatQuerySchema = z.object({
  question: z.string().trim().min(2, 'Please enter a question').max(800),
  currentPage: z.enum(['intro', 'overview', 'map', 'dispatch', 'stories', 'operations']).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().trim().min(1).max(600),
      })
    )
    .max(6)
    .optional(),
  forceSkipProviders: z
    .array(z.enum(['gemini', 'groq', 'openrouter', 'deterministic']))
    .max(4)
    .optional(),
});

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractOperator(req: Request): { role: OperatorRole; name: string } {
  const rawRole = String(req.header('x-operator-role') ?? 'EMERGENCY_COORDINATOR').trim().toUpperCase();
  const parsedRole = ValidOperatorRoleSchema.safeParse(rawRole);
  let role: OperatorRole = parsedRole.success ? parsedRole.data : 'VIEWER';

  const requiredToken = process.env.OPERATOR_API_TOKEN?.trim();
  if (requiredToken && role !== 'VIEWER') {
    const authHeader = String(req.header('authorization') ?? '').trim();
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const tokenHeader = String(req.header('x-operator-token') ?? '').trim();
    const supplied = bearer || tokenHeader;
    if (!supplied || !safeTokenEquals(supplied, requiredToken)) {
      role = 'VIEWER';
    }
  }

  const nameHeader = String(req.header('x-operator-name') ?? '').trim().slice(0, 60);
  const name = nameHeader || (role === 'VIEWER' ? 'Read-Only Observer' : 'Duty Coordinator');
  return { role, name };
}

function isWriteAuthorized(role: OperatorRole): boolean {
  return role !== 'VIEWER';
}

const InjectScenarioSchema = z.object({
  scenarioId: z.enum([
    'flash_flood_harbor',
    'bridge_collapse_riverbend',
    'cyclone_squall',
    'medical_surge_island',
    'depot_outage_kkd',
    'reset',
  ]),
});

const TickSchema = z.object({
  minutesStep: z.number().int().min(1).max(60).default(10),
});

const RotationTestSchema = z.object({
  simulateSkipProviders: z
    .array(z.enum(['gemini', 'groq', 'openrouter']))
    .max(3)
    .default([]),
  samplePrompt: z
    .string()
    .trim()
    .min(5)
    .max(400)
    .default('Need 40 insulin vials and 100L water at Harbor Clinic urgently.'),
});

const AnchorLocationSchema = z.object({
  lat: z.number().min(-85).max(85),
  lng: z.number().min(-180).max(180),
  regionName: z.string().trim().min(2).max(100),
  mode: z.enum(['default-coastal', 'live-gps', 'searched-city']).default('live-gps'),
});

export interface CreateAppOptions {
  llm?: LLMOrchestrator;
  enableRateLimit?: boolean;
  clientDistDir?: string;
  repository?: HybridStateRepository;
}

export function createApp(options: CreateAppOptions = {}): {
  app: express.Express;
  coordinator: CoordinatorAgent;
  llm: LLMOrchestrator;
  repo: HybridStateRepository;
  ready: Promise<void>;
  close: () => Promise<void>;
} {
  const llm = options.llm ?? new LLMOrchestrator();
  const coordinator = new CoordinatorAgent(llm);
  const repo = options.repository ?? new HybridStateRepository();
  const sseClients = new Set<Response>();
  const sseClientsByIp = new Map<string, number>();
  const MAX_SSE_CLIENTS = 100;
  const MAX_SSE_PER_IP = 5;

  const ready = (async () => {
    await repo.init();
    const persisted = await repo.loadSnapshot();
    if (persisted) {
      coordinator.hydrateSnapshot(persisted);
    } else {
      await repo.saveSnapshot(coordinator.getSnapshot());
    }
  })();

  const syncFromRemoteIfServerless = async (): Promise<void> => {
    if (process.env.VERCEL !== '1') return;
    if (repo.mode !== 'rtdb' && repo.mode !== 'firestore' && repo.mode !== 'postgres') return;
    const remote = await repo.loadSnapshot();
    if (remote) {
      coordinator.hydrateSnapshot(remote);
    }
  };

  const withDbSnapshot = (snapshot: SwarmStateSnapshot): SwarmStateSnapshot => ({
    ...snapshot,
    database: repo.getStatus(),
  });

  const broadcastState = async (snapshot: SwarmStateSnapshot): Promise<SwarmStateSnapshot> => {
    await repo.saveSnapshot(snapshot);
    const enriched = withDbSnapshot(snapshot);
    const payload = `event: state\ndata: ${JSON.stringify(enriched)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
    return enriched;
  };

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use('/api', (req: Request, _res: Response, next: NextFunction) => {
    ready
      .then(() => (req.path === '/health' ? undefined : syncFromRemoteIfServerless()))
      .then(() => next(), next);
  });

  app.use(
    helmet({
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", 'https://www.googletagmanager.com'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: [
            "'self'",
            'data:',
            'https://api.maptiler.com',
            'https://server.arcgisonline.com',
            'https://*.tile.openstreetmap.org',
            'https://www.google-analytics.com',
          ],
          connectSrc: [
            "'self'",
            'https://api.maptiler.com',
            'https://firestore.googleapis.com',
            'https://firebase.googleapis.com',
            'https://firebaseinstallations.googleapis.com',
            'https://www.google-analytics.com',
            'https://*.analytics.google.com',
          ],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
    })
  );

  const allowedOrigins = new Set(
    (process.env.ALLOWED_ORIGIN ?? 'http://localhost:5173,https://prompt-wars-jet.vercel.app')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
        const isAllowedVercel = /^https:\/\/prompt-wars[a-z0-9-]*\.vercel\.app$/i.test(origin);
        if (allowedOrigins.has(origin) || isLocal || isAllowedVercel) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
    })
  );

  app.use(express.json({ limit: '64kb' }));

  if (options.enableRateLimit !== false) {
    app.use(
      '/api/',
      rateLimit({
        windowMs: 60_000,
        limit: 180,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
      })
    );
  }

  app.get('/api/health', (_req: Request, res: Response) => {
    const providers = llm.getHealthSnapshot().map((p) => ({
      provider: p.provider,
      configured: p.configured,
      circuitState: p.circuitState,
      statusTag: p.statusTag,
      successCount: p.successCount,
      failureCount: p.failureCount,
      lastLatencyMs: p.lastLatencyMs,
      lastModel: p.lastModel,
    }));

    res.json({
      status: 'ok',
      service: 'aegis-swarm',
      storageMode: repo.mode,
      database: repo.getStatus(),
      providers,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/database/status', (_req: Request, res: Response) => {
    res.json({ database: repo.getStatus() });
  });

  app.get('/api/state', (_req: Request, res: Response) => {
    res.json(withDbSnapshot(coordinator.getSnapshot()));
  });

  app.get('/api/events', (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    const currentIpCount = sseClientsByIp.get(clientIp) ?? 0;
    if (currentIpCount >= MAX_SSE_PER_IP) {
      res.status(429).json({ error: 'Too many active telemetry streams from this IP.' });
      return;
    }
    if (sseClients.size >= MAX_SSE_CLIENTS) {
      res.status(503).json({ error: 'Live telemetry stream capacity reached. Retry shortly.' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    sseClientsByIp.set(clientIp, currentIpCount + 1);
    res.write(`event: state\ndata: ${JSON.stringify(withDbSnapshot(coordinator.getSnapshot()))}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
      const remaining = (sseClientsByIp.get(clientIp) ?? 1) - 1;
      if (remaining <= 0) sseClientsByIp.delete(clientIp);
      else sseClientsByIp.set(clientIp, remaining);
    });
  });

  const guardWriteRole = async (
    req: Request,
    res: Response,
    entityId: string
  ): Promise<{ role: OperatorRole; name: string } | null> => {
    const actor = extractOperator(req);
    if (!isWriteAuthorized(actor.role)) {
      coordinator.recordAudit({
        actorRole: actor.role,
        actorName: actor.name,
        action: 'RBAC_DENIED',
        entityType: 'RBAC',
        entityId,
        summary: `Blocked ${req.method} ${req.path} for role ${actor.role}`,
      });
      await repo.saveSnapshot(coordinator.getSnapshot());
      res.status(403).json({
        error: `Role ${actor.role} is read-only and cannot modify live relief dispatch state.`,
      });
      return null;
    }
    return actor;
  };

  app.get('/api/audit-logs', (_req: Request, res: Response) => {
    res.json({ logs: coordinator.getSnapshot().auditLogs ?? [] });
  });

  app.get('/api/orders/demand-estimate', (req: Request, res: Response) => {
    const rawHeadcount = Number(req.query.headcount ?? 100);
    const rawDays = Number(req.query.days ?? 1);
    const medical = String(req.query.medical ?? 'false') === 'true';
    if (!Number.isFinite(rawHeadcount) || rawHeadcount < 1 || rawHeadcount > 50000) {
      res.status(400).json({ error: 'headcount must be between 1 and 50000' });
      return;
    }
    if (!Number.isFinite(rawDays) || rawDays < 1 || rawDays > 14) {
      res.status(400).json({ error: 'days must be between 1 and 14' });
      return;
    }
    res.json(calculateDemandEstimate(rawHeadcount, rawDays, medical));
  });

  app.post('/api/orders', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await guardWriteRole(req, res, 'orders');
      if (!actor) return;

      const parsed = CreateOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid relief order payload',
          details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
        return;
      }

      const idempHeader = String(req.header('idempotency-key') ?? '').trim();
      const { forceSkipProviders, ...orderInput } = parsed.data;
      const result = await coordinator.submitOrder(
        {
          ...orderInput,
          requesterName: orderInput.requesterName ?? actor.name,
          actorRole: actor.role,
          idempotencyKey: orderInput.idempotencyKey ?? (idempHeader.length >= 4 ? idempHeader : undefined),
        },
        {
          forceSkipProviders: forceSkipProviders as AIProviderName[] | undefined,
        }
      );

      const snapshot = await broadcastState(coordinator.getSnapshot());
      res.status(result.idempotentReplay ? 200 : 201).json({
        order: result.order,
        newEvents: result.newEvents,
        idempotentReplay: Boolean(result.idempotentReplay),
        snapshot,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/orders/:id/approve', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orderId = String(req.params.id ?? '').trim();
      const actor = await guardWriteRole(req, res, orderId);
      if (!actor) return;
      const result = coordinator.approveOrder(orderId, actor);
      const snapshot = await broadcastState(result.snapshot);
      res.json({ order: result.order, snapshot });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/orders/:id/reject', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orderId = String(req.params.id ?? '').trim();
      const actor = await guardWriteRole(req, res, orderId);
      if (!actor) return;
      const parsed = DecisionReasonSchema.safeParse(req.body ?? {});
      const reason = parsed.success ? parsed.data.reason : undefined;
      const result = coordinator.rejectOrder(orderId, actor, reason);
      const snapshot = await broadcastState(result.snapshot);
      res.json({ order: result.order, snapshot });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/orders/:id/cancel', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orderId = String(req.params.id ?? '').trim();
      const actor = await guardWriteRole(req, res, orderId);
      if (!actor) return;
      const parsed = DecisionReasonSchema.safeParse(req.body ?? {});
      const reason = parsed.success ? parsed.data.reason : undefined;
      const result = coordinator.cancelOrder(orderId, actor, reason);
      const snapshot = await broadcastState(result.snapshot);
      res.json({ order: result.order, snapshot });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/stories/:id/run', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const storyId = String(req.params.id ?? '').trim();
      const actor = await guardWriteRole(req, res, storyId);
      if (!actor) return;
      if (!/^[a-z0-9-]+$/.test(storyId)) {
        res.status(400).json({ error: 'Invalid story identifier' });
        return;
      }
      const outcome = await coordinator.runStory(storyId);
      const snapshot = await broadcastState(outcome.snapshot);
      res.json({ order: outcome.order, storyId: outcome.storyId, snapshot });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Unknown story id')) {
        res.status(404).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  app.post('/api/scenarios/inject', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await guardWriteRole(req, res, 'scenario');
      if (!actor) return;
      const parsed = InjectScenarioSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid scenario identifier' });
        return;
      }

      const result = coordinator.injectScenario(parsed.data.scenarioId);
      coordinator.recordAudit({
        actorRole: actor.role,
        actorName: actor.name,
        action: 'SCENARIO_INJECTED',
        entityType: 'SCENARIO',
        entityId: parsed.data.scenarioId,
        summary: result.description,
      });
      const snapshot = await broadcastState(coordinator.getSnapshot());
      res.json({ description: result.description, snapshot });
    } catch (err) {
      next(err);
    }
  });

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
        providers: llm.getHealthSnapshot(),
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

  // Serve compiled frontend static assets in production
  const clientDistDir = options.clientDistDir ?? path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  // Centralized sanitized error handler (handles JSON syntax / 413 / 404 / 409 domain errors safely)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof ConflictError) {
      res.status(409).json({ error: err.message });
      return;
    }
    const statusErr = err as { status?: number; type?: string; message?: string };
    if (statusErr?.type === 'entity.too.large' || statusErr?.status === 413) {
      res.status(413).json({ error: 'Request payload exceeds 64kb safety limit' });
      return;
    }
    if (statusErr?.status === 400 || err instanceof SyntaxError) {
      res.status(400).json({ error: 'Malformed JSON request body' });
      return;
    }

    logger.error('ExpressAPI', 'Unhandled request error', {
      message: err instanceof Error ? err.message : 'Unknown error',
    });
    res.status(500).json({ error: 'Internal server error' });
  });

  return {
    app,
    coordinator,
    llm,
    repo,
    ready,
    close: () => repo.close(),
  };
}
