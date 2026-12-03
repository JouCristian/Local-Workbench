const params = new URLSearchParams(location.search);
const requestId = params.get('requestId') ?? '';
const parentOrigin = params.get('parentOrigin') ?? '';
const siteKey = params.get('siteKey') ?? '';
const interactionOnly = params.get('appearance') === 'interaction-only';
const reportProgress = params.get('progress') === '1';
const container = document.querySelector('#challenge');
const trustedParent = [
  location.origin,
  'http://tauri.localhost',
  'https://tauri.localhost',
  'http://127.0.0.1:1420',
].includes(parentOrigin);

if (
  window.parent !== window &&
  trustedParent &&
  /^[a-f0-9-]{36}$/i.test(requestId) &&
  /^[a-z0-9_-]{12,100}$/i.test(siteKey)
) {
  const report = (result) => {
    window.parent.postMessage({ kind: 'workbench-turnstile', requestId, ...result }, parentOrigin);
  };
  const render = () => {
    try {
      container.replaceChildren();
      let retried = false;
      const widget = window.turnstile.render(container, {
        sitekey: siteKey,
        size: container.clientWidth < 300 ? 'compact' : 'flexible',
        theme: 'auto',
        appearance: interactionOnly ? 'interaction-only' : 'always',
        retry: 'never',
        'before-interactive-callback': () => {
          if (interactionOnly) report({ phase: 'interactive' });
        },
        'error-callback': (errorCode) => {
          const code = String(errorCode);
          if (code === '200500' && !retried) {
            retried = true;
            window.setTimeout(() => {
              try {
                window.turnstile.reset(widget);
              } catch {
                report({ reason: 'widget', code });
              }
            }, 1200);
            return true;
          }
          report({ reason: 'widget', code });
          return true;
        },
        'expired-callback': () => report({ reason: 'expired' }),
        'timeout-callback': () => report({ reason: 'expired' }),
        callback: (token) => report({ token }),
      });
      if (reportProgress) report({ phase: 'rendered' });
    } catch {
      report({ reason: 'widget' });
    }
  };
  const loadScript = (canRetry) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.onload = render;
    script.onerror = () => {
      script.remove();
      if (canRetry) window.setTimeout(() => loadScript(false), 1200);
      else report({ reason: 'script' });
    };
    document.head.append(script);
  };
  loadScript(true);
} else {
  container.textContent = '请从 Local Workbench 打开验证。';
}
