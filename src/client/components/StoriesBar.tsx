import { AlertTriangle, CloudRain, Play, RefreshCw, StepForward } from 'lucide-react';
import { DisasterStory, ScenarioTriggerId } from '../../shared/types';

interface StoriesBarProps {
  stories: DisasterStory[];
  busy: boolean;
  onRunStory: (storyId: string) => void;
  onInjectScenario: (scenarioId: ScenarioTriggerId) => void;
  onAdvanceTick: () => void;
  onSyncWeather: () => void;
}

const SCENARIOS: Array<{ id: Exclude<ScenarioTriggerId, 'reset'>; label: string }> = [
  { id: 'flash_flood_harbor', label: 'Harbor flash flood' },
  { id: 'bridge_collapse_riverbend', label: 'Bridge collapse' },
  { id: 'cyclone_squall', label: 'Cyclone squall' },
  { id: 'medical_surge_island', label: 'Island medical surge' },
  { id: 'depot_outage_kkd', label: 'Depot outage' },
];

export function StoriesBar({ stories, busy, onRunStory, onInjectScenario, onAdvanceTick, onSyncWeather }: StoriesBarProps) {
  return (
    <section className="card stories-panel" aria-labelledby="stories-heading">
      <div className="stories-heading-row">
        <div>
          <span className="section-kicker">Guided scenarios</span>
          <h2 id="stories-heading" className="card-title">Relief stories</h2>
        </div>
        <div className="simulation-actions" aria-label="Simulation controls">
          <button type="button" className="btn btn-sm btn-quiet" disabled={busy} onClick={onSyncWeather}>
            <CloudRain size={14} aria-hidden="true" /> Sync weather
          </button>
          <button type="button" className="btn btn-sm btn-quiet" disabled={busy} onClick={onAdvanceTick}>
            <StepForward size={14} aria-hidden="true" /> Advance 10m
          </button>
          <button type="button" className="btn btn-sm btn-quiet" disabled={busy} onClick={() => onInjectScenario('reset')}>
            <RefreshCw size={14} aria-hidden="true" /> Reset
          </button>
        </div>
      </div>

      <div className="stories-grid">
        {stories.map((story, index) => (
          <article key={story.id} className="story-card">
            <div className="story-number">STORY 0{index + 1} <span>{story.badge}</span></div>
            <h3>{story.title}</h3>
            <p className="story-summary">{story.summary}</p>
            <p className="story-outcome"><strong>Expected:</strong> {story.expectedOutcome}</p>
            <button type="button" className="btn btn-sm story-run" disabled={busy} onClick={() => onRunStory(story.id)}>
              <Play size={13} aria-hidden="true" /> Run Story {index + 1}
            </button>
          </article>
        ))}
      </div>

      <details className="scenario-disclosure">
        <summary><AlertTriangle size={15} aria-hidden="true" /> Hazard simulator <span>Inject a live event to test re-routing</span></summary>
        <div className="scenario-bar" role="group" aria-label="Inject live disaster events">
          {SCENARIOS.map((scenario) => (
            <button key={scenario.id} type="button" className="scenario-chip" disabled={busy} onClick={() => onInjectScenario(scenario.id)}>
              <span aria-hidden="true">↗</span> {scenario.label}
            </button>
          ))}
        </div>
      </details>
    </section>
  );
}
