import { useState } from 'react';
import { Activity, ArrowRight } from 'lucide-react';
import { AgentEvent, AgentRole } from '../../shared/types';

interface SwarmTimelineProps {
  events: AgentEvent[];
  embedded?: boolean;
}

const AGENT_FILTERS: Array<'ALL' | AgentRole> = [
  'ALL',
  'TriageAgent',
  'WeatherHazardAgent',
  'InventoryAgent',
  'RoutingAgent',
  'SupervisorAgent',
  'CommunicationAgent',
  'CoordinatorAgent',
];

function eventBadgeClass(type: AgentEvent['eventType']): string {
  if (type === 'WEATHER_ALERT' || type === 'AUTONOMOUS_REROUTE' || type === 'ORDER_CANCELLED') return 'badge badge-hazard';
  if (type === 'CLARIFICATION_REQUESTED' || type === 'PREEMPTION_GUARD' || type === 'APPROVAL_REQUESTED') return 'badge badge-caution';
  if (type === 'DISPATCH_COMMITTED' || type === 'ROUTE_COMPUTED' || type === 'APPROVAL_COMMITTED' || type === 'POLICY_VALIDATED') return 'badge badge-clear';
  return 'badge badge-info';
}

export function SwarmTimeline({ events, embedded = false }: SwarmTimelineProps) {
  const [filter, setFilter] = useState<'ALL' | AgentRole>('ALL');
  const filtered = filter === 'ALL' ? events : events.filter((event) => event.fromAgent === filter || event.toAgent === filter);
  const Wrapper = embedded ? 'div' : 'section';

  return (
    <Wrapper className={embedded ? 'feed-panel' : 'card'} aria-labelledby="timeline-heading">
      <div className="feed-heading">
        <h3 id="timeline-heading"><Activity size={16} aria-hidden="true" /> Agent coordination</h3>
        <span className="feed-count">{filtered.length} events</span>
      </div>
      <div className="agent-filters" role="group" aria-label="Filter swarm messages by agent">
        {AGENT_FILTERS.map((role) => (
          <button
            key={role}
            type="button"
            className={`filter-chip ${filter === role ? 'is-selected' : ''}`}
            aria-pressed={filter === role}
            onClick={() => setFilter(role)}
          >
            {role === 'ALL' ? 'All' : role.replace('Agent', '')}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <p className="empty-state">No handoffs match this filter yet. Run a relief story or submit a request to see the agents coordinate.</p>
      ) : (
        <ul className="timeline-list">
          {filtered.map((event) => (
            <li key={event.id} className="timeline-item">
              <div className="timeline-meta">
                <span className="agent-handoff">
                  {event.fromAgent.replace('Agent', '')}
                  <ArrowRight size={13} aria-hidden="true" />
                  {event.toAgent.replace('Agent', '')}
                </span>
                <div className="timeline-right-meta">
                  <time className="timeline-time" dateTime={event.timestamp}>
                    {new Date(event.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </time>
                  <span className={eventBadgeClass(event.eventType)}>{event.eventType.replaceAll('_', ' ')}</span>
                </div>
              </div>
              <strong>{event.summary}</strong>
              <p>{event.reasoning}</p>
            </li>
          ))}
        </ul>
      )}
    </Wrapper>
  );
}
