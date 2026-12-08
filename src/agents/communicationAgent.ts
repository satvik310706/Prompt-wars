import {
  ExcludedRoadItem,
  RoutePlan,
  StockAllocation,
  UnmetDemandItem,
  UrgencyLevel,
} from '../shared/types';
import { SUPPLY_CATALOG } from '../shared/networkData';

/**
 * Communication Agent: drafts clear, factual radio/SMS dispatch bulletins
 * constrained strictly to verified routes, depot allocations, and excluded hazards.
 */
export class CommunicationAgent {
  draftBulletin(params: {
    orderId: string;
    targetZoneName: string;
    urgency: UrgencyLevel;
    status: string;
    allocations: StockAllocation[];
    unmetDemand: UnmetDemandItem[];
    routes: RoutePlan[];
    excludedRoads: ExcludedRoadItem[];
  }): string {
    if (params.routes.length === 0) {
      const closedNote = params.excludedRoads.length > 0
        ? ` Closed corridors: ${params.excludedRoads.map((e) => e.edgeName).join(', ')}.`
        : '';
      return `[HOLD ${params.orderId}] ${params.urgency} request for ${params.targetZoneName} cannot depart yet.${closedNote}`;
    }

    const cargoSummary = params.allocations
      .map((a) => `${a.quantity} ${SUPPLY_CATALOG[a.category].unit} ${SUPPLY_CATALOG[a.category].label} (${a.depotName})`)
      .join('; ');
    const fleetSummary = params.routes
      .map((r) => `${r.vehicleCallsign} via ${r.zonePath.join(' -> ')} (ETA ${r.estimatedMinutes}m, safety ${r.safetyScore}/100)`)
      .join(' | ');
    const shortfallNote =
      params.unmetDemand.length > 0
        ? ` Unmet shortfall: ${params.unmetDemand.map((u) => `${u.shortfall} ${SUPPLY_CATALOG[u.category].unit} ${u.category}`).join(', ')}.`
        : '';
    const prefix = params.status === 'PENDING_APPROVAL' ? 'PROPOSED' : 'ACTIVE';

    return `[${prefix} ${params.urgency} · ${params.orderId}] Target: ${params.targetZoneName}. Cargo: ${cargoSummary}. Fleet: ${fleetSummary}.${shortfallNote}`;
  }
}
