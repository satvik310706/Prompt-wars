import { useEffect, useState, type KeyboardEvent } from 'react';
import type { RoadEdge, Vehicle, Zone } from '../../shared/types';

interface TacticalVectorMapProps {
  anchorName: string;
  highContrast: boolean;
  zones: Zone[];
  edges: RoadEdge[];
  vehicles: Vehicle[];
  selectedZoneId: string;
  onSelectZone: (zoneId: string) => void;
}

function routePath(edge: RoadEdge, zonesById: Map<string, Zone>): string | null {
  const from = zonesById.get(edge.fromZoneId);
  const to = zonesById.get(edge.toZoneId);
  if (!from || !to) return null;
  const startX = 104 + from.position.x * 1.08;
  const startY = 86 + from.position.y * 0.88;
  const endX = 104 + to.position.x * 1.08;
  const endY = 86 + to.position.y * 0.88;
  return 'M ' + startX + ' ' + startY + ' L ' + endX + ' ' + endY;
}

type ZoneLabelSide = 'top' | 'right' | 'bottom' | 'left';

function zoneLabelSide(zoneId: string): ZoneLabelSide {
  switch (zoneId) {
    case 'zone-inland': return 'top';
    case 'zone-highlands': return 'bottom';
    case 'zone-hub-kkd': return 'right';
    case 'zone-harbor': return 'left';
    case 'zone-riverbend': return 'left';
    case 'zone-eastcamp': return 'top';
    case 'zone-hopeisland': return 'left';
    default: return 'bottom';
  }
}

function zoneColor(zone: Zone): string {
  switch (zone.weather.severity) {
    case 'CAUTION': return '#98783e';
    case 'HAZARD': return '#99573e';
    case 'CLOSED': return '#98464c';
    default: return '#4f765d';
  }
}

function routeColor(status: RoadEdge['status'], highlighted: boolean): string {
  if (highlighted) return '#397f72';
  switch (status) {
    case 'CAUTION': return '#927336';
    case 'HAZARD': return '#9a573d';
    case 'CLOSED': return '#a1484c';
    default: return '#52795f';
  }
}

function statusClass(zone: Zone): string {
  return 'status-' + zone.weather.severity.toLowerCase();
}

function symbol(zone: Zone): string {
  if (zone.kind === 'depot') return 'D';
  if (zone.kind === 'clinic') return '+';
  if (zone.kind === 'outpost') return 'O';
  return 'S';
}

function handleZoneKeyDown(event: KeyboardEvent<SVGGElement>, zoneId: string, onSelectZone: (id: string) => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    onSelectZone(zoneId);
  }
}

export function TacticalVectorMap({
  anchorName,
  highContrast,
  zones,
  edges,
  vehicles,
  selectedZoneId,
  onSelectZone,
}: TacticalVectorMapProps) {
  const [reducedMotion, setReducedMotion] = useState(false);
  const [hoveredZoneId, setHoveredZoneId] = useState<string | null>(null);
  const zonesById = new Map(zones.map((zone) => [zone.id, zone]));
  const activeVehicles = vehicles.filter((vehicle) => vehicle.status !== 'IDLE');
  const activeEdgeIds = new Set(activeVehicles.flatMap((vehicle) => vehicle.activeRouteEdgeIds));
  const demoEdge = activeVehicles.length === 0
    ? edges.find((edge) => edge.status === 'CLEAR' && (edge.fromZoneId === selectedZoneId || edge.toZoneId === selectedZoneId))
      ?? edges.find((edge) => edge.status === 'CLEAR')
    : undefined;

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updateMotionPreference = () => setReducedMotion(media.matches);
    updateMotionPreference();
    media.addEventListener?.('change', updateMotionPreference);
    return () => media.removeEventListener?.('change', updateMotionPreference);
  }, []);

  return (
    <div className={'tactical-map-stage' + (highContrast ? ' is-high-contrast' : '')}>
      <div className="tactical-map-context">
        <div>{anchorName}</div>
        <div>{zones.length} monitored locations · corridor status</div>
      </div>
      {demoEdge && <span className="tactical-route-preview-label"><i aria-hidden="true" /> ROUTE FLOW PREVIEW · ILLUSTRATIVE</span>}
      <svg
        className="tactical-vector-map"
        viewBox="0 0 1200 620"
        role="group"
        aria-label="Interactive tactical vector map with selectable relief zones and hazard-aware corridors"
      >
        <defs>
          <linearGradient id="tactical-land" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f3f1e9" />
            <stop offset="100%" stopColor="#e7e8df" />
          </linearGradient>
          <linearGradient id="tactical-water" x1="0" y1="0" x2="0.9" y2="1">
            <stop offset="0%" stopColor="#c6dfdc" />
            <stop offset="100%" stopColor="#a9d0cf" />
          </linearGradient>
          <linearGradient id="tactical-pin" x1="0" y1="0" x2="0.8" y2="1">
            <stop offset="0%" stopColor="#367d6a" />
            <stop offset="100%" stopColor="#164c4b" />
          </linearGradient>
          <pattern id="tactical-grid" width="44" height="44" patternTransform="rotate(-8)" patternUnits="userSpaceOnUse">
            <path d="M 44 0 L 0 0 0 44" fill="none" stroke="#3a665b" strokeOpacity="0.075" strokeWidth="1" />
          </pattern>
          <filter id="tactical-shadow" x="-80%" y="-80%" width="260%" height="280%">
            <feDropShadow dx="0" dy="5" stdDeviation="5" floodColor="#122d2c" floodOpacity="0.28" />
          </filter>
          <marker id="tactical-arrow" markerWidth="8" markerHeight="8" refX="6.2" refY="4" orient="auto">
            <path d="M 0 0 L 8 4 L 0 8 z" fill="#52795f" />
          </marker>
        </defs>
        <rect width="1200" height="620" rx="20" fill="url(#tactical-land)" />
        <path d="M0 0h1200v620H0z" fill="url(#tactical-grid)" />
        <path d="M0 425 C185 395 315 451 452 446 C607 440 690 496 837 478 C1006 457 1082 461 1200 437 V620 H0Z" fill="url(#tactical-water)" />
        <path d="M0 425 C185 395 315 451 452 446 C607 440 690 496 837 478 C1006 457 1082 461 1200 437" fill="none" stroke="#8bbfba" strokeWidth="3" strokeOpacity="0.78" />
        <path d="M18 105 C230 70 350 130 526 98 S850 76 1180 121" fill="none" stroke="#b8b9ad" strokeDasharray="2 10" strokeWidth="1.5" />
        <path d="M30 176 C212 144 378 192 572 160 S902 146 1170 184" fill="none" stroke="#c3c2b8" strokeDasharray="2 11" strokeWidth="1.2" />
        {edges.map((edge) => {
          const path = routePath(edge, zonesById);
          if (!path) return null;
          const isActive = activeEdgeIds.has(edge.id) && edge.status !== 'CLOSED';
          const isDemo = demoEdge?.id === edge.id;
          return (
            <g key={edge.id} className={'tactical-route-group status-' + edge.status.toLowerCase() + (isActive ? ' is-active' : '') + (isDemo ? ' is-demo' : '')}>
              <path className="tactical-route-hit-area" d={path} fill="none" stroke="transparent" strokeWidth="18" />
              <path
                id={'tactical-path-' + edge.id}
                className="tactical-route-line"
                d={path}
                fill="none"
                stroke={routeColor(edge.status, isActive || isDemo)}
                strokeWidth={isActive || isDemo ? 4 : 3}
                strokeDasharray={isActive || isDemo ? '8 9' : edge.status === 'CLOSED' ? '4 8' : edge.status === 'HAZARD' ? '6 8' : edge.status === 'CAUTION' ? '11 8' : undefined}
                strokeLinecap="round"
                markerEnd="url(#tactical-arrow)"
              />
              <title>{edge.name + ' · ' + edge.status + ' · ' + edge.distanceKm + ' km'}</title>
            </g>
          );
        })}

        {demoEdge && routePath(demoEdge, zonesById) && (
          <g className="tactical-flow-marker" aria-hidden="true">
            <circle r="8" fill="#f7f8f2" stroke="#397f72" strokeWidth="3" />
            {!reducedMotion && (
              <animateMotion dur="3.8s" repeatCount="indefinite" rotate="auto">
                <mpath href={'#tactical-path-' + demoEdge.id} />
              </animateMotion>
            )}
          </g>
        )}

        {activeVehicles.map((vehicle) => {
          const currentIndex = vehicle.activeRouteZoneIds.indexOf(vehicle.currentZoneId);
          const nextIds = currentIndex >= 0
            ? vehicle.activeRouteZoneIds.slice(currentIndex + 1)
            : vehicle.activeRouteZoneIds;
          const startX = 104 + vehicle.position.x * 1.08;
          const startY = 86 + vehicle.position.y * 0.88;
          const routeD = ['M ' + startX + ' ' + startY, ...nextIds.map((id) => zonesById.get(id)).filter((zone): zone is Zone => Boolean(zone)).map((zone) => 'L ' + (104 + zone.position.x * 1.08) + ' ' + (86 + zone.position.y * 0.88))].join(' ');
          if (nextIds.length === 0) return null;
          return (
            <g key={vehicle.id} className="tactical-convoy" aria-hidden="true">
              <path id={'tactical-convoy-path-' + vehicle.id} d={routeD} />
              <g className="tactical-convoy-marker">
                <circle r="12" fill="#397f72" stroke="#fff" strokeWidth="2.5" />
                <path d="M-5 0h10M2 -4l4 4-4 4" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                {!reducedMotion && (
                  <animateMotion dur={Math.max(8, vehicle.remainingMinutes) + 's'} fill="freeze" rotate="auto">
                    <mpath href={'#tactical-convoy-path-' + vehicle.id} />
                  </animateMotion>
                )}
              </g>
            </g>
          );
        })}

        {zones.map((zone) => {
          const x = 104 + zone.position.x * 1.08;
          const y = 86 + zone.position.y * 0.88;
          return (
            <g
              key={zone.id}
              className={'tactical-zone ' + statusClass(zone) + (zone.id === selectedZoneId ? ' is-selected' : '')}
              transform={'translate(' + x + ' ' + y + ')'}
              role="button"
              tabIndex={0}
              aria-label={'Select ' + zone.name + ', ' + zone.weather.severity.toLowerCase() + ', flood depth ' + zone.weather.floodDepthCm + ' centimeters'}
              aria-pressed={zone.id === selectedZoneId}
              onClick={() => onSelectZone(zone.id)}
              onKeyDown={(event) => handleZoneKeyDown(event, zone.id, onSelectZone)}
              onMouseEnter={() => setHoveredZoneId(zone.id)}
              onMouseLeave={() => setHoveredZoneId(null)}
              onFocus={() => setHoveredZoneId(zone.id)}
              onBlur={() => setHoveredZoneId(null)}
            >
              <circle className="tactical-zone-shadow" cy="5" r="27" fill="rgba(24, 40, 34, 0.2)" />
              <circle className="tactical-zone-ring" r="25" fill="rgba(255, 255, 255, 0.2)" stroke={zoneColor(zone)} strokeWidth="2" strokeDasharray="4 5" />
              <circle className="tactical-zone-core" r="19" fill={zoneColor(zone)} stroke="#fff" strokeWidth="2.5" />
              <text className="tactical-zone-symbol" y="5" fill="#fff" fontSize="14" fontWeight="900" textAnchor="middle">{symbol(zone)}</text>
            </g>
          );
        })}

        <g className="tactical-scale" aria-hidden="true">
          <path d="M40 575h96m-96 0v-6m96 6v-6" />
          <text x="40" y="594">REGIONAL RESPONSE NETWORK</text>
        </g>
      </svg>
      {zones.map((zone) => {
        const x = 104 + zone.position.x * 1.08;
        const y = 86 + zone.position.y * 0.88;
        const visibleZoneId = hoveredZoneId ?? selectedZoneId;
        const visible = zone.id === visibleZoneId;
        return (
          <div
            key={zone.id}
            className={'tactical-zone-label side-' + zoneLabelSide(zone.id) + (visible ? ' is-visible' : '')}
            style={{ left: `${(x / 12).toFixed(2)}%`, top: `${(y / 6.2).toFixed(2)}%` }}
            aria-hidden="true"
          >
            {zone.name}
          </div>
        );
      })}
    </div>
  );
}
