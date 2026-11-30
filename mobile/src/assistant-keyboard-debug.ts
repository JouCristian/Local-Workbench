import type { KeyboardState, ViewportSample } from './assistant-keyboard';

let panel: HTMLPreElement | undefined;

export function showKeyboardDebug(
  frame: HTMLElement | null,
  sample: ViewportSample,
  state: KeyboardState | undefined,
  focused: boolean,
  standalone: boolean,
) {
  if (!frame) {
    panel?.remove();
    return;
  }
  if (!panel) {
    panel = document.createElement('pre');
    panel.dataset.keyboardDebug = '';
    panel.setAttribute('aria-hidden', 'true');
    panel.style.cssText =
      'position:absolute;z-index:4;top:calc(var(--safe-top) + 52px);right:8px;margin:0;padding:8px;border-radius:8px;background:#202025;color:#fff;font:11px/1.35 monospace;pointer-events:none';
  }
  if (panel.parentElement !== frame) frame.append(panel);

  const metrics = [
    `可视视口 · ${standalone ? '独立 WebApp' : '浏览器'}`,
    `visualViewport.height    ${sample.height.toFixed(1)}`,
    `visualViewport.offsetTop ${sample.offsetTop.toFixed(1)}`,
    `innerHeight              ${sample.innerHeight.toFixed(1)}`,
    `scrollY                  ${sample.scrollY.toFixed(1)}`,
    `键盘状态 ${state} · ${focused ? '已聚焦' : '未聚焦'}`,
  ].join('\n');
  if (panel.textContent !== metrics) panel.textContent = metrics;
}
