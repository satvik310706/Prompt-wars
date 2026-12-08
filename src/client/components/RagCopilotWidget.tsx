import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { AppPageId, RagChatResponse, RagSourceRef } from '../../shared/types';
import { ChatbotCopilotLogo } from './BrandLogos';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  citations?: string[];
  retrievedSources?: RagSourceRef[];
  suggestedFollowUps?: string[];
  recommendedPage?: AppPageId | null;
  providerUsed?: string;
  latencyMs?: number;
  error?: boolean;
}

interface RagCopilotWidgetProps {
  currentPage: AppPageId;
  activeRegionName?: string;
  closedCount?: number;
  pendingApprovalCount?: number;
  onNavigatePage: (page: AppPageId) => void;
}

const PAGE_LABELS: Record<AppPageId, string> = {
  intro: 'Introduction',
  overview: 'Overview',
  map: 'Map & corridors',
  dispatch: 'Relief dispatch',
  stories: 'Stories & hazards',
  operations: 'Operations & governance',
};

const PAGE_QUICK_PROMPTS: Record<AppPageId, string[]> = {
  intro: [
    'How does the 7-agent relief swarm coordinate a delivery?',
    'Give me a live summary of the active network and depots.',
  ],
  overview: [
    'Give me a live situation briefing of depots, roads, and orders.',
    'Which depots hold the most insulin and potable water?',
  ],
  map: [
    'Which road corridors are closed or hazardous right now and why?',
    'What is the weather and flood depth at Harbor Ward Clinic?',
  ],
  dispatch: [
    'Summarize active or pending relief orders and vehicle ETAs.',
    'How does the human approval gate protect depot inventory?',
  ],
  stories: [
    'Explain how Story 2 autonomous rerouting avoids closed corridors.',
    'Which corridors are affected if a cyclone or flash flood triggers?',
  ],
  operations: [
    'Which AI providers are currently ready in the failover chain?',
    'Summarize the latest audit logs and fleet statuses.',
  ],
};

const THINKING_STAGES = [
  'Indexing live zones, depots & corridors...',
  'Retrieving top grounded telemetry...',
  'Synthesizing verified RAG answer...',
];

export function RagCopilotWidget({
  currentPage,
  activeRegionName,
  closedCount = 0,
  pendingApprovalCount = 0,
  onNavigatePage,
}: RagCopilotWidgetProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [stageIdx, setStageIdx] = useState(0);
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'I am AEGIS Copilot — your live RAG assistant. Ask about road closures, zone weather, depot stock above reserve floors, vehicle ETAs, relief orders, or AI failover health.',
      suggestedFollowUps: PAGE_QUICK_PROMPTS.overview,
    },
  ]);

  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!loading) {
      setStageIdx(0);
      return;
    }
    const timer = setInterval(() => {
      setStageIdx((prev) => (prev + 1) % THINKING_STAGES.length);
    }, 900);
    return () => clearInterval(timer);
  }, [loading]);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    } else if (wasOpenRef.current) {
      launcherRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, loading, open]);

  const sendQuestion = async (rawQuestion: string) => {
    const clean = rawQuestion.trim();
    if (clean.length < 2 || loading) return;

    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      text: clean,
    };

    const recentHistory = messages
      .filter((m) => m.id !== 'welcome' && !m.error)
      .slice(-4)
      .map((m) => ({ role: m.role, text: m.text.slice(0, 500) }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: clean,
          currentPage,
          history: recentHistory,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(typeof payload?.error === 'string' ? payload.error : `HTTP ${response.status}`);
      }
      const data = payload as RagChatResponse;
      setMessages((prev) => [
        ...prev,
        {
          id: `bot-${Date.now()}`,
          role: 'assistant',
          text: data.answer,
          citations: data.citations,
          retrievedSources: data.retrievedSources,
          suggestedFollowUps: data.suggestedFollowUps,
          recommendedPage: data.recommendedPage,
          providerUsed: data.providerUsed,
          latencyMs: data.latencyMs,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          error: true,
          text: `Could not reach live RAG engine: ${err instanceof Error ? err.message : 'network error'}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void sendQuestion(input);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendQuestion(input);
    }
  };

  const handleDrawerKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  const quickPrompts = PAGE_QUICK_PROMPTS[currentPage] ?? PAGE_QUICK_PROMPTS.overview;

  return (
    <div className="copilot-root">
      {open && (
        <section
          id="aegis-copilot-drawer"
          className="copilot-drawer"
          role="dialog"
          aria-modal="false"
          aria-label="AEGIS Live RAG Copilot"
          onKeyDown={handleDrawerKeyDown}
        >
          <div className="copilot-header">
            <div className="copilot-header-left">
              <ChatbotCopilotLogo size={32} animated={loading} />
              <div>
                <h2 className="copilot-title">AEGIS Copilot</h2>
                <p className="copilot-subtitle">
                  Live RAG · Viewing <strong>{PAGE_LABELS[currentPage]}</strong>
                  {activeRegionName ? ` · ${activeRegionName.split(',')[0]}` : ''}
                </p>
              </div>
            </div>
            <div className="copilot-header-actions">
              <button
                type="button"
                className="btn btn-icon copilot-icon-btn"
                title="Clear conversation"
                aria-label="Clear conversation"
                onClick={() =>
                  setMessages([
                    {
                      id: 'welcome',
                      role: 'assistant',
                      text: 'Conversation reset. Ask anything about live weather, road hazards, depots, fleet, orders, or approvals.',
                      suggestedFollowUps: quickPrompts,
                    },
                  ])
                }
              >
                <RotateCcw size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn-icon copilot-icon-btn"
                title="Close Copilot"
                aria-label="Close AEGIS Copilot"
                onClick={() => setOpen(false)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="copilot-context-strip">
            <span className="copilot-context-pill">
              <Sparkles size={12} aria-hidden="true" /> Grounded live retrieval
            </span>
            {closedCount > 0 && <span className="badge badge-closed">{closedCount} CLOSED</span>}
            {pendingApprovalCount > 0 && <span className="badge badge-caution">{pendingApprovalCount} PENDING</span>}
          </div>

          <div ref={listRef} className="copilot-messages" aria-live="polite">
            {messages.map((msg) => (
              <article
                key={msg.id}
                className={`copilot-msg copilot-msg-${msg.role} ${msg.error ? 'is-error' : ''}`}
              >
                {msg.role === 'assistant' && (
                  <div className="copilot-msg-head">
                    <ChatbotCopilotLogo size={20} />
                    <span>AEGIS Copilot</span>
                    {msg.providerUsed && (
                      <span className="badge badge-provider">
                        {msg.providerUsed === 'deterministic' ? 'Deterministic RAG' : `AI · ${msg.providerUsed}`}
                        {msg.latencyMs ? ` · ${(msg.latencyMs / 1000).toFixed(1)}s` : ''}
                      </span>
                    )}
                  </div>
                )}

                <div className="copilot-msg-body">{msg.text}</div>

                {msg.retrievedSources && msg.retrievedSources.length > 0 && (
                  <div className="copilot-sources">
                    <span className="copilot-sources-label">Grounded sources:</span>
                    <div className="copilot-source-chips">
                      {msg.retrievedSources.slice(0, 4).map((src) => {
                        const isExpanded = expandedSourceId === `${msg.id}-${src.id}`;
                        return (
                          <button
                            key={src.id}
                            type="button"
                            className={`copilot-source-chip ${isExpanded ? 'is-expanded' : ''}`}
                            onClick={() =>
                              setExpandedSourceId(isExpanded ? null : `${msg.id}-${src.id}`)
                            }
                            aria-expanded={isExpanded}
                          >
                            <span className={`prov-dot prov-${src.provenance.toLowerCase()}`}>{src.provenance}</span>
                            {src.title}
                          </button>
                        );
                      })}
                    </div>
                    {msg.retrievedSources.map((src) =>
                      expandedSourceId === `${msg.id}-${src.id}` ? (
                        <div key={`snip-${src.id}`} className="copilot-source-snippet">
                          <strong>{src.title}</strong> ({src.provenance}): {src.snippet}
                        </div>
                      ) : null
                    )}
                  </div>
                )}

                {msg.recommendedPage && msg.recommendedPage !== currentPage && (
                  <button
                    type="button"
                    className="btn btn-sm copilot-nav-btn"
                    onClick={() => onNavigatePage(msg.recommendedPage!)}
                  >
                    Open {PAGE_LABELS[msg.recommendedPage]} <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                )}

                {msg.suggestedFollowUps && msg.suggestedFollowUps.length > 0 && (
                  <div className="copilot-followups">
                    {msg.suggestedFollowUps.map((q) => (
                      <button
                        key={q}
                        type="button"
                        className="preset-chip"
                        disabled={loading}
                        onClick={() => void sendQuestion(q)}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            ))}

            {loading && (
              <div className="copilot-thinking-card" role="status" aria-live="polite">
                <div className="copilot-thinking-head">
                  <ChatbotCopilotLogo size={28} animated />
                  <div className="copilot-thinking-copy">
                    <strong>Analyzing live emergency state</strong>
                    <span>{THINKING_STAGES[stageIdx]}</span>
                  </div>
                  <div className="copilot-wave-bars" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
                <div className="copilot-shimmer-lines" aria-hidden="true">
                  <div className="shimmer-line shimmer-line-lg" />
                  <div className="shimmer-line shimmer-line-md" />
                </div>
              </div>
            )}
          </div>

          <div className="copilot-starter-bar" role="group" aria-label="Context prompts for this page">
            {quickPrompts.map((q) => (
              <button
                key={q}
                type="button"
                className="filter-chip"
                disabled={loading}
                onClick={() => void sendQuestion(q)}
              >
                {q}
              </button>
            ))}
          </div>

          <form className="copilot-composer" onSubmit={handleSubmit}>
            <label htmlFor="copilot-question-input" className="visually-hidden">
              Ask AEGIS Copilot about live disaster operations
            </label>
            <textarea
              ref={inputRef}
              id="copilot-question-input"
              className="copilot-input"
              rows={2}
              maxLength={800}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about roads, weather, depots, fleet, orders, or failover…"
              disabled={loading}
            />
            <button
              type="submit"
              className="btn btn-primary copilot-send-btn"
              disabled={loading || input.trim().length < 2}
              aria-label="Send question to AEGIS Copilot"
            >
              <Send size={15} aria-hidden="true" />
            </button>
          </form>
        </section>
      )}

      <button
        ref={launcherRef}
        type="button"
        className={`copilot-launcher ${open ? 'is-open' : ''}`}
        aria-expanded={open}
        aria-controls="aegis-copilot-drawer"
        aria-label={open ? 'AEGIS Copilot Live RAG Assistant — Minimize chat' : 'AEGIS Copilot Live RAG Assistant — Open chat'}
        onClick={() => setOpen((prev) => !prev)}
      >
        <ChatbotCopilotLogo size={28} animated={loading} />
        <span className="copilot-launcher-copy">
          <strong>AEGIS Copilot</strong>
          <small>Live RAG Assistant</small>
        </span>
      </button>
    </div>
  );
}
