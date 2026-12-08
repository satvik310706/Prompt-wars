import {
  AnchorRegion,
  Depot,
  DisasterStory,
  RoadEdge,
  SupplyCategory,
  SwarmStateSnapshot,
  Vehicle,
  Zone,
} from './types';

export const DEFAULT_ANCHOR_REGION: AnchorRegion = {
  name: 'Kakinada–Godavari Coastal Delta',
  lat: 16.95,
  lng: 82.15,
  mode: 'default-coastal',
};

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.max(4, Math.round(2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))));
}

export const SUPPLY_CATALOG: Record<
  SupplyCategory,
  { label: string; unit: string; weightPerUnitKg: number; requiresColdChain: boolean }
> = {
  insulin_cold_chain: {
    label: 'Cold-Chain Insulin & Vaccines',
    unit: 'vials',
    weightPerUnitKg: 0.4,
    requiresColdChain: true,
  },
  potable_water: {
    label: 'Sterile Potable Water Packs',
    unit: 'liters',
    weightPerUnitKg: 1.0,
    requiresColdChain: false,
  },
  emergency_rations: {
    label: 'High-Energy MRE Rations',
    unit: 'meals',
    weightPerUnitKg: 0.6,
    requiresColdChain: false,
  },
  trauma_kits: {
    label: 'Emergency Trauma & Dialysis Kits',
    unit: 'kits',
    weightPerUnitKg: 2.5,
    requiresColdChain: false,
  },
  solar_generators: {
    label: 'Portable Medical Solar Generators',
    unit: 'units',
    weightPerUnitKg: 18.0,
    requiresColdChain: false,
  },
};

export function createInitialZones(): Zone[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'zone-hub-kkd',
      name: 'Kakinada Port Hub',
      kind: 'depot',
      populationAtRisk: 1400,
      position: { lat: 16.9891, lng: 82.2475, x: 680, y: 240 },
      weather: {
        rainfallMmHr: 12,
        windKmh: 34,
        floodDepthCm: 6,
        visibilityKm: 7.5,
        summary: 'Coastal squall warning',
        severity: 'CLEAR',
        source: 'simulation',
        updatedAt: now,
      },
    },
    {
      id: 'zone-highlands',
      name: 'Peddapuram Highland Staging',
      kind: 'depot',
      populationAtRisk: 600,
      position: { lat: 17.0764, lng: 82.1381, x: 420, y: 110 },
      weather: {
        rainfallMmHr: 6,
        windKmh: 22,
        floodDepthCm: 2,
        visibilityKm: 9.0,
        summary: 'Elevated clear staging',
        severity: 'CLEAR',
        source: 'simulation',
        updatedAt: now,
      },
    },
    {
      id: 'zone-inland',
      name: 'Rajahmundry Inland Reserve',
      kind: 'depot',
      populationAtRisk: 900,
      position: { lat: 17.0005, lng: 81.804, x: 130, y: 210 },
      weather: {
        rainfallMmHr: 4,
        windKmh: 18,
        floodDepthCm: 0,
        visibilityKm: 10.0,
        summary: 'Clear inland corridor',
        severity: 'CLEAR',
        source: 'simulation',
        updatedAt: now,
      },
    },
    {
      id: 'zone-harbor',
      name: 'Harbor Ward Dialysis Clinic',
      kind: 'clinic',
      populationAtRisk: 3200,
      position: { lat: 16.942, lng: 82.265, x: 780, y: 375 },
      weather: {
        rainfallMmHr: 28,
        windKmh: 48,
        floodDepthCm: 14,
        visibilityKm: 4.5,
        summary: 'Rising tidal storm drain surge',
        severity: 'CAUTION',
        source: 'simulation',
        updatedAt: now,
      },
    },
    {
      id: 'zone-riverbend',
      name: 'Godavari Riverbend Shelter',
      kind: 'shelter',
      populationAtRisk: 4800,
      position: { lat: 16.825, lng: 82.035, x: 340, y: 420 },
      weather: {
        rainfallMmHr: 22,
        windKmh: 40,
        floodDepthCm: 12,
        visibilityKm: 5.2,
        summary: 'Heavy monsoon inflow',
        severity: 'CAUTION',
        source: 'simulation',
        updatedAt: now,
      },
    },
    {
      id: 'zone-eastcamp',
      name: 'Yanam East Flood Camp',
      kind: 'shelter',
      populationAtRisk: 5400,
      position: { lat: 16.733, lng: 82.217, x: 640, y: 515 },
      weather: {
        rainfallMmHr: 32,
        windKmh: 52,
        floodDepthCm: 18,
        visibilityKm: 3.8,
        summary: 'Waterlogged low-lying delta',
        severity: 'CAUTION',
        source: 'simulation',
        updatedAt: now,
      },
    },
    {
      id: 'zone-hopeisland',
      name: 'Hope Island Coastal Outpost',
      kind: 'outpost',
      populationAtRisk: 850,
      position: { lat: 16.915, lng: 82.345, x: 900, y: 260 },
      weather: {
        rainfallMmHr: 38,
        windKmh: 58,
        floodDepthCm: 20,
        visibilityKm: 3.0,
        summary: 'High surf & coastal gusts',
        severity: 'CAUTION',
        source: 'simulation',
        updatedAt: now,
      },
    },
  ];
}

export function createInitialEdges(): RoadEdge[] {
  return [
    {
      id: 'edge-inland-highlands',
      name: 'NH-216 Inland Ridge Hwy',
      fromZoneId: 'zone-inland',
      toZoneId: 'zone-highlands',
      terrain: 'highway',
      distanceKm: 37,
      baseMinutes: 38,
      floodThresholdCm: 55,
      windThresholdKmh: 110,
      status: 'CLEAR',
      hazardMultiplier: 1.0,
    },
    {
      id: 'edge-highlands-kkd',
      name: 'Peddapuram–Port Expressway',
      fromZoneId: 'zone-highlands',
      toZoneId: 'zone-hub-kkd',
      terrain: 'highway',
      distanceKm: 20,
      baseMinutes: 22,
      floodThresholdCm: 50,
      windThresholdKmh: 105,
      status: 'CLEAR',
      hazardMultiplier: 1.0,
    },
    {
      id: 'edge-inland-riverbend',
      name: 'West Canal Highway',
      fromZoneId: 'zone-inland',
      toZoneId: 'zone-riverbend',
      terrain: 'highway',
      distanceKm: 32,
      baseMinutes: 35,
      floodThresholdCm: 34,
      windThresholdKmh: 95,
      status: 'CLEAR',
      hazardMultiplier: 1.0,
    },
    {
      id: 'edge-highlands-riverbend',
      name: 'Elevated Highland Bypass',
      fromZoneId: 'zone-highlands',
      toZoneId: 'zone-riverbend',
      terrain: 'elevated_bypass',
      distanceKm: 38,
      baseMinutes: 42,
      floodThresholdCm: 70,
      windThresholdKmh: 120,
      status: 'CLEAR',
      hazardMultiplier: 1.0,
    },
    {
      id: 'edge-kkd-harbor',
      name: 'Salt Creek Harbor Bridge',
      fromZoneId: 'zone-hub-kkd',
      toZoneId: 'zone-harbor',
      terrain: 'bridge',
      distanceKm: 7,
      baseMinutes: 10,
      floodThresholdCm: 22,
      windThresholdKmh: 75,
      status: 'CAUTION',
      hazardMultiplier: 1.35,
    },
    {
      id: 'edge-highlands-harbor',
      name: 'Highland Medical Overpass',
      fromZoneId: 'zone-highlands',
      toZoneId: 'zone-harbor',
      terrain: 'elevated_bypass',
      distanceKm: 28,
      baseMinutes: 33,
      floodThresholdCm: 65,
      windThresholdKmh: 115,
      status: 'CLEAR',
      hazardMultiplier: 1.0,
    },
    {
      id: 'edge-kkd-riverbend',
      name: 'Coringa Delta Causeway',
      fromZoneId: 'zone-hub-kkd',
      toZoneId: 'zone-riverbend',
      terrain: 'coastal_causeway',
      distanceKm: 30,
      baseMinutes: 34,
      floodThresholdCm: 28,
      windThresholdKmh: 80,
      status: 'CAUTION',
      hazardMultiplier: 1.25,
    },
    {
      id: 'edge-riverbend-eastcamp',
      name: 'Godavari South Bridge',
      fromZoneId: 'zone-riverbend',
      toZoneId: 'zone-eastcamp',
      terrain: 'bridge',
      distanceKm: 23,
      baseMinutes: 27,
      floodThresholdCm: 26,
      windThresholdKmh: 78,
      status: 'CAUTION',
      hazardMultiplier: 1.3,
    },
    {
      id: 'edge-harbor-eastcamp',
      name: 'Estuary Coastal Link',
      fromZoneId: 'zone-harbor',
      toZoneId: 'zone-eastcamp',
      terrain: 'coastal_causeway',
      distanceKm: 26,
      baseMinutes: 31,
      floodThresholdCm: 24,
      windThresholdKmh: 72,
      status: 'CAUTION',
      hazardMultiplier: 1.35,
    },
    {
      id: 'edge-highlands-eastcamp',
      name: 'Outer Ring Flood-Safe Corridor',
      fromZoneId: 'zone-highlands',
      toZoneId: 'zone-eastcamp',
      terrain: 'elevated_bypass',
      distanceKm: 46,
      baseMinutes: 50,
      floodThresholdCm: 72,
      windThresholdKmh: 120,
      status: 'CLEAR',
      hazardMultiplier: 1.0,
    },
    {
      id: 'edge-kkd-hopeisland',
      name: 'Hope Island Air-Sea Corridor',
      fromZoneId: 'zone-hub-kkd',
      toZoneId: 'zone-hopeisland',
      terrain: 'air_corridor',
      distanceKm: 13,
      baseMinutes: 14,
      floodThresholdCm: 200,
      windThresholdKmh: 92,
      status: 'CLEAR',
      hazardMultiplier: 1.15,
    },
  ];
}

export function createInitialDepots(): Depot[] {
  return [
    {
      id: 'depot-kkd',
      name: 'Kakinada Central Relief Depot',
      supplierOrg: 'AP State Disaster Supply Grid',
      zoneId: 'zone-hub-kkd',
      coldChainReady: true,
      operational: true,
      stocks: [
        { category: 'insulin_cold_chain', ...SUPPLY_CATALOG.insulin_cold_chain, quantity: 90, reserveFloor: 20 },
        { category: 'potable_water', ...SUPPLY_CATALOG.potable_water, quantity: 420, reserveFloor: 100 },
        { category: 'emergency_rations', ...SUPPLY_CATALOG.emergency_rations, quantity: 600, reserveFloor: 100 },
        { category: 'trauma_kits', ...SUPPLY_CATALOG.trauma_kits, quantity: 65, reserveFloor: 15 },
        { category: 'solar_generators', ...SUPPLY_CATALOG.solar_generators, quantity: 10, reserveFloor: 2 },
      ],
    },
    {
      id: 'depot-highlands',
      name: 'Peddapuram Highland Logistics Hub',
      supplierOrg: 'Red Cross Regional Cold Store',
      zoneId: 'zone-highlands',
      coldChainReady: true,
      operational: true,
      stocks: [
        { category: 'insulin_cold_chain', ...SUPPLY_CATALOG.insulin_cold_chain, quantity: 140, reserveFloor: 20 },
        { category: 'potable_water', ...SUPPLY_CATALOG.potable_water, quantity: 550, reserveFloor: 100 },
        { category: 'emergency_rations', ...SUPPLY_CATALOG.emergency_rations, quantity: 800, reserveFloor: 150 },
        { category: 'trauma_kits', ...SUPPLY_CATALOG.trauma_kits, quantity: 95, reserveFloor: 20 },
        { category: 'solar_generators', ...SUPPLY_CATALOG.solar_generators, quantity: 14, reserveFloor: 3 },
      ],
    },
    {
      id: 'depot-inland',
      name: 'Rajahmundry Strategic Medical Reserve',
      supplierOrg: 'National Emergency Medical Stockpile',
      zoneId: 'zone-inland',
      coldChainReady: true,
      operational: true,
      stocks: [
        { category: 'insulin_cold_chain', ...SUPPLY_CATALOG.insulin_cold_chain, quantity: 200, reserveFloor: 40 },
        { category: 'potable_water', ...SUPPLY_CATALOG.potable_water, quantity: 900, reserveFloor: 150 },
        { category: 'emergency_rations', ...SUPPLY_CATALOG.emergency_rations, quantity: 1200, reserveFloor: 200 },
        { category: 'trauma_kits', ...SUPPLY_CATALOG.trauma_kits, quantity: 150, reserveFloor: 30 },
        { category: 'solar_generators', ...SUPPLY_CATALOG.solar_generators, quantity: 20, reserveFloor: 4 },
      ],
    },
  ];
}

export function createInitialVehicles(): Vehicle[] {
  return [
    {
      id: 'veh-amphib-01',
      callsign: 'RESCUE-AMPHIB-01',
      vehicleClass: 'amphibious_4x4',
      coldChainCapable: true,
      maxPayloadKg: 1200,
      rangeKm: 240,
      speedMultiplier: 1.0,
      homeDepotId: 'depot-kkd',
      currentZoneId: 'zone-hub-kkd',
      position: { lat: 16.9891, lng: 82.2475, x: 680, y: 240 },
      status: 'IDLE',
      activeRouteZoneIds: [],
      activeRouteEdgeIds: [],
      remainingMinutes: 0,
      totalRouteMinutes: 0,
    },
    {
      id: 'veh-medvan-02',
      callsign: 'COLDCHAIN-MED-02',
      vehicleClass: 'medical_van',
      coldChainCapable: true,
      maxPayloadKg: 900,
      rangeKm: 280,
      speedMultiplier: 1.15,
      homeDepotId: 'depot-highlands',
      currentZoneId: 'zone-highlands',
      position: { lat: 17.0764, lng: 82.1381, x: 420, y: 110 },
      status: 'IDLE',
      activeRouteZoneIds: [],
      activeRouteEdgeIds: [],
      remainingMinutes: 0,
      totalRouteMinutes: 0,
    },
    {
      id: 'veh-cargo-03',
      callsign: 'HEAVY-CARGO-03',
      vehicleClass: 'cargo_truck',
      coldChainCapable: false,
      maxPayloadKg: 3500,
      rangeKm: 360,
      speedMultiplier: 0.9,
      homeDepotId: 'depot-inland',
      currentZoneId: 'zone-inland',
      position: { lat: 17.0005, lng: 81.804, x: 130, y: 210 },
      status: 'IDLE',
      activeRouteZoneIds: [],
      activeRouteEdgeIds: [],
      remainingMinutes: 0,
      totalRouteMinutes: 0,
    },
    {
      id: 'veh-cargo-04',
      callsign: 'DELTA-CARGO-04',
      vehicleClass: 'cargo_truck',
      coldChainCapable: false,
      maxPayloadKg: 2600,
      rangeKm: 320,
      speedMultiplier: 0.95,
      homeDepotId: 'depot-highlands',
      currentZoneId: 'zone-highlands',
      position: { lat: 17.0764, lng: 82.1381, x: 420, y: 110 },
      status: 'IDLE',
      activeRouteZoneIds: [],
      activeRouteEdgeIds: [],
      remainingMinutes: 0,
      totalRouteMinutes: 0,
    },
    {
      id: 'veh-drone-05',
      callsign: 'AERO-DRONE-05',
      vehicleClass: 'relief_drone',
      coldChainCapable: true,
      maxPayloadKg: 95,
      rangeKm: 75,
      speedMultiplier: 1.8,
      homeDepotId: 'depot-kkd',
      currentZoneId: 'zone-hub-kkd',
      position: { lat: 16.9891, lng: 82.2475, x: 680, y: 240 },
      status: 'IDLE',
      activeRouteZoneIds: [],
      activeRouteEdgeIds: [],
      remainingMinutes: 0,
      totalRouteMinutes: 0,
    },
  ];
}

export const DISASTER_STORIES: DisasterStory[] = [
  {
    id: 'story-cyclone-insulin',
    title: 'Story 1: Cyclone Surge & Cold-Chain Insulin Rescue',
    badge: 'CRITICAL COLD-CHAIN',
    summary:
      'Salt Creek Harbor Bridge floods during tidal surge. Harbor Ward Dialysis Clinic needs 110 vials of cold-chain insulin and 180L sterile water across multi-depot reserves.',
    scenarioBeforeRun: 'flash_flood_harbor',
    promptText:
      'URGENT: Salt Creek bridge is submerged at Harbor Ward Dialysis Clinic! 120 dialysis patients need 110 insulin vials (refrigerated) and 180 liters of potable water immediately.',
    targetZoneId: 'zone-harbor',
    headcount: 120,
    items: [
      { category: 'insulin_cold_chain', quantity: 110 },
      { category: 'potable_water', quantity: 180 },
    ],
    expectedOutcome:
      'Triage marks CRITICAL, Weather closes Salt Creek Harbor Bridge, Inventory splits insulin across Kakinada + Peddapuram reserves, Routing sends refrigerated units via flood-safe Highland Medical Overpass.',
  },
  {
    id: 'story-bridge-reroute',
    title: 'Story 2: Live Convoy & Autonomous Mid-Transit Re-Route',
    badge: 'DYNAMIC RE-ROUTING',
    summary:
      'Dispatch 400 meals and 25 trauma kits to Godavari Riverbend Shelter, then watch the swarm automatically detect a bridge collapse and re-route around the flooded corridor.',
    promptText:
      'Godavari Riverbend Shelter has 450 displaced residents requiring 400 emergency rations and 25 trauma kits within 90 minutes.',
    targetZoneId: 'zone-riverbend',
    headcount: 450,
    items: [
      { category: 'emergency_rations', quantity: 400 },
      { category: 'trauma_kits', quantity: 25 },
    ],
    expectedOutcome:
      'Convoy dispatches along West/Delta route; upon flood spike, WeatherHazardAgent escalates edge closure and RoutingAgent autonomously recalculates via Elevated Highland Bypass.',
  },
  {
    id: 'story-ambiguous-contention',
    title: 'Story 3: Ambiguous Distress Call & Supply Contention',
    badge: 'SMART TRIAGE',
    summary:
      'An incomplete radio message arrives from Yanam East Flood Camp with missing item quantities—demonstrating clarifying question intelligence before safely committing scarce reserves.',
    promptText: 'Send urgent help to East Flood Camp right now, families are stranded!',
    expectedOutcome:
      'Triage detects missing supply categories/quantities, prompts the coordinator with targeted clarifying questions instead of blindly draining strategic reserves.',
  },
];

export function createInitialSnapshot(anchor?: AnchorRegion): SwarmStateSnapshot {
  const activeAnchor = anchor ?? DEFAULT_ANCHOR_REGION;
  const zones = createInitialZones();
  const edges = createInitialEdges();
  const depots = createInitialDepots();
  const vehicles = createInitialVehicles();

  if (activeAnchor.mode !== 'default-coastal') {
    const shortRegion = activeAnchor.name.split(',')[0]?.trim() || 'Local Sector';
    const dLat = activeAnchor.lat - DEFAULT_ANCHOR_REGION.lat;
    const dLng = activeAnchor.lng - DEFAULT_ANCHOR_REGION.lng;

    const customNames: Record<string, string> = {
      'zone-hub-kkd': `${shortRegion} Central Hub`,
      'zone-highlands': `${shortRegion} North Staging`,
      'zone-inland': `${shortRegion} West Reserve`,
      'zone-harbor': `${shortRegion} Medical Clinic`,
      'zone-riverbend': `${shortRegion} River Shelter`,
      'zone-eastcamp': `${shortRegion} East Relief Camp`,
      'zone-hopeisland': `${shortRegion} Outer Outpost`,
    };

    for (const z of zones) {
      z.name = customNames[z.id] ?? z.name;
      z.position.lat = Math.round((z.position.lat + dLat) * 100000) / 100000;
      z.position.lng = Math.round((z.position.lng + dLng) * 100000) / 100000;
    }

    const zonesById = new Map(zones.map((z) => [z.id, z]));
    for (const edge of edges) {
      const from = zonesById.get(edge.fromZoneId);
      const to = zonesById.get(edge.toZoneId);
      if (from && to) {
        const km = haversineKm(from.position.lat, from.position.lng, to.position.lat, to.position.lng);
        edge.distanceKm = km;
        edge.baseMinutes = Math.max(8, Math.round(km * 1.15));
      }
    }

    for (const veh of vehicles) {
      const home = zonesById.get(veh.currentZoneId);
      if (home) {
        veh.position = { ...home.position };
      }
    }
  }

  return {
    anchorRegion: activeAnchor,
    zones,
    edges,
    depots,
    vehicles,
    orders: [],
    agentEvents: [],
    auditLogs: [],
    stories: DISASTER_STORIES,
    providers: [],
    tickCount: 0,
    lastUpdatedAt: new Date().toISOString(),
  };
}

/**
 * Deterministic 1-day baseline demand per resident for a single supply category.
 */
export function estimateCategoryDemand(category: SupplyCategory, headcount: number): number {
  const people = Math.max(10, Math.min(50000, Math.round(headcount)));
  const qtyByCategory: Record<SupplyCategory, number> = {
    potable_water: Math.min(10000, people * 3),
    emergency_rations: Math.min(10000, people * 2),
    trauma_kits: Math.max(5, Math.min(10000, Math.ceil(people / 10))),
    insulin_cold_chain: Math.max(10, Math.min(5000, Math.ceil(people / 5))),
    solar_generators: Math.max(1, Math.min(20, Math.ceil(people / 250))),
  };
  return qtyByCategory[category];
}
