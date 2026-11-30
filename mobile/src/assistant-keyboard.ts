export const assistantViewportChanged = 'workbench:assistant-viewport-changed';

const layoutSettleMs = 100;
const keyboardAnimationMs = 240;
const batchedSampleWindowMs = 90;
const batchedSampleDistance = 96;

interface KeyboardFrame {
  top: number;
  height: number;
  pan: number;
  inset: number;
  time: number;
  focusChangedAt: number;
  reducedMotion: boolean;
}

export class AssistantKeyboard {
  private readonly dockHeight: number;
  private inset = 0;
  private settleAt = 0;
  private settleTimer = 0;
  private keyboardAnimations: Animation[] = [];
  private pan = 0;
  private moving = false;
  private layoutInset = 0;
  private frameHeight = 0;
  private frameTop = 0;
  private spareReadingSpace = 0;
  private centeredWelcome = false;

  static forField(field: Element) {
    const page = field.closest<HTMLElement>('.assistant-page');
    const frame = page?.closest<HTMLElement>('.app-frame');
    const reading = page?.querySelector<HTMLElement>('.assistant-reading');
    const composer = page?.querySelector<HTMLElement>('.assistant-composer-area');
    const header = frame?.querySelector<HTMLElement>('.assistant-top-nav');
    const screen = frame?.querySelector<HTMLElement>('.screen-stack');
    const dock = frame?.querySelector<HTMLElement>('.tab-bar');
    if (page && reading && composer && header && screen && dock) {
      return new AssistantKeyboard(page, reading, composer, header, screen, dock);
    }
  }

  private constructor(
    private readonly page: HTMLElement,
    private readonly reading: HTMLElement,
    private readonly composer: HTMLElement,
    private readonly header: HTMLElement,
    private readonly screen: HTMLElement,
    private readonly dock: HTMLElement,
  ) {
    this.dockHeight = dock.offsetHeight;
  }

  private dockRatio(inset: number) {
    return Math.min(1, inset / Math.max(128, this.dockHeight + 16));
  }

  private applyLayout(inset: number) {
    const root = document.documentElement;
    const ratio = this.dockRatio(inset);
    root.style.setProperty('--assistant-inset', `${inset}px`);
    root.style.setProperty('--assistant-dock-shift', `${this.dockHeight * ratio}px`);
    root.style.setProperty('--assistant-keyboard-progress', String(ratio));
    this.layoutInset = inset;
    window.dispatchEvent(new Event(assistantViewportChanged));
  }

  private motionAt(inset: number) {
    const ratio = this.dockRatio(inset);
    const dockOffset = inset - this.dockHeight * ratio;
    // Match the settled composer's smaller bottom padding without changing its box mid-motion.
    const travel = dockOffset - 12 * ratio;
    const contentTravel =
      Math.max(0, travel - this.spareReadingSpace) +
      (this.centeredWelcome ? Math.min(travel, this.spareReadingSpace) / 2 : 0);
    return {
      composer: `translate3d(0, ${-travel}px, 0)`,
      reading: this.reading.hasAttribute('data-follow-latest')
        ? `translate3d(0, ${-contentTravel}px, 0)`
        : '',
      dock: `translate3d(0, ${-dockOffset}px, 0)`,
      dockOpacity: String(1 - ratio),
    };
  }

  private applyMotion(inset: number, elapsedSinceFocus?: number) {
    const next = this.motionAt(inset);
    this.composer.style.transform = next.composer;
    this.reading.style.transform = next.reading;
    this.dock.style.transform = next.dock;
    this.dock.style.opacity = next.dockOpacity;
    if (elapsedSinceFocus !== undefined) {
      const previous = this.motionAt(this.inset);
      const options = { duration: keyboardAnimationMs, easing: 'cubic-bezier(.42, 0, .58, 1)' };
      // Standalone WebKit can report the final viewport as the keyboard starts animating.
      this.keyboardAnimations = [
        this.composer.animate(
          [{ transform: previous.composer }, { transform: next.composer }],
          options,
        ),
        this.dock.animate(
          [
            { transform: previous.dock, opacity: previous.dockOpacity },
            { transform: next.dock, opacity: next.dockOpacity },
          ],
          options,
        ),
      ];
      if (next.reading) {
        this.keyboardAnimations.push(
          this.reading.animate(
            [{ transform: previous.reading }, { transform: next.reading }],
            options,
          ),
        );
      }
      for (const animation of this.keyboardAnimations) animation.currentTime = elapsedSinceFocus;
    }
    document.documentElement.toggleAttribute(
      'data-assistant-keyboard-covered',
      next.dockOpacity === '0' && elapsedSinceFocus === undefined,
    );
  }

  private measureReadingSpace() {
    const chat = this.reading.querySelector<HTMLElement>('.assistant-chat');
    const welcome = this.reading.querySelector<HTMLElement>('.assistant-welcome');
    let contentHeight = chat?.offsetHeight ?? this.reading.clientHeight;
    this.centeredWelcome = !chat && Boolean(welcome);
    if (this.centeredWelcome && welcome?.firstElementChild && welcome.lastElementChild) {
      const first = welcome.firstElementChild.getBoundingClientRect();
      const last = welcome.lastElementChild.getBoundingClientRect();
      const style = getComputedStyle(welcome);
      contentHeight =
        last.bottom - first.top + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    }
    const ratio = this.dockRatio(this.layoutInset);
    const layoutTravel = this.layoutInset - (this.dockHeight + 12) * ratio;
    this.spareReadingSpace = Math.max(0, this.reading.clientHeight + layoutTravel - contentHeight);
  }

  private cancelKeyboardAnimations() {
    for (const animation of this.keyboardAnimations) animation.cancel();
    this.keyboardAnimations = [];
  }

  private clearMotion() {
    clearTimeout(this.settleTimer);
    this.cancelKeyboardAnimations();
    this.moving = false;
    this.page.removeAttribute('data-keyboard-moving');
    this.reading.style.removeProperty('transform');
    this.composer.style.removeProperty('transform');
    this.dock.style.removeProperty('transform');
    this.dock.style.removeProperty('opacity');
  }

  update(frame: KeyboardFrame, queue: () => void): 'active' | 'closed' {
    const insetChanged = frame.inset !== this.inset;
    if (!frame.reducedMotion && insetChanged && !this.moving) this.measureReadingSpace();

    const root = document.documentElement;
    if (this.frameHeight !== frame.height || this.frameTop !== frame.top) {
      this.frameHeight = frame.height;
      this.frameTop = frame.top;
      root.style.setProperty('--assistant-frame-height', `${frame.height}px`);
      root.style.setProperty('--assistant-frame-top', `${frame.top}px`);
      root.setAttribute('data-assistant-keyboard', '');
      root.setAttribute('data-mobile-keyboard', '');
    }
    if (frame.pan !== this.pan) {
      const translation = frame.pan ? `0 ${frame.pan}px` : '';
      this.header.style.translate = translation;
      this.screen.style.translate = translation;
      this.dock.style.translate = translation;
      this.pan = frame.pan;
    }
    if (frame.reducedMotion) {
      if (this.moving) this.clearMotion();
      this.inset = frame.inset;
    } else if (insetChanged) {
      const elapsedSinceFocus = Math.max(0, frame.time - frame.focusChangedAt);
      const batched =
        !this.moving &&
        elapsedSinceFocus < batchedSampleWindowMs &&
        Math.abs(frame.inset - this.inset) >= batchedSampleDistance;
      if (!this.moving) {
        this.moving = true;
        this.page.setAttribute('data-keyboard-moving', '');
        // Keep the resting scrollport's content available while the keyboard retracts.
        if (this.layoutInset !== 0) this.applyLayout(0);
      }
      this.cancelKeyboardAnimations();
      this.applyMotion(frame.inset, batched ? elapsedSinceFocus : undefined);
      this.inset = frame.inset;
      this.settleAt = frame.time + (batched ? keyboardAnimationMs : layoutSettleMs);
    }

    if (this.moving && frame.time < this.settleAt) {
      clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(queue, Math.ceil(this.settleAt - frame.time));
      return 'active';
    }

    if (this.inset === 0 && !frame.pan) return 'closed';
    if (this.moving) this.clearMotion();
    if (this.layoutInset !== this.inset) this.applyLayout(this.inset);
    root.toggleAttribute('data-assistant-keyboard-covered', this.dockRatio(this.inset) === 1);
    return 'active';
  }

  release() {
    const root = document.documentElement;
    this.clearMotion();
    this.header.style.removeProperty('translate');
    this.screen.style.removeProperty('translate');
    this.dock.style.removeProperty('translate');
    root.removeAttribute('data-assistant-keyboard');
    root.removeAttribute('data-assistant-keyboard-covered');
    root.style.removeProperty('--assistant-keyboard-progress');
    root.style.removeProperty('--assistant-dock-shift');
    root.style.removeProperty('--assistant-frame-height');
    root.style.removeProperty('--assistant-frame-top');
    root.style.removeProperty('--assistant-inset');
  }
}
