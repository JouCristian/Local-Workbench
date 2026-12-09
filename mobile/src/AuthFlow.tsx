import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  ShieldCheck,
  User,
} from 'lucide-react';
import welcomeMarkDark from '../../src/assets/welcome-mark-dark.svg';
import { normalizeAccountName, useCloudAccount } from './cloud-auth';
import type { ScreenTransition } from './navigation';
import { AuthLegalSheet, type LegalDocument } from './AuthLegalSheet';
import { refreshViewport } from './platform';
import './auth.css';

const RESEND_COOLDOWN_SECONDS = 60;
const PASSWORD_MIN_LENGTH = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type FlowView =
  | 'login'
  | 'register-email'
  | 'register-otp'
  | 'reset-email'
  | 'reset-otp'
  | 'reset-password';

type AuthView =
  | FlowView
  | 'register-details'
  | 'register-success'
  | 'reset-success'
  | 'confirmation'
  | 'setup'
  | 'error';

const viewDepth: Record<AuthView, number> = {
  login: 0,
  'register-email': 1,
  'reset-email': 1,
  confirmation: 1,
  error: 1,
  'register-otp': 2,
  'reset-otp': 2,
  'register-details': 3,
  'reset-password': 3,
  setup: 3,
  'register-success': 4,
  'reset-success': 4,
};

const viewTitle: Record<AuthView, string> = {
  login: '登录',
  'register-email': '注册账号',
  'register-otp': '验证邮箱',
  'register-details': '设置账户信息',
  'register-success': '账户创建成功',
  'reset-email': '找回密码',
  'reset-otp': '验证邮箱',
  'reset-password': '设置新密码',
  'reset-success': '密码重置成功',
  confirmation: '确认邮件验证',
  setup: '设置账户名称',
  error: '云端连接异常',
};

const emailLinkLabels = {
  invite: {
    title: '确认测试账户邀请',
    subtitle: '点击下方按钮以确认邮件邀请并继续设置密码。',
    accept: '继续设置密码',
  },
  recovery: {
    title: '确认密码重置链接',
    subtitle: '点击下方按钮以确认本次重置请求并设置新密码。',
    accept: '继续重置密码',
  },
  signup: {
    title: '确认邮箱验证链接',
    subtitle: '点击下方按钮以确认邮箱归属并继续完成账户设置。',
    accept: '继续验证邮箱',
  },
} as const;

function getAuthTransition(prev: AuthView, next: AuthView): ScreenTransition {
  if (prev === next || next === 'register-success' || next === 'reset-success') return 'fade';
  if ((prev === 'register-success' || prev === 'reset-success') && next === 'login') return 'pop';
  if (viewDepth[next] > viewDepth[prev]) return 'push';
  if (viewDepth[next] < viewDepth[prev]) return 'pop';
  return 'fade';
}

function getStepHeaderMeta(
  view: AuthView,
  isInvite: boolean,
): { title: string; step: 1 | 2 | 3 } | null {
  switch (view) {
    case 'register-email':
      return { title: '创建账户', step: 1 };
    case 'register-otp':
      return { title: '创建账户', step: 2 };
    case 'register-details':
      return { title: '创建账户', step: 3 };
    case 'reset-email':
      return { title: '找回密码', step: 1 };
    case 'reset-otp':
      return { title: '找回密码', step: 2 };
    case 'reset-password':
      return { title: isInvite ? '设置密码' : '找回密码', step: 3 };
    case 'reset-success':
      return { title: '找回密码', step: 3 };
    default:
      return null;
  }
}

function isEmailFormatValid(input: string): boolean {
  const trimmed = input.trim();
  return trimmed.length <= 254 && EMAIL_RE.test(trimmed);
}

function isAccountNameLocallyValid(input: string): boolean {
  if (!input.trim()) return false;
  try {
    normalizeAccountName(input);
    return true;
  } catch {
    return false;
  }
}

function passwordChecks(password: string, confirm: string) {
  return {
    minLength: password.length >= PASSWORD_MIN_LENGTH && password.length <= 128,
    letterAndDigit: /[A-Za-z]/.test(password) && /\d/.test(password),
    matches: password.length > 0 && password === confirm,
  };
}

const isAppleTouchDevice = () =>
  typeof navigator !== 'undefined' &&
  ('standalone' in navigator || /iPhone|iPad|iPod/i.test(navigator.userAgent));

/**
 * Prevents iOS Safari / standalone PWA WebKit from firing its native scroll-to-caret
 * viewport pan by temporarily projecting the target input's rect near the top edge
 * during the synchronous focus() call and restoring it before paint.
 */
function focusProtectedInput(field: HTMLInputElement) {
  const viewport = window.visualViewport;
  const anchor = (viewport?.offsetTop ?? 0) + Math.min(80, (viewport?.height ?? innerHeight) / 4);
  const lift = Math.max(0, field.getBoundingClientRect().top - anchor);
  const previousTransform = field.style.transform;
  const previousTransition = field.style.transition;
  if (lift > 0) {
    field.style.transition = 'none';
    field.style.transform = `translateY(${-lift}px)`;
  }
  field.focus({ preventScroll: true });
  field.style.transform = previousTransform;
  field.style.transition = previousTransition;
}

/**
 * Neutralizes any residual iOS WebKit visualViewport pan synchronously and only applies
 * a gentle GPU-composited translate3d lift when the focused input would genuinely
 * be occluded by the soft keyboard.
 */
function useAuthKeyboardMotion(frameRef: RefObject<HTMLDivElement | null>, viewKey: AuthView) {
  const resetRef = useRef<() => void>(() => {});

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    const vv = window.visualViewport;
    let restingHeight = Math.max(window.innerHeight, vv?.height ?? window.innerHeight);
    let lastWidth = vv?.width ?? window.innerWidth;
    let appliedShift = 0;
    let rafId = 0;
    let blurTimer = 0;
    let tapStart: { x: number; y: number; input: HTMLInputElement | null; bgTap: boolean } | null =
      null;

    const setVar = (name: string, value: string) => {
      if (frame.style.getPropertyValue(name) !== value) {
        frame.style.setProperty(name, value);
      }
    };

    const syncPan = () => {
      if (!vv) return;
      const offsetTop = Math.max(0, vv.offsetTop || Math.max(0, vv.pageTop - window.scrollY));
      setVar('--auth-vv-top', offsetTop >= 0.5 ? `${offsetTop}px` : '0px');
    };

    const setShift = (shiftPx: number, padPx: number) => {
      const nextShift = Math.max(0, Math.round(shiftPx));
      const nextPad = Math.max(0, Math.round(padPx));
      appliedShift = nextShift;
      setVar('--auth-kb-shift', nextShift > 0 ? `${-nextShift}px` : '0px');
      setVar('--auth-kb-pad', nextPad > 0 ? `${nextPad}px` : '0px');
    };

    resetRef.current = () => {
      setVar('--auth-vv-top', '0px');
      setShift(0, 0);
    };

    const getFocusedInput = (): HTMLInputElement | null => {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && frame.contains(active)) return active;
      return null;
    };

    const update = () => {
      rafId = 0;
      syncPan();

      const width = vv?.width ?? window.innerWidth;
      const visibleHeight = vv?.height ?? window.innerHeight;
      if (Math.abs(width - lastWidth) > 2) {
        lastWidth = width;
        restingHeight = Math.max(window.innerHeight, visibleHeight);
      }

      const focused = getFocusedInput();
      if (!focused) {
        restingHeight = Math.max(restingHeight, visibleHeight, window.innerHeight);
        setShift(0, 0);
        return;
      }

      const kbHeight = Math.max(0, restingHeight - visibleHeight);
      if (kbHeight < 110) {
        setShift(0, 0);
        return;
      }

      const screen = frame.querySelector<HTMLElement>('.auth-screen[data-current]');
      const scroll = screen?.querySelector<HTMLElement>('.auth-scroll');
      if (!scroll) {
        setShift(0, kbHeight);
        return;
      }

      const scrollRect = scroll.getBoundingClientRect();
      const inputRect = focused.getBoundingClientRect();
      // Recover unshifted coordinates relative to the visual viewport so repeated events never oscillate.
      const unshiftedInputBottom = inputRect.bottom + appliedShift;
      const unshiftedInputTop = inputRect.top + appliedShift;
      const frameTop = frame.getBoundingClientRect().top;
      const visibleBottom = frameTop + visibleHeight;

      // Only glide upward if the focused field comes within 32px of (or falls behind) the keyboard.
      const neededLift = Math.max(0, unshiftedInputBottom - (visibleBottom - 32));
      const maxSafeLift = Math.max(0, unshiftedInputTop - (scrollRect.top + 14));
      const targetLift = Math.min(neededLift, maxSafeLift);

      setShift(targetLift, kbHeight);
    };

    const schedule = () => {
      syncPan();
      if (!rafId) rafId = window.requestAnimationFrame(update);
    };

    const resolveTargetInput = (target: Element | null): HTMLInputElement | null => {
      if (!target || target.closest('button, a')) return null;
      if (target instanceof HTMLInputElement) return target;
      const label = target.closest('label');
      if (label) return label.querySelector('input');
      const fieldBox = target.closest('.auth-field, .auth-labeled-field');
      return fieldBox ? fieldBox.querySelector('input') : null;
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || !(event.target instanceof Element)) {
        tapStart = null;
        return;
      }
      const touch = event.touches[0];
      const targetInput = resolveTargetInput(event.target);
      const interactive = Boolean(event.target.closest('button, a, input, label, [role="button"]'));
      tapStart = {
        x: touch.clientX,
        y: touch.clientY,
        input: targetInput && !targetInput.disabled ? targetInput : null,
        bgTap: !interactive && Boolean(getFocusedInput()),
      };
    };

    const onTouchEnd = (event: TouchEvent) => {
      const start = tapStart;
      tapStart = null;
      if (!start || event.touches.length || !event.changedTouches.length) return;
      const touch = event.changedTouches[0];
      if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10) return;

      if (start.input && isAppleTouchDevice() && document.activeElement !== start.input) {
        event.preventDefault();
        focusProtectedInput(start.input);
        return;
      }

      if (start.bgTap) {
        getFocusedInput()?.blur();
      }
    };

    const onTouchCancel = () => {
      tapStart = null;
    };

    const onFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLInputElement)) return;
      if (blurTimer) {
        window.clearTimeout(blurTimer);
        blurTimer = 0;
      }
      schedule();
    };

    const onFocusOut = () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        blurTimer = 0;
        schedule();
      }, 90);
    };

    setVar('--auth-vv-top', '0px');
    setShift(0, 0);
    frame.addEventListener('touchstart', onTouchStart, { passive: true });
    frame.addEventListener('touchend', onTouchEnd, { passive: false });
    frame.addEventListener('touchcancel', onTouchCancel, { passive: true });
    frame.addEventListener('focusin', onFocusIn);
    frame.addEventListener('focusout', onFocusOut);
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (blurTimer) window.clearTimeout(blurTimer);
      frame.removeEventListener('touchstart', onTouchStart);
      frame.removeEventListener('touchend', onTouchEnd);
      frame.removeEventListener('touchcancel', onTouchCancel);
      frame.removeEventListener('focusin', onFocusIn);
      frame.removeEventListener('focusout', onFocusOut);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      setVar('--auth-vv-top', '0px');
      setShift(0, 0);
    };
  }, [frameRef]);

  useEffect(() => {
    resetRef.current();
  }, [viewKey]);
}

export function OneStrokeCheck({
  strokeWidth = 1.75,
  className = '',
  large = false,
  durationScale = 1,
  animated = true,
  onDrawn,
}: {
  strokeWidth?: number;
  className?: string;
  large?: boolean;
  durationScale?: number;
  animated?: boolean;
  onDrawn?: () => void;
}) {
  const icon = useRef<SVGSVGElement>(null);

  useLayoutEffect(() => {
    const svg = icon.current;
    if (!svg || !animated) return;
    if (prefersReducedMotionNow() || !svg.animate) {
      onDrawn?.();
      return;
    }
    const ring = svg.querySelector<SVGPathElement>('.auth-stroke-ring');
    const tick = svg.querySelector<SVGPathElement>('.auth-stroke-tick');
    if (!ring || !tick) return;

    const delay = parseFloat(getComputedStyle(svg).getPropertyValue('--check-delay')) || 0;
    const strokes = [
      { path: ring, duration: large ? 680 : 300 },
      { path: tick, duration: large ? 400 : 220 },
    ];
    let running = true;
    let animation: Animation | undefined;
    for (const { path } of strokes) path.style.visibility = 'hidden';

    function restoreStrokes() {
      running = false;
      animation?.cancel();
      for (const { path } of strokes) {
        path.style.removeProperty('visibility');
        path.style.removeProperty('stroke-dasharray');
      }
    }

    const draw = async () => {
      for (const { path, duration } of strokes) {
        if (!running) return;
        // Keep both round dash caps outside the path before drawing starts.
        const padding = strokeWidth * 2;
        const dash = path.getTotalLength() + 2 * padding;
        path.style.strokeDasharray = dash + 'px';
        const current = path.animate(
          [{ strokeDashoffset: dash + padding + 'px' }, { strokeDashoffset: padding + 'px' }],
          { duration: duration * durationScale, easing: AUTH_EASE, fill: 'both' },
        );
        animation = current;
        path.style.removeProperty('visibility');
        await current.finished;
        if (!running) return;
        path.style.removeProperty('stroke-dasharray');
        current.cancel();
      }
      if (running) {
        svg.dataset.drawn = '';
        onDrawn?.();
      }
    };

    const timer = window.setTimeout(() => {
      void draw().catch(() => {
        if (!running) return;
        restoreStrokes();
        onDrawn?.();
      });
    }, delay);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const stopForReducedMotion = () => {
      if (motion.matches && running) {
        restoreStrokes();
        onDrawn?.();
      }
    };
    motion.addEventListener('change', stopForReducedMotion);

    return () => {
      window.clearTimeout(timer);
      motion.removeEventListener('change', stopForReducedMotion);
      delete svg.dataset.drawn;
      restoreStrokes();
    };
  }, [animated, durationScale, large, onDrawn, strokeWidth]);

  return (
    <svg
      ref={icon}
      viewBox="0 0 24 24"
      fill="none"
      className={'auth-stroke ' + className}
      aria-hidden="true"
    >
      <path
        className="auth-stroke-ring"
        d="M12 2a10 10 0 1 1 0 20a10 10 0 1 1 0-20Z"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
      <path
        className="auth-stroke-tick"
        d="M7.6 12.15L10.55 15.15L16.55 9.15"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckBadge() {
  return (
    <span className="auth-valid-check" aria-hidden="true">
      <OneStrokeCheck />
    </span>
  );
}

function AuthBrandLockup({
  variant,
  markRef,
  splitName = false,
}: {
  variant: 'hero' | 'footer';
  markRef?: RefObject<HTMLImageElement | null>;
  splitName?: boolean;
}) {
  const size = variant === 'hero' ? 50 : 22;
  return (
    <div className={`auth-brand auth-brand-${variant}`}>
      <img ref={markRef} src={welcomeMarkDark} alt="" width={size} height={size} decoding="async" />
      <span className="auth-brand-name">
        {splitName ? (
          <>
            <span className="auth-brand-spoken">Local Workbench</span>
            <span aria-hidden="true">
              {['Local', 'Workbench'].map((word, wordIndex) => (
                <span className="auth-brand-word" key={word}>
                  {Array.from(word, (letter, index) => (
                    <span
                      className="auth-brand-letter"
                      key={index}
                      style={{ '--brand-letter': index + wordIndex * 5 } as CSSProperties}
                    >
                      {letter}
                    </span>
                  ))}
                </span>
              ))}
            </span>
          </>
        ) : (
          'Local Workbench'
        )}
      </span>
    </div>
  );
}

// QuartzCore's CAMediaTimingFunctionName.default.
const AUTH_SYSTEM_EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';
const AUTH_NAVIGATION_MS = 420;
export const AUTH_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

export function prefersReducedMotionNow(): boolean {
  return (
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.hasAttribute('data-reduced-motion') ||
    document.documentElement.dataset.pageTransition === 'off'
  );
}

/**
 * Auth-specific Push / Pop motion:
 * Push and pop keep the sliding page, background, and first-step header on
 * the same timeline so the depth effect settles as the page reaches its edge.
 */
function useAuthScreenMotion<T extends HTMLElement>(
  previous: AuthView | null,
  kind: ScreenTransition,
  headerMotion: 'enter' | 'leave' | undefined,
  onSettled: () => void,
) {
  const incoming = useRef<T>(null);
  const outgoing = useRef<T>(null);
  const stepHeader = useRef<HTMLDivElement>(null);
  const running = useRef<Animation[]>([]);

  useLayoutEffect(() => {
    const next = incoming.current;
    const last = outgoing.current;
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    if (!previous || !next || !last || prefersReducedMotionNow()) {
      running.current.forEach((animation) => animation.cancel());
      running.current = [];
      if (previous) onSettled();
      return;
    }

    const mode = document.documentElement.dataset.pageTransition;
    const scale = mode === 'snappy' ? 0.7 : 1;
    const timing: KeyframeAnimationOptions = {
      duration: Math.round((kind === 'fade' ? 320 : AUTH_NAVIGATION_MS) * scale),
      easing: kind === 'fade' ? AUTH_EASE : AUTH_SYSTEM_EASE,
      fill: 'both',
    };

    running.current.forEach((animation) => animation.cancel());

    const clearFrame = { transform: 'translate3d(0, 0, 0)', opacity: 1, filter: 'blur(0px)' };
    const blurredDepth = {
      transform: 'translate3d(0, 0, 0)',
      opacity: 0.42,
      filter: 'blur(8px)',
    };
    const offRight = { transform: 'translate3d(100%, 0, 0)', opacity: 1, filter: 'blur(0px)' };

    const enterTiming = { ...timing, id: 'auth-enter' };
    const leaveTiming = { ...timing, id: 'auth-leave' };
    const animations =
      kind === 'push'
        ? [
            next.animate([offRight, clearFrame], enterTiming),
            last.animate([clearFrame, blurredDepth], leaveTiming),
          ]
        : kind === 'pop'
          ? [
              next.animate([blurredDepth, clearFrame], enterTiming),
              last.animate([clearFrame, offRight], leaveTiming),
            ]
          : [
              next.animate([{ opacity: 0 }, { opacity: 1 }], enterTiming),
              last.animate([{ opacity: 1 }, { opacity: 0 }], leaveTiming),
            ];

    const header = stepHeader.current;
    if (header && headerMotion) {
      const from = headerMotion === 'enter' ? offRight : clearFrame;
      const to = headerMotion === 'enter' ? clearFrame : offRight;
      animations.push(header.animate([from, to], { ...timing, id: 'auth-step-header' }));
    }
    running.current = animations;
    let latest = true;
    const complete = () => {
      if (latest) onSettled();
    };
    const onMotionPreference = () => {
      if (preference.matches) complete();
    };
    void Promise.all(animations.map((animation) => animation.finished)).then(complete, () => {});
    preference.addEventListener('change', onMotionPreference);
    return () => {
      latest = false;
      animations.forEach((animation) => animation.cancel());
      preference.removeEventListener('change', onMotionPreference);
    };
  }, [previous, kind, headerMotion, onSettled]);

  return { incoming, outgoing, stepHeader };
}

function StepHeader({
  title,
  step,
  filledStep,
  headerRef,
  leaving,
  onBack,
  backDisabled,
}: {
  title: string;
  step: 1 | 2 | 3;
  filledStep: 0 | 1 | 2 | 3;
  headerRef: RefObject<HTMLDivElement | null>;
  leaving: boolean;
  onBack?: () => void;
  backDisabled?: boolean;
}) {
  return (
    <div
      ref={headerRef}
      className="auth-chrome-top"
      inert={leaving}
      aria-hidden={leaving || undefined}
    >
      <header className="auth-topbar">
        {onBack ? (
          <button type="button" className="auth-back-btn" onClick={onBack} disabled={backDisabled}>
            <ChevronLeft aria-hidden="true" />
            <span>返回</span>
          </button>
        ) : (
          <span />
        )}
        <span className="auth-topbar-title">{title}</span>
        <span
          key={`${title}-${step}`}
          className="auth-step-indicator"
          aria-label={`第 ${step} 步，共 3 步`}
        >
          {step} / 3
        </span>
      </header>
      <div
        className="auth-progress"
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={3}
        aria-valuenow={step}
      >
        {[1, 2, 3].map((segment) => (
          <div
            key={segment}
            className="auth-progress-track"
            data-filled={segment <= filledStep ? '' : undefined}
            data-active={segment === filledStep && filledStep > 0 ? '' : undefined}
          >
            <span className="auth-progress-fill" />
            {segment === filledStep && filledStep > 0 && (
              <span key={`sheen-${title}-${filledStep}`} className="auth-progress-sheen" />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function GlowingTile({ icon, badge }: { icon: ReactNode; badge?: ReactNode }) {
  return (
    <div className="auth-icon-wrap auth-enter-1" aria-hidden="true">
      <div className="auth-icon-tile">
        {icon}
        {badge && <span className="auth-icon-badge">{badge}</span>}
      </div>
    </div>
  );
}

function SuccessCheckHero() {
  return (
    <div className="auth-success-hero" aria-hidden="true">
      <OneStrokeCheck className="auth-success-check" strokeWidth={1.15} large />
    </div>
  );
}

function PrimaryButton({
  label,
  loadingLabel,
  busy,
  disabled,
  showArrow,
  type = 'submit',
  onClick,
}: {
  label: string;
  loadingLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  showArrow?: boolean;
  type?: 'submit' | 'button';
  onClick?: () => void;
}) {
  return (
    <button
      type={type}
      className="auth-primary-btn"
      disabled={busy || disabled}
      aria-busy={busy || undefined}
      onClick={onClick}
    >
      {busy && <span className="auth-spinner" aria-hidden="true" />}
      <span>{busy ? (loadingLabel ?? label) : label}</span>
      {showArrow && !busy && <ArrowRight size={20} aria-hidden="true" />}
    </button>
  );
}

function OtpCodeInput({
  value,
  onChange,
  hasError,
  shakeKey,
  disabled,
}: {
  value: string;
  onChange: (next: string) => void;
  hasError: boolean;
  shakeKey: number;
  disabled: boolean;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [shaking, setShaking] = useState(false);

  useEffect(() => {
    if (shakeKey <= 0) return;
    setShaking(false);
    const id = window.requestAnimationFrame(() => setShaking(true));
    return () => window.cancelAnimationFrame(id);
  }, [shakeKey]);

  return (
    <label
      className="auth-otp-group"
      data-shake={shaking || undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setShaking(false);
      }}
    >
      <input
        className="auth-otp-input"
        type="text"
        inputMode="numeric"
        pattern="[0-9]{6}"
        autoComplete="one-time-code"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        value={value}
        disabled={disabled}
        aria-label="邮箱验证码"
        aria-invalid={hasError || undefined}
        onFocus={(event) => setActiveIndex(event.currentTarget.selectionStart ?? value.length)}
        onSelect={(event) => setActiveIndex(event.currentTarget.selectionStart ?? value.length)}
        onChange={(event) => {
          const clean = event.currentTarget.value.replace(/\D/g, '').slice(0, 6);
          onChange(clean);
          setActiveIndex(
            Math.min(event.currentTarget.selectionStart ?? clean.length, clean.length),
          );
        }}
      />
      {Array.from({ length: 6 }, (_, index) => (
        <span
          key={index}
          className="auth-otp-cell"
          aria-hidden="true"
          data-active={index === Math.min(activeIndex, 5) || undefined}
          data-filled={Boolean(value[index]) || undefined}
          data-error={hasError || undefined}
        >
          {value[index] && (
            <span key={value[index]} className="auth-otp-digit">
              {value[index]}
            </span>
          )}
        </span>
      ))}
    </label>
  );
}

function PasswordChecklist({ password, confirm }: { password: string; confirm: string }) {
  const checks = passwordChecks(password, confirm);
  const items = [
    { label: `至少 ${PASSWORD_MIN_LENGTH} 个字符`, met: checks.minLength },
    { label: '包含字母和数字', met: checks.letterAndDigit },
    { label: '两次输入的密码一致', met: checks.matches },
  ];
  return (
    <ul className="auth-checklist" aria-label="密码要求">
      {items.map((item) => (
        <li key={item.label} className="auth-check-item" data-met={item.met ? '' : undefined}>
          <span className="auth-check-circle" aria-hidden="true">
            {item.met && <OneStrokeCheck />}
          </span>
          <span>{item.label}</span>
        </li>
      ))}
    </ul>
  );
}

export function AuthFlow({
  welcomeHandoff = false,
  loginMarkRef,
}: {
  welcomeHandoff?: boolean;
  loginMarkRef?: RefObject<HTMLImageElement | null>;
}) {
  const cloud = useCloudAccount();
  const [legalDocument, setLegalDocument] = useState<LegalDocument>();
  const { state, notice } = cloud;

  const [flowView, setFlowView] = useState<FlowView>('login');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  const [regEmail, setRegEmail] = useState('');
  const [regOtp, setRegOtp] = useState('');
  const [regName, setRegName] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirm, setShowRegConfirm] = useState(false);

  const [resetEmail, setResetEmail] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirm, setResetConfirm] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const [setupName, setSetupName] = useState('');
  const [confirmLinkEmail, setConfirmLinkEmail] = useState('');

  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState('');
  const [otpError, setOtpError] = useState(false);
  const [otpShakeKey, setOtpShakeKey] = useState(0);
  const [formShaking, setFormShaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [welcomeArrival, setWelcomeArrival] = useState(welcomeHandoff);

  const frameRef = useRef<HTMLDivElement>(null);
  const loginHeading = useRef<HTMLHeadingElement>(null);
  const edgeSwipe = useRef<{ x: number; y: number } | null>(null);

  const effectiveView: AuthView =
    state.status === 'confirmation'
      ? 'confirmation'
      : state.status === 'setup'
        ? 'setup'
        : state.status === 'error'
          ? 'error'
          : state.status === 'register-resume'
            ? 'register-details'
            : state.status === 'register-success'
              ? 'register-success'
              : state.status === 'reset-success'
                ? 'reset-success'
                : state.status === 'recovery' || state.status === 'invite'
                  ? 'reset-password'
                  : flowView;

  useAuthKeyboardMotion(frameRef, effectiveView);
  if (welcomeArrival && effectiveView !== 'login') setWelcomeArrival(false);

  const [transition, setTransition] = useState<{
    current: AuthView;
    previous: AuthView | null;
    kind: ScreenTransition;
    foreground: AuthView;
  }>({
    current: effectiveView,
    previous: null,
    kind: 'fade',
    foreground: effectiveView,
  });

  if (transition.current !== effectiveView) {
    const nextKind = getAuthTransition(transition.current, effectiveView);
    setTransition({
      current: effectiveView,
      previous: transition.current,
      kind: nextKind,
      foreground: nextKind === 'pop' ? transition.current : effectiveView,
    });
  }

  const settleView = useCallback(() => {
    setTransition((prev) => ({ ...prev, previous: null }));
  }, []);

  const targetStepMeta = getStepHeaderMeta(transition.current, state.status === 'invite');
  const prevStepMeta = transition.previous
    ? getStepHeaderMeta(transition.previous, state.status === 'invite')
    : null;
  const headerMotion =
    transition.previous && targetStepMeta && !prevStepMeta
      ? 'enter'
      : prevStepMeta && !targetStepMeta
        ? 'leave'
        : undefined;
  const {
    incoming: currentScreenRef,
    outgoing: previousScreenRef,
    stepHeader,
  } = useAuthScreenMotion<HTMLDivElement>(
    transition.previous,
    transition.kind,
    headerMotion,
    settleView,
  );

  useLayoutEffect(() => {
    if (transition.current === 'login' && !welcomeHandoff) {
      loginHeading.current?.focus({ preventScroll: true });
    }
  }, [transition.current, welcomeHandoff]);

  const [filledStep, setFilledStep] = useState<0 | 1 | 2 | 3>(() =>
    targetStepMeta && prefersReducedMotionNow() ? targetStepMeta.step : 0,
  );

  useEffect(() => {
    if (!targetStepMeta) {
      if (!prevStepMeta) setFilledStep(0);
      return;
    }
    if (prefersReducedMotionNow()) {
      setFilledStep(targetStepMeta.step);
      return;
    }
    // Entering Step 1 from Login (or advancing forward): wait until the new page is fully settled before lighting the bar.
    if (transition.previous) {
      if (!prevStepMeta) {
        setFilledStep(0);
        return;
      }
      if (targetStepMeta.step < prevStepMeta.step) {
        setFilledStep(targetStepMeta.step);
        return;
      }
      setFilledStep(prevStepMeta.step);
      return;
    }
    // Page has settled cleanly in front of the user: trigger the deliberate Apple-curve blue fill on next frame.
    let innerFrame = 0;
    const outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        setFilledStep(targetStepMeta.step);
      });
    });
    return () => {
      window.cancelAnimationFrame(outerFrame);
      if (innerFrame) window.cancelAnimationFrame(innerFrame);
    };
  }, [targetStepMeta?.title, targetStepMeta?.step, transition.previous, prevStepMeta?.step]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((value) => (value > 1 ? value - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  useEffect(() => {
    if (state.status === 'register-resume') {
      setRegEmail(state.email);
      if (state.accountName) setRegName(state.accountName);
    } else if (state.status === 'setup' && state.name) {
      setSetupName(state.name);
    } else if (state.status === 'register-success') {
      setLoginEmail(state.email);
      setLoginPassword('');
    } else if (state.status === 'reset-success') {
      setLoginEmail(state.email);
      setLoginPassword('');
    }
  }, [state]);

  useLayoutEffect(() => {
    document.title = `${viewTitle[effectiveView]} · Local Workbench`;
    refreshViewport();
  }, [effectiveView]);

  async function run(
    action: () => Promise<void>,
    opts?: { shakeOtpOnError?: boolean; shakeFormOnError?: boolean },
  ) {
    if (busy) return;
    setBusy(true);
    setError('');
    setOtpError(false);
    try {
      await action();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '操作未完成，请重试。';
      setError(msg);
      if (opts?.shakeOtpOnError) {
        setOtpError(true);
        setOtpShakeKey((k) => k + 1);
      } else if (opts?.shakeFormOnError !== false) {
        setFormShaking(false);
        window.requestAnimationFrame(() => setFormShaking(true));
      }
    } finally {
      setBusy(false);
    }
  }

  function goTo(next: FlowView) {
    setError('');
    setOtpError(false);
    setFormShaking(false);
    cloud.clearNotice();
    setFlowView(next);
  }

  function returnToLoginFromSuccess(prefillEmail?: string) {
    setError('');
    setOtpError(false);
    setFormShaking(false);
    if (prefillEmail) setLoginEmail(prefillEmail);
    setLoginPassword('');
    setRegOtp('');
    setRegPassword('');
    setRegConfirm('');
    setResetOtp('');
    setResetPassword('');
    setResetConfirm('');
    setFlowView('login');
    cloud.acknowledgeSuccess();
  }

  function handleBackFor(view: AuthView): (() => void) | undefined {
    if (view === 'register-email') return () => goTo('login');
    if (view === 'register-otp') {
      return () => {
        setRegOtp('');
        goTo('register-email');
      };
    }
    if (view === 'register-details') {
      return () => {
        void run(
          async () => {
            await cloud.cancelRegistration();
            setRegOtp('');
            setRegName('');
            setRegPassword('');
            setRegConfirm('');
            setCooldown(0);
            setFlowView('register-email');
          },
          { shakeFormOnError: false },
        );
      };
    }
    if (view === 'reset-email') return () => goTo('login');
    if (view === 'reset-otp') {
      return () => {
        setResetOtp('');
        goTo('reset-email');
      };
    }
    if (view === 'reset-password') {
      if (state.status === 'recovery' || state.status === 'invite') {
        return () => {
          void run(
            async () => {
              await cloud.logout();
              setResetPassword('');
              setResetConfirm('');
              setFlowView('login');
            },
            { shakeFormOnError: false },
          );
        };
      }
      return () => {
        setResetPassword('');
        setResetConfirm('');
        goTo('reset-email');
      };
    }
    if (view === 'reset-success') {
      return () =>
        returnToLoginFromSuccess(state.status === 'reset-success' ? state.email : resetEmail);
    }
    return undefined;
  }

  function renderErrorBanner(active: boolean, extraNotice?: string) {
    if (!active) return null;
    if (error) {
      return (
        <div className="auth-banner auth-banner-error" role="alert">
          <AlertCircle aria-hidden="true" />
          <span>{error}</span>
        </div>
      );
    }
    const text = extraNotice || notice;
    if (text) {
      return (
        <div className="auth-banner auth-banner-notice" role="status">
          <ShieldCheck aria-hidden="true" />
          <span>{text}</span>
        </div>
      );
    }
    return null;
  }

  function renderView(view: AuthView, active: boolean) {
    const shakeAttr = active && formShaking ? '' : undefined;
    const clearFormShake = () => setFormShaking(false);

    /* 1. 独立登录界面 */
    if (view === 'login') {
      const emailValid = isEmailFormatValid(loginEmail);
      return (
        <div className="auth-scroll">
          <div className="auth-content auth-content-login auth-content-login-home">
            <div className="auth-login-brand" data-login-layer="0">
              <AuthBrandLockup
                variant="hero"
                markRef={active ? loginMarkRef : undefined}
                splitName={welcomeArrival}
              />
            </div>
            <header className="auth-header">
              <h1
                ref={active ? loginHeading : undefined}
                tabIndex={-1}
                className="auth-title auth-login-title"
                data-login-layer="1"
              >
                欢迎回来
              </h1>
              <p className="auth-subtitle" data-login-layer="2">
                登录你的个人工作台
              </p>
            </header>

            <form
              className="auth-form"
              data-shake={shakeAttr}
              onAnimationEnd={clearFormShake}
              noValidate
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                void run(async () => {
                  if (!loginEmail.trim()) throw new Error('请输入有效的邮箱地址。');
                  if (!loginPassword) throw new Error('请输入密码。');
                  await cloud.login(loginEmail, loginPassword);
                  setLoginPassword('');
                });
              }}
            >
              <label
                className="auth-field"
                data-login-layer="3"
                data-error={active && error && !emailValid ? '' : undefined}
              >
                <span className="auth-field-icon" aria-hidden="true">
                  <Mail />
                </span>
                <span className="auth-field-divider" aria-hidden="true" />
                <input
                  name="email"
                  type="email"
                  placeholder="邮箱地址"
                  aria-label="邮箱地址"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={254}
                  value={loginEmail}
                  onChange={(e) => {
                    setLoginEmail(e.target.value);
                    if (error) setError('');
                  }}
                  required
                />
                {emailValid && <CheckBadge />}
              </label>

              <div className="auth-field" data-login-layer="4">
                <span className="auth-field-icon" aria-hidden="true">
                  <Lock />
                </span>
                <span className="auth-field-divider" aria-hidden="true" />
                <input
                  name="password"
                  type={showLoginPassword ? 'text' : 'password'}
                  placeholder="密码"
                  aria-label="密码"
                  autoComplete="current-password"
                  maxLength={128}
                  value={loginPassword}
                  onChange={(e) => {
                    setLoginPassword(e.target.value);
                    if (error) setError('');
                  }}
                  required
                />
                <button
                  type="button"
                  className="auth-eye-btn"
                  aria-label={showLoginPassword ? '隐藏密码' : '显示密码'}
                  onClick={() => setShowLoginPassword((v) => !v)}
                >
                  {showLoginPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </button>
              </div>

              <div className="auth-forgot-row" data-login-layer="5">
                <button
                  type="button"
                  className="auth-link-btn"
                  disabled={busy}
                  onClick={() => {
                    if (loginEmail && !resetEmail) setResetEmail(loginEmail);
                    goTo('reset-email');
                  }}
                >
                  忘记密码?
                </button>
              </div>

              {renderErrorBanner(active)}

              <div data-login-layer="6">
                <PrimaryButton label="登录" loadingLabel="正在登录…" busy={busy} showArrow />
              </div>
            </form>

            <div className="auth-inline-prompt" data-login-layer="7">
              <span>还没有账户？</span>
              <button
                type="button"
                className="auth-link-btn"
                disabled={busy}
                onClick={() => goTo('register-email')}
              >
                创建账户
              </button>
            </div>

            <footer className="auth-footer" data-login-layer="8">
              <button type="button" onClick={() => setLegalDocument('privacy')}>
                隐私政策
              </button>
              <span aria-hidden="true">·</span>
              <button type="button" onClick={() => setLegalDocument('terms')}>
                使用条款
              </button>
            </footer>
          </div>
        </div>
      );
    }

    /* 2. 注册：输入邮箱 (1 / 3) */
    if (view === 'register-email') {
      const emailValid = isEmailFormatValid(regEmail);
      return (
        <div className="auth-scroll auth-scroll-stepped">
          <div className="auth-content auth-content-step">
            <GlowingTile icon={<Mail />} />
            <header className="auth-header auth-enter-2">
              <h1 className="auth-title">注册账号</h1>
              <p className="auth-subtitle">
                当前仅支持邮箱注册，
                <br />
                我们将向你输入的邮箱发送验证码。
              </p>
            </header>

            <form
              className="auth-form auth-enter-3"
              data-shake={shakeAttr}
              onAnimationEnd={clearFormShake}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  const normalized = await cloud.registerStart(regEmail);
                  setRegEmail(normalized);
                  setRegOtp('');
                  setRegName('');
                  setRegPassword('');
                  setRegConfirm('');
                  setCooldown(RESEND_COOLDOWN_SECONDS);
                  setFlowView('register-otp');
                });
              }}
            >
              <label className="auth-field" data-error={active && error ? '' : undefined}>
                <span className="auth-field-icon" aria-hidden="true">
                  <Mail />
                </span>
                <span className="auth-field-divider" aria-hidden="true" />
                <input
                  name="email"
                  type="email"
                  placeholder="邮箱地址"
                  aria-label="邮箱地址"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={254}
                  value={regEmail}
                  onChange={(e) => {
                    setRegEmail(e.target.value);
                    if (error) setError('');
                  }}
                  required
                />
                {emailValid && <CheckBadge />}
              </label>

              {renderErrorBanner(active)}

              <PrimaryButton label="发送验证码" loadingLabel="正在发送…" busy={busy} />
            </form>

            <div className="auth-secondary-stack auth-enter-4">
              <button
                type="button"
                className="auth-link-btn"
                disabled={busy}
                onClick={() => goTo('login')}
              >
                返回登录
              </button>
            </div>

            <footer className="auth-footer auth-enter-4">
              <ShieldCheck aria-hidden="true" />
              <span>验证码有效期为 10 分钟，60 秒后可重新发送。</span>
            </footer>
          </div>
        </div>
      );
    }

    /* 3. 注册：验证邮箱 (2 / 3) */
    if (view === 'register-otp') {
      return (
        <div className="auth-scroll auth-scroll-stepped">
          <div className="auth-content auth-content-step">
            <GlowingTile icon={<Mail />} badge={<OneStrokeCheck animated={false} />} />
            <header className="auth-header auth-header-compact auth-enter-2">
              <h1 className="auth-title">验证邮箱</h1>
              <p className="auth-subtitle">
                验证码已发送至
                <span className="auth-email-highlight">{regEmail}</span>
              </p>
            </header>

            <form
              className="auth-form auth-enter-3"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void run(
                  async () => {
                    const verifiedEmail = await cloud.registerVerify(regEmail, regOtp);
                    setRegEmail(verifiedEmail);
                    setRegOtp('');
                  },
                  { shakeOtpOnError: true },
                );
              }}
            >
              <OtpCodeInput
                value={regOtp}
                onChange={(next) => {
                  setRegOtp(next);
                  if (otpError) setOtpError(false);
                  if (error) setError('');
                }}
                hasError={otpError}
                shakeKey={otpShakeKey}
                disabled={busy}
              />

              <p className="auth-otp-caption">验证码将在 10 分钟后失效。</p>

              {renderErrorBanner(active)}

              <PrimaryButton label="验证" loadingLabel="正在验证…" busy={busy} />
            </form>

            <div className="auth-secondary-stack auth-enter-4">
              {cooldown > 0 ? (
                <span className="auth-cooldown-text">重新发送（{cooldown} 秒）</span>
              ) : (
                <button
                  type="button"
                  className="auth-link-btn"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      async () => {
                        await cloud.registerResend(regEmail);
                        setCooldown(RESEND_COOLDOWN_SECONDS);
                      },
                      { shakeFormOnError: false },
                    )
                  }
                >
                  重新发送验证码
                </button>
              )}
              <button
                type="button"
                className="auth-link-btn"
                disabled={busy}
                onClick={() => {
                  setRegOtp('');
                  goTo('register-email');
                }}
              >
                更换邮箱
              </button>
            </div>
          </div>
        </div>
      );
    }

    /* 4. 注册：设置账户名称与密码 (3 / 3) */
    if (view === 'register-details') {
      const targetEmail = state.status === 'register-resume' ? state.email : regEmail;
      const passwordReady = state.status === 'register-resume' && state.passwordReady;
      const resumeMessage = state.status === 'register-resume' ? state.message : undefined;
      const nameValid = isAccountNameLocallyValid(regName);
      const checks = passwordChecks(regPassword, regConfirm);

      return (
        <div className="auth-scroll auth-scroll-stepped">
          <div className="auth-content auth-content-dense">
            <GlowingTile icon={<User />} badge={<Plus />} />
            <header className="auth-header auth-header-compact auth-enter-2">
              <h1 className="auth-title">设置账户信息</h1>
              <div className="auth-verified-pill">
                <span className="auth-verified-dot" aria-hidden="true">
                  <OneStrokeCheck strokeWidth={1.75} />
                </span>
                <span>邮箱已验证</span>
                {targetEmail && (
                  <>
                    <span className="auth-verified-email" aria-hidden="true">
                      ·
                    </span>
                    <span className="auth-verified-email">{targetEmail}</span>
                  </>
                )}
              </div>
              <p className="auth-subtitle">
                {passwordReady
                  ? '密码已设置，请更换一个可用的账户名称以完成创建。'
                  : '完成账户名称和密码设置，即可创建你的账户。'}
              </p>
            </header>

            <form
              className="auth-form auth-enter-3"
              data-shake={shakeAttr}
              onAnimationEnd={clearFormShake}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  const normalized = normalizeAccountName(regName);
                  if (!passwordReady) {
                    if (!checks.minLength) {
                      throw new Error(`密码需为 ${PASSWORD_MIN_LENGTH}–128 位字符。`);
                    }
                    if (!checks.letterAndDigit) {
                      throw new Error('密码需同时包含字母和数字。');
                    }
                    if (!checks.matches) {
                      throw new Error('两次输入的密码不一致。');
                    }
                    const confirmedName = await cloud.registerSetName(normalized);
                    setRegName(confirmedName);
                    await cloud.registerComplete(confirmedName, regPassword);
                  } else {
                    await cloud.registerComplete(normalized, '');
                  }
                  setRegPassword('');
                  setRegConfirm('');
                });
              }}
            >
              <label className="auth-labeled-field">
                <span className="auth-labeled-main">
                  <span className="auth-labeled-title">账户名称</span>
                  <input
                    name="accountName"
                    type="text"
                    placeholder="3–32 位字母、数字、连字符或下划线"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={32}
                    value={regName}
                    onChange={(e) => {
                      setRegName(e.target.value);
                      if (error) setError('');
                    }}
                    required
                  />
                </span>
                {nameValid && <CheckBadge />}
              </label>

              {!passwordReady && (
                <>
                  <div className="auth-labeled-field">
                    <label className="auth-labeled-main">
                      <span className="auth-labeled-title">设置密码</span>
                      <input
                        name="password"
                        type={showRegPassword ? 'text' : 'password'}
                        placeholder="请输入登录密码"
                        autoComplete="new-password"
                        maxLength={128}
                        value={regPassword}
                        onChange={(e) => {
                          setRegPassword(e.target.value);
                          if (error) setError('');
                        }}
                        required
                      />
                    </label>
                    <span className="auth-field-actions">
                      <button
                        type="button"
                        className="auth-eye-btn"
                        aria-label={showRegPassword ? '隐藏密码' : '显示密码'}
                        onClick={() => setShowRegPassword((v) => !v)}
                      >
                        {showRegPassword ? (
                          <EyeOff aria-hidden="true" />
                        ) : (
                          <Eye aria-hidden="true" />
                        )}
                      </button>
                    </span>
                  </div>

                  <div className="auth-labeled-field">
                    <label className="auth-labeled-main">
                      <span className="auth-labeled-title">确认密码</span>
                      <input
                        name="confirm"
                        type={showRegConfirm ? 'text' : 'password'}
                        placeholder="请再次输入密码"
                        autoComplete="new-password"
                        maxLength={128}
                        value={regConfirm}
                        onChange={(e) => {
                          setRegConfirm(e.target.value);
                          if (error) setError('');
                        }}
                        required
                      />
                    </label>
                    <span className="auth-field-actions">
                      <button
                        type="button"
                        className="auth-eye-btn"
                        aria-label={showRegConfirm ? '隐藏确认密码' : '显示确认密码'}
                        onClick={() => setShowRegConfirm((v) => !v)}
                      >
                        {showRegConfirm ? (
                          <EyeOff aria-hidden="true" />
                        ) : (
                          <Eye aria-hidden="true" />
                        )}
                      </button>
                      {checks.matches && checks.minLength && <CheckBadge />}
                    </span>
                  </div>

                  <PasswordChecklist password={regPassword} confirm={regConfirm} />
                </>
              )}

              {renderErrorBanner(active, resumeMessage)}

              <PrimaryButton label="创建账户" loadingLabel="正在创建账户…" busy={busy} />
            </form>
          </div>
        </div>
      );
    }

    /* 5. 注册成功 */
    if (view === 'register-success') {
      const createdEmail = state.status === 'register-success' ? state.email : regEmail;
      return (
        <div className="auth-scroll">
          <div className="auth-content auth-content-success">
            <SuccessCheckHero />
            <header className="auth-header auth-stagger-1">
              <h1 className="auth-title">账户创建成功</h1>
              <p className="auth-subtitle">属于你的工作台，已经准备就绪。</p>
            </header>

            <div className="auth-summary-card auth-stagger-2" role="list">
              <div className="auth-summary-row" role="listitem">
                <span className="auth-summary-icon" aria-hidden="true">
                  <User />
                </span>
                <span className="auth-summary-label">账户已创建</span>
                <span
                  className="auth-summary-check"
                  style={{ '--check-delay': '280ms' } as CSSProperties}
                >
                  <OneStrokeCheck strokeWidth={1.75} />
                </span>
              </div>
              <div className="auth-summary-row" role="listitem">
                <span className="auth-summary-icon" aria-hidden="true">
                  <Mail />
                </span>
                <span className="auth-summary-label">邮箱已验证</span>
                <span
                  className="auth-summary-check"
                  style={{ '--check-delay': '360ms' } as CSSProperties}
                >
                  <OneStrokeCheck strokeWidth={1.75} />
                </span>
              </div>
              <div className="auth-summary-row" role="listitem">
                <span className="auth-summary-icon" aria-hidden="true">
                  <Lock />
                </span>
                <span className="auth-summary-label">密码已设置</span>
                <span
                  className="auth-summary-check"
                  style={{ '--check-delay': '440ms' } as CSSProperties}
                >
                  <OneStrokeCheck strokeWidth={1.75} />
                </span>
              </div>
            </div>

            <div className="auth-stagger-3">
              <PrimaryButton
                type="button"
                label="前往登录"
                onClick={() => returnToLoginFromSuccess(createdEmail)}
              />
            </div>

            <AuthBrandLockup variant="footer" />
          </div>
        </div>
      );
    }

    /* 6. 找回密码：输入邮箱 (1 / 3) */
    if (view === 'reset-email') {
      const emailValid = isEmailFormatValid(resetEmail);
      return (
        <div className="auth-scroll auth-scroll-stepped">
          <div className="auth-content auth-content-step">
            <GlowingTile icon={<Lock />} />
            <header className="auth-header auth-enter-2">
              <h1 className="auth-title">重置你的密码</h1>
              <p className="auth-subtitle">
                输入注册时使用的邮箱，我们将发送验证码以验证你的身份。
              </p>
            </header>

            <form
              className="auth-form auth-enter-3"
              data-shake={shakeAttr}
              onAnimationEnd={clearFormShake}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  const normalized = await cloud.passwordResetStart(resetEmail);
                  setResetEmail(normalized);
                  setResetOtp('');
                  setResetPassword('');
                  setResetConfirm('');
                  setCooldown(RESEND_COOLDOWN_SECONDS);
                  setFlowView('reset-otp');
                });
              }}
            >
              <label className="auth-field" data-error={active && error ? '' : undefined}>
                <span className="auth-field-icon" aria-hidden="true">
                  <Mail />
                </span>
                <span className="auth-field-divider" aria-hidden="true" />
                <input
                  name="email"
                  type="email"
                  placeholder="邮箱地址"
                  aria-label="邮箱地址"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={254}
                  value={resetEmail}
                  onChange={(e) => {
                    setResetEmail(e.target.value);
                    if (error) setError('');
                  }}
                  required
                />
                {emailValid && <CheckBadge />}
              </label>

              {renderErrorBanner(active)}

              <PrimaryButton label="发送验证码" loadingLabel="正在发送…" busy={busy} />
            </form>

            <div className="auth-secondary-stack auth-enter-4">
              <button
                type="button"
                className="auth-link-btn"
                disabled={busy}
                onClick={() => goTo('login')}
              >
                返回登录
              </button>
            </div>

            <footer className="auth-footer auth-enter-4">
              <ShieldCheck aria-hidden="true" />
              <span>验证码有效期为 10 分钟，60 秒后可重新发送。</span>
            </footer>
          </div>
        </div>
      );
    }

    /* 7. 找回密码：验证邮箱 (2 / 3) */
    if (view === 'reset-otp') {
      return (
        <div className="auth-scroll auth-scroll-stepped">
          <div className="auth-content auth-content-step">
            <GlowingTile icon={<Mail />} badge={<OneStrokeCheck animated={false} />} />
            <header className="auth-header auth-header-compact auth-enter-2">
              <h1 className="auth-title">验证邮箱</h1>
              <p className="auth-subtitle">
                验证码已发送至
                <span className="auth-email-highlight">{resetEmail}</span>
              </p>
            </header>

            <form
              className="auth-form auth-enter-3"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void run(
                  async () => {
                    await cloud.passwordResetVerify(resetEmail, resetOtp);
                    setResetOtp('');
                    setFlowView('reset-password');
                  },
                  { shakeOtpOnError: true },
                );
              }}
            >
              <OtpCodeInput
                value={resetOtp}
                onChange={(next) => {
                  setResetOtp(next);
                  if (otpError) setOtpError(false);
                  if (error) setError('');
                }}
                hasError={otpError}
                shakeKey={otpShakeKey}
                disabled={busy}
              />

              <p className="auth-otp-caption">验证码将在 10 分钟后失效。</p>

              {renderErrorBanner(active)}

              <PrimaryButton label="验证" loadingLabel="正在验证…" busy={busy} />
            </form>

            <div className="auth-secondary-stack auth-enter-4">
              {cooldown > 0 ? (
                <span className="auth-cooldown-text">重新发送（{cooldown} 秒）</span>
              ) : (
                <button
                  type="button"
                  className="auth-link-btn"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      async () => {
                        await cloud.passwordResetStart(resetEmail);
                        setCooldown(RESEND_COOLDOWN_SECONDS);
                      },
                      { shakeFormOnError: false },
                    )
                  }
                >
                  重新发送验证码
                </button>
              )}
              <button
                type="button"
                className="auth-link-btn"
                disabled={busy}
                onClick={() => {
                  setResetOtp('');
                  goTo('reset-email');
                }}
              >
                更换邮箱
              </button>
            </div>
          </div>
        </div>
      );
    }

    /* 8. 设置新密码 (3 / 3) */
    if (view === 'reset-password') {
      const fromLink = state.status === 'recovery' || state.status === 'invite';
      const isInvite = state.status === 'invite';
      const checks = passwordChecks(resetPassword, resetConfirm);

      return (
        <div className="auth-scroll auth-scroll-stepped">
          <div className="auth-content auth-content-step">
            <GlowingTile icon={<Lock />} badge={<RefreshCw />} />
            <header className="auth-header auth-header-compact auth-enter-2">
              <h1 className="auth-title">{isInvite ? '设置登录密码' : '设置新密码'}</h1>
              <p className="auth-subtitle">
                {isInvite ? '请输入登录密码，完成账户激活。' : '请输入你的新密码，完成密码重置。'}
              </p>
            </header>

            <form
              className="auth-form auth-enter-3"
              data-shake={shakeAttr}
              onAnimationEnd={clearFormShake}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  if (!checks.minLength) {
                    throw new Error(`密码需为 ${PASSWORD_MIN_LENGTH}–128 位字符。`);
                  }
                  if (!checks.letterAndDigit) {
                    throw new Error('密码需同时包含字母和数字。');
                  }
                  if (!checks.matches) {
                    throw new Error('两次输入的密码不一致。');
                  }
                  if (fromLink) {
                    await cloud.completeLinkPassword(resetPassword);
                  } else {
                    await cloud.passwordResetComplete(resetPassword);
                  }
                  setResetPassword('');
                  setResetConfirm('');
                });
              }}
            >
              <div className="auth-labeled-field">
                <label className="auth-labeled-main">
                  <span className="auth-labeled-title">新密码</span>
                  <input
                    name="password"
                    type={showResetPassword ? 'text' : 'password'}
                    placeholder="请输入新密码"
                    autoComplete="new-password"
                    maxLength={128}
                    value={resetPassword}
                    onChange={(e) => {
                      setResetPassword(e.target.value);
                      if (error) setError('');
                    }}
                    required
                  />
                </label>
                <span className="auth-field-actions">
                  <button
                    type="button"
                    className="auth-eye-btn"
                    aria-label={showResetPassword ? '隐藏新密码' : '显示新密码'}
                    onClick={() => setShowResetPassword((v) => !v)}
                  >
                    {showResetPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </button>
                </span>
              </div>

              <div className="auth-labeled-field">
                <label className="auth-labeled-main">
                  <span className="auth-labeled-title">确认新密码</span>
                  <input
                    name="confirm"
                    type={showResetConfirm ? 'text' : 'password'}
                    placeholder="请再次输入新密码"
                    autoComplete="new-password"
                    maxLength={128}
                    value={resetConfirm}
                    onChange={(e) => {
                      setResetConfirm(e.target.value);
                      if (error) setError('');
                    }}
                    required
                  />
                </label>
                <span className="auth-field-actions">
                  <button
                    type="button"
                    className="auth-eye-btn"
                    aria-label={showResetConfirm ? '隐藏确认新密码' : '显示确认新密码'}
                    onClick={() => setShowResetConfirm((v) => !v)}
                  >
                    {showResetConfirm ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </button>
                  {checks.matches && checks.minLength && <CheckBadge />}
                </span>
              </div>

              <PasswordChecklist password={resetPassword} confirm={resetConfirm} />

              {renderErrorBanner(active)}

              <PrimaryButton
                label={isInvite ? '保存密码' : '重置密码'}
                loadingLabel="正在重置密码…"
                busy={busy}
              />
            </form>
          </div>
        </div>
      );
    }

    /* 9. 密码重置成功 */
    if (view === 'reset-success') {
      const recoveredEmail = state.status === 'reset-success' ? state.email : resetEmail;
      return (
        <div className="auth-scroll auth-scroll-stepped">
          <div className="auth-content auth-content-success-step">
            <SuccessCheckHero />
            <header className="auth-header auth-stagger-1">
              <h1 className="auth-title">密码重置成功</h1>
              <p className="auth-subtitle">你的密码已更新，现在可以使用新密码登录。</p>
            </header>

            <div className="auth-summary-card auth-stagger-2" role="list">
              <div className="auth-summary-row" role="listitem">
                <span className="auth-summary-icon" aria-hidden="true">
                  <Lock />
                </span>
                <span className="auth-summary-label">密码已更新</span>
                <span
                  className="auth-summary-check"
                  style={{ '--check-delay': '300ms' } as CSSProperties}
                >
                  <OneStrokeCheck strokeWidth={1.75} />
                </span>
              </div>
              <div className="auth-summary-row" role="listitem">
                <span className="auth-summary-icon" aria-hidden="true">
                  <ShieldCheck />
                </span>
                <span className="auth-summary-label">账户安全已保障</span>
                <span
                  className="auth-summary-check"
                  style={{ '--check-delay': '390ms' } as CSSProperties}
                >
                  <OneStrokeCheck strokeWidth={1.75} />
                </span>
              </div>
            </div>

            <div className="auth-stagger-3">
              <PrimaryButton
                type="button"
                label="返回登录"
                onClick={() => returnToLoginFromSuccess(recoveredEmail)}
              />
            </div>

            <AuthBrandLockup variant="footer" />
          </div>
        </div>
      );
    }

    /* 兼容邮件链接确认回调 */
    if (view === 'confirmation' && state.status === 'confirmation') {
      const copy = emailLinkLabels[state.mode];
      return (
        <div className="auth-scroll">
          <div className="auth-content auth-content-login">
            <GlowingTile icon={<Mail />} badge={<OneStrokeCheck animated={false} />} />
            <header className="auth-header auth-enter-2">
              <h1 className="auth-title">{copy.title}</h1>
              <p className="auth-subtitle">{copy.subtitle}</p>
            </header>

            <form
              className="auth-form auth-enter-3"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void run(() =>
                  cloud.finishLink(true, state.needsEmail ? confirmLinkEmail : undefined),
                );
              }}
            >
              {state.needsEmail && (
                <label className="auth-field">
                  <span className="auth-field-icon" aria-hidden="true">
                    <Mail />
                  </span>
                  <span className="auth-field-divider" aria-hidden="true" />
                  <input
                    name="email"
                    type="email"
                    placeholder="接收邮件的邮箱"
                    aria-label="接收邮件的邮箱"
                    autoComplete="username"
                    autoCapitalize="none"
                    maxLength={254}
                    value={confirmLinkEmail}
                    onChange={(e) => setConfirmLinkEmail(e.target.value)}
                    required
                  />
                </label>
              )}

              {renderErrorBanner(active)}

              <PrimaryButton label={copy.accept} loadingLabel="正在验证…" busy={busy} />
            </form>

            <div className="auth-secondary-stack auth-enter-4">
              <button
                type="button"
                className="auth-link-btn"
                disabled={busy}
                onClick={() => void run(() => cloud.finishLink(false), { shakeFormOnError: false })}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      );
    }

    /* 兼容补全账户名称 */
    if (view === 'setup' && state.status === 'setup') {
      const nameValid = isAccountNameLocallyValid(setupName);
      return (
        <div className="auth-scroll">
          <div className="auth-content auth-content-login">
            <GlowingTile icon={<User />} badge={<Plus />} />
            <header className="auth-header auth-enter-2">
              <h1 className="auth-title">设置账户名称</h1>
              <p className="auth-subtitle">
                {state.message ?? '为你的云端工作台设置唯一的账户名称。'}
              </p>
            </header>

            <form
              className="auth-form auth-enter-3"
              data-shake={shakeAttr}
              onAnimationEnd={clearFormShake}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void run(() => cloud.setup(setupName));
              }}
            >
              <label className="auth-labeled-field">
                <span className="auth-labeled-main">
                  <span className="auth-labeled-title">账户名称</span>
                  <input
                    name="name"
                    type="text"
                    placeholder="3–32 位字母、数字、连字符或下划线"
                    autoComplete="off"
                    autoCapitalize="none"
                    maxLength={32}
                    value={setupName}
                    onChange={(e) => setSetupName(e.target.value)}
                    required
                  />
                </span>
                {nameValid && <CheckBadge />}
              </label>

              {renderErrorBanner(active)}

              <PrimaryButton label="保存账户名称" loadingLabel="正在保存…" busy={busy} />
            </form>

            <div className="auth-secondary-stack auth-enter-4">
              <button
                type="button"
                className="auth-link-btn"
                disabled={busy}
                onClick={() => void run(cloud.logout, { shakeFormOnError: false })}
              >
                退出云端登录
              </button>
            </div>
          </div>
        </div>
      );
    }

    /* 云端连接异常恢复界面 */
    return (
      <div className="auth-scroll">
        <div className="auth-content auth-content-login">
          <GlowingTile icon={<AlertCircle />} />
          <header className="auth-header auth-enter-2">
            <h1 className="auth-title">暂时无法连接云端</h1>
            <p className="auth-subtitle">
              {state.status === 'error' ? state.message : '请检查网络连接后重试。'}
            </p>
          </header>

          <div className="auth-form auth-enter-3">
            {renderErrorBanner(active)}
            <PrimaryButton
              type="button"
              label="重新连接"
              loadingLabel="正在重连…"
              busy={busy}
              onClick={() => void run(cloud.retry, { shakeFormOnError: false })}
            />
          </div>

          <div className="auth-secondary-stack auth-enter-4">
            <button
              type="button"
              className="auth-link-btn"
              disabled={busy}
              onClick={() => void run(cloud.logout, { shakeFormOnError: false })}
            >
              退出云端登录
            </button>
          </div>
        </div>
      </div>
    );
  }

  const backAction = handleBackFor(transition.current);
  const stepMeta = targetStepMeta ?? prevStepMeta;
  const viewsToRender = transition.previous
    ? [transition.previous, transition.current]
    : [transition.current];

  return (
    <div
      ref={frameRef}
      className="auth-frame"
      data-auth-screen={transition.current}
      data-welcome-arrival={welcomeArrival || undefined}
      data-welcome-handoff={welcomeHandoff || undefined}
      inert={welcomeHandoff}
      aria-hidden={welcomeHandoff || undefined}
    >
      {stepMeta && (
        <StepHeader
          title={stepMeta.title}
          step={stepMeta.step}
          filledStep={filledStep}
          headerRef={stepHeader}
          leaving={!targetStepMeta}
          onBack={backAction}
          backDisabled={busy}
        />
      )}
      <main
        className="auth-screen-stack"
        id="main"
        data-transition={transition.previous ? transition.kind : undefined}
        onTouchStart={(event) => {
          if (!backAction || busy || event.touches.length !== 1) {
            edgeSwipe.current = null;
            return;
          }
          const touch = event.touches[0];
          edgeSwipe.current = touch.clientX <= 28 ? { x: touch.clientX, y: touch.clientY } : null;
        }}
        onTouchEnd={(event) => {
          const start = edgeSwipe.current;
          edgeSwipe.current = null;
          if (!start || !backAction || busy || event.touches.length || !event.changedTouches.length)
            return;
          const touch = event.changedTouches[0];
          const dx = touch.clientX - start.x;
          const dy = Math.abs(touch.clientY - start.y);
          if (dx >= 64 && dx > dy * 1.5) backAction();
        }}
        onTouchCancel={() => {
          edgeSwipe.current = null;
        }}
      >
        {viewsToRender.map((view) => {
          const active = view === transition.current;
          return (
            <div
              key={view}
              ref={active ? currentScreenRef : previousScreenRef}
              className="auth-screen"
              data-current={active || undefined}
              data-foreground={view === transition.foreground || undefined}
              aria-hidden={active ? undefined : true}
              inert={!active}
            >
              {renderView(view, active)}
            </div>
          );
        })}
      </main>
      {legalDocument && (
        <AuthLegalSheet
          documentType={legalDocument}
          onDismiss={() => setLegalDocument(undefined)}
        />
      )}
    </div>
  );
}
