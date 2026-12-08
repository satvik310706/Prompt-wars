import {
  RequestedItem,
  SupplyCategory,
  TriageResult,
  UrgencyLevel,
  Zone,
} from '../shared/types';
import {
  LLMOrchestrator,
  ProviderCallOptions,
  TriageExtraction,
} from '../services/ai/llmOrchestrator';

export interface TriageInput {
  rawPrompt: string;
  targetZoneId?: string;
  headcount?: number;
  items?: RequestedItem[];
  urgencyOverride?: UrgencyLevel;
}

const ZONE_PATTERNS: Array<{ zoneId: string; regex: RegExp }> = [
  { zoneId: 'zone-harbor', regex: /harbor|dialysis|salt creek|medical\s*clinic|\bclinic\b/i },
  { zoneId: 'zone-riverbend', regex: /riverbend|godavari riverbend|river\s*shelter|\bshelter\b/i },
  { zoneId: 'zone-eastcamp', regex: /east\s*(?:relief\s*|flood\s*)?camp|yanam/i },
  { zoneId: 'zone-hopeisland', regex: /hope\s*island|island\s*outpost|outer\s*outpost|\boutpost\b/i },
  { zoneId: 'zone-highlands', regex: /peddapuram|highland|north\s*staging|\bstaging\b/i },
  { zoneId: 'zone-inland', regex: /rajahmundry|inland|west\s*reserve|\breserve\b/i },
  { zoneId: 'zone-hub-kkd', regex: /kakinada|port\s*hub|central\s*hub|\bhub\b/i },
];

const ITEM_PATTERNS: Array<{
  category: SupplyCategory;
  regex: RegExp;
  defaultQty: number;
}> = [
  {
    category: 'insulin_cold_chain',
    regex: /(\d{1,4})\s*(?:vials?|units?|doses?)?\s*(?:of\s*)?(?:cold[- ]?chain\s*)?insulin|insulin/i,
    defaultQty: 60,
  },
  {
    category: 'potable_water',
    regex: /(\d{1,5})\s*(?:liters?|litres?|l\b|packs?)?\s*(?:of\s*)?(?:sterile\s*|potable\s*|drinking\s*)?water|water/i,
    defaultQty: 150,
  },
  {
    category: 'emergency_rations',
    regex: /(\d{1,5})\s*(?:meals?|packs?|rations?)?\s*(?:of\s*)?(?:emergency\s*)?(?:rations|mres?|food)|rations|meals|food/i,
    defaultQty: 250,
  },
  {
    category: 'trauma_kits',
    regex: /(\d{1,4})\s*(?:emergency\s*)?trauma\s*kits?|(\d{1,4})\s*medical\s*kits?|trauma\s*kits?|dialysis\s*kits?/i,
    defaultQty: 25,
  },
  {
    category: 'solar_generators',
    regex: /(\d{1,3})\s*(?:portable\s*)?(?:solar\s*)?generators?|solar\s*generators?|backup\s*power/i,
    defaultQty: 4,
  },
];

function extractQuantityFromMatch(match: RegExpMatchArray, fallbackQty: number): number {
  for (let i = 1; i < match.length; i++) {
    const group = match[i];
    if (group && /^\d+$/.test(group)) {
      return Math.min(10000, Math.max(1, Number(group)));
    }
  }
  return fallbackQty;
}

export function deterministicTriageParse(input: TriageInput): TriageExtraction {
  const text = input.rawPrompt.trim();

  let targetZoneId: string | null = input.targetZoneId ?? null;
  if (!targetZoneId) {
    for (const candidate of ZONE_PATTERNS) {
      if (candidate.regex.test(text)) {
        targetZoneId = candidate.zoneId;
        break;
      }
    }
  }

  let items: RequestedItem[] = input.items ? [...input.items] : [];
  if (items.length === 0) {
    for (const spec of ITEM_PATTERNS) {
      const match = text.match(spec.regex);
      if (match) {
        items.push({
          category: spec.category,
          quantity: extractQuantityFromMatch(match, spec.defaultQty),
        });
      }
    }
  }

  const headcountMatch = text.match(/(\d{1,5})\s*(?:patients?|residents?|people|families|persons)/i);
  const headcount = input.headcount ?? (headcountMatch ? Math.max(1, Number(headcountMatch[1])) : 100);

  const inferred = LLMOrchestrator.inferDeterministicUrgency(text);
  const urgency = input.urgencyOverride ?? inferred.urgency;
  const coldChainRequired =
    /insulin|vaccine|cold[- ]?chain|refrigerat/i.test(text) ||
    items.some((item) => item.category === 'insulin_cold_chain');

  const clarifyingQuestions: string[] = [];
  if (!targetZoneId) {
    clarifyingQuestions.push(
      'Which affected disaster zone or shelter requires this delivery (e.g., Harbor Clinic, Riverbend Shelter, East Flood Camp, or Hope Island)?'
    );
  }
  if (items.length === 0) {
    clarifyingQuestions.push(
      'Which essential supplies and approximate quantities are needed (insulin vials, potable water liters, MRE rations, trauma kits, or solar generators)?'
    );
  }

  return {
    targetZoneId,
    urgency,
    coldChainRequired,
    headcount,
    items,
    clarifyingQuestions,
    reasoning:
      clarifyingQuestions.length > 0
        ? 'Insufficient location or supply specificity to safely allocate reserves without confirmation.'
        : `Assessed ${urgency} priority dispatch for ${headcount} affected people${coldChainRequired ? ' with mandatory cold-chain protection' : ''}.`,
  };
}

/**
 * Triage & Context Agent: evaluates distress reports using the multi-provider AI
 * chain with strict schema sanitization, deterministic fallback, weather-adjusted
 * priority scoring, and smart clarifying questions for underspecified requests.
 */
export class TriageAgent {
  constructor(private readonly llm: LLMOrchestrator) {}

  async assess(
    input: TriageInput,
    zones: Zone[],
    options?: ProviderCallOptions
  ): Promise<TriageResult> {
    const hasStructuredOverride = Boolean(input.targetZoneId && input.items && input.items.length > 0);
    const deterministic = deterministicTriageParse(input);

    const { extraction, providerUsed } = hasStructuredOverride
      ? { extraction: deterministic, providerUsed: 'deterministic' as const }
      : await this.llm.extractTriageIntent(input.rawPrompt, () => deterministic, options);

    const resolvedZoneId = input.targetZoneId ?? extraction.targetZoneId ?? undefined;
    const resolvedItems =
      input.items && input.items.length > 0 ? input.items : extraction.items;

    const clarifyingQuestions = [...extraction.clarifyingQuestions];
    if (!resolvedZoneId && clarifyingQuestions.length === 0) {
      clarifyingQuestions.push(
        'Please specify the target clinic, shelter, or outpost zone for dispatch.'
      );
    }
    if (resolvedItems.length === 0 && !clarifyingQuestions.some((q) => /suppl|item|quantit/i.test(q))) {
      clarifyingQuestions.push(
        'Please specify required supply items and quantities (water, rations, insulin, trauma kits, or generators).'
      );
    }

    const needsClarification = !resolvedZoneId || resolvedItems.length === 0;
    const coldChainRequired =
      extraction.coldChainRequired ||
      resolvedItems.some((item) => item.category === 'insulin_cold_chain');

    const zone = zones.find((z) => z.id === resolvedZoneId);
    const resolvedUrgency = input.urgencyOverride ?? extraction.urgency;
    const baseScore =
      resolvedUrgency === 'CRITICAL'
        ? 92
        : resolvedUrgency === 'HIGH'
          ? 76
          : resolvedUrgency === 'MODERATE'
            ? 52
            : 28;
    const weatherBoost =
      zone?.weather.severity === 'CLOSED'
        ? 8
        : zone?.weather.severity === 'HAZARD'
          ? 6
          : zone?.weather.severity === 'CAUTION'
            ? 3
            : 0;

    return {
      targetZoneId: resolvedZoneId,
      urgency: resolvedUrgency,
      priorityScore: Math.min(100, baseScore + weatherBoost),
      coldChainRequired,
      headcount: input.headcount ?? extraction.headcount,
      items: resolvedItems,
      needsClarification,
      clarifyingQuestions: needsClarification ? clarifyingQuestions : [],
      reasoning: extraction.reasoning,
      providerUsed,
    };
  }
}
