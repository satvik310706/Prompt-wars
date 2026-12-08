import { RoadStatus, WeatherCondition, Zone } from '../shared/types';
import { logger } from './loggingService';

function classifySeverity(rainfallMmHr: number, windKmh: number, floodDepthCm: number): RoadStatus {
  if (floodDepthCm >= 32 || windKmh >= 85 || rainfallMmHr >= 65) return 'CLOSED';
  if (floodDepthCm >= 20 || windKmh >= 62 || rainfallMmHr >= 38) return 'HAZARD';
  if (floodDepthCm >= 10 || windKmh >= 38 || rainfallMmHr >= 18) return 'CAUTION';
  return 'CLEAR';
}

function describeWeatherCode(code: number, rainfallMmHr: number, windKmh: number): string {
  if (code >= 95 || windKmh >= 65) return 'Severe thunderstorm & squall';
  if (code >= 63 || rainfallMmHr >= 25) return 'Heavy monsoon rainfall';
  if (code >= 51 || rainfallMmHr >= 5) return 'Light to moderate rain';
  if (code >= 45) return 'Coastal fog / reduced visibility';
  return 'Partly cloudy coastal conditions';
}

/**
 * Fetches live regional weather from Open-Meteo (zero API key required).
 * Safely falls back to existing simulated telemetry when offline or disabled.
 */
export async function syncLiveWeatherForZones(
  zones: Zone[],
  fetchFn: typeof fetch = fetch
): Promise<{ updatedZones: Zone[]; liveCount: number; source: 'open-meteo' | 'simulation' }> {
  if (process.env.ENABLE_LIVE_WEATHER === 'false') {
    return { updatedZones: zones, liveCount: 0, source: 'simulation' };
  }

  const lats = zones.map((z) => z.position.lat.toFixed(4)).join(',');
  const lngs = zones.map((z) => z.position.lng.toFixed(4)).join(',');
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lngs}&current=precipitation,wind_speed_10m,weather_code,visibility`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetchFn(url, { signal: controller.signal });

    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }

    const raw = (await res.json()) as
      | Array<{
          current?: {
            precipitation?: number;
            wind_speed_10m?: number;
            weather_code?: number;
            visibility?: number;
          };
        }>
      | {
          current?: {
            precipitation?: number;
            wind_speed_10m?: number;
            weather_code?: number;
            visibility?: number;
          };
        };

    const entries = Array.isArray(raw) ? raw : [raw];
    const now = new Date().toISOString();
    let liveCount = 0;

    const updatedZones = zones.map((zone, idx) => {
      const current = entries[idx]?.current;
      if (!current) return zone;
      liveCount += 1;

      const rainfallMmHr = Math.max(zone.weather.rainfallMmHr * 0.4, Number(current.precipitation ?? 0));
      const windKmh = Math.max(zone.weather.windKmh * 0.5, Number(current.wind_speed_10m ?? 15));
      const visibilityKm = Math.max(
        1,
        Math.round(((Number(current.visibility ?? 8000) / 1000) + Number.EPSILON) * 10) / 10
      );
      const floodDepthCm = Math.max(
        zone.weather.floodDepthCm,
        Math.round(rainfallMmHr * 0.45)
      );
      const severity = classifySeverity(rainfallMmHr, windKmh, floodDepthCm);

      const weather: WeatherCondition = {
        rainfallMmHr: Math.round(rainfallMmHr * 10) / 10,
        windKmh: Math.round(windKmh * 10) / 10,
        floodDepthCm,
        visibilityKm,
        summary: describeWeatherCode(Number(current.weather_code ?? 0), rainfallMmHr, windKmh),
        severity,
        source: 'open-meteo',
        updatedAt: now,
      };

      return { ...zone, weather };
    });

    logger.info('WeatherService', 'Synced live telemetry from Open-Meteo', { liveCount });
    return { updatedZones, liveCount, source: liveCount > 0 ? 'open-meteo' : 'simulation' };
  } catch (err) {
    logger.warn('WeatherService', 'Live Open-Meteo sync unavailable; retaining simulation weather', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
    return { updatedZones: zones, liveCount: 0, source: 'simulation' };
  } finally {
    clearTimeout(timer);
  }
}
