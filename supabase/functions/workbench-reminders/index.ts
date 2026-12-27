import { joinSpans } from './spans.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import push from 'npm:web-push@3.6.7';
import { reminders, wall, scheduleSlot } from './rules.ts';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const config = () => db.from('workbench_push_config');
const devices = () => db.from('workbench_push_devices');
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const probes = new Map<string, number>();
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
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
  if (
    req.method === 'POST' &&
    req.headers.has('authorization') &&
    !req.headers.has('x-job-token')
  ) {
    const reply = (state: string) => Response.json({ state }, { headers: cors });
    const input = await req.json().catch(() => null);
    if (!input) return reply('device');
    const token = req.headers.get('authorization')?.replace(/^Bearer /i, '');
    const user = (await db.auth.getUser(token)).data.user;
    if (!user) return reply('auth');
    const { endpoint } = input;
    if (typeof endpoint !== 'string' || endpoint.length > 1800) return reply('device');
    const { data: d } = await devices()
      .select('endpoint,keys')
      .eq('owner_id', user.id)
      .eq('endpoint', endpoint)
      .maybeSingle();
    if (!d) return reply('device');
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
        return reply('device');
      if ((probes.get(user.id) ?? 0) > Date.now()) return reply('wait');
      probes.set(user.id, Date.now() + 60000);
      const r = push.generateRequestDetails(d, '这是一条测试通知，工作台提醒已送达。', {
        TTL: 120,
        vapidDetails: { subject: 'mailto:484182908@qq.com', ...c.vapid },
      });
      const res = await fetch(url, {
        method: 'POST',
        headers: r.headers,
        body: r.body,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });

      return reply(res.ok ? 'accepted' : [404, 410].includes(res.status) ? 'expired' : 'rejected');
    } catch {
      return reply('failed');
    }
  }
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
      const quiet=hour<8||hour>=23;
      const [{ data: s, error: e }, { data: marks, error: m }] = await Promise.all([
        db.rpc('workbench_reminder_projection', { account: d.owner_id }),
        db.from('workbench_reminder_marks').select('slot,state').eq('owner_id', d.owner_id),
      ]);
      if (e || m) throw Error();
      if (!s) continue;
      s.schedules = joinSpans(s.schedules);
      const muted = new Set(marks.map((x) => x.slot));
      const rows = reminders(s, now,s.defaults??undefined).filter((r) => !muted.has(r.slot));
      const day = new Date(now).toISOString().slice(0, 10);
      const candidates = rows
        .filter(
          (r) => r.trigger >= wall(new Date(d.since_at), d.zone) && now - r.trigger < 86400000,
        )
        .filter((r) => !d.sent.includes(r.sendKey??(r.slot + ':' + r.late)))
        .filter(r=>r.point?now-r.trigger<300000&&(r.reason!=='再次提醒'||!quiet):!quiet)
        .sort((a,b)=>Number(!!b.point)-Number(!!a.point))
        .slice(0, 4);
      const digest = hour === 8 ? '早间计划' : hour === 21 ? '晚间回顾' : '';
      const includeDigest = digest && !d.sent.includes(day + digest);
      if (!candidates.length && !includeDigest) continue;
      const late = rows.filter((r) => r.late).length;
      const activeProjects = new Set(s.projects.filter((p) => !p.archived_at).map((p) => p.id));
      const tasks = s.tasks.filter(
        (t) => !t.archived_at && (!t.project_id || activeProjects.has(t.project_id)),
      );
      const schedules = s.schedules.filter(
        (x) =>
          !x.reminder&& (x.date === day ||
            (x.date < day &&
              x.end_date &&
              (x.end_date > day || (x.end_date === day && x.end_time !== '00:00')))) &&

          !marks.some((m) => m.slot === scheduleSlot(x) && m.state !== 'ignore'),
      );
      const summary =
        hour === 8
          ? '今日 ' +
            schedules.filter(x=>!x.completed_at).length +
            ' 项待执行日程，' +
            tasks.filter((t) => t.due_date === day && t.status !== 'done').length +
            ' 项任务截止'
          : '今日已执行 ' +
            schedules.filter((x) => x.completed_at).length +
            ' / ' +
            schedules.length +
            ' 项日程';
      const digestText = [
        digest,
        digest ? summary : '',
        late ? late + ' 项待处理' : '',
        rows.length - late ? rows.length - late + ' 项即将开始或截止' : '',
      ]
        .filter(Boolean)
        .join(' · ');

      const delivered: string[] = [];
      for (const row of candidates.length ? candidates : [null]) {
        // Recheck the projection after any preceding push requests. Defer a changed batch to the next job.
        const [fresh,states]=await Promise.all([
          db.rpc('workbench_reminder_projection',{account:d.owner_id}),
          db.from('workbench_reminder_marks').select('slot,state').eq('owner_id',d.owner_id)
        ])
        if(fresh.error||states.error||!fresh.data)break
        fresh.data.schedules=joinSpans(fresh.data.schedules)
        if(JSON.stringify(fresh.data)!==JSON.stringify(s)||JSON.stringify(states.data)!==JSON.stringify(marks))break
        const clock=wall(new Date(),d.zone)
        if(row&&!reminders(fresh.data,clock,fresh.data.defaults??undefined).some(x=>x.slot===row.slot&&x.trigger===row.trigger&&x.late===row.late))continue
        const kind = row?.kind;
        const item =
          row &&
          (kind === 'schedule' ? s.schedules : kind === 'deadline' ? s.tasks : s.projects).find(
            (x) => x.id === row.id,
          );
        const status = row?.point?(row.late?row.reason:'提醒事项 · '+row.reason):
          kind === 'schedule'
            ? row?.late
              ? '日程已结束'
              : (row?.reason?.startsWith('提前')&&clock-row.trigger>=60000?'日程即将开始':row?.reason??'日程即将开始')
            : (kind === 'project' ? '项目' : '任务') + (row?.late ? '已逾期' : '即将截止');
        const period: Record<string, string> = {
          morning: '上午',
          afternoon: '下午',
          evening: '晚上',
          anytime: '全天',
        };
        const when = row
          ? row.date +
            ' ' +
            (kind === 'schedule'
              ? (item?.start_time ?? period[item?.period] ?? '全天') +
                (item?.end_time
                  ? ' – ' + (item.end_date ? item.end_date + ' ' : '') + item.end_time
                  : '')
              : (item?.due_time ?? '全天'))
          : '';
        const heading=status+(item?.title?' · '+item.title:'')
        const text = !d.item_links
          ? row
            ? heading + ' · ' + when
            : digestText
          : JSON.stringify({
              title: row ? heading : digest,
              body: row
                ? [when, includeDigest && !delivered.length ? summary : '']
                    .filter(Boolean)
                    .join(' · ')
                : digestText,
              count: late,
              owner: d.owner_id,
              kind,
              point:row?.point,version:row?.point?item?.updated_at:undefined,
              id: row?.id,slot:row?.slot,itemTitle:item?.title,trigger:row?.trigger,
            });
        const request = push.generateRequestDetails({ endpoint: d.endpoint, keys: d.keys }, text, {
          TTL: 120,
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
        if ([404, 410].includes(response.status)) {
          await devices().delete().match(match);
          break;
        } else if (response.ok) {
          if (row) delivered.push(row.sendKey??(row.slot + ':' + row.late));
          if (includeDigest && !delivered.includes(day + digest)) delivered.push(day + digest);
          await devices()
            .update({ sent: [...new Set([...d.sent, ...delivered])].slice(-512) })
            .match(match)
            .throwOnError();
          sent++;
        } else failed++;
      }
    } catch {
      failed++;
    }
  }
  return Response.json({ sent, failed });
});
