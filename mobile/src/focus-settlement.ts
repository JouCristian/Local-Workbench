import type { WorkspaceView } from './cloud-workspace';
import { dailyMinutes, type Clock } from './focus-time';
export type Targets = Record<string, { base: number; total: number }>;
export async function settleFocus(
  s: { clock: Clock; schedule: { id: string }; targets?: Targets },
  complete: boolean,
  workspace: WorkspaceView,
  readTotals: () => Promise<{ actual: Record<string, number> }>,
  writeTotal: (day: string, total: number) => Promise<void>,
  checkpoint: (t: Targets) => void,
) {
  const minutes = dailyMinutes(s.clock);
  let targets = s.targets;
  const remote = await readTotals();
  if (!targets) {
    targets = {};
    for (const { day, minutes: n } of minutes) {
      const base = remote.actual[day] ?? 0;
      targets[day] = { base, total: Math.min(1440, base + n) };
    }
    checkpoint(targets);
  }
  for (const [day, { base, total }] of Object.entries(targets)) {
    const current = remote.actual[day] ?? 0;
    if (current !== base && current !== total)
      throw Error('当日用时在其他设备发生变化，请核对后重试');
    if (current !== total) await writeTotal(day, total);
  }
  if (complete) {
    if (!workspace.inspect || !workspace.commit)
      throw Error('请联网后重试，已保存的时长不会重复计入');
    const latest = await workspace.inspect(AbortSignal.timeout(15000));
    const row = latest.data.schedules.find((r) => r.id === s.schedule.id);
    if (!row) throw Error('原日程已移除，请选择仅保存时长');
    if (!row.completed_at) {
      const stamp = new Date().toISOString();
      await workspace.commit([
        {
          table: 'schedules',
          expected: row.updated_at,
          record: { ...row, completed_at: stamp, updated_at: stamp },
        },
      ]);
    }
  }
}
