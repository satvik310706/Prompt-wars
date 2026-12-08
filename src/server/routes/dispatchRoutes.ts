import type { Express, NextFunction, Request, Response } from 'express';
import { CoordinatorAgent } from '../../agents/coordinatorAgent';
import { calculateDemandEstimate } from '../../agents/inventoryAgent';
import { AIProviderName, SwarmStateSnapshot } from '../../shared/types';
import { WriteRoleGuard } from '../rbac';
import { CreateOrderSchema, DecisionReasonSchema, InjectScenarioSchema } from '../schemas';

interface DispatchRouteDeps {
  app: Express;
  coordinator: CoordinatorAgent;
  guardWriteRole: WriteRoleGuard;
  broadcastState: (snapshot: SwarmStateSnapshot) => Promise<SwarmStateSnapshot>;
}

/**
 * Registers relief order lifecycle, demand estimation, story runner, and hazard injection routes.
 */
export function registerDispatchRoutes({
  app,
  coordinator,
  guardWriteRole,
  broadcastState,
}: DispatchRouteDeps): void {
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
          actorName: actor.name,
          actorRole: actor.role,
          idempotencyKey: orderInput.idempotencyKey ?? (idempHeader.length >= 4 ? idempHeader : undefined),
        },
        { forceSkipProviders: forceSkipProviders as AIProviderName[] | undefined }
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

  const VALID_ORDER_ID = /^ord-[a-z0-9-]{4,36}$/i;

  app.post('/api/orders/:id/approve', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orderId = String(req.params.id ?? '').trim();
      if (!VALID_ORDER_ID.test(orderId)) {
        res.status(400).json({ error: 'Invalid order id format.' });
        return;
      }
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
      if (!VALID_ORDER_ID.test(orderId)) {
        res.status(400).json({ error: 'Invalid order id format.' });
        return;
      }
      const actor = await guardWriteRole(req, res, orderId);
      if (!actor) return;
      const parsed = DecisionReasonSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid rejection reason' });
        return;
      }
      const result = coordinator.rejectOrder(orderId, actor, parsed.data.reason);
      const snapshot = await broadcastState(result.snapshot);
      res.json({ order: result.order, snapshot });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/orders/:id/cancel', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const orderId = String(req.params.id ?? '').trim();
      if (!VALID_ORDER_ID.test(orderId)) {
        res.status(400).json({ error: 'Invalid order id format.' });
        return;
      }
      const actor = await guardWriteRole(req, res, orderId);
      if (!actor) return;
      const parsed = DecisionReasonSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid cancellation reason' });
        return;
      }
      const result = coordinator.cancelOrder(orderId, actor, parsed.data.reason);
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
}
