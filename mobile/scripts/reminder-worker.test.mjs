import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

test('push badge, individual events, focused and cold-start links', async () => {
  const handlers = {},
    badges = [],
    sent = [];
  let windows = [],
    url,
    received;
  const self = {
    addEventListener: (name, fn) => (handlers[name] = fn),
    registration: { showNotification: async (title, options) => sent.push({ title, ...options }) },
    navigator: {
      setAppBadge: async (n) => badges.push(n),
      clearAppBadge: async () => badges.push(0),
    },
    clients: {
      matchAll: async () => windows,
      openWindow: async (u) => {
        url = u;
      },
    },
  };
  vm.runInNewContext(readFileSync(new URL('../src/service-worker.js', import.meta.url), 'utf8'), {
    self,
    PRECACHE: [],
    URLSearchParams,
    URL,
  });
  function emit(name, data) {
    let pending;
    handlers[name]({ ...data, waitUntil: (p) => (pending = p) });
    return pending;
  }
  for (const count of [3, 0]) {
    const payload = {
      owner: 'account',
      kind: 'schedule',
      id: 'id/' + count,
      title: 'event',
      body: '09:00',
      count,
    };
    await emit('push', { data: { text: () => JSON.stringify(payload) } });
    const notice = sent.at(-1);
    assert.equal(notice.body, payload.body);
    assert.equal(notice.title, payload.title);
    await emit('notificationclick', { notification: { ...notice, close() {} } });
    if (!windows.length) {
      assert.equal(new URLSearchParams(url.split('?')[1]).get('id'), payload.id);
      windows = [{ focus: async () => {}, postMessage: (msg) => (received = msg) }];
    } else assert.equal(received.id, payload.id);
  }
  assert.deepEqual(badges, [3, 0]);
  assert.notEqual(sent[0].tag, sent[1].tag);
  self.Notification={maxActions:2}
  const point={owner:'account',kind:'schedule',id:'point',point:true,version:'v1',title:'提醒',body:'09:00'}
  await emit('push',{data:{text:()=>JSON.stringify(point)}})
  const notice=sent.at(-1)
  assert.equal(notice.actions.length,2)
  await emit('notificationclick',{action:'later-point',notification:{...notice,close(){}}})
  assert.equal(received.action,'later-point')
  assert.equal(received.version,'v1')
});
