function decodeEntities(text) {
  return String(text || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    });
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanUrl(raw) {
  const value = decodeEntities(String(raw || '')).trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.hostname.includes('duckduckgo.com') && parsed.searchParams.has('uddg')) {
      return parsed.searchParams.get('uddg') || value;
    }
    if (parsed.hostname.includes('bing.com') && parsed.pathname.startsWith('/ck/a')) {
      const u = parsed.searchParams.get('u');
      if (u && u.startsWith('a1')) {
        const b64 = u.slice(2).replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
        const decoded = atob(padded);
        if (/^https?:\/\//i.test(decoded)) return decoded;
      }
    }
    return /^https?:\/\//i.test(value) ? value : '';
  } catch {
    return '';
  }
}

async function fetchWithTimeout(url, options, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const external = options?.signal;
  const onAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (external) external.removeEventListener('abort', onAbort);
  }
}

async function searchBingRss(query, limit, signal) {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss&setlang=zh-CN`;
  const res = await fetchWithTimeout(
    url,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; LocalWorkbenchBot/1.0)',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
      signal,
    },
    7000,
  );
  if (!res.ok) return [];
  const xml = await res.text();
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) && items.length < limit) {
    const block = match[1];
    const title = stripTags(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '');
    const link = cleanUrl(block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '');
    const snippet = stripTags(block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? '');
    if (title && link) {
      items.push({ title: title.slice(0, 140), url: link, snippet: snippet.slice(0, 280) });
    }
  }
  return items;
}

async function searchDuckDuckGoHtml(query, limit, signal) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const res = await fetchWithTimeout(
    url,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
        Accept: 'text/html',
      },
      signal,
    },
    7500,
  );
  if (!res.ok) return [];
  const html = await res.text();
  const items = [];
  const blocks = html.split(/class="result\b/i).slice(1);
  for (const block of blocks) {
    if (items.length >= limit) break;
    const linkMatch = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;
    const href = cleanUrl(
      linkMatch[1].startsWith('//') ? `https:${linkMatch[1]}` : linkMatch[1],
    );
    const title = stripTags(linkMatch[2]);
    const snippetMatch = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/i);
    const snippet = stripTags(snippetMatch?.[1] ?? '');
    if (title && href) {
      items.push({ title: title.slice(0, 140), url: href, snippet: snippet.slice(0, 280) });
    }
  }
  return items;
}

async function searchWikipedia(query, limit, signal) {
  const lang = /[\u4e00-\u9fff]/.test(query) ? 'zh' : 'en';
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${limit}&utf8=1&format=json`;
  const res = await fetchWithTimeout(
    url,
    {
      headers: { 'User-Agent': 'LocalWorkbench/1.0 (https://workbench.zoujunyispace.cn)' },
      signal,
    },
    6500,
  );
  if (!res.ok) return [];
  const json = await res.json();
  const list = json?.query?.search ?? [];
  return list.slice(0, limit).map((row) => ({
    title: stripTags(row.title).slice(0, 140),
    url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(row.title || '').replace(/ /g, '_'))}`,
    snippet: stripTags(row.snippet).slice(0, 280),
  }));
}

export async function performWebSearch(rawQuery, rawLimit = 5, signal) {
  const query = String(rawQuery || '').trim().slice(0, 180);
  if (!query) return { query: '', provider: 'none', results: [] };
  const limit = Math.max(1, Math.min(8, Number(rawLimit) || 5));

  const providers = [
    ['bing', searchBingRss],
    ['duckduckgo', searchDuckDuckGoHtml],
    ['wikipedia', searchWikipedia],
  ];
  for (const [name, fn] of providers) {
    try {
      const results = await fn(query, limit, signal);
      if (results.length) return { query, provider: name, results };
    } catch {
      // Fall through to next provider.
    }
  }
  return { query, provider: 'none', results: [] };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function onRequestPost({ request }) {
  try {
    const body = await request.json().catch(() => ({}));
    const query = typeof body?.query === 'string' ? body.query.trim() : '';
    if (!query) return jsonResponse({ ok: false, error: '搜索关键词不能为空' }, 400);
    const data = await performWebSearch(query, body?.limit ?? 5, request.signal);
    return jsonResponse({ ok: true, ...data });
  } catch {
    return jsonResponse({ ok: false, error: '联网搜索暂时不可用' }, 502);
  }
}

export async function onRequestGet({ request }) {
  try {
    const url = new URL(request.url);
    const query = (url.searchParams.get('q') || '').trim();
    if (!query) return jsonResponse({ ok: false, error: '缺少参数 q' }, 400);
    const limit = Number(url.searchParams.get('limit') || 5);
    const data = await performWebSearch(query, limit, request.signal);
    return jsonResponse({ ok: true, ...data });
  } catch {
    return jsonResponse({ ok: false, error: '联网搜索暂时不可用' }, 502);
  }
}
