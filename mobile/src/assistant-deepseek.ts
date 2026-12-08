export const deepSeekModels = [
  { id: 'deepseek-flash', label: 'DeepSeek Flash', capability: '可识别图片（Windows）' },
  { id: 'deepseek-v4-pro', label: 'DeepSeek Pro', capability: null },
] as const;
export type DeepSeekModel = (typeof deepSeekModels)[number]['id'];
export type DeepSeekSession = { key: string; model: DeepSeekModel };
export type DeepSeekMessage = { role: 'user' | 'assistant'; content: string };
export const deepSeekModelLabel = (model: DeepSeekModel) =>
  deepSeekModels.find(({ id }) => id === model)?.label ?? deepSeekModels[0].label;

export const deepSeekFailureText = {
  auth: 'DeepSeek 拒绝了密钥，请在设置中检查 API Key。',
  quota: 'DeepSeek 账户余额不足。',
  limit: 'DeepSeek 请求过于频繁，请稍后再试。',
  offline: '无法连接 DeepSeek，请检查网络后重试。',
  timeout: '等待 DeepSeek 回复超时。',
  unavailable: 'DeepSeek 暂时无法完成请求。',
  interrupted: 'DeepSeek 连接提前结束，已保留收到的内容。',
  length: '回复达到长度上限。',
  filtered: 'DeepSeek 结束了本次回复。',
} as const;
export type DeepSeekFailureCode = keyof typeof deepSeekFailureText;

export class DeepSeekFailure extends Error {
  constructor(readonly code: DeepSeekFailureCode) {
    super(deepSeekFailureText[code]);
  }
}

const endpoint = 'https://api.deepseek.com/chat/completions';
const idleTimeout = 45_000;

export function validDeepSeekKey(key: string) {
  return /^sk-[A-Za-z0-9_-]{12,256}$/.test(key);
}

function failForStatus(status: number): never {
  if (status === 401 || status === 403) throw new DeepSeekFailure('auth');
  if (status === 402) throw new DeepSeekFailure('quota');
  if (status === 429) throw new DeepSeekFailure('limit');
  throw new DeepSeekFailure('unavailable');
}

type Chunk = {
  error?: unknown;
  choices?: { delta?: { content?: unknown }; finish_reason?: unknown }[];
};

export async function streamDeepSeek(
  session: DeepSeekSession,
  messages: DeepSeekMessage[],
  signal: AbortSignal,
  onDelta: (delta: string) => void,
  maxTokens = 3072,
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener('abort', abort, { once: true });
  let timer: number | undefined;
  let expired = false;
  const startTimeout = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      expired = true;
      abort();
    }, idleTimeout);
  };
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  let receivedText = false;
  let finish: unknown;

  function consumeEvent() {
    const event = data.join('\n');
    data = [];
    if (!event) return false;
    if (event === '[DONE]') return true;
    let chunk: Chunk;
    try {
      chunk = JSON.parse(event);
    } catch {
      throw new DeepSeekFailure('interrupted');
    }
    if (!chunk || chunk.error) throw new DeepSeekFailure('unavailable');
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finish = choice.finish_reason;
    const delta = choice?.delta?.content;
    if (typeof delta === 'string' && delta.length) {
      receivedText ||= Boolean(delta.trim());
      onDelta(delta);
      controller.signal.throwIfAborted();
      startTimeout();
    }
    return false;
  }

  try {
    startTimeout();
    const response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${session.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: session.model,
        messages,
        thinking: { type: 'disabled' },
        stream: true,
        max_tokens: maxTokens,
      }),
      signal: controller.signal,
    });
    if (!response.ok) failForStatus(response.status);
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
      throw new DeepSeekFailure('unavailable');
    }
    reader = response.body.getReader();
    let done = false;
    while (!done) {
      const part = await reader.read();
      controller.signal.throwIfAborted();
      buffer += decoder.decode(part.value, { stream: !part.done });
      if (buffer.length > 262_144) throw new DeepSeekFailure('interrupted');
      let lineEnd = buffer.indexOf('\n');
      while (lineEnd >= 0) {
        const line = buffer.slice(0, lineEnd).replace(/\r$/, '');
        buffer = buffer.slice(lineEnd + 1);
        if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        if (line === '' && consumeEvent()) {
          done = true;
          break;
        }
        lineEnd = buffer.indexOf('\n');
      }
      if (part.done && !done) throw new DeepSeekFailure('interrupted');
    }
    if (finish === 'length') throw new DeepSeekFailure('length');
    if (finish === 'content_filter') throw new DeepSeekFailure('filtered');
    if (finish !== 'stop' || !receivedText) throw new DeepSeekFailure('interrupted');
  } catch (error) {
    if (signal.aborted || error instanceof DeepSeekFailure) throw error;
    throw new DeepSeekFailure(
      expired ? 'timeout' : !navigator.onLine || !reader ? 'offline' : 'interrupted',
    );
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    // The stream can be cancelled as soon as the terminal event is observed.
    if (reader) void reader.cancel().catch(() => {});
  }
}
