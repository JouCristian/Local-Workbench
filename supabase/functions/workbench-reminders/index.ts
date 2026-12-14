import {joinSpans} from './spans.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import push from 'npm:web-push@3.6.7';
import { reminders, wall, scheduleSlot } from './rules.ts';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const config = () => db.from('workbench_push_config');
const devices = () => db.from('workbench_push_devices');
const cors = { 'Access-Control-Allow-Origin': '*' };
Deno.serve(async (req) => {
  const { data: c } = await config().select().single();
  if (!c) return new Response(null, { status: 503 });
  if (!c.vapid) {
    const { data } = await config()
      .update({ vapid: push.generateVAPIDKeys() })
      .is('vapid', null)
      .select('vapid')
      .maybeSingle();
    c.vapid = data?.vapid ?? (await config().select('vapid').single()).data?.vapid;
  }
  if (req.method === 'GET') return Response.json({ key: c.vapid.publicKey }, { headers: cors });
  if (req.method !== 'POST' || req.headers.get('x-job-token') !== c.token)
    return new Response(null, { status: 403 });
  if (req.headers.get('x-check') === 'crypto') {
    const probe = push.generateRequestDetails(
      {
        endpoint: 'https://web.push.apple.com/probe',
        keys: { p256dh: push.generateVAPIDKeys().publicKey, auth: 'AAAAAAAAAAAAAAAAAAAAAA' },
      },
      '提醒',
      { vapidDetails: { subject: 'mailto:484182908@qq.com', ...c.vapid } },
    );
    const { error } = await db.rpc('workbench_reminder_projection', {
      account: '00000000-0000-0000-0000-000000000000',
    });
    return Response.json({ encrypted: !!probe.body?.length, rpc: !error });
  }
  const { data: list, error } = await devices().select();
  if (error) return new Response(null, { status: 503 });
  let sent = 0,
    failed = 0;
  for (const d of list) {
    try {
      const url = new URL(d.endpoint);
      if (
        ![
          'https://web.push.apple.com',
          'https://fcm.googleapis.com',
          'https://updates.push.services.mozilla.com',
        ].includes(url.origin) ||
        url.username ||
        url.password
      )
        continue;
      const now = wall(new Date(), d.zone),
        hour = new Date(now).getUTCHours();
      if (hour < 8 || hour >= 23) continue;
      const [{ data: s, error: e }, { data: marks, error: m }] = await Promise.all([
        db.rpc('workbench_reminder_projection', { account: d.owner_id }),
        db.from('workbench_reminder_marks').select('slot,state').eq('owner_id', d.owner_id),
      ]);
      if (e || m) throw Error();
      if (!s) continue;
      s.schedules=joinSpans(s.schedules);
      const muted = new Set(marks.map((x) => x.slot));
      const rows = reminders(s, now).filter((r) => !muted.has(r.slot));
      const day = new Date(now).toISOString().slice(0, 10);
      const keys = rows
        .filter(
          (r) => r.trigger >= wall(new Date(d.since_at), d.zone) && now - r.trigger < 86400000,
        )
        .map((r) => r.slot + ':' + r.late);
      const digest = hour === 8 ? '早间计划' : hour === 21 ? '晚间回顾' : '';
      if (digest) keys.push(day + digest);
      if (!keys.some((k) => !d.sent.includes(k))) continue;
      const late = rows.filter((r) => r.late).length;
      const activeProjects = new Set(s.projects.filter((p) => !p.archived_at).map((p) => p.id));
      const tasks = s.tasks.filter(
        (t) => !t.archived_at && (!t.project_id || activeProjects.has(t.project_id)),
      );
      const schedules = s.schedules.filter(
        (x) =>
          x.date === day &&
          (!x.task_id || tasks.some((t) => t.id === x.task_id)) &&
          !marks.some((m) => m.slot === scheduleSlot(x) && m.state !== 'ignore'),
      );
      const summary =
        hour === 8
          ? '今日 ' +
            schedules.length +
            ' 项日程，' +
            tasks.filter((t) => t.due_date === day && t.status !== 'done').length +
            ' 项任务截止'
          : '今日已执行 ' +
            schedules.filter((x) => x.completed_at).length +
            ' / ' +
            schedules.length +
            ' 项日程';
      const text = [
        digest,
        digest ? summary : '',
        late ? late + ' 项待处理' : '',
        rows.length - late ? rows.length - late + ' 项即将开始或截止' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const request = push.generateRequestDetails({ endpoint: d.endpoint, keys: d.keys }, text, {
        TTL: 900,
        vapidDetails: { subject: 'mailto:484182908@qq.com', ...c.vapid },
      });
      const response = await fetch(url, {
        method: 'POST',
        headers: request.headers,
        body: request.body,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      const match = { owner_id: d.owner_id, endpoint: d.endpoint };
      if ([404, 410].includes(response.status)) await devices().delete().match(match);
      else if (response.ok) {
        await devices()
          .update({ sent: [...new Set([...d.sent, ...keys])].slice(-512) })
          .match(match)
          .throwOnError();
        sent++;
      } else failed++;
    } catch {
      failed++;
    }
  }
  return Response.json({ sent, failed });
});
