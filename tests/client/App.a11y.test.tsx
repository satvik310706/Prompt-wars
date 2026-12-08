// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/client/services/firebaseClient', () => ({
  initFirebaseClient: vi.fn(async () => ({ enabled: false })),
  syncOrderToFirestore: vi.fn(async () => false),
}));

vi.mock('../../src/client/components/NetworkLeafletMap', () => ({
  NetworkLeafletMap: () => <div role="region" aria-label="Interactive Esri geographic map" />,
}));

import { App } from '../../src/client/App';
import { createInitialSnapshot } from '../../src/shared/networkData';

describe('AEGIS-Swarm Mission Control UI and accessibility', () => {
  const originalFetch = global.fetch;
  let initial: ReturnType<typeof createInitialSnapshot>;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    window.history.replaceState(null, '', '/');
    initial = createInitialSnapshot();
    initial.providers = [
      { provider: 'gemini', configured: true, circuitState: 'CLOSED', successCount: 1, failureCount: 0, lastLatencyMs: 420, lastModel: 'gemini-3.5-flash-lite' },
      { provider: 'groq', configured: true, circuitState: 'CLOSED', successCount: 0, failureCount: 0, lastModel: 'openai/gpt-oss-20b' },
      { provider: 'openrouter', configured: true, circuitState: 'CLOSED', successCount: 0, failureCount: 0, lastModel: 'openrouter/free' },
      { provider: 'deterministic', configured: true, circuitState: 'CLOSED', successCount: 0, failureCount: 0, lastModel: 'aegis-deterministic-rules-v1' },
    ];

    global.fetch = vi.fn(async (input, _init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/state') return new Response(JSON.stringify(initial), { status: 200 });
      if (url === '/api/location/anchor') {
        return new Response(JSON.stringify({ source: 'simulation', liveCount: 0, snapshot: initial }), { status: 200 });
      }
      if (url.startsWith('/api/stories/')) {
        const updated = createInitialSnapshot();
        updated.providers = initial.providers;
        updated.orders = [
          {
            id: 'ord-test1',
            rawPrompt: 'Test story prompt',
            requesterName: 'Story Runner',
            targetZoneId: 'zone-harbor',
            targetZoneName: 'Harbor Ward Dialysis Clinic',
            urgency: 'CRITICAL',
            priorityScore: 98,
            coldChainRequired: true,
            headcount: 120,
            items: [{ category: 'insulin_cold_chain', quantity: 110 }],
            status: 'DISPATCHED',
            clarifyingQuestions: [],
            allocations: [
              { depotId: 'depot-kkd', depotName: 'Kakinada Central Relief Depot', zoneId: 'zone-hub-kkd', category: 'insulin_cold_chain', quantity: 70, weightKg: 28 },
              { depotId: 'depot-east', depotName: 'East Coast Medical Reserve', zoneId: 'zone-eastcamp', category: 'insulin_cold_chain', quantity: 40, weightKg: 16 },
            ],
            routes: [
              {
                vehicleId: 'veh-amphib-01',
                vehicleCallsign: 'RESCUE-AMPHIB-01',
                vehicleClass: 'amphibious_4x4',
                fromZoneId: 'zone-hub-kkd',
                toZoneId: 'zone-harbor',
                zonePath: ['zone-hub-kkd', 'zone-highlands', 'zone-harbor'],
                edgeIds: ['edge-highlands-kkd', 'edge-highlands-harbor'],
                legs: [],
                totalDistanceKm: 48,
                estimatedMinutes: 55,
                safetyScore: 100,
                googleMapsNavUrl: 'https://www.google.com/maps/dir/?api=1&origin=16.98910,82.24750&destination=16.94200,82.26500',
              },
            ],
            reasoningSummary: 'Dispatched via flood-safe Highland Medical Overpass.',
            aiProviderUsed: 'gemini',
            createdAt: new Date().toISOString(),
          },
        ];
        return new Response(
          JSON.stringify({ order: updated.orders[0], storyId: 'story-cyclone-insulin', snapshot: updated }),
          { status: 200 }
        );
      }
      if (url.startsWith('/api/location/search')) {
        return new Response(
          JSON.stringify({
            results: [{ name: 'Visakhapatnam', admin1: 'Andhra Pradesh', country: 'India', lat: 17.6868, lng: 83.2185 }],
          }),
          { status: 200 }
        );
      }
      if (url === '/api/chat') {
        return new Response(
          JSON.stringify({
            answer: 'Harbor Ward bridge is closed; RESCUE-AMPHIB-01 is routed safely via Highland Medical Overpass.',
            citations: ['Corridor CLOSED: Salt Creek Harbor Bridge'],
            retrievedSources: [
              {
                id: 'corridor:edge-kkd-harbor',
                title: 'Corridor CLOSED: Salt Creek Harbor Bridge',
                category: 'corridor',
                provenance: 'SIMULATED',
                snippet: 'Flood depth exceeded 22cm threshold.',
              },
            ],
            suggestedFollowUps: ['Check Kakinada depot stock'],
            recommendedPage: 'map',
            providerUsed: 'groq',
            latencyMs: 680,
            timestamp: new Date().toISOString(),
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ snapshot: initial }), { status: 200 });
    }) as typeof fetch;

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (success: PositionCallback) => success({
          coords: { latitude: 16.95, longitude: 82.15, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: null, toJSON: () => ({}) },
          timestamp: Date.now(),
          toJSON: () => ({}),
        }),
      },
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    Reflect.deleteProperty(navigator, 'geolocation');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('passes axe on Introduction & Overview including motion toggle', async () => {
    const { container } = render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /Disaster response, made legible/i })).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: /Skip to Command Center content/i })).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: /Mission Control navigation/i })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: /Mission Control pages/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Introduction/i })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText(/Weather: 0\/7 zones from Open-Meteo\. Fleet positions and flood depth are modeled\./i)).toBeInTheDocument();

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    const auditCurrentPage = async () => {
      const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
      expect(results.violations).toEqual([]);
    };
    await auditCurrentPage();

    const motionToggle = screen.getByRole('button', { name: /animations/i });
    if (motionToggle.getAttribute('aria-pressed') === 'true') {
      fireEvent.click(motionToggle);
      await waitFor(() => expect(motionToggle).toHaveAttribute('aria-pressed', 'false'));
    }
    fireEvent.click(motionToggle);
    await waitFor(() => expect(motionToggle).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(container.querySelector('.intro-headline-word')).not.toBeNull());
    expect(screen.getByRole('heading', { name: /Disaster response, made legible/i })).toHaveAttribute('aria-label');
    fireEvent.click(motionToggle);
    await waitFor(() => expect(motionToggle).toHaveAttribute('aria-pressed', 'false'));
    await waitFor(() => expect(container.querySelector('.intro-headline-word')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: /Enter Mission Control/i }));
    await screen.findByRole('heading', { level: 1, name: /Every signal, in one view/i });
    expect(screen.getByRole('heading', { level: 2, name: /Operational stock vs reserve floor/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /Corridors & active fleet/i })).toBeInTheDocument();
    await auditCurrentPage();
  });

  it('navigates Map & Dispatch, anchors GPS, runs Story 1, and passes axe', async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByRole('link', { name: /Map & corridors/i })).toBeInTheDocument());

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    const auditCurrentPage = async () => {
      const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
      expect(results.violations).toEqual([]);
    };

    fireEvent.click(screen.getByRole('link', { name: /Map & corridors/i }));
    await screen.findByRole('heading', { level: 1, name: /Map and safe corridors/i });
    expect(screen.getByRole('region', { name: /Interactive Esri geographic map/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Zone watch/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Road corridors/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Fleet positions/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Tactical/i }));
    const tacticalMap = await screen.findByRole('group', { name: /Interactive tactical vector map/i });
    const tacticalRiverbendZoneBtn = within(tacticalMap).getByRole('button', { name: /Select Godavari Riverbend Shelter/i });
    fireEvent.keyDown(tacticalRiverbendZoneBtn, { key: 'Enter' });
    expect(tacticalRiverbendZoneBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Geographic/i }));
    await auditCurrentPage();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Use My Live GPS/i }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByText(/Active sector set to My Live GPS Sector/i)).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith('/api/location/anchor', expect.objectContaining({ method: 'POST' }));

    fireEvent.click(screen.getByRole('button', { name: /Request supplies here/i }));
    await screen.findByRole('heading', { level: 1, name: 'Relief dispatch' });
    expect((screen.getByLabelText(/Emergency request/i) as HTMLTextAreaElement).value).toContain('Godavari Riverbend Shelter');
    await auditCurrentPage();
  });

  it('navigates Stories & Relief dispatch with zero axe violations', async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByRole('link', { name: /Stories & hazards/i })).toBeInTheDocument());

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    const auditCurrentPage = async () => {
      const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
      expect(results.violations).toEqual([]);
    };

    fireEvent.click(screen.getByRole('link', { name: /Stories & hazards/i }));
    await screen.findByRole('heading', { level: 1, name: /Relief stories and hazard simulations/i });
    await auditCurrentPage();
    fireEvent.click(screen.getByRole('button', { name: /Run Story 1/i }));
    await waitFor(() => expect(screen.getByText(/Story complete/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('link', { name: /Relief dispatch/i }));
    await screen.findByText(/Dispatched via flood-safe Highland Medical Overpass/i);
    expect(screen.getByText(/Multi-depot split/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open Google Maps Nav/i })).toHaveAttribute('target', '_blank');
    await auditCurrentPage();

    // Structured overrides + category-accurate population demand calculator
    fireEvent.click(screen.getByRole('button', { name: /Add structured overrides/i }));
    fireEvent.change(screen.getByLabelText(/Supply category/i), { target: { value: 'insulin_cold_chain' } });
    fireEvent.change(screen.getByLabelText(/People affected/i), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: /Estimate demand from population/i }));
    expect(screen.getByLabelText(/Quantity/i)).toHaveValue(20);
  });

  it('navigates Operations tabs, Dark theme & AEGIS Copilot with zero axe violations', async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByRole('link', { name: /Operations Swarm/i })).toBeInTheDocument());

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    const auditCurrentPage = async () => {
      const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
      expect(results.violations).toEqual([]);
    };

    fireEvent.click(screen.getByRole('link', { name: /Operations Swarm/i }));
    await screen.findByRole('tablist', { name: /Operational data views/i });
    const swarmTab = screen.getByRole('tab', { name: /Swarm feed/i });
    expect(swarmTab).toHaveAttribute('aria-selected', 'true');
    // WAI-ARIA keyboard arrow navigation across tabs
    fireEvent.keyDown(swarmTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: /Approval center/i })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: /Approval center/i }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent(/Human-in-the-Loop Dispatch Control/i);
    fireEvent.click(screen.getByRole('tab', { name: /Depots/i }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent(/ONLINE|OFFLINE/);
    fireEvent.click(screen.getByRole('tab', { name: /Audit logs/i }));
    expect(screen.getByRole('tabpanel')).toBeInTheDocument();
    await auditCurrentPage();

    const contrastButton = screen.getByRole('button', { name: /Dark theme/i });
    fireEvent.click(contrastButton);
    expect(screen.getByRole('button', { name: /Light theme/i })).toHaveAttribute('aria-pressed', 'true');
    expect((container.firstElementChild as HTMLElement).dataset.highContrast).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: /AEGIS Copilot Live RAG Assistant/i }));
    await screen.findByRole('dialog', { name: /AEGIS Live RAG Copilot/i });
    const chatInput = screen.getByLabelText(/Ask AEGIS Copilot about live disaster operations/i);
    fireEvent.change(chatInput, { target: { value: 'Which roads are closed right now?' } });
    fireEvent.click(screen.getByRole('button', { name: /Send question to AEGIS Copilot/i }));
    await screen.findByText(/Highland Medical Overpass/i);
    expect(screen.getByText(/Corridor CLOSED: Salt Creek Harbor Bridge/i)).toBeInTheDocument();
    await auditCurrentPage();

    // City search dropdown opens cleanly and dismisses on Escape
    const citySearchInput = screen.getByLabelText(/Search city or town/i);
    fireEvent.change(citySearchInput, { target: { value: 'Visakhapatnam' } });
    fireEvent.submit(citySearchInput.closest('form')!);
    await screen.findByText(/Visakhapatnam/i);
    fireEvent.keyDown(citySearchInput, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText(/Andhra Pradesh/i)).not.toBeInTheDocument());
  });
});
