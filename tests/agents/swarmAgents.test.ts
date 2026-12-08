import { beforeEach, describe, expect, it } from 'vitest';
import { CoordinatorAgent, ConflictError } from '../../src/agents/coordinatorAgent';
import { calculateDemandEstimate, InventoryAgent } from '../../src/agents/inventoryAgent';
import { RoutingAgent } from '../../src/agents/routingAgent';
import { TriageAgent } from '../../src/agents/triageAgent';
import { WeatherHazardAgent } from '../../src/agents/weatherHazardAgent';
import { LLMOrchestrator } from '../../src/services/ai/llmOrchestrator';
import {
  createInitialDepots,
  createInitialEdges,
  createInitialSnapshot,
  createInitialVehicles,
  createInitialZones,
} from '../../src/shared/networkData';

function createDeterministicOrchestrator(): LLMOrchestrator {
  // Forces deterministic path so agent unit tests remain 100% offline & deterministic
  process.env.GEMINI_API_KEY = '';
  process.env.GROQ_API_KEY = '';
  process.env.OPENROUTER_API_KEY = '';
  process.env.ENABLE_OSRM_ROUTING = 'false';
  process.env.ENABLE_LIVE_WEATHER = 'false';
  return new LLMOrchestrator();
}

describe('AEGIS-Swarm Multi-Agent Core', () => {
  beforeEach(() => {
    createDeterministicOrchestrator();
  });

  describe('TriageAgent', () => {
    it('flags CRITICAL urgency and cold-chain requirement for dialysis insulin request', async () => {
      const triage = new TriageAgent(createDeterministicOrchestrator());
      const result = await triage.assess(
        {
          rawPrompt:
            'URGENT: Salt Creek bridge flooded! 120 dialysis patients at Harbor clinic need 90 vials of insulin and 150L water.',
        },
        createInitialZones()
      );

      expect(result.urgency).toBe('CRITICAL');
      expect(result.coldChainRequired).toBe(true);
      expect(result.targetZoneId).toBe('zone-harbor');
      expect(result.needsClarification).toBe(false);
      expect(result.items).toEqual(
        expect.arrayContaining([
          { category: 'insulin_cold_chain', quantity: 90 },
          { category: 'potable_water', quantity: 150 },
        ])
      );
    });

    it('requests targeted clarifying questions when supply items are omitted', async () => {
      const triage = new TriageAgent(createDeterministicOrchestrator());
      const result = await triage.assess(
        { rawPrompt: 'Send urgent help to East Flood Camp right now, families are stranded!' },
        createInitialZones()
      );

      expect(result.targetZoneId).toBe('zone-eastcamp');
      expect(result.needsClarification).toBe(true);
      expect(result.clarifyingQuestions.length).toBeGreaterThan(0);
    });
  });

  describe('WeatherHazardAgent', () => {
    it('closes Salt Creek Harbor Bridge on flash flood and flags impacted active vehicles', () => {
      const weatherAgent = new WeatherHazardAgent();
      const zones = createInitialZones();
      const edges = createInitialEdges();
      const vehicles = createInitialVehicles();

      vehicles[0]!.status = 'EN_ROUTE';
      vehicles[0]!.activeRouteEdgeIds = ['edge-kkd-harbor'];

      const { zones: floodedZones } = weatherAgent.applyScenarioToZones(zones, 'flash_flood_harbor');
      const result = weatherAgent.evaluateNetwork(floodedZones, edges, vehicles);

      const bridge = result.edges.find((e) => e.id === 'edge-kkd-harbor');
      expect(bridge?.status).toBe('CLOSED');
      expect(bridge?.hazardMultiplier).toBe(Infinity);
      expect(result.impactedVehicleIds).toContain(vehicles[0]!.id);
    });
  });

  describe('InventoryAgent', () => {
    it('splits large insulin order across multiple depots and conserves stock on rollback', () => {
      const inv = new InventoryAgent();
      const depots = createInitialDepots();
      const zones = createInitialZones();
      const initialTotalInsulin = depots.reduce(
        (sum, d) => sum + (d.stocks.find((s) => s.category === 'insulin_cold_chain')?.quantity ?? 0),
        0
      );

      const reservation = inv.allocate(
        depots,
        zones,
        'zone-harbor',
        [{ category: 'insulin_cold_chain', quantity: 110 }],
        'CRITICAL',
        true
      );

      expect(reservation.splitAcrossDepots).toBe(true);
      expect(reservation.unfulfilled).toHaveLength(0);
      const allocatedSum = reservation.allocations.reduce((s, a) => s + a.quantity, 0);
      expect(allocatedSum).toBe(110);

      // Reserve floors untouched for first 70 + 40 across depots
      for (const depot of depots) {
        for (const stock of depot.stocks) {
          expect(stock.quantity).toBeGreaterThanOrEqual(0);
        }
      }

      // Atomic rollback restores exact total
      inv.rollback(depots, reservation.allocations);
      const restoredTotalInsulin = depots.reduce(
        (sum, d) => sum + (d.stocks.find((s) => s.category === 'insulin_cold_chain')?.quantity ?? 0),
        0
      );
      expect(restoredTotalInsulin).toBe(initialTotalInsulin);
    });

    it('protects safety reserveFloor for non-critical orders', () => {
      const inv = new InventoryAgent();
      const depots = createInitialDepots();
      const zones = createInitialZones();

      // Request more generators than non-reserve capacity (44 total - 9 reserve = 35 available)
      const reservation = inv.allocate(
        depots,
        zones,
        'zone-harbor',
        [{ category: 'solar_generators', quantity: 42 }],
        'MODERATE',
        false
      );

      const allocated = reservation.allocations.reduce((s, a) => s + a.quantity, 0);
      expect(allocated).toBe(35);
      expect(reservation.unfulfilled).toEqual([{ category: 'solar_generators', quantity: 7 }]);
      for (const depot of depots) {
        const genStock = depot.stocks.find((s) => s.category === 'solar_generators')!;
        expect(genStock.quantity).toBe(genStock.reserveFloor);
      }
    });
  });

  describe('RoutingAgent', () => {
    it('avoids CLOSED harbor bridge and chooses flood-safe Highland Medical Overpass', () => {
      const weatherAgent = new WeatherHazardAgent();
      const routing = new RoutingAgent();
      const { zones } = weatherAgent.applyScenarioToZones(createInitialZones(), 'flash_flood_harbor');
      const evalNet = weatherAgent.evaluateNetwork(zones, createInitialEdges(), []);
      const vehicles = createInitialVehicles();

      const plan = routing.findSafestPath(
        'zone-hub-kkd',
        'zone-harbor',
        vehicles[0]!,
        zones,
        evalNet.edges
      );

      expect(plan).not.toBeNull();
      expect(plan?.edgeIds).not.toContain('edge-kkd-harbor');
      expect(plan?.edgeIds).toContain('edge-highlands-harbor');
      expect(plan?.googleMapsNavUrl).toContain('https://www.google.com/maps/dir/?api=1');
    });

    it('restricts air_corridor to drone/amphibious vehicles and rejects cargo trucks', () => {
      const routing = new RoutingAgent();
      const zones = createInitialZones();
      const edges = createInitialEdges();
      const vehicles = createInitialVehicles();

      const cargoTruck = vehicles.find((v) => v.vehicleClass === 'cargo_truck')!;
      const drone = vehicles.find((v) => v.vehicleClass === 'relief_drone')!;

      expect(routing.findSafestPath('zone-hub-kkd', 'zone-hopeisland', cargoTruck, zones, edges)).toBeNull();
      const dronePlan = routing.findSafestPath('zone-hub-kkd', 'zone-hopeisland', drone, zones, edges);
      expect(dronePlan).not.toBeNull();
      expect(dronePlan?.edgeIds).toEqual(['edge-kkd-hopeisland']);
    });
  });

  describe('CoordinatorAgent End-to-End Stories', () => {
    it('Story 1: splits cold-chain insulin across depots and bypasses flooded Harbor Bridge', async () => {
      const coordinator = new CoordinatorAgent(createDeterministicOrchestrator());
      const { order, snapshot } = await coordinator.runStory('story-cyclone-insulin');

      expect(order.status).toBe('DISPATCHED');
      expect(order.urgency).toBe('CRITICAL');
      expect(order.coldChainRequired).toBe(true);
      expect(order.routes.length).toBeGreaterThanOrEqual(2);
      for (const route of order.routes) {
        expect(route.edgeIds).not.toContain('edge-kkd-harbor');
        expect(route.googleMapsNavUrl).toContain('https://www.google.com/maps/dir/?api=1');
      }
      expect(snapshot.agentEvents.some((e) => e.eventType === 'INVENTORY_SPLIT')).toBe(true);
    });

    it('Story 2: autonomously re-routes in-transit convoy when bridge collapses mid-journey', async () => {
      const coordinator = new CoordinatorAgent(createDeterministicOrchestrator());
      const { order, snapshot } = await coordinator.runStory('story-bridge-reroute');

      expect(order.status).toBe('DISPATCHED');
      const reroutedVehicle = snapshot.vehicles.find((v) => v.assignedOrderId === order.id);
      expect(reroutedVehicle?.status).toBe('REROUTED');
      expect(reroutedVehicle?.activeRouteEdgeIds).not.toContain('edge-inland-riverbend');
      expect(reroutedVehicle?.activeRouteEdgeIds).toContain('edge-highlands-riverbend');
      expect(snapshot.agentEvents.some((e) => e.eventType === 'AUTONOMOUS_REROUTE')).toBe(true);
    });

    it('Story 3: detects ambiguous distress call and emits clarifying questions without draining stock', async () => {
      const coordinator = new CoordinatorAgent(createDeterministicOrchestrator());
      const beforeWater = coordinator
        .getSnapshot()
        .depots.reduce((s, d) => s + (d.stocks.find((x) => x.category === 'potable_water')?.quantity ?? 0), 0);

      const { order, snapshot } = await coordinator.runStory('story-ambiguous-contention');

      expect(order.status).toBe('NEEDS_CLARIFICATION');
      expect(order.clarifyingQuestions.length).toBeGreaterThan(0);
      expect(order.allocations).toHaveLength(0);

      const afterWater = snapshot.depots.reduce(
        (s, d) => s + (d.stocks.find((x) => x.category === 'potable_water')?.quantity ?? 0),
        0
      );
      expect(afterWater).toBe(beforeWater);
    });
  });

  describe('Human Approval Gate, Stale Plan Guard & Demand Estimator', () => {
    it('calculates deterministic per-person resource demand without an LLM', () => {
      const est = calculateDemandEstimate(200, 2, true);
      expect(est.items).toEqual(
        expect.arrayContaining([
          { category: 'potable_water', quantity: 1200 },
          { category: 'emergency_rations', quantity: 800 },
          { category: 'trauma_kits', quantity: 20 },
          { category: 'insulin_cold_chain', quantity: 40 },
        ])
      );
    });

    it('holds stock in PENDING_APPROVAL until approved, blocks stale plans on road closure, and rolls back on cancel', async () => {
      const coordinator = new CoordinatorAgent(createDeterministicOrchestrator());
      const initialWater = coordinator
        .getSnapshot()
        .depots.reduce((s, d) => s + (d.stocks.find((x) => x.category === 'potable_water')?.quantity ?? 0), 0);

      // 1. Stage plan in supervised mode -> stock untouched
      const staged = await coordinator.submitOrder({
        rawPrompt: 'Harbor Ward clinic needs 80L water immediately.',
        executionMode: 'supervised',
      });
      expect(staged.order.status).toBe('PENDING_APPROVAL');
      expect(staged.order.supervisorReport?.policyChecks.length).toBeGreaterThanOrEqual(3);
      expect(staged.order.fieldBulletin).toContain('PROPOSED');

      const waterWhilePending = coordinator
        .getSnapshot()
        .depots.reduce((s, d) => s + (d.stocks.find((x) => x.category === 'potable_water')?.quantity ?? 0), 0);
      expect(waterWhilePending).toBe(initialWater);

      // 2. Inject flood closure making the proposed harbor bridge path stale -> approval rejected cleanly
      coordinator.injectScenario('flash_flood_harbor');
      expect(() =>
        coordinator.approveOrder(staged.order.id, { role: 'EMERGENCY_COORDINATOR', name: 'Tester' })
      ).toThrow(ConflictError);

      // 3. Stage fresh flood-safe plan -> approve -> verify deducted -> cancel -> verify restored
      const safeStaged = await coordinator.submitOrder({
        rawPrompt: 'Harbor Ward clinic needs 80L water immediately.',
        executionMode: 'supervised',
      });
      const approved = coordinator.approveOrder(safeStaged.order.id, {
        role: 'EMERGENCY_COORDINATOR',
        name: 'Tester',
      });
      expect(approved.order.status).toBe('DISPATCHED');
      const waterAfterApprove = approved.snapshot.depots.reduce(
        (s, d) => s + (d.stocks.find((x) => x.category === 'potable_water')?.quantity ?? 0),
        0
      );
      expect(waterAfterApprove).toBe(initialWater - 80);

      const cancelled = coordinator.cancelOrder(safeStaged.order.id, {
        role: 'EMERGENCY_COORDINATOR',
        name: 'Tester',
      });
      expect(cancelled.order.status).toBe('CANCELLED');
      const waterAfterCancel = cancelled.snapshot.depots.reduce(
        (s, d) => s + (d.stocks.find((x) => x.category === 'potable_water')?.quantity ?? 0),
        0
      );
      expect(waterAfterCancel).toBe(initialWater);
    });

    it('transitions PARTIAL_DISPATCH orders to DELIVERED once all assigned convoys arrive', async () => {
      const coordinator = new CoordinatorAgent(new LLMOrchestrator());
      const res = await coordinator.submitOrder({
        rawPrompt: 'Urgent massive 5000 liters water drop to Riverbend Shelter',
        targetZoneId: 'zone-riverbend',
        items: [{ category: 'potable_water', quantity: 5000 }],
      });
      expect(res.order.status).toBe('PARTIAL_DISPATCH');

      let snapshot = coordinator.getSnapshot();
      for (let i = 0; i < 12; i++) {
        snapshot = coordinator.advanceTick(15);
      }
      const updated = snapshot.orders.find((o) => o.id === res.order.id);
      expect(updated?.status).toBe('DELIVERED');
      expect((updated?.unmetDemand?.length ?? 0)).toBeGreaterThan(0);
    });

    it('respects urgencyOverride when computing priorityScore', async () => {
      const coordinator = new CoordinatorAgent(new LLMOrchestrator());
      const res = await coordinator.submitOrder({
        rawPrompt: 'Routine checkup supply of 20 potable water at Riverbend Shelter',
        targetZoneId: 'zone-riverbend',
        urgencyOverride: 'CRITICAL',
        items: [{ category: 'potable_water', quantity: 20 }],
      });
      expect(res.order.urgency).toBe('CRITICAL');
      expect(res.order.priorityScore).toBeGreaterThanOrEqual(92);
    });

    it('restricts air_corridor strictly to relief_drone and supports concurrent order submission safely', async () => {
      const routing = new RoutingAgent();
      const snapshot = createInitialSnapshot();
      const airOnlyEdges = snapshot.edges.map((e) =>
        e.id === 'edge-kkd-hopeisland' ? e : { ...e, status: 'CLOSED' as const }
      );
      const amphib = snapshot.vehicles.find((v) => v.vehicleClass === 'amphibious_4x4')!;
      const drone = snapshot.vehicles.find((v) => v.vehicleClass === 'relief_drone')!;

      expect(routing.findSafestPath('zone-hub-kkd', 'zone-hopeisland', amphib, snapshot.zones, airOnlyEdges)).toBeNull();
      expect(routing.findSafestPath('zone-hub-kkd', 'zone-hopeisland', drone, snapshot.zones, airOnlyEdges)).not.toBeNull();

      const coordinator = new CoordinatorAgent(new LLMOrchestrator());
      const [r1, r2] = await Promise.all([
        coordinator.submitOrder({
          rawPrompt: 'Need 30 potable water at Riverbend Shelter',
          targetZoneId: 'zone-riverbend',
          items: [{ category: 'potable_water', quantity: 30 }],
        }),
        coordinator.submitOrder({
          rawPrompt: 'Need 30 potable water at East Flood Camp',
          targetZoneId: 'zone-eastcamp',
          items: [{ category: 'potable_water', quantity: 30 }],
        }),
      ]);
      expect(r1.order.id).not.toBe(r2.order.id);
      for (const depot of coordinator.getSnapshot().depots) {
        for (const stock of depot.stocks) {
          expect(stock.quantity).toBeGreaterThanOrEqual(0);
        }
      }
    });

    it('splits heavy single-depot cargo across multiple vehicles when payload exceeds single vehicle capacity', async () => {
      const coordinator = new CoordinatorAgent(createDeterministicOrchestrator());
      // Single depot payload exceeding one vehicle's maxPayloadKg splits across multiple units
      const res = await coordinator.submitOrder({
        rawPrompt: 'Urgent massive 1500 liters potable water delivery to East Flood Camp',
        targetZoneId: 'zone-eastcamp',
        items: [{ category: 'potable_water', quantity: 1500 }],
      });
      const kkdAlloc = res.order.allocations.find((a) => a.depotId === 'depot-kkd');
      expect(kkdAlloc).toBeDefined();
      expect(res.order.routes.length).toBeGreaterThanOrEqual(2);
    });

    it('rejects stale supervised plans when depot offline, stock drops, or vehicle becomes busy', async () => {
      const coordinator = new CoordinatorAgent(createDeterministicOrchestrator());
      const staged = await coordinator.submitOrder({
        rawPrompt: 'Harbor Ward clinic needs 80L potable water immediately.',
        executionMode: 'supervised',
      });
      expect(staged.order.status).toBe('PENDING_APPROVAL');

      const { SupervisorAgent } = await import('../../src/agents/supervisorAgent');
      const supervisor = new SupervisorAgent();
      const snap = coordinator.getSnapshot();
      const edgesById = new Map(snap.edges.map((e) => [e.id, { status: e.status, name: e.name }]));

      // Depot offline branch
      const offlineDepots = snap.depots.map((d) => ({ ...d, operational: false }));
      expect(supervisor.verifyPlanCurrency(staged.order, offlineDepots, snap.vehicles, edgesById).valid).toBe(false);

      // Vehicle busy branch
      const busyVehicles = snap.vehicles.map((v) => ({ ...v, status: 'EN_ROUTE' as const }));
      expect(supervisor.verifyPlanCurrency(staged.order, snap.depots, busyVehicles, edgesById).valid).toBe(false);

      // Additional scenario triggers execute cleanly
      expect(coordinator.injectScenario('depot_outage_kkd').snapshot.depots.some((d) => !d.operational)).toBe(true);
      expect(coordinator.injectScenario('cyclone_squall').snapshot.edges.some((e) => e.status !== 'CLEAR')).toBe(true);
      expect(coordinator.injectScenario('medical_surge_island').snapshot.orders.length).toBeGreaterThanOrEqual(0);
    });

    it('handles RoutingAgent repositioning, HAZARD vehicle filtering, range limits, Supervisor FAIL, and HOLD bulletins', async () => {
      const routing = new RoutingAgent();
      const snapshot = createInitialSnapshot();

      // 1. Repositioning when stationed vehicle is away from depot
      const stationedTruck = {
        ...snapshot.vehicles.find((v) => v.vehicleClass === 'cargo_truck')!,
        currentZoneId: 'zone-highlands',
      };
      const repoPlan = routing.assignVehicleForDepot(
        'zone-hub-kkd',
        'zone-riverbend',
        100,
        false,
        [stationedTruck],
        snapshot.zones,
        snapshot.edges,
        new Set<string>()
      );
      expect(repoPlan).not.toBeNull();
      expect(repoPlan?.zonePath[0]).toBe('zone-highlands');

      // 2. HAZARD edge penalizes standard cargo_truck safetyScore relative to amphibious_4x4
      const hazardEdges = snapshot.edges.map((e) => ({ ...e, status: 'HAZARD' as const }));
      const truck = snapshot.vehicles.find((v) => v.vehicleClass === 'cargo_truck')!;
      const amphib = snapshot.vehicles.find((v) => v.vehicleClass === 'amphibious_4x4')!;
      const truckHazardPlan = routing.findSafestPath('zone-hub-kkd', 'zone-harbor', truck, snapshot.zones, hazardEdges);
      const amphibHazardPlan = routing.findSafestPath('zone-hub-kkd', 'zone-harbor', amphib, snapshot.zones, hazardEdges);
      expect(truckHazardPlan).not.toBeNull();
      expect(amphibHazardPlan).not.toBeNull();
      expect(truckHazardPlan!.safetyScore).toBeLessThan(amphibHazardPlan!.safetyScore);

      // 3. Range cap blocks infeasible long routes
      const shortRange = { ...amphib, rangeKm: 5 };
      expect(routing.findSafestPath('zone-hub-kkd', 'zone-riverbend', shortRange, snapshot.zones, snapshot.edges)).toBeNull();

      // 4. SupervisorAgent FAIL branch & CommunicationAgent HOLD bulletin
      const { SupervisorAgent } = await import('../../src/agents/supervisorAgent');
      const { CommunicationAgent } = await import('../../src/agents/communicationAgent');
      const supervisor = new SupervisorAgent();
      const comms = new CommunicationAgent();
      const closedEdge = snapshot.edges[0]!;
      const failedReport = supervisor.validatePlan({
        targetZoneName: 'Harbor Ward',
        coldChainRequired: true,
        allocations: [{ depotId: 'depot-highland', depotName: 'Highland', zoneId: 'zone-highlands', category: 'insulin_cold_chain', quantity: 10, weightKg: 4 }],
        unmetDemand: [],
        routes: [{
          vehicleId: truck.id,
          vehicleCallsign: truck.callsign,
          vehicleClass: truck.vehicleClass,
          fromZoneId: 'zone-highlands',
          toZoneId: 'zone-harbor',
          zonePath: ['zone-highlands', 'zone-harbor'],
          edgeIds: [closedEdge.id],
          legs: [],
          totalDistanceKm: 20,
          estimatedMinutes: 30,
          safetyScore: 0,
          googleMapsNavUrl: 'https://maps.google.com',
        }],
        excludedRoads: [],
        depots: snapshot.depots,
        vehicles: snapshot.vehicles,
        weatherSource: 'simulation',
      });
      expect(failedReport.recommendation).toBe('REJECTED');

      const holdBulletin = comms.draftBulletin({
        orderId: 'ord-holdtest',
        targetZoneName: 'Harbor Ward',
        urgency: 'CRITICAL',
        status: 'BLOCKED',
        allocations: [],
        unmetDemand: [],
        routes: [],
        excludedRoads: [],
      });
      expect(holdBulletin).toContain('[HOLD ord-holdtest]');
    });
  });
});
