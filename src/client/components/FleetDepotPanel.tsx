import { KeyboardEvent, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  ExternalLink,
  FileText,
  Package,
  Truck,
  XCircle,
} from 'lucide-react';
import {
  AIProviderName,
  AgentEvent,
  AuditLogEntry,
  Depot,
  ProviderHealth,
  ReliefOrder,
  Vehicle,
  Zone,
} from '../../shared/types';
import { SUPPLY_CATALOG } from '../../shared/networkData';
import { SwarmTimeline } from './SwarmTimeline';

export type OperationsTab = 'feed' | 'approvals' | 'fleet' | 'depots' | 'audit' | 'providers';

interface FleetDepotPanelProps {
  events: AgentEvent[];
  vehicles: Vehicle[];
  depots: Depot[];
  zones: Zone[];
  orders: ReliefOrder[];
  auditLogs: AuditLogEntry[];
  providers: ProviderHealth[];
  initialTab?: OperationsTab;
  busy: boolean;
  onApproveOrder: (orderId: string) => Promise<void>;
  onRejectOrder: (orderId: string) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
  onTestRotation: (skip: Array<Exclude<AIProviderName, 'deterministic'>>) => Promise<{
    providerUsed: AIProviderName;
    rotationTrace: string[];
  }>;
}

const TAB_ITEMS: Array<{ id: OperationsTab; label: string; icon: typeof Activity }> = [
  { id: 'feed', label: 'Swarm feed', icon: Activity },
  { id: 'approvals', label: 'Approval center', icon: ClipboardCheck },
  { id: 'fleet', label: 'Fleet', icon: Truck },
  { id: 'depots', label: 'Depots', icon: Package },
  { id: 'audit', label: 'Audit logs', icon: FileText },
  { id: 'providers', label: 'AI rotation', icon: Cpu },
];

interface RotationResult {
  providerUsed: AIProviderName;
  rotationTrace: string[];
}

export function FleetDepotPanel({
  events,
  vehicles,
  depots,
  zones,
  orders,
  auditLogs,
  providers,
  initialTab = 'feed',
  busy,
  onApproveOrder,
  onRejectOrder,
  onCancelOrder,
  onTestRotation,
}: FleetDepotPanelProps) {
  const [activeTab, setActiveTab] = useState<OperationsTab>(initialTab);
  const [rotationResult, setRotationResult] = useState<RotationResult | null>(null);
  const zonesById = new Map(zones.map((zone) => [zone.id, zone.name]));

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const runProbe = async (skip: Array<Exclude<AIProviderName, 'deterministic'>>) => {
    setRotationResult(await onTestRotation(skip));
  };

  const pendingOrders = orders.filter((o) => o.status === 'PENDING_APPROVAL');
  const activeOrders = orders.filter((o) => o.status === 'DISPATCHED' || o.status === 'PARTIAL_DISPATCH');

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    const tabButtons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    if (!tabButtons?.length) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabButtons.length;
    if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabButtons.length) % tabButtons.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = tabButtons.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = TAB_ITEMS[nextIndex];
    if (!nextTab) return;
    setActiveTab(nextTab.id);
    tabButtons[nextIndex]?.focus();
  };

  return (
    <section className="card operations-card" aria-labelledby="operations-heading">
      <div className="operations-heading">
        <div>
          <span className="section-kicker">Field network</span>
          <h2 id="operations-heading" className="card-title">Operations & governance</h2>
        </div>
        <span className="operations-live"><span aria-hidden="true">●</span> Live sync</span>
      </div>

      <div className="operations-tabs" role="tablist" aria-label="Operational data views">
        {TAB_ITEMS.map((tab, index) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          const count =
            tab.id === 'feed'
              ? events.length
              : tab.id === 'approvals'
                ? pendingOrders.length
                : tab.id === 'fleet'
                  ? vehicles.length
                  : tab.id === 'depots'
                    ? depots.length
                    : tab.id === 'audit'
                      ? auditLogs.length
                      : providers.filter((provider) => provider.configured).length;
          return (
            <button
              key={tab.id}
              id={`operations-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="operations-tabpanel"
              tabIndex={selected ? 0 : -1}
              className={`operations-tab ${selected ? 'is-selected' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
            >
              <Icon size={15} aria-hidden="true" />
              <span>{tab.label}</span>
              <span className="tab-count">{count}</span>
            </button>
          );
        })}
      </div>

      <div
        id="operations-tabpanel"
        className="operations-content"
        role="tabpanel"
        aria-labelledby={`operations-tab-${activeTab}`}
        tabIndex={0}
      >
        {activeTab === 'feed' && <SwarmTimeline events={events} embedded />}

        {activeTab === 'approvals' && (
          <div className="approval-center-panel">
            <p className="provider-description">
              Human-in-the-Loop Dispatch Control: verify Supervisor checks before reserving depot inventory, or cancel active dispatches to return stock atomically.
            </p>
            {pendingOrders.length === 0 && activeOrders.length === 0 ? (
              <p className="empty-state">No pending approvals or active dispatches yet. Enable "Require human approval" in Relief Dispatch to stage plans here.</p>
            ) : (
              <div className="approval-cards-grid">
                {[...pendingOrders, ...activeOrders].map((order) => (
                  <article key={order.id} className="approval-order-card">
                    <div className="depot-heading">
                      <div>
                        <h3>{order.targetZoneName}</h3>
                        <p>{order.id} · {order.urgency} ({order.priorityScore}/100) · {order.aiProviderUsed}</p>
                      </div>
                      <span className={`badge ${order.status === 'PENDING_APPROVAL' ? 'badge-caution' : 'badge-clear'}`}>
                        {order.status.replaceAll('_', ' ')}
                      </span>
                    </div>
                    <p className="approval-summary-copy">{order.reasoningSummary}</p>
                    {order.allocations.length > 0 && (
                      <ul className="approval-alloc-chips">
                        {order.allocations.map((a, i) => (
                          <li key={`${a.depotId}-${i}`}>
                            {a.quantity} {SUPPLY_CATALOG[a.category].unit} {SUPPLY_CATALOG[a.category].label} ← {a.depotName}
                          </li>
                        ))}
                      </ul>
                    )}
                    {order.supervisorReport && (
                      <div className="approval-policy-pill">
                        Supervisor: <strong>{order.supervisorReport.recommendation.replaceAll('_', ' ')}</strong>
                        {order.supervisorReport.warnings[0] ? ` · ${order.supervisorReport.warnings[0]}` : ''}
                      </div>
                    )}
                    <div className="confirmation-row">
                      {order.status === 'PENDING_APPROVAL' ? (
                        <>
                          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void onApproveOrder(order.id)}>
                            <CheckCircle2 size={14} aria-hidden="true" /> Approve & Commit Stock
                          </button>
                          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onRejectOrder(order.id)}>
                            <XCircle size={14} aria-hidden="true" /> Reject
                          </button>
                        </>
                      ) : (
                        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onCancelOrder(order.id)}>
                          <XCircle size={14} aria-hidden="true" /> Cancel & Restore Stock
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'fleet' && (
          <div className="data-table-wrap">
            <table className="data-table">
              <caption className="visually-hidden">Current fleet status, capabilities, and active routes</caption>
              <thead>
                <tr>
                  <th scope="col">Callsign</th>
                  <th scope="col">Capability</th>
                  <th scope="col">Location</th>
                  <th scope="col">Status</th>
                  <th scope="col">ETA / route</th>
                </tr>
              </thead>
              <tbody>
                {vehicles.map((vehicle) => (
                  <tr key={vehicle.id}>
                    <th scope="row"><strong>{vehicle.callsign}</strong></th>
                    <td>
                      {vehicle.vehicleClass.replaceAll('_', ' ')} · {vehicle.maxPayloadKg} kg
                      {vehicle.coldChainCapable && <span className="badge badge-info table-badge">Cold chain</span>}
                    </td>
                    <td>{zonesById.get(vehicle.currentZoneId) ?? vehicle.currentZoneId}</td>
                    <td>
                      <span className={`badge ${vehicle.status === 'IDLE' ? 'badge-clear' : vehicle.status === 'REROUTED' ? 'badge-caution' : vehicle.status === 'DELAYED' ? 'badge-closed' : 'badge-info'}`}>
                        {vehicle.status.replaceAll('_', ' ')}
                      </span>
                    </td>
                    <td>
                      {vehicle.status === 'IDLE' ? 'Standby' : (
                        <div className="fleet-route">
                          <span>{vehicle.remainingMinutes} min · {vehicle.activeRouteZoneIds.map((zoneId) => zonesById.get(zoneId) ?? zoneId).join(' → ')}</span>
                          {vehicle.googleMapsNavUrl && (
                            <a href={vehicle.googleMapsNavUrl} target="_blank" rel="noreferrer" aria-label={`Open Google Maps route for ${vehicle.callsign} (opens in new tab)`}>
                              Maps <ExternalLink size={12} aria-hidden="true" />
                              <span className="visually-hidden"> (opens in new tab)</span>
                            </a>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'depots' && (
          <div className="depot-list">
            {depots.map((depot) => (
              <article key={depot.id} className="depot-card">
                <div className="depot-heading">
                  <div>
                    <h3>{depot.name}</h3>
                    <p>{depot.supplierOrg}</p>
                  </div>
                  <span className={`badge ${depot.operational ? 'badge-clear' : 'badge-closed'}`}>
                    {depot.operational ? 'ONLINE' : 'OFFLINE'}
                  </span>
                </div>
                <ul className="stock-list">
                  {depot.stocks.map((stock) => {
                    const percent = Math.min(100, Math.round((stock.quantity / Math.max(1, stock.reserveFloor * 4)) * 100));
                    return (
                      <li key={stock.category}>
                        <div className="stock-line">
                          <span>{stock.label}</span>
                          <strong>{stock.quantity} {stock.unit}<small> · reserve {stock.reserveFloor}</small></strong>
                        </div>
                        <div className="progress-track" aria-hidden="true">
                          <div className="progress-fill" style={{ width: `${percent}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </article>
            ))}
          </div>
        )}

        {activeTab === 'audit' && (
          <div className="data-table-wrap">
            {auditLogs.length === 0 ? (
              <p className="empty-state">No operational audit entries recorded yet. Dispatch, approve, cancel, or trigger a scenario to record an immutable log entry.</p>
            ) : (
              <table className="data-table">
                <caption className="visually-hidden">Immutable audit log of dispatches, approvals, RBAC checks, and scenario mutations</caption>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Actor & Role</th>
                    <th scope="col">Action</th>
                    <th scope="col">Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((entry) => (
                    <tr key={entry.id}>
                      <td><time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time></td>
                      <td><strong>{entry.actorName}</strong><br /><small>{entry.actorRole}</small></td>
                      <td>
                        <span className={`badge ${entry.action.includes('DENIED') || entry.action.includes('REJECTED') || entry.action.includes('CANCELLED') ? 'badge-closed' : entry.action.includes('APPROVED') ? 'badge-clear' : 'badge-info'}`}>
                          {entry.action}
                        </span>
                      </td>
                      <td>{entry.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'providers' && (
          <div className="provider-tools">
            <p className="provider-description">Probe the live key rotation chain (`Gemini → Groq → OpenRouter → Deterministic`). Invalid credentials or depleted credits enter cooldown automatically.</p>
            <div className="provider-probes" role="group" aria-label="Test AI provider failover">
              <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void runProbe([])}>Test Gemini</button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runProbe(['gemini'])}>Skip Gemini · Groq</button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runProbe(['gemini', 'groq'])}>Skip to OpenRouter</button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runProbe(['gemini', 'groq', 'openrouter'])}>Test deterministic</button>
            </div>
            {rotationResult && (
              <div className="rotation-result" aria-live="polite">
                <strong>Responder:</strong> {rotationResult.providerUsed}
                <span>Trace: {rotationResult.rotationTrace.join(' → ')}</span>
              </div>
            )}
            <div className="data-table-wrap">
              <table className="data-table provider-table">
                <caption className="visually-hidden">AI provider configuration and circuit health</caption>
                <thead>
                  <tr>
                    <th scope="col">Provider</th>
                    <th scope="col">Status</th>
                    <th scope="col">Circuit</th>
                    <th scope="col">Model</th>
                    <th scope="col">OK / failed</th>
                  </tr>
                </thead>
                <tbody>
                  {providers.map((provider) => {
                    const tag = provider.statusTag ?? (provider.configured ? 'READY' : 'FALLBACK');
                    const badgeClass = tag === 'READY' ? 'badge-clear' : tag === 'MISCONFIGURED' || tag === 'CREDITS_DEPLETED' ? 'badge-closed' : 'badge-caution';
                    return (
                      <tr key={provider.provider}>
                        <th scope="row">{provider.provider}</th>
                        <td><span className={`badge ${badgeClass}`}>{tag}</span></td>
                        <td>{provider.circuitState.replaceAll('_', ' ')}</td>
                        <td>{provider.lastModel ?? '—'}</td>
                        <td>{provider.successCount} / {provider.failureCount}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
