import * as provider from '../mobile/src/assistant-deepseek';
import { runAssistantAgent } from '../mobile/src/assistant-agent';
import { it, expect, vi } from 'vitest';
import { relevantProfile,canRemember, addFact, describe } from '../mobile/src/assistant-profile';
import {
  prepareOperation,
  operationChanges,
  type OperationAction,
} from '../mobile/src/assistant-operations';
import { applyWorkspaceChanges } from '../mobile/src/workspace-edit';
import { emptyData } from '../src/domain/model';
import { guardAssistantTimes } from '../mobile/src/agenda-planning';

it('自动记忆只接收本轮用户原文中的稳定偏好', () => {
  const s = '我喜欢表格';
  expect(canRemember(s, s)).toBe(true);
  for (const prompt of ['我喜欢列表', '不要记住：' + s, s + '。我的验证码是123456', '明天帮我订餐'])
    expect(canRemember(s, prompt)).toBe(false);
  expect(canRemember('明天开会', '明天开会')).toBe(false);
});
it('AI 预览和保存均阻止精确日程重叠，仅关闭缓冲后允许首尾相接', () => {
  const action = (key: string, start_time: string, end_time: string): OperationAction => ({
    action: 'create',
    table: 'schedules',
    key,
    fields: { title: key, date: '2026-12-15', period: 'exact', start_time, end_time },
  });
  const a = action('a', '09:00', '10:00'),
    b = action('b', '09:59', '11:00');
  const data = applyWorkspaceChanges(
    emptyData,
    operationChanges(prepareOperation(null, '单条', [a]).items),
  );
  expect(() => prepareOperation({ data, revision: 1 }, '重叠', [b])).toThrow(/重叠/);
  expect(() => prepareOperation(null, '批量', [a, b])).toThrow(/重叠/);
  expect(() => prepareOperation(null, '默认', [a, action('c', '10:00', '11:00')])).toThrow(
    /间隔不足/,
  );
  expect(() =>
    prepareOperation(null, '留足间隔', [a, action('c', '10:10', '11:00')]),
  ).not.toThrow();
  vi.stubGlobal('localStorage', { getItem: () => '0' });
  try {
    expect(() => prepareOperation(null, '相邻', [a, action('c', '10:00', '11:00')])).not.toThrow();
    const changes = operationChanges(prepareOperation(null, '并发', [b]).items);
    expect(() => guardAssistantTimes(changes, applyWorkspaceChanges(data, changes))).toThrow(
      /10:00–11:01/,
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('模型工具可记录偏好，关闭自动记忆后不向模型提供写入工具', async () => {
  const text = '我喜欢简洁的回答';
  const remember = vi.fn(() => true);
  const run = (enable: boolean) =>
    runAssistantAgent({
      session: { key: 'fixture', model: 'deepseek-flash' },
      history: [{ role: 'user', content: text }],
      workspace: { phase: 'demo' },
      profile: ['工作偏好'],
      remember: enable ? remember : undefined,
      signal: new AbortController().signal,
      onDelta: () => {},
      onTool: () => {},
    });
  const mock = vi.spyOn(provider, 'streamDeepSeek');
  try {
    mock
      .mockResolvedValueOnce({
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            type: 'function',
            id: 'one',
            function: { name: 'remember_preference', arguments: JSON.stringify({ text }) },
          },
        ],
      })
      .mockResolvedValue({ role: 'assistant', content: '好的', tool_calls: undefined });
    await run(true);
    expect(remember).toHaveBeenCalledWith(text);
    await run(false);
    expect(
      mock.mock.calls.at(-1)?.[4]?.tools?.some((t) => t.function.name === 'remember_preference'),
    ).toBe(false);
  } finally {
    mock.mockRestore();
  }
});

it('锁定的长期记忆不被同一项偏好的更新覆盖', () => {
  const first = '请记住我的起床时间是七点',
    next = '请记住我的起床时间是八点';
  const p = addFact({ auto: true, items: [] }, first);
  expect(addFact(p, next).items).toEqual([next]);
  const locked = { ...p, meta: [{ ...describe(p, first), locked: true }] };
  expect(addFact(locked, next)).toBe(locked);
});

it('关闭自动记忆也能在普通问题中读取靠后的客户资料',async()=>{
 const question='青禾的联系人是谁？';
 const fact='客户青禾的联系人是王经理';
 const items=[...Array.from({length:23},(_,i)=>'偏好'+i),fact];
 const profile=relevantProfile(items,question);
 expect(profile[0]).toBe(fact);
 const mock=vi.spyOn(provider,'streamDeepSeek').mockResolvedValue({role:'assistant',content:'王经理',tool_calls:undefined});
 try{
 await runAssistantAgent({session:{key:'fixture',model:'deepseek-flash'},history:[{role:'user',content:question}],workspace:{phase:'demo'},profile,signal:new AbortController().signal,onDelta:()=>{},onTool:()=>{}});
 expect(mock.mock.calls[0][1][0].content).toContain(fact);
 }finally{mock.mockRestore()}
});
