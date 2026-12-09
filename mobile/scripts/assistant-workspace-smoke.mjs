import assert from 'node:assert/strict';

const endpoint = 'https://api.deepseek.com/chat/completions';
const event = (choice) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
const end = 'data: [DONE]\n\n';
const text = (content) => event({ delta: { content }, finish_reason: 'stop' }) + end;
const call = (id, name, args) => {
  const serialized = JSON.stringify(args);
  const first = Math.floor(serialized.length / 2);
  return (
    event({
      delta: {
        tool_calls: [{ index: 0, id, function: { name, arguments: serialized.slice(0, first) } }],
      },
    }) +
    event({
      delta: { tool_calls: [{ index: 0, function: { arguments: serialized.slice(first) } }] },
      finish_reason: 'tool_calls',
    }) +
    end
  );
};

export async function checkWorkspaceAssistant(
  page,
  { snapshot, loseReceipt, restoreReceipt, advanceRevision },
) {
  let modelFailure;
  let sentStaleMode = false;
  let scheduleAttempts = 0;
  const requests = [];
  await page.route(endpoint, async (route) => {
    const input = route.request().postDataJSON();
    requests.push(input);
    const { messages, tools } = input;
    const prompt = messages.findLast(
      (message) =>
        message.role === 'user' && !message.content.startsWith('应用确认工作台读取已开启'),
    ).content;
    const last = messages.at(-1);
    let body;
    try {
      if (!tools) body = text('OK');
      else if (prompt === '读取关闭时测试') {
        assert(!tools.some((item) => item.function.name === 'query_records'));
        if (last.role !== 'tool') body = call('blocked', 'query_records', { table: 'events' });
        else {
          assert.equal(JSON.parse(last.content).ok, false);
          assert(!JSON.stringify(messages).includes('手机新增休息日'));
          body = text('关闭时无法查询工作台。');
        }
      } else if (prompt === '查询休息日并记住目标') {
        assert(tools.some((item) => item.function.name === 'query_records'));
        assert(messages[0].content.includes('read_local=true'));
        if (!sentStaleMode) {
          sentStaleMode = true;
          body = text('工作台读取模式当前处于关闭状态。');
        } else if (last.role !== 'tool') {
          assert.equal(input.tool_choice, 'required');
          body = call('read', 'query_records', { table: 'events' });
        } else if (last.tool_call_id === 'read') {
          const result = JSON.parse(last.content).result;
          assert.equal(result.records[0].title, '手机新增休息日');
          assert.equal(Object.hasOwn(result.records[0], 'notes'), false);
          body = call('memory', 'remember_intent', { summary: '本对话以梳理本周计划为目标' });
        } else body = text('查到手机新增休息日。');
      } else if (prompt === '安排精确日程') {
        const schedule = {
          title: '单周期 CPU 的 RTL 设计与验证',
          actions: [{
            table: 'schedules', action: 'create', key: 'schedule',
            fields: { title: '单周期 CPU 的 RTL 设计与验证', date: '2026-12-09', period: 'exact', start_time: '14:30', end_time: '17:30' },
          }],
        };
        if (last.role !== 'tool' && ++scheduleAttempts === 1) {
          body = event({ delta: { tool_calls: [{ index: 0, id: 'partial', function: { name: 'prepare_operation', arguments: '{' } }] } });
        } else if (last.role !== 'tool') {
          body = event({ delta: { tool_calls: [
            { index: 1, id: 'preview-schedule', function: { name: 'prepare_operation', arguments: JSON.stringify(schedule) } },
            { index: 0, id: 'check-date', function: { name: 'calculate_dates', arguments: JSON.stringify({ items: [{ date: '2026-12-09', add_days: 0 }] }) } },
          ] } }) + event({ finish_reason: 'tool_calls' }).trimEnd();
        } else {
          assert.deepEqual(messages.slice(-2).map(({ tool_call_id }) => tool_call_id), ['check-date', 'preview-schedule']);
          assert(messages.slice(-2).every(({ content }) => JSON.parse(content).ok));
          body = event({ delta: { content: '已生成精确日程草稿。' }, finish_reason: 'stop' });
        }
      } else if (prompt.startsWith('准备任务')) {
        assert(messages[0].content.includes('本对话以梳理本周计划为目标'));
        if (last.role !== 'tool')
          body = call('preview', 'prepare_operation', {
            title: prompt,
            actions: [{ table: 'tasks', action: 'create', key: 'task', fields: { title: prompt } }],
          });
        else {
          assert.equal(JSON.parse(last.content).ok, true);
          body = text('请确认操作卡。');
        }
      } else {
        assert(!JSON.stringify(messages).includes('手机新增休息日'));
        assert(!JSON.stringify(messages).includes('本对话以梳理本周计划为目标'));
        body = text('本轮不会读取工作台。');
      }
    } catch (error) {
      modelFailure = error;
      body = text('测试夹具断言失败。');
    }
    await route.fulfill({ contentType: 'text/event-stream', body });
  });

  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.getByRole('link', { name: '设置模型' }).click();
  await page.getByLabel('API Key', { exact: true }).fill('sk-workspace-agent-fixture');
  await button('测试并启用').click();
  await page.getByText('DeepSeek 已启用').waitFor();
  await page.getByRole('link', { name: 'AI 助手', exact: true }).click();
  const field = page.getByRole('textbox', { name: '输入消息' });
  async function send(prompt, answer) {
    await field.fill(prompt);
    await button('发送消息').click();
    await page.getByText(answer, { exact: true }).last().waitFor();
    await button('发送消息').waitFor();
    if (modelFailure) throw modelFailure;
  }
  const mode = button('工作台读取模式');
  assert.equal(await mode.getAttribute('aria-pressed'), 'false');
  const offShape = await mode.locator('.fog-swap-current svg').getAttribute('class');
  const modeCenter = () => mode.evaluate((button) => Array.from(button.querySelectorAll('svg'), (icon) => {
    const { x, y, width, height } = icon.getBoundingClientRect();
    return [x + width / 2, y + height / 2];
  }));
  const [initialCenter] = await modeCenter();
  async function setMode(enabled) {
    await mode.click();
    const sheet = page.getByRole('dialog', { name: '工作台读取模式' });
    await sheet
      .getByRole('button', { name: enabled ? /^读工作台数据/ : /^不读工作台数据/ })
      .click();
    await sheet.waitFor({ state: 'hidden' });
    assert.equal(await mode.getAttribute('aria-pressed'), String(enabled));
  }
  await send('读取关闭时测试', '关闭时无法查询工作台。');
  await setMode(true);
  for (const center of await modeCenter()) {
    assert(center.every((coordinate, index) => Math.abs(coordinate - initialCenter[index]) < .5));
  }
  assert.notEqual(await mode.locator('.fog-swap-current svg').getAttribute('class'), offShape);
  await send('查询休息日并记住目标', '查到手机新增休息日。');
  assert.equal(
    await page.getByText('工作台读取模式当前处于关闭状态。', { exact: true }).count(),
    0,
  );

  async function preview(title) {
    await send(title, '请确认操作卡。');
    await page.getByRole('button', { name: new RegExp(`${title}.*待确认`) }).click();
    return page.getByRole('dialog', { name: title });
  }
  const initial = snapshot().revision;
  await send('安排精确日程', '已生成精确日程草稿。');
  assert.equal(scheduleAttempts, 2);
  assert.equal(snapshot().revision, initial, 'a recovered stream only creates a preview');
  await page.getByRole('button', { name: /单周期 CPU 的 RTL 设计与验证.*待确认/ }).click();
  const schedule = page.getByRole('dialog', { name: '单周期 CPU 的 RTL 设计与验证' });
  const viewport = page.viewportSize();
  await page.setViewportSize({ ...viewport, width: 320 });
  await schedule.getByText('14:30', { exact: true }).waitFor();
  await schedule.getByText('17:30', { exact: true }).waitFor();
  assert(await schedule.locator('.assistant-operation-items dd').evaluateAll((fields) =>
    fields.every((field) => field.scrollWidth <= field.clientWidth + 1)));
  await schedule.getByRole('button', { name: '编辑草稿' }).click();
  const agendaEditor = page.getByRole('dialog', { name: '编辑草稿' });
  await agendaEditor.getByLabel('开始时间').waitFor();
  assert(await agendaEditor.locator('fieldset').evaluate((form) => {
    const right = form.getBoundingClientRect().right;
    return Array.from(form.querySelectorAll('input, textarea, select'), (field) =>
      field.getBoundingClientRect().right <= right).every(Boolean);
  }));
  await agendaEditor.getByRole('button', { name: '返回预览' }).click();
  await agendaEditor.waitFor({ state: 'detached' });
  await schedule.getByRole('button', { name: '关闭详情' }).click();
  await schedule.waitFor({ state: 'hidden' });
  await page.setViewportSize(viewport);
  const detail = await preview('准备任务并核对回执');
  assert.equal(snapshot().revision, initial, 'the agent cannot publish a draft');
  await detail.getByRole('button', { name: '编辑草稿' }).click();
  const editor = page.getByRole('dialog', { name: '编辑草稿' });
  await editor.waitFor();
  assert.equal(await page.locator('.workbench-sheet[open]').count(), 2, 'the edit form covers the existing preview');
  const notes = editor.getByLabel('备注');
  await notes.focus();
  const focus = await notes.evaluate(async (input) => {
    await Promise.all(input.getAnimations().map(({ finished }) => finished));
    const style = getComputedStyle(input);
    return { outline: style.outlineStyle, shadow: style.boxShadow, caret: style.caretColor, accent: style.getPropertyValue('--accent').trim() };
  });
  assert(focus.outline === 'none' && focus.shadow.includes('inset') && focus.accent);
  await notes.blur();
  await editor.getByLabel('标题').fill('从操作卡确认的新任务');
  await editor.getByRole('button', { name: '更新预览' }).click();
  await editor.waitFor({ state: 'detached' });
  await detail.getByText(/新建任务.*从操作卡确认的新任务/).waitFor();
  assert.equal(snapshot().revision, initial, 'editing the preview does not write business data');
  loseReceipt();
  await detail.getByRole('button', { name: '确认并保存', exact: true }).click();
  await detail.locator('.assistant-operation-action-row[data-layout="save"]').waitFor();
  await detail
    .getByRole('button', { name: '核对保存状态' })
    .waitFor({ timeout: 25000 })
    .catch(async (error) => {
      throw new Error(
        `丢失回执模拟：revision=${snapshot().revision}，${await detail.textContent({ timeout: 2000 })}`,
        { cause: error },
      );
    });
  restoreReceipt();
  await detail.getByRole('button', { name: '核对保存状态' }).click();
  await detail.getByText('云端已确认保存。', { exact: true }).waitFor();
  assert(await detail.getByRole('button', { name: '已完成', exact: true }).isDisabled());
  assert.equal(
    snapshot().revision,
    initial + 1,
    'checking a lost receipt never submits a second write',
  );
  assert.equal(
    snapshot().workspace.tasks.filter(({ title }) => title === '从操作卡确认的新任务').length,
    1,
  );
  await detail.getByRole('button', { name: '关闭详情' }).click();
  await detail.waitFor({ state: 'hidden' });

  const conflict = await preview('准备任务并检测冲突');
  advanceRevision();
  await conflict.getByRole('button', { name: '确认并保存', exact: true }).click();
  await conflict.getByRole('button', { name: '重新生成预览' }).waitFor();
  assert.equal(snapshot().revision, initial + 2);
  await conflict.getByRole('button', { name: '取消操作' }).click();
  const confirmCancel = conflict.getByRole('button', { name: '确认删除', exact: true });
  const cancelSave = conflict.getByRole('button', { name: '取消保存', exact: true });
  await cancelSave.waitFor();
  const expanded = await conflict.locator('.workbench-sheet-panel').evaluate((panel) => {
    const animation = panel.getAnimations().find(({ id }) => id === 'sheet-resize');
    const frames = animation?.effect.getKeyframes();
    return Boolean(frames && parseFloat(frames[0].height) < parseFloat(frames.at(-1).height));
  });
  assert(expanded, 'cancel confirmation expands the same sheet');
  await cancelSave.click();
  await conflict.getByRole('button', { name: '取消操作', exact: true }).click();
  await confirmCancel.waitFor();
  assert.equal(snapshot().revision, initial + 2);
  await confirmCancel.click();
  const cancelled = conflict.getByRole('button', { name: '已取消', exact: true });
  await cancelled.waitFor();
  assert(await cancelled.isDisabled());
  await conflict.getByRole('button', { name: '关闭详情' }).click();
  await conflict.waitFor({ state: 'hidden' });

  const successful = await preview('准备任务并检查完成反馈');
  await successful.getByRole('button', { name: '确认并保存', exact: true }).click();
  const returning = successful.locator('[data-feedback="returning"] .me-avatar-action-label');
  await returning.waitFor({ state: 'attached' });
  const finalFrames = await returning.evaluate(async (label) => {
    const animation = label.getAnimations().find(({ id }) => id === 'save-feedback-label');
    if (!animation) return [];
    await animation.finished;
    const opacity = [];
    for (let frame = 0; frame < 5; frame++) {
      await new Promise(requestAnimationFrame);
      opacity.push(Number(getComputedStyle(label).opacity));
    }
    return opacity;
  });
  assert.deepEqual(finalFrames, [1, 1, 1, 1, 1], 'the completed label stays visible during cleanup');
  assert(await successful.getByRole('button', { name: '已完成', exact: true }).isDisabled());
  await successful.getByRole('button', { name: '关闭详情' }).click();
  await successful.waitFor({ state: 'hidden' });
  await setMode(false);
  await send('关闭后检查隐私', '本轮不会读取工作台。');
  assert(requests.some(({ messages }) => messages.some(({ role }) => role === 'tool')));
  await page.unroute(endpoint);
}
