import { describe, expect, it, vi } from 'vitest';
import { buildGoogleMapsNavigationUrl, estimateRoadDistance } from '../../src/services/google/mapsService';
import { syncLiveWeatherForZones } from '../../src/services/weatherService';
import { createInitialZones } from '../../src/shared/networkData';

describe('Google Maps & Open-Meteo Weather Services', () => {
  it('builds valid waypoint-aware Google Maps Turn-by-Turn navigation URLs', () => {
    const zones = createInitialZones();
    const map = new Map(zones.map((z) => [z.id, z]));
    const url = buildGoogleMapsNavigationUrl(
      ['zone-hub-kkd', 'zone-highlands', 'zone-harbor'],
      map
    );

    expect(url).toContain('https://www.google.com/maps/dir/?api=1');
    expect(url).toContain('origin=16.98910%2C82.24750');
    expect(url).toContain('destination=16.94200%2C82.26500');
    expect(url).toContain('waypoints=17.07640%2C82.13810');
    expect(url).toContain('travelmode=driving');
  });

  it('uses Google Routes API when server key is present and falls back to OSRM or null gracefully', async () => {
    const zones = createInitialZones();
    const pts = [zones[0]!.position, zones[1]!.position];

    process.env.GOOGLE_MAPS_SERVER_KEY = 'fake-maps-key';
    const googleFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        routes: [{ distanceMeters: 24500, duration: '1620s' }],
      }),
    }) as unknown as typeof fetch;

    const googleRes = await estimateRoadDistance(pts, googleFetch);
    expect(googleRes).toEqual({ distanceKm: 24.5, durationMinutes: 27, source: 'google-routes' });

    delete process.env.GOOGLE_MAPS_SERVER_KEY;
    process.env.ENABLE_OSRM_ROUTING = 'true';
    const osrmFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ routes: [{ distance: 21300, duration: 1500 }] }),
    }) as unknown as typeof fetch;

    const osrmRes = await estimateRoadDistance(pts, osrmFetch);
    expect(osrmRes).toEqual({ distanceKm: 21.3, durationMinutes: 25, source: 'osrm' });
  });

  it('syncs Open-Meteo weather telemetry cleanly and retains simulation on network failure', async () => {
    process.env.ENABLE_LIVE_WEATHER = 'true';
    const zones = createInitialZones();

    const okFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () =>
        zones.map(() => ({
          current: {
            precipitation: 42,
            wind_speed_10m: 68,
            weather_code: 95,
            visibility: 2500,
          },
        })),
    }) as unknown as typeof fetch;

    const live = await syncLiveWeatherForZones(zones, okFetch);
    expect(live.source).toBe('open-meteo');
    expect(live.liveCount).toBe(zones.length);
    expect(live.updatedZones[0]?.weather.severity).toBe('HAZARD');

    const failFetch = vi.fn().mockRejectedValueOnce(new Error('timeout')) as unknown as typeof fetch;
    const fallback = await syncLiveWeatherForZones(zones, failFetch);
    expect(fallback.source).toBe('simulation');
    expect(fallback.liveCount).toBe(0);
  });
});
