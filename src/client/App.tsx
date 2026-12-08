import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  ClipboardList,
  CloudRain,
  Compass,
  Contrast,
  Home,
  MapPinned,
  ShieldCheck,
  StepForward,
  Truck,
} from 'lucide-react';
import {
  AnchorRegion,
  ExecutionMode,
  OperatorRole,
  RoadEdge,
  RoadStatus,
  ReliefOrder,
  SwarmStateSnapshot,
  Vehicle,
  Zone,
} from '../shared/types';
import { AssistantPanel } from './components/AssistantPanel';
import { AegisBrandLogo } from './components/BrandLogos';
import { DisasterMap } from './components/DisasterMap';
import { FleetDepotPanel, OperationsTab } from './components/FleetDepotPanel';
import { IntroductionPage } from './components/IntroductionPage';
import { LocationBar } from './components/LocationBar';
import { NetworkMapPreview } from './components/NetworkMapPreview';
import { OverviewCharts } from './components/OverviewCharts';
import { RagCopilotWidget } from './components/RagCopilotWidget';
import { StoriesBar } from './components/StoriesBar';
import { useSwarmActions } from './hooks/useSwarmActions';
import { initFirebaseClient, syncOrderToFirestore } from './services/firebaseClient';

type Banner = { kind: 'info' | 'warning' | 'danger'; text: string };

const NAV_ITEMS = [
  { id: 'intro', label: 'Introduction', hint: 'Learn the response workflow', icon: Compass },
  { id: 'overview', label: 'Overview', hint: 'Network at a glance', icon: Home },
  { id: 'map', label: 'Map & corridors', hint: 'Hazards, routes, vehicles', icon: MapPinned },
  { id: 'dispatch', label: 'Relief dispatch', hint: 'Requests and missions', icon: ClipboardList },
  { id: 'stories', label: 'Stories & hazards', hint: 'Run scenarios and inject events', icon: BookOpen },
  { id: 'operations', label: 'Operations', hint: 'Swarm, fleet, depots, AI', icon: Activity },
] as const;

type PageId = (typeof NAV_ITEMS)[number]['id'];

function pageFromHash(): PageId {
  if (typeof window === 'undefined') return 'intro';
  const candidate = window.location.hash.slice(1);
  return NAV_ITEMS.some((item) => item.id === candidate) ? candidate as PageId : 'intro';
}

function PageHeading({ id, eyebrow, title, description }: { id?: string; eyebrow: string; title: string; description: string }) {
  return (
    <div className="page-heading">
      <span className="section-kicker">{eyebrow}</span>
      <h1 id={id}>{title}</h1>
      <p>{description}</p>
    </div>
  );
}

function MapIntelPanel({
  zones,
  edges,
  vehicles,
  selectedZoneId,
  onSelectZone,
  onSyncWeather,
  onAdvanceTick,
  busy,
}: {
  zones: Zone[];
  edges: RoadEdge[];
  vehicles: Vehicle[];
  selectedZoneId: string;
  onSelectZone: (zoneId: string) => void;
  onSyncWeather: () => void;
  onAdvanceTick: () => void;
  busy: boolean;
}) {
  const zonesById = new Map(zones.map((zone) => [zone.id, zone.name]));
  const severityRank: Record<RoadStatus, number> = { CLOSED: 0, HAZARD: 1, CAUTION: 2, CLEAR: 3 };
  const sortedEdges = [...edges].sort((left, right) => severityRank[left.status] - severityRank[right.status]);

  return (
    <aside className="map-intel-column" aria-label="Live map intelligence">
      <section className="card map-controls-card" aria-labelledby="map-controls-heading">
        <div className="panel-heading">
          <div><span className="section-kicker">Live controls</span><h2 id="map-controls-heading">Refresh the picture</h2></div>
          <CloudRain size={18} aria-hidden="true" />
        </div>
        <p>Weather and fleet updates are reflected in the map and routing decisions.</p>
        <div className="map-control-actions">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={onSyncWeather}>
            <CloudRain size={14} aria-hidden="true" /> Sync weather
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={onAdvanceTick}>
            <StepForward size={14} aria-hidden="true" /> Advance 10 min
          </button>
        </div>
      </section>

      <section className="card map-intel-card" aria-labelledby="zone-watch-heading">
        <div className="panel-heading">
          <div><span className="section-kicker">Weather / hazard agent</span><h2 id="zone-watch-heading">Zone watch <small>{zones.length}</small></h2></div>
          <AlertTriangle size={18} aria-hidden="true" />
        </div>
        <ul className="map-watch-list">
          {zones.map((zone) => (
            <li key={zone.id}>
              <button type="button" className="zone-watch-button" aria-pressed={zone.id === selectedZoneId} onClick={() => onSelectZone(zone.id)}>
                <span className="zone-watch-top"><strong>{zone.name}</strong><span className={`badge ${zone.weather.severity === 'CLEAR' ? 'badge-clear' : zone.weather.severity === 'CAUTION' ? 'badge-caution' : zone.weather.severity === 'HAZARD' ? 'badge-hazard' : 'badge-closed'}`}>{zone.weather.severity}</span></span>
                <span className="zone-watch-detail">{zone.weather.summary} · rain {zone.weather.rainfallMmHr} mm/h · wind {Math.round(zone.weather.windKmh)} km/h · flood {zone.weather.floodDepthCm} cm</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="card map-intel-card" aria-labelledby="corridor-watch-heading">
        <div className="panel-heading">
          <div><span className="section-kicker">Routing / fleet agent</span><h2 id="corridor-watch-heading">Road corridors <small>{edges.length}</small></h2></div>
          <MapPinned size={18} aria-hidden="true" />
        </div>
        <ul className="corridor-list">
          {sortedEdges.map((edge) => (
            <li key={edge.id}>
              <span className={`corridor-pattern corridor-${edge.status.toLowerCase()}`} aria-hidden="true" />
              <span className="corridor-copy"><strong>{edge.name}</strong><small>{zonesById.get(edge.fromZoneId) ?? edge.fromZoneId} → {zonesById.get(edge.toZoneId) ?? edge.toZoneId} · {edge.distanceKm} km{edge.closureReason ? ` · ${edge.closureReason}` : ''}</small></span>
              <span className={`badge ${edge.status === 'CLEAR' ? 'badge-clear' : edge.status === 'CAUTION' ? 'badge-caution' : edge.status === 'HAZARD' ? 'badge-hazard' : 'badge-closed'}`}>{edge.status}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card map-intel-card" aria-labelledby="fleet-location-heading">
        <div className="panel-heading">
          <div><span className="section-kicker">Live telemetry</span><h2 id="fleet-location-heading">Fleet positions <small>{vehicles.length}</small></h2></div>
          <Truck size={18} aria-hidden="true" />
        </div>
        <ul className="fleet-position-list">
          {vehicles.map((vehicle) => (
            <li key={vehicle.id}>
              <span className="fleet-position-icon" aria-hidden="true">{vehicle.status === 'IDLE' ? '•' : '↗'}</span>
              <span><strong>{vehicle.callsign}</strong><small>{zonesById.get(vehicle.currentZoneId) ?? vehicle.currentZoneId} · {vehicle.position.lat.toFixed(3)}, {vehicle.position.lng.toFixed(3)}</small></span>
              <span className={`badge ${vehicle.status === 'IDLE' ? 'badge-clear' : vehicle.status === 'REROUTED' ? 'badge-caution' : vehicle.status === 'DELAYED' ? 'badge-closed' : 'badge-info'}`}>{vehicle.status.replaceAll('_', ' ')}</span>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}

function errorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const message = (payload as { error?: unknown }).error;
    if (typeof message === 'string' && message.length > 0) return message;
  }
  return fallback;
}

export function App() {
  const [snapshot, setSnapshot] = useState<SwarmStateSnapshot | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState('zone-harbor');
  const [busy, setBusy] = useState(false);
  const [autoLive, setAutoLive] = useState(true);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [highContrast, setHighContrast] = useState(false);
  const [activePage, setActivePage] = useState<PageId>(pageFromHash);
  const [operationsTab, setOperationsTab] = useState<OperationsTab>('feed');
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('auto');
  const [operatorRole, setOperatorRole] = useState<OperatorRole>('EMERGENCY_COORDINATOR');
  const [firebaseProject, setFirebaseProject] = useState<string | null>(null);
  const [firestoreWriteStatus, setFirestoreWriteStatus] = useState<'checking' | 'not-configured' | 'configured' | 'saved' | 'failed'>('checking');
  const [quickDraft, setQuickDraft] = useState<{ zoneId: string; nonce: number } | null>(null);

  const mirrorOrderToFirestore = useCallback((order: ReliefOrder) => {
    if (!firebaseProject) return;
    void syncOrderToFirestore(order).then((saved) => setFirestoreWriteStatus(saved ? 'saved' : 'failed'));
  }, [firebaseProject]);

  const authHeaders = useCallback(
    (extra?: Record<string, string>) => ({
      'Content-Type': 'application/json',
      'x-operator-role': operatorRole,
      'x-operator-name': operatorRole === 'VIEWER' ? 'Read-Only Observer' : 'Duty Coordinator',
      ...extra,
    }),
    [operatorRole]
  );

  const navigateToPage = (page: PageId, subTab?: OperationsTab) => {
    if (subTab) setOperationsTab(subTab);
    setActivePage(page);
    if (window.location.hash !== `#${page}`) window.location.hash = page;
  };

  useEffect(() => {
    const syncPageFromUrl = () => setActivePage(pageFromHash());
    window.addEventListener('hashchange', syncPageFromUrl);
    window.addEventListener('popstate', syncPageFromUrl);
    return () => {
      window.removeEventListener('hashchange', syncPageFromUrl);
      window.removeEventListener('popstate', syncPageFromUrl);
    };
  }, []);

  useEffect(() => {
    const currentPage = NAV_ITEMS.find((item) => item.id === activePage);
    document.title = `${currentPage?.label ?? 'Overview'} · AEGIS Swarm`;
  }, [activePage]);

  useEffect(() => {
    if (activePage === 'intro' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches !== false) return;
    let cancelled = false;
    let context: { revert: () => void } | undefined;
    let refreshFrame: number | undefined;

    void Promise.all([import('gsap'), import('gsap/ScrollTrigger')]).then(([gsapModule, scrollTriggerModule]) => {
      if (cancelled) return;
      const page = document.querySelector<HTMLElement>('.page-view');
      if (!page) return;

      const { gsap } = gsapModule;
      const { ScrollTrigger } = scrollTriggerModule;
      gsap.registerPlugin(ScrollTrigger);
      context = gsap.context(() => {
        Array.from(page.children).forEach((element, index) => {
          gsap.fromTo(element,
            { autoAlpha: 0, y: 18, rotateX: 1.2, transformPerspective: 1000, transformOrigin: '50% 100%' },
            {
              autoAlpha: 1,
              y: 0,
              rotateX: 0,
              duration: 0.56,
              delay: index < 2 ? index * 0.07 : 0,
              ease: 'power2.out',
              overwrite: 'auto',
              scrollTrigger: { trigger: element, start: 'top 93%', once: true },
            }
          );
        });

        page.querySelectorAll<HTMLElement>('.metric-value').forEach((metric) => {
          gsap.fromTo(metric,
            { autoAlpha: 0, y: 10, rotationX: -68, transformOrigin: '50% 100%' },
            {
              autoAlpha: 1,
              y: 0,
              rotationX: 0,
              duration: 0.62,
              ease: 'back.out(1.35)',
              overwrite: 'auto',
              scrollTrigger: { trigger: metric, start: 'top 93%', once: true },
            }
          );
        });
      }, page);
      refreshFrame = window.requestAnimationFrame(() => ScrollTrigger.refresh());
    }).catch(() => {
      // Page content remains fully visible if an optional animation chunk cannot load.
    });

    return () => {
      cancelled = true;
      if (refreshFrame !== undefined) window.cancelAnimationFrame(refreshFrame);
      context?.revert();
    };
  }, [activePage]);

  useEffect(() => {
    document.documentElement.dataset.highContrast = highContrast ? 'true' : 'false';
  }, [highContrast]);

  useEffect(() => {
    let mounted = true;
    void initFirebaseClient().then((res) => {
      if (mounted) {
        setFirestoreWriteStatus(res.enabled ? 'configured' : 'not-configured');
        setFirebaseProject(res.enabled ? res.projectId ?? null : null);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const loadInitialState = useCallback(async () => {
    try {
      const response = await fetch('/api/state');
      const data = await response.json();
      if (!response.ok) throw new Error(errorMessage(data, `HTTP ${response.status}`));
      setSnapshot(data as SwarmStateSnapshot);
    } catch (error) {
      setBanner({
        kind: 'danger',
        text: `Could not connect to the relief network: ${error instanceof Error ? error.message : 'network error'}`,
      });
    }
  }, []);

  useEffect(() => {
    void loadInitialState();
    if (typeof EventSource === 'undefined') return;

    let disposed = false;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryDelayMs = 2000;

    const connect = () => {
      if (disposed) return;
      source = new EventSource('/api/events');
      source.addEventListener('state', (event) => {
        retryDelayMs = 2000;
        try {
          setSnapshot(JSON.parse((event as MessageEvent).data) as SwarmStateSnapshot);
        } catch {
          // Ignore malformed stream messages and keep the latest valid snapshot.
        }
      });
      source.onerror = () => {
        source?.close();
        if (disposed) return;
        retryTimer = setTimeout(() => {
          retryDelayMs = Math.min(30_000, retryDelayMs * 2);
          connect();
        }, retryDelayMs);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      source?.close();
    };
  }, [loadInitialState]);

  const activeConvoysCount = snapshot?.vehicles.filter((vehicle) => vehicle.status !== 'IDLE').length ?? 0;

  useEffect(() => {
    if (!autoLive || activeConvoysCount === 0 || operatorRole === 'VIEWER') return;
    const timer = setInterval(async () => {
      try {
        const response = await fetch('/api/simulation/tick', {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ minutesStep: 5 }),
        });
        if (!response.ok) return;
        const result = await response.json();
        setSnapshot(result.snapshot as SwarmStateSnapshot);
      } catch {
        // The next scheduled tick retries the live fleet update.
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [autoLive, activeConvoysCount, operatorRole, authHeaders]);

  const {
    handleSubmitOrder,
    handleOrderLifecycle,
    handleRunStory,
    handleInjectScenario,
    handleAdvanceTick,
    handleSyncWeather,
    handleAnchorLocation,
    handleTestRotation,
  } = useSwarmActions({
    snapshot,
    authHeaders,
    setBusy,
    setBanner,
    setSnapshot,
    setSelectedZoneId,
    mirrorOrderToFirestore,
  });

  const closedEdgesCount = snapshot?.edges.filter((edge) => edge.status === 'CLOSED').length ?? 0;
  const readyProviders = snapshot?.providers.filter((provider) => provider.configured).length ?? 0;
  const firestoreStatusMessage = firestoreWriteStatus === 'checking'
    ? 'Checking optional Firestore archive…'
    : firestoreWriteStatus === 'not-configured'
      ? 'Optional Firestore cloud mirror not configured'
      : firestoreWriteStatus === 'configured'
        ? 'Firestore cloud mirror configured'
        : firestoreWriteStatus === 'saved'
          ? 'Latest relief order mirrored to Cloud Firestore'
          : 'Firestore mirror unavailable (saved in primary server DB)';
  const dbStatusText = snapshot?.database
    ? snapshot.database.durable
      ? `Cloud DB: ${snapshot.database.driver.toUpperCase()} (${snapshot.database.location}) · ${snapshot.database.ordersCount} orders`
      : snapshot.database.lastError?.includes('PERMISSION_DENIED')
        ? 'Cloud DB: Firestore pending rules in Firebase Console (running in memory)'
        : `Session state: ${snapshot.database.location} · ${snapshot.database.ordersCount} orders`
    : 'Connecting to database status…';

  return (
    <div className="app-shell" data-high-contrast={highContrast ? 'true' : 'false'}>
      <a className="skip-link" href="#main-content">Skip to Command Center content</a>
      <header className="topbar">
        <div className="topbar-inner">
          <a href="#overview" className="brand-group" aria-label="AEGIS-Swarm overview" onClick={(event) => { event.preventDefault(); navigateToPage('overview'); }}>
            <AegisBrandLogo size={38} className="brand-logo-emblem" />
            <span className="brand-copy">
              <span className="brand-title">AEGIS <span>SWARM</span></span>
              <span className="brand-subtitle">Relief operations · PS 02</span>
            </span>
          </a>
          {snapshot && (
            <LocationBar
              anchorRegion={snapshot.anchorRegion}
              autoLive={autoLive}
              busy={busy}
              onToggleAutoLive={() => setAutoLive((previous) => !previous)}
              onAnchorLocation={handleAnchorLocation}
              onReportMessage={(kind, text) => setBanner({ kind, text })}
            />
          )}
          <div className="topbar-controls">
            <label className="visually-hidden" htmlFor="operator-role-select">Operator RBAC role</label>
            <select
              id="operator-role-select"
              className="role-select"
              value={operatorRole}
              onChange={(event) => {
                const nextRole = event.target.value as OperatorRole;
                setOperatorRole(nextRole);
                if (nextRole !== 'VIEWER') {
                  setBanner((prev) => (prev && /read-only|VIEWER/i.test(prev.text) ? null : prev));
                }
              }}
              title="Active RBAC Operator Role"
            >
              <option value="EMERGENCY_COORDINATOR">Coordinator</option>
              <option value="LOGISTICS_MANAGER">Logistics Mgr</option>
              <option value="SUPER_ADMIN">Super Admin</option>
              <option value="VIEWER">Viewer (Read-Only)</option>
            </select>
            <span className="provider-pill" title="AI provider readiness with deterministic fallback">
              <ShieldCheck size={15} aria-hidden="true" />
              <span>AI failover</span>
              <strong>{readyProviders}/4 ready</strong>
            </span>
            <button type="button" className="btn btn-icon-label theme-toggle" aria-pressed={highContrast} onClick={() => setHighContrast((previous) => !previous)}>
              <Contrast size={15} aria-hidden="true" />
              {highContrast ? 'Light theme' : 'Dark theme'}
            </button>
          </div>
        </div>
      </header>
      <div className="app-frame">
        <aside className="sidebar" aria-label="Mission Control navigation">
          <div className="sidebar-label">Workspace</div>
          <nav className="primary-navigation" aria-label="Mission Control pages">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const count = item.id === 'map' ? closedEdgesCount
                : item.id === 'dispatch' ? snapshot?.orders.length ?? 0
                  : item.id === 'stories' ? snapshot?.stories.length ?? 0
                    : item.id === 'operations' ? snapshot?.vehicles.length ?? 0
                      : null;
              return (
                <a
                  key={item.id}
                  href={'#' + item.id}
                  className={'nav-link ' + (activePage === item.id ? 'is-active' : '')}
                  aria-current={activePage === item.id ? 'page' : undefined}
                  onClick={(event) => { event.preventDefault(); navigateToPage(item.id); }}
                >
                  <Icon size={17} aria-hidden="true" />
                  <span className="nav-link-copy"><strong>{item.label}</strong><small>{item.hint}</small></span>
                  {count !== null && <span className="nav-count">{count}</span>}
                </a>
              );
            })}
          </nav>
          <div className="sidebar-status" aria-label="Network status">
            <span className="sidebar-status-dot" aria-hidden="true" />
            <span>
              <strong>Network monitored</strong>
              <small>{snapshot ? snapshot.zones.length + ' zones · ' + snapshot.vehicles.length + ' vehicles' : 'Connecting to regional network'}</small>
              <small className="provenance-note">{snapshot ? `Weather: ${snapshot.zones.filter((zone) => zone.weather.source === 'open-meteo').length}/${snapshot.zones.length} zones from Open-Meteo.` : 'Connecting to weather sources.'} Fleet positions and flood depth are modeled.</small>
              <small className="provenance-note" aria-live="polite">{dbStatusText}</small>
              <small className="provenance-note">{firestoreStatusMessage}</small>
            </span>
          </div>
        </aside>
        <main id="main-content" className="main-container" tabIndex={-1}>
          {banner && (
            <div role="status" aria-live="assertive" className={'alert-banner alert-banner-' + banner.kind}>
              <span>{banner.text}</span>
              <button type="button" className="btn btn-sm" onClick={() => setBanner(null)}>Dismiss</button>
            </div>
          )}
          {activePage === 'intro' ? (
            <IntroductionPage onNavigate={navigateToPage} />
          ) : !snapshot ? (
            <section className="card loading-card" aria-busy="true" aria-live="polite">
              <span className="eyebrow">Connecting to regional network</span>
              <p>Loading fleet, weather, and supplier telemetry…</p>
            </section>
          ) : (
            <>
              {activePage === 'overview' && (
                <section className="page-view overview-page" aria-labelledby="overview-page-heading">
                  <PageHeading id="overview-page-heading" eyebrow="Relief network · Situation overview" title="Every signal, in one view" description={'Monitoring ' + snapshot.anchorRegion.name + ' with live weather, fleet, supplier, and dispatch updates.'} />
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
                    onSelectZone={setSelectedZoneId}
                    onOpenMap={() => navigateToPage('map')}
                  />
                  <OverviewCharts
                    depots={snapshot.depots}
                    edges={snapshot.edges}
                    vehicles={snapshot.vehicles}
                    orders={snapshot.orders}
                    onOpenApprovals={() => navigateToPage('operations', 'approvals')}
                  />
                  <section className="overview-hero card" aria-labelledby="overview-hero-heading">
                    <div>
                      <span className="section-kicker">Autonomous emergency response</span>
                      <h2 id="overview-hero-heading">A safer route starts with a clearer picture.</h2>
                      <p>Review the hazard map, ask the relief swarm to coordinate a delivery, or inspect live fleet and supplier readiness.</p>
                    </div>
                    <div className="overview-hero-actions">
                      <button type="button" className="btn btn-primary" onClick={() => navigateToPage('map')}><MapPinned size={15} aria-hidden="true" /> Open live map</button>
                      <button type="button" className="btn" onClick={() => navigateToPage('dispatch')}><ClipboardList size={15} aria-hidden="true" /> Create a dispatch</button>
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
                      <button type="button" className="text-button" onClick={() => navigateToPage('map')}>Review all zones and corridors <ArrowUpRight size={14} aria-hidden="true" /></button>
                    </section>
                    <section className="card overview-card" aria-labelledby="overview-mission-heading">
                      <div className="panel-heading"><div><span className="section-kicker">Latest coordination</span><h2 id="overview-mission-heading">Mission status</h2></div><Activity size={18} aria-hidden="true" /></div>
                      {snapshot.orders[0] ? (
                        <div className="overview-mission">
                          <div className="mission-meta"><span className="badge badge-provider">{snapshot.orders[0].status.replaceAll('_', ' ')}</span><span className="badge badge-priority">{snapshot.orders[0].urgency} · {snapshot.orders[0].priorityScore}/100</span></div>
                          <strong>{snapshot.orders[0].targetZoneName}</strong>
                          <p>{snapshot.orders[0].reasoningSummary}</p>
                          <button type="button" className="text-button" onClick={() => navigateToPage('dispatch')}>Open mission briefing <ArrowUpRight size={14} aria-hidden="true" /></button>
                        </div>
                      ) : <p className="empty-state">No relief requests yet. Start a dispatch to coordinate supplies and routes.</p>}
                    </section>
                    <section className="card overview-card overview-activity" aria-labelledby="overview-activity-heading">
                      <div className="panel-heading"><div><span className="section-kicker">Collaborative response</span><h2 id="overview-activity-heading">Recent agent activity</h2></div><span className="nav-count">{snapshot.agentEvents.length}</span></div>
                      {snapshot.agentEvents.length > 0 ? <ul className="overview-event-list">{snapshot.agentEvents.slice(0, 4).map((event) => <li key={event.id}><span className="agent-event-dot" aria-hidden="true" /><span><strong>{event.summary}</strong><small>{event.fromAgent.replace('Agent', '')} · {event.eventType.replaceAll('_', ' ')}</small></span></li>)}</ul> : <p className="empty-state">Agent handoffs will appear here as requests are processed.</p>}
                      <button type="button" className="text-button" onClick={() => navigateToPage('operations')}>Open operations feed <ArrowUpRight size={14} aria-hidden="true" /></button>
                    </section>
                  </div>
                </section>
              )}
              {activePage === 'map' && (
                <section className="page-view map-page-view" aria-labelledby="map-page-heading">
                  <PageHeading id="map-page-heading" eyebrow="Live geography · Hazard intelligence" title="Map and safe corridors" description="Select any zone to inspect conditions or start a prefilled relief request. Corridor status, fleet positions, and weather remain visible alongside the map." />
                  <div className="map-page-layout">
                    <DisasterMap
                      anchorRegion={snapshot.anchorRegion}
                      zones={snapshot.zones}
                      edges={snapshot.edges}
                      vehicles={snapshot.vehicles}
                      selectedZoneId={selectedZoneId}
                      highContrast={highContrast}
                      onSelectZone={setSelectedZoneId}
                      onQuickDispatchZone={(zoneId) => {
                        setSelectedZoneId(zoneId);
                        setQuickDraft({ zoneId, nonce: Date.now() });
                        navigateToPage('dispatch');
                      }}
                    />
                    <MapIntelPanel
                      zones={snapshot.zones}
                      edges={snapshot.edges}
                      vehicles={snapshot.vehicles}
                      selectedZoneId={selectedZoneId}
                      onSelectZone={setSelectedZoneId}
                      onSyncWeather={handleSyncWeather}
                      onAdvanceTick={handleAdvanceTick}
                      busy={busy}
                    />
                  </div>
                </section>
              )}
              {activePage === 'dispatch' && (
                <section className="page-view dispatch-page" aria-labelledby="dispatch-page-heading">
                  <PageHeading id="dispatch-page-heading" eyebrow="Triage · Inventory · Routing · Coordinator" title="Relief dispatch" description="Describe the need in plain language. The swarm will clarify missing details, reserve stock safely, and find a hazard-aware route." />
                  <div className="dispatch-page-layout">
                    <AssistantPanel
                      zones={snapshot.zones}
                      selectedZoneId={selectedZoneId}
                      orders={snapshot.orders}
                      quickDraft={quickDraft}
                      executionMode={executionMode}
                      onToggleExecutionMode={setExecutionMode}
                      busy={busy}
                      onSubmitOrder={handleSubmitOrder}
                      onApproveOrder={(id) => handleOrderLifecycle(id, 'approve')}
                      onRejectOrder={(id) => handleOrderLifecycle(id, 'reject')}
                      onCancelOrder={(id) => handleOrderLifecycle(id, 'cancel')}
                    />
                    <aside className="dispatch-context-column" aria-label="Dispatch context and order history">
                      <NetworkMapPreview
                        compact
                        anchorRegion={snapshot.anchorRegion}
                        zones={snapshot.zones}
                        edges={snapshot.edges}
                        vehicles={snapshot.vehicles}
                        selectedZoneId={selectedZoneId}
                        highContrast={highContrast}
                        onSelectZone={setSelectedZoneId}
                        onOpenMap={() => navigateToPage('map')}
                      />
                      <section className="card dispatch-guide" aria-labelledby="dispatch-guide-heading">
                        <span className="section-kicker">Transparent decisions</span>
                        <h2 id="dispatch-guide-heading">How a request is handled</h2>
                        <ol><li><strong>Triage</strong><span>Scores urgency and asks for missing essentials.</span></li><li><strong>Inventory</strong><span>Checks operational depots and protects reserve floors.</span></li><li><strong>Routing</strong><span>Matches a capable vehicle to safe, open corridors.</span></li><li><strong>Coordinator</strong><span>Confirms allocations, route safety, and navigation.</span></li></ol>
                        <button type="button" className="btn btn-sm" onClick={() => navigateToPage('map')}><MapPinned size={14} aria-hidden="true" /> Choose a zone on the map</button>
                      </section>
                      <section className="card order-history" aria-labelledby="order-history-heading">
                        <div className="panel-heading"><div><span className="section-kicker">Request register</span><h2 id="order-history-heading">All relief orders <small>{snapshot.orders.length}</small></h2></div><ClipboardList size={18} aria-hidden="true" /></div>
                        {snapshot.orders.length > 0 ? <ul>{snapshot.orders.map((order) => <li key={order.id}><div><strong>{order.targetZoneName}</strong><small>{order.urgency} · {order.items.length} supply line{order.items.length === 1 ? '' : 's'}</small></div><span className={'badge ' + (order.status === 'DISPATCHED' || order.status === 'DELIVERED' ? 'badge-clear' : order.status === 'NEEDS_CLARIFICATION' ? 'badge-caution' : order.status === 'PARTIAL_DISPATCH' ? 'badge-hazard' : 'badge-closed')}>{order.status.replaceAll('_', ' ')}</span></li>)}</ul> : <p className="empty-state">No orders have been raised in this session.</p>}
                      </section>
                    </aside>
                  </div>
                </section>
              )}
              {activePage === 'stories' && (
                <section className="page-view stories-page" aria-labelledby="stories-page-heading">
                  <PageHeading id="stories-page-heading" eyebrow="Practice the response" title="Relief stories and hazard simulations" description="Run a guided disaster scenario, inject a changing hazard, or advance time to observe fleet and weather updates." />
                  <NetworkMapPreview
                    anchorRegion={snapshot.anchorRegion}
                    zones={snapshot.zones}
                    edges={snapshot.edges}
                    vehicles={snapshot.vehicles}
                    selectedZoneId={selectedZoneId}
                    highContrast={highContrast}
                    onSelectZone={setSelectedZoneId}
                    onOpenMap={() => navigateToPage('map')}
                  />
                  <StoriesBar stories={snapshot.stories} busy={busy} onRunStory={handleRunStory} onInjectScenario={handleInjectScenario} onAdvanceTick={handleAdvanceTick} onSyncWeather={handleSyncWeather} />
                  <section className="card scenario-guidance" aria-labelledby="scenario-guidance-heading">
                    <div className="panel-heading"><div><span className="section-kicker">Safe demonstration</span><h2 id="scenario-guidance-heading">What changes when a hazard is injected?</h2></div><AlertTriangle size={18} aria-hidden="true" /></div>
                    <p>Weather and road conditions are recalculated against the network. The routing agent flags affected convoys and searches for a safe detour; inventory remains protected by depot reserve rules.</p>
                    <button type="button" className="text-button" onClick={() => navigateToPage('map')}>Watch the network change on the map <ArrowUpRight size={14} aria-hidden="true" /></button>
                  </section>
                </section>
              )}
              {activePage === 'operations' && (
                <section className="page-view operations-page" aria-labelledby="operations-page-heading">
                  <PageHeading id="operations-page-heading" eyebrow="Fleet · Suppliers · Approvals · Audit · AI" title="Command operations" description="Inspect agent handoffs, approve or cancel missions, audit actions, monitor fleet and depots, and probe live AI failover." />
                  <NetworkMapPreview
                    anchorRegion={snapshot.anchorRegion}
                    zones={snapshot.zones}
                    edges={snapshot.edges}
                    vehicles={snapshot.vehicles}
                    selectedZoneId={selectedZoneId}
                    highContrast={highContrast}
                    onSelectZone={setSelectedZoneId}
                    onOpenMap={() => navigateToPage('map')}
                  />
                  <FleetDepotPanel
                    events={snapshot.agentEvents}
                    vehicles={snapshot.vehicles}
                    depots={snapshot.depots}
                    zones={snapshot.zones}
                    orders={snapshot.orders}
                    auditLogs={snapshot.auditLogs ?? []}
                    providers={snapshot.providers}
                    initialTab={operationsTab}
                    busy={busy}
                    onApproveOrder={(id) => handleOrderLifecycle(id, 'approve')}
                    onRejectOrder={(id) => handleOrderLifecycle(id, 'reject')}
                    onCancelOrder={(id) => handleOrderLifecycle(id, 'cancel')}
                    onTestRotation={handleTestRotation}
                  />
                </section>
              )}
            </>
          )}
        </main>
      </div>
      <RagCopilotWidget
        currentPage={activePage}
        activeRegionName={snapshot?.anchorRegion.name}
        closedCount={closedEdgesCount}
        pendingApprovalCount={snapshot?.orders.filter((o) => o.status === 'PENDING_APPROVAL').length ?? 0}
        onNavigatePage={(page) => navigateToPage(page)}
      />
    </div>
  );
}
