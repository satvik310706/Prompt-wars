import {
  Depot,
  RequestedItem,
  StockAllocation,
  SupplyCategory,
  UrgencyLevel,
  Zone,
} from '../shared/types';
import { SUPPLY_CATALOG } from '../shared/networkData';

export interface InventoryReservationResult {
  allocations: StockAllocation[];
  unfulfilled: RequestedItem[];
  splitAcrossDepots: boolean;
  usedReserveBuffer: boolean;
  guardNotes: string[];
}

function approxDistanceSq(a: Zone | undefined, b: Zone | undefined): number {
  if (!a || !b) return Number.MAX_SAFE_INTEGER;
  const dx = a.position.x - b.position.x;
  const dy = a.position.y - b.position.y;
  return dx * dx + dy * dy;
}

/**
 * Inventory & Depot Agent: searches operational regional suppliers, enforces
 * cold-chain capability and reserve-floor protection, splits large orders across
 * multiple depots when needed, and performs atomic reservation/rollback.
 */
export class InventoryAgent {
  allocate(
    depots: Depot[],
    zones: Zone[],
    targetZoneId: string,
    items: RequestedItem[],
    urgency: UrgencyLevel,
    coldChainRequired: boolean
  ): InventoryReservationResult {
    const zonesById = new Map(zones.map((z) => [z.id, z]));
    const targetZone = zonesById.get(targetZoneId);

    // Prefer operational depots closest to the disaster zone
    const rankedDepots = depots
      .filter((d) => d.operational && (!coldChainRequired || d.coldChainReady))
      .sort(
        (a, b) =>
          approxDistanceSq(zonesById.get(a.zoneId), targetZone) -
          approxDistanceSq(zonesById.get(b.zoneId), targetZone)
      );

    const allocations: StockAllocation[] = [];
    const unfulfilled: RequestedItem[] = [];
    const guardNotes: string[] = [];
    const depotIdsUsed = new Set<string>();
    let usedReserveBuffer = false;

    for (const req of items) {
      let remaining = req.quantity;
      const catalog = SUPPLY_CATALOG[req.category];

      // Pass 1: Allocate strictly above safety reserveFloor
      for (const depot of rankedDepots) {
        if (remaining <= 0) break;
        const stock = depot.stocks.find((s) => s.category === req.category);
        if (!stock) continue;

        const safeAvailable = Math.max(0, stock.quantity - stock.reserveFloor);
        if (safeAvailable <= 0) continue;

        const take = Math.min(remaining, safeAvailable);
        stock.quantity -= take;
        remaining -= take;
        depotIdsUsed.add(depot.id);
        mergeAllocation(allocations, depot, req.category, take, catalog.weightPerUnitKg);
      }

      // Pass 2: For CRITICAL life-safety orders, allow up to 50% of reserveFloor with explicit audit warning
      if (remaining > 0 && urgency === 'CRITICAL') {
        for (const depot of rankedDepots) {
          if (remaining <= 0) break;
          const stock = depot.stocks.find((s) => s.category === req.category);
          if (!stock) continue;

          const emergencyCap = Math.floor(stock.quantity * 0.5);
          if (emergencyCap <= 0) continue;

          const take = Math.min(remaining, emergencyCap);
          stock.quantity -= take;
          remaining -= take;
          usedReserveBuffer = true;
          depotIdsUsed.add(depot.id);
          mergeAllocation(allocations, depot, req.category, take, catalog.weightPerUnitKg);
          guardNotes.push(
            `CRITICAL life-safety override: tapped ${take} ${catalog.unit} from ${depot.name} safety reserve.`
          );
        }
      } else if (remaining > 0) {
        guardNotes.push(
          `Reserve floor protected: retained minimum clinic emergency stock at depots (${remaining} ${catalog.unit} of ${req.category} deferred).`
        );
      }

      if (remaining > 0) {
        unfulfilled.push({ category: req.category, quantity: remaining });
      }
    }

    return {
      allocations,
      unfulfilled,
      splitAcrossDepots: depotIdsUsed.size > 1,
      usedReserveBuffer,
      guardNotes,
    };
  }

  rollback(depots: Depot[], allocations: StockAllocation[]): void {
    for (const alloc of allocations) {
      const depot = depots.find((d) => d.id === alloc.depotId);
      const stock = depot?.stocks.find((s) => s.category === alloc.category);
      if (stock) {
        stock.quantity += alloc.quantity;
      }
    }
  }
}

/**
 * Deterministic demand estimator: calculates baseline daily essential cargo
 * (`population * configured_per_person_rate * planning_period_days`) cleanly
 * without delegating arithmetic to an LLM.
 */
export function calculateDemandEstimate(
  headcount: number,
  days = 1,
  includeMedical = false
): { items: RequestedItem[]; formulaSummary: string } {
  const safePeople = Math.max(1, Math.min(50000, Math.round(headcount)));
  const safeDays = Math.max(1, Math.min(14, Math.round(days)));

  const items: RequestedItem[] = [
    { category: 'potable_water', quantity: Math.min(10000, safePeople * 3 * safeDays) },
    { category: 'emergency_rations', quantity: Math.min(10000, safePeople * 2 * safeDays) },
    { category: 'trauma_kits', quantity: Math.max(5, Math.min(10000, Math.ceil(safePeople / 10))) },
  ];
  if (includeMedical) {
    items.push({ category: 'insulin_cold_chain', quantity: Math.max(10, Math.min(5000, Math.ceil(safePeople / 5))) });
  }
  return {
    items,
    formulaSummary: `${safePeople} people × ${safeDays} day(s) @ 3L water/day + 2 rations/day + 1 trauma kit per 10 residents`,
  };
}

function mergeAllocation(
  allocations: StockAllocation[],
  depot: Depot,
  category: SupplyCategory,
  quantity: number,
  unitWeightKg: number
): void {
  const existing = allocations.find((a) => a.depotId === depot.id && a.category === category);
  const addedWeight = Math.round(quantity * unitWeightKg * 10) / 10;
  if (existing) {
    existing.quantity += quantity;
    existing.weightKg = Math.round((existing.weightKg + addedWeight) * 10) / 10;
  } else {
    allocations.push({
      depotId: depot.id,
      depotName: depot.name,
      zoneId: depot.zoneId,
      category,
      quantity,
      weightKg: addedWeight,
    });
  }
}
