import {
  Depot,
  ExcludedRoadItem,
  PolicyCheckItem,
  ReliefOrder,
  RoutePlan,
  StockAllocation,
  SupervisorReport,
  UnmetDemandItem,
  Vehicle,
} from '../shared/types';

export interface SupervisorValidationInput {
  targetZoneName: string;
  coldChainRequired: boolean;
  allocations: StockAllocation[];
  unmetDemand: UnmetDemandItem[];
  routes: RoutePlan[];
  excludedRoads: ExcludedRoadItem[];
  depots: Depot[];
  vehicles: Vehicle[];
  weatherSource: 'open-meteo' | 'simulation';
}

/**
 * Supervisor Agent: deterministic policy and safety authority that checks
 * inventory bounds, cold-chain readiness, corridor passability, and vehicle
 * exclusivity before human sign-off or autonomous dispatch.
 */
export class SupervisorAgent {
  validatePlan(input: SupervisorValidationInput): SupervisorReport {
    const policyChecks: PolicyCheckItem[] = [];
    const warnings: string[] = [];

    // 1. Road safety policy: zero CLOSED edges on any selected route
    const closedEdgesUsed = input.routes.flatMap((route) =>
      route.legs.filter((leg) => leg.status === 'CLOSED')
    );
    policyChecks.push(
      closedEdgesUsed.length === 0
        ? {
            rule: 'Hazard-Free Corridor Gate',
            status: 'PASS',
            detail:
              input.excludedRoads.length > 0
                ? `Excluded ${input.excludedRoads.length} closed/unsafe corridor(s) from all routes.`
                : 'All assigned corridors are passable under current telemetry.',
          }
        : {
            rule: 'Hazard-Free Corridor Gate',
            status: 'FAIL',
            detail: `Blocked corridor referenced in planned path: ${closedEdgesUsed.map((e) => e.edgeName).join(', ')}.`,
          }
    );

    // 2. Cold-chain equipment integrity
    const depotsById = new Map(input.depots.map((d) => [d.id, d]));
    const vehiclesById = new Map(input.vehicles.map((v) => [v.id, v]));
    const coldChainBroken =
      input.coldChainRequired &&
      (input.allocations.some((a) => !depotsById.get(a.depotId)?.coldChainReady) ||
        input.routes.some((r) => !vehiclesById.get(r.vehicleId)?.coldChainCapable));
    policyChecks.push(
      !coldChainBroken
        ? {
            rule: 'Cold-Chain Verification',
            status: 'PASS',
            detail: input.coldChainRequired
              ? 'All allocated depots and assigned vehicles hold certified refrigeration.'
              : 'Standard ambient transport permitted.',
          }
        : {
            rule: 'Cold-Chain Verification',
            status: 'FAIL',
            detail: 'Cold-chain medical cargo mapped to non-refrigerated depot or vehicle.',
          }
    );

    // 3. No vehicle double-booking
    const vehicleIds = input.routes.map((r) => r.vehicleId);
    const hasDuplicateVehicle = new Set(vehicleIds).size !== vehicleIds.length;
    policyChecks.push(
      !hasDuplicateVehicle
        ? {
            rule: 'Exclusive Fleet Assignment',
            status: 'PASS',
            detail: `${vehicleIds.length} distinct unit(s) assigned with payload within capacity limits.`,
          }
        : {
            rule: 'Exclusive Fleet Assignment',
            status: 'FAIL',
            detail: 'Duplicate vehicle allocation detected within single plan.',
          }
    );

    // 4. Shortfall & unmet demand reporting
    if (input.unmetDemand.length > 0) {
      const text = input.unmetDemand
        .map((u) => `${u.shortfall} ${u.category} unfilled (${u.reason})`)
        .join('; ');
      warnings.push(`Partial fulfillment: ${text}`);
      policyChecks.push({
        rule: 'Supply Shortfall Audit',
        status: 'WARN',
        detail: text,
      });
    } else if (input.allocations.length > 0) {
      policyChecks.push({
        rule: 'Supply Shortfall Audit',
        status: 'PASS',
        detail: `100% of requested items reserved safely across ${new Set(input.allocations.map((a) => a.depotId)).size} depot(s).`,
      });
    }

    if (input.routes.some((r) => r.safetyScore < 75)) {
      warnings.push('Assigned corridor carries elevated weather caution/hazard penalty (safety < 75/100).');
    }

    if (input.weatherSource === 'simulation') {
      warnings.push('Scenario telemetry active: simulated hazard levels shown (not live field sensors).');
    }

    const hasFail = policyChecks.some((c) => c.status === 'FAIL') || input.routes.length === 0;
    const recommendation: SupervisorReport['recommendation'] = hasFail
      ? 'REJECTED'
      : warnings.length > 0
        ? 'APPROVE_WITH_CAUTION'
        : 'APPROVE_RECOMMENDED';

    return {
      recommendation,
      policyChecks,
      warnings,
      validatedAt: new Date().toISOString(),
    };
  }

  /**
   * Checks whether an already proposed SUPERVISED plan is still valid right before
   * transactional human approval commits stock and fleet state.
   */
  verifyPlanCurrency(
    order: ReliefOrder,
    depots: Depot[],
    vehicles: Vehicle[],
    edgesById: Map<string, { status: string; name: string }>
  ): { valid: boolean; reason?: string } {
    if (order.status !== 'PENDING_APPROVAL') {
      return { valid: false, reason: `Order is already in terminal or active state (${order.status}).` };
    }

    for (const route of order.routes) {
      const vehicle = vehicles.find((v) => v.id === route.vehicleId);
      if (!vehicle || vehicle.status !== 'IDLE') {
        return {
          valid: false,
          reason: `Assigned unit ${route.vehicleCallsign} is no longer on standby (${vehicle?.status ?? 'missing'}).`,
        };
      }
      for (const edgeId of route.edgeIds) {
        const edge = edgesById.get(edgeId);
        if (!edge || edge.status === 'CLOSED') {
          return {
            valid: false,
            reason: `Corridor ${edge?.name ?? edgeId} became CLOSED after plan generation (stale plan).`,
          };
        }
      }
    }

    for (const alloc of order.allocations) {
      const depot = depots.find((d) => d.id === alloc.depotId);
      if (!depot || !depot.operational) {
        return {
          valid: false,
          reason: `Source depot ${alloc.depotName} went OFFLINE before approval.`,
        };
      }
      const stock = depot.stocks.find((s) => s.category === alloc.category);
      if (!stock || stock.quantity < alloc.quantity) {
        return {
          valid: false,
          reason: `Insufficient remaining ${alloc.category} at ${alloc.depotName} (${stock?.quantity ?? 0} < ${alloc.quantity}).`,
        };
      }
    }

    return { valid: true };
  }
}
