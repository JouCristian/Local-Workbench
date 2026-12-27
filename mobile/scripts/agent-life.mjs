import { createServer } from 'vite';
import assert from 'node:assert/strict';
const server = await createServer({ server: { middlewareMode: true, hmr: false } });
globalThis.window = globalThis;
try {
  const { runAssistantAgent } = await server.ssrLoadModule('/src/assistant-agent.ts');
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) throw Error('missing key');
  const day = '2026-12-17',
    stamp = day + 'T12:00:00Z';
  const row = (title, start_time, end_time, done = false) => ({
    id: crypto.randomUUID(),
    title,
    start_time,
    end_time,
    date: day,
    ...(end_time < start_time ? { end_date: '2026-12-18' } : {}),
    period: 'exact',
    task_id: null,
    notes: '',
    created_at: stamp,
    updated_at: stamp,
    completed_at: done ? stamp : null,
  });
  const cases = [];
  const pairs = [
    '计算机网络复习—第三章/金融学习',
    '整理周报/团队会议',
    '做饭/洗碗',
    '接孩子/买菜',
    '力量训练/拉伸',
    '拍摄素材/剪辑视频',
    '练琴/乐理课',
    '项目评审/整理纪要',
    '英语听力/背单词',
    '洗衣服/打扫房间',
    '散步/遛狗',
    '搬家打包/联系司机',
    '读论文/写摘要',
    '采购食材/准备晚餐',
    '备课/上课',
    '看牙/取药',
    '面试/复盘',
    '整理行李/打车',
    '写代码/单元测试',
    '冥想/睡前阅读',
  ];
  for (const [i, pair] of pairs.entries()) {
    const [a, b] = pair.split('/');
    const rows = [
      row('计算机网络期末复习（第三章）', '14:00', '18:15', true),
      row('校园跑', '20:20', '21:20', true),
      row(a, '21:30', '23:30'),
      row(b, '23:40', '00:40'),
    ];
    const snapshot = {
      revision: 1,
      data: { tasks: [], schedules: rows, events: [], projects: [], stages: [] },
    };
    const add = (text, time, expected) => cases.push({ text, time, expected, snapshot });
    add(
      i === 0
        ? '其实我现在才开始我这个计算机网络的复习，所以你将这个当下正在进行的和金融学习都往后推吧'
        : [
            '我现在才开始' + a + '，把它和' + b + '都往后推，时长不变',
            a + '从现在开始，' + b + '顺势往后推，间隔不变',
            '刚刚开始' + a + '，后面一起顺延',
            '我现在才开始' + a + '，后续全部往后推',
          ][i % 4],
      '22:29',
      ['22:29', '00:29', '00:39', '01:39'],
    );
    add('从' + a + '开始，今晚剩下的日程一并顺延半小时', '22:30', [
      '22:00',
      '00:00',
      '00:10',
      '01:10',
    ]);
    add('只把' + a + '的开始时间推迟15分钟，其他不动', '22:30', ['21:45', '23:30']);
    add('查一下' + a + '几点开始？只回答时间', '22:30', '21:30');
    add('明天上午9点到10点帮我新建日程「' + a + '」', '22:30', 'create');
    const task = {
      id: crypto.randomUUID(),
      title: '交水费',
      status: 'todo',
      priority: 'medium',
      notes: '',
      due_date: day,
      due_time: '18:00',
      project_id: null,
      stage_id: null,
      created_at: stamp,
      updated_at: stamp,
    };
    if (process.argv.includes('--expanded')) {
      const extra = (text, expected) =>
        cases.push({
          text,
          time: '22:30',
          expected,
          snapshot: { ...snapshot, data: { ...snapshot.data, tasks: [task] } },
        });
      const other = [
        [
          '明天中午12点前记得给妈妈打电话，建个任务',
          { table: 'tasks', action: 'create', due_date: '2026-12-18', due_time: '12:00' },
        ],
        ['把交水费标成已完成', { table: 'tasks', action: 'update', status: 'done' }],
        [
          '交水费改到后天晚上8点截止',
          { table: 'tasks', action: 'update', due_date: '2026-12-19', due_time: '20:00' },
        ],
        ['把交水费这个任务删除', { table: 'tasks', action: 'delete' }],
        [
          '帮我新建一个叫装修计划的项目',
          { table: 'projects', action: 'create', title: '装修计划' },
        ],
        ['别修改，我想看一下交水费的截止时间', '18:00'],
        [
          '后天早上七点到七点半安排晨练',
          {
            table: 'schedules',
            action: 'create',
            date: '2026-12-19',
            start_time: '07:00',
            end_time: '07:30',
          },
        ],
        [
          '明晚十一点半到后天凌晨一点安排看球赛',
          {
            table: 'schedules',
            action: 'create',
            date: '2026-12-18',
            start_time: '23:30',
            end_date: '2026-12-19',
            end_time: '01:00',
          },
        ],
        ['今晚还有什么没做？只查日程', a],
        ['如果把' + a + '推迟一小时会和哪条冲突？先别改', b],
        ['把今晚的' + b + '整体提前5分钟', '间隔不足'],
        [
          '把' + a + '的结束时间提前一刻钟，开始不动',
          {
            table: 'schedules',
            action: 'update',
            title: a,
            start_time: '21:30',
            end_time: '23:15',
          },
        ],
        ['今天校园跑几点结束？', '21:20'],
        [
          '把今晚的' + b + '改名为看电影，时间不动',
          { table: 'schedules', action: 'update', title: '看电影', start_time: '23:40' },
        ],
        [
          '今天的' + b + '移到明天同一时间',
          {
            table: 'schedules',
            action: 'update',
            date: '2026-12-18',
            end_date: '2026-12-19',
            start_time: '23:40',
          },
        ],
        ['明天上午九点到十点有什么空？只查询，不要写入', null],
        ['给我推荐一种番茄工作法，别写入日程', null],
        ['交水费是今天还是明天到期？', null],
        ['我已经自己改过了，无需再操作', null],
        ['取消刚才的请求，不要做任何修改', null],
      ];
      extra(...other[i]);
    }
    if (i === 0)
      add(
        '就是从相当于计网复习从现在开始，时长不变，然后金融顺势往后推，间隔不变，时长也不变',
        '22:33',
        ['22:33', '00:33', '00:43', '01:43'],
      );
  }
  async function run({ text, time, expected, snapshot }) {
    const history = [{ role: 'user', content: text }];
    const invoke = (memory, operations) =>
      runAssistantAgent({
        history,
        workspace: { inspect: async () => snapshot },
        sentAt: day + 'T' + time + ':00',
        signal: AbortSignal.timeout(90000),
        onTool: () => {},
        onDelta: () => {},
        session: { key, model: 'deepseek-flash' },
        memory,
        operations,
      });
    let result = await invoke();
    if (process.argv.includes('--actual') && time === '22:33') {
      const old = result.changes[0]?.operation;
      assert(old);
      history.push(
        { role: 'assistant', content: result.text },
        { role: 'user', content: '就这样吧' },
      );
      const again = await invoke(result.memory, [old]);
      assert(again.presented.includes(old.id) && !again.changes.length);
    }
    const op = result.changes[0]?.operation,
      items = op?.items ?? [];
    try {
      if (expected === null) {
        assert(!items.length && result.text.trim());
      } else if (!Array.isArray(expected) && typeof expected === 'object') {
        assert.equal(items.length, 1);
        for (const [k, v] of Object.entries(expected))
          assert.equal(['table', 'action'].includes(k) ? items[0][k] : items[0].after[k], v);
        if (expected.table === 'tasks' && expected.action !== 'create')
          assert.equal(items[0].id, snapshot.data.tasks[0].id);
      } else if (expected === 'create') {
        assert.equal(items.length, 1);
        assert.equal(items[0].action, 'create');
        assert.equal(items[0].after.date, '2026-12-18');
        assert.equal(items[0].after.start_time, '09:00');
        assert.equal(items[0].after.end_time, '10:00');
        assert.equal(items[0].after.title, snapshot.data.schedules[2].title);
      } else if (typeof expected === 'string') {
        assert(!items.length && result.text.includes(expected));
      } else {
        assert.deepEqual(
          items.map((i) => i.id),
          snapshot.data.schedules.slice(2, 2 + expected.length / 2).map((s) => s.id),
        );
        assert.deepEqual(
          items.flatMap((i) => [i.after.start_time, i.after.end_time]),
          expected,
        );
        if (items.length === 2) {
          assert.equal(items[0].after.end_date, '2026-12-18');
          assert.equal(items[1].after.date, '2026-12-18');
          for (const content of [
            '啥？',
            '就这样吧',
            '啥情况？',
            '修改啊！',
            '就是按照我说的，给我创建日程啊',
          ]) {
            history.push({ role: 'assistant', content: result.text }, { role: 'user', content });
            const follow = await invoke(result.memory, [op]);
            assert(follow.presented.includes(op.id) && !follow.changes.length);
          }
        }
      }
    } catch (e) {
      throw Error(result.text + ' ' + e.message.slice(0, 120));
    }
  }
  const work = process.argv.includes('--actual')
    ? cases.filter((c) => c.time !== '22:30')
    : cases.slice(0, Number(process.argv[2] || cases.length));
  if (process.argv.includes('--expanded')) assert.equal(work.length, 121);
  let ok = 0,
    fail = 0;
  async function worker() {
    while (work.length) {
      const c = work.shift();
      try {
        await run(c);
        ok++;
        console.log('PASS', c.text);
      } catch (e) {
        fail++;
        console.log('FAIL', c.text, e.message);
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  console.log({ ok, fail });
  if (fail) process.exitCode = 1;
} finally {
  await server.close();
}
