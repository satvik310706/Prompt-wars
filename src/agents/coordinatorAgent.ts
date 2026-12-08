import { randomUUID } from 'node:crypto';
import {
  AgentEvent,
  AgentRole,
  AnchorRegion,
  AuditLogEntry,
  ExcludedRoadItem,
  ExecutionMode,
  OperatorRole,
  ReliefOrder,
  RoutePlan,
  ScenarioTriggerId,
  StockAllocation,
  SwarmStateSnapshot,
  UnmetDemandItem,
} from '../shared/types';
import { createInitialSnapshot, DEFAULT_ANCHOR_REGION, DISASTER_STORIES, SUPPLY_CATALOG } from '../shared/networkData';
import { LLMOrchestrator, ProviderCallOptions } from '../services/ai/llmOrchestrator';
import { estimateRoadDistance } from '../services/google/mapsService';
import { syncLiveWeatherForZones } from '../services/weatherService';
import { logger } from '../services/loggingService';
import { CommunicationAgent } from './communicationAgent';
import { InventoryAgent } from './inventoryAgent';
import { RoutingAgent } from './routingAgent';
import { SupervisorAgent } from './supervisorAgent';
import { TriageAgent, TriageInput } from './triageAgent';
import { WeatherHazardAgent } from './weatherHazardAgent';

const MAX_AGENT_EVENTS = 250;
const MAX_AUDIT_LOGS = 250;
const MAX_ORDERS = 100;

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
  }
}

/**
 * Coordinator Agent: orchestrates Triage, Weather/Hazard, Inventory, Routing,
 * Supervisor Policy, and Communication agents across the relief swarm, resolving
 * scarcity & road closures autonomously with human-in-the-loop approval support.
 */
export class CoordinatorAgent {
  private state: SwarmStateSnapshot;
  private mutationQueue: Promise<void> = Promise.resolve();
  private readonly triageAgent: TriageAgent;
  private readonly weatherAgent: WeatherHazardAgent;
  private readonly inventoryAgent: InventoryAgent;
  private readonly routingAgent: RoutingAgent;
  private readonly supervisorAgent: SupervisorAgent;
  private readonly communicationAgent: CommunicationAgent;

  constructor(private readonly llm: LLMOrchestrator) {
    this.state = createInitialSnapshot();
    this.triageAgent = new TriageAgent(llm);
    this.weatherAgent = new WeatherHazardAgent();
    this.inventoryAgent = new InventoryAgent();
    this.routingAgent = new RoutingAgent();
    this.supervisorAgent = new SupervisorAgent();
    this.communicationAgent = new CommunicationAgent();
    this.refreshEdgeWeatherAndRoutes();
  }

  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.mutationQueue.then(fn, fn);
    this.mutationQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  getSnapshot(): SwarmStateSnapshot {
    return {
      ...structuredClone(this.state),
      providers: this.llm.getHealthSnapshot(),
    };
  }

  hydrateSnapshot(persisted: SwarmStateSnapshot): void {
    this.state = {
      ...structuredClone(persisted),
      auditLogs: persisted.auditLogs ?? [],
      agentEvents: persisted.agentEvents ?? [],
      orders: persisted.orders ?? [],
      stories: this.state.stories,
      providers: this.llm.getHealthSnapshot(),
    };
    this.refreshEdgeWeatherAndRoutes();
  }

  resetSimulation(preserveAnchoredRegion = false): SwarmStateSnapshot {
    const anchor: AnchorRegion = preserveAnchoredRegion
      ? this.state.anchorRegion
      : DEFAULT_ANCHOR_REGION;
    this.state = createInitialSnapshot(anchor);
    this.refreshEdgeWeatherAndRoutes();
    this.recordEvent({
      fromAgent: 'CoordinatorAgent',
      toAgent: 'Dispatcher',
      eventType: 'DISPATCH_COMMITTED',
      summary: `Swarm network reset for ${anchor.name}.`,
      reasoning: 'Restored initial depot inventories, vehicle positions, and baseline readiness.',
    });
    return this.getSnapshot();
  }

  async anchorToLocation(
    lat: number,
    lng: number,
    regionName: string,
    mode: AnchorRegion['mode']
  ): Promise<{ source: 'open-meteo' | 'simulation'; liveCount: number; snapshot: SwarmStateSnapshot }> {
    this.state = createInitialSnapshot({ lat, lng, name: regionName, mode });
    this.recordEvent({
      fromAgent: 'CoordinatorAgent',
      toAgent: 'WeatherHazardAgent',
      eventType: 'WEATHER_ALERT',
      summary: `Anchored relief network to live coordinates for ${regionName} (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      reasoning: 'Rebuilt 7 regional depots/shelters and road corridor distances around real coordinates; syncing live Open-Meteo weather.',
    });
    return this.syncLiveWeather();
  }

  private recordEvent(
    event: Omit<AgentEvent, 'id' | 'timestamp'>
  ): AgentEvent {
    const entry: AgentEvent = {
      id: `evt-${randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      ...event,
    };
    this.state.agentEvents.unshift(entry);
    if (this.state.agentEvents.length > MAX_AGENT_EVENTS) {
      this.state.agentEvents.length = MAX_AGENT_EVENTS;
    }
    this.state.lastUpdatedAt = entry.timestamp;
    return entry;
  }

  recordAudit(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
    const record: AuditLogEntry = {
      id: `aud-${randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    const logs = this.state.auditLogs ?? (this.state.auditLogs = []);
    logs.unshift(record);
    if (logs.length > MAX_AUDIT_LOGS) {
      logs.length = MAX_AUDIT_LOGS;
    }
    return record;
  }

  private refreshEdgeWeatherAndRoutes(): void {
    const evalResult = this.weatherAgent.evaluateNetwork(
      this.state.zones,
      this.state.edges,
      this.state.vehicles
    );
    this.state.edges = evalResult.edges;

    for (const alert of evalResult.alerts) {
      this.recordEvent({
        fromAgent: 'WeatherHazardAgent',
        toAgent: 'RoutingAgent',
        eventType: 'WEATHER_ALERT',
        summary: `${alert.edgeName} transitioned to ${alert.status}`,
        reasoning: alert.reason,
      });
    }

    if (evalResult.impactedVehicleIds.length > 0) {
      const reroutes = this.routingAgent.rerouteImpactedVehicles(
        this.state.vehicles,
        evalResult.impactedVehicleIds,
        this.state.zones,
        this.state.edges
      );
      for (const item of reroutes) {
        if (item.newPlan) {
          this.recordEvent({
            orderId: item.vehicle.assignedOrderId,
            fromAgent: 'RoutingAgent',
            toAgent: 'CoordinatorAgent',
            eventType: 'AUTONOMOUS_REROUTE',
            summary: `${item.vehicle.callsign} autonomously rerouted (${item.newPlan.zonePath.join(' -> ')})`,
            reasoning: `Previous path (${item.oldPath.join(' -> ')}) crossed a flooded/closed edge. Safe detour ETA ${item.newPlan.estimatedMinutes} min.`,
          });
        } else {
          this.recordEvent({
            orderId: item.vehicle.assignedOrderId,
            fromAgent: 'RoutingAgent',
            toAgent: 'CoordinatorAgent',
            eventType: 'WEATHER_ALERT',
            summary: `${item.vehicle.callsign} paused safely (no passable ground bypass available)`,
            reasoning: 'All routes to destination currently exceed flood/wind safety thresholds.',
          });
        }
      }
    }
  }

  async submitOrder(
    input: TriageInput & {
      requesterName?: string;
      executionMode?: ExecutionMode;
      idempotencyKey?: string;
      actorRole?: OperatorRole;
    },
    options?: ProviderCallOptions
  ): Promise<{ order: ReliefOrder; newEvents: AgentEvent[]; idempotentReplay?: boolean }> {
    return this.runExclusive(() => this.submitOrderInternal(input, options));
  }

  private async submitOrderInternal(
    input: TriageInput & {
      requesterName?: string;
      executionMode?: ExecutionMode;
      idempotencyKey?: string;
      actorRole?: OperatorRole;
    },
    options?: ProviderCallOptions
  ): Promise<{ order: ReliefOrder; newEvents: AgentEvent[]; idempotentReplay?: boolean }> {
    const cleanIdempKey = input.idempotencyKey?.trim();
    if (cleanIdempKey) {
      const existing = this.state.orders.find(
        (o) => o.idempotencyKey === cleanIdempKey && o.status !== 'CANCELLED'
      );
      if (existing) {
        return { order: existing, newEvents: [], idempotentReplay: true };
      }
    }

    const beforeIds = new Set(this.state.agentEvents.map((e) => e.id));
    const orderId = `ord-${randomUUID().slice(0, 8)}`;
    const executionMode: ExecutionMode = input.executionMode ?? 'auto';
    const actorRole: OperatorRole = input.actorRole ?? 'EMERGENCY_COORDINATOR';
    const requesterName = input.requesterName ?? 'Field Dispatcher';

    // 1. Triage & Context Agent
    const triage = await this.triageAgent.assess(input, this.state.zones, options);
    const targetZone = this.state.zones.find((z) => z.id === triage.targetZoneId);

    this.recordEvent({
      orderId,
      fromAgent: 'TriageAgent',
      toAgent: 'CoordinatorAgent',
      eventType: triage.needsClarification ? 'CLARIFICATION_REQUESTED' : 'TRIAGE_ASSESSED',
      summary: triage.needsClarification
        ? `Clarification needed for distress message (${triage.urgency})`
        : `Triaged ${triage.urgency} relief order for ${targetZone?.name ?? triage.targetZoneId} (score ${triage.priorityScore})`,
      reasoning: `${triage.reasoning} [AI: ${triage.providerUsed}]`,
    });

    if (triage.needsClarification || !targetZone) {
      const order: ReliefOrder = {
        id: orderId,
        rawPrompt: input.rawPrompt,
        requesterName,
        targetZoneId: targetZone?.id ?? 'unspecified',
        targetZoneName: targetZone?.name ?? 'Unspecified Zone',
        urgency: triage.urgency,
        priorityScore: triage.priorityScore,
        coldChainRequired: triage.coldChainRequired,
        headcount: triage.headcount,
        items: triage.items,
        status: 'NEEDS_CLARIFICATION',
        executionMode,
        clarifyingQuestions: triage.clarifyingQuestions,
        allocations: [],
        routes: [],
        reasoningSummary: triage.reasoning,
        aiProviderUsed: triage.providerUsed,
        idempotencyKey: cleanIdempKey,
        createdAt: new Date().toISOString(),
      };
      this.state.orders.unshift(order);
      if (this.state.orders.length > MAX_ORDERS) {
        this.state.orders.length = MAX_ORDERS;
      }
      return {
        order,
        newEvents: this.state.agentEvents.filter((e) => !beforeIds.has(e.id)),
      };
    }

    // 2. Weather & Hazard Agent refreshes road graph
    this.refreshEdgeWeatherAndRoutes();
    const excludedRoads: ExcludedRoadItem[] = this.state.edges
      .filter((e) => e.status === 'CLOSED')
      .map((e) => ({
        edgeId: e.id,
        edgeName: e.name,
        status: e.status,
        reason: e.closureReason ?? 'Corridor closed due to hazard threshold.',
      }));

    this.recordEvent({
      orderId,
      fromAgent: 'WeatherHazardAgent',
      toAgent: 'InventoryAgent',
      eventType: 'WEATHER_ALERT',
      summary: `Target ${targetZone.name}: ${targetZone.weather.summary} (${targetZone.weather.floodDepthCm} cm flood, ${Math.round(targetZone.weather.windKmh)} km/h wind)`,
      reasoning: `Checked ${excludedRoads.length} closed corridor(s) and updated hazard penalties.`,
    });

    // 3. Inventory & Depot Agent (uses cloned preview depots in supervised mode so stock isn't deducted before sign-off)
    const workingDepots = executionMode === 'supervised' ? structuredClone(this.state.depots) : this.state.depots;
    const invResult = this.inventoryAgent.allocate(
      workingDepots,
      this.state.zones,
      targetZone.id,
      triage.items,
      triage.urgency,
      triage.coldChainRequired
    );

    for (const note of invResult.guardNotes) {
      this.recordEvent({
        orderId,
        fromAgent: 'InventoryAgent',
        toAgent: 'CoordinatorAgent',
        eventType: 'PREEMPTION_GUARD',
        summary: 'Safety reserve guardrail triggered',
        reasoning: note,
      });
    }

    const buildUnmetDemand = (
      requestedItems: typeof triage.items,
      committed: StockAllocation[],
      reason: string
    ): UnmetDemandItem[] => {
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
    };

    if (invResult.allocations.length === 0) {
      const unmet = buildUnmetDemand(triage.items, [], 'No operational depot holds non-reserved stock');
      const supervisorReport = this.supervisorAgent.validatePlan({
        targetZoneName: targetZone.name,
        coldChainRequired: triage.coldChainRequired,
        allocations: [],
        unmetDemand: unmet,
        routes: [],
        excludedRoads,
        depots: this.state.depots,
        vehicles: this.state.vehicles,
        weatherSource: targetZone.weather.source,
      });
      const blockedOrder: ReliefOrder = {
        id: orderId,
        rawPrompt: input.rawPrompt,
        requesterName,
        targetZoneId: targetZone.id,
        targetZoneName: targetZone.name,
        urgency: triage.urgency,
        priorityScore: triage.priorityScore,
        coldChainRequired: triage.coldChainRequired,
        headcount: triage.headcount,
        items: triage.items,
        status: 'BLOCKED',
        executionMode,
        clarifyingQuestions: [],
        allocations: [],
        unmetDemand: unmet,
        excludedRoads,
        planningAssumptions: this.buildPlanningAssumptions(targetZone.weather.source),
        routes: [],
        supervisorReport,
        fieldBulletin: 'Dispatch blocked: no operational depot holds non-reserved stock.',
        reasoningSummary: 'No operational depot holds sufficient non-reserved stock for this request.',
        aiProviderUsed: triage.providerUsed,
        idempotencyKey: cleanIdempKey,
        createdAt: new Date().toISOString(),
      };
      this.state.orders.unshift(blockedOrder);
      if (this.state.orders.length > MAX_ORDERS) {
        this.state.orders.length = MAX_ORDERS;
      }
      this.recordEvent({
        orderId,
        fromAgent: 'SupervisorAgent',
        toAgent: 'CoordinatorAgent',
        eventType: 'POLICY_VALIDATED',
        summary: `Order ${orderId} BLOCKED: insufficient non-reserved depot stock`,
        reasoning: blockedOrder.reasoningSummary,
      });
      this.recordAudit({
        actorRole,
        actorName: requesterName,
        action: 'ORDER_BLOCKED',
        entityType: 'ORDER',
        entityId: orderId,
        summary: `BLOCKED for ${targetZone.name}: no non-reserved depot stock available`,
        idempotencyKey: cleanIdempKey,
      });
      return {
        order: blockedOrder,
        newEvents: this.state.agentEvents.filter((e) => !beforeIds.has(e.id)),
      };
    }

    this.recordEvent({
      orderId,
      fromAgent: 'InventoryAgent',
      toAgent: 'RoutingAgent',
      eventType: invResult.splitAcrossDepots ? 'INVENTORY_SPLIT' : 'INVENTORY_RESERVED',
      summary: `${executionMode === 'supervised' ? 'Proposed' : 'Reserved'} stock across ${new Set(invResult.allocations.map((a) => a.depotId)).size} depot(s)`,
      reasoning: invResult.allocations
        .map((a) => `${a.quantity}x ${a.category} from ${a.depotName}`)
        .join('; '),
    });

    // 4. Routing & Fleet Agent assigns vehicles per depot & calculates safe paths
    const allocationsByDepot = new Map<string, StockAllocation[]>();
    for (const alloc of invResult.allocations) {
      const list = allocationsByDepot.get(alloc.depotId) ?? [];
      list.push(alloc);
      allocationsByDepot.set(alloc.depotId, list);
    }

    const reservedVehicleIds = new Set<string>();
    const routes: RoutePlan[] = [];
    const committedAllocations: StockAllocation[] = [];
    const rolledBackAllocations: StockAllocation[] = [];

    for (const [, depotAllocs] of allocationsByDepot.entries()) {
      const firstAlloc = depotAllocs[0];
      if (!firstAlloc) continue;

      const tryAssignBatch = (batch: StockAllocation[]): RoutePlan | null => {
        const batchZoneId = batch[0]?.zoneId;
        if (!batchZoneId) return null;
        const batchPayload = batch.reduce((sum, a) => sum + a.weightKg, 0);
        const batchColdChain = batch.some((a) => a.category === 'insulin_cold_chain');
        return this.routingAgent.assignVehicleForDepot(
          batchZoneId,
          targetZone.id,
          batchPayload,
          batchColdChain,
          this.state.vehicles,
          this.state.zones,
          this.state.edges,
          reservedVehicleIds
        );
      };

      const singlePlan = tryAssignBatch(depotAllocs);
      const assignedBatches: Array<{ batch: StockAllocation[]; plan: RoutePlan }> = [];

      if (singlePlan) {
        assignedBatches.push({ batch: depotAllocs, plan: singlePlan });
      } else if (depotAllocs.length > 1) {
        // Multi-vehicle cargo split when combined depot payload exceeds a single vehicle's capacity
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
          const vehicle = this.state.vehicles.find((v) => v.id === plan.vehicleId);
          if (vehicle) {
            vehicle.status = 'EN_ROUTE';
            vehicle.activeRouteZoneIds = plan.zonePath;
            vehicle.activeRouteEdgeIds = plan.edgeIds;
            vehicle.remainingMinutes = plan.estimatedMinutes;
            vehicle.totalRouteMinutes = plan.estimatedMinutes;
            vehicle.assignedOrderId = orderId;
            vehicle.googleMapsNavUrl = plan.googleMapsNavUrl;
          }
        }

        this.recordEvent({
          orderId,
          fromAgent: 'RoutingAgent',
          toAgent: 'SupervisorAgent',
          eventType: 'ROUTE_COMPUTED',
          summary: `${executionMode === 'supervised' ? 'Proposed' : 'Assigned'} ${plan.vehicleCallsign} (${plan.totalDistanceKm} km, ETA ${plan.estimatedMinutes} min, safety ${plan.safetyScore}/100)`,
          reasoning: `Safe path: ${plan.zonePath.join(' -> ')} avoiding closed corridors.`,
        });
      }
    }

    if (routes.length > 0) {
      const zonesById = new Map(this.state.zones.map((z) => [z.id, z]));
      await Promise.all(
        routes.map(async (plan) => {
          const geoPoints = plan.zonePath
            .map((id) => zonesById.get(id)?.position)
            .filter((p): p is NonNullable<typeof p> => Boolean(p));
          const roadEstimate = await estimateRoadDistance(geoPoints);
          if (roadEstimate) {
            plan.osrmDistanceKm = roadEstimate.distanceKm;
          }
        })
      );
    }

    if (executionMode === 'auto' && rolledBackAllocations.length > 0) {
      this.inventoryAgent.rollback(this.state.depots, rolledBackAllocations);
    }

    const unmetDemand = buildUnmetDemand(
      triage.items,
      committedAllocations,
      rolledBackAllocations.length > 0
        ? 'Vehicle or safe passable corridor unavailable for remaining depot cargo'
        : 'Depot reserve-floor protection or insufficient regional stock'
    );

    // 5. Supervisor Agent performs deterministic policy consistency verification
    const supervisorReport = this.supervisorAgent.validatePlan({
      targetZoneName: targetZone.name,
      coldChainRequired: triage.coldChainRequired,
      allocations: committedAllocations,
      unmetDemand,
      routes,
      excludedRoads,
      depots: this.state.depots,
      vehicles: this.state.vehicles,
      weatherSource: targetZone.weather.source,
    });

    this.recordEvent({
      orderId,
      fromAgent: 'SupervisorAgent',
      toAgent: 'CoordinatorAgent',
      eventType: 'POLICY_VALIDATED',
      summary: `Policy audit: ${supervisorReport.recommendation.replaceAll('_', ' ')} (${supervisorReport.policyChecks.filter((c) => c.status === 'PASS').length}/${supervisorReport.policyChecks.length} checks PASS)`,
      reasoning: supervisorReport.warnings[0] ?? 'All safety, capacity, cold-chain, and route constraints satisfied.',
    });

    const resolvedStatus: ReliefOrder['status'] =
      routes.length === 0
        ? 'BLOCKED'
        : executionMode === 'supervised'
          ? 'PENDING_APPROVAL'
          : invResult.unfulfilled.length > 0 || rolledBackAllocations.length > 0
            ? 'PARTIAL_DISPATCH'
            : 'DISPATCHED';

    // 6. Communication Agent prepares factual bulletin
    const fieldBulletin = this.communicationAgent.draftBulletin({
      orderId,
      targetZoneName: targetZone.name,
      urgency: triage.urgency,
      status: resolvedStatus,
      allocations: committedAllocations,
      unmetDemand,
      routes,
      excludedRoads,
    });

    this.recordEvent({
      orderId,
      fromAgent: 'CommunicationAgent',
      toAgent: 'CoordinatorAgent',
      eventType: 'COMMUNICATION_DRAFTED',
      summary: `Prepared ${resolvedStatus === 'PENDING_APPROVAL' ? 'proposed' : 'active'} field bulletin for ${targetZone.name}`,
      reasoning: fieldBulletin,
    });

    const deterministicBriefing =
      resolvedStatus === 'BLOCKED'
        ? `Unable to dispatch to ${targetZone.name}: no available vehicle has a safe unblocked route around active closures.`
        : `${resolvedStatus === 'PENDING_APPROVAL' ? 'Proposed plan awaiting human approval:' : 'Dispatched'} ${routes.length} unit(s) (${routes.map((r) => `${r.vehicleCallsign} via ${r.zonePath.join(' -> ')}, ETA ${r.estimatedMinutes}m`).join('; ')}) fulfilling ${committedAllocations.map((a) => `${a.quantity} ${SUPPLY_CATALOG[a.category].unit} ${a.category}`).join(', ')}.`;

    const facts = [
      `Order ${orderId} to ${targetZone.name} (${triage.urgency}, score ${triage.priorityScore})`,
      `Status: ${resolvedStatus}`,
      `Routes: ${routes.map((r) => `${r.vehicleCallsign}: ${r.zonePath.join('->')} (${r.estimatedMinutes}m, safety ${r.safetyScore})`).join('; ') || 'None'}`,
      `Allocations: ${committedAllocations.map((a) => `${a.quantity} ${a.category} from ${a.depotName}`).join('; ') || 'None'}`,
    ].join('\n');

    const briefingResult = await this.llm.synthesizeMissionBriefing(
      facts,
      deterministicBriefing,
      options
    );

    const order: ReliefOrder = {
      id: orderId,
      rawPrompt: input.rawPrompt,
      requesterName,
      targetZoneId: targetZone.id,
      targetZoneName: targetZone.name,
      urgency: triage.urgency,
      priorityScore: triage.priorityScore,
      coldChainRequired: triage.coldChainRequired,
      headcount: triage.headcount,
      items: triage.items,
      status: resolvedStatus,
      executionMode,
      clarifyingQuestions: [],
      allocations: committedAllocations,
      unmetDemand,
      excludedRoads,
      planningAssumptions: this.buildPlanningAssumptions(targetZone.weather.source),
      supervisorReport,
      fieldBulletin,
      routes,
      reasoningSummary: briefingResult.briefing,
      aiProviderUsed: triage.providerUsed !== 'deterministic' ? triage.providerUsed : briefingResult.providerUsed,
      idempotencyKey: cleanIdempKey,
      createdAt: new Date().toISOString(),
    };

    this.state.orders.unshift(order);
    if (this.state.orders.length > MAX_ORDERS) {
      this.state.orders.length = MAX_ORDERS;
    }
    this.recordEvent({
      orderId,
      fromAgent: 'CoordinatorAgent',
      toAgent: 'Dispatcher',
      eventType: resolvedStatus === 'PENDING_APPROVAL' ? 'APPROVAL_REQUESTED' : 'DISPATCH_COMMITTED',
      summary:
        resolvedStatus === 'PENDING_APPROVAL'
          ? `Order ${order.id} awaiting human sign-off for ${targetZone.name}`
          : `Order ${order.id} ${order.status} for ${targetZone.name}`,
      reasoning: order.reasoningSummary,
    });

    this.recordAudit({
      actorRole,
      actorName: requesterName,
      action: resolvedStatus === 'PENDING_APPROVAL' ? 'PLAN_PROPOSED' : 'ORDER_DISPATCHED',
      entityType: 'ORDER',
      entityId: order.id,
      summary: `${resolvedStatus} for ${targetZone.name} (${committedAllocations.length} depot allocation(s), ${routes.length} vehicle(s))`,
      idempotencyKey: cleanIdempKey,
    });

    logger.info('CoordinatorAgent', 'Processed relief order', {
      orderId: order.id,
      status: order.status,
      executionMode,
      aiProvider: order.aiProviderUsed,
      routesCount: order.routes.length,
    });

    return {
      order,
      newEvents: this.state.agentEvents.filter((e) => !beforeIds.has(e.id)),
    };
  }

  private buildPlanningAssumptions(weatherSource: 'open-meteo' | 'simulation'): string[] {
    return [
      'Stock allocations respect depot cold-chain capability and protect 25% emergency clinic reserve floors.',
      'Closed/flooded corridors are strictly excluded from vehicle Dijkstra routing.',
      weatherSource === 'open-meteo'
        ? 'Weather feeds are synced live from Open-Meteo; road/flood depth triggers remain simulated decision-support models.'
        : 'All disaster flood depths, depot stocks, and road closures in scenario mode are synthetic demonstration models.',
    ];
  }

  /**
   * Transactional human approval of a PENDING_APPROVAL order after verifying
   * plan freshness against live corridor, vehicle, and depot state.
   */
  approveOrder(
    orderId: string,
    actor: { role: OperatorRole; name: string }
  ): { order: ReliefOrder; snapshot: SwarmStateSnapshot } {
    const order = this.state.orders.find((o) => o.id === orderId);
    if (!order) {
      throw new NotFoundError(`Order ${orderId} not found.`);
    }

    this.refreshEdgeWeatherAndRoutes();
    const edgesById = new Map(this.state.edges.map((e) => [e.id, { status: e.status, name: e.name }]));
    const check = this.supervisorAgent.verifyPlanCurrency(order, this.state.depots, this.state.vehicles, edgesById);
    if (!check.valid) {
      throw new ConflictError(check.reason ?? 'Plan is no longer valid for execution.');
    }

    // Deduct allocated quantities atomically
    for (const alloc of order.allocations) {
      const depot = this.state.depots.find((d) => d.id === alloc.depotId);
      const stock = depot?.stocks.find((s) => s.category === alloc.category);
      if (!depot || !stock) {
        throw new ConflictError(`Depot or stock line missing for ${alloc.depotId}/${alloc.category}.`);
      }
      stock.quantity -= alloc.quantity;
    }

    // Assign vehicles
    for (const plan of order.routes) {
      const vehicle = this.state.vehicles.find((v) => v.id === plan.vehicleId);
      if (!vehicle) {
        throw new ConflictError(`Vehicle ${plan.vehicleId} is no longer registered.`);
      }
      vehicle.status = 'EN_ROUTE';
      vehicle.activeRouteZoneIds = plan.zonePath;
      vehicle.activeRouteEdgeIds = plan.edgeIds;
      vehicle.remainingMinutes = plan.estimatedMinutes;
      vehicle.totalRouteMinutes = plan.estimatedMinutes;
      vehicle.assignedOrderId = order.id;
      vehicle.googleMapsNavUrl = plan.googleMapsNavUrl;
    }

    const now = new Date().toISOString();
    order.status = (order.unmetDemand?.length ?? 0) > 0 ? 'PARTIAL_DISPATCH' : 'DISPATCHED';
    order.approvedBy = `${actor.name} (${actor.role})`;
    order.approvedAt = now;
    order.fieldBulletin = this.communicationAgent.draftBulletin({
      orderId: order.id,
      targetZoneName: order.targetZoneName,
      urgency: order.urgency,
      status: order.status,
      allocations: order.allocations,
      unmetDemand: order.unmetDemand ?? [],
      routes: order.routes,
      excludedRoads: order.excludedRoads ?? [],
    });

    this.recordEvent({
      orderId: order.id,
      fromAgent: 'CoordinatorAgent',
      toAgent: 'Dispatcher',
      eventType: 'APPROVAL_COMMITTED',
      summary: `Human sign-off committed dispatch ${order.id} by ${actor.name}`,
      reasoning: `Reserved stock and dispatched ${order.routes.length} vehicle(s) to ${order.targetZoneName}.`,
    });

    this.recordAudit({
      actorRole: actor.role,
      actorName: actor.name,
      action: 'ORDER_APPROVED',
      entityType: 'ORDER',
      entityId: order.id,
      summary: `Approved ${order.id} for ${order.targetZoneName}; deducted depot stock and dispatched ${order.routes.length} unit(s).`,
    });

    return { order, snapshot: this.getSnapshot() };
  }

  /**
   * Rejects a PENDING_APPROVAL plan without modifying depot stock or vehicles.
   */
  rejectOrder(
    orderId: string,
    actor: { role: OperatorRole; name: string },
    reason = 'Rejected by duty coordinator'
  ): { order: ReliefOrder; snapshot: SwarmStateSnapshot } {
    const order = this.state.orders.find((o) => o.id === orderId);
    if (!order) throw new NotFoundError(`Order ${orderId} not found.`);
    if (order.status !== 'PENDING_APPROVAL') {
      throw new ConflictError(`Only pending plans can be rejected cleanly (current: ${order.status}).`);
    }

    order.status = 'CANCELLED';
    order.rejectedReason = reason;
    this.recordEvent({
      orderId: order.id,
      fromAgent: 'CoordinatorAgent',
      toAgent: 'Dispatcher',
      eventType: 'ORDER_CANCELLED',
      summary: `Plan ${order.id} rejected by ${actor.name}`,
      reasoning: reason,
    });
    this.recordAudit({
      actorRole: actor.role,
      actorName: actor.name,
      action: 'ORDER_REJECTED',
      entityType: 'ORDER',
      entityId: order.id,
      summary: `Rejected proposed plan ${order.id}: ${reason}`,
    });

    return { order, snapshot: this.getSnapshot() };
  }

  /**
   * Cancels an active or pending order, atomically restoring reserved depot stock
   * and returning assigned vehicles to IDLE standby.
   */
  cancelOrder(
    orderId: string,
    actor: { role: OperatorRole; name: string },
    reason = 'Cancelled by operations team'
  ): { order: ReliefOrder; snapshot: SwarmStateSnapshot } {
    const order = this.state.orders.find((o) => o.id === orderId);
    if (!order) throw new NotFoundError(`Order ${orderId} not found.`);
    if (order.status === 'CANCELLED' || order.status === 'DELIVERED') {
      throw new ConflictError(`Cannot cancel order in terminal state ${order.status}.`);
    }

    if (order.status === 'DISPATCHED' || order.status === 'PARTIAL_DISPATCH') {
      this.inventoryAgent.rollback(this.state.depots, order.allocations);
      for (const vehicle of this.state.vehicles) {
        if (vehicle.assignedOrderId === order.id) {
          vehicle.status = 'IDLE';
          vehicle.activeRouteZoneIds = [];
          vehicle.activeRouteEdgeIds = [];
          vehicle.remainingMinutes = 0;
          vehicle.totalRouteMinutes = 0;
          vehicle.assignedOrderId = undefined;
          vehicle.googleMapsNavUrl = undefined;
        }
      }
    }

    order.status = 'CANCELLED';
    order.rejectedReason = reason;

    this.recordEvent({
      orderId: order.id,
      fromAgent: 'InventoryAgent',
      toAgent: 'CoordinatorAgent',
      eventType: 'ORDER_CANCELLED',
      summary: `Order ${order.id} cancelled; depot stock restored`,
      reasoning: reason,
    });

    this.recordAudit({
      actorRole: actor.role,
      actorName: actor.name,
      action: 'ORDER_CANCELLED_ROLLBACK',
      entityType: 'ORDER',
      entityId: order.id,
      summary: `Cancelled ${order.id}: restored allocated cargo and returned units to IDLE.`,
    });

    return { order, snapshot: this.getSnapshot() };
  }

  injectScenario(scenarioId: ScenarioTriggerId): {
    description: string;
    snapshot: SwarmStateSnapshot;
  } {
    if (scenarioId === 'reset') {
      return {
        description: 'Reset network, stock, weather, and fleet to baseline readiness.',
        snapshot: this.resetSimulation(),
      };
    }

    if (scenarioId === 'depot_outage_kkd') {
      const kkd = this.state.depots.find((d) => d.id === 'depot-kkd');
      if (kkd) kkd.operational = false;
      const desc = 'Kakinada Central Relief Depot experienced backup generator outage; InventoryAgent routed requests to Highland & Inland reserves.';
      this.recordEvent({
        fromAgent: 'InventoryAgent',
        toAgent: 'CoordinatorAgent',
        eventType: 'WEATHER_ALERT',
        summary: 'Kakinada Central Depot temporarily offline',
        reasoning: desc,
      });
      return { description: desc, snapshot: this.getSnapshot() };
    }

    const applied = this.weatherAgent.applyScenarioToZones(this.state.zones, scenarioId);
    this.state.zones = applied.zones;
    this.refreshEdgeWeatherAndRoutes();

    this.recordEvent({
      fromAgent: 'WeatherHazardAgent',
      toAgent: 'CoordinatorAgent',
      eventType: 'WEATHER_ALERT',
      summary: `Scenario triggered: ${scenarioId}`,
      reasoning: applied.description,
    });

    return {
      description: applied.description,
      snapshot: this.getSnapshot(),
    };
  }

  async runStory(
    storyId: string,
    options?: ProviderCallOptions
  ): Promise<{ order: ReliefOrder; storyId: string; snapshot: SwarmStateSnapshot }> {
    return this.runExclusive(async () => {
      const story = DISASTER_STORIES.find((s) => s.id === storyId);
      if (!story) {
        throw new Error(`Unknown story id: ${storyId}`);
      }

      this.resetSimulation(true);
      if (story.scenarioBeforeRun) {
        this.injectScenario(story.scenarioBeforeRun);
      }

      const { order } = await this.submitOrderInternal(
        {
          rawPrompt: story.promptText,
          requesterName: `Story Runner (${story.badge})`,
          targetZoneId: story.targetZoneId,
          headcount: story.headcount,
          items: story.items,
        },
        options
      );

      // For Story 2 (Dynamic Re-Routing), immediately demonstrate mid-transit bridge flood and autonomous reroute
      if (story.id === 'story-bridge-reroute') {
        this.advanceTick(10);
        this.injectScenario('bridge_collapse_riverbend');
      }

      return {
        order,
        storyId: story.id,
        snapshot: this.getSnapshot(),
      };
    });
  }

  advanceTick(minutesStep = 10): SwarmStateSnapshot {
    this.state.tickCount += 1;
    const zonesById = new Map(this.state.zones.map((z) => [z.id, z]));

    for (const vehicle of this.state.vehicles) {
      if (vehicle.status !== 'EN_ROUTE' && vehicle.status !== 'REROUTED') continue;
      vehicle.remainingMinutes = Math.max(0, vehicle.remainingMinutes - minutesStep);

      const path = vehicle.activeRouteZoneIds;
      if (path.length >= 2 && vehicle.totalRouteMinutes > 0) {
        const progress = 1 - vehicle.remainingMinutes / vehicle.totalRouteMinutes;
        const clamped = Math.min(1, Math.max(0, progress));
        const segmentCount = path.length - 1;
        const scaled = clamped * segmentCount;
        const segIdx = Math.min(segmentCount - 1, Math.floor(scaled));
        const localT = scaled - segIdx;

        const fromZone = zonesById.get(path[segIdx]!);
        const toZone = zonesById.get(path[segIdx + 1]!);
        if (fromZone && toZone) {
          vehicle.position = {
            lat: fromZone.position.lat + (toZone.position.lat - fromZone.position.lat) * localT,
            lng: fromZone.position.lng + (toZone.position.lng - fromZone.position.lng) * localT,
            x: Math.round(fromZone.position.x + (toZone.position.x - fromZone.position.x) * localT),
            y: Math.round(fromZone.position.y + (toZone.position.y - fromZone.position.y) * localT),
          };
          vehicle.currentZoneId = localT >= 0.5 ? toZone.id : fromZone.id;
        }
      }

      if (vehicle.remainingMinutes === 0) {
        const destinationId = path[path.length - 1];
        const destZone = destinationId ? zonesById.get(destinationId) : undefined;
        if (destZone) {
          vehicle.currentZoneId = destZone.id;
          vehicle.position = { ...destZone.position };
        }
        const order = this.state.orders.find((o) => o.id === vehicle.assignedOrderId);
        vehicle.status = 'IDLE';
        vehicle.activeRouteZoneIds = [];
        vehicle.activeRouteEdgeIds = [];
        vehicle.totalRouteMinutes = 0;

        if (order) {
          const otherActive = this.state.vehicles.some(
            (v) => v.assignedOrderId === order.id && v.id !== vehicle.id && v.status !== 'IDLE'
          );
          if (!otherActive && (order.status === 'DISPATCHED' || order.status === 'PARTIAL_DISPATCH')) {
            order.status = 'DELIVERED';
          }
          this.recordEvent({
            orderId: order.id,
            fromAgent: 'RoutingAgent',
            toAgent: 'CoordinatorAgent',
            eventType: 'DISPATCH_COMMITTED',
            summary: `${vehicle.callsign} completed delivery at ${destZone?.name ?? destinationId}`,
            reasoning: 'Cargo handed over to local relief camp team; unit returning to standby.',
          });
        }
        vehicle.assignedOrderId = undefined;
      }
    }

    this.state.lastUpdatedAt = new Date().toISOString();
    return this.getSnapshot();
  }

  async syncLiveWeather(): Promise<{ source: 'open-meteo' | 'simulation'; liveCount: number; snapshot: SwarmStateSnapshot }> {
    return this.runExclusive(async () => {
      const result = await syncLiveWeatherForZones(this.state.zones);
      this.state.zones = result.updatedZones;
      this.refreshEdgeWeatherAndRoutes();
      this.recordEvent({
        fromAgent: 'WeatherHazardAgent',
        toAgent: 'CoordinatorAgent',
        eventType: 'WEATHER_ALERT',
        summary:
          result.source === 'open-meteo'
            ? `Live Open-Meteo weather telemetry synced (${result.liveCount} zones)`
            : 'Retained deterministic storm simulation weather telemetry',
        reasoning: 'Re-evaluated road edge flood & wind thresholds across all 11 corridors.',
      });
      this.state.lastUpdatedAt = new Date().toISOString();
      return {
        source: result.source,
        liveCount: result.liveCount,
        snapshot: this.getSnapshot(),
      };
    });
  }
}

export function createAgentRoleLabel(role: AgentRole): string {
  switch (role) {
    case 'TriageAgent':
      return 'Triage & Context';
    case 'WeatherHazardAgent':
      return 'Weather & Hazard';
    case 'InventoryAgent':
      return 'Inventory & Depot';
    case 'RoutingAgent':
      return 'Route & Fleet';
    case 'SupervisorAgent':
      return 'Supervisor Policy';
    case 'CommunicationAgent':
      return 'Field Comms';
    case 'CoordinatorAgent':
      return 'Swarm Coordinator';
  }
}
