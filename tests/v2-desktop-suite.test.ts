import { describe, expect, it } from 'vitest';
import {
  beginClock,
  finishClock,
  pauseClock,
  resizeFocusRecord,
  restoreAllPauses,
  resumeClock,
  truncateFocusRecord,
  computeDailyMinutes,
} from '../src/domain/v2-focus';
import {
  checkScheduleConflicts,
  evaluateDueReminders,
  expandScheduleSeries,
  findNextFreeSlot,
  generateSeriesDates,
  parseNaturalPointReminder,
  quickRescheduleTargets,
} from '../src/domain/v2-planning';
import { analyzeGrowthPeriod } from '../src/domain/v2-growth';
import { resolveQuotedEntity } from '../src/domain/v2-reply-links';
import {
  focusIndex as mobileFocusIndex,
  hasFocusLinkContext as mobileHasFocusContext,
  pickFocusRecord as mobilePickFocusRecord,
} from '../mobile/src/ReplyLinks';
import { accentSchema, contrastOnHex } from '../src/domain/preferences';
import type { Data, Schedule } from '../src/domain/model';
import type { FocusRecord } from '../src/data/v2';

describe('Stage 2-7 V2 Desktop Business & Edge-Case Verification', () => {
  it('Focus: preserves 53m effective duration inside 114m span with 61m pause across edits', () => {
    const t0 = new Date('2026-12-25T10:00:00').getTime();
    let clock = beginClock(t0);
    // Focus 30 min (10:00 -> 10:30)
    clock = pauseClock(clock, t0 + 30 * 60000);
    // Pause 61 min (10:30 -> 11:31)
    clock = resumeClock(clock, t0 + 91 * 60000);
    // Focus 23 min (11:31 -> 11:54)
    const fin = finishClock(clock, t0 + 114 * 60000);

    expect(Math.round((fin.ended - fin.started) / 60000)).toBe(114);
    expect(Math.round(fin.pausedMs / 60000)).toBe(61);
    expect(Math.round(fin.duration / 60000)).toBe(53);
    expect(fin.minutes.reduce((a, b) => a + b.minutes, 0)).toBe(53);

    const record: FocusRecord = {
      id: 'f-114-53',
      scheduleId: '',
      title: '深度编程',
      started: fin.started,
      ended: fin.ended,
      duration: fin.duration,
      pausedMs: fin.pausedMs,
      segments: fin.segments,
      minutes: fin.minutes,
    };

    // Editing start/end (extending end by +6 min) MUST keep the 61m pause excluded (53 + 6 = 59m, NEVER 120m!)
    const edited = resizeFocusRecord(record, record.started, record.ended + 6 * 60000);
    expect(Math.round(edited.duration / 60000)).toBe(59);
    expect(Math.round((edited.pausedMs ?? 0) / 60000)).toBe(61);

    // Explicitly restoring all pauses converts to full 114m span
    const restored = restoreAllPauses(record);
    expect(Math.round(restored.duration / 60000)).toBe(114);
    expect(restored.pausedMs).toBe(0);

    // Truncating at 11:44 cuts 10m from the second active segment (53 - 10 = 43m)
    const truncated = truncateFocusRecord(record, t0 + 104 * 60000);
    expect(Math.round(truncated.duration / 60000)).toBe(43);
  });

  it('Focus: splits cross-midnight sessions accurately with largest-remainder sum', () => {
    const start = new Date('2026-12-25T23:30:00').getTime();
    const end = new Date('2026-12-26T00:45:00').getTime();
    const days = computeDailyMinutes([[start, end]]);
    expect(days).toEqual([
      { day: '2026-12-25', minutes: 30 },
      { day: '2026-12-26', minutes: 45 },
    ]);
  });

  it('Schedules: checks conflicts & AI buffer BEFORE saving, generates series, and finds free slots', () => {
    const nowTs = '2026-12-25T08:00:00.000Z';
    const existing: Schedule[] = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        task_id: null,
        title: '晨会',
        date: '2026-12-25',
        period: 'exact',
        start_time: '09:00',
        end_time: '10:00',
        notes: '',
        place: '',
        address: '',
        created_at: nowTs,
        updated_at: nowTs,
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        task_id: null,
        title: '喝水提醒',
        date: '2026-12-25',
        period: 'exact',
        start_time: '09:30',
        end_time: null,
        reminder: 'once',
        notes: '',
        place: '',
        address: '',
        created_at: nowTs,
        updated_at: nowTs,
      },
    ];

    // Overlapping schedule is blocked
    const overlapping: Schedule = {
      ...existing[0],
      id: '33333333-3333-4333-8333-333333333333',
      title: '冲突日程',
      start_time: '09:30',
      end_time: '10:30',
    };
    expect(checkScheduleConflicts([overlapping], existing, 10)).toContain('时间重叠');

    // Buffer violation (starts at 10:05 when buffer is 10m after 10:00)
    const tooClose: Schedule = {
      ...overlapping,
      start_time: '10:05',
      end_time: '11:00',
    };
    expect(checkScheduleConflicts([tooClose], existing, 10)).toContain('间隔不足 10 分钟');

    // Clean slot starting at 10:10 passes
    const cleanSlot: Schedule = { ...overlapping, start_time: '10:10', end_time: '11:00' };
    expect(checkScheduleConflicts([cleanSlot], existing, 10)).toBe('');

    // Free slot respects buffer (10:10 after 09:00-10:00) and ignores point reminders!
    const data: Data = { projects: [], stages: [], tasks: [], schedules: existing, events: [] };
    const slot = findNextFreeSlot(data, '2026-12-25', new Date('2026-12-25T09:10:00'), 10);
    expect(slot?.start).toBe('10:10');

    // Repeat series generation
    const dates = generateSeriesDates('2026-12-25', 'week', 1, 3);
    expect(dates).toEqual(['2026-12-25', '2027-01-01', '2027-01-08']);
    const series = expandScheduleSeries(existing[0], dates);
    expect(series).toHaveLength(3);
    expect(new Set(series.map((s) => s.series_id)).size).toBe(1);

    // Quick reschedule targets
    const targets = quickRescheduleTargets('2026-12-25', '2026-12-25');
    expect(targets[0].date).toBe('2026-12-26');
  });

  it('Reminders: parses natural Chinese reminders and silences completed/skipped items', () => {
    const now = new Date('2026-12-25T14:00:00');
    const parsed = parseNaturalPointReminder('30分钟后提醒我提交材料', '2026-12-25', now);
    expect(parsed).toEqual({ date: '2026-12-25', time: '14:30', title: '提交材料' });

    const ts = '2026-12-25T08:00:00.000Z';
    const activeRem: Schedule = {
      id: '44444444-4444-4444-8444-444444444444',
      task_id: null,
      title: '吃药',
      date: '2026-12-25',
      period: 'exact',
      start_time: '13:55',
      end_time: null,
      reminder: '15',
      repeat_stop: '3',
      notes: '',
      place: '',
      address: '',
      created_at: ts,
      updated_at: ts,
    };
    const data: Data = { projects: [], stages: [], tasks: [], schedules: [activeRem], events: [] };
    expect(evaluateDueReminders(data, {}, '15', now)).toHaveLength(1);
    // Completed reminder stops alerting immediately
    const doneData: Data = {
      ...data,
      schedules: [{ ...activeRem, completed_at: '2026-12-25T13:56:00.000Z' }],
    };
    expect(evaluateDueReminders(doneData, {}, '15', now)).toHaveLength(0);
  });

  it('Growth: deduplicates overlaps, excludes point reminders from planned time, handles >100% utilization & archived history', () => {
    const ts = '2026-12-21T08:00:00.000Z';
    const data: Data = {
      projects: [
        { id: 'p1', title: '核心研发', notes: '', archived_at: ts, created_at: ts, updated_at: ts },
      ],
      stages: [],
      tasks: [
        {
          id: 't1',
          title: '架构升级',
          notes: '',
          status: 'done',
          priority: 'high',
          due_date: '2026-12-22',
          due_time: null,
          project_id: 'p1',
          stage_id: null,
          archived_at: ts,
          created_at: ts,
          updated_at: ts,
        },
      ],
      schedules: [
        {
          id: 's1',
          task_id: 't1',
          title: '编码A',
          date: '2026-12-22',
          period: 'exact',
          start_time: '10:00',
          end_time: '11:00',
          notes: '',
          completed_at: ts,
          place: '',
          address: '',
          created_at: ts,
          updated_at: ts,
        },
        {
          id: 's2',
          task_id: null,
          title: '编码B(重叠30分)',
          date: '2026-12-22',
          period: 'exact',
          start_time: '10:30',
          end_time: '11:30',
          notes: '',
          place: '',
          address: '',
          created_at: ts,
          updated_at: ts,
        },
        {
          id: 'r1',
          task_id: null,
          title: '喝水',
          date: '2026-12-22',
          period: 'exact',
          start_time: '12:00',
          end_time: null,
          reminder: 'once',
          completed_at: ts,
          notes: '',
          place: '',
          address: '',
          created_at: ts,
          updated_at: ts,
        },
      ],
      events: [],
    };
    const focus: FocusRecord[] = [
      {
        id: 'f1',
        scheduleId: 's1',
        taskId: 't1',
        projectId: 'p1',
        title: '编码A',
        started: new Date('2026-12-22T10:00:00').getTime(),
        ended: new Date('2026-12-22T12:00:00').getTime(),
        duration: 120 * 60000,
        minutes: [{ day: '2026-12-22', minutes: 120 }],
      },
    ];
    const stats = analyzeGrowthPeriod(
      data,
      {},
      focus,
      { ledger: { '2026-12-22': { delays: 2 } }, completions: { t1: '2026-12-22' }, reports: {} },
      '2026-12-25',
      1,
      '2026-12-25',
    );
    // 10:00-11:00 U 10:30-11:30 = 90 minutes planned (NOT 120m!)
    expect(stats.summary.planned).toBe(90);
    // 120m actual / 90m planned = 133% (>100% handled cleanly!)
    expect(stats.summary.actual).toBe(120);
    expect(stats.summary.utilizationPct).toBe(133);
    expect(stats.summary.delays).toBe(2);
    expect(stats.points.done).toBe(1);
    // Archived project focus investment is preserved!
    expect(stats.projects[0]).toEqual(['核心研发', 120]);
  });

  it('AI Entity Links & Theme: matches real records only, blocks ordinary words, validates custom hex accents', () => {
    const ts = '2026-12-25T08:00:00.000Z';
    const data: Data = {
      projects: [],
      stages: [],
      tasks: [
        {
          id: 't-net',
          title: '计网复习',
          notes: '',
          status: 'todo',
          priority: 'high',
          due_date: null,
          due_time: null,
          project_id: null,
          stage_id: null,
          created_at: ts,
          updated_at: ts,
        },
      ],
      schedules: [],
      events: [],
    };
    expect(resolveQuotedEntity('今天', data)).toBeNull();
    expect(resolveQuotedEntity('明天', data)).toBeNull();
    expect(resolveQuotedEntity('计网复习', data)?.kind).toBe('task');

    expect(accentSchema.safeParse('#3b82f6').success).toBe(true);
    expect(accentSchema.safeParse('mint').success).toBe(true);
    expect(contrastOnHex('#ffffff')).toBe('#10141a');
    expect(contrastOnHex('#111827')).toBe('#ffffff');
  });

  it('AI Entity Links (Windows + Mobile): resolves focus records instead of same-titled tasks in focus context', () => {
    const ts = '2026-12-26T08:00:00.000Z';
    const data: Data = {
      projects: [],
      stages: [],
      tasks: [
        {
          id: 't-lab',
          title: '完成计网录屏实验🧪',
          notes: '',
          status: 'doing',
          priority: 'high',
          due_date: '2026-12-28',
          due_time: '22:00',
          project_id: null,
          stage_id: null,
          created_at: ts,
          updated_at: ts,
        },
        {
          id: 't-only',
          title: '仅有任务无专注',
          notes: '',
          status: 'todo',
          priority: 'medium',
          due_date: null,
          due_time: null,
          project_id: null,
          stage_id: null,
          created_at: ts,
          updated_at: ts,
        },
      ],
      schedules: [],
      events: [],
    };
    const yesterdayFocus: FocusRecord = {
      id: 'f-old',
      scheduleId: '',
      taskId: 't-lab',
      projectId: null,
      title: '完成计网录屏实验🧪',
      started: new Date('2026-12-25T14:00:00').getTime(),
      ended: new Date('2026-12-25T15:00:00').getTime(),
      duration: 60 * 60000,
      minutes: [{ day: '2026-12-25', minutes: 60 }],
    };
    const todayFocus: FocusRecord = {
      id: 'f-today',
      scheduleId: '',
      taskId: 't-lab',
      projectId: null,
      title: '完成计网录屏实验🧪',
      started: new Date('2026-12-26T14:00:00').getTime(),
      ended: new Date('2026-12-26T19:16:00').getTime(),
      duration: 316 * 60000,
      minutes: [{ day: '2026-12-26', minutes: 316 }],
    };
    const focusRecords = [yesterdayFocus, todayFocus];

    // Windows: focus context opens the exact today FocusRecord, NOT the Task!
    const focusHit = resolveQuotedEntity('完成计网录屏实验🧪', data, {
      focusRecords,
      beforeText: '我查了一下今天的专注记录，有一段专注记录：',
      context: '我查了一下今天的专注记录，有一段专注记录：「完成计网录屏实验🧪」有效专注：316 分钟',
      today: '2026-12-26',
    });
    expect(focusHit?.kind).toBe('focus');
    expect(focusHit?.focusRecord?.id).toBe('f-today');

    // Windows: task context still opens the Task!
    const taskHit = resolveQuotedEntity('完成计网录屏实验🧪', data, {
      focusRecords,
      beforeText: '你的任务：',
      context: '你的任务：「完成计网录屏实验🧪」截止 12月28日',
      today: '2026-12-26',
    });
    expect(taskHit?.kind).toBe('task');
    expect(taskHit?.task?.id).toBe('t-lab');

    // Windows: explicit focus record context with no matching focus record must NOT misopen the Task!
    const missingFocus = resolveQuotedEntity('仅有任务无专注', data, {
      focusRecords,
      beforeText: '有一段专注记录：',
      context: '有一段专注记录：「仅有任务无专注」',
      today: '2026-12-26',
    });
    expect(missingFocus).toBeNull();

    // Mobile ReplyLinks helpers match the exact same focus record
    expect(mobileHasFocusContext('有一段专注记录：', '我查了一下今天的专注记录，有一段专注记录：「完成计网录屏实验🧪」')).toBe(true);
    expect(mobileHasFocusContext('你的任务：', '你的任务：「完成计网录屏实验🧪」')).toBe(false);
    const idx = mobileFocusIndex(focusRecords as never);
    expect(idx.get('完')?.length).toBeGreaterThanOrEqual(2);
    const picked = mobilePickFocusRecord(
      focusRecords as never,
      '我查了一下今天的专注记录，有效专注：316 分钟',
      '2026-12-26',
    );
    expect(picked?.id).toBe('f-today');
  });
});
