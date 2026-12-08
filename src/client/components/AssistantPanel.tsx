import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  Mic,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { ExecutionMode, ReliefOrder, RequestedItem, SupplyCategory, Zone } from '../../shared/types';
import { SUPPLY_CATALOG } from '../../shared/networkData';

interface AssistantPanelProps {
  zones: Zone[];
  selectedZoneId: string;
  orders: ReliefOrder[];
  quickDraft?: { zoneId: string; nonce: number } | null;
  executionMode: ExecutionMode;
  onToggleExecutionMode: (mode: ExecutionMode) => void;
  busy: boolean;
  onSubmitOrder: (payload: {
    rawPrompt: string;
    targetZoneId?: string;
    headcount?: number;
    items?: RequestedItem[];
    executionMode?: ExecutionMode;
  }) => Promise<void>;
  onApproveOrder: (orderId: string) => Promise<void>;
  onRejectOrder: (orderId: string) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

function statusClass(status: ReliefOrder['status']): string {
  if (status === 'DISPATCHED' || status === 'DELIVERED') return 'badge badge-clear';
  if (status === 'NEEDS_CLARIFICATION' || status === 'PENDING_APPROVAL') return 'badge badge-caution';
  if (status === 'PARTIAL_DISPATCH') return 'badge badge-hazard';
  return 'badge badge-closed';
}

export function AssistantPanel({
  zones,
  selectedZoneId,
  orders,
  quickDraft,
  executionMode,
  onToggleExecutionMode,
  busy,
  onSubmitOrder,
  onApproveOrder,
  onRejectOrder,
  onCancelOrder,
}: AssistantPanelProps) {
  const [prompt, setPrompt] = useState('');
  const [useStructured, setUseStructured] = useState(false);
  const [zoneOverride, setZoneOverride] = useState('');
  const [headcount, setHeadcount] = useState('120');
  const [itemCategory, setItemCategory] = useState<SupplyCategory>('potable_water');
  const [itemQuantity, setItemQuantity] = useState('150');
  const [demandFormulaNote, setDemandFormulaNote] = useState('');
  const [selectedOrderIdx, setSelectedOrderIdx] = useState(0);
  const [voiceSupported] = useState(() => {
    if (typeof window === 'undefined') return false;
    const speechWindow = window as SpeechWindow;
    return Boolean(speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition);
  });
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const activeOrder = orders[selectedOrderIdx] ?? orders[0];

  useEffect(() => {
    setSelectedOrderIdx(0);
  }, [orders.length]);

  useEffect(() => {
    if (!quickDraft) return;
    const target = zones.find((z) => z.id === quickDraft.zoneId);
    if (!target) return;
    setZoneOverride(target.id);
    setPrompt(`Urgent relief request for ${target.name}: dispatch 120L potable water and 20 trauma kits for ${Math.min(500, Math.max(40, Math.round(target.populationAtRisk * 0.08)))} residents.`);
  }, [quickDraft, zones]);

  const dynamicPresets = [
    `${zones.find((z) => z.id === 'zone-harbor')?.name ?? 'Harbor Ward clinic'} needs 70 vials of cold-chain insulin and 140L sterile water immediately.`,
    `${zones.find((z) => z.id === 'zone-riverbend')?.name ?? 'Godavari Riverbend Shelter'} needs 300 emergency rations and 20 trauma kits for 350 people.`,
    `${zones.find((z) => z.id === 'zone-hopeisland')?.name ?? 'Hope Island outpost'} is cut off by high surf; dispatch 35 trauma kits and 60L potable water via drone.`,
  ];

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || busy) return;

    if (!useStructured) {
      await onSubmitOrder({ rawPrompt: cleanPrompt, executionMode });
      return;
    }

    await onSubmitOrder({
      rawPrompt: cleanPrompt,
      targetZoneId: zoneOverride || selectedZoneId || undefined,
      headcount: Number(headcount) > 0 ? Number(headcount) : undefined,
      items: Number(itemQuantity) > 0 ? [{ category: itemCategory, quantity: Number(itemQuantity) }] : undefined,
      executionMode,
    });
  };

  const applyPopulationEstimate = () => {
    const people = Math.max(10, Math.min(50000, Number(headcount) || 120));
    const qtyByCategory: Record<SupplyCategory, number> = {
      potable_water: Math.min(10000, people * 3),
      emergency_rations: Math.min(10000, people * 2),
      trauma_kits: Math.max(5, Math.min(10000, Math.ceil(people / 10))),
      insulin_cold_chain: Math.max(10, Math.min(5000, Math.ceil(people / 5))),
      solar_generators: Math.max(1, Math.min(20, Math.ceil(people / 250))),
    };
    const qty = qtyByCategory[itemCategory];
    setItemQuantity(String(qty));
    setDemandFormulaNote(`Calculated ${qty} ${SUPPLY_CATALOG[itemCategory].unit} deterministically for ${people} residents (1-day baseline).`);
  };

  const toggleDictation = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    if (typeof window === 'undefined') return;
    const speechWindow = window as SpeechWindow;
    const Constructor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Constructor) return;

    const recognition = new Constructor();
    recognition.lang = navigator.language || 'en-US';
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) setPrompt((current) => current ? `${current.trim()} ${transcript}` : transcript);
      setVoiceError('');
    };
    recognition.onerror = () => setVoiceError('Voice input was interrupted. You can continue typing your request.');
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setVoiceError('');
    setListening(true);
    try {
      recognition.start();
    } catch {
      setListening(false);
      setVoiceError('Voice input could not start in this browser. You can continue typing your request.');
    }
  };

  const handleClarifyQuickFill = async (category: SupplyCategory, quantity: number) => {
    const zoneId = activeOrder?.targetZoneId && activeOrder.targetZoneId !== 'unspecified'
      ? activeOrder.targetZoneId
      : selectedZoneId || 'zone-eastcamp';
    const zoneName = zones.find((zone) => zone.id === zoneId)?.name ?? zoneId;
    const { label, unit } = SUPPLY_CATALOG[category];
    const enriched = `Confirmed request for ${zoneName}: deliver ${quantity} ${unit} of ${label} for 200 residents.`;
    setPrompt(enriched);
    await onSubmitOrder({
      rawPrompt: enriched,
      targetZoneId: zoneId,
      headcount: 200,
      items: [{ category, quantity }],
      executionMode,
    });
  };

  const routeZoneName = (zoneId: string) => zones.find((zone) => zone.id === zoneId)?.name ?? zoneId;

  return (
    <section className="card dispatcher-card" aria-labelledby="assistant-heading">
      <div className="section-kicker"><Sparkles size={13} aria-hidden="true" /> Dispatch workspace</div>
      <div className="card-header dispatcher-heading">
        <div>
          <h2 id="assistant-heading" className="card-title">Relief dispatcher</h2>
          <p className="section-intro">Describe the need. The swarm will triage, allocate, and route.</p>
        </div>
        <span className="deterministic-note"><span aria-hidden="true">●</span> Swarm ready</span>
      </div>

      <div className="execution-mode-bar" role="group" aria-label="Dispatch execution governance mode">
        <span className="execution-mode-label">Dispatch gate:</span>
        <button
          type="button"
          className={`filter-chip ${executionMode === 'auto' ? 'is-selected' : ''}`}
          aria-pressed={executionMode === 'auto'}
          onClick={() => onToggleExecutionMode('auto')}
        >
          Autonomous dispatch
        </button>
        <button
          type="button"
          className={`filter-chip ${executionMode === 'supervised' ? 'is-selected' : ''}`}
          aria-pressed={executionMode === 'supervised'}
          onClick={() => onToggleExecutionMode('supervised')}
        >
          Require human approval
        </button>
      </div>

      <form onSubmit={handleSubmit}>
        <label htmlFor="distress-prompt" className="field-label">Emergency request</label>
        <div className="command-composer">
          <textarea
            id="distress-prompt"
            className="textarea command-input"
            rows={4}
            maxLength={1200}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="Describe the affected area, people at risk, and supplies needed…"
            required
            aria-describedby="prompt-hint"
          />
          <div className="composer-footer">
            <span id="prompt-hint" className="composer-hint">Natural language · max 1,200 characters</span>
            <div className="composer-actions">
              {voiceSupported && (
                <button
                  type="button"
                  className={`btn btn-icon mic-button ${listening ? 'is-listening' : ''}`}
                  aria-label={listening ? 'Stop voice dictation' : 'Start voice dictation'}
                  aria-pressed={listening}
                  onClick={toggleDictation}
                  disabled={busy}
                >
                  <Mic size={16} aria-hidden="true" />
                </button>
              )}
              <button type="submit" className="btn btn-primary dispatch-button" disabled={busy || !prompt.trim()}>
                <Send size={15} aria-hidden="true" />
                {busy ? 'Coordinating…' : 'Dispatch Swarm'}
              </button>
            </div>
          </div>
        </div>
        {voiceError && <p className="inline-message" role="status">{voiceError}</p>}

        <div className="preset-row" role="group" aria-label="Request presets">
          {dynamicPresets.map((preset, index) => (
            <button key={`preset-${index}`} type="button" className="preset-chip" onClick={() => setPrompt(preset)}>
              Preset {index + 1}
            </button>
          ))}
          <button type="button" className="preset-chip preset-clear" onClick={() => setPrompt('')}>Clear</button>
        </div>

        <div className="override-toggle-row">
          <button
            type="button"
            className="text-button"
            aria-expanded={useStructured}
            aria-controls="structured-overrides"
            onClick={() => setUseStructured((previous) => !previous)}
          >
            {useStructured ? '− Hide structured overrides' : '+ Add structured overrides'}
          </button>
          <span>Optional · precise quantity and destination</span>
        </div>

        {useStructured && (
          <div id="structured-overrides" className="override-grid">
            <div>
              <label htmlFor="override-zone" className="field-label">Target zone</label>
              <select id="override-zone" className="select" value={zoneOverride || selectedZoneId} onChange={(event) => setZoneOverride(event.target.value)}>
                {zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="override-category" className="field-label">Supply category</label>
              <select id="override-category" className="select" value={itemCategory} onChange={(event) => setItemCategory(event.target.value as SupplyCategory)}>
                {Object.entries(SUPPLY_CATALOG).map(([key, supply]) => <option key={key} value={key}>{supply.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="override-qty" className="field-label">Quantity</label>
              <input id="override-qty" type="number" min={1} max={10000} className="input" value={itemQuantity} onChange={(event) => setItemQuantity(event.target.value)} />
            </div>
            <div>
              <label htmlFor="override-headcount" className="field-label">People affected</label>
              <input id="override-headcount" type="number" min={1} max={50000} className="input" value={headcount} onChange={(event) => setHeadcount(event.target.value)} />
            </div>
            <div className="demand-calc-row">
              <button type="button" className="btn btn-sm" onClick={applyPopulationEstimate}>
                <Calculator size={14} aria-hidden="true" /> Estimate demand from population
              </button>
              {demandFormulaNote && <small className="demand-formula-note">{demandFormulaNote}</small>}
            </div>
          </div>
        )}
      </form>

      {activeOrder && (
        <section className="mission-briefing" aria-labelledby="mission-heading" aria-live="polite">
          <div className="mission-topline">
            <div>
              <span className="section-kicker">Latest coordination</span>
              <h3 id="mission-heading" className="mission-title">Mission briefing</h3>
            </div>
            <span className={statusClass(activeOrder.status)}>{activeOrder.status.replaceAll('_', ' ')}</span>
          </div>
          {orders.length > 1 && (
            <div className="order-switcher" role="group" aria-label="Switch active order briefing">
              {orders.slice(0, 5).map((ord, idx) => (
                <button
                  key={ord.id}
                  type="button"
                  className={`filter-chip ${selectedOrderIdx === idx ? 'is-selected' : ''}`}
                  onClick={() => setSelectedOrderIdx(idx)}
                >
                  #{idx + 1} {ord.targetZoneName.split(' ')[0]}
                </button>
              ))}
            </div>
          )}
          <div className="mission-meta">
            <span className="badge badge-priority">{activeOrder.urgency} · {activeOrder.priorityScore}/100</span>
            <span className="badge badge-provider">AI · {activeOrder.aiProviderUsed}</span>
            <span className="mission-destination">{activeOrder.targetZoneName}</span>
          </div>
          <p className="mission-reasoning">{activeOrder.reasoningSummary}</p>

          {activeOrder.status === 'NEEDS_CLARIFICATION' && activeOrder.clarifyingQuestions.length > 0 && (
            <div className="clarification-box">
              <strong><HelpCircle size={15} aria-hidden="true" /> Triage needs one more detail</strong>
              <ul>{activeOrder.clarifyingQuestions.map((question) => <li key={question}>{question}</li>)}</ul>
              <div className="confirmation-row">
                <button type="button" className="btn btn-sm btn-confirm" disabled={busy} onClick={() => void handleClarifyQuickFill('potable_water', 200)}>
                  Confirm: 200L Potable Water
                </button>
                <button type="button" className="btn btn-sm btn-confirm" disabled={busy} onClick={() => void handleClarifyQuickFill('emergency_rations', 350)}>
                  Confirm: 350 MRE Rations
                </button>
              </div>
            </div>
          )}

          {activeOrder.allocations.length > 0 && (
            <div className="mission-block">
              <div className="mission-block-heading">
                <strong>Stock allocations</strong>
                {new Set(activeOrder.allocations.map((allocation) => allocation.depotId)).size > 1 && (
                  <span className="split-badge">Multi-depot split</span>
                )}
              </div>
              <ul className="allocation-list">
                {activeOrder.allocations.map((allocation, index) => (
                  <li key={`${allocation.depotId}-${allocation.category}-${index}`}>
                    <span><strong>{allocation.quantity}</strong> {SUPPLY_CATALOG[allocation.category].unit} {SUPPLY_CATALOG[allocation.category].label}</span>
                    <span>{allocation.depotName}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {activeOrder.status === 'PENDING_APPROVAL' && (
            <div className="approval-gate-box">
              <strong>
                <ShieldCheck size={16} aria-hidden="true" /> Human sign-off required before depot stock deduction
              </strong>
              <p>
                Supervisor recommendation: <strong>{activeOrder.supervisorReport?.recommendation.replaceAll('_', ' ') ?? 'REVIEW'}</strong>.
                Verify routes, stock sources, and hazard warnings below before committing dispatch.
              </p>
              <div className="confirmation-row">
                <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void onApproveOrder(activeOrder.id)}>
                  <CheckCircle2 size={14} aria-hidden="true" /> Approve & Commit Stock
                </button>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onRejectOrder(activeOrder.id)}>
                  <XCircle size={14} aria-hidden="true" /> Reject Plan
                </button>
              </div>
            </div>
          )}

          {activeOrder.supervisorReport && (
            <div className="mission-block">
              <div className="mission-block-heading">
                <strong>Supervisor policy checks</strong>
                <span className="badge badge-info">{activeOrder.supervisorReport.recommendation.replaceAll('_', ' ')}</span>
              </div>
              <ul className="policy-check-list">
                {activeOrder.supervisorReport.policyChecks.map((check) => (
                  <li key={check.rule}>
                    <span className={`badge ${check.status === 'PASS' ? 'badge-clear' : check.status === 'WARN' ? 'badge-caution' : 'badge-closed'}`}>{check.status}</span>
                    <span><strong>{check.rule}:</strong> {check.detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {activeOrder.unmetDemand && activeOrder.unmetDemand.length > 0 && (
            <div className="shortfall-box">
              <strong><AlertTriangle size={14} aria-hidden="true" /> Unmet demand reported</strong>
              <ul>
                {activeOrder.unmetDemand.map((u) => (
                  <li key={u.category}>
                    <strong>{u.shortfall} {SUPPLY_CATALOG[u.category].unit}</strong> {SUPPLY_CATALOG[u.category].label} unfulfilled ({u.reason})
                  </li>
                ))}
              </ul>
            </div>
          )}

          {activeOrder.routes.length > 0 && (
            <div className="mission-block">
              <strong>{activeOrder.status === 'PENDING_APPROVAL' ? 'Proposed delivery routes' : 'Safe delivery routes'}</strong>
              <ul className="route-list">
                {activeOrder.routes.map((route) => (
                  <li className="route-card" key={`${route.vehicleId}-${route.fromZoneId}`}>
                    <div className="route-summary">
                      <span className="route-vehicle"><ShieldCheck size={14} aria-hidden="true" /> {route.vehicleCallsign}</span>
                      <span>{route.totalDistanceKm} km · {route.estimatedMinutes} min · Safety {route.safetyScore}/100</span>
                    </div>
                    <p>{route.zonePath.map(routeZoneName).join(' → ')}</p>
                    <a href={route.googleMapsNavUrl} target="_blank" rel="noreferrer" className="map-nav-link">
                      Open Google Maps Nav <ExternalLink size={13} aria-hidden="true" />
                      <span className="visually-hidden"> (opens in new tab)</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {activeOrder.fieldBulletin && (
            <div className="bulletin-box">
              <strong><Radio size={14} aria-hidden="true" /> Communication bulletin draft</strong>
              <p>{activeOrder.fieldBulletin}</p>
            </div>
          )}

          {(activeOrder.status === 'DISPATCHED' || activeOrder.status === 'PARTIAL_DISPATCH') && (
            <div className="confirmation-row">
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onCancelOrder(activeOrder.id)}>
                <XCircle size={14} aria-hidden="true" /> Cancel & Restore Depot Stock
              </button>
            </div>
          )}
        </section>
      )}
    </section>
  );
}
