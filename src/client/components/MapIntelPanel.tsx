import { AlertTriangle, CloudRain, MapPinned, StepForward, Truck } from 'lucide-react';
import { RoadEdge, RoadStatus, Vehicle, Zone } from '../../shared/types';

interface MapIntelPanelProps {
  zones: Zone[];
  edges: RoadEdge[];
  vehicles: Vehicle[];
  selectedZoneId: string;
  onSelectZone: (zoneId: string) => void;
  onSyncWeather: () => void;
  onAdvanceTick: () => void;
  busy: boolean;
}

/**
 * Sidebar intelligence panel for the Map & Corridors view showing live weather controls,
 * zone severity watch, corridor status list, and fleet GPS positions.
 */
export function MapIntelPanel({
  zones,
  edges,
  vehicles,
  selectedZoneId,
  onSelectZone,
  onSyncWeather,
  onAdvanceTick,
  busy,
}: MapIntelPanelProps) {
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
