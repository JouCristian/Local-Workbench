import { expect, it } from 'vitest';
import { begin, elapsed, pause, resume, dailyMinutes, displayTime } from '../mobile/src/focus-time';
import { choose } from '../mobile/src/focus-wallpapers';

it('sleep, pauses and reloads preserve elapsed time without ticks', () => {
  let c = begin(0);
  c = pause(c, 62000);
  expect(elapsed(c, 900000)).toBe(62000);
  c = resume(JSON.parse(JSON.stringify(c)), 900000);
  c = resume(pause(c, 901000), 950000);
  expect(displayTime(elapsed(c, 950000))).toBe('01:03');
  expect(displayTime(elapsed(c, 950000 + 3600000))).toBe('01:01:03');
  expect(displayTime(3599999)).toBe('59:59');
});
it('cross-midnight pauses excluded, completed minutes conserved', () => {
  const start = new Date(2026, 11, 31, 23, 58, 40).getTime();
  const c = pause(resume(pause(begin(start), start + 70000), start + 120000), start + 245000);
  expect(dailyMinutes(c).map((r) => [r.day, r.minutes])).toEqual([
    ['2026-12-31', 1],
    ['2027-01-01', 2],
  ]);
});
it('random wallpaper stays in theme and avoids repeats', () => {
  for (const mode of ['light', 'dark'] as const) {
    const w = choose(mode);
    expect(w.mode).toBe(mode);
    expect(choose(mode, w.id).id).not.toBe(w.id);
  }
});

import { settleFocus, type Targets } from '../mobile/src/focus-settlement';
import { emptyData, type Schedule } from '../src/domain/model';
it('interrupted settlement retries exactly once and preserves newer calendar edits', async () => {
  const started = new Date(2026, 11, 19, 12).getTime();
  const s = {
    clock: pause(begin(started), started + 125000),
    schedule: { id: 'a' },
    targets: undefined as Targets | undefined,
  };
  const actual: Record<string, number> = { '2026-12-19': 10 };
  const row = { id: 'a', title: '已改名', updated_at: 'new' } as Schedule;
  let writes = 0,
    commits = 0;
  const run = (complete: boolean) =>
    settleFocus(
      s,
      complete,
      {
        phase: 'ready',
        inspect: async () => ({ data: { ...emptyData, schedules: [row] }, revision: 3 }),
        commit: async (changes) => {
          expect(changes[0]).toMatchObject({ expected: 'new', record: { title: '已改名' } });
          commits++;
        },
      },
      async () => ({ actual }),
      async (day, n) => {
        actual[day] = n;
        if (++writes === 1) throw Error('timeout');
      },
      (t) => (s.targets = t),
    );
  await expect(run(true)).rejects.toThrow('timeout');
  await run(true);
  expect(actual['2026-12-19']).toBe(12);
  expect(writes).toBe(1);
  expect(commits).toBe(1);
  await run(false);
  expect(commits).toBe(1);
});
