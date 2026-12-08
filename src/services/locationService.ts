import { logger } from './loggingService';

export interface GeocodedLocation {
  name: string;
  admin1?: string;
  country?: string;
  lat: number;
  lng: number;
}

/**
 * Searches real global cities/places via Open-Meteo's free open Geocoding API
 * (zero API key required, graceful fallback on offline test runs).
 */
export async function searchLocations(
  query: string,
  fetchFn: typeof fetch = fetch
): Promise<GeocodedLocation[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trimmed)}&count=6&language=en&format=json`;
    const res = await fetchFn(url, { signal: controller.signal });

    if (!res.ok) {
      throw new Error(`Geocoding HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      results?: Array<{
        name: string;
        admin1?: string;
        country?: string;
        latitude: number;
        longitude: number;
      }>;
    };

    return (data.results ?? []).map((item) => ({
      name: item.name,
      admin1: item.admin1,
      country: item.country,
      lat: item.latitude,
      lng: item.longitude,
    }));
  } catch (err) {
    logger.warn('LocationService', 'Geocoding lookup failed', {
      query: trimmed,
      reason: err instanceof Error ? err.message : 'unknown',
    });
    return [];
  } finally {
    clearTimeout(timer);
  }
}
