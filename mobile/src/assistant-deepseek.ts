export const deepSeekModels = [
  { id: 'deepseek-flash', label: 'DeepSeek Flash', capability: '可识别图片' },
  { id: 'deepseek-v4-pro', label: 'DeepSeek Pro', capability: null },
] as const;
export type DeepSeekModel = (typeof deepSeekModels)[number]['id'];
export type DeepSeekSession = { key: string; model: DeepSeekModel };
export type DeepSeekToolCall = {
  id: string; type: 'function'; function: { name: string; arguments: string };
};
export type DeepSeekContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file_id: string };
export type DeepSeekMessage =
  | { role: 'user'; content: string | DeepSeekContentPart[] }
  | { role: 'system'; content: string }
  | { role: 'assistant'; content: string | null; reasoning_content?: string; tool_calls?: DeepSeekToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export type DeepSeekTool = {
  type: 'function'; function: { name: string; description: string; parameters: object };
};
export const deepSeekModelLabel = (model: DeepSeekModel) =>
  deepSeekModels.find(({ id }) => id === model)?.label ?? deepSeekModels[0].label;

export const deepSeekFailureText = {
  workspace: '暂时无法读取工作台，未修改记录，请联网后重试。',
  auth: 'DeepSeek 拒绝了密钥，请在设置中检查 API Key。',
  quota: 'DeepSeek 账户余额不足。',
  limit: 'DeepSeek 请求过于频繁，请稍后再试。',
  offline: '无法连接 DeepSeek，请检查网络后重试。',
  timeout: '等待 DeepSeek 回复超时，请重试。',
  request: 'DeepSeek 未接受本次请求，请检查模型、附件或对话长度。',
  unavailable: 'DeepSeek 暂时无法完成请求。',
  attachment: '无法读取附件。请检查格式，文本文件需使用 UTF-8 编码。',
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
const streamIdleTimeout = 60_000;
const streamDeadline = 180_000;
const bufferedDeadline = 75_000;
const dsmlPattern = /<\s*[｜|]\s*[｜|]\s*DSML\s*[｜|]\s*[｜|]/i;

export function containsDsml(text: string) {
  return dsmlPattern.test(text);
}

export function stripDsml(text: string) {
  const match = dsmlPattern.exec(text);
  return match ? text.slice(0, match.index).trim() : text;
}

function dsmlHoldback(text: string) {
  const idx = text.lastIndexOf('<');
  if (idx < 0 || text.length - idx > 28) return 0;
  const tail = text.slice(idx);
  if (/^<\s*[｜|]?(?:\s*[｜|]?(?:\s*D(?:S(?:M(?:L(?:\s*[｜|]?(?:\s*[｜|]?)?)?)?)?)?)?)?$/i.test(tail)) {
    return tail.length;
  }
  return 0;
}

type RequestOptions = {
  maxTokens?: number;
  tools?: DeepSeekTool[];
  toolChoice?: 'auto' | 'required';
  buffered?: boolean;
  thinking?: boolean;
  onReasoningDelta?: (delta: string) => void;
  onToolCallStart?: (name: string) => void;
};

export function validDeepSeekKey(key: string) {
  return /^sk-[A-Za-z0-9_-]{12,256}$/.test(key);
}

function failForStatus(status: number): never {
  if (status === 401 || status === 403) throw new DeepSeekFailure('auth');
  if (status === 402) throw new DeepSeekFailure('quota');
  if (status === 429) throw new DeepSeekFailure('limit');
  if (status === 400 || status === 404 || status === 413 || status === 422)
    throw new DeepSeekFailure('request');
  if (status === 408 || status === 504) throw new DeepSeekFailure('timeout');
  throw new DeepSeekFailure('unavailable');
}

type Chunk = {
  error?: unknown;
  choices?: {
    delta?: { content?: unknown; reasoning_content?: unknown; tool_calls?: unknown };
    finish_reason?: unknown;
  }[];
};

function completeArguments(raw: string) {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

export async function streamDeepSeek(
  session: DeepSeekSession,
  messages: DeepSeekMessage[],
  signal: AbortSignal,
  onDelta: (delta: string) => void,
  {
    maxTokens = 3072,
    tools,
    toolChoice = 'auto',
    buffered = false,
    thinking = false,
    onReasoningDelta,
    onToolCallStart,
  }: RequestOptions = {},
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener('abort', abort, { once: true });
  let timer: number | undefined;
  const startTimeout = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(expire, streamIdleTimeout);
  };
  let expired = false;
  function expire() { expired = true; abort(); }
  const deadline = window.setTimeout(expire, buffered ? bufferedDeadline : streamDeadline);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  let eventSize = 0;
  let text = '';
  let reasoningText = '';
  let emitted = 0;
  let dsmlBlocked = false;
  const calls = new Map<number, DeepSeekToolCall>();
  const announcedCalls = new Set<number>();
  const toolNames = new Set((tools ?? []).map((t) => t.function.name));
  let finish: unknown;

  function flushSafeText(final = false) {
    if (dsmlBlocked) return;
    const match = dsmlPattern.exec(text);
    if (match) {
      dsmlBlocked = true;
      const safeEnd = match.index;
      if (safeEnd > emitted) {
        const piece = text.slice(emitted, safeEnd);
        emitted = safeEnd;
        onDelta(piece);
      }
      return;
    }
    const hold = final ? 0 : dsmlHoldback(text);
    const safeEnd = text.length - hold;
    if (safeEnd > emitted) {
      const piece = text.slice(emitted, safeEnd);
      emitted = safeEnd;
      onDelta(piece);
    }
  }

  function consumeEvent() {
    const event = data.join('\n');
    data = [];
    eventSize = 0;
    if (!event) return false;
    if (event.trim() === '[DONE]') return true;
    let chunk: Chunk;
    try {
      chunk = JSON.parse(event);
    } catch {
      throw new DeepSeekFailure('interrupted');
    }
    return consumeChunk(chunk);
  }

  function consumeChunk(chunk: Chunk) {
    if (!chunk || chunk.error) throw new DeepSeekFailure('unavailable');
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finish = choice.finish_reason;
    const reasoningDelta = choice?.delta?.reasoning_content;
    if (typeof reasoningDelta === 'string' && reasoningDelta.length) {
      reasoningText += reasoningDelta;
      if (reasoningText.length > 131_072) throw new DeepSeekFailure('length');
      onReasoningDelta?.(reasoningDelta);
      controller.signal.throwIfAborted();
    }
    const delta = choice?.delta?.content;
    if (typeof delta === 'string' && delta.length) {
      text += delta;
      if (text.length > 131_072) throw new DeepSeekFailure('length');
      flushSafeText(false);
      controller.signal.throwIfAborted();
    }
    if (tools?.length && Array.isArray(choice?.delta?.tool_calls)) {
      for (const part of choice.delta.tool_calls) {
        const index = part?.index;
        if (!Number.isInteger(index) || index < 0 || index >= 8) throw new DeepSeekFailure('interrupted');
        const call = calls.get(index) ?? { id: '', type: 'function' as const, function: { name: '', arguments: '' } };
        calls.set(index, call);
        if (typeof part.id === 'string') call.id += part.id;
        if (typeof part.function?.name === 'string') call.function.name += part.function.name;
        if (typeof part.function?.arguments === 'string') call.function.arguments += part.function.arguments;
        if (
          onToolCallStart &&
          !announcedCalls.has(index) &&
          call.function.name &&
          (toolNames.has(call.function.name) || call.function.arguments.length > 0)
        ) {
          announcedCalls.add(index);
          onToolCallStart(call.function.name);
        }
        if (call.id.length > 128 || call.function.name.length > 80 || call.function.arguments.length > 96_000)
          throw new DeepSeekFailure('length');
      }
    }
    return Boolean(finish);
  }

  function consumeLine(line: string) {
    if (line === '') return consumeEvent();
    if (line.startsWith('data:')) {
      eventSize += line.length + 1;
      if (eventSize > 262_144) throw new DeepSeekFailure('length');
      data.push(line.slice(5).trimStart());
    }
    return false;
  }

  try {
    if (!buffered) startTimeout();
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
        thinking: { type: thinking ? 'enabled' : 'disabled' },
        stream: !buffered,
        max_tokens: thinking ? Math.max(maxTokens, 6144) : maxTokens,
        ...(tools?.length ? { tools, tool_choice: toolChoice } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) failForStatus(response.status);
    const contentType = response.headers.get('content-type');
    if (buffered && contentType?.includes('application/json')) {
      const completion = await response.json();
      controller.signal.throwIfAborted();
      if (completion?.error) throw new DeepSeekFailure('unavailable');
      const choice = completion?.choices?.[0];
      const message = choice?.message;
      // Run the full message through the same validation as streamed deltas.
      const tool_calls = Array.isArray(message?.tool_calls)
        ? message.tool_calls.map((call: object, index: number) => ({ ...call, index }))
        : undefined;
      consumeChunk({
        choices: [
          {
            delta: {
              content: message?.content,
              reasoning_content: message?.reasoning_content,
              tool_calls,
            },
            finish_reason: choice?.finish_reason,
          },
        ],
      });
    } else if (!buffered && response.body && contentType?.includes('text/event-stream')) {
      startTimeout();
      reader = response.body.getReader();
      let done = false;
      while (!done) {
        const part = await reader.read();
        controller.signal.throwIfAborted();
        if (part.value?.length) startTimeout();
        buffer += decoder.decode(part.value, { stream: !part.done });
        if (buffer.length > 262_144) throw new DeepSeekFailure('interrupted');
        while (!done) {
          const lineEnd = buffer.search(/[\r\n]/);
          if (lineEnd < 0) break;
          const cr = buffer[lineEnd] === '\r';
          if (cr && lineEnd === buffer.length - 1 && !part.done) break;
          const delimiter = cr && buffer[lineEnd + 1] === '\n' ? 2 : 1;
          const line = buffer.slice(0, lineEnd);
          buffer = buffer.slice(lineEnd + delimiter);
          done = consumeLine(line);
        }
        if (part.done && !done) {
          if (buffer) consumeLine(buffer);
          if (data.length) consumeEvent();
          break;
        }
      }
    } else {
      throw new DeepSeekFailure('unavailable');
    }
    if (finish === 'length') throw new DeepSeekFailure('length');
    if (finish === 'content_filter') throw new DeepSeekFailure('filtered');
    flushSafeText(true);
    if (finish === 'tool_calls' && tools?.length && calls.size) {
      const toolCalls = [...calls].sort(([left], [right]) => left - right).map(([, call]) => call);
      const ids = new Set(toolCalls.map(({ id }) => id));
      if (ids.size === toolCalls.length && toolCalls.every(({ id, function: fn }) =>
        id.trim() && fn.name.trim() && completeArguments(fn.arguments))) {
        const clean = stripDsml(text);
        return {
          role: 'assistant',
          content: clean || null,
          ...(reasoningText ? { reasoning_content: reasoningText } : {}),
          tool_calls: toolCalls,
        } as const;
      }
    }
    const cleanText = stripDsml(text);
    if (finish !== 'stop' || !cleanText.trim() || calls.size) throw new DeepSeekFailure('interrupted');
    return {
      role: 'assistant',
      content: cleanText,
      ...(reasoningText ? { reasoning_content: reasoningText } : {}),
      leakedDsml: dsmlBlocked,
    } as const;
  } catch (error) {
    if (signal.aborted || error instanceof DeepSeekFailure) throw error;
    throw new DeepSeekFailure(
      expired ? 'timeout' : error instanceof SyntaxError || reader ? 'interrupted' : 'offline',
    );
  } finally {
    window.clearTimeout(timer);
    window.clearTimeout(deadline);
    signal.removeEventListener('abort', abort);
    // The stream can be cancelled as soon as the terminal event is observed.
    if (reader) void reader.cancel().catch(() => {});
  }
}
