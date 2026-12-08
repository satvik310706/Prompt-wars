import { describe, expect, it, vi } from 'vitest';
import { TriageAgent } from '../../src/agents/triageAgent';
import { initFirebaseClient, syncOrderToFirestore } from '../../src/client/services/firebaseClient';
import { LLMOrchestrator } from '../../src/services/ai/llmOrchestrator';
import { searchLocations } from '../../src/services/locationService';
import { createInitialSnapshot } from '../../src/shared/networkData';

describe('Live Location Anchoring, Dynamic Zone NLU, and Firebase Safety', () => {
  it('geocodes real cities cleanly and handles empty/error queries gracefully', async () => {
    const shortRes = await searchLocations('a');
    expect(shortRes).toEqual([]);

    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        results: [
          {
            name: 'Visakhapatnam',
            admin1: 'Andhra Pradesh',
            country: 'India',
            latitude: 17.6868,
            longitude: 83.2185,
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const cities = await searchLocations('Visakhapatnam', mockFetch);
    expect(cities).toHaveLength(1);
    expect(cities[0]).toMatchObject({
      name: 'Visakhapatnam',
      lat: 17.6868,
      lng: 83.2185,
    });

    const errFetch = vi.fn().mockRejectedValueOnce(new Error('network down')) as unknown as typeof fetch;
    const failed = await searchLocations('Hyderabad', errFetch);
    expect(failed).toEqual([]);
  });

  it('re-anchors 7 zones to any live city and maps dynamic zone names in TriageAgent', async () => {
    process.env.GEMINI_API_KEY = '';
    process.env.GROQ_API_KEY = '';
    process.env.OPENROUTER_API_KEY = '';

    const anchored = createInitialSnapshot({
      name: 'Hyderabad, Telangana, India',
      lat: 17.385,
      lng: 78.4867,
      mode: 'searched-city',
    });

    expect(anchored.zones.find((z) => z.id === 'zone-harbor')?.name).toBe('Hyderabad Medical Clinic');
    expect(anchored.zones.find((z) => z.id === 'zone-eastcamp')?.name).toBe('Hyderabad East Relief Camp');

    const triage = new TriageAgent(new LLMOrchestrator());
    const result = await triage.assess(
      {
        rawPrompt: 'Urgent: Hyderabad Medical Clinic needs 45 insulin vials and 120L potable water!',
      },
      anchored.zones
    );

    expect(result.targetZoneId).toBe('zone-harbor');
    expect(result.urgency).toBe('CRITICAL');
    expect(result.coldChainRequired).toBe(true);
  });

  it('initializes Firebase client safely as disabled when VITE_FIREBASE_* env vars are absent', async () => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', '');
    vi.stubEnv('VITE_FIREBASE_AUTH_DOMAIN', '');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', '');
    try {
      const init = await initFirebaseClient();
      expect(init.enabled).toBe(false);

      const dummySnapshot = createInitialSnapshot();
      const synced = await syncOrderToFirestore({
        id: 'ord-noop',
        rawPrompt: 'test',
        requesterName: 'test',
        targetZoneId: dummySnapshot.zones[0]!.id,
        targetZoneName: dummySnapshot.zones[0]!.name,
        urgency: 'HIGH',
        priorityScore: 80,
        coldChainRequired: false,
        headcount: 50,
        items: [],
        status: 'DISPATCHED',
        clarifyingQuestions: [],
        allocations: [],
        routes: [],
        reasoningSummary: 'ok',
        aiProviderUsed: 'deterministic',
        createdAt: new Date().toISOString(),
      });
      expect(synced).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
