const siteKey = (import.meta.env.VITE_WORKBENCH_TURNSTILE_SITE_KEY ?? '').trim();
const scriptUrl = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const retryDelay = 1200;

type ChallengeResult = {
  phase?: 'rendered' | 'interactive' | 'retrying';
  token?: string;
  reason?: string;
  code?: string;
};
type Turnstile = {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      size: 'compact' | 'flexible';
      theme: 'auto';
      appearance: 'always';
      retry: 'never';
      callback: (token: string) => void;
      'error-callback': (code: string) => boolean;
      'expired-callback': () => void;
      'timeout-callback': () => void;
    },
  ): string;
  remove(widget: string): void;
  reset(widget: string): void;
};

const getTurnstile = () => (window as Window & { turnstile?: Turnstile }).turnstile;
const isChallengeRejection = (code: string) => /^(?:300|600)\d{3}$/.test(code);

class AuthCaptchaError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

function mountDirectChallenge(
  container: HTMLDivElement,
  report: (result: ChallengeResult) => void,
) {
  let active = true;
  let retried = false;
  let timer: number | undefined;
  let script: HTMLScriptElement | undefined;
  let current: { api: Turnstile; id: string } | undefined;

  function render() {
    if (!active) return;
    const api = getTurnstile();
    if (!api) {
      report({ reason: 'script' });
      return;
    }
    try {
      const id = api.render(container, {
        sitekey: siteKey,
        size: container.clientWidth < 300 ? 'compact' : 'flexible',
        theme: 'auto',
        appearance: 'always',
        retry: 'never',
        callback: (token) => {
          if (active) report({ token });
        },
        'expired-callback': () => {
          if (active) report({ reason: 'expired' });
        },
        'timeout-callback': () => {
          if (active) report({ reason: 'expired' });
        },
        'error-callback': (value) => {
          if (!active) return true;
          const code = String(value);
          if (!retried && (isChallengeRejection(code) || code === '200500')) {
            retried = true;
            report({ phase: 'retrying' });
            timer = window.setTimeout(() => {
              if (!active || !current) return;
              try {
                current.api.reset(current.id);
              } catch {
                report({ reason: 'widget', code });
              }
            }, retryDelay);
          } else {
            report({ reason: 'widget', code });
          }
          return true;
        },
      });
      if (active) {
        current = { api, id };
        report({ phase: 'rendered' });
      } else {
        api.remove(id);
      }
    } catch {
      if (active) report({ reason: 'widget' });
    }
  }

  function loadScript(canRetry: boolean) {
    if (!active) return;
    if (getTurnstile()) {
      render();
      return;
    }
    const next = document.createElement('script');
    script = next;
    next.src = scriptUrl;
    next.async = true;
    next.onload = render;
    next.onerror = () => {
      next.remove();
      if (!active) return;
      if (canRetry) timer = window.setTimeout(() => loadScript(false), retryDelay);
      else report({ reason: 'script' });
    };
    document.head.append(next);
  }

  queueMicrotask(() => loadScript(true));
  return () => {
    active = false;
    window.clearTimeout(timer);
    script?.remove();
    if (current) current.api.remove(current.id);
  };
}

function challengeError(reason: unknown, value: unknown) {
  const code = typeof value === 'string' && /^\d{6}$/.test(value) ? value : '';
  if (reason === 'script' || code === '200500') {
    return `Cloudflare 人机验证组件加载失败，请重试（代码 ${code || 'LOAD'}）。`;
  }
  if (reason === 'expired' || code === '110600' || code === '110620') {
    return '人机验证已超时或过期，请重新验证。';
  }
  if (['110100', '110110', '110200', '400020', '400021', '400070'].includes(code)) {
    return `网站的人机验证配置异常，请联系支持（代码 ${code}）。`;
  }
  if (code === '110500') {
    return '当前浏览器无法完成人机验证，请在 Safari 或新版浏览器中重试（代码 110500）。';
  }
  if (isChallengeRejection(code)) {
    return `Cloudflare 未通过人机验证（代码 ${code}）。请切换 Wi‑Fi 或移动数据后重试。`;
  }
  if (code) return `Cloudflare 未通过本次人机验证，请重试（代码 ${code}）。`;
  return '无法完成人机验证，请重新验证。';
}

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

  const standalone =
    mobilePresentation &&
    ((navigator as Navigator & { standalone?: boolean }).standalone === true ||
      matchMedia('(display-mode: standalone)').matches);
  if (standalone) return runAuthCaptcha({ mobilePresentation, direct: true });
  try {
    return await runAuthCaptcha({ mobilePresentation, interactionOnly });
  } catch (error) {
    if (
      mobilePresentation &&
      interactionOnly &&
      error instanceof AuthCaptchaError &&
      isChallengeRejection(error.code)
    )
      return runAuthCaptcha({ mobilePresentation, direct: true });
    throw error;
  }
}

function runAuthCaptcha({
  mobilePresentation,
  interactionOnly = false,
  direct = false,
}: {
  mobilePresentation: boolean;
  interactionOnly?: boolean;
  direct?: boolean;
}): Promise<string> {
  const origin = challengeOrigin();
  const requestId = crypto.randomUUID();
  const challenge = new URL('/security-check.html', origin);
  challenge.search = new URLSearchParams({
    requestId,
    siteKey,
    parentOrigin: location.origin,
    progress: '1',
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
  heading.tabIndex = -1;
  heading.autofocus = true;
  heading.style.outline = 'none';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = '正在加载人机验证…';
  status.style.cssText = 'margin:10px 0 0;font:400 13px/1.4 system-ui;opacity:.74';
  const iframe = document.createElement('iframe');
  iframe.title = 'Cloudflare 安全验证';
  iframe.style.cssText = 'display:block;width:100%;border:0;margin:12px 0 0';
  iframe.style.height = window.innerWidth < 365 ? '150px' : '76px';
  iframe.referrerPolicy = 'no-referrer';
  const container = document.createElement('div');
  container.className = 'workbench-captcha-widget';
  container.style.cssText = 'min-width:0;margin-top:12px';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.setAttribute('aria-label', '取消');
  cancel.textContent = '×';
  cancel.style.cssText =
    'display:grid;place-items:center;width:44px;height:44px;margin:-8px -8px -8px 0;padding:0;border:0;border-radius:10px;background:transparent;color:inherit;font:400 24px/1 system-ui;cursor:pointer;touch-action:manipulation';
  header.append(heading, cancel);
  dialog.append(header, status, direct ? container : iframe);

  return new Promise((resolve, reject) => {
    let finishing = false;
    let timeout: number;
    let stopWidget: (() => void) | undefined;
    const finish = (token?: string, message = '验证已取消。', code = '') => {
      if (finishing) return;
      finishing = true;
      window.removeEventListener('message', receive);
      window.clearTimeout(timeout);
      if (stopWidget) {
        container.style.minHeight = `${container.offsetHeight}px`;
        try {
          stopWidget();
        } catch {
          // A provider teardown must not keep the authentication form locked.
        }
      }
      const complete = () => {
        dialog.remove();
        if (token) resolve(token);
        else reject(new AuthCaptchaError(message, code));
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
      heading.focus({ preventScroll: true });
    };
    const handleResult = (result: ChallengeResult) => {
      if (finishing) return;
      if (result.phase === 'rendered' || result.phase === 'retrying') {
        status.textContent =
          result.phase === 'retrying' ? '验证未通过，正在重新验证…' : '正在等待 Cloudflare 验证…';
        window.clearTimeout(timeout);
        timeout = window.setTimeout(
          () => finish(undefined, '人机验证已超时，请重新验证。'),
          120_000,
        );
        return;
      }
      if (result.phase === 'interactive') {
        try {
          present();
        } catch {
          finish(undefined, '当前设备无法显示人机验证。');
        }
        return;
      }
      const { token, reason, code } = result;
      if (typeof token === 'string' && token.length > 0 && token.length <= 2048) finish(token);
      else finish(undefined, challengeError(reason, code), typeof code === 'string' ? code : '');
    };
    const receive = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== iframe.contentWindow) return;
      if (event.data?.kind !== 'workbench-turnstile' || event.data.requestId !== requestId) return;
      handleResult(event.data);
    };
    timeout = window.setTimeout(
      () => finish(undefined, '人机验证组件加载超时，请重试（代码 LOAD_TIMEOUT）。'),
      30_000,
    );
    cancel.addEventListener('click', () => finish());
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish();
    });
    document.body.append(dialog);
    if (!direct) {
      window.addEventListener('message', receive);
      iframe.src = challenge.href;
    }
    try {
      if (interactionOnly) {
        // Let the widget render while leaving the active screen and its focus alone.
        dialog.inert = true;
        dialog.style.opacity = '0';
        dialog.style.pointerEvents = 'none';
        dialog.show();
      } else {
        present();
        if (direct) stopWidget = mountDirectChallenge(container, handleResult);
      }
    } catch {
      finish(undefined, '当前设备无法显示人机验证。');
    }
  });
}
