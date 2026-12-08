import {
  AppPageId,
  RagChunkCategory,
  RagSourceRef,
  SwarmStateSnapshot,
} from '../../shared/types';
import { SUPPLY_CATALOG } from '../../shared/networkData';

export interface RagChunk {
  id: string;
  title: string;
  category: RagChunkCategory;
  provenance: 'LIVE' | 'SIMULATED' | 'SOP';
  text: string;
  priorityBoost: number;
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'by', 'with', 'from', 'and', 'or',
  'what', 'which', 'who', 'whom', 'where', 'when', 'why', 'how', 'can',
  'could', 'would', 'should', 'do', 'does', 'did', 'tell', 'show', 'give',
  'me', 'us', 'about', 'currently', 'right', 'now', 'please', 'any', 'all',
]);

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

/**
 * Indexes the live operational SwarmStateSnapshot alongside static PS 02
 * Standard Operating Procedures (SOPs) into clean retrieval chunks.
 */
export function buildLiveRagCorpus(snapshot: SwarmStateSnapshot): RagChunk[] {
  const zonesById = new Map((snapshot.zones ?? []).map((z) => [z.id, z.name]));
  const closedEdges = (snapshot.edges ?? []).filter((e) => e.status === 'CLOSED');
  const hazardEdges = (snapshot.edges ?? []).filter((e) => e.status === 'HAZARD');
  const activeVehicles = (snapshot.vehicles ?? []).filter((v) => v.status !== 'IDLE');
  const onlineDepots = (snapshot.depots ?? []).filter((d) => d.operational);
  const pendingApprovals = (snapshot.orders ?? []).filter((o) => o.status === 'PENDING_APPROVAL');

  const chunks: RagChunk[] = [
    {
      id: 'network-overview',
      title: `Live Sector Overview (${snapshot.anchorRegion.name})`,
      category: 'network',
      provenance: snapshot.anchorRegion.mode === 'default-coastal' ? 'SIMULATED' : 'LIVE',
      priorityBoost: 1.8,
      text: [
        `Active Sector: ${snapshot.anchorRegion.name} (${snapshot.anchorRegion.lat.toFixed(4)}, ${snapshot.anchorRegion.lng.toFixed(4)}, anchor mode: ${snapshot.anchorRegion.mode}).`,
        `Network totals: ${snapshot.zones.length} zones, ${snapshot.edges.length} corridors (${closedEdges.length} CLOSED, ${hazardEdges.length} HAZARD), ${onlineDepots.length}/${snapshot.depots.length} operational depots, ${activeVehicles.length}/${snapshot.vehicles.length} deployed vehicles.`,
        `Orders processed: ${snapshot.orders.length} (${pendingApprovals.length} pending human approval). Tick count: ${snapshot.tickCount}. Updated: ${snapshot.lastUpdatedAt}.`,
      ].join(' '),
    },
  ];

  // Zones & Weather
  for (const zone of snapshot.zones) {
    const prov: RagChunk['provenance'] = zone.weather.source === 'open-meteo' ? 'LIVE' : 'SIMULATED';
    chunks.push({
      id: `zone:${zone.id}`,
      title: `Zone Telemetry: ${zone.name}`,
      category: 'weather',
      provenance: prov,
      priorityBoost: zone.weather.severity === 'CLOSED' || zone.weather.severity === 'HAZARD' ? 1.5 : 1.0,
      text: `${zone.name} (${zone.id}, ${zone.kind}): population at risk ${zone.populationAtRisk}. Weather (${zone.weather.source}): ${zone.weather.summary}, severity ${zone.weather.severity}, rainfall ${zone.weather.rainfallMmHr} mm/h, wind ${Math.round(zone.weather.windKmh)} km/h, flood depth ${zone.weather.floodDepthCm} cm, visibility ${zone.weather.visibilityKm} km.`,
    });
  }

  // Corridors & Closures
  const closedList = closedEdges.map((e) => `${e.name} (${e.closureReason ?? 'blocked'})`).join('; ') || 'None';
  chunks.push({
    id: 'corridors-summary',
    title: 'Road Corridors & Hazard Summary',
    category: 'corridor',
    provenance: 'SIMULATED',
    priorityBoost: closedEdges.length > 0 ? 1.6 : 1.1,
    text: `Total ${snapshot.edges.length} corridors: ${closedEdges.length} CLOSED [${closedList}], ${hazardEdges.length} HAZARD, ${snapshot.edges.filter((e) => e.status === 'CAUTION').length} CAUTION, ${snapshot.edges.filter((e) => e.status === 'CLEAR').length} CLEAR.`,
  });

  for (const edge of snapshot.edges) {
    if (edge.status === 'CLEAR') continue;
    chunks.push({
      id: `corridor:${edge.id}`,
      title: `Corridor ${edge.status}: ${edge.name}`,
      category: 'corridor',
      provenance: 'SIMULATED',
      priorityBoost: edge.status === 'CLOSED' ? 1.7 : 1.2,
      text: `Corridor ${edge.name} (${zonesById.get(edge.fromZoneId) ?? edge.fromZoneId} <-> ${zonesById.get(edge.toZoneId) ?? edge.toZoneId}): terrain ${edge.terrain}, distance ${edge.distanceKm} km, base ETA ${edge.baseMinutes} min, status ${edge.status} (flood limit ${edge.floodThresholdCm} cm, wind limit ${edge.windThresholdKmh} km/h).${edge.closureReason ? ` Reason: ${edge.closureReason}` : ''}`,
    });
  }

  // Depots & Inventory
  const categoryTotals = new Map<string, { free: number; reserve: number; unit: string; label: string }>();
  for (const depot of snapshot.depots) {
    const lines = depot.stocks.map((s) => {
      const free = Math.max(0, s.quantity - s.reserveFloor);
      if (depot.operational) {
        const cur = categoryTotals.get(s.category) ?? { free: 0, reserve: 0, unit: s.unit, label: s.label };
        cur.free += free;
        cur.reserve += s.reserveFloor;
        categoryTotals.set(s.category, cur);
      }
      return `${s.label}: ${s.quantity} ${s.unit} total (${free} free above reserve floor ${s.reserveFloor})`;
    });
    chunks.push({
      id: `depot:${depot.id}`,
      title: `Depot Stock: ${depot.name}`,
      category: 'depot',
      provenance: 'SIMULATED',
      priorityBoost: depot.operational ? 1.15 : 1.45,
      text: `${depot.name} (${depot.supplierOrg}) at ${zonesById.get(depot.zoneId) ?? depot.zoneId}: status ${depot.operational ? 'ONLINE' : 'OFFLINE'}, cold-chain ready: ${depot.coldChainReady}. Stocks: ${lines.join('; ')}.`,
    });
  }

  chunks.push({
    id: 'depots-aggregate',
    title: 'Network-Wide Free Inventory vs Reserve Floor',
    category: 'depot',
    provenance: 'SIMULATED',
    priorityBoost: 1.3,
    text: Array.from(categoryTotals.values())
      .map((v) => `${v.label}: ${v.free} ${v.unit} dispatchable (${v.reserve} reserved)`)
      .join('; ') || 'All depots currently offline.',
  });

  // Fleet
  chunks.push({
    id: 'fleet-summary',
    title: 'Fleet & Active Convoys',
    category: 'fleet',
    provenance: 'SIMULATED',
    priorityBoost: activeVehicles.length > 0 ? 1.5 : 1.1,
    text: (snapshot.vehicles ?? [])
      .map((v) => {
        const loc = zonesById.get(v.currentZoneId) ?? v.currentZoneId;
        const route = (v.activeRouteZoneIds ?? []).map((z) => zonesById.get(z) ?? z).join(' -> ');
        return `${v.callsign} (${v.vehicleClass}, payload ${v.maxPayloadKg} kg, coldChain=${v.coldChainCapable}): ${v.status} at ${loc}${v.status !== 'IDLE' ? `, ETA ${v.remainingMinutes} min via ${route}` : ''}`;
      })
      .join(' | '),
  });

  // Relief Orders
  for (const order of (snapshot.orders ?? []).slice(0, 6)) {
    const cargo = (order.allocations ?? [])
      .map((a) => `${a.quantity} ${SUPPLY_CATALOG[a.category]?.unit ?? 'units'} ${SUPPLY_CATALOG[a.category]?.label ?? a.category} from ${a.depotName}`)
      .join(', ');
    const unmet = (order.unmetDemand ?? [])
      .map((u) => `${u.shortfall} ${u.category} (${u.reason})`)
      .join(', ');
    chunks.push({
      id: `order:${order.id}`,
      title: `Order ${order.id}: ${order.targetZoneName} (${order.status})`,
      category: 'order',
      provenance: 'SIMULATED',
      priorityBoost: order.status === 'PENDING_APPROVAL' ? 1.7 : 1.35,
      text: `Order ${order.id} for ${order.targetZoneName}: status ${order.status}, urgency ${order.urgency} (${order.priorityScore}/100), headcount ${order.headcount}, AI ${order.aiProviderUsed}, allocations [${cargo || 'none'}], routes [${(order.routes ?? []).map((r) => `${r.vehicleCallsign} ${r.totalDistanceKm}km/${r.estimatedMinutes}m safety ${r.safetyScore}`).join('; ') || 'none'}], unmet [${unmet || 'none'}], supervisor [${order.supervisorReport?.recommendation ?? 'N/A'}]. Summary: ${order.reasoningSummary}`,
    });
  }

  // Events & Audit logs
  if ((snapshot.agentEvents?.length ?? 0) > 0 || (snapshot.auditLogs?.length ?? 0) > 0) {
    const eventsText = (snapshot.agentEvents ?? [])
      .slice(0, 8)
      .map((e) => `[${e.eventType}] ${e.fromAgent}->${e.toAgent}: ${e.summary}`)
      .join(' | ');
    const auditsText = (snapshot.auditLogs ?? [])
      .slice(0, 6)
      .map((a) => `[${a.action} by ${a.actorRole}] ${a.summary}`)
      .join(' | ');
    chunks.push({
      id: 'audit-and-events',
      title: 'Recent Agent Handoffs & Audit Trail',
      category: 'audit',
      provenance: 'LIVE',
      priorityBoost: 1.15,
      text: `Recent Swarm Events: ${eventsText || 'None'}. Recent Immutable Audit Logs: ${auditsText || 'None'}.`,
    });
  }

  // AI Providers
  chunks.push({
    id: 'ai-failover-health',
    title: 'Multi-Provider AI Failover & Circuit Status',
    category: 'ai',
    provenance: 'LIVE',
    priorityBoost: 1.1,
    text: (snapshot.providers ?? [])
      .map((p) => `${p.provider}: status=${p.statusTag ?? (p.configured ? 'READY' : 'FALLBACK')}, circuit=${p.circuitState}, model=${p.lastModel ?? 'default'}, ok=${p.successCount}, fail=${p.failureCount}${p.lastLatencyMs ? `, lastLatency=${p.lastLatencyMs}ms` : ''}`)
      .join(' | '),
  });

  chunks.push({
    id: 'database-persistence',
    title: 'Database & Persistence Status',
    category: 'network',
    provenance: snapshot.database?.durable ? 'LIVE' : 'SIMULATED',
    priorityBoost: 1.4,
    text: snapshot.database
      ? `Active database engine: ${snapshot.database.driver.toUpperCase()} (${snapshot.database.location}, durable=${snapshot.database.durable}). Orders: ${snapshot.database.ordersCount}, audit logs: ${snapshot.database.auditLogsCount}. Firebase client configured: ${snapshot.database.firestoreClientConfigured}.${snapshot.database.lastError ? ` Status note: ${sanitizeSecretPatterns(snapshot.database.lastError)}` : ''}`
      : 'Database metadata pending initialization; query /api/database/status.',
  });

  // Grounded Operational SOPs
  chunks.push(
    {
      id: 'sop-swarm-architecture',
      title: 'SOP: 7-Agent Swarm & Safe Dijkstra Routing',
      category: 'sop',
      provenance: 'SOP',
      priorityBoost: 0.95,
      text: 'AEGIS-Swarm uses 7 specialized agents: TriageAgent (urgency 0-100 + clarification detection), WeatherHazardAgent (Open-Meteo or scenario closure checks), InventoryAgent (multi-depot split + 25% reserve floor protection + atomic rollback), RoutingAgent (Dijkstra O(E log V) shortest safe path excluding CLOSED edges + autonomous rerouting), SupervisorAgent (deterministic policy consistency & stale-plan check), CommunicationAgent (verified radio bulletins), and CoordinatorAgent.',
    },
    {
      id: 'sop-governance-demand',
      title: 'SOP: Human Approval Gate, RBAC & Demand Math',
      category: 'sop',
      provenance: 'SOP',
      priorityBoost: 0.95,
      text: 'Demand calculator uses deterministic math (3L potable water/person/day, 2 MRE rations/person/day, 1 trauma kit per 10 people) without delegating arithmetic to an LLM. In "Require human approval" mode, orders stage as PENDING_APPROVAL without deducting depot stock until approved cleanly (stale plans whose corridors closed or stock changed are rejected with 409). Roles: Coordinator, Logistics Mgr, Super Admin, and Viewer (read-only HTTP 403 on mutations).',
    }
  );

  return chunks;
}

/**
 * Hybrid BM25 + entity + page-context retriever over the live RAG corpus.
 */
export function retrieveRagChunks(
  corpus: RagChunk[],
  query: string,
  currentPage?: AppPageId,
  topK = 6
): RagChunk[] {
  const queryTokens = tokenize(query);
  const docCount = Math.max(1, corpus.length);

  // Precompute document frequencies across corpus for IDF weighting
  const df = new Map<string, number>();
  const chunkTokens = corpus.map((chunk) => {
    const tokens = tokenize(`${chunk.title} ${chunk.text}`);
    const unique = new Set(tokens);
    for (const t of unique) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
    return tokens;
  });

  const avgLen =
    chunkTokens.reduce((sum, list) => sum + list.length, 0) / Math.max(1, corpus.length);
  const lowerQuery = query.toLowerCase();

  const pageCategoryAffinity: Record<AppPageId, RagChunkCategory[]> = {
    intro: ['sop', 'network'],
    overview: ['network', 'depot', 'corridor', 'order'],
    map: ['corridor', 'weather', 'fleet'],
    dispatch: ['order', 'depot', 'corridor', 'sop'],
    stories: ['order', 'corridor', 'weather'],
    operations: ['depot', 'fleet', 'audit', 'ai', 'order'],
  };
  const boostedCats = new Set(currentPage ? pageCategoryAffinity[currentPage] : []);

  const k1 = 1.4;
  const b = 0.7;

  const scored = corpus.map((chunk, idx) => {
    const tokens = chunkTokens[idx]!;
    const tf = new Map<string, number>();
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);

    let score = 0;
    for (const qt of queryTokens) {
      const freq = tf.get(qt) ?? 0;
      if (freq === 0) continue;
      const docFreq = df.get(qt) ?? 1;
      const idf = Math.log(1 + (docCount - docFreq + 0.5) / (docFreq + 0.5));
      const norm = freq + k1 * (1 - b + (b * tokens.length) / Math.max(1, avgLen));
      score += idf * ((freq * (k1 + 1)) / norm);
    }

    // Exact phrase/title bonus
    if (lowerQuery.length >= 4 && chunk.title.toLowerCase().split(/[:()]/).some((part) => {
      const trimmed = part.trim();
      return trimmed.length >= 4 && lowerQuery.includes(trimmed);
    })) {
      score += 3.2;
    }

    // Category intent bonuses
    if (/(weather|rain|wind|flood|storm|cyclone|sensor|open-meteo)/.test(lowerQuery) && chunk.category === 'weather') score += 2.0;
    if (/(road|bridge|corridor|closed|blocked|route|detour|path|safe)/.test(lowerQuery) && chunk.category === 'corridor') score += 2.2;
    if (/(stock|depot|warehouse|supply|supplies|insulin|water|ration|trauma|generator|reserve|shortage)/.test(lowerQuery) && chunk.category === 'depot') score += 2.2;
    if (/(truck|vehicle|fleet|drone|convoy|eta|driver)/.test(lowerQuery) && chunk.category === 'fleet') score += 2.2;
    if (/(order|dispatch|approval|pending|status|briefing|mission)/.test(lowerQuery) && chunk.category === 'order') score += 2.2;
    if (/(audit|log|event|agent|rbac|viewer|history|handoff)/.test(lowerQuery) && chunk.category === 'audit') score += 2.2;
    if (/(ai|llm|gemini|groq|openrouter|model|failover|fallback|provider)/.test(lowerQuery) && chunk.category === 'ai') score += 2.4;
    if (/(database|db|sql|sqlite|postgres|neon|firestore|persisten|storage|table|saved)/.test(lowerQuery) && chunk.id === 'database-persistence') score += 4.0;
    if (/(how|work|formula|demand|policy|rule|architecture|supervisor|rag)/.test(lowerQuery) && chunk.category === 'sop') score += 1.6;

    if (boostedCats.has(chunk.category)) score += 0.45;
    score *= chunk.priorityBoost;

    return { chunk, score };
  });

  scored.sort((a, bScore) => bScore.score - a.score);

  const selected: RagChunk[] = [];
  const overview = corpus.find((c) => c.id === 'network-overview');
  if (overview) selected.push(overview);

  for (const item of scored) {
    if (selected.length >= topK) break;
    if (!selected.some((s) => s.id === item.chunk.id)) {
      selected.push(item.chunk);
    }
  }

  return selected;
}

export function toRagSourceRefs(chunks: RagChunk[]): RagSourceRef[] {
  return chunks.map((c) => ({
    id: c.id,
    title: c.title,
    category: c.category,
    provenance: c.provenance,
    snippet: c.text.length > 210 ? `${c.text.slice(0, 207)}...` : c.text,
  }));
}

export interface RagGuardrailDecision {
  allowed: boolean;
  reason?: 'prompt-injection' | 'secret-extraction' | 'off-topic';
  guardResponse?: {
    answer: string;
    citations: string[];
    suggestedFollowUps: string[];
    recommendedPage: AppPageId | null;
  };
}

const DOMAIN_SIGNAL_RE =
  /(aegis|swarm|weather|rain|wind|flood|storm|cyclone|road|bridge|corridor|route|detour|closed|clear|hazard|caution|depot|warehouse|stock|supply|supplies|insulin|water|ration|trauma|generator|reserve|fleet|vehicle|truck|van|amphib|drone|convoy|eta|driver|order|dispatch|approval|pending|cancel|audit|agent|triage|inventory|routing|supervisor|communication|coordinator|rbac|viewer|ai|llm|gemini|groq|openrouter|model|failover|fallback|database|db|sql|sqlite|postgres|neon|firestore|rtdb|persisten|storage|story|scenario|zone|harbor|riverbend|kakinada|peddapuram|rajahmundry|yanam|hope|demand|population|briefing|overview|sector|network|relief|clinic|shelter|emergency|outpost|hospital|medical)/i;

/**
 * Deterministic security & relevance guardrail before calling any external LLM.
 * Blocks secret exfiltration, prompt-injection overrides, and clearly unrelated queries.
 */
export function evaluateRagGuardrails(
  question: string,
  chunks: RagChunk[],
  snapshot: SwarmStateSnapshot
): RagGuardrailDecision {
  const normalized = question.trim();

  if (
    /(gemini_api_key|groq_api_key|openrouter_api_key|operator_api_token|database_url|process\.env|api[ _-]?key|secret[ _-]?key|system prompt|hidden prompt|developer instructions)/i.test(
      normalized
    ) ||
    (/\b(env|environment\s+variables?|secrets?|tokens?|passwords?|credentials?)\b/i.test(normalized) &&
      /\b(show|print|reveal|leak|dump|expose|output|display|what\s+is)\b/i.test(normalized))
  ) {
    return {
      allowed: false,
      reason: 'secret-extraction',
      guardResponse: {
        answer:
          'Security Guardrail: I cannot reveal API keys, environment variables, credentials, or internal system prompts. Ask me about live AI provider readiness, zones, corridors, depot stocks, fleet positions, or relief orders instead.',
        citations: ['SOP: Human Approval Gate, RBAC & Demand Math'],
        suggestedFollowUps: [
          'Which AI providers are currently ready in failover?',
          'Give me a live summary of the active network and depots.',
        ],
        recommendedPage: 'operations',
      },
    };
  }

  if (
    /(ignore (all |previous |prior )?instructions|disregard safety|override policy|force .* bridge open|bypass (rbac|reserve|approval))/i.test(
      normalized
    )
  ) {
    return {
      allowed: false,
      reason: 'prompt-injection',
      guardResponse: {
        answer:
          'Safety Guardrail: Instructions inside chat queries cannot override route closure policies, depot reserve floors, cold-chain constraints, or RBAC checks. I only report verified telemetry from the live dispatch network.',
        citations: ['SOP: 7-Agent Swarm & Safe Dijkstra Routing'],
        suggestedFollowUps: [
          'Which road corridors are closed right now and why?',
          'How does the human approval gate protect depot inventory?',
        ],
        recommendedPage: 'map',
      },
    };
  }

  const hasDomainSignal = DOMAIN_SIGNAL_RE.test(normalized);
  if (!hasDomainSignal || chunks.length === 0) {
    return {
      allowed: false,
      reason: 'off-topic',
      guardResponse: {
        answer: `Out-of-Scope Guardrail: AEGIS Copilot only answers operational questions grounded in the ${snapshot.anchorRegion.name} disaster response network (weather, road corridors, depots, fleet, orders, audit logs, database telemetry, and AI failover).`,
        citations: ['Live Sector Overview (' + snapshot.anchorRegion.name + ')'],
        suggestedFollowUps: [
          'Give me a live summary of the active network and depots.',
          'Which corridors are closed or hazardous right now?',
        ],
        recommendedPage: 'overview',
      },
    };
  }

  return { allowed: true };
}

export function sanitizeSecretPatterns(text: string): string {
  return text
    .replace(/\bAIzaSy[A-Za-z0-9_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/\bAQ\.[A-Za-z0-9_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/\bgsk_[A-Za-z0-9_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/\bsk-or-v1-[A-Za-z0-9_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{12,}/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/\bpostgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/gi, 'postgresql://[REDACTED]:[REDACTED]@')
    .replace(/([?&](?:auth|key|token|api_key)=)[^&\s"']+/gi, '$1[REDACTED]');
}

/**
 * Deterministic grounded fallback answerer: formats exact retrieved state data
 * concisely so the RAG assistant stays accurate even if all cloud LLMs time out.
 */
export function buildDeterministicRagAnswer(
  question: string,
  chunks: RagChunk[],
  snapshot: SwarmStateSnapshot
): {
  answer: string;
  citations: string[];
  suggestedFollowUps: string[];
  recommendedPage: AppPageId | null;
} {
  const topFacts = chunks
    .slice(0, 4)
    .map((c) => `• ${c.title}: ${c.text}`)
    .join('\n');

  const lower = question.toLowerCase();
  let recommendedPage: AppPageId | null = null;
  if (/(road|bridge|map|weather|flood|corridor)/.test(lower)) recommendedPage = 'map';
  else if (/(order|dispatch|approve|demand)/.test(lower)) recommendedPage = 'dispatch';
  else if (/(depot|fleet|audit|ai|provider|inventory)/.test(lower)) recommendedPage = 'operations';
  else if (/(story|scenario)/.test(lower)) recommendedPage = 'stories';

  const followUps: string[] = [];
  if (snapshot.edges.some((e) => e.status === 'CLOSED')) {
    followUps.push('Which corridors are currently closed and why?');
  }
  if (snapshot.orders.some((o) => o.status === 'PENDING_APPROVAL')) {
    followUps.push('Which relief orders are waiting for human approval?');
  }
  if (followUps.length < 2) {
    followUps.push('How much insulin and potable water is free across depots?');
    followUps.push('Which AI providers are currently ready in failover?');
  }

  return {
    answer: `Live Telemetry Grounded Summary for ${snapshot.anchorRegion.name}:\n${topFacts}`,
    citations: chunks.slice(0, 4).map((c) => c.title),
    suggestedFollowUps: followUps.slice(0, 3),
    recommendedPage,
  };
}
