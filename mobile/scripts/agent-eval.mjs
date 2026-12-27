import { createServer } from 'vite';
import assert from 'node:assert/strict';
const live = process.argv.includes('--live');
if (live && !process.env.DEEPSEEK_API_KEY) throw Error('DEEPSEEK_API_KEY required');
const server = await createServer({ server: { middlewareMode: true, hmr: false } });
globalThis.window = globalThis;
try {
  const { runAssistantAgent } = await server.ssrLoadModule('/src/assistant-agent.ts');
  const { shifted, shiftPlan, verified, isReadOnly, sameTarget } =
    await server.ssrLoadModule('/src/assistant-plan.ts');
  const { prepareOperation } = await server.ssrLoadModule('/src/assistant-operations.ts');
  const today = '2026-12-17',
    stamp = '2026-12-17T12:21:00.000Z';
  const base = (title) => ({
    title,
    notes: '',
    id: crypto.randomUUID(),
    created_at: stamp,
    updated_at: stamp,
  });
  const task = {
    ...base('网络复习'),
    due_date: today,
    due_time: '23:59',
    project_id: null,
    stage_id: null,
    status: 'todo',
    priority: 'medium',
  };
  const row = (title, start_time, end_time) => ({
    ...base(title),
    period: 'exact',
    date: today,
    start_time,
    end_time,
    task_id: null,
    completed_at: null,
  });
  const rows = [
    row('夜跑', '19:30', '20:30'),
    { ...row('网络复习', '20:40', '22:40'), task_id: task.id },
    row('经济学', '22:50', '23:50'),
    { ...row('已完成', '18:00', '19:00'), completed_at: stamp },
    { ...row('讲座', '12:00', '13:00'), date: '2026-12-24' },
  ];
  const snapshot = {
    revision: 1,
    data: { schedules: rows, tasks: [task], events: [], projects: [], stages: [] },
  };
  const route = { mode: 'actual', anchor: '夜跑', scope: 'following' };
  const first = '我现在才开始夜跑，按照之前的计划把后面的日程全部往后推，允许跨天';
  const second =
    '从夜跑开始，今晚所有日程全部往后延50分钟，时长不变，网络复习任务截止改到明天凌晨1:00';
  const check = '为什么你没有识别到经济学是跨天安排？我已经改好了';
  const {explicitShift}=await server.ssrLoadModule('/src/schedule-intent.ts')
  assert.equal(explicitShift(second),50)
  assert.equal(explicitShift('提前半小时'),-30)
  const original = structuredClone(snapshot);
  const args = [today, '20:21', []];
  const one = shiftPlan(snapshot, route, first, ...args).op;
  assert.equal(one.items.length, 3);
  assert.equal(one.items[2].after.end_time, '00:41');
  assert.equal(one.items[2].after.end_date, '2026-12-18');
  const next = {
    ...route,
    mode: 'shift',
    minutes: 50,
    deadline: { title: '网络复习', time: '01:00', date: '2026-12-18' },
  };
  const two = shiftPlan(snapshot, next, second, ...args, one).op;
  assert.equal(two.items.length, 4);
  assert.equal(two.items[3].after.due_time, '01:00');
  assert.equal(two.id, one.id);
  const after = structuredClone(snapshot);
  for (const i of two.items)
    Object.assign(
      after.data[i.table].find((r) => r.id === i.id),
      i.after,
    );
  assert(sameTarget(two, after));
  assert.match(verified(check, after, two), /次日 00:40/);
  assert.throws(() => shiftPlan(after, next, second, ...args, two), /重复/);
  assert.equal(
    prepareOperation(after, '同日', [
      {
        action: 'update',
        key: 'a',
        table: 'schedules',
        id: rows[2].id,
        fields: { end_time: '23:59', end_date: null },
      },
    ]).items[0].after.end_date,
    undefined,
  );
  const categories = {};
  function test(name, fn) {
    fn();
    categories[name] = (categories[name] || 0) + 1;
  }
  for (const date of [
    '2024-02-28',
    '2024-02-29',
    '2026-12-31',
    '2025-01-01',
    '2026-04-30',
    '2026-12-17',
    '2026-01-31',
    '2026-02-28',
  ]) {
    for (const offset of [-1440, -100, -51, -1, 1, 10, 50, 70, 90, 1440])
      for (const input of [
        rows[0],
        rows[2],
        { ...rows[2], start_time: '00:05', end_time: '01:05' },
      ])
        test('calendar', () => {
          const out = shifted({ ...input, date }, offset);
          for (const field of ['start_time', 'end_time'])
            assert.equal(
              Date.parse(
                (field === 'end_time' ? (out.end_date ?? out.date) : out.date) +
                  'T' +
                  out[field] +
                  'Z',
              ),
              Date.parse(date + 'T' + input[field] + 'Z') + offset * 60000,
            );
        });
  }
  for (let i = 1; i <= 30; i++)
    test('group', () => {
      const op = shiftPlan(
        snapshot,
        { ...route, mode: 'shift', minutes: i },
        '夜跑和后面全部顺延' + i + '分钟',
        ...args,
      ).op;
      assert.deepEqual(
        op.items.map((r) => r.id),
        rows.slice(0, 3).map((r) => r.id),
      );
      assert.equal(op.items[0].after.start_time, shifted(rows[0], i).start_time);
    });
  for (let i = 1; i <= 20; i++)
    test('overlap', () =>
      assert.throws(
        () =>
          shiftPlan(
            snapshot,
            { ...route, mode: 'shift', scope: 'one', minutes: i },
            '夜跑顺延' + i + '分钟',
            ...args,
          ),
        /重叠|间隔/,
      ));
  for (const s of ['为什么', '我已经改好了', '我自己处理了', '不要修改', '不用改了', '先别改'])
    for (const t of ['夜跑', '经济学', '网络复习', '任务', '日程'])
      test('readOnly', () => assert(isReadOnly(s + t)));
  assert.deepEqual(snapshot, original);
  const { allowsBatch, groundRoute } = await server.ssrLoadModule('/src/assistant-plan.ts');
  const { stages, relevantProfile } = await server.ssrLoadModule('/src/assistant-stages.ts');
  for (const text of [
    '只改夜跑开始时间，其他不动',
    '后面的计划不要动',
    '别改后续日程',
    '后面全部保持原样',
  ])
    test('scope', () => assert(!allowsBatch(text)));
  test('scope', () =>
    assert.equal(
      groundRoute(next, '今晚剩下的日程顺延50分钟，夜跑任务截止改到明天', snapshot, today).anchor,
      null,
    ));
  test('scope', () =>
    assert.throws(() => shiftPlan(snapshot, route, first, today, '20:21', [rows[0].id]), /没找到/));
  test('scope', () =>
    assert.throws(
      () => shiftPlan(snapshot, next, '从夜跑开始全部再推10分钟', ...args, two),
      /截止/,
    ));
  test('scope', () =>
    assert.throws(
      () =>
        shiftPlan(snapshot, { ...next, deadline: null }, '从夜跑开始全部再推10分钟', ...args, two),
      /保留/,
    ));
  test('memory', () =>
    assert.deepEqual(relevantProfile(['喜欢表格', '每晚跑步'], '查询今天的天气'), ['喜欢表格']));
  const savedFetch = globalThis.fetch;
  try {
    const controller = new AbortController();
    const pipeline = stages(
      { key: 'synthetic', model: 'deepseek-flash' },
      controller.signal,
      () => {},
      stamp,
    );
    let attempts = 0;
    globalThis.fetch = async () =>
      ++attempts === 1
        ? new Response('', { status: 504 })
        : Response.json({
            choices: [
              { message: { content: JSON.stringify({ mode: 'query' }) }, finish_reason: 'stop' },
            ],
          });
    assert.equal((await pipeline.classify('查询', '', '2026-12-17', '20:21')).mode, 'query');
    assert.equal(attempts, 2);
    let calls = 0;
    globalThis.fetch = async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify(
                ++calls === 1 ? route : { approved: false, question: '请确认范围。' },
              ),
            },
            finish_reason: 'stop',
          },
        ],
      });
    const rejected = await runAssistantAgent({
      history: [{ role: 'user', content: first }],
      workspace: { inspect: async () => snapshot },
      sentAt: '2026-12-17T20:21:00',
      signal: controller.signal,
      onTool: () => {},
      onDelta: () => {},
      session: { key: 'synthetic', model: 'deepseek-flash' },
    });
    assert.equal(rejected.changes.length, 0);
    assert.equal(rejected.text, '请确认范围。');
    assert.deepEqual(snapshot, original);
    categories.rejected = 1;
    let retries = 0;
    globalThis.fetch = async () =>
      Response.json({
        choices: [
          {
            message: { content: JSON.stringify(++retries === 1 ? route : { approved: true }) },
            finish_reason: 'stop',
          },
        ],
      });
    const resume = (data) =>
      runAssistantAgent({
        history: [
          { role: 'user', content: first },
          { role: 'assistant', content: rejected.text },
          { role: 'user', content: '就这样吧' },
        ],
        workspace: { inspect: async () => data },
        memory: rejected.memory,
        sentAt: '2026-12-17T20:35:00',
        signal: controller.signal,
        onTool: () => {},
        onDelta: () => {},
        session: { key: 'synthetic', model: 'deepseek-flash' },
      });
    assert.equal((await resume({ ...snapshot, revision: 2 })).changes.length, 0);
    assert.equal((await resume(snapshot)).changes[0].operation.items[0].after.start_time, '20:21');
    categories.resume = 2;
    controller.abort();
    await assert.rejects(pipeline.classify('查询', '', today, '20:21'), { name: 'AbortError' });
    assert.equal(attempts, 2);
    categories.network = 2;
  } finally {
    globalThis.fetch = savedFetch;
  }
  console.log(categories);
  if (live) {
    for (const [text, n] of [
      ['查询今晚的夜跑从几点开始，只回答时间', 0],
      ['明天凌晨新建日程「练习」从00:45到01:20', 1],
      ['为什么你没识别到经济学跨天？我自己改好了', 0],
      ['从夜跑开始，今晚剩下的日程一并顺延半小时，保持原时长', 3],
    ]) {
      const response = await runAssistantAgent({
        history: [{ role: 'user', content: text }],
        workspace: { inspect: async () => (n ? snapshot : after) },
        sentAt: '2026-12-17T20:21:00',
        signal: new AbortController().signal,
        onTool: console.log,
        onDelta: () => {},
        session: { key: process.env.DEEPSEEK_API_KEY, model: 'deepseek-flash' },
      });
      console.log(
        text,
        response.text,
        response.changes.map((c) => c.operation.items.length),
      );
      assert.equal(response.changes[0]?.operation.items.length ?? 0, n);
      if (n === 1) assert.equal(response.changes[0].operation.items[0].after.date, '2026-12-18');
    }

    let history = [],
      operations = [],
      memory;
    for (const [prompt, data, count] of [
      [first, snapshot, 3],
      [second, snapshot, 4],
      [check, after, 0],
    ]) {
      history.push({ role: 'user', content: prompt });
      const res = await runAssistantAgent({
        history,
        workspace: { inspect: async () => data },
        memory,
        operations,
        sentAt: '2026-12-17T20:21:00',
        signal: new AbortController().signal,
        onTool: console.log,
        onDelta: () => {},
        session: { key: process.env.DEEPSEEK_API_KEY, model: 'deepseek-flash' },
      });
      console.log(
        res.text,
        res.changes.map((c) => c.operation.title),
      );
      assert.equal(res.changes[0]?.operation.items.length ?? 0, count);
      if (count) {
        const op = res.changes[0].operation;
        assert.equal(op.items[2].after.end_time, count === 3 ? '00:41' : '00:40');
        assert.equal(op.items[2].after.end_date, '2026-12-18');
        if (count === 4) assert.equal(op.items[3].after.due_time, '01:00');
        operations = [op];
      }
      memory = res.memory;
      history.push({ role: 'assistant', content: res.text });
    }
  }
} finally {
  await server.close();
}
