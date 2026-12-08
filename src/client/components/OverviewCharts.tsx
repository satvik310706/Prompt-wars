import { BarChart3, ShieldAlert } from 'lucide-react';
import { Depot, ReliefOrder, RoadEdge, Vehicle } from '../../shared/types';
import { SUPPLY_CATALOG } from '../../shared/networkData';

interface OverviewChartsProps {
  depots: Depot[];
  edges: RoadEdge[];
  vehicles: Vehicle[];
  orders: ReliefOrder[];
  onOpenApprovals: () => void;
}

export function OverviewCharts({
  depots,
  edges,
  vehicles,
  orders,
  onOpenApprovals,
}: OverviewChartsProps) {
  const categories = Object.keys(SUPPLY_CATALOG) as Array<keyof typeof SUPPLY_CATALOG>;

  const supplyTotals = categories.map((cat) => {
    let total = 0;
    let reserve = 0;
    for (const d of depots) {
      if (!d.operational) continue;
      const item = d.stocks.find((s) => s.category === cat);
      if (item) {
        total += item.quantity;
        reserve += item.reserveFloor;
      }
    }
    const maxScale = Math.max(total, reserve * 3, 100);
    return {
      category: cat,
      label: SUPPLY_CATALOG[cat].label,
      unit: SUPPLY_CATALOG[cat].unit,
      total,
      reserve,
      available: Math.max(0, total - reserve),
      maxScale,
    };
  });

  const roadCounts = {
    CLEAR: edges.filter((e) => e.status === 'CLEAR').length,
    CAUTION: edges.filter((e) => e.status === 'CAUTION').length,
    HAZARD: edges.filter((e) => e.status === 'HAZARD').length,
    CLOSED: edges.filter((e) => e.status === 'CLOSED').length,
  };
  const totalEdges = Math.max(1, edges.length);
  const pendingApprovals = orders.filter((o) => o.status === 'PENDING_APPROVAL');
  const activeVehicles = vehicles.filter((v) => v.status !== 'IDLE');

  return (
    <div className="overview-analytics-grid">
      <section className="card analytics-card" aria-labelledby="chart-supply-heading">
        <div className="panel-heading">
          <div>
            <span className="section-kicker">Operational capacity</span>
            <h2 id="chart-supply-heading">Operational stock vs reserve floor</h2>
          </div>
          <BarChart3 size={18} aria-hidden="true" />
        </div>
        <div className="supply-chart-list" aria-label="Operational supply stock versus emergency reserve floor across active depots">
          {supplyTotals.map((row) => {
            const totalPct = Math.min(100, Math.round((row.total / row.maxScale) * 100));
            const reservePct = Math.min(100, Math.round((row.reserve / row.maxScale) * 100));
            return (
              <div key={row.category} className="supply-chart-row">
                <div className="supply-chart-meta">
                  <span>{row.label}</span>
                  <strong>
                    {row.available} {row.unit} free <small>({row.reserve} reserve)</small>
                  </strong>
                </div>
                <div className="supply-bar-track">
                  <div className="supply-bar-total" style={{ width: `${totalPct}%` }} />
                  <div className="supply-bar-reserve" style={{ width: `${reservePct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card analytics-card" aria-labelledby="chart-corridor-heading">
        <div className="panel-heading">
          <div>
            <span className="section-kicker">Network safety & governance</span>
            <h2 id="chart-corridor-heading">Corridors & active fleet</h2>
          </div>
          <ShieldAlert size={18} aria-hidden="true" />
        </div>

        <div className="stacked-bar" role="img" aria-label={`Corridor breakdown: ${roadCounts.CLEAR} clear, ${roadCounts.CAUTION} caution, ${roadCounts.HAZARD} hazard, ${roadCounts.CLOSED} closed`}>
          {roadCounts.CLEAR > 0 && <div className="stack-clear" style={{ width: `${(roadCounts.CLEAR / totalEdges) * 100}%` }} title={`Clear: ${roadCounts.CLEAR}`} />}
          {roadCounts.CAUTION > 0 && <div className="stack-caution" style={{ width: `${(roadCounts.CAUTION / totalEdges) * 100}%` }} title={`Caution: ${roadCounts.CAUTION}`} />}
          {roadCounts.HAZARD > 0 && <div className="stack-hazard" style={{ width: `${(roadCounts.HAZARD / totalEdges) * 100}%` }} title={`Hazard: ${roadCounts.HAZARD}`} />}
          {roadCounts.CLOSED > 0 && <div className="stack-closed" style={{ width: `${(roadCounts.CLOSED / totalEdges) * 100}%` }} title={`Closed: ${roadCounts.CLOSED}`} />}
        </div>

        <div className="corridor-stat-pills">
          <span className="badge badge-clear">CLEAR {roadCounts.CLEAR}</span>
          <span className="badge badge-caution">CAUTION {roadCounts.CAUTION}</span>
          <span className="badge badge-hazard">HAZARD {roadCounts.HAZARD}</span>
          <span className="badge badge-closed">CLOSED {roadCounts.CLOSED}</span>
        </div>

        <div className="fleet-progress-box">
          <div className="fleet-progress-head">
            <strong>Deployed convoys ({activeVehicles.length}/{vehicles.length})</strong>
            {pendingApprovals.length > 0 && (
              <button type="button" className="btn btn-sm btn-confirm" onClick={onOpenApprovals}>
                {pendingApprovals.length} Pending Approval
              </button>
            )}
          </div>
          {activeVehicles.length === 0 ? (
            <p className="empty-state">All units on standby at staging hubs.</p>
          ) : (
            <ul className="convoy-progress-list">
              {activeVehicles.map((v) => {
                const elapsedPct =
                  v.totalRouteMinutes > 0
                    ? Math.min(100, Math.max(8, Math.round(((v.totalRouteMinutes - v.remainingMinutes) / v.totalRouteMinutes) * 100)))
                    : 15;
                return (
                  <li key={v.id}>
                    <div className="supply-chart-meta">
                      <span><strong>{v.callsign}</strong> · {v.status.replaceAll('_', ' ')}</span>
                      <strong>ETA {v.remainingMinutes} min</strong>
                    </div>
                    <div
                      className="progress-track"
                      role="progressbar"
                      aria-label={`${v.callsign} route completion`}
                      aria-valuenow={elapsedPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div className="progress-fill" style={{ width: `${elapsedPct}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
