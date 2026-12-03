const params = new URLSearchParams(location.search);
const requestId = params.get('requestId') ?? '';
const parentOrigin = params.get('parentOrigin') ?? '';
const siteKey = params.get('siteKey') ?? '';
const interactionOnly = params.get('appearance') === 'interaction-only';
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
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.onload = () => {
    try {
      container.replaceChildren();
      window.turnstile.render(container, {
        sitekey: siteKey,
        size: container.clientWidth < 260 ? 'compact' : 'flexible',
        theme: 'auto',
        appearance: interactionOnly ? 'interaction-only' : 'always',
        'before-interactive-callback': () => {
          if (interactionOnly) report({ phase: 'interactive' });
        },
        'error-callback': () => report(),
        'expired-callback': () => report(),
        callback: (token) => report({ token }),
      });
    } catch {
      report();
    }
  };
  script.onerror = () => report();
  document.head.append(script);
} else {
  container.textContent = '请从 Local Workbench 打开验证。';
}
