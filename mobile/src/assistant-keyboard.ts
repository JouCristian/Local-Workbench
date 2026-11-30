export const assistantViewportChanged = 'workbench:assistant-viewport-changed';

interface KeyboardFrame {
  top: number;
  height: number;
  pan: number;
  inset: number;
  visibleHeight: number;
  visibleTop: number;
  time: number;
  elapsed: number;
  reducedMotion: boolean;
}

export class AssistantKeyboard {
  private readonly dockHeight: number;
  private inset = 0;
  private target = 0;
  private targetSince = 0;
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

  private applyMotion() {
    const ratio = this.dockRatio(this.inset);
    const dockOffset = this.inset - this.dockHeight * ratio;
    // Match the settled composer's smaller bottom padding without changing its box mid-motion.
    const travel = dockOffset - 12 * ratio;
    const contentTravel =
      Math.max(0, travel - this.spareReadingSpace) +
      (this.centeredWelcome ? Math.min(travel, this.spareReadingSpace) / 2 : 0);
    this.composer.style.transform = `translate3d(0, ${-travel}px, 0)`;
    this.reading.style.transform = this.reading.hasAttribute('data-follow-latest')
      ? `translate3d(0, ${-contentTravel}px, 0)`
      : '';
    this.dock.style.transform = `translate3d(0, ${-dockOffset}px, 0)`;
    this.dock.style.opacity = String(1 - ratio);
    document.documentElement.toggleAttribute('data-assistant-keyboard-covered', ratio === 1);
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
    this.spareReadingSpace = Math.max(0, this.reading.clientHeight - contentHeight);
  }

  private clearMotion() {
    this.moving = false;
    this.page.removeAttribute('data-keyboard-moving');
    this.reading.style.removeProperty('transform');
    this.composer.style.removeProperty('transform');
    this.dock.style.removeProperty('transform');
    this.dock.style.removeProperty('opacity');
  }

  update(frame: KeyboardFrame): 'moving' | 'settled' | 'closed' {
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
    if (frame.inset !== this.target) {
      this.target = frame.inset;
      this.targetSince = frame.time;
    }

    if (this.target === 0 && this.inset === 0 && !frame.pan && !this.moving) return 'closed';
    const distance = this.target - this.inset;
    if (frame.reducedMotion || (distance === 0 && frame.time - this.targetSince >= 64)) {
      if (this.moving || this.layoutInset !== this.target) {
        this.inset = this.target;
        root.style.setProperty('--visible-height', `${frame.visibleHeight}px`);
        root.style.setProperty('--visible-top', `${frame.visibleTop}px`);
        this.clearMotion();
        this.applyLayout(this.target);
      }
      root.toggleAttribute('data-assistant-keyboard-covered', this.dockRatio(this.target) === 1);
      return this.target === 0 && !frame.pan ? 'closed' : 'settled';
    }

    if (distance !== 0 && !this.moving) {
      this.moving = true;
      this.page.setAttribute('data-keyboard-moving', '');
      // Always animate against the resting layout, including when retracting from an open keyboard.
      if (this.layoutInset !== 0) this.applyLayout(0);
      this.measureReadingSpace();
    }
    if (this.moving) {
      const step = Math.min(frame.elapsed * 1.8, Math.max(3, Math.abs(distance) * 0.35));
      this.inset =
        Math.abs(distance) <= step ? this.target : this.inset + Math.sign(distance) * step;
      this.applyMotion();
      return 'moving';
    }
    return 'settled';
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
