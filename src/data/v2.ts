import { sessionInvoke } from './session';

export type FocusDayMinutes = { day: string; minutes: number };
export type FocusRecord = {
  id: string;
  scheduleId: string;
  version?: string;
  projectId?: string | null;
  title?: string;
  segments?: [number, number][];
  original?: Pick<FocusRecord, 'started' | 'ended' | 'duration' | 'minutes' | 'segments'>;
  source?: 'manual' | 'timer';
  pausedMs?: number;
  scheduleTitle?: string;
  taskId?: string | null;
  started: number;
  ended: number;
  duration: number;
  minutes: FocusDayMinutes[];
  updatedAt?: string;
};

export type GrowthLedgerEntry = { actual?: number; delays?: number };
export type GrowthBundle = {
  ledger: Record<string, GrowthLedgerEntry>;
  completions: Record<string, string>;
  reports: Record<string, { text: string; createdAt?: string; model?: string; [k: string]: unknown }>;
};

export type ReminderState = {
  marks: Record<string, 'skip' | 'cancel' | 'ignore'>;
  alerts: string;
  bufferMinutes: number;
};

export type AssistantMemory = {
  id: string;
  category: string;
  content: string;
  locked: boolean;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SyncConflictEntry = {
  id: string;
  kind: string;
  action: string;
  payload: unknown;
  reason?: string | null;
  createdAt: string;
};

export const v2Data = {
  getSettings(keys: string[]): Promise<Record<string, string>> {
    return sessionInvoke<Record<string, string>>('v2_settings_get', { keys });
  },
  setSetting(key: string, value: string | null): Promise<void> {
    return sessionInvoke<void>('v2_settings_set', { key, value });
  },

  listFocus(): Promise<FocusRecord[]> {
    return sessionInvoke<FocusRecord[]>('v2_focus_list');
  },
  saveFocus(entry: FocusRecord, previousVersion?: string | null): Promise<FocusRecord> {
    return sessionInvoke<FocusRecord>('v2_focus_save', {
      entry,
      previousVersion: previousVersion ?? null,
    });
  },
  deleteFocus(entry: FocusRecord, previousVersion?: string | null): Promise<void> {
    return sessionInvoke<void>('v2_focus_delete', {
      entry,
      previousVersion: previousVersion ?? null,
    });
  },
  syncFocus(): Promise<{ synced: boolean; conflicts?: number; reason?: string }> {
    return sessionInvoke('v2_focus_sync');
  },

  loadGrowth(): Promise<GrowthBundle> {
    return sessionInvoke<GrowthBundle>('v2_growth_load');
  },
  recordCompletion(taskId: string, completedDate: string | null): Promise<void> {
    return sessionInvoke<void>('v2_growth_record_completion', { taskId, completedDate });
  },
  recordDeferral(date: string, count: number): Promise<void> {
    return sessionInvoke<void>('v2_growth_record_deferral', { date, count });
  },
  saveReport(reportKey: string, payload: Record<string, unknown>): Promise<void> {
    return sessionInvoke<void>('v2_growth_save_report', { reportKey, payload });
  },
  syncGrowth(): Promise<{ synced: boolean }> {
    return sessionInvoke('v2_growth_sync');
  },

  loadReminders(): Promise<ReminderState> {
    return sessionInvoke<ReminderState>('v2_reminder_load');
  },
  setReminderMark(slot: string, state: 'skip' | 'cancel' | 'ignore' | null): Promise<void> {
    return sessionInvoke<void>('v2_reminder_set_mark', { slot, state });
  },
  syncReminders(): Promise<{ synced: boolean }> {
    return sessionInvoke('v2_reminder_sync');
  },

  listMemories(): Promise<AssistantMemory[]> {
    return sessionInvoke<AssistantMemory[]>('v2_memories_list');
  },
  saveMemory(memory: Partial<AssistantMemory> & { content: string }): Promise<AssistantMemory> {
    return sessionInvoke<AssistantMemory>('v2_memories_save', { memory });
  },
  deleteMemory(id: string): Promise<void> {
    return sessionInvoke<void>('v2_memories_delete', { id });
  },
  syncAssistant(
    kind: 'history' | 'memory',
    choose?: 'local' | 'remote',
  ): Promise<{ synced: boolean; status: string; version?: string | null }> {
    return sessionInvoke('v2_assistant_sync', { kind, choose: choose ?? null });
  },

  listSyncConflicts(): Promise<SyncConflictEntry[]> {
    return sessionInvoke<SyncConflictEntry[]>('v2_sync_conflicts');
  },
  dismissSyncConflict(id: string): Promise<void> {
    return sessionInvoke<void>('v2_dismiss_conflict', { id });
  },
};
