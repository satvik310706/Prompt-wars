import { ArrowUpRight, Crosshair, Globe, Layers, Navigation } from 'lucide-react';
import { useState } from 'react';
import type { AnchorRegion, RoadEdge, RoadStatus, Vehicle, Zone } from '../../shared/types';
import { NetworkLeafletMap } from './NetworkLeafletMap';
import { TacticalVectorMap } from './TacticalVectorMap';

export const ESRI_BASE_TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
export const ESRI_REFERENCE_TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';

interface DisasterMapProps {
  anchorRegion: AnchorRegion;
  zones: Zone[];
  edges: RoadEdge[];
  vehicles: Vehicle[];
  selectedZoneId: string;
  highContrast: boolean;
  onSelectZone: (zoneId: string) => void;
  onQuickDispatchZone: (zoneId: string) => void;
}

function statusBadgeClass(status: RoadStatus): string {
  switch (status) {
    case 'CLEAR': return 'badge badge-clear';
    case 'CAUTION': return 'badge badge-caution';
    case 'HAZARD': return 'badge badge-hazard';
    case 'CLOSED': return 'badge badge-closed';
  }
}

export function DisasterMap({
  anchorRegion,
  zones,
  edges,
  vehicles,
  selectedZoneId,
  highContrast,
  onSelectZone,
  onQuickDispatchZone,
}: DisasterMapProps) {
  const [mapLayer, setMapLayer] = useState<'geographic' | 'tactical'>('geographic');
  const selectedZone = zones.find((zone) => zone.id === selectedZoneId);
  const activeConvoys = vehicles.filter((vehicle) => vehicle.status !== 'IDLE').length;

  return (
    <section className="card map-card" aria-labelledby="map-heading">
      <div className="map-heading-row">
        <div>
          <span className="section-kicker">Situation room · {activeConvoys ? `${activeConvoys} convoy${activeConvoys === 1 ? '' : 's'} moving` : 'network monitored'}</span>
          <h2 id="map-heading" className="card-title"><Navigation size={17} aria-hidden="true" /> Live relief map</h2>
        </div>
        <div className="map-heading-actions">
          <div className="map-mode-switch" role="group" aria-label="Map view">
            <button
              type="button"
              className={'map-mode-button' + (mapLayer === 'geographic' ? ' is-selected' : '')}
              aria-pressed={mapLayer === 'geographic'}
              onClick={() => setMapLayer('geographic')}
            >
              <Globe size={14} aria-hidden="true" /> Geographic
            </button>
            <button
              type="button"
              className={'map-mode-button' + (mapLayer === 'tactical' ? ' is-selected' : '')}
              aria-pressed={mapLayer === 'tactical'}
              onClick={() => setMapLayer('tactical')}
            >
              <Layers size={14} aria-hidden="true" /> Tactical
            </button>
          </div>
        </div>
      </div>

      {mapLayer === 'geographic' ? (
        <NetworkLeafletMap
          anchorRegion={anchorRegion}
          zones={zones}
          edges={edges}
          vehicles={vehicles}
          selectedZoneId={selectedZoneId}
          highContrast={highContrast}
          onSelectZone={onSelectZone}
          baseTileUrl={ESRI_BASE_TILE_URL}
          referenceTileUrl={ESRI_REFERENCE_TILE_URL}
        />
      ) : (
        <TacticalVectorMap
          anchorName={anchorRegion.name}
          highContrast={highContrast}
          zones={zones}
          edges={edges}
          vehicles={vehicles}
          selectedZoneId={selectedZoneId}
          onSelectZone={onSelectZone}
        />
      )}

      <div className="map-footer">
        <div className="map-legend" aria-label="Map legend">
          <span className="legend-item"><i className="legend-line clear" aria-hidden="true" /> Clear corridor</span>
          <span className="legend-item"><i className="legend-line caution" aria-hidden="true" /> Caution</span>
          <span className="legend-item"><i className="legend-line hazard" aria-hidden="true" /> Hazard</span>
          <span className="legend-item"><i className="legend-line closed" aria-hidden="true" /> Closed</span>
          <span className="legend-item"><i className="legend-dot convoy" aria-hidden="true" /> Moving convoy</span>
          {activeConvoys === 0 && <span className="legend-item"><i className="legend-dot route-preview" aria-hidden="true" /> Illustrative route motion</span>}
        </div>
        <p className="map-layer-note"><Crosshair size={13} aria-hidden="true" /> Drag to explore · select a location for weather, flood depth, and relief details.</p>
        {selectedZone && (
          <div className="selected-zone-brief" aria-live="polite">
            <strong>{selectedZone.name}</strong>
            <span className={statusBadgeClass(selectedZone.weather.severity)}>{selectedZone.weather.severity}</span>
            <span>Rain {selectedZone.weather.rainfallMmHr} mm/h</span>
            <span>Wind {Math.round(selectedZone.weather.windKmh)} km/h</span>
            <span>Flood {selectedZone.weather.floodDepthCm} cm · {selectedZone.weather.source}</span>
            <button type="button" className="btn btn-sm zone-quick-dispatch" onClick={() => onQuickDispatchZone(selectedZone.id)}>
              Request supplies here <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
