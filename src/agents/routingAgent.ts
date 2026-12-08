import {
  RoadEdge,
  RouteLeg,
  RoutePlan,
  Vehicle,
  Zone,
} from '../shared/types';
import { buildGoogleMapsNavigationUrl } from '../services/google/mapsService';

interface GraphNeighbor {
  nextZoneId: string;
  edge: RoadEdge;
}

function isEdgeAllowedForVehicle(edge: RoadEdge, vehicle: Vehicle): boolean {
  if (edge.status === 'CLOSED') return false;

  if (edge.terrain === 'air_corridor') {
    return vehicle.vehicleClass === 'relief_drone';
  }

  if (edge.status === 'HAZARD') {
    // Non-amphibious road vehicles avoid severe hazard coastal bridges/causeways unless amphibious or aerial
    if (
      (edge.terrain === 'bridge' || edge.terrain === 'coastal_causeway') &&
      vehicle.vehicleClass !== 'amphibious_4x4' &&
      vehicle.vehicleClass !== 'relief_drone'
    ) {
      return false;
    }
  }

  return true;
}

function computeEdgeCostMinutes(edge: RoadEdge, vehicle: Vehicle): number {
  const terrainFactor =
    vehicle.vehicleClass === 'amphibious_4x4' && edge.status === 'HAZARD'
      ? 1.25
      : edge.hazardMultiplier;
  return (edge.baseMinutes * terrainFactor) / vehicle.speedMultiplier;
}

/**
 * Routing & Fleet Logistics Agent: computes hazard-weighted shortest safe paths
 * using O(E log V) Dijkstra routing with terrain, cold-chain, payload, and
 * range constraints, plus autonomous mid-transit re-routing when roads degrade.
 */
export class RoutingAgent {
  findSafestPath(
    startZoneId: string,
    targetZoneId: string,
    vehicle: Vehicle,
    zones: Zone[],
    edges: RoadEdge[]
  ): RoutePlan | null {
    const zonesById = new Map(zones.map((z) => [z.id, z]));
    if (!zonesById.has(startZoneId) || !zonesById.has(targetZoneId)) {
      return null;
    }

    if (startZoneId === targetZoneId) {
      return {
        vehicleId: vehicle.id,
        vehicleCallsign: vehicle.callsign,
        vehicleClass: vehicle.vehicleClass,
        fromZoneId: startZoneId,
        toZoneId: targetZoneId,
        zonePath: [startZoneId],
        edgeIds: [],
        legs: [],
        totalDistanceKm: 0,
        estimatedMinutes: 2,
        safetyScore: 100,
        googleMapsNavUrl: buildGoogleMapsNavigationUrl([startZoneId], zonesById),
      };
    }

    const adjacency = new Map<string, GraphNeighbor[]>();
    for (const zone of zones) {
      adjacency.set(zone.id, []);
    }
    for (const edge of edges) {
      if (!isEdgeAllowedForVehicle(edge, vehicle)) continue;
      adjacency.get(edge.fromZoneId)?.push({ nextZoneId: edge.toZoneId, edge });
      adjacency.get(edge.toZoneId)?.push({ nextZoneId: edge.fromZoneId, edge });
    }

    // Binary min-heap priority queue Dijkstra: O((V + E) log V)
    const dist = new Map<string, number>([[startZoneId, 0]]);
    const prev = new Map<string, { zoneId: string; edge: RoadEdge }>();
    const visited = new Set<string>();
    const heap: Array<{ zoneId: string; cost: number }> = [{ zoneId: startZoneId, cost: 0 }];

    const heapPush = (node: { zoneId: string; cost: number }): void => {
      heap.push(node);
      let idx = heap.length - 1;
      while (idx > 0) {
        const parent = (idx - 1) >> 1;
        if (heap[parent]!.cost <= heap[idx]!.cost) break;
        [heap[parent], heap[idx]] = [heap[idx]!, heap[parent]!];
        idx = parent;
      }
    };

    const heapPop = (): { zoneId: string; cost: number } | undefined => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length > 0 && last) {
        heap[0] = last;
        let idx = 0;
        const len = heap.length;
        while (true) {
          let smallest = idx;
          const left = idx * 2 + 1;
          const right = idx * 2 + 2;
          if (left < len && heap[left]!.cost < heap[smallest]!.cost) smallest = left;
          if (right < len && heap[right]!.cost < heap[smallest]!.cost) smallest = right;
          if (smallest === idx) break;
          [heap[idx], heap[smallest]] = [heap[smallest]!, heap[idx]!];
          idx = smallest;
        }
      }
      return top;
    };

    while (heap.length > 0) {
      const current = heapPop()!;
      if (visited.has(current.zoneId)) continue;
      visited.add(current.zoneId);

      if (current.zoneId === targetZoneId) break;

      for (const neighbor of adjacency.get(current.zoneId) ?? []) {
        if (visited.has(neighbor.nextZoneId)) continue;
        const stepCost = computeEdgeCostMinutes(neighbor.edge, vehicle);
        const candidateCost = current.cost + stepCost;
        if (candidateCost < (dist.get(neighbor.nextZoneId) ?? Infinity)) {
          dist.set(neighbor.nextZoneId, candidateCost);
          prev.set(neighbor.nextZoneId, { zoneId: current.zoneId, edge: neighbor.edge });
          heapPush({ zoneId: neighbor.nextZoneId, cost: candidateCost });
        }
      }
    }

    if (!prev.has(targetZoneId)) {
      return null;
    }

    const zonePath: string[] = [];
    const edgeIds: string[] = [];
    const legs: RouteLeg[] = [];
    let totalDistanceKm = 0;
    let estimatedMinutes = 0;
    let hazardPenaltySum = 0;

    let cursor = targetZoneId;
    while (cursor !== startZoneId) {
      const step = prev.get(cursor);
      if (!step) break;
      const legMinutes = Math.max(1, Math.round(computeEdgeCostMinutes(step.edge, vehicle)));
      zonePath.unshift(cursor);
      edgeIds.unshift(step.edge.id);
      legs.unshift({
        edgeId: step.edge.id,
        edgeName: step.edge.name,
        fromZoneId: step.zoneId,
        toZoneId: cursor,
        distanceKm: step.edge.distanceKm,
        estimatedMinutes: legMinutes,
        status: step.edge.status,
      });
      totalDistanceKm += step.edge.distanceKm;
      estimatedMinutes += legMinutes;
      if (step.edge.status === 'HAZARD') hazardPenaltySum += 18;
      else if (step.edge.status === 'CAUTION') hazardPenaltySum += 6;
      cursor = step.zoneId;
    }
    zonePath.unshift(startZoneId);

    if (totalDistanceKm > vehicle.rangeKm) {
      return null;
    }

    return {
      vehicleId: vehicle.id,
      vehicleCallsign: vehicle.callsign,
      vehicleClass: vehicle.vehicleClass,
      fromZoneId: startZoneId,
      toZoneId: targetZoneId,
      zonePath,
      edgeIds,
      legs,
      totalDistanceKm,
      estimatedMinutes,
      safetyScore: Math.max(35, 100 - hazardPenaltySum),
      googleMapsNavUrl: buildGoogleMapsNavigationUrl(zonePath, zonesById),
    };
  }

  assignVehicleForDepot(
    depotZoneId: string,
    targetZoneId: string,
    payloadKg: number,
    coldChainRequired: boolean,
    vehicles: Vehicle[],
    zones: Zone[],
    edges: RoadEdge[],
    reservedVehicleIds: Set<string>
  ): RoutePlan | null {
    const candidates = vehicles.filter(
      (v) =>
        v.status === 'IDLE' &&
        !reservedVehicleIds.has(v.id) &&
        (!coldChainRequired || v.coldChainCapable) &&
        v.maxPayloadKg >= payloadKg
    );

    const zonesById = new Map(zones.map((z) => [z.id, z]));
    let bestPlan: RoutePlan | null = null;
    let bestScore = Infinity;

    for (const vehicle of candidates) {
      // Include repositioning distance if idle vehicle is at a nearby hub
      const reposition =
        vehicle.currentZoneId === depotZoneId
          ? null
          : this.findSafestPath(vehicle.currentZoneId, depotZoneId, vehicle, zones, edges);
      if (vehicle.currentZoneId !== depotZoneId && !reposition) continue;

      const delivery = this.findSafestPath(depotZoneId, targetZoneId, vehicle, zones, edges);
      if (!delivery) continue;

      const combinedDistance = (reposition?.totalDistanceKm ?? 0) + delivery.totalDistanceKm;
      if (combinedDistance > vehicle.rangeKm) continue;

      const combinedMinutes = (reposition?.estimatedMinutes ?? 0) + delivery.estimatedMinutes;
      const combinedSafety = reposition
        ? Math.min(reposition.safetyScore, delivery.safetyScore)
        : delivery.safetyScore;
      const combinedPath = reposition
        ? [...reposition.zonePath.slice(0, -1), ...delivery.zonePath]
        : delivery.zonePath;
      const combinedEdges = reposition
        ? [...reposition.edgeIds, ...delivery.edgeIds]
        : delivery.edgeIds;
      const combinedLegs = reposition ? [...reposition.legs, ...delivery.legs] : delivery.legs;

      // Strongly prefer vehicles already staged at the depot and high safety scores
      const stagedBonus = reposition === null ? -8 : 0;
      const score = combinedMinutes + stagedBonus - combinedSafety * 0.2;
      if (score < bestScore) {
        bestScore = score;
        bestPlan = {
          ...delivery,
          fromZoneId: vehicle.currentZoneId,
          zonePath: combinedPath,
          edgeIds: combinedEdges,
          legs: combinedLegs,
          totalDistanceKm: combinedDistance,
          estimatedMinutes: combinedMinutes,
          safetyScore: combinedSafety,
          googleMapsNavUrl: buildGoogleMapsNavigationUrl(combinedPath, zonesById),
        };
      }
    }

    return bestPlan;
  }

  /**
   * Autonomously re-routes any in-transit vehicle whose remaining corridor hits
   * a closed or dangerous hazard segment.
   */
  rerouteImpactedVehicles(
    vehicles: Vehicle[],
    impactedVehicleIds: string[],
    zones: Zone[],
    edges: RoadEdge[]
  ): Array<{ vehicle: Vehicle; oldPath: string[]; newPlan: RoutePlan | null }> {
    const impactedSet = new Set(impactedVehicleIds);
    const updates: Array<{ vehicle: Vehicle; oldPath: string[]; newPlan: RoutePlan | null }> = [];

    for (const vehicle of vehicles) {
      if (!impactedSet.has(vehicle.id)) continue;
      const targetZoneId = vehicle.activeRouteZoneIds[vehicle.activeRouteZoneIds.length - 1];
      if (!targetZoneId) continue;

      const oldPath = [...vehicle.activeRouteZoneIds];
      const newPlan = this.findSafestPath(vehicle.currentZoneId, targetZoneId, vehicle, zones, edges);

      if (newPlan) {
        vehicle.activeRouteZoneIds = newPlan.zonePath;
        vehicle.activeRouteEdgeIds = newPlan.edgeIds;
        vehicle.remainingMinutes = newPlan.estimatedMinutes;
        vehicle.totalRouteMinutes = Math.max(vehicle.totalRouteMinutes, newPlan.estimatedMinutes);
        vehicle.status = 'REROUTED';
        vehicle.googleMapsNavUrl = newPlan.googleMapsNavUrl;
      } else {
        vehicle.status = 'DELAYED';
      }

      updates.push({ vehicle, oldPath, newPlan });
    }

    return updates;
  }
}
