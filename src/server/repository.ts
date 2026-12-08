import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { AuditLogEntry, DatabaseStatusInfo, ReliefOrder, SwarmStateSnapshot } from '../shared/types';
import { sanitizeSecretPatterns } from '../services/ai/ragEngine';
import { logger } from '../services/loggingService';

interface SqliteStatementLike {
  run: (...params: unknown[]) => unknown;
  get: (...params: unknown[]) => Record<string, unknown> | undefined;
}

interface SqliteDatabaseLike {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatementLike;
  close: () => void;
}

export interface RepositoryOptions {
  driver?: 'auto' | 'postgres' | 'rtdb' | 'firestore' | 'sqlite' | 'memory';
  databaseUrl?: string;
  firebaseDatabaseUrl?: string;
  sqlitePath?: string;
  fetchFn?: typeof fetch;
}

export interface StateRepository {
  readonly mode: DatabaseStatusInfo['driver'];
  init(): Promise<DatabaseStatusInfo>;
  loadSnapshot(): Promise<SwarmStateSnapshot | null>;
  saveSnapshot(snapshot: SwarmStateSnapshot): Promise<void>;
  getStatus(): DatabaseStatusInfo;
  close(): Promise<void>;
}

function toOrderRowParams(order: ReliefOrder): unknown[] {
  return [
    order.id,
    order.targetZoneId,
    order.targetZoneName,
    order.urgency,
    order.priorityScore,
    order.status,
    order.aiProviderUsed,
    JSON.stringify(order),
    order.createdAt,
  ];
}

function toAuditLogRowParams(entry: AuditLogEntry): unknown[] {
  return [
    entry.id,
    entry.actorRole,
    entry.actorName,
    entry.action,
    entry.entityType,
    entry.entityId,
    entry.summary,
    entry.idempotencyKey ?? null,
    entry.timestamp,
  ];
}

function normalizeHydratedSnapshot(raw: SwarmStateSnapshot): SwarmStateSnapshot {
  return {
    ...raw,
    zones: Array.isArray(raw.zones) ? raw.zones : [],
    edges: Array.isArray(raw.edges) ? raw.edges : [],
    depots: Array.isArray(raw.depots) ? raw.depots : [],
    vehicles: Array.isArray(raw.vehicles)
      ? raw.vehicles.map((v) => ({
          ...v,
          activeRouteZoneIds: Array.isArray(v.activeRouteZoneIds) ? v.activeRouteZoneIds : [],
          activeRouteEdgeIds: Array.isArray(v.activeRouteEdgeIds) ? v.activeRouteEdgeIds : [],
        }))
      : [],
    orders: Array.isArray(raw.orders)
      ? raw.orders.map((o) => ({
          ...o,
          items: Array.isArray(o.items) ? o.items : [],
          clarifyingQuestions: Array.isArray(o.clarifyingQuestions) ? o.clarifyingQuestions : [],
          allocations: Array.isArray(o.allocations) ? o.allocations : [],
          routes: Array.isArray(o.routes) ? o.routes : [],
          unmetDemand: Array.isArray(o.unmetDemand) ? o.unmetDemand : [],
          excludedRoads: Array.isArray(o.excludedRoads) ? o.excludedRoads : [],
          planningAssumptions: Array.isArray(o.planningAssumptions) ? o.planningAssumptions : [],
        }))
      : [],
    agentEvents: Array.isArray(raw.agentEvents) ? raw.agentEvents : [],
    auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
    stories: Array.isArray(raw.stories) ? raw.stories : [],
    providers: Array.isArray(raw.providers) ? raw.providers : [],
  };
}

function createRelationalSchemaSql(): string {
  return `
    CREATE TABLE IF NOT EXISTS network_snapshots (
      id TEXT PRIMARY KEY,
      anchor_region TEXT NOT NULL,
      tick_count INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS relief_orders (
      id TEXT PRIMARY KEY,
      target_zone_id TEXT NOT NULL,
      target_zone_name TEXT NOT NULL,
      urgency TEXT NOT NULL,
      priority_score INTEGER NOT NULL,
      status TEXT NOT NULL,
      ai_provider TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_relief_orders_created_at ON relief_orders (created_at);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_role TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      idempotency_key TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at);
  `;
}

/**
 * Cloud-First Persistent State Repository:
 *   1. External PostgreSQL / Neon (`DATABASE_URL` set) via pooled `pg` client
 *   2. External Google Cloud Firestore REST API (`VITE_FIREBASE_PROJECT_ID` / `GOOGLE_CLOUD_PROJECT`)
 *      requiring zero local database files inside the repository
 *   3. Clean stateless in-memory fallback when external cloud DB is not provisioned/permitted yet
 *   (Plus opt-in `driver: 'sqlite'` for isolated unit tests)
 */
export class HybridStateRepository implements StateRepository {
  mode: DatabaseStatusInfo['driver'] = 'memory';
  private pgPool: Pool | null = null;
  private sqliteDb: SqliteDatabaseLike | null = null;
  private rtdbBaseUrl: string | null = null;
  private firestoreConfig: { projectId: string; apiKey: string } | null = null;
  private latestSnapshot: SwarmStateSnapshot | null = null;
  private initPromise: Promise<DatabaseStatusInfo> | null = null;
  private dbLocation = 'in-memory (stateless)';
  private ordersCount = 0;
  private auditLogsCount = 0;
  private depotsCount = 3;
  private lastError?: string;
  private lastSavedAt?: string;
  private lastSavedDigest = '';

  constructor(private readonly options: RepositoryOptions = {}) {}

  private get fetchFn(): typeof fetch {
    return this.options.fetchFn ?? fetch;
  }

  async init(): Promise<DatabaseStatusInfo> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.initializeInternal();
    return this.initPromise;
  }

  private async initializeInternal(): Promise<DatabaseStatusInfo> {
    const requested = this.options.driver ?? 'auto';
    const databaseUrl = (this.options.databaseUrl ?? process.env.DATABASE_URL ?? '').trim();

    // 1. Hosted PostgreSQL / Neon (external cloud SQL)
    if ((requested === 'auto' || requested === 'postgres') && databaseUrl.length > 0) {
      try {
        const useSsl = /neon\.tech|render\.com|supabase|sslmode=require/i.test(databaseUrl);
        const pool = new Pool({
          connectionString: databaseUrl,
          max: 5,
          connectionTimeoutMillis: 4500,
          ssl: useSsl ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined,
        });
        await pool.query(createRelationalSchemaSql());
        this.pgPool = pool;
        this.mode = 'postgres';
        this.dbLocation = 'PostgreSQL (Cloud DATABASE_URL)';
        this.lastError = undefined;
        await this.refreshRowCounts();
        logger.info('StateRepository', 'Connected external PostgreSQL cloud database', {
          ordersCount: this.ordersCount,
          auditLogsCount: this.auditLogsCount,
        });
        return this.getStatus();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'connection failed';
        this.lastError = `PostgreSQL: ${msg}`;
        logger.warn('StateRepository', 'PostgreSQL unavailable; checking Cloud Firestore', { error: msg });
      }
    }

    // 2. External Firebase Realtime Database REST API (zero-dependency cloud JSON store)
    const rtdbUrl = (
      this.options.firebaseDatabaseUrl ??
      process.env.FIREBASE_DATABASE_URL ??
      process.env.VITE_FIREBASE_DATABASE_URL ??
      ''
    )
      .trim()
      .replace(/\/+$/, '');
    if ((requested === 'auto' || requested === 'rtdb') && rtdbUrl.startsWith('https://') && process.env.VITEST !== 'true') {
      try {
        const probeRes = await this.fetchFn(`${rtdbUrl}/network_snapshots/current.json`, { method: 'GET' });
        if (probeRes.ok) {
          this.rtdbBaseUrl = rtdbUrl;
          this.mode = 'rtdb';
          this.dbLocation = `Firebase RTDB (${new URL(rtdbUrl).hostname})`;
          this.lastError = undefined;
          logger.info('StateRepository', 'Connected external Firebase Realtime Database', { host: new URL(rtdbUrl).hostname });
          return this.getStatus();
        }
        this.lastError = `Firebase RTDB HTTP ${probeRes.status}`;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Firebase RTDB unreachable';
      }
    }

    // 3. External Google Cloud Firestore REST API (out-of-station cloud NoSQL DB)
    const fbProject = (process.env.FIREBASE_PROJECT_ID ?? process.env.VITE_FIREBASE_PROJECT_ID ?? process.env.GOOGLE_CLOUD_PROJECT ?? '').trim();
    const fbApiKey = (process.env.FIREBASE_API_KEY ?? process.env.VITE_FIREBASE_API_KEY ?? '').trim();
    if ((requested === 'auto' || requested === 'firestore') && fbProject && fbApiKey && process.env.VITEST !== 'true') {
      try {
        const probeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fbProject)}/databases/(default)/documents/network_snapshots/current?key=${encodeURIComponent(fbApiKey)}`;
        const probeRes = await this.fetchFn(probeUrl, { method: 'GET' });
        if (probeRes.ok || probeRes.status === 404) {
          this.firestoreConfig = { projectId: fbProject, apiKey: fbApiKey };
          this.mode = 'firestore';
          this.dbLocation = `Cloud Firestore (${fbProject})`;
          this.lastError = undefined;
          logger.info('StateRepository', 'Connected external Google Cloud Firestore database', { projectId: fbProject });
          return this.getStatus();
        }
        const errTxt = (await probeRes.text()).slice(0, 160);
        this.lastError =
          probeRes.status === 403
            ? `Firestore ${probeRes.status} PERMISSION_DENIED (enable Firestore Database & rules in Firebase Console)`
            : `Firestore HTTP ${probeRes.status}`;
        logger.warn('StateRepository', 'Cloud Firestore not yet writable; falling back cleanly to memory', {
          status: probeRes.status,
          detail: sanitizeSecretPatterns(errTxt),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Firestore probe error';
        this.lastError = msg;
        logger.warn('StateRepository', 'Cloud Firestore unreachable; running in memory', { error: msg });
      }
    }

    // 4. Explicit opt-in SQLite (used for isolated relational unit tests)
    if (requested === 'sqlite') {
      try {
        const resolvedPath = this.options.sqlitePath ?? ':memory:';
        if (resolvedPath !== ':memory:') {
          fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
        }
        const sqliteMod = (await import('node:sqlite' as string)) as {
          DatabaseSync: new (filename: string) => SqliteDatabaseLike;
        };
        const db = new sqliteMod.DatabaseSync(resolvedPath);
        if (resolvedPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
        db.exec(createRelationalSchemaSql());
        this.sqliteDb = db;
        this.mode = 'sqlite';
        this.dbLocation = resolvedPath === ':memory:' ? 'sqlite://:memory:' : resolvedPath;
        await this.refreshRowCounts();
        return this.getStatus();
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'SQLite error';
      }
    }

    // 4. Clean stateless in-memory mode (no local .db files cluttering repo or disk)
    this.mode = 'memory';
    this.dbLocation = 'in-memory (zero-local-db)';
    return this.getStatus();
  }

  private async refreshRowCounts(): Promise<void> {
    if (this.pgPool) {
      const ord = await this.pgPool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM relief_orders');
      const aud = await this.pgPool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM audit_logs');
      this.ordersCount = Number(ord.rows[0]?.cnt ?? 0);
      this.auditLogsCount = Number(aud.rows[0]?.cnt ?? 0);
      return;
    }
    if (this.sqliteDb) {
      const ord = this.sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM relief_orders').get();
      const aud = this.sqliteDb.prepare('SELECT COUNT(*) AS cnt FROM audit_logs').get();
      this.ordersCount = Number(ord?.cnt ?? 0);
      this.auditLogsCount = Number(aud?.cnt ?? 0);
    }
  }

  private firestoreDocUrl(collection: string, docId: string): string {
    const cfg = this.firestoreConfig!;
    return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/${collection}/${encodeURIComponent(docId)}?key=${encodeURIComponent(cfg.apiKey)}`;
  }

  async loadSnapshot(): Promise<SwarmStateSnapshot | null> {
    await this.init();
    if (this.pgPool) {
      const res = await this.pgPool.query<{ snapshot_json: string; updated_at: string }>(
        `SELECT snapshot_json, updated_at FROM network_snapshots WHERE id = 'current'`
      );
      const row = res.rows[0];
      if (!row) return null;
      this.lastSavedAt = row.updated_at;
      const parsed = normalizeHydratedSnapshot(JSON.parse(row.snapshot_json) as SwarmStateSnapshot);
      this.latestSnapshot = parsed;
      this.depotsCount = parsed.depots.length;
      await this.refreshRowCounts();
      return parsed;
    }

    if (this.rtdbBaseUrl) {
      const res = await this.fetchFn(`${this.rtdbBaseUrl}/network_snapshots/current.json`, { method: 'GET' });
      if (!res.ok) return null;
      const rawParsed = (await res.json()) as SwarmStateSnapshot | null;
      if (!rawParsed || !Array.isArray(rawParsed.zones)) return null;
      const parsed = normalizeHydratedSnapshot(rawParsed);
      this.latestSnapshot = parsed;
      this.lastSavedAt = parsed.lastUpdatedAt;
      this.ordersCount = parsed.orders.length;
      this.auditLogsCount = parsed.auditLogs?.length ?? 0;
      this.depotsCount = parsed.depots.length;
      return parsed;
    }

    if (this.firestoreConfig) {
      const res = await this.fetchFn(this.firestoreDocUrl('network_snapshots', 'current'), { method: 'GET' });
      if (!res.ok) return null;
      const doc = (await res.json()) as {
        fields?: { snapshotJson?: { stringValue?: string }; updatedAt?: { stringValue?: string } };
      };
      const rawJson = doc.fields?.snapshotJson?.stringValue;
      if (!rawJson) return null;
      const parsed = normalizeHydratedSnapshot(JSON.parse(rawJson) as SwarmStateSnapshot);
      this.latestSnapshot = parsed;
      this.lastSavedAt = doc.fields?.updatedAt?.stringValue;
      this.ordersCount = parsed.orders.length;
      this.auditLogsCount = parsed.auditLogs?.length ?? 0;
      this.depotsCount = parsed.depots.length;
      return parsed;
    }

    if (this.sqliteDb) {
      const row = this.sqliteDb
        .prepare(`SELECT snapshot_json, updated_at FROM network_snapshots WHERE id = 'current'`)
        .get();
      if (!row || typeof row.snapshot_json !== 'string') return null;
      this.lastSavedAt = String(row.updated_at ?? '');
      const parsed = normalizeHydratedSnapshot(JSON.parse(row.snapshot_json) as SwarmStateSnapshot);
      this.latestSnapshot = parsed;
      this.depotsCount = parsed.depots.length;
      await this.refreshRowCounts();
      return parsed;
    }

    return this.latestSnapshot;
  }

  async saveSnapshot(snapshot: SwarmStateSnapshot): Promise<void> {
    await this.init();
    const { database: _omitDb, ...serializable } = snapshot;
    const now = snapshot.lastUpdatedAt || new Date().toISOString();
    const snapshotJson = JSON.stringify(serializable);
    const digest = crypto.createHash('sha1').update(snapshotJson).digest('hex');
    if (digest === this.lastSavedDigest) {
      return;
    }

    this.latestSnapshot = snapshot;
    this.depotsCount = snapshot.depots.length;
    this.ordersCount = snapshot.orders.length;
    this.auditLogsCount = snapshot.auditLogs?.length ?? 0;
    this.lastSavedAt = now;

    if (this.pgPool) {
      const client = await this.pgPool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `INSERT INTO network_snapshots (id, anchor_region, tick_count, snapshot_json, updated_at)
           VALUES ('current', $1, $2, $3, $4)
           ON CONFLICT (id) DO UPDATE SET
             anchor_region = EXCLUDED.anchor_region,
             tick_count = EXCLUDED.tick_count,
             snapshot_json = EXCLUDED.snapshot_json,
             updated_at = EXCLUDED.updated_at`,
          [snapshot.anchorRegion.name, snapshot.tickCount, snapshotJson, now]
        );
        if (snapshot.orders.length === 0) {
          await client.query('DELETE FROM relief_orders');
        } else {
          const orderIds = snapshot.orders.map((o) => o.id);
          await client.query('DELETE FROM relief_orders WHERE id <> ALL($1::text[])', [orderIds]);
          await client.query(
            `INSERT INTO relief_orders (id, target_zone_id, target_zone_name, urgency, priority_score, status, ai_provider, payload_json, created_at)
             SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::text[], $7::text[], $8::text[], $9::text[])
             ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, payload_json = EXCLUDED.payload_json`,
            [
              orderIds,
              snapshot.orders.map((o) => o.targetZoneId),
              snapshot.orders.map((o) => o.targetZoneName),
              snapshot.orders.map((o) => o.urgency),
              snapshot.orders.map((o) => o.priorityScore),
              snapshot.orders.map((o) => o.status),
              snapshot.orders.map((o) => o.aiProviderUsed),
              snapshot.orders.map((o) => JSON.stringify(o)),
              snapshot.orders.map((o) => o.createdAt),
            ]
          );
        }
        const logs = snapshot.auditLogs ?? [];
        if (logs.length > 0) {
          await client.query(
            `INSERT INTO audit_logs (id, actor_role, actor_name, action, entity_type, entity_id, summary, idempotency_key, created_at)
             SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[])
             ON CONFLICT (id) DO NOTHING`,
            [
              logs.map((e) => e.id),
              logs.map((e) => e.actorRole),
              logs.map((e) => e.actorName),
              logs.map((e) => e.action),
              logs.map((e) => e.entityType),
              logs.map((e) => e.entityId),
              logs.map((e) => e.summary),
              logs.map((e) => e.idempotencyKey ?? null),
              logs.map((e) => e.timestamp),
            ]
          );
        }
        await client.query('COMMIT');
        this.lastSavedDigest = digest;
        await this.refreshRowCounts();
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        this.lastError = err instanceof Error ? err.message : 'PostgreSQL save error';
        logger.error('StateRepository', 'PostgreSQL save error', { error: this.lastError });
      } finally {
        client.release();
      }
      return;
    }

    if (this.rtdbBaseUrl) {
      try {
        const ordersMap: Record<string, unknown> = {};
        for (const o of snapshot.orders) ordersMap[o.id] = o;
        const auditsMap: Record<string, unknown> = {};
        for (const a of (snapshot.auditLogs ?? []).slice(0, 50)) auditsMap[a.id] = a;

        const [res, ordersRes, auditsRes] = await Promise.all([
          this.fetchFn(`${this.rtdbBaseUrl}/network_snapshots/current.json`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: snapshotJson,
          }),
          this.fetchFn(`${this.rtdbBaseUrl}/relief_orders.json`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(ordersMap),
          }),
          this.fetchFn(`${this.rtdbBaseUrl}/audit_logs.json`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(auditsMap),
          }),
        ]);
        if (!res.ok) {
          this.lastError = `Firebase RTDB save HTTP ${res.status}`;
        } else if (!ordersRes.ok || !auditsRes.ok) {
          this.lastError = `Firebase RTDB partial write (orders=${ordersRes.status}, audits=${auditsRes.status})`;
          logger.warn('StateRepository', this.lastError);
        } else {
          this.lastError = undefined;
          this.lastSavedDigest = digest;
        }
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Firebase RTDB write failed';
        logger.error('StateRepository', 'Firebase RTDB write error', { error: this.lastError });
      }
      return;
    }

    if (this.firestoreConfig) {
      try {
        const res = await this.fetchFn(this.firestoreDocUrl('network_snapshots', 'current'), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              anchorRegion: { stringValue: snapshot.anchorRegion.name },
              tickCount: { integerValue: String(snapshot.tickCount) },
              ordersCount: { integerValue: String(snapshot.orders.length) },
              snapshotJson: { stringValue: snapshotJson },
              updatedAt: { stringValue: now },
            },
          }),
        });
        if (!res.ok) {
          this.lastError = `Firestore save HTTP ${res.status}`;
        } else {
          this.lastError = undefined;
          this.lastSavedDigest = digest;
        }
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Firestore write failed';
      }
      return;
    }

    if (this.sqliteDb) {
      this.sqliteDb.exec('BEGIN IMMEDIATE;');
      try {
        this.sqliteDb
          .prepare(
            `INSERT INTO network_snapshots (id, anchor_region, tick_count, snapshot_json, updated_at)
             VALUES ('current', ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET anchor_region = excluded.anchor_region, tick_count = excluded.tick_count, snapshot_json = excluded.snapshot_json, updated_at = excluded.updated_at`
          )
          .run(snapshot.anchorRegion.name, snapshot.tickCount, snapshotJson, now);

        if (snapshot.orders.length === 0) {
          this.sqliteDb.exec('DELETE FROM relief_orders;');
        } else {
          const orderIds = snapshot.orders.map((order) => order.id);
          const placeholders = orderIds.map(() => '?').join(', ');
          this.sqliteDb
            .prepare(`DELETE FROM relief_orders WHERE id NOT IN (${placeholders})`)
            .run(...orderIds);
          const upsertOrder = this.sqliteDb.prepare(
            `INSERT INTO relief_orders (id, target_zone_id, target_zone_name, urgency, priority_score, status, ai_provider, payload_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET status = excluded.status, payload_json = excluded.payload_json`
          );
          for (const order of snapshot.orders) {
            upsertOrder.run(...toOrderRowParams(order));
          }
        }
        const insertAudit = this.sqliteDb.prepare(
          `INSERT OR IGNORE INTO audit_logs (id, actor_role, actor_name, action, entity_type, entity_id, summary, idempotency_key, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const entry of snapshot.auditLogs ?? []) {
          insertAudit.run(...toAuditLogRowParams(entry));
        }
        this.sqliteDb.exec('COMMIT;');
        this.lastSavedDigest = digest;
        await this.refreshRowCounts();
      } catch (err) {
        this.sqliteDb.exec('ROLLBACK;');
        this.lastError = err instanceof Error ? err.message : 'SQLite save error';
        logger.error('StateRepository', 'SQLite save error', { error: this.lastError });
      }
    }
  }

  getStatus(): DatabaseStatusInfo {
    const firestoreConfigured = Boolean(
      process.env.VITE_FIREBASE_PROJECT_ID?.trim() || process.env.GOOGLE_CLOUD_PROJECT?.trim()
    );
    return {
      driver: this.mode,
      connected: true,
      durable: this.mode === 'postgres' || this.mode === 'rtdb' || this.mode === 'firestore' || (this.mode === 'sqlite' && this.dbLocation !== 'sqlite://:memory:'),
      location: this.dbLocation,
      ordersCount: this.ordersCount,
      auditLogsCount: this.auditLogsCount,
      depotsCount: this.depotsCount,
      firestoreClientConfigured: firestoreConfigured,
      lastError: this.lastError ? sanitizeSecretPatterns(this.lastError) : undefined,
      lastSavedAt: this.lastSavedAt,
    };
  }

  async close(): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.end();
      this.pgPool = null;
    }
    if (this.sqliteDb) {
      this.sqliteDb.close();
      this.sqliteDb = null;
    }
  }
}
