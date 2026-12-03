const siteKey = (import.meta.env.VITE_WORKBENCH_TURNSTILE_SITE_KEY ?? '').trim();

function challengeOrigin() {
  if (!('__TAURI_INTERNALS__' in window)) return location.origin;
  const host =
    import.meta.env.VITE_WORKBENCH_CAPTCHA_ORIGIN ?? 'https://workbench.zoujunyispace.cn';
  if (
    !/^https:\/\/(workbench\.zoujunyispace\.cn|[a-z0-9-]+\.local-workbench-mobile\.pages\.dev)$/.test(
      host,
    )
  ) {
    throw new Error('当前版本的人机验证地址无效。');
  }
  return host;
}

export async function requestAuthCaptcha({
  mobilePresentation = false,
  interactionOnly = false,
}: { mobilePresentation?: boolean; interactionOnly?: boolean } = {}): Promise<string | undefined> {
  if (!siteKey) return undefined;
  if (!navigator.onLine) throw new Error('请联网后完成人机验证。');

  const origin = challengeOrigin();
  const requestId = crypto.randomUUID();
  const challenge = new URL('/security-check.html', origin);
  challenge.search = new URLSearchParams({
    requestId,
    siteKey,
    parentOrigin: location.origin,
  }).toString();
  if (interactionOnly) challenge.searchParams.set('appearance', 'interaction-only');
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', '人机验证');
  if (mobilePresentation) dialog.className = 'auth-captcha-dialog';
  dialog.style.cssText =
    'position:fixed;inset:0;margin:auto;width:min(340px, calc(100% - 32px));height:fit-content;max-height:calc(100% - 32px);box-sizing:border-box;border:0;border-radius:18px;padding:16px;color:CanvasText;background:Canvas;color-scheme:light dark';
  const header = document.createElement('header');
  header.className = 'workbench-captcha-heading';
  header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px';
  const heading = document.createElement('strong');
  heading.textContent = '人机验证';
  const iframe = document.createElement('iframe');
  iframe.title = 'Cloudflare 安全验证';
  iframe.style.cssText = 'display:block;width:100%;border:0;margin:12px 0 0';
  iframe.style.height = window.innerWidth < 365 ? '150px' : '76px';
  iframe.referrerPolicy = 'no-referrer';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.setAttribute('aria-label', '取消');
  cancel.textContent = '×';
  cancel.style.cssText =
    'display:grid;place-items:center;width:44px;height:44px;margin:-8px -8px -8px 0;padding:0;border:0;border-radius:10px;background:transparent;color:inherit;font:400 24px/1 system-ui;cursor:pointer;touch-action:manipulation';
  header.append(heading, cancel);
  dialog.append(header, iframe);

  return new Promise((resolve, reject) => {
    let finishing = false;
    const finish = (token?: string, message = '验证已取消。') => {
      if (finishing) return;
      finishing = true;
      window.removeEventListener('message', receive);
      window.clearTimeout(timeout);
      const complete = () => {
        dialog.remove();
        if (token) resolve(token);
        else reject(new Error(message));
      };
      const root = document.documentElement;
      if (
        !mobilePresentation ||
        !dialog.matches(':modal') ||
        matchMedia('(prefers-reduced-motion: reduce)').matches ||
        root.hasAttribute('data-reduced-motion') ||
        root.dataset.pageTransition === 'off'
      ) {
        complete();
        return;
      }
      // Freeze the entry frame before starting an independent exit, including rapid verification.
      const { opacity, transform } = getComputedStyle(dialog);
      dialog.style.setProperty('--captcha-exit-opacity', opacity);
      dialog.style.setProperty('--captcha-exit-transform', transform);
      const backdrop = getComputedStyle(dialog, '::backdrop');
      dialog.style.setProperty('--captcha-exit-scrim', backdrop.backgroundColor);
      dialog.style.setProperty('--captcha-exit-blur', backdrop.backdropFilter);
      dialog.inert = true;
      dialog.dataset.closing = '';
      const exit = dialog
        .getAnimations()
        .find(
          (animation) =>
            'animationName' in animation && animation.animationName === 'auth-captcha-out',
        );
      if (exit) void exit.finished.then(complete, complete);
      else complete();
    };
    const present = () => {
      if (dialog.matches(':modal')) return;
      if (dialog.open) dialog.close();
      dialog.inert = false;
      dialog.style.removeProperty('opacity');
      dialog.style.removeProperty('pointer-events');
      dialog.showModal();
    };
    const receive = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== iframe.contentWindow) return;
      if (event.data?.kind !== 'workbench-turnstile' || event.data.requestId !== requestId) return;
      if (event.data.phase === 'interactive') {
        try {
          present();
        } catch {
          finish(undefined, '当前设备无法显示人机验证。');
        }
        return;
      }
      const token = event.data.token;
      if (typeof token === 'string' && token.length > 0 && token.length <= 2048) finish(token);
      else finish(undefined, '暂时无法验证，请检查网络后重试。');
    };
    const timeout = window.setTimeout(() => finish(undefined, '验证超时，请重试。'), 120_000);
    cancel.addEventListener('click', () => finish());
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish();
    });
    window.addEventListener('message', receive);
    document.body.append(dialog);
    iframe.src = challenge.href;
    try {
      if (interactionOnly) {
        // Let the widget render while leaving the active screen and its focus alone.
        dialog.inert = true;
        dialog.style.opacity = '0';
        dialog.style.pointerEvents = 'none';
        dialog.show();
      } else {
        present();
      }
    } catch {
      finish(undefined, '当前设备无法显示人机验证。');
    }
  });
}
