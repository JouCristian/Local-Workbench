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

const viewportTop = (sample: ViewportSample) =>
  Math.max(0, sample.offsetTop, sample.pageTop - sample.scrollY);

export class AssistantKeyboard {
  private keyboardOpen = false;
  private dockHeight = 0;
  private pendingSample?: { height: number; since: number; timer: number };

  constructor(
    private readonly frame: HTMLElement,
    private resting: ViewportSample,
  ) {}

  update(
    sample: ViewportSample,
    focused: boolean,
    standalone: boolean,
    refresh: () => void,
  ): KeyboardState {
    if (Math.abs(sample.scale - 1) > 0.01) return 'zoomed';
    // WebKit can briefly report a sliver of the window on keyboard hand-off.
    if (sample.height < Math.min(96, sample.innerHeight * 0.22)) return 'invalid';

    const widthChanged = Math.abs(sample.width - this.resting.width) > 2;
    if (widthChanged) {
      // Rotation changes the reference height. The visual viewport may already be occluded.
      const chrome = Math.max(0, this.resting.innerHeight - this.resting.height);
      this.resting = {
        ...sample,
        offsetTop: 0,
        pageTop: sample.scrollY,
        height: Math.max(sample.height, sample.innerHeight - chrome),
      };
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

    const panning =
      (focused || this.frame.hasAttribute('data-assistant-viewport')) &&
      Math.abs(viewportTop(sample) - viewportTop(this.resting)) > 2;

    if (!this.keyboardOpen && !pending && !panning) {
      if (!focused || wasOpen || settled || sample.height > this.resting.height)
        this.resting = sample;
      this.resetLayout();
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
    this.setLength('--assistant-viewport-top', viewportTop(sample));
    this.setLength('--assistant-viewport-height', height);
    this.setLength('--assistant-viewport-cut', cut);
    this.setLength('--assistant-dock-clearance', dockClearance);
    this.frame.toggleAttribute('data-assistant-keyboard', this.keyboardOpen);
    this.frame.toggleAttribute('data-assistant-resizing', resizing);
    this.frame.toggleAttribute('data-assistant-viewport', true);
    return this.keyboardOpen ? 'keyboard' : pending ? 'pending' : 'panning';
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
}
