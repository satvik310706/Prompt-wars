import { Activity, AlertTriangle, ArrowUpRight, ClipboardList, MapPinned } from 'lucide-react';
import { SwarmStateSnapshot } from '../../shared/types';
import { OperationsTab } from './FleetDepotPanel';
import { NetworkMapPreview } from './NetworkMapPreview';
import { OverviewCharts } from './OverviewCharts';

interface WorkspaceOverviewProps {
  snapshot: SwarmStateSnapshot;
  activeConvoysCount: number;
  closedEdgesCount: number;
  selectedZoneId: string;
  highContrast: boolean;
  onSelectZone: (zoneId: string) => void;
  onNavigate: (page: 'map' | 'dispatch' | 'operations', subTab?: OperationsTab) => void;
}

/**
 * Situation Overview workspace combining readiness KPIs, live network map preview,
 * supply/corridor analytics charts, hazard attention list, and latest mission status.
 */
export function WorkspaceOverview({
  snapshot,
  activeConvoysCount,
  closedEdgesCount,
  selectedZoneId,
  highContrast,
  onSelectZone,
  onNavigate,
}: WorkspaceOverviewProps) {
  return (
    <section className="page-view overview-page" aria-labelledby="overview-page-heading">
      <div className="page-heading">
        <span className="section-kicker">Relief network · Situation overview</span>
        <h1 id="overview-page-heading">Every signal, in one view</h1>
        <p>{'Monitoring ' + snapshot.anchorRegion.name + ' with live weather, fleet, supplier, and dispatch updates.'}</p>
      </div>

      <section className="metrics-grid" aria-label="Operational readiness summary">
        <div className="metric-tile"><span className="metric-index">01</span><span className="metric-label">Active convoys</span><strong className="metric-value">{activeConvoysCount}<small> / {snapshot.vehicles.length}</small></strong></div>
        <div className="metric-tile"><span className="metric-index">02</span><span className="metric-label">Closed corridors</span><strong className="metric-value">{closedEdgesCount}<small> / {snapshot.edges.length}</small></strong></div>
        <div className="metric-tile"><span className="metric-index">03</span><span className="metric-label">Processed orders</span><strong className="metric-value">{snapshot.orders.length}</strong></div>
        <div className="metric-tile"><span className="metric-index">04</span><span className="metric-label">Operational depots</span><strong className="metric-value">{snapshot.depots.filter((depot) => depot.operational).length}<small> / {snapshot.depots.length}</small></strong></div>
      </section>

      <NetworkMapPreview
        anchorRegion={snapshot.anchorRegion}
        zones={snapshot.zones}
        edges={snapshot.edges}
        vehicles={snapshot.vehicles}
        selectedZoneId={selectedZoneId}
        highContrast={highContrast}
        onSelectZone={onSelectZone}
        onOpenMap={() => onNavigate('map')}
      />

      <OverviewCharts
        depots={snapshot.depots}
        edges={snapshot.edges}
        vehicles={snapshot.vehicles}
        orders={snapshot.orders}
        onOpenApprovals={() => onNavigate('operations', 'approvals')}
      />

      <section className="overview-hero card" aria-labelledby="overview-hero-heading">
        <div>
          <span className="section-kicker">Autonomous emergency response</span>
          <h2 id="overview-hero-heading">A safer route starts with a clearer picture.</h2>
          <p>Review the hazard map, ask the relief swarm to coordinate a delivery, or inspect live fleet and supplier readiness.</p>
        </div>
        <div className="overview-hero-actions">
          <button type="button" className="btn btn-primary" onClick={() => onNavigate('map')}><MapPinned size={15} aria-hidden="true" /> Open live map</button>
          <button type="button" className="btn" onClick={() => onNavigate('dispatch')}><ClipboardList size={15} aria-hidden="true" /> Create a dispatch</button>
        </div>
      </section>

      <div className="overview-grid">
        <section className="card overview-card" aria-labelledby="overview-watch-heading">
          <div className="panel-heading"><div><span className="section-kicker">Weather / hazard agent</span><h2 id="overview-watch-heading">Needs attention</h2></div><AlertTriangle size={18} aria-hidden="true" /></div>
          {closedEdgesCount > 0 || snapshot.zones.some((zone) => zone.weather.severity === 'HAZARD' || zone.weather.severity === 'CLOSED') ? (
            <ul className="attention-list">
              {snapshot.edges.filter((edge) => edge.status === 'CLOSED').slice(0, 3).map((edge) => <li key={edge.id}><span className="badge badge-closed">CLOSED</span><span><strong>{edge.name}</strong><small>{edge.closureReason ?? 'Route closed to protect delivery teams.'}</small></span></li>)}
              {snapshot.zones.filter((zone) => zone.weather.severity === 'HAZARD' || zone.weather.severity === 'CLOSED').slice(0, 3).map((zone) => <li key={zone.id}><span className={'badge ' + (zone.weather.severity === 'CLOSED' ? 'badge-closed' : 'badge-hazard')}>{zone.weather.severity}</span><span><strong>{zone.name}</strong><small>{zone.weather.summary} · flood depth {zone.weather.floodDepthCm} cm</small></span></li>)}
            </ul>
          ) : <p className="empty-state">No severe weather or closed corridors are currently reported.</p>}
          <button type="button" className="text-button" onClick={() => onNavigate('map')}>Review all zones and corridors <ArrowUpRight size={14} aria-hidden="true" /></button>
        </section>

        <section className="card overview-card" aria-labelledby="overview-mission-heading">
          <div className="panel-heading"><div><span className="section-kicker">Latest coordination</span><h2 id="overview-mission-heading">Mission status</h2></div><Activity size={18} aria-hidden="true" /></div>
          {snapshot.orders[0] ? (
            <div className="overview-mission">
              <div className="mission-meta"><span className="badge badge-provider">{snapshot.orders[0].status.replaceAll('_', ' ')}</span><span className="badge badge-priority">{snapshot.orders[0].urgency} · {snapshot.orders[0].priorityScore}/100</span></div>
              <strong>{snapshot.orders[0].targetZoneName}</strong>
              <p>{snapshot.orders[0].reasoningSummary}</p>
              <button type="button" className="text-button" onClick={() => onNavigate('dispatch')}>Open mission briefing <ArrowUpRight size={14} aria-hidden="true" /></button>
            </div>
          ) : <p className="empty-state">No relief requests yet. Start a dispatch to coordinate supplies and routes.</p>}
        </section>

        <section className="card overview-card overview-activity" aria-labelledby="overview-activity-heading">
          <div className="panel-heading"><div><span className="section-kicker">Collaborative response</span><h2 id="overview-activity-heading">Recent agent activity</h2></div><span className="nav-count">{snapshot.agentEvents.length}</span></div>
          {snapshot.agentEvents.length > 0 ? <ul className="overview-event-list">{snapshot.agentEvents.slice(0, 4).map((event) => <li key={event.id}><span className="agent-event-dot" aria-hidden="true" /><span><strong>{event.summary}</strong><small>{event.fromAgent.replace('Agent', '')} · {event.eventType.replaceAll('_', ' ')}</small></span></li>)}</ul> : <p className="empty-state">Agent handoffs will appear here as requests are processed.</p>}
          <button type="button" className="text-button" onClick={() => onNavigate('operations')}>Open operations feed <ArrowUpRight size={14} aria-hidden="true" /></button>
        </section>
      </div>
    </section>
  );
}
