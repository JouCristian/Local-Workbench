import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({ server: { middlewareMode: true, hmr: false } });
try {
  const { runAssistantAgent } = await server.ssrLoadModule('/src/assistant-agent.ts');
  const { scheduleIntent } = await server.ssrLoadModule('/src/schedule-intent.ts');
  const { localDate } = await server.ssrLoadModule('/../src/domain/dates.ts');
  globalThis.window = globalThis;
  globalThis.fetch = () => {
    throw Error('Unexpected model request');
  };
  const date = localDate(new Date()),
    stamp = new Date().toISOString();
  const row = (title, start_time, end_time) => ({
    id: crypto.randomUUID(),
    date,
    title,
    start_time,
    end_time,
    notes: '保留',
    period: 'exact',
    task_id: null,
    completed_at: null,
    updated_at: stamp,
    created_at: stamp,
  });
  const schedules = [
    row('校园跑', '19:00', '20:30'),
    row('计算机网络复习', '20:40', '22:40'),
    row('金融学习', '22:50', '23:50'),
  ];
  const data = { tasks: [], projects: [], events: [], stages: [], schedules };
  const original = structuredClone(data);
  const first = '这个校园跑的开启时间帮我往后推迟15分钟吧';
  const run = (content, operations = []) =>
    runAssistantAgent({
      workspace: { inspect: async () => ({ revision: 1, data }) },
      history: [
        { role: 'user', content: first },
        { role: 'assistant', content: '将后面两段一并顺延' },
        { role: 'user', content },
      ],
      operations,
      onDelta() {},
      onTool() {},
      signal: new AbortController().signal,
    });
  for (const p of [
    first,
    '不是，我只是让这个校园跑的开始时间往后延迟十五分钟',
    '不是，只改开始时间，往后推一刻钟',
    '把这个校园跑的开始时间往后推15分钟，结束时间不变',
  ]) {
    const res = await run(p);
    assert.equal(res.changes.length, 1, res.text);
    const op = res.changes[0].operation;
    assert.equal(op.items.length, 1);
    assert.equal(op.items[0].id, schedules[0].id);
    assert.deepEqual(op.actions[0].fields, { start_time: '19:15' });
    assert.equal(op.items[0].after.end_time, '20:30');
    assert.equal(op.state, 'pending');
  }
  const prior = (await run(first)).changes[0].operation;
  const revised = await run('不是，只改校园跑的开始时间，往后推15分钟', [prior]);
  assert.equal(revised.changes[0].operation.id, prior.id);
  assert.equal(revised.changes[0].operation.items[0].after.start_time, '19:15');
  assert.deepEqual((await run('校园跑结束时间提前15分钟')).changes[0].operation.actions[0].fields, {
    end_time: '20:15',
  });
  for (const p of ['校园跑结束时间推迟15分钟', '校园跑开始时间推迟100分钟'])
    assert.equal((await run(p)).changes.length, 0);
  assert.equal(scheduleIntent('校园跑整体推迟十五分钟'), undefined);
  assert.deepEqual(data, original);
  schedules[1].start_time = '20:35';
  assert.equal((await run(first)).changes.length, 1, 'shrinking cannot reduce an existing gap');
  schedules.push(row('校园跑', '06:00', '07:00'));
  assert.equal((await run(first)).changes.length, 0, 'ambiguous schedule');
  console.log('boundary previews PASS');
} finally {
  await server.close();
}
