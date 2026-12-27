import { activeData, uniqueSchedules } from '../../src/domain/records';
import type { Data } from '../../src/domain/model';

// A task's archive state affects task lists, not its calendar appointments.
export function calendarWorkspace(data: Data): Data {
  const visible = activeData({ ...data, schedules: [] });
  return { ...visible, schedules: uniqueSchedules(data.schedules) };
}
