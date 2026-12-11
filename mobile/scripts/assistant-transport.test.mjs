import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/assistant-deepseek.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { streamDeepSeek } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
globalThis.window = globalThis;

function openStream(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let controller;
  const stream = new ReadableStream({ start(init) { controller = init; } });
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => {
    signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
  });
  const deltas = [];
  const reply = streamDeepSeek({ key: 'sk-test-only-key', model: 'deepseek-flash' },
    [{ role: 'user', content: 'ping' }], new AbortController().signal, (delta) => deltas.push(delta));
  const push = async (chunk) => {
    controller.enqueue(new TextEncoder().encode(chunk));
    await setImmediate();
  };
  return { reply, push, deltas };
}

test('provider keep-alives extend stream idle time without rendering text', async (t) => {
  const { reply, push, deltas } = openStream(t);
  await setImmediate();
  t.mock.timers.tick(50_000);
  await push(': keep-alive\r\n\r\n');
  t.mock.timers.tick(50_000);
  assert.deepEqual(deltas, []);
  await push('data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\r\n\r\n');
  assert.equal((await reply).content, 'OK');
  assert.deepEqual(deltas, ['OK']);
});

test('continuous keep-alives cannot extend a request without a response indefinitely', async (t) => {
  const { reply, push } = openStream(t);
  const timedOut = assert.rejects(reply, { code: 'timeout' });
  await setImmediate();
  for (let index = 0; index < 3; index++) {
    t.mock.timers.tick(50_000);
    await push(': keep-alive\n\n');
  }
  t.mock.timers.tick(30_001);
  await timedOut;
});
