import { FormEvent, useState } from 'react';
import { Compass, LocateFixed, Radio, Search } from 'lucide-react';
import { AnchorRegion } from '../../shared/types';

interface GeocodedChoice {
  name: string;
  admin1?: string;
  country?: string;
  lat: number;
  lng: number;
}

interface LocationBarProps {
  anchorRegion: AnchorRegion;
  autoLive: boolean;
  busy: boolean;
  onToggleAutoLive: () => void;
  onAnchorLocation: (lat: number, lng: number, regionName: string, mode: AnchorRegion['mode']) => Promise<void>;
  onReportMessage: (kind: 'info' | 'warning' | 'danger', text: string) => void;
}

export function LocationBar({
  anchorRegion,
  autoLive,
  busy,
  onToggleAutoLive,
  onAnchorLocation,
  onReportMessage,
}: LocationBarProps) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [choices, setChoices] = useState<GeocodedChoice[]>([]);

  const handleUseMyGps = () => {
    if (!navigator.geolocation) {
      onReportMessage('warning', 'Location access is unavailable. Search for a city to anchor the relief network.');
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          await onAnchorLocation(coords.latitude, coords.longitude, 'My Live GPS Sector', 'live-gps');
          setChoices([]);
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        onReportMessage('warning', 'Location access was unavailable. Search for a city to anchor live coordinates and weather.');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
  };

  const handleSearch = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (trimmed.length < 2) return;

    setSearching(true);
    try {
      const response = await fetch(`/api/location/search?q=${encodeURIComponent(trimmed)}`);
      const result = await response.json();
      if (!response.ok) {
        onReportMessage('danger', typeof result.error === 'string' ? result.error : 'Location search failed');
        return;
      }
      const matches = (result.results ?? []) as GeocodedChoice[];
      setChoices(matches);
      if (matches.length === 0) onReportMessage('warning', `No matching places found for “${trimmed}”.`);
    } catch {
      onReportMessage('danger', 'Location search is temporarily unavailable.');
    } finally {
      setSearching(false);
    }
  };

  const selectCity = async (city: GeocodedChoice) => {
    const label = [city.name, city.admin1, city.country].filter(Boolean).join(', ');
    await onAnchorLocation(city.lat, city.lng, label, 'searched-city');
    setChoices([]);
    setQuery('');
  };

  return (
    <div className="location-bar" aria-label="Live location and sector controls">
      <div className="location-actions">
        <span className="sector-pill" title={`${anchorRegion.lat.toFixed(3)}, ${anchorRegion.lng.toFixed(3)}`}>
          <Compass size={15} aria-hidden="true" />
          <span className="sector-name">{anchorRegion.name}</span>
        </span>
        <button
          type="button"
          className="btn btn-sm btn-gps"
          disabled={busy || locating}
          onClick={handleUseMyGps}
        >
          <LocateFixed size={14} aria-hidden="true" />
          {locating ? 'Locating…' : 'Use My Live GPS'}
        </button>
      </div>

      <form className="location-search-group" onSubmit={handleSearch} role="search">
        <label htmlFor="city-search-input" className="visually-hidden">Search city or town</label>
        <div className="city-input-wrap">
          <Search size={14} aria-hidden="true" />
          <input
            id="city-search-input"
            type="search"
            className="input city-search-input"
            value={query}
            maxLength={100}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && choices.length > 0) {
                event.preventDefault();
                setChoices([]);
              }
            }}
            placeholder="Find a city"
            autoComplete="off"
          />
        </div>
        <button type="submit" className="btn btn-sm city-search-submit" disabled={busy || searching || query.trim().length < 2}>
          {searching ? 'Searching…' : 'Search'}
        </button>
      </form>

      <button
        type="button"
        className={`btn btn-sm stream-toggle ${autoLive ? 'is-active' : ''}`}
        aria-pressed={autoLive}
        onClick={onToggleAutoLive}
        title="Automatically advance active relief vehicles every five seconds"
      >
        <Radio size={14} aria-hidden="true" />
        <span>Fleet {autoLive ? 'live' : 'paused'}</span>
      </button>

      {anchorRegion.mode !== 'default-coastal' && (
        <button
          type="button"
          className="btn btn-sm sector-reset"
          disabled={busy}
          onClick={() => onAnchorLocation(16.95, 82.15, 'Kakinada–Godavari Coastal Delta', 'default-coastal')}
        >
          Coastal demo
        </button>
      )}

      {choices.length > 0 && (
        <div className="city-results" role="group" aria-label="Matching cities">
          <span className="visually-hidden" role="status" aria-live="polite">
            {choices.length} matching {choices.length === 1 ? 'place' : 'places'} found.
          </span>
          {choices.map((city) => {
            const label = [city.name, city.admin1, city.country].filter(Boolean).join(', ');
            return (
              <button
                key={`${city.name}-${city.lat}-${city.lng}`}
                type="button"
                className="city-result btn btn-sm"
                disabled={busy}
                onClick={() => void selectCity(city)}
              >
                {label} <span>{city.lat.toFixed(2)}, {city.lng.toFixed(2)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
