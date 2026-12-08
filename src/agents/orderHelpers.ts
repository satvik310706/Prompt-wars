import {
  ExecutionMode,
  ReliefOrder,
  RequestedItem,
  RoutePlan,
  StockAllocation,
  SwarmStateSnapshot,
  UnmetDemandItem,
  Vehicle,
} from '../shared/types';
import { RoutingAgent } from './routingAgent';

export function buildUnmetDemand(
  requestedItems: RequestedItem[],
  committed: StockAllocation[],
  reason: string
): UnmetDemandItem[] {
  const counts = new Map<string, number>();
  for (const a of committed) counts.set(a.category, (counts.get(a.category) ?? 0) + a.quantity);
  const out: UnmetDemandItem[] = [];
  for (const item of requestedItems) {
    const allocated = counts.get(item.category) ?? 0;
    if (allocated < item.quantity) {
      out.push({
        category: item.category,
        requested: item.quantity,
        allocated,
        shortfall: item.quantity - allocated,
        reason,
      });
    }
  }
  return out;
}

export function recordOrderInRingBuffer(
  orders: ReliefOrder[],
  order: ReliefOrder,
  maxOrders: number
): void {
  orders.unshift(order);
  if (orders.length > maxOrders) {
    orders.length = maxOrders;
  }
}

export function buildPlanningAssumptions(weatherSource: 'open-meteo' | 'simulation'): string[] {
  return [
    'Stock allocations respect depot cold-chain capability and protect 25% emergency clinic reserve floors.',
    'Closed/flooded corridors are strictly excluded from vehicle Dijkstra routing.',
    weatherSource === 'open-meteo'
      ? 'Weather feeds are synced live from Open-Meteo; road/flood depth triggers remain simulated decision-support models.'
      : 'All disaster flood depths, depot stocks, and road closures in scenario mode are synthetic demonstration models.',
  ];
}

export function applyRoutePlanToVehicle(
  vehicle: Vehicle,
  plan: RoutePlan,
  orderId: string
): void {
  vehicle.status = 'EN_ROUTE';
  vehicle.activeRouteZoneIds = plan.zonePath;
  vehicle.activeRouteEdgeIds = plan.edgeIds;
  vehicle.remainingMinutes = plan.estimatedMinutes;
  vehicle.totalRouteMinutes = plan.estimatedMinutes;
  vehicle.assignedOrderId = orderId;
  vehicle.googleMapsNavUrl = plan.googleMapsNavUrl;
}

export function assignVehiclesForDepotAllocations(params: {
  allocations: StockAllocation[];
  targetZoneId: string;
  orderId: string;
  executionMode: ExecutionMode;
  state: SwarmStateSnapshot;
  routingAgent: RoutingAgent;
  onRouteComputed: (plan: RoutePlan) => void;
}): {
  routes: RoutePlan[];
  committedAllocations: StockAllocation[];
  rolledBackAllocations: StockAllocation[];
} {
  const { allocations, targetZoneId, orderId, executionMode, state, routingAgent, onRouteComputed } = params;

  const allocationsByDepot = new Map<string, StockAllocation[]>();
  for (const alloc of allocations) {
    const list = allocationsByDepot.get(alloc.depotId) ?? [];
    list.push(alloc);
    allocationsByDepot.set(alloc.depotId, list);
  }

  const reservedVehicleIds = new Set<string>();
  const routes: RoutePlan[] = [];
  const committedAllocations: StockAllocation[] = [];
  const rolledBackAllocations: StockAllocation[] = [];

  for (const [, depotAllocs] of allocationsByDepot.entries()) {
    if (depotAllocs.length === 0) continue;

    const tryAssignBatch = (batch: StockAllocation[]): RoutePlan | null => {
      const batchZoneId = batch[0]?.zoneId;
      if (!batchZoneId) return null;
      const batchPayload = batch.reduce((sum, a) => sum + a.weightKg, 0);
      const batchColdChain = batch.some((a) => a.category === 'insulin_cold_chain');
      return routingAgent.assignVehicleForDepot(
        batchZoneId,
        targetZoneId,
        batchPayload,
        batchColdChain,
        state.vehicles,
        state.zones,
        state.edges,
        reservedVehicleIds
      );
    };

    const singlePlan = tryAssignBatch(depotAllocs);
    const assignedBatches: Array<{ batch: StockAllocation[]; plan: RoutePlan }> = [];

    if (singlePlan) {
      assignedBatches.push({ batch: depotAllocs, plan: singlePlan });
    } else if (depotAllocs.length > 1) {
      for (const alloc of depotAllocs) {
        const splitPlan = tryAssignBatch([alloc]);
        if (splitPlan) {
          reservedVehicleIds.add(splitPlan.vehicleId);
          assignedBatches.push({ batch: [alloc], plan: splitPlan });
        } else {
          rolledBackAllocations.push(alloc);
        }
      }
    } else {
      rolledBackAllocations.push(...depotAllocs);
    }

    for (const { batch, plan } of assignedBatches) {
      reservedVehicleIds.add(plan.vehicleId);
      routes.push(plan);
      committedAllocations.push(...batch);

      if (executionMode === 'auto') {
        const vehicle = state.vehicles.find((v) => v.id === plan.vehicleId);
        if (vehicle) {
          applyRoutePlanToVehicle(vehicle, plan, orderId);
        }
      }

      onRouteComputed(plan);
    }
  }

  return { routes, committedAllocations, rolledBackAllocations };
}
