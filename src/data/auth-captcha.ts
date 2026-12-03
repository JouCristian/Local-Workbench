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

export async function requestAuthCaptcha(): Promise<string | undefined> {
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
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', '人机验证');
  dialog.style.cssText =
    'position:fixed;inset:0;margin:auto;width:min(340px, calc(100% - 32px));height:fit-content;max-height:calc(100% - 32px);box-sizing:border-box;border:0;border-radius:18px;padding:16px;color:CanvasText;background:Canvas;color-scheme:light dark';
  const heading = document.createElement('strong');
  heading.textContent = '人机验证';
  const iframe = document.createElement('iframe');
  iframe.title = 'Cloudflare 安全验证';
  iframe.style.cssText = 'display:block;width:100%;border:0;margin:12px 0';
  iframe.style.height = window.innerWidth < 365 ? '150px' : '76px';
  iframe.referrerPolicy = 'no-referrer';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '取消';
  dialog.append(heading, iframe, cancel);

  return new Promise((resolve, reject) => {
    const finish = (token?: string, message = '验证已取消。') => {
      window.removeEventListener('message', receive);
      window.clearTimeout(timeout);
      dialog.remove();
      if (token) resolve(token);
      else reject(new Error(message));
    };
    const receive = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== iframe.contentWindow) return;
      if (event.data?.kind !== 'workbench-turnstile' || event.data.requestId !== requestId) return;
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
      dialog.showModal();
    } catch {
      finish(undefined, '当前设备无法显示人机验证。');
    }
  });
}
