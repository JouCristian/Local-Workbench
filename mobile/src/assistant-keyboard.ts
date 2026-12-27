import { assistantScrollSyncEvent } from './assistant-scroll';
import { dismissAssistantSuggestions } from './assistant-welcome';

export interface ViewportSample {
  height: number;
  offsetTop: number;
  pageTop: number;
  innerHeight: number;
  width: number;
  scrollY: number;
  scale: number;
}

export type KeyboardState =
  | 'idle'
  | 'focused'
  | 'panning'
  | 'pending'
  | 'keyboard'
  | 'invalid'
  | 'zoomed';

const pageOffset = (sample: ViewportSample) => Math.max(0, sample.pageTop - sample.scrollY);

let caretTimer = 0;
let caretFrame = 0;

export function releaseKeyboardCaret() {
  window.clearTimeout(caretTimer);
  caretTimer = 0;
  cancelAnimationFrame(caretFrame);
  caretFrame = 0;
  delete document.documentElement.dataset.keyboardCaretSettling;
}

export function holdKeyboardCaret(durationMs = 520) {
  if (typeof document === 'undefined') return;
  cancelAnimationFrame(caretFrame);
  caretFrame = 0;
  document.documentElement.dataset.keyboardCaretSettling = 'true';
  window.clearTimeout(caretTimer);
  caretTimer = window.setTimeout(() => {
    caretTimer = 0;
    delete document.documentElement.dataset.keyboardCaretSettling;
  }, Math.max(120, durationMs));
}

export function releaseKeyboardCaretNextFrame() {
  cancelAnimationFrame(caretFrame);
  caretFrame = requestAnimationFrame(() => {
    caretFrame = 0;
    releaseKeyboardCaret();
  });
}

let globalCaretInstalled = false;
export function installGlobalCaretStabilizer() {
  if (globalCaretInstalled || typeof window === 'undefined') return () => {};
  const touchDevice =
    'standalone' in navigator ||
    /iPad|iPhone|iPod|Android/i.test(navigator.userAgent) ||
    matchMedia('(pointer: coarse)').matches;
  if (!touchDevice) return () => {};
  globalCaretInstalled = true;
  const vv = window.visualViewport;
  let lastHeight = vv?.height ?? window.innerHeight;

  const onFocusIn = (event: FocusEvent) => {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      if (target.type === 'checkbox' || target.type === 'radio' || target.type === 'file' || target.type === 'range' || target.type === 'color') return;
      holdKeyboardCaret(520);
    }
  };
  const onFocusOut = () => {
    releaseKeyboardCaret();
  };
  const onInput = () => {
    releaseKeyboardCaret();
  };
  const onViewportResize = () => {
    if (!vv) return;
    const next = vv.height;
    const delta = Math.abs(next - lastHeight);
    lastHeight = next;
    const active = document.activeElement;
    if (
      delta > 16 &&
      (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)
    ) {
      holdKeyboardCaret(240);
    }
  };

  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('focusout', onFocusOut, true);
  document.addEventListener('input', onInput, true);
  vv?.addEventListener('resize', onViewportResize);

  return () => {
    globalCaretInstalled = false;
    document.removeEventListener('focusin', onFocusIn, true);
    document.removeEventListener('focusout', onFocusOut, true);
    document.removeEventListener('input', onInput, true);
    vv?.removeEventListener('resize', onViewportResize);
    releaseKeyboardCaret();
  };
}

export function focusAssistantComposer(field: HTMLInputElement | HTMLTextAreaElement) {
  holdKeyboardCaret(580);
  const viewport = window.visualViewport;
  const anchor = (viewport?.offsetTop ?? 0) + Math.min(80, (viewport?.height ?? innerHeight) / 4);
  const lift = Math.max(0, field.getBoundingClientRect().top - anchor);
  // Keep the initial native caret target visible near the top during the trusted focus call.
  const transform = field.style.transform;
  if (lift) field.style.transform = `translateY(${-lift}px)`;
  field.focus({ preventScroll: true });
  field.style.transform = transform;
}

const batchedDistance = 96;
const retargetLimit = 84;
// Match mobile's global screen transition curve (gentle take-off, smooth settle) instead of an abrupt burst.
const keyboardEasing = 'cubic-bezier(0.32, 0.14, 0.28, 1)';
export const keyboardTiming = (opening: boolean, travel: number): KeyframeAnimationOptions => ({
  duration: opening
    ? Math.round(Math.min(520, Math.max(440, 340 + travel * 0.42)))
    : Math.round(Math.min(480, Math.max(400, 310 + travel * 0.38))),
  easing: keyboardEasing,
  fill: 'both',
});

interface TouchDragState {
  startX: number;
  startY: number;
  lastY: number;
  scroller: HTMLElement | null;
}

export class AssistantKeyboard {
  private keyboardOpen = false;
  private dockHeight = 0;
  private pendingSample?: { height: number; since: number; timer: number };
  private motion?: {
    animations: Animation[];
    finished: boolean;
    reportedHeight: number;
    targetHeight: number;
    fullHeight: number;
    keepPendingLayout: boolean;
    travel: number;
    endsAt: number;
    opening: boolean;
  };
  private previous: ViewportSample;
  private restingTop: number;
  private explicitTop?: { offset: number; fallback: number };
  private touchDrag: TouchDragState | null = null;
  private readonly cleanupTouchGuard: () => void;
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(
    private readonly frame: HTMLElement,
    private resting: ViewportSample,
  ) {
    this.previous = resting;
    this.restingTop = this.viewportTop(resting);
    this.cleanupTouchGuard = this.installTouchGuard();
  }

  private installTouchGuard() {
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        this.touchDrag = null;
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (!target || target.closest('dialog')) {
        this.touchDrag = null;
        return;
      }
      const touch = event.touches[0];
      const scroller = target.closest<HTMLElement>(
        '.assistant-reading, .assistant-composer textarea',
      );
      this.touchDrag = {
        startX: touch.clientX,
        startY: touch.clientY,
        lastY: touch.clientY,
        scroller,
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      const drag = this.touchDrag;
      if (!drag || event.touches.length !== 1 || !event.cancelable) return;
      const touch = event.touches[0];
      const dx = touch.clientX - drag.startX;
      const dy = touch.clientY - drag.startY;
      const stepY = touch.clientY - drag.lastY;
      drag.lastY = touch.clientY;

      if (Math.abs(dx) > Math.abs(dy) + 6) return;

      const { scroller } = drag;
      const canScroll = Boolean(
        scroller &&
          !scroller.matches('.assistant-reading[data-welcome][data-welcome-locked]') &&
          scroller.scrollHeight - scroller.clientHeight > 1,
      );
      if (!canScroll) {
        if (Math.abs(dy) >= Math.abs(dx) && Math.abs(dy) > 0) {
          event.preventDefault();
        }
        return;
      }

      const atTop = scroller!.scrollTop <= 0;
      const atBottom = scroller!.scrollTop + scroller!.clientHeight >= scroller!.scrollHeight - 1;
      const pullingDown = stepY > 0 || (stepY === 0 && dy > 0);
      const pushingUp = stepY < 0 || (stepY === 0 && dy < 0);
      if ((atTop && pullingDown) || (atBottom && pushingUp)) {
        event.preventDefault();
      }
    };

    const clearDrag = () => {
      this.touchDrag = null;
    };

    this.frame.addEventListener('touchstart', onTouchStart, { passive: true });
    this.frame.addEventListener('touchmove', onTouchMove, { passive: false });
    this.frame.addEventListener('touchend', clearDrag, { passive: true });
    this.frame.addEventListener('touchcancel', clearDrag, { passive: true });
    return () => {
      this.frame.removeEventListener('touchstart', onTouchStart);
      this.frame.removeEventListener('touchmove', onTouchMove);
      this.frame.removeEventListener('touchend', clearDrag);
      this.frame.removeEventListener('touchcancel', clearDrag);
    };
  }

  syncPan(sample: ViewportSample, focused: boolean, standalone: boolean) {
    if (Math.abs(sample.scale - 1) > 0.01 || Math.abs(sample.width - this.previous.width) > 2)
      return;

    const top = this.viewportTop(sample);
    const hasViewport = this.frame.hasAttribute('data-assistant-viewport');
    const offsetChanged = Math.abs(top - this.restingTop) >= 0.5;
    if (!focused && !hasViewport && !offsetChanged) return;

    if (!hasViewport) {
      if (!offsetChanged) return;
      this.dockHeight = this.frame.querySelector<HTMLElement>('.tab-bar')?.offsetHeight ?? 0;
      this.setLength(
        '--assistant-viewport-height',
        standalone ? this.previous.innerHeight : this.previous.height,
      );
      this.frame.setAttribute('data-assistant-viewport', '');
    }
    this.setLength('--assistant-viewport-top', top);
  }

  update(
    sample: ViewportSample,
    focused: boolean,
    standalone: boolean,
    refresh: () => void,
    commit: () => void = refresh,
  ): KeyboardState {
    if (Math.abs(sample.scale - 1) > 0.01) return 'zoomed';
    // WebKit can briefly report a sliver of the window on keyboard hand-off.
    if (sample.height < Math.min(96, sample.innerHeight * 0.22)) return 'invalid';

    const previous = this.previous;
    this.previous = sample;
    const heightChange = sample.height - previous.height;
    const top = this.viewportTop(sample);
    const widthChanged = Math.abs(sample.width - this.resting.width) > 2;
    const activeMotion = this.motion && !this.motion.finished ? this.motion : undefined;
    if (
      activeMotion &&
      !this.reducedMotion.matches &&
      !widthChanged &&
      Math.abs(sample.width - previous.width) <= 2
    ) {
      if (
        Math.abs(sample.height - activeMotion.targetHeight) < 1 ||
        this.retargetOpening(sample, standalone) ||
        this.reverseMotion(sample, focused, standalone, commit)
      ) {
        this.setLength('--assistant-viewport-top', top);
        return this.keyboardOpen ? 'keyboard' : focused ? 'focused' : 'idle';
      }
    }
    const hadMotion = Boolean(this.motion);
    const interrupted = Boolean(activeMotion);
    this.stopMotion();

    if (widthChanged) {
      // Rotation changes the reference height. The visual viewport may already be occluded.
      const chrome = Math.max(0, this.resting.innerHeight - this.resting.height);
      this.resting = {
        ...sample,
        offsetTop: 0,
        pageTop: sample.scrollY,
        height: Math.max(sample.height, sample.innerHeight - chrome),
      };
      this.restingTop = 0;
    }

    const heightLoss = this.resting.height - sample.height;
    const layoutLoss = this.resting.innerHeight - sample.innerHeight;
    const extraOcclusion = heightLoss - layoutLoss;
    const openThreshold = standalone
      ? Math.min(60, Math.max(24, this.resting.height * 0.09))
      : Math.min(110, Math.max(54, this.resting.height * 0.17));
    // Focus plus a growing visual/layout gap covers overlay keyboards. A large loss in both
    // viewports covers resizes-content.
    const wasOpen = this.keyboardOpen;
    const overlay = extraOcclusion > openThreshold;
    const resizedLayout = layoutLoss > openThreshold;
    const detected = focused && heightLoss > openThreshold && (overlay || resizedLayout);
    // Small reports can be the first or last frames of the keyboard, or Safari's toolbar.
    const uncertain =
      heightLoss > 4 && (wasOpen ? heightLoss <= (standalone ? 18 : 64) : focused && !detected);
    const settled = uncertain && this.sampleHasSettled(sample.height, refresh);
    if (!uncertain) this.clearPendingSample();
    this.keyboardOpen = wasOpen ? heightLoss > 4 && !settled : detected;
    const pending = !wasOpen && uncertain && !settled;
    if (this.keyboardOpen && !wasOpen) dismissAssistantSuggestions(this.frame);

    const panning =
      (focused || this.frame.hasAttribute('data-assistant-viewport')) &&
      Math.abs(top - this.restingTop) >= 0.5;

    if (
      !interrupted &&
      !widthChanged &&
      !this.reducedMotion.matches &&
      Math.abs(heightChange) >= batchedDistance &&
      this.keyboardOpen !== wasOpen
    ) {
      if (this.animateBatch(previous, sample, top, standalone, commit)) {
        return this.keyboardOpen ? 'keyboard' : focused ? 'focused' : 'idle';
      }
    }

    if (!this.keyboardOpen && !pending && !panning) {
      if (!focused || wasOpen || settled || sample.height > this.resting.height) {
        this.resting = sample;
        this.restingTop = top;
      }
      this.resetLayout();
      if (hadMotion) this.syncReadingScroll();
      return focused ? 'focused' : 'idle';
    }

    if (!this.frame.hasAttribute('data-assistant-viewport') || widthChanged)
      this.dockHeight = this.frame.querySelector<HTMLElement>('.tab-bar')?.offsetHeight ?? 0;

    const restingHeight = standalone ? this.resting.innerHeight : this.resting.height;
    const resizing = this.keyboardOpen || pending;
    const height = resizing || !standalone ? sample.height : restingHeight;
    const cut = Math.max(0, restingHeight - height);
    // As the keyboard retracts, the composer must stop at its resting dock position.
    const dockClearance = Math.max(0, this.dockHeight + 12 - cut);
    this.setLength('--assistant-viewport-top', top);
    this.setLength('--assistant-viewport-height', height);
    this.setLength('--assistant-viewport-cut', cut);
    this.setLength('--assistant-dock-clearance', dockClearance);
    this.frame.toggleAttribute('data-assistant-keyboard', this.keyboardOpen);
    this.frame.toggleAttribute('data-assistant-resizing', resizing);
    this.frame.toggleAttribute('data-assistant-viewport', true);
    if (hadMotion) this.syncReadingScroll();
    return this.keyboardOpen ? 'keyboard' : pending ? 'pending' : 'panning';
  }

  private animateBatch(
    previous: ViewportSample,
    sample: ViewportSample,
    top: number,
    standalone: boolean,
    commit: () => void,
  ) {
    const composer = this.frame.querySelector<HTMLElement>('.assistant-composer-area');
    const reading = this.frame.querySelector<HTMLElement>('.assistant-reading');
    const dock = this.frame.querySelector<HTMLElement>('.tab-bar');
    if (!composer || !reading || !dock) return false;

    const opening = this.keyboardOpen;
    const restingHeight = standalone ? this.resting.innerHeight : this.resting.height;
    const dockHeight = dock.offsetHeight;
    const keepPendingLayout = opening && this.frame.hasAttribute('data-assistant-resizing');
    const fullSample = opening ? previous : sample;
    const fullHeight =
      standalone && !keepPendingLayout ? fullSample.innerHeight : fullSample.height;
    const visibleHeight = opening ? sample.height : previous.height;
    const clearance = (height: number) => Math.max(0, dockHeight + 12 - (restingHeight - height));
    const fullPadding = keepPendingLayout ? 8 + clearance(fullHeight) : dockHeight + 20;
    const travel = fullHeight - fullPadding - (visibleHeight - 8 - clearance(visibleHeight));
    if (travel < 20) return false;
    this.dockHeight = dockHeight;

    const followLatest = reading.hasAttribute('data-follow-latest');
    const activeChat =
      !opening && followLatest
        ? reading.querySelector<HTMLElement>('.content-fade-layer:not([inert]) > .assistant-chat')
        : null;
    const beforeChatBottom = activeChat ? activeChat.getBoundingClientRect().bottom : null;

    // Use the larger scrollport during the short compositor animation. Its normal clipping
    // still hides messages above the header and the final layout commits before the next paint.
    this.frame.dataset.assistantKeyboardMotion = opening ? 'opening' : 'closing';
    this.frame.toggleAttribute('data-assistant-keyboard', opening);
    this.frame.toggleAttribute('data-assistant-resizing', keepPendingLayout);
    this.frame.setAttribute('data-assistant-viewport', '');
    this.setLength('--assistant-viewport-top', top);
    this.setLength('--assistant-viewport-height', fullHeight);
    this.setLength('--assistant-motion-distance', travel);

    // WebKit can reset the reading viewport when the keyboard promotes it to a compositor layer.
    if (followLatest) this.syncReadingScroll();

    let contentTravel = 0;
    if (followLatest) {
      if (activeChat && beforeChatBottom !== null) {
        const measured = activeChat.getBoundingClientRect().bottom - beforeChatBottom;
        contentTravel = measured > 0.5 ? measured : this.readingTravel(reading, travel);
      } else {
        contentTravel = this.readingTravel(reading, travel);
      }
    }

    const timing = keyboardTiming(opening, travel);
    const duration = Number(timing.duration);
    if (opening) holdKeyboardCaret(duration + 140);
    this.setWelcomeMotion(opening, travel, duration);
    const animate = (element: HTMLElement, distance: number) => {
      const frames = [{ transform: 'translateY(0)' }, { transform: `translateY(${-distance}px)` }];
      return element.animate(opening ? frames : frames.reverse(), timing);
    };
    const animations = [animate(composer, travel)];
    if (contentTravel > 0.5) animations.push(animate(reading, contentTravel));
    const motion = {
      animations,
      finished: false,
      reportedHeight: sample.height,
      targetHeight: sample.height,
      fullHeight,
      keepPendingLayout,
      travel,
      endsAt: performance.now() + duration,
      opening,
    };
    this.motion = motion;
    animations[0].onfinish = () => {
      if (this.motion !== motion) return;
      motion.finished = true;
      commit();
    };
    return true;
  }

  private viewportTop(sample: ViewportSample) {
    const fallback = pageOffset(sample);
    if (Math.abs(sample.offsetTop) >= 0.5) {
      this.explicitTop = { offset: sample.offsetTop, fallback };
      return sample.offsetTop;
    }
    if (fallback < 0.5) {
      this.explicitTop = undefined;
      return 0;
    }
    const explicit = this.explicitTop;
    if (explicit) {
      // A zero offset can be transient while the keyboard still covers part of the viewport.
      if (Math.abs(fallback - explicit.offset) < 0.5) {
        return this.resting.height - sample.height > 24 ? explicit.offset : 0;
      }
      // Discard an old, disagreeing pageTop as the explicit offset returns to zero.
      if (Math.abs(fallback - explicit.fallback) < 0.5) return 0;
    }
    this.explicitTop = undefined;
    return fallback;
  }

  private retargetOpening(sample: ViewportSample, standalone: boolean) {
    const motion = this.motion;
    if (!motion?.opening || Math.abs(sample.height - motion.reportedHeight) > retargetLimit)
      return false;
    const remaining = motion.endsAt - performance.now();
    if (remaining < 16) return false;
    const duration = Math.max(remaining, 180);

    const fullHeight = standalone ? this.resting.innerHeight : this.resting.height;
    const edge = (height: number) => Math.min(height - 8, fullHeight - this.dockHeight - 20);
    const travel = motion.travel + edge(motion.targetHeight) - edge(sample.height);
    const layers = motion.animations.map((animation) => {
      const effect = animation.effect as KeyframeEffect;
      const element = effect.target as HTMLElement;
      return { animation, effect, element, transform: getComputedStyle(element).transform };
    });
    for (const [index, { animation, effect, element, transform }] of layers.entries()) {
      const distance = index === 0 ? travel : this.readingTravel(element, travel);
      effect.setKeyframes([{ transform }, { transform: `translateY(${-distance}px)` }]);
      effect.updateTiming({ duration, easing: keyboardEasing });
      animation.currentTime = 0;
      animation.play();
    }
    motion.targetHeight = sample.height;
    motion.travel = travel;
    motion.endsAt = performance.now() + duration;
    holdKeyboardCaret(duration + 140);
    this.setLength('--assistant-motion-distance', travel);
    this.setWelcomeMotion(true, travel, duration);
    return true;
  }

  private reverseMotion(
    sample: ViewportSample,
    focused: boolean,
    standalone: boolean,
    commit: () => void,
  ) {
    const motion = this.motion;
    if (!motion || motion.keepPendingLayout) return false;

    const heightLoss = this.resting.height - sample.height;
    const layoutLoss = this.resting.innerHeight - sample.innerHeight;
    const openThreshold = standalone
      ? Math.min(60, Math.max(24, this.resting.height * 0.09))
      : Math.min(110, Math.max(54, this.resting.height * 0.17));
    const shouldOpen =
      focused &&
      heightLoss > openThreshold &&
      (heightLoss - layoutLoss > openThreshold || layoutLoss > openThreshold);
    const shouldClose = heightLoss <= 4;

    if (motion.opening && !shouldClose) return false;
    if (!motion.opening && !shouldOpen) return false;

    const nextOpening = !motion.opening;
    const restingHeight = standalone ? this.resting.innerHeight : this.resting.height;
    const clearance = (height: number) =>
      Math.max(0, this.dockHeight + 12 - (restingHeight - height));
    const travel = nextOpening
      ? motion.fullHeight - (this.dockHeight + 20) - (sample.height - 8 - clearance(sample.height))
      : motion.travel;
    if (travel < 20) return false;

    const timing = keyboardTiming(nextOpening, travel);
    const duration = Number(timing.duration);
    const layers = motion.animations.map((animation) => {
      const effect = animation.effect as KeyframeEffect;
      const element = effect.target as HTMLElement;
      return { animation, effect, element, transform: getComputedStyle(element).transform };
    });

    this.keyboardOpen = nextOpening;
    this.frame.dataset.assistantKeyboardMotion = nextOpening ? 'opening' : 'closing';
    this.frame.toggleAttribute('data-assistant-keyboard', nextOpening);
    this.setLength('--assistant-motion-distance', travel);
    if (nextOpening) {
      holdKeyboardCaret(duration + 140);
      dismissAssistantSuggestions(this.frame);
    }
    this.setWelcomeMotion(nextOpening, travel, duration);

    for (const [index, { animation, effect, element, transform }] of layers.entries()) {
      const targetDistance = nextOpening
        ? index === 0
          ? travel
          : this.readingTravel(element, travel)
        : 0;
      effect.setKeyframes([
        { transform },
        { transform: targetDistance ? `translateY(${-targetDistance}px)` : 'translateY(0)' },
      ]);
      effect.updateTiming({ duration, easing: keyboardEasing });
      animation.currentTime = 0;
      animation.play();
    }

    motion.opening = nextOpening;
    motion.reportedHeight = sample.height;
    motion.targetHeight = sample.height;
    motion.travel = travel;
    motion.endsAt = performance.now() + duration;
    motion.animations[0].onfinish = () => {
      if (this.motion !== motion) return;
      motion.finished = true;
      commit();
    };
    return true;
  }

  private readingTravel(reading: HTMLElement, travel: number) {
    const content = reading.querySelector<HTMLElement>(
      '.content-fade-layer:not([inert]) > :is(.assistant-chat, .assistant-welcome)',
    );
    if (!content) return 0;
    // Welcome layout already shrinks via --assistant-welcome-cut; translating .assistant-reading
    // on top of it double-moves the orb/labels and causes a downward rebound when commit() settles.
    if (content.classList.contains('assistant-welcome')) return 0;
    const height = content.offsetHeight;
    const slack = Math.max(0, reading.clientHeight - height);
    return Math.max(0, travel - slack);
  }

  private syncReadingScroll() {
    const reading = this.frame.querySelector<HTMLElement>('.assistant-reading');
    reading?.dispatchEvent(new Event(assistantScrollSyncEvent));
  }

  private setWelcomeMotion(opening: boolean, travel: number, duration: number) {
    this.setLength('--assistant-welcome-cut', opening ? travel : 0);
    this.frame.style.setProperty('--assistant-welcome-duration', `${duration}`);
  }

  private stopMotion() {
    if (!this.motion) return;
    for (const animation of this.motion.animations) animation.cancel();
    this.motion = undefined;
    this.frame.removeAttribute('data-assistant-keyboard-motion');
    this.frame.style.removeProperty('--assistant-motion-distance');
    this.frame.style.removeProperty('--assistant-welcome-cut');
    this.frame.style.removeProperty('--assistant-welcome-duration');
    releaseKeyboardCaretNextFrame();
  }

  private setLength(property: string, value: number) {
    const length = `${value}px`;
    if (this.frame.style.getPropertyValue(property) !== length)
      this.frame.style.setProperty(property, length);
  }

  private sampleHasSettled(height: number, refresh: () => void) {
    if (this.pendingSample && Math.abs(height - this.pendingSample.height) <= 1) {
      return performance.now() - this.pendingSample.since >= 155;
    }
    this.clearPendingSample();
    this.pendingSample = {
      height,
      since: performance.now(),
      timer: window.setTimeout(refresh, 160),
    };
    return false;
  }

  private clearPendingSample() {
    if (!this.pendingSample) return;
    window.clearTimeout(this.pendingSample.timer);
    this.pendingSample = undefined;
  }

  resetLayout() {
    this.stopMotion();
    this.clearPendingSample();
    if (!this.frame.hasAttribute('data-assistant-viewport')) return;
    this.frame.removeAttribute('data-assistant-keyboard');
    this.frame.removeAttribute('data-assistant-resizing');
    this.frame.removeAttribute('data-assistant-viewport');
    this.frame.style.removeProperty('--assistant-viewport-top');
    this.frame.style.removeProperty('--assistant-viewport-height');
    this.frame.style.removeProperty('--assistant-viewport-cut');
    this.frame.style.removeProperty('--assistant-dock-clearance');
  }

  dispose() {
    this.cleanupTouchGuard();
    this.resetLayout();
  }
}
