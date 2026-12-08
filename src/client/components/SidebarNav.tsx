import {
  Activity,
  BookOpen,
  ClipboardList,
  Compass,
  Home,
  MapPinned,
} from 'lucide-react';
import { SwarmStateSnapshot } from '../../shared/types';

export const NAV_ITEMS = [
  { id: 'intro', label: 'Introduction', hint: 'Learn the response workflow', icon: Compass },
  { id: 'overview', label: 'Overview', hint: 'Network at a glance', icon: Home },
  { id: 'map', label: 'Map & corridors', hint: 'Hazards, routes, vehicles', icon: MapPinned },
  { id: 'dispatch', label: 'Relief dispatch', hint: 'Requests and missions', icon: ClipboardList },
  { id: 'stories', label: 'Stories & hazards', hint: 'Run scenarios and inject events', icon: BookOpen },
  { id: 'operations', label: 'Operations', hint: 'Swarm, fleet, depots, AI', icon: Activity },
] as const;

export type PageId = (typeof NAV_ITEMS)[number]['id'];

interface SidebarNavProps {
  activePage: PageId;
  closedEdgesCount: number;
  snapshot: SwarmStateSnapshot | null;
  dbStatusText: string;
  firestoreStatusMessage: string;
  onNavigate: (page: PageId) => void;
}

/**
 * Left-hand mission control navigation rail and live network/database telemetry footer.
 */
export function SidebarNav({
  activePage,
  closedEdgesCount,
  snapshot,
  dbStatusText,
  firestoreStatusMessage,
  onNavigate,
}: SidebarNavProps) {
  return (
    <aside className="sidebar" aria-label="Mission Control navigation">
      <div className="sidebar-label">Workspace</div>
      <nav className="primary-navigation" aria-label="Mission Control pages">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const count =
            item.id === 'map'
              ? closedEdgesCount
              : item.id === 'dispatch'
                ? snapshot?.orders.length ?? 0
                : item.id === 'stories'
                  ? snapshot?.stories.length ?? 0
                  : item.id === 'operations'
                    ? snapshot?.vehicles.length ?? 0
                    : null;
          return (
            <a
              key={item.id}
              href={'#' + item.id}
              className={'nav-link ' + (activePage === item.id ? 'is-active' : '')}
              aria-current={activePage === item.id ? 'page' : undefined}
              onClick={(event) => {
                event.preventDefault();
                onNavigate(item.id);
              }}
            >
              <Icon size={17} aria-hidden="true" />
              <span className="nav-link-copy">
                <strong>{item.label}</strong>
                <small>{item.hint}</small>
              </span>
              {count !== null && <span className="nav-count">{count}</span>}
            </a>
          );
        })}
      </nav>
      <div className="sidebar-status" aria-label="Network status">
        <span className="sidebar-status-dot" aria-hidden="true" />
        <span>
          <strong>Network monitored</strong>
          <small>
            {snapshot
              ? `${snapshot.zones.length} zones · ${snapshot.vehicles.length} vehicles`
              : 'Connecting to regional network'}
          </small>
          <small className="provenance-note">
            {snapshot
              ? `Weather: ${snapshot.zones.filter((zone) => zone.weather.source === 'open-meteo').length}/${snapshot.zones.length} zones from Open-Meteo.`
              : 'Connecting to weather sources.'}{' '}
            Fleet positions and flood depth are modeled.
          </small>
          <small className="provenance-note" aria-live="polite">
            {dbStatusText}
          </small>
          <small className="provenance-note">{firestoreStatusMessage}</small>
        </span>
      </div>
    </aside>
  );
}
