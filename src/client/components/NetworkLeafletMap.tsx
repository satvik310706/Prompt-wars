import { useEffect, useMemo, useRef, useState } from 'react';
import type { LayerGroup, Map as LeafletMap } from 'leaflet';
import type { AnchorRegion, RoadEdge, RoadStatus, Vehicle, Zone } from '../../shared/types';

interface NetworkLeafletMapProps {
  anchorRegion: AnchorRegion;
  baseTileUrl: string;
  referenceTileUrl: string;
  zones: Zone[];
  edges: RoadEdge[];
  vehicles: Vehicle[];
  selectedZoneId: string;
  highContrast: boolean;
  onSelectZone: (zoneId: string) => void;
  compact?: boolean;
}

function routeColor(status: RoadStatus, highlighted: boolean): string {
  if (highlighted) return '#397f72';
  if (status === 'CLOSED') return '#a1484c';
  if (status === 'HAZARD') return '#9a573d';
  if (status === 'CAUTION') return '#927336';
  return '#52795f';
}

function statusName(status: RoadStatus): string {
  return status.toLowerCase();
}

function zoneLabelPlacement(zoneId: string): string {
  switch (zoneId) {
    case 'zone-inland':
    case 'zone-hub-kkd': return 'right';
    case 'zone-highlands':
    case 'zone-eastcamp': return 'top';
    case 'zone-riverbend':
    case 'zone-harbor':
    case 'zone-hopeisland': return 'left';
    default:
      return 'right';
  }
}

function escapeMarkup(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character);
}

function zoneSymbol(zone: Zone): string {
  if (zone.kind === 'depot') return 'D';
  if (zone.kind === 'clinic') return '+';
  if (zone.kind === 'outpost') return 'O';
  return 'S';
}

function routePointAtProgress(
  leaflet: typeof import('leaflet'),
  map: LeafletMap,
  points: Array<{ lat: number; lng: number }>,
  progress: number
) {
  const lengths = points.slice(1).map((point, index) => map.distance(points[index]!, point));
  const total = lengths.reduce((sum, length) => sum + length, 0) || 1;
  let remaining = total * progress;
  let segmentIndex = lengths.length - 1;

  for (let index = 0; index < lengths.length; index += 1) {
    if (remaining <= lengths[index]! || index === lengths.length - 1) {
      segmentIndex = index;
      break;
    }
    remaining -= lengths[index]!;
  }

  const start = points[segmentIndex]!;
  const end = points[segmentIndex + 1]!;
  const fraction = Math.min(1, remaining / (lengths[segmentIndex] || 1));
  const position = {
    lat: start.lat + (end.lat - start.lat) * fraction,
    lng: start.lng + (end.lng - start.lng) * fraction,
  };
  const fromPixel = map.latLngToContainerPoint(leaflet.latLng(start.lat, start.lng));
  const toPixel = map.latLngToContainerPoint(leaflet.latLng(end.lat, end.lng));
  const bearing = Math.atan2(toPixel.y - fromPixel.y, toPixel.x - fromPixel.x) * (180 / Math.PI);
  return { position, bearing };
}

function drawNetworkOverlays(
  leaflet: typeof import('leaflet'),
  map: LeafletMap,
  overlay: LayerGroup,
  zones: Zone[],
  edges: RoadEdge[],
  vehicles: Vehicle[],
  selectedZoneId: string,
  onSelectZone: (zoneId: string) => void
): () => void {
  overlay.clearLayers();
  const zonesById = new Map(zones.map((zone) => [zone.id, zone]));
  const activeRouteEdgeIds = new Set(vehicles.flatMap((vehicle) => vehicle.activeRouteEdgeIds));
  const hasActiveConvoy = vehicles.some((vehicle) => vehicle.status !== 'IDLE');
  const previewEdge = hasActiveConvoy ? undefined : edges.find((edge) =>
    edge.status === 'CLEAR' && (edge.fromZoneId === selectedZoneId || edge.toZoneId === selectedZoneId)
  ) ?? edges.find((edge) => edge.status === 'CLEAR');
  const animationFrames = new Set<number>();
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  for (const edge of edges) {
    const from = zonesById.get(edge.fromZoneId);
    const to = zonesById.get(edge.toZoneId);
    if (!from || !to) continue;

    const active = activeRouteEdgeIds.has(edge.id) && edge.status !== 'CLOSED';
    const preview = previewEdge?.id === edge.id;
    const highlighted = active || preview;
    const positions: [number, number][] = [
      [from.position.lat, from.position.lng],
      [to.position.lat, to.position.lng],
    ];
    if (active) {
      leaflet.polyline(positions, {
        className: 'aegis-route-glow',
        color: '#397f72',
        weight: 8,
        opacity: 0.12,
        interactive: false,
      }).addTo(overlay);
    }
    leaflet.polyline(positions, {
      className: 'aegis-route-link' + (active ? ' is-active' : '') + (preview ? ' is-preview' : '') + (edge.terrain === 'air_corridor' ? ' is-air' : ''),
      color: routeColor(edge.status, highlighted),
      weight: highlighted ? 3.5 : 2.5,
      opacity: edge.status === 'CLOSED' ? 0.78 : 0.76,
      dashArray: edge.status === 'CLOSED' ? '7 8' : edge.status !== 'CLEAR' || edge.terrain === 'air_corridor' ? '10 7' : undefined,
      lineCap: 'round',
      lineJoin: 'round',
    })
      .bindTooltip(`${edge.name} · ${edge.status} · ${edge.distanceKm} km`, { sticky: true, className: 'aegis-map-tooltip' })
      .addTo(overlay);
  }

  for (const zone of zones) {
    const selected = zone.id === selectedZoneId;
    const marker = leaflet.marker([zone.position.lat, zone.position.lng], {
      icon: leaflet.divIcon({
        className: 'aegis-map-icon aegis-zone-icon is-' + statusName(zone.weather.severity) + (selected ? ' is-selected' : '') + ' label-' + zoneLabelPlacement(zone.id),
        html: `<span class="aegis-zone-pin" aria-hidden="true"><span class="aegis-zone-halo"></span><span class="aegis-zone-core"><span class="aegis-zone-symbol">${zoneSymbol(zone)}</span></span><span class="aegis-zone-label">${escapeMarkup(zone.name)}</span></span>`,
        iconSize: [42, 42],
        iconAnchor: [21, 21],
      }),
      title: `Select ${zone.name} · ${zone.weather.severity}`,
      keyboard: true,
      riseOnHover: true,
      zIndexOffset: selected ? 900 : 300,
    }).addTo(overlay);

    const element = marker.getElement();
    element?.setAttribute('role', 'button');
    element?.setAttribute('aria-label', `Select ${zone.name}, ${zone.weather.severity.toLowerCase()}, flood depth ${zone.weather.floodDepthCm} centimeters`);
    element?.setAttribute('aria-pressed', String(selected));
    marker.on('click', () => onSelectZone(zone.id));
  }

  const standbyByZone = new Map<string, Vehicle[]>();
  for (const vehicle of vehicles) {
    if (vehicle.status !== 'IDLE') continue;
    const group = standbyByZone.get(vehicle.currentZoneId) ?? [];
    group.push(vehicle);
    standbyByZone.set(vehicle.currentZoneId, group);
  }
  for (const [zoneId, fleet] of standbyByZone) {
    const zone = zonesById.get(zoneId);
    if (!zone) continue;
    const count = fleet.length;
    const marker = leaflet.marker([zone.position.lat + 0.0006, zone.position.lng + 0.001], {
      icon: leaflet.divIcon({
        className: 'aegis-map-icon aegis-fleet-icon',
        html: `<span class="aegis-fleet-pin" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 7.5h11v9H3zM14 10h4l3 3v3h-7zM7 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM18 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"/></svg>${count > 1 ? `<b>${count}</b>` : ''}</span>`,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      }),
      title: `${count} fleet unit${count === 1 ? '' : 's'} standing by at ${zone.name}`,
      keyboard: false,
      interactive: false,
      zIndexOffset: 650,
    }).addTo(overlay);
    marker.getElement()?.setAttribute('aria-hidden', 'true');
  }

  for (const vehicle of vehicles) {
    if (vehicle.status === 'IDLE') continue;
    const currentRouteIndex = vehicle.activeRouteZoneIds.indexOf(vehicle.currentZoneId);
    let nextZoneIds = currentRouteIndex >= 0
      ? vehicle.activeRouteZoneIds.slice(currentRouteIndex + 1)
      : vehicle.activeRouteZoneIds;
    if (nextZoneIds.length === 0) nextZoneIds = vehicle.activeRouteZoneIds.filter((zoneId) => zoneId !== vehicle.currentZoneId);
    const routePoints = [
      { lat: vehicle.position.lat, lng: vehicle.position.lng },
      ...nextZoneIds.map((zoneId) => zonesById.get(zoneId)).filter((zone): zone is Zone => Boolean(zone)).map((zone) => ({ lat: zone.position.lat, lng: zone.position.lng })),
    ];
    if (routePoints.length < 2) continue;

    const initial = routePointAtProgress(leaflet, map, routePoints, reducedMotion ? 0.5 : 0);
    const arrow = leaflet.marker([initial.position.lat, initial.position.lng], {
      icon: leaflet.divIcon({
        className: `aegis-map-icon aegis-convoy-icon is-${vehicle.status.toLowerCase()}`,
        html: `<span class="aegis-convoy-glyph" style="--arrow-bearing:${initial.bearing}deg" aria-hidden="true"><svg viewBox="0 0 28 28"><path d="M4 14h17M14 6l8 8-8 8"/></svg></span><span class="aegis-convoy-callout">${escapeMarkup(vehicle.callsign)}</span>`,
        iconSize: [46, 46],
        iconAnchor: [23, 23],
      }),
      title: `${vehicle.callsign} moving · ${vehicle.remainingMinutes} minutes remaining`,
      keyboard: false,
      interactive: false,
      zIndexOffset: 1500,
    }).addTo(overlay);
    arrow.getElement()?.setAttribute('aria-hidden', 'true');
    if (reducedMotion) continue;

    let startTime: number | null = null;
    const duration = Math.max(2200, Math.min(6500, vehicle.remainingMinutes * 240));
    let frameId = 0;
    const animate = (timestamp: number) => {
      animationFrames.delete(frameId);
      startTime ??= timestamp;
      const progress = Math.min(1, (timestamp - startTime) / duration);
      const point = routePointAtProgress(leaflet, map, routePoints, progress);
      arrow.setLatLng([point.position.lat, point.position.lng]);
      arrow.getElement()?.querySelector<HTMLElement>('.aegis-convoy-glyph')?.style.setProperty('--arrow-bearing', `${point.bearing}deg`);
      if (progress < 1) {
        frameId = window.requestAnimationFrame(animate);
        animationFrames.add(frameId);
      }
    };
    frameId = window.requestAnimationFrame(animate);
    animationFrames.add(frameId);
  }

  if (previewEdge) {
    const from = zonesById.get(previewEdge.fromZoneId);
    const to = zonesById.get(previewEdge.toZoneId);
    if (from && to) {
      const points = [
        { lat: from.position.lat, lng: from.position.lng },
        { lat: to.position.lat, lng: to.position.lng },
      ];
      const initial = routePointAtProgress(leaflet, map, points, 0);
      const arrow = leaflet.marker([initial.position.lat, initial.position.lng], {
        icon: leaflet.divIcon({
          className: 'aegis-map-icon aegis-convoy-icon is-preview',
          html: '<span class="aegis-convoy-glyph" style="--arrow-bearing:' + initial.bearing + 'deg" aria-hidden="true"><svg viewBox="0 0 28 28"><path d="M4 14h17M14 6l8 8-8 8"/></svg></span>',
          iconSize: [38, 38],
          iconAnchor: [19, 19],
        }),
        title: 'Illustrative route direction · no active convoy',
        keyboard: false,
        interactive: false,
        zIndexOffset: 1200,
      }).addTo(overlay);
      arrow.getElement()?.setAttribute('aria-hidden', 'true');

      if (!reducedMotion) {
        let startTime: number | null = null;
        let frameId = 0;
        const duration = 4200;
        const animatePreview = (timestamp: number) => {
          animationFrames.delete(frameId);
          startTime ??= timestamp;
          const phase = ((timestamp - startTime) % duration) / duration;
          const reverse = phase >= 0.5;
          const progress = reverse ? 1 - (phase - 0.5) * 2 : phase * 2;
          const point = routePointAtProgress(leaflet, map, points, progress);
          const bearing = point.bearing + (reverse ? 180 : 0);
          arrow.setLatLng([point.position.lat, point.position.lng]);
          arrow.getElement()?.querySelector<HTMLElement>('.aegis-convoy-glyph')?.style.setProperty('--arrow-bearing', bearing + 'deg');
          frameId = window.requestAnimationFrame(animatePreview);
          animationFrames.add(frameId);
        };
        frameId = window.requestAnimationFrame(animatePreview);
        animationFrames.add(frameId);
      }
    }
  }

  return () => animationFrames.forEach((frame) => window.cancelAnimationFrame(frame));
}

export function NetworkLeafletMap({
  anchorRegion,
  baseTileUrl,
  referenceTileUrl,
  zones,
  edges,
  vehicles,
  selectedZoneId,
  highContrast,
  onSelectZone,
  compact = false,
}: NetworkLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const overlayRef = useRef<LayerGroup | null>(null);
  const leafletRef = useRef<typeof import('leaflet') | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [tileNotice, setTileNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    let cancelled = false;
    let resizeFrame = 0;
    let observer: ResizeObserver | undefined;
    let resizeHandler: (() => void) | undefined;
    const container = containerRef.current;
    setMapReady(false);

    void import('leaflet').then((leaflet) => {
      if (cancelled || !container) return;
      leafletRef.current = leaflet;
      const map = leaflet.map(container, {
        zoomControl: false,
        attributionControl: true,
        scrollWheelZoom: false,
        zoomSnap: 0.5,
        minZoom: 4,
        maxZoom: 16,
      }).setView([0, 0], compact ? 7 : 8);
      leaflet.control.zoom({ position: 'topright' }).addTo(map);
      mapRef.current = map;

      const baseLayer = leaflet.tileLayer(baseTileUrl, {
          attribution: 'Tiles &copy; Esri &mdash; HERE, Garmin, OpenStreetMap contributors',
          maxZoom: 16,
          className: 'aegis-basemap-tiles',
        });
      baseLayer.on('tileerror', () => {
        if (!cancelled) setTileNotice('Basemap tiles are unavailable; the interactive relief overlay is still active.');
      });
      baseLayer.on('load', () => {
        if (!cancelled) setTileNotice(null);
      });
      baseLayer.addTo(map);
      leaflet.tileLayer(referenceTileUrl, { maxZoom: 16, className: 'aegis-basemap-labels' }).addTo(map);
      overlayRef.current = leaflet.layerGroup().addTo(map);
      mapRef.current = map;
      setMapReady(true);

      const resizeMap = () => map.invalidateSize({ pan: false });
      resizeFrame = window.requestAnimationFrame(resizeMap);
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(resizeMap);
        observer.observe(container);
      } else {
        resizeHandler = resizeMap;
        window.addEventListener('resize', resizeMap);
      }
    }).catch(() => {
      if (!cancelled) setTileNotice('The geographic map could not start; try reloading this workspace.');
    });

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (resizeHandler) window.removeEventListener('resize', resizeHandler);
      window.cancelAnimationFrame(resizeFrame);
      mapRef.current?.remove();
      mapRef.current = null;
      overlayRef.current = null;
      leafletRef.current = null;
    };
  }, [baseTileUrl, compact, referenceTileUrl]);

  const zonePositions = useMemo(
    () => zones.map((zone) => [zone.position.lat, zone.position.lng] as [number, number]),
    [zones.map((zone) => `${zone.id}:${zone.position.lat.toFixed(4)}:${zone.position.lng.toFixed(4)}`).join('|')]
  );
  useEffect(() => {
    const leaflet = leafletRef.current;
    const map = mapRef.current;
    if (!mapReady || !leaflet || !map || zonePositions.length === 0) return;
    const bounds = leaflet.latLngBounds(zonePositions);
    bounds.extend([anchorRegion.lat, anchorRegion.lng]);
    map.fitBounds(bounds.pad(compact ? 0.34 : 0.28), { maxZoom: compact ? 10 : 11, animate: false });
  }, [anchorRegion.lat, anchorRegion.lng, compact, mapReady, zonePositions]);

  useEffect(() => {
    const leaflet = leafletRef.current;
    const map = mapRef.current;
    const overlay = overlayRef.current;
    if (!mapReady || !leaflet || !map || !overlay) return;
    return drawNetworkOverlays(leaflet, map, overlay, zones, edges, vehicles, selectedZoneId, onSelectZone);
  }, [edges, highContrast, mapReady, onSelectZone, selectedZoneId, vehicles, zones]);

  return (
    <div className={`aegis-leaflet-map ${compact ? 'is-compact' : ''} ${highContrast ? 'is-high-contrast' : ''}`}>
      <div ref={containerRef} className="leaflet-container-wrap" role="region" aria-label="Interactive Esri geographic map with selectable relief zones, hazard-aware corridors, and fleet positions" />
      <div className="leaflet-map-live-chip" aria-hidden="true"><i /> RELIEF NETWORK <span>{vehicles.some((vehicle) => vehicle.status !== 'IDLE') ? 'CONVOY MOVING' : 'ROUTE PREVIEW'}</span></div>
      {tileNotice && <p className="map-notice leaflet-map-notice" role="status">{tileNotice}</p>}
      <div className="leaflet-map-depth-glow" aria-hidden="true" />
    </div>
  );
}
