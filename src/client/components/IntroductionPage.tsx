import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Boxes,
  ClipboardList,
  CloudRain,
  Compass,
  MapPinned,
  Mic,
  ShieldCheck,
  Sparkles,
  Truck,
} from 'lucide-react';

type IntroDestination = 'overview' | 'map' | 'dispatch' | 'stories' | 'operations';

interface IntroductionPageProps {
  onNavigate: (page: IntroDestination) => void;
}

const RESPONSE_STEPS = [
  { icon: CloudRain, number: '01', title: 'Read the situation', detail: 'See weather, flood depth, closures, and vehicle positions together.' },
  { icon: Activity, number: '02', title: 'Understand the need', detail: 'Triage urgency and ask for missing details before committing scarce stock.' },
  { icon: Boxes, number: '03', title: 'Find safe supplies', detail: 'Check operational depots, reserve floors, vehicle capability, and open routes.' },
  { icon: Truck, number: '04', title: 'Coordinate delivery', detail: 'Review the allocation, route, safety score, and handoffs in one mission briefing.' },
];

const WORKSPACES = [
  { page: 'overview', icon: Compass, title: 'Overview', detail: 'See network readiness and the latest mission.' },
  { page: 'map', icon: MapPinned, title: 'Map & corridors', detail: 'Inspect every zone, hazard, road, and vehicle.' },
  { page: 'dispatch', icon: ClipboardList, title: 'Relief dispatch', detail: 'Create a request and review all relief orders.' },
  { page: 'stories', icon: BookOpen, title: 'Stories & hazards', detail: 'Practice with scenarios and changing conditions.' },
  { page: 'operations', icon: Activity, title: 'Operations', detail: 'Follow agents, fleet, suppliers, and AI readiness.' },
] as const;

export function IntroductionPage({ onNavigate }: IntroductionPageProps) {
  const pageRef = useRef<HTMLElement | null>(null);
  const [motionEnabled, setMotionEnabled] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === false;
  });

  useEffect(() => {
    if (!motionEnabled) return;

    let cancelled = false;
    let context: { revert: () => void } | undefined;
    let splitText: { revert: () => void } | undefined;

    const timer = window.setTimeout(() => {
      void Promise.all([
        import('gsap'),
        import('gsap/SplitText'),
        import('gsap/Physics2DPlugin'),
      ]).then(([gsapModule, splitTextModule, physicsModule]) => {
      if (cancelled || !pageRef.current) return;

      const { gsap } = gsapModule;
      const { SplitText } = splitTextModule;
      const { Physics2DPlugin } = physicsModule;
      gsap.registerPlugin(SplitText, Physics2DPlugin);

      context = gsap.context(() => {
        const headline = pageRef.current?.querySelector<HTMLElement>('[data-intro-headline]');
        if (headline) {
          splitText = SplitText.create(headline, {
            type: 'words',
            wordsClass: 'intro-headline-word',
            mask: 'words',
            aria: 'auto',
            onSplit: (split) => gsap.from(split.words, {
              yPercent: 85,
              rotationX: -35,
              autoAlpha: 0,
              transformOrigin: '50% 100%',
              duration: 0.72,
              ease: 'power3.out',
              stagger: 0.055,
            }),
          });
        }

        gsap.from('[data-intro-reveal]', {
          y: 22,
          autoAlpha: 0,
          duration: 0.65,
          ease: 'power2.out',
          stagger: 0.09,
          delay: 0.18,
        });

        gsap.from('[data-intro-scene]', {
          y: 18,
          rotateX: 9,
          rotateY: -6,
          scale: 0.96,
          autoAlpha: 0,
          duration: 1.05,
          ease: 'power3.out',
          delay: 0.12,
        });

        const particles = gsap.utils.toArray<HTMLElement>('[data-relief-particle]', pageRef.current ?? undefined);
        particles.forEach((particle, index) => {
          gsap.fromTo(particle,
            { x: 0, y: 0, scale: 0.55, autoAlpha: 0.35 },
            {
              duration: 1.7 + index * 0.12,
              repeat: -1,
              repeatDelay: 0.18,
              scale: 0.8,
              autoAlpha: 0.92,
              physics2D: {
                velocity: 16 + index * 3,
                angle: -78 + index * 13,
                gravity: 4,
              },
            }
          );
        });
      }, pageRef);
      }).catch(() => {
        // The introduction remains fully readable when optional motion code is unavailable.
      });
    }, 80);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      splitText?.revert();
      context?.revert();
    };
  }, [motionEnabled]);

  return (
    <section ref={pageRef} className={`page-view introduction-page ${motionEnabled ? 'intro-motion-on' : 'intro-motion-paused'}`} aria-labelledby="introduction-heading">
      <div className="intro-hero">
        <div className="intro-hero-copy">
          <span className="intro-eyebrow"><Sparkles size={14} aria-hidden="true" /> AEGIS SWARM · RELIEF OPERATIONS</span>
          <h1 id="introduction-heading" className="intro-title" data-intro-headline>Disaster response, made legible.</h1>
          <p className="intro-lead" data-intro-reveal>One clear picture for the people coordinating help: what is happening, what is needed, and how to deliver safely.</p>
          <div className="intro-actions" data-intro-reveal>
            <button type="button" className="intro-primary-action" onClick={() => onNavigate('overview')}>
              Enter Mission Control <ArrowRight size={16} aria-hidden="true" />
            </button>
            <button type="button" className="intro-secondary-action" onClick={() => onNavigate('map')}>
              Open the live map <MapPinned size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="intro-promise" data-intro-reveal>
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Every allocation and safe route has a visible reason.</span>
          </div>
        </div>

        <div className="intro-visual-shell" data-intro-scene aria-hidden="true">
          <div className="intro-visual-topline"><span>REGIONAL RESPONSE NETWORK</span><span className="intro-live-indicator"><i /> SIMULATION LIVE</span></div>
          <div className="intro-network-scene">
            <div className="intro-scene-grid" />
            <svg className="intro-route-lines" viewBox="0 0 560 330" preserveAspectRatio="none">
              <path className="intro-route-shadow" d="M 90 236 C 180 208, 184 112, 276 126 S 382 214, 468 93" />
              <path className="intro-route-main" d="M 90 236 C 180 208, 184 112, 276 126 S 382 214, 468 93" />
              <path className="intro-route-secondary" d="M 90 236 C 226 284, 358 288, 468 93" />
            </svg>
            <div className="intro-map-label intro-map-label-west">KAKINADA DEPOT</div>
            <div className="intro-map-label intro-map-label-east">HARBOR CLINIC</div>
            <div className="intro-map-node intro-node-depot"><Boxes size={15} /></div>
            <div className="intro-map-node intro-node-hub"><ShieldCheck size={15} /></div>
            <div className="intro-map-node intro-node-clinic"><Activity size={15} /></div>
            <span className="intro-cargo-marker"><Truck size={15} /> RESCUE CONVOY</span>
            <span className="intro-physics-particle intro-particle-one" data-relief-particle />
            <span className="intro-physics-particle intro-particle-two" data-relief-particle />
            <span className="intro-physics-particle intro-particle-three" data-relief-particle />
            <span className="intro-physics-particle intro-particle-four" data-relief-particle />
          </div>
          <div className="intro-visual-footer">
            <span><CloudRain size={13} /> Weather aware</span>
            <span><MapPinned size={13} /> Safer corridors</span>
            <span><Truck size={13} /> Fleet visible</span>
          </div>
        </div>
      </div>

      <div className="intro-guide-heading" id="introduction-guide" data-intro-reveal>
        <div><span className="section-kicker">How the response works</span><h2>From the first signal to a safer arrival</h2></div>
        <button type="button" className="intro-motion-toggle" aria-pressed={motionEnabled} onClick={() => setMotionEnabled((enabled) => !enabled)}>
          {motionEnabled ? 'Pause animations' : 'Play animations'}
        </button>
      </div>

      <ol className="intro-response-steps" aria-label="Relief response workflow">
        {RESPONSE_STEPS.map(({ icon: Icon, number, title, detail }) => (
          <li className="intro-step-card" key={number} data-intro-reveal>
            <div className="intro-step-top"><span>{number}</span><Icon size={17} aria-hidden="true" /></div>
            <h3>{title}</h3>
            <p>{detail}</p>
            {number !== '04' && <ArrowDown className="intro-step-flow" size={15} aria-hidden="true" />}
          </li>
        ))}
      </ol>

      <section className="intro-voice-callout" aria-labelledby="intro-voice-heading" data-intro-reveal>
        <span className="intro-voice-icon"><Mic size={19} aria-hidden="true" /></span>
        <div className="intro-voice-copy">
          <span className="section-kicker">Speak or type</span>
          <h2 id="intro-voice-heading">Start with the words you have.</h2>
          <p>Describe the affected place and urgent needs. The dispatcher helps clarify the request before supplies or vehicles are committed.</p>
        </div>
        <div className="intro-voice-waveform" aria-hidden="true">
          <i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i />
        </div>
        <button type="button" className="btn btn-sm" onClick={() => onNavigate('dispatch')}>Explore the dispatcher <ArrowRight size={14} aria-hidden="true" /></button>
      </section>

      <section className="intro-workspaces" aria-labelledby="intro-workspaces-heading">
        <div className="intro-workspaces-heading" data-intro-reveal>
          <div><span className="section-kicker">Choose where to go</span><h2 id="intro-workspaces-heading">Every workspace has one clear job.</h2></div>
          <span>Use the sidebar any time to come back here.</span>
        </div>
        <div className="intro-workspace-grid">
          {WORKSPACES.map(({ page, icon: Icon, title, detail }) => (
            <button type="button" className="intro-workspace-card" key={page} onClick={() => onNavigate(page)} data-intro-reveal>
              <span className="intro-workspace-icon"><Icon size={17} aria-hidden="true" /></span>
              <span className="intro-workspace-copy"><strong>{title}</strong><small>{detail}</small></span>
              <ArrowUpRight className="intro-workspace-arrow" size={16} aria-hidden="true" />
            </button>
          ))}
        </div>
      </section>

      <footer className="intro-bottom-note" data-intro-reveal>
        <span><ShieldCheck size={16} aria-hidden="true" /> No paid key is needed to explore the deterministic relief workflow.</span>
        <button type="button" className="text-button" onClick={() => onNavigate('dispatch')}>Start a relief request <ArrowRight size={14} aria-hidden="true" /></button>
      </footer>
    </section>
  );
}
