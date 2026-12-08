import { GeoPoint, Zone } from '../../shared/types';
import { logger } from '../loggingService';

export interface OsrmEstimate {
  distanceKm: number;
  durationMinutes: number;
  source: 'google-routes' | 'osrm' | 'graph-fallback';
}

/**
 * Builds an authentic Google Maps Turn-by-Turn Driver Navigation URL using
 * real coordinates. Works with zero API key or billing account.
 */
export function buildGoogleMapsNavigationUrl(zonePath: string[], zonesById: Map<string, Zone>): string {
  const points = zonePath
    .map((id) => zonesById.get(id)?.position)
    .filter((pt): pt is GeoPoint => Boolean(pt));

  if (points.length < 2) {
    const fallback = points[0];
    if (!fallback) return 'https://www.google.com/maps';
    return `https://www.google.com/maps/search/?api=1&query=${fallback.lat.toFixed(5)},${fallback.lng.toFixed(5)}`;
  }

  const origin = points[0]!;
  const destination = points[points.length - 1]!;
  const waypoints = points.slice(1, -1);

  const params = new URLSearchParams({
    api: '1',
    origin: `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}`,
    destination: `${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}`,
    travelmode: 'driving',
  });

  if (waypoints.length > 0) {
    params.set(
      'waypoints',
      waypoints.map((pt) => `${pt.lat.toFixed(5)},${pt.lng.toFixed(5)}`).join('|')
    );
  }

  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * Optionally enriches route distance/duration via Google Routes API v2 (if
 * GOOGLE_MAPS_SERVER_KEY is configured) or free open-source OSRM, returning
 * null cleanly on timeout or offline test runs.
 */
export async function estimateRoadDistance(
  points: GeoPoint[],
  fetchFn: typeof fetch = fetch
): Promise<OsrmEstimate | null> {
  if (points.length < 2) return null;

  const googleMapsKey = process.env.GOOGLE_MAPS_SERVER_KEY?.trim();
  if (googleMapsKey) {
    try {
      const origin = points[0]!;
      const destination = points[points.length - 1]!;
      const intermediates = points.slice(1, -1).map((p) => ({
        location: { latLng: { latitude: p.lat, longitude: p.lng } },
      }));

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      let res: Response;
      try {
        res = await fetchFn('https://routes.googleapis.com/directions/v2:computeRoutes', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': googleMapsKey,
            'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters',
          },
          body: JSON.stringify({
            origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
            destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
            intermediates: intermediates.length > 0 ? intermediates : undefined,
            travelMode: 'DRIVE',
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (res.ok) {
        const json = (await res.json()) as {
          routes?: Array<{ distanceMeters?: number; duration?: string }>;
        };
        const route = json.routes?.[0];
        if (route?.distanceMeters && route.duration) {
          const seconds = Number(route.duration.replace('s', '')) || 0;
          return {
            distanceKm: Math.round((route.distanceMeters / 1000) * 10) / 10,
            durationMinutes: Math.max(1, Math.round(seconds / 60)),
            source: 'google-routes',
          };
        }
      }
    } catch (err) {
      logger.warn('GoogleMapsService', 'Google Routes lookup skipped; trying OSRM fallback', {
        reason: err instanceof Error ? err.message : 'unknown',
      });
    }
  }

  if (process.env.ENABLE_OSRM_ROUTING !== 'true') {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const coords = points.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
    const res = await fetchFn(
      `https://router.project-osrm.org/route/v1/driving/${coords}?overview=false`,
      { signal: controller.signal }
    );
    if (!res.ok) return null;

    const json = (await res.json()) as {
      routes?: Array<{ distance?: number; duration?: number }>;
    };
    const route = json.routes?.[0];
    if (route?.distance && route.duration) {
      return {
        distanceKm: Math.round((route.distance / 1000) * 10) / 10,
        durationMinutes: Math.max(1, Math.round(route.duration / 60)),
        source: 'osrm',
      };
    }
  } catch (err) {
    logger.warn('GoogleMapsService', 'OSRM road estimate fallback unavailable', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
    return null;
  } finally {
    clearTimeout(timer);
  }

  return null;
}
