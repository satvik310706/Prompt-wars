export type UrgencyLevel = 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW';

export type SupplyCategory =
  | 'insulin_cold_chain'
  | 'potable_water'
  | 'emergency_rations'
  | 'trauma_kits'
  | 'solar_generators';

export type VehicleClass =
  | 'amphibious_4x4'
  | 'medical_van'
  | 'cargo_truck'
  | 'relief_drone';

export type RoadTerrain =
  | 'highway'
  | 'bridge'
  | 'coastal_causeway'
  | 'elevated_bypass'
  | 'air_corridor';

export type RoadStatus = 'CLEAR' | 'CAUTION' | 'HAZARD' | 'CLOSED';

export type VehicleStatus =
  | 'IDLE'
  | 'EN_ROUTE'
  | 'REROUTED'
  | 'DELIVERING'
  | 'DELAYED';

export type AgentRole =
  | 'TriageAgent'
  | 'WeatherHazardAgent'
  | 'InventoryAgent'
  | 'RoutingAgent'
  | 'CoordinatorAgent'
  | 'SupervisorAgent'
  | 'CommunicationAgent';

export type OperatorRole =
  | 'SUPER_ADMIN'
  | 'EMERGENCY_COORDINATOR'
  | 'LOGISTICS_MANAGER'
  | 'VIEWER';

export type ExecutionMode = 'auto' | 'supervised';

export type AIProviderName = 'gemini' | 'groq' | 'openrouter' | 'deterministic';

export interface UnmetDemandItem {
  category: SupplyCategory;
  requested: number;
  allocated: number;
  shortfall: number;
  reason: string;
}

export interface ExcludedRoadItem {
  edgeId: string;
  edgeName: string;
  status: RoadStatus;
  reason: string;
}

export interface PolicyCheckItem {
  rule: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail: string;
}

export interface SupervisorReport {
  recommendation: 'APPROVE_RECOMMENDED' | 'APPROVE_WITH_CAUTION' | 'HOLD_FOR_REVIEW' | 'REJECTED';
  policyChecks: PolicyCheckItem[];
  warnings: string[];
  validatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorRole: OperatorRole;
  actorName: string;
  action: string;
  entityType: 'ORDER' | 'SCENARIO' | 'LOCATION' | 'RBAC' | 'PROVIDER';
  entityId: string;
  summary: string;
  idempotencyKey?: string;
  timestamp: string;
}

export interface GeoPoint {
  lat: number;
  lng: number;
  x: number;
  y: number;
}

export interface WeatherCondition {
  rainfallMmHr: number;
  windKmh: number;
  floodDepthCm: number;
  visibilityKm: number;
  summary: string;
  severity: RoadStatus;
  source: 'open-meteo' | 'simulation';
  updatedAt: string;
}

export interface Zone {
  id: string;
  name: string;
  kind: 'depot' | 'clinic' | 'shelter' | 'outpost';
  populationAtRisk: number;
  position: GeoPoint;
  weather: WeatherCondition;
}

export interface RoadEdge {
  id: string;
  name: string;
  fromZoneId: string;
  toZoneId: string;
  terrain: RoadTerrain;
  distanceKm: number;
  baseMinutes: number;
  floodThresholdCm: number;
  windThresholdKmh: number;
  status: RoadStatus;
  hazardMultiplier: number;
  closureReason?: string;
}

export interface SupplyStock {
  category: SupplyCategory;
  label: string;
  unit: string;
  quantity: number;
  reserveFloor: number;
  weightPerUnitKg: number;
  requiresColdChain: boolean;
}

export interface Depot {
  id: string;
  name: string;
  supplierOrg: string;
  zoneId: string;
  coldChainReady: boolean;
  operational: boolean;
  stocks: SupplyStock[];
}

export interface Vehicle {
  id: string;
  callsign: string;
  vehicleClass: VehicleClass;
  coldChainCapable: boolean;
  maxPayloadKg: number;
  rangeKm: number;
  speedMultiplier: number;
  homeDepotId: string;
  currentZoneId: string;
  position: GeoPoint;
  status: VehicleStatus;
  activeRouteZoneIds: string[];
  activeRouteEdgeIds: string[];
  remainingMinutes: number;
  totalRouteMinutes: number;
  assignedOrderId?: string;
  googleMapsNavUrl?: string;
}

export interface RequestedItem {
  category: SupplyCategory;
  quantity: number;
}

export interface StockAllocation {
  depotId: string;
  depotName: string;
  zoneId: string;
  category: SupplyCategory;
  quantity: number;
  weightKg: number;
}

export interface RouteLeg {
  edgeId: string;
  edgeName: string;
  fromZoneId: string;
  toZoneId: string;
  distanceKm: number;
  estimatedMinutes: number;
  status: RoadStatus;
}

export interface RoutePlan {
  vehicleId: string;
  vehicleCallsign: string;
  vehicleClass: VehicleClass;
  fromZoneId: string;
  toZoneId: string;
  zonePath: string[];
  edgeIds: string[];
  legs: RouteLeg[];
  totalDistanceKm: number;
  estimatedMinutes: number;
  safetyScore: number;
  googleMapsNavUrl: string;
  osrmDistanceKm?: number;
}

export interface ReliefOrder {
  id: string;
  rawPrompt: string;
  requesterName: string;
  targetZoneId: string;
  targetZoneName: string;
  urgency: UrgencyLevel;
  priorityScore: number;
  coldChainRequired: boolean;
  headcount: number;
  items: RequestedItem[];
  status:
    | 'NEEDS_CLARIFICATION'
    | 'PENDING_APPROVAL'
    | 'DISPATCHED'
    | 'PARTIAL_DISPATCH'
    | 'BLOCKED'
    | 'DELIVERED'
    | 'CANCELLED';
  executionMode?: ExecutionMode;
  clarifyingQuestions: string[];
  allocations: StockAllocation[];
  unmetDemand?: UnmetDemandItem[];
  excludedRoads?: ExcludedRoadItem[];
  planningAssumptions?: string[];
  supervisorReport?: SupervisorReport;
  fieldBulletin?: string;
  routes: RoutePlan[];
  reasoningSummary: string;
  aiProviderUsed: AIProviderName;
  idempotencyKey?: string;
  approvedBy?: string;
  approvedAt?: string;
  rejectedReason?: string;
  createdAt: string;
}

export interface AgentEvent {
  id: string;
  orderId?: string;
  fromAgent: AgentRole;
  toAgent: AgentRole | 'Dispatcher';
  eventType:
    | 'TRIAGE_ASSESSED'
    | 'CLARIFICATION_REQUESTED'
    | 'WEATHER_ALERT'
    | 'INVENTORY_RESERVED'
    | 'INVENTORY_SPLIT'
    | 'ROUTE_COMPUTED'
    | 'AUTONOMOUS_REROUTE'
    | 'DISPATCH_COMMITTED'
    | 'PREEMPTION_GUARD'
    | 'POLICY_VALIDATED'
    | 'APPROVAL_REQUESTED'
    | 'APPROVAL_COMMITTED'
    | 'ORDER_CANCELLED'
    | 'COMMUNICATION_DRAFTED';
  summary: string;
  reasoning: string;
  timestamp: string;
}

export interface ProviderHealth {
  provider: AIProviderName;
  configured: boolean;
  circuitState: 'CLOSED' | 'OPEN_COOLDOWN';
  statusTag?: 'READY' | 'COOLDOWN' | 'MISCONFIGURED' | 'CREDITS_DEPLETED' | 'FALLBACK';
  successCount: number;
  failureCount: number;
  lastLatencyMs?: number;
  lastModel?: string;
  lastError?: string;
  cooldownUntil?: string;
}

export interface DisasterStory {
  id: string;
  title: string;
  badge: string;
  summary: string;
  scenarioBeforeRun?: ScenarioTriggerId;
  promptText: string;
  targetZoneId?: string;
  headcount?: number;
  items?: RequestedItem[];
  expectedOutcome: string;
}

export type ScenarioTriggerId =
  | 'flash_flood_harbor'
  | 'bridge_collapse_riverbend'
  | 'cyclone_squall'
  | 'medical_surge_island'
  | 'depot_outage_kkd'
  | 'reset';

export interface AnchorRegion {
  name: string;
  lat: number;
  lng: number;
  mode: 'default-coastal' | 'live-gps' | 'searched-city';
}

export interface DatabaseStatusInfo {
  driver: 'postgres' | 'rtdb' | 'firestore' | 'sqlite' | 'memory';
  connected: boolean;
  durable: boolean;
  location: string;
  ordersCount: number;
  auditLogsCount: number;
  depotsCount: number;
  firestoreClientConfigured: boolean;
  lastError?: string;
  lastSavedAt?: string;
}

export interface SwarmStateSnapshot {
  anchorRegion: AnchorRegion;
  zones: Zone[];
  edges: RoadEdge[];
  depots: Depot[];
  vehicles: Vehicle[];
  orders: ReliefOrder[];
  agentEvents: AgentEvent[];
  auditLogs?: AuditLogEntry[];
  database?: DatabaseStatusInfo;
  stories: DisasterStory[];
  providers: ProviderHealth[];
  tickCount: number;
  lastUpdatedAt: string;
}

export interface TriageResult {
  targetZoneId?: string;
  urgency: UrgencyLevel;
  priorityScore: number;
  coldChainRequired: boolean;
  headcount: number;
  items: RequestedItem[];
  needsClarification: boolean;
  clarifyingQuestions: string[];
  reasoning: string;
  providerUsed: AIProviderName;
}

export type AppPageId = 'intro' | 'overview' | 'map' | 'dispatch' | 'stories' | 'operations';

export type RagChunkCategory =
  | 'network'
  | 'weather'
  | 'corridor'
  | 'depot'
  | 'fleet'
  | 'order'
  | 'audit'
  | 'ai'
  | 'sop';

export interface RagSourceRef {
  id: string;
  title: string;
  category: RagChunkCategory;
  provenance: 'LIVE' | 'SIMULATED' | 'SOP';
  snippet: string;
}

export interface RagChatResponse {
  answer: string;
  citations: string[];
  retrievedSources: RagSourceRef[];
  suggestedFollowUps: string[];
  recommendedPage?: AppPageId | null;
  providerUsed: AIProviderName;
  latencyMs: number;
  timestamp: string;
}
