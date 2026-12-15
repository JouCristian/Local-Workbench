import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import welcomeMarkDark from '../../src/assets/welcome-mark-dark.svg';
import { AuthFlow, prefersReducedMotionNow } from './AuthFlow';
import metalMark from './welcome-metal.svg';
import { wordmarkGlyphs, wordmarkViewBox } from './welcome-wordmark';
import './welcome.css';

const welcomeExitMs = 760;
const logoFlightMs = 960;
const welcomeExitEase = 'cubic-bezier(0.42, 0, 0.38, 1)';
const loginRevealDelayMs = welcomeExitMs + Math.round(logoFlightMs * 0.45);

function WelcomeWordmark() {
  return (
    <h1 className="welcome-wordmark" aria-label="WorkBench">
      <svg viewBox={wordmarkViewBox} aria-hidden="true">
        <defs>
          <linearGradient id="welcome-word-metal" x2="0" y2="1">
            <stop stopColor="#ffffff" />
            <stop offset=".48" stopColor="#f3f5fa" />
            <stop offset=".71" stopColor="#bdc5d6" />
            <stop offset="1" stopColor="#7e899f" />
          </linearGradient>
          <linearGradient id="welcome-word-shine">
            <stop stopColor="#fff" stopOpacity="0" />
            <stop offset=".5" stopColor="#fff" stopOpacity=".79" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <clipPath id="welcome-word-shapes">
            {wordmarkGlyphs.map((path, index) => (
              <path key={index} d={path} />
            ))}
          </clipPath>
        </defs>
        <g fill="url(#welcome-word-metal)">
          {wordmarkGlyphs.map((path, index) => (
            <path
              key={index}
              d={path}
              className="welcome-glyph"
              style={{ '--glyph': index } as CSSProperties}
            />
          ))}
        </g>
        <g clipPath="url(#welcome-word-shapes)">
          <rect
            className="welcome-word-sweep"
            x="-400"
            y="0"
            width="340"
            height="164"
            fill="url(#welcome-word-shine)"
          />
        </g>
      </svg>
    </h1>
  );
}

type Handoff = {
  left: number;
  top: number;
  width: number;
  opacity: number;
  action: { transform: string; opacity: string };
  backdropOpacity: string;
};

export function AuthEntry({
  pending=false,allowWelcome,
  workspace,
  onWelcomeComplete,
}: {
  pending?:boolean;allowWelcome: boolean;
  workspace?: ReactNode;
  onWelcomeComplete?: () => void;
}) {
  const [queued,queue]=useState(false)
  const opensWorkspace = workspace !== undefined;
  const [phase, setPhase] = useState<'welcome' | 'leaving' | 'login'>(() =>
    allowWelcome ? 'welcome' : 'login',
  );
  const handoff = useRef<Handoff>(null);
  const scene = useRef<HTMLElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const floatingMark = useRef<HTMLDivElement>(null);
  const polishedMark = useRef<HTMLImageElement>(null);
  const loginMark = useRef<HTMLImageElement>(null);
  const [visible, setVisible] = useState(() => !document.hidden);
  const previousWorkspace = useRef(opensWorkspace);
  useLayoutEffect(() => {
    if (previousWorkspace.current && !opensWorkspace && allowWelcome) setPhase('welcome');
    previousWorkspace.current = opensWorkspace;
  }, [opensWorkspace, allowWelcome]);
  const showWelcome = allowWelcome && phase !== 'login';
  const leaving = showWelcome && phase === 'leaving';

  if (!allowWelcome && phase !== 'login') setPhase('login');

  useEffect(() => {
    if (!showWelcome) return;
    const onVisibility = () => setVisible(!document.hidden);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [showWelcome]);

  const settle = useCallback(() => {
    setPhase('login');
    onWelcomeComplete?.();
  }, [onWelcomeComplete]);

  function continueToLogin() {
    if (phase !== 'welcome') return;
    if(pending){queue(true);return}
    if (
      prefersReducedMotionNow() ||
      !floatingMark.current ||
      !hero.current ||
      !scene.current ||
      !action.current ||
      !backdrop.current
    ) {
      settle();
      return;
    }
    const from = floatingMark.current.getBoundingClientRect();
    const root = scene.current.getBoundingClientRect();
    const { transform, opacity } = getComputedStyle(action.current);
    handoff.current = {
      left: from.left - root.left,
      top: from.top - root.top,
      width: from.width,
      opacity: Number(getComputedStyle(hero.current).opacity),
      action: { transform, opacity },
      backdropOpacity: getComputedStyle(backdrop.current).opacity,
    };
    setPhase('leaving');
  }

  useLayoutEffect(()=>{if(queued&&!pending){queue(false);continueToLogin()}},[pending,queued])
  useLayoutEffect(() => {
    if (!leaving) return;
    const start = handoff.current;
    const landing = loginMark.current;
    const plane = hero.current;
    const root = scene.current;
    if (!start || !plane || !root || !start.width || prefersReducedMotionNow()) {
      settle();
      return;
    }

    const outgoing = { duration: welcomeExitMs, easing: welcomeExitEase, fill: 'both' } as const;
    const incoming = {
      duration: logoFlightMs,
      delay: welcomeExitMs,
      easing: welcomeExitEase,
      fill: 'both',
    } as const;
    const flightFrames = () => {
      const first = { transform: 'translate3d(0, 0, 0) scale(1)', opacity: start.opacity };
      if (!landing)
        return [first, { transform: 'translate3d(0, -32px, 0) scale(.96)', opacity: 0 }];
      const end = landing.getBoundingClientRect();
      const viewportRect = root.getBoundingClientRect();
      const x = end.left - viewportRect.left - start.left;
      const y = end.top - viewportRect.top - start.top;
      return [
        first,
        {
          transform: `translate3d(${x}px, ${y}px, 0) scale(${end.width / start.width})`,
          opacity: 1,
        },
      ];
    };
    const flight = plane.animate(flightFrames(), { ...incoming, id: 'welcome-logo-flight' });
    const animations = [flight];
    if (backdrop.current) {
      animations.push(
        backdrop.current.animate([{ opacity: start.backdropOpacity }, { opacity: 0 }], {
          ...incoming,
          id: 'welcome-backdrop-exit',
        }),
      );
    }
    if (landing && polishedMark.current)
      animations.push(polishedMark.current.animate([{ opacity: 1 }, { opacity: 0 }], incoming));
    if (title.current)
      animations.push(
        title.current.animate(
          [
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: 'translate3d(0,-64px,0)' },
          ],
          { ...outgoing, id: 'welcome-title-exit' },
        ),
      );
    if (action.current) {
      animations.push(
        action.current.animate([start.action, { opacity: 0, transform: 'translate3d(0,64px,0)' }], {
          ...outgoing,
          id: 'welcome-action-exit',
        }),
      );
    }

    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const finishIfHidden = () => {
      if (document.hidden) settle();
    };
    const finishIfReduced = () => {
      if (prefersReducedMotionNow()) settle();
    };
    const onResize = () => (flight.effect as KeyframeEffect).setKeyframes(flightFrames());
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', onResize);
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', finishIfHidden);
    motion.addEventListener('change', finishIfReduced);
    void flight.finished.then(settle, () => {});
    return () => {
      animations.forEach((animation) => animation.cancel());
      viewport?.removeEventListener('resize', onResize);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', finishIfHidden);
      motion.removeEventListener('change', finishIfReduced);
    };
  }, [leaving, settle]);

  const from = leaving ? handoff.current : null;
  const landingStyle = from ? { left: from.left, top: from.top, width: from.width } : undefined;

  return (
    <div
      className="auth-entry"
      data-suspended={!visible || undefined}
      style={{ '--welcome-form-delay': `${loginRevealDelayMs}ms` } as CSSProperties}
    >
      {(!showWelcome || leaving) &&
        (opensWorkspace ? (
          <div inert={leaving} aria-hidden={leaving || undefined}>
            {workspace}
          </div>
        ) : (
          <AuthFlow welcomeHandoff={leaving} loginMarkRef={loginMark} />
        ))}
      {showWelcome && (
        <main
          ref={scene}
          className="welcome-scene"
          data-leaving={leaving || undefined}
          inert={leaving}
          aria-hidden={leaving || undefined}
        >
          <div ref={backdrop} className="welcome-backdrop" aria-hidden="true">
            <div className="welcome-wall" />
          </div>
          <div ref={title} className="welcome-title-slot">
            <WelcomeWordmark />
          </div>
          <div ref={hero} className="welcome-hero" style={landingStyle} aria-hidden="true">
            <div ref={floatingMark} className="welcome-mark">
              {leaving && !opensWorkspace && <img src={welcomeMarkDark} alt="" />}
              <img
                ref={polishedMark}
                className="welcome-polished"
                src={metalMark}
                alt=""
                fetchPriority="high"
              />
            </div>
          </div>
          <div ref={action} className="welcome-action">
            <p className="welcome-hint">欢迎使用您的智能工作台</p>
            <button className="welcome-continue" type="button" onClick={continueToLogin}>
              {queued?<span className="auth-spinner" style={{display:'inline-block',borderColor:'#9996',borderTopColor:'#111'}} aria-label="正在恢复会话"/>:'继续'}
            </button>
          </div>
        </main>
      )}
    </div>
  );
}
