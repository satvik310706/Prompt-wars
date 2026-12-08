import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { ConflictError, CoordinatorAgent, NotFoundError } from '../agents/coordinatorAgent';
import { LLMOrchestrator } from '../services/ai/llmOrchestrator';
import { logger } from '../services/loggingService';
import { SwarmStateSnapshot } from '../shared/types';
import { createWriteRoleGuard } from './rbac';
import { HybridStateRepository } from './repository';
import { registerDispatchRoutes } from './routes/dispatchRoutes';
import { registerOperationsRoutes } from './routes/operationsRoutes';

export interface CreateAppOptions {
  llm?: LLMOrchestrator;
  enableRateLimit?: boolean;
  clientDistDir?: string;
  repository?: HybridStateRepository;
}

/**
 * Constructs the Express application, external DB repository, SSE telemetry hub,
 * security middleware (Helmet CSP, CORS, rate limiting, RBAC), and modular routes.
 */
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
    providers: snapshot.providers.map(({ lastError: _lastError, ...safeProvider }) => safeProvider),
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
        const isAllowedVercel = /^https:\/\/prompt-wars(-[a-z0-9-]+-satvik310706s-projects|-jet)?\.vercel\.app$/i.test(origin);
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

  app.get('/api/audit-logs', (_req: Request, res: Response) => {
    res.json({ logs: coordinator.getSnapshot().auditLogs ?? [] });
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

  const guardWriteRole = createWriteRoleGuard(coordinator, repo);
  registerDispatchRoutes({ app, coordinator, guardWriteRole, broadcastState });
  registerOperationsRoutes({ app, coordinator, llm, guardWriteRole, withDbSnapshot, broadcastState });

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
