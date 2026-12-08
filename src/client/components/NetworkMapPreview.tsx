import { ArrowUpRight, MapPinned } from 'lucide-react';
import type { AnchorRegion, RoadEdge, Vehicle, Zone } from '../../shared/types';
import { ESRI_BASE_TILE_URL, ESRI_REFERENCE_TILE_URL } from './DisasterMap';
import { NetworkLeafletMap } from './NetworkLeafletMap';

interface NetworkMapPreviewProps {
  anchorRegion: AnchorRegion;
  zones: Zone[];
  edges: RoadEdge[];
  vehicles: Vehicle[];
  selectedZoneId: string;
  highContrast: boolean;
  onSelectZone: (zoneId: string) => void;
  onOpenMap: () => void;
  compact?: boolean;
}

function statusClass(status: Zone['weather']['severity']): string {
  switch (status) {
    case 'CLEAR': return 'badge badge-clear';
    case 'CAUTION': return 'badge badge-caution';
    case 'HAZARD': return 'badge badge-hazard';
    case 'CLOSED': return 'badge badge-closed';
  }
}

export function NetworkMapPreview({
  anchorRegion,
  zones,
  edges,
  vehicles,
  selectedZoneId,
  highContrast,
  onSelectZone,
  onOpenMap,
  compact = false,
}: NetworkMapPreviewProps) {
  const selectedZone = zones.find((zone) => zone.id === selectedZoneId) ?? zones[0];
  const movingCount = vehicles.filter((vehicle) => vehicle.status !== 'IDLE').length;

  return (
    <section className={`card network-map-preview ${compact ? 'is-compact' : ''}`} aria-labelledby="network-map-preview-heading">
      <div className="network-map-preview-heading">
        <div>
          <span className="section-kicker">Shared live picture · {movingCount ? `${movingCount} convoy${movingCount === 1 ? '' : 's'} moving` : 'fleet standing by'}</span>
          <h2 id="network-map-preview-heading">Network map</h2>
        </div>
        <button type="button" className="text-button network-map-open" onClick={onOpenMap}>
          Open full map <ArrowUpRight size={14} aria-hidden="true" />
        </button>
      </div>

      <NetworkLeafletMap
        anchorRegion={anchorRegion}
        baseTileUrl={ESRI_BASE_TILE_URL}
        referenceTileUrl={ESRI_REFERENCE_TILE_URL}
        zones={zones}
        edges={edges}
        vehicles={vehicles}
        selectedZoneId={selectedZoneId}
        highContrast={highContrast}
        onSelectZone={onSelectZone}
        compact={compact}
      />

      <div className="network-map-preview-footer">
        <div className="network-map-summary" aria-live="polite">
          {selectedZone ? (
            <>
              <span className="network-map-summary-status"><i aria-hidden="true" /> Selected zone</span>
              <strong>{selectedZone.name}</strong>
              <span className={statusClass(selectedZone.weather.severity)}>{selectedZone.weather.severity}</span>
              <small>{selectedZone.weather.summary} · rain {selectedZone.weather.rainfallMmHr} mm/h · flood {selectedZone.weather.floodDepthCm} cm</small>
            </>
          ) : <small>Select a location pin to inspect its conditions.</small>}
        </div>
        <div className="network-map-preview-help">
          <span><MapPinned size={14} aria-hidden="true" /> Drag the map or select a pin.</span>
          <span>Clear · Caution · Hazard · Closed corridors</span>
          <small>{movingCount ? 'Arrow follows an active convoy route.' : 'Moving arrow is an illustrative route preview.'}</small>
        </div>
      </div>
    </section>
  );
}
