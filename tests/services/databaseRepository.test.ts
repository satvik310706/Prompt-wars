import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app';
import { HybridStateRepository } from '../../src/server/repository';
import { LLMOrchestrator } from '../../src/services/ai/llmOrchestrator';

describe('Real SQLite Database Persistence & Server Restart Recovery', () => {
  let tempDir = '';

  afterEach(() => {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('persists relief orders, depot deductions, and audit logs to real SQLite file across server restarts', async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-sqlite-'));
    const dbFile = path.join(tempDir, 'aegis-test.db');

    process.env.GEMINI_API_KEY = '';
    process.env.GROQ_API_KEY = '';
    process.env.OPENROUTER_API_KEY = '';
    process.env.ENABLE_OSRM_ROUTING = 'false';
    process.env.ENABLE_LIVE_WEATHER = 'false';

    // Server instance 1 creates order and saves into SQLite file
    const server1 = createApp({
      llm: new LLMOrchestrator(),
      enableRateLimit: false,
      repository: new HybridStateRepository({ driver: 'sqlite', sqlitePath: dbFile }),
    });

    const postRes = await request(server1.app).post('/api/orders').send({
      rawPrompt: 'Harbor clinic needs 70 vials insulin and 100L water immediately.',
    });
    expect(postRes.status).toBe(201);
    const createdOrderId = postRes.body.order.id as string;
    expect(postRes.body.snapshot.database.driver).toBe('sqlite');
    expect(postRes.body.snapshot.database.ordersCount).toBe(1);
    await server1.close();

    // Server instance 2 boots cleanly against the exact same SQLite database file
    const server2 = createApp({
      llm: new LLMOrchestrator(),
      enableRateLimit: false,
      repository: new HybridStateRepository({ driver: 'sqlite', sqlitePath: dbFile }),
    });

    const stateRes = await request(server2.app).get('/api/state');
    expect(stateRes.status).toBe(200);
    expect(stateRes.body.orders.some((o: { id: string }) => o.id === createdOrderId)).toBe(true);
    expect(stateRes.body.database.driver).toBe('sqlite');
    expect(stateRes.body.database.durable).toBe(true);
    expect(stateRes.body.database.ordersCount).toBe(1);

    // RAG endpoint on restarted server still answers live about the persisted order & database!
    const ragRes = await request(server2.app).post('/api/chat').send({
      question: 'Are we using a real database right now and how many orders are saved?',
      currentPage: 'overview',
    });
    expect(ragRes.status).toBe(200);
    expect(ragRes.body.answer).toContain('SQLITE');
    expect(ragRes.body.answer).toContain('1');

    await server2.close();
  });

  it('persists and recovers relief orders via external Google Cloud Firestore REST driver', async () => {
    const store = new Map<string, string>();
    const prevProject = process.env.VITE_FIREBASE_PROJECT_ID;
    const prevKey = process.env.VITE_FIREBASE_API_KEY;
    const prevVitest = process.env.VITEST;
    process.env.VITE_FIREBASE_PROJECT_ID = 'aegis-swarm';
    process.env.VITE_FIREBASE_API_KEY = 'fake-firebase-key';
    delete process.env.VITEST;

    const mockFetch = (async (_url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') {
        const saved = store.get('network_snapshots/current');
        if (!saved) {
          return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
        }
        return new Response(
          JSON.stringify({ fields: { snapshotJson: { stringValue: saved }, updatedAt: { stringValue: new Date().toISOString() } } }),
          { status: 200 }
        );
      }
      if (method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { fields?: { snapshotJson?: { stringValue?: string } } };
        if (body.fields?.snapshotJson?.stringValue) {
          store.set('network_snapshots/current', body.fields.snapshotJson.stringValue);
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    try {
      const repo1 = new HybridStateRepository({ driver: 'firestore', fetchFn: mockFetch });
      const s1 = createApp({ llm: new LLMOrchestrator(), enableRateLimit: false, repository: repo1 });
      const res = await request(s1.app).post('/api/orders').send({
        rawPrompt: 'Harbor clinic needs 60L potable water immediately.',
      });
      expect(res.status).toBe(201);
      expect(res.body.snapshot.database.driver).toBe('firestore');
      expect(res.body.snapshot.database.durable).toBe(true);
      const orderId = res.body.order.id as string;

      // Second server instance hydrates directly from Cloud Firestore REST store
      const repo2 = new HybridStateRepository({ driver: 'firestore', fetchFn: mockFetch });
      const s2 = createApp({ llm: new LLMOrchestrator(), enableRateLimit: false, repository: repo2 });
      const stateRes = await request(s2.app).get('/api/state');
      expect(stateRes.status).toBe(200);
      expect(stateRes.body.database.driver).toBe('firestore');
      expect(stateRes.body.orders.some((o: { id: string }) => o.id === orderId)).toBe(true);
    } finally {
      process.env.VITE_FIREBASE_PROJECT_ID = prevProject;
      process.env.VITE_FIREBASE_API_KEY = prevKey;
      process.env.VITEST = prevVitest;
    }
  });

  it('persists and recovers relief orders via external Firebase Realtime Database (RTDB) REST driver', async () => {
    const rtdbStore = new Map<string, string>();
    const prevVitest = process.env.VITEST;
    delete process.env.VITEST;

    const mockFetch = (async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const pathKey = new URL(url).pathname;
      if (method === 'GET') {
        return new Response(rtdbStore.get(pathKey) ?? 'null', { status: 200 });
      }
      if (method === 'PUT') {
        rtdbStore.set(pathKey, String(init?.body ?? 'null'));
        return new Response(String(init?.body ?? '{}'), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    try {
      const r1 = new HybridStateRepository({
        driver: 'rtdb',
        firebaseDatabaseUrl: 'https://aegis-swarm-default-rtdb.asia-southeast1.firebasedatabase.app',
        fetchFn: mockFetch,
      });
      const app1 = createApp({ llm: new LLMOrchestrator(), enableRateLimit: false, repository: r1 });
      const res = await request(app1.app).post('/api/orders').send({
        rawPrompt: 'Harbor clinic needs 50L potable water urgently.',
      });
      expect(res.status).toBe(201);
      expect(res.body.snapshot.database.driver).toBe('rtdb');
      expect(res.body.snapshot.database.durable).toBe(true);
      const savedId = res.body.order.id as string;

      const r2 = new HybridStateRepository({
        driver: 'rtdb',
        firebaseDatabaseUrl: 'https://aegis-swarm-default-rtdb.asia-southeast1.firebasedatabase.app',
        fetchFn: mockFetch,
      });
      const app2 = createApp({ llm: new LLMOrchestrator(), enableRateLimit: false, repository: r2 });
      const state = await request(app2.app).get('/api/state');
      expect(state.status).toBe(200);
      expect(state.body.database.driver).toBe('rtdb');
      expect(state.body.orders.some((o: { id: string }) => o.id === savedId)).toBe(true);
    } finally {
      process.env.VITEST = prevVitest;
    }
  });

  it('prunes stale relief_orders rows in SQLite when orders reset to empty', async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-sqlite-prune-'));
    const dbFile = path.join(tempDir, 'aegis-prune.db');
    const repo = new HybridStateRepository({ driver: 'sqlite', sqlitePath: dbFile });
    try {
      const { app, ready } = createApp({ llm: new LLMOrchestrator(), enableRateLimit: false, repository: repo });
      await ready;

      const created = await request(app).post('/api/orders').send({
        rawPrompt: 'Harbor clinic needs 40L potable water immediately.',
      });
      expect(created.status).toBe(201);
      expect(created.body.snapshot.database.ordersCount).toBe(1);

      const clearedSnapshot = { ...created.body.snapshot, orders: [] };
      await repo.saveSnapshot(clearedSnapshot);
      expect(repo.getStatus().ordersCount).toBe(0);

      // Identical snapshot is skipped via SHA-1 digest deduplication
      await repo.saveSnapshot(clearedSnapshot);
      expect(repo.getStatus().ordersCount).toBe(0);
    } finally {
      await repo.close();
    }
  });

  it('batches PostgreSQL UNNEST upserts and skips duplicate snapshot writes', async () => {
    const queries: Array<{ sql: string; params?: unknown[] }> = [];
    const mockClient = {
      query: async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes('COUNT(*)::int')) return { rows: [{ c: 1 }] };
        return { rows: [] };
      },
      release: () => {},
    };
    const repo = new HybridStateRepository({ driver: 'memory' });
    (repo as unknown as { pgPool: unknown }).pgPool = {
      connect: async () => mockClient,
      query: async (sql: string) => {
        if (sql.includes('COUNT(*)::int')) return { rows: [{ c: 1 }] };
        return { rows: [] };
      },
      end: async () => {},
    };
    const { app, ready } = createApp({ llm: new LLMOrchestrator(), enableRateLimit: false });
    await ready;
    const orderRes = await request(app).post('/api/orders').send({
      rawPrompt: 'Harbor clinic needs 30L potable water immediately.',
    });
    expect(orderRes.status).toBe(201);

    await repo.saveSnapshot(orderRes.body.snapshot);
    const firstBatchCount = queries.length;
    expect(queries.some((q) => q.sql.includes('UNNEST($1::text[]'))).toBe(true);

    // Duplicate saveSnapshot with identical state triggers 0 extra queries
    await repo.saveSnapshot(orderRes.body.snapshot);
    expect(queries.length).toBe(firstBatchCount);
  });
});
