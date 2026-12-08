import { RoadEdge, RoadStatus, ScenarioTriggerId, Vehicle, Zone } from '../shared/types';

export interface WeatherEvaluationResult {
  edges: RoadEdge[];
  alerts: Array<{
    edgeId: string;
    edgeName: string;
    status: RoadStatus;
    reason: string;
  }>;
  impactedVehicleIds: string[];
}

function edgeStatusFromWeather(edge: RoadEdge, fromZone: Zone, toZone: Zone): {
  status: RoadStatus;
  multiplier: number;
  closureReason?: string;
} {
  const maxFlood = Math.max(fromZone.weather.floodDepthCm, toZone.weather.floodDepthCm);
  const maxWind = Math.max(fromZone.weather.windKmh, toZone.weather.windKmh);

  if (edge.terrain === 'air_corridor') {
    if (maxWind >= edge.windThresholdKmh) {
      return {
        status: 'CLOSED',
        multiplier: Infinity,
        closureReason: `Sustained gusts ${Math.round(maxWind)} km/h exceed aerial flight limit (${edge.windThresholdKmh} km/h)`,
      };
    }
    if (maxWind >= edge.windThresholdKmh * 0.72) {
      return { status: 'HAZARD', multiplier: 1.6 };
    }
    return { status: 'CLEAR', multiplier: 1.1 };
  }

  if (maxFlood >= edge.floodThresholdCm || maxWind >= edge.windThresholdKmh) {
    return {
      status: 'CLOSED',
      multiplier: Infinity,
      closureReason:
        maxFlood >= edge.floodThresholdCm
          ? `Flood depth ${maxFlood} cm exceeds road deck limit (${edge.floodThresholdCm} cm)`
          : `Wind speed ${Math.round(maxWind)} km/h exceeds safe corridor limit`,
    };
  }

  if (maxFlood >= edge.floodThresholdCm * 0.72 || maxWind >= edge.windThresholdKmh * 0.78) {
    return {
      status: 'HAZARD',
      multiplier: 2.25,
      closureReason: `High waterlogging (${maxFlood} cm) along ${edge.terrain.replace('_', ' ')}`,
    };
  }

  if (maxFlood >= edge.floodThresholdCm * 0.45 || maxWind >= edge.windThresholdKmh * 0.52) {
    return { status: 'CAUTION', multiplier: 1.35 };
  }

  return { status: 'CLEAR', multiplier: 1.0 };
}

/**
 * Weather & Hazard Intelligence Agent: evaluates live/simulated weather across
 * zones, recalculates road passability & hazard penalties, and detects active
 * convoys whose upcoming path hits a closed or newly hazardous corridor.
 */
export class WeatherHazardAgent {
  evaluateNetwork(zones: Zone[], edges: RoadEdge[], vehicles: Vehicle[]): WeatherEvaluationResult {
    const zonesById = new Map(zones.map((z) => [z.id, z]));
    const alerts: WeatherEvaluationResult['alerts'] = [];

    const updatedEdges = edges.map((edge) => {
      const fromZone = zonesById.get(edge.fromZoneId);
      const toZone = zonesById.get(edge.toZoneId);
      if (!fromZone || !toZone) return edge;

      const evaluated = edgeStatusFromWeather(edge, fromZone, toZone);
      if (
        (evaluated.status === 'CLOSED' || evaluated.status === 'HAZARD') &&
        evaluated.status !== edge.status
      ) {
        alerts.push({
          edgeId: edge.id,
          edgeName: edge.name,
          status: evaluated.status,
          reason: evaluated.closureReason ?? `Corridor degraded to ${evaluated.status}`,
        });
      }

      return {
        ...edge,
        status: evaluated.status,
        hazardMultiplier: evaluated.multiplier,
        closureReason: evaluated.closureReason,
      };
    });

    const edgesById = new Map(updatedEdges.map((e) => [e.id, e]));
    const impactedVehicleIds: string[] = [];

    for (const vehicle of vehicles) {
      if (vehicle.status !== 'EN_ROUTE' && vehicle.status !== 'REROUTED') continue;
      const progressRatio =
        vehicle.totalRouteMinutes > 0
          ? Math.max(0, Math.min(1, 1 - vehicle.remainingMinutes / vehicle.totalRouteMinutes))
          : 0;
      const edgeStartIdx = Math.min(
        Math.max(0, vehicle.activeRouteEdgeIds.length - 1),
        Math.floor(progressRatio * vehicle.activeRouteEdgeIds.length)
      );
      const remainingEdgeIds = vehicle.activeRouteEdgeIds.slice(edgeStartIdx);
      const hitsDanger = remainingEdgeIds.some((edgeId) => {
        const edge = edgesById.get(edgeId);
        if (!edge) return false;
        if (edge.status === 'CLOSED') return true;
        if (
          edge.status === 'HAZARD' &&
          vehicle.vehicleClass !== 'amphibious_4x4' &&
          vehicle.vehicleClass !== 'relief_drone'
        ) {
          return true;
        }
        return false;
      });
      if (hitsDanger) {
        impactedVehicleIds.push(vehicle.id);
      }
    }

    return { edges: updatedEdges, alerts, impactedVehicleIds };
  }

  applyScenarioToZones(zones: Zone[], scenarioId: ScenarioTriggerId): {
    zones: Zone[];
    description: string;
  } {
    const now = new Date().toISOString();
    const cloned = zones.map((z) => ({ ...z, weather: { ...z.weather, updatedAt: now } }));

    const patchZone = (
      id: string,
      patch: Partial<Zone['weather']>
    ): void => {
      const target = cloned.find((z) => z.id === id);
      if (target) {
        Object.assign(target.weather, patch, { source: 'simulation', updatedAt: now });
      }
    };

    switch (scenarioId) {
      case 'flash_flood_harbor':
        patchZone('zone-harbor', {
          rainfallMmHr: 74,
          windKmh: 66,
          floodDepthCm: 34,
          visibilityKm: 1.8,
          summary: 'Flash flood surge submerging Salt Creek Bridge',
          severity: 'CLOSED',
        });
        return {
          zones: cloned,
          description: 'Flash flood surge hit Harbor Ward (34 cm flood depth), closing Salt Creek Harbor Bridge.',
        };

      case 'bridge_collapse_riverbend':
        patchZone('zone-riverbend', {
          rainfallMmHr: 68,
          windKmh: 62,
          floodDepthCm: 36,
          visibilityKm: 2.0,
          summary: 'Severe river overflow flooding canal & bridge approaches',
          severity: 'CLOSED',
        });
        return {
          zones: cloned,
          description: 'Godavari Riverbend water surged to 36 cm, closing West Canal Highway & South Bridge.',
        };

      case 'cyclone_squall':
        patchZone('zone-eastcamp', {
          rainfallMmHr: 82,
          windKmh: 88,
          floodDepthCm: 38,
          visibilityKm: 1.1,
          summary: 'Cyclone landfall squall & coastal flooding',
          severity: 'CLOSED',
        });
        patchZone('zone-hopeisland', {
          rainfallMmHr: 76,
          windKmh: 96,
          floodDepthCm: 32,
          visibilityKm: 0.9,
          summary: 'Extreme coastal gale grounding aerial corridor',
          severity: 'CLOSED',
        });
        return {
          zones: cloned,
          description: 'Cyclone squall hit East Flood Camp & Hope Island (96 km/h gusts), triggering coastal closures.',
        };

      case 'medical_surge_island':
        patchZone('zone-hopeisland', {
          rainfallMmHr: 42,
          windKmh: 58,
          floodDepthCm: 24,
          visibilityKm: 2.8,
          summary: 'High surf isolating island clinic (aerial corridor open)',
          severity: 'HAZARD',
        });
        return {
          zones: cloned,
          description: 'High surf isolated Hope Island clinic; Hope Island Air-Sea Corridor remains flyable (58 km/h wind).',
        };

      default:
        return { zones: cloned, description: 'Scenario applied.' };
    }
  }
}
