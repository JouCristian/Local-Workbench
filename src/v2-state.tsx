import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  v2Data,
  type AssistantMemory,
  type FocusRecord,
  type GrowthBundle,
  type ReminderState,
  type SyncConflictEntry,
} from './data/v2';
import {
  defaultDashboardModules,
  fontWeightSchema,
  type DashboardModulePref,
  type FontWeight,
} from './domain/preferences';
import { useStore } from './state';
import { localDate } from './domain/dates';

export type FocusLaunchSpec = {
  scheduleId?: string;
  taskId?: string | null;
  projectId?: string | null;
  title?: string;
  scheduleEndTime?: string | null;
  scheduleDate?: string;
  scheduleEndDate?: string;
};

export type AssistantContextAttachment = {
  kind: 'task' | 'project' | 'schedule' | 'reminder' | 'focus' | 'growth' | 'freeSlot';
  title: string;
  summary: string;
  prompt?: string;
  id?: string;
};

export type V2Store = {
  fontWeight: FontWeight;
  setFontWeight: (w: FontWeight) => Promise<void>;
  dashboardModules: DashboardModulePref[];
  setDashboardModules: (mods: DashboardModulePref[]) => Promise<void>;
  aiBriefEnabled: boolean;
  setAiBriefEnabled: (v: boolean) => Promise<void>;
  reminderNotify: boolean;
  setReminderNotify: (v: boolean) => Promise<void>;
  trayBackground: boolean;
  setTrayBackground: (v: boolean) => Promise<void>;
  recentSearches: string[];
  pushRecentSearch: (q: string) => void;
  focusRecords: FocusRecord[];
  reloadFocus: () => Promise<void>;
  saveFocus: (entry: FocusRecord, previousVersion?: string | null) => Promise<void>;
  deleteFocus: (entry: FocusRecord, previousVersion?: string | null) => Promise<void>;
  growth: GrowthBundle;
  reloadGrowth: () => Promise<void>;
  saveGrowthReport: (key: string, payload: Record<string, unknown>) => Promise<void>;
  reminders: ReminderState;
  setReminderMark: (slot: string, state: 'skip' | 'cancel' | 'ignore' | null) => Promise<void>;
  setPlannerAlerts: (alerts: string) => Promise<void>;
  setBufferMinutes: (minutes: number) => Promise<void>;
  memories: AssistantMemory[];
  reloadMemories: () => Promise<void>;
  saveMemory: (m: Partial<AssistantMemory> & { content: string }) => Promise<AssistantMemory>;
  deleteMemory: (id: string) => Promise<void>;
  syncConflicts: SyncConflictEntry[];
  dismissSyncConflict: (id: string) => Promise<void>;
  syncAllV2: () => Promise<void>;
  // Focus session trigger
  focusLaunch: FocusLaunchSpec | null;
  launchFocus: (spec?: FocusLaunchSpec) => void;
  clearFocusLaunch: () => void;
  // Assistant contextual handoff
  aiContext: AssistantContextAttachment | null;
  openAiWithContext: (ctx: AssistantContextAttachment) => void;
  clearAiContext: () => void;
  onOpenAiHandler: React.MutableRefObject<((ctx: AssistantContextAttachment) => void) | null>;
  onOpenFocusHandler: React.MutableRefObject<((spec?: FocusLaunchSpec) => void) | null>;
  onOpenDailyStatsHandler: React.MutableRefObject<((date: string) => void) | null>;
  openDailyStats: (date: string) => void;
};

const V2Context = createContext<V2Store | null>(null);

const emptyGrowth: GrowthBundle = { ledger: {}, completions: {}, reports: {} };
const emptyReminders: ReminderState = { marks: {}, alerts: '15', bufferMinutes: 10 };

export function V2Provider({ children }: { children: ReactNode }) {
  const { data, notify, report } = useStore();
  const [fontWeight, setFontWeightState] = useState<FontWeight>('medium');
  const [dashboardModules, setDashboardModulesState] =
    useState<DashboardModulePref[]>(defaultDashboardModules);
  const [aiBriefEnabled, setAiBriefEnabledState] = useState(false);
  const [reminderNotify, setReminderNotifyState] = useState(true);
  const [trayBackground, setTrayBackgroundState] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [focusRecords, setFocusRecords] = useState<FocusRecord[]>([]);
  const [growth, setGrowth] = useState<GrowthBundle>(emptyGrowth);
  const [reminders, setReminders] = useState<ReminderState>(emptyReminders);
  const [memories, setMemories] = useState<AssistantMemory[]>([]);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflictEntry[]>([]);
  const [focusLaunch, setFocusLaunch] = useState<FocusLaunchSpec | null>(null);
  const [aiContext, setAiContext] = useState<AssistantContextAttachment | null>(null);

  const onOpenAiHandler = useRef<((ctx: AssistantContextAttachment) => void) | null>(null);
  const onOpenFocusHandler = useRef<((spec?: FocusLaunchSpec) => void) | null>(null);
  const onOpenDailyStatsHandler = useRef<((date: string) => void) | null>(null);
  const prevTasksRef = useRef<Map<string, { status: string; due_date: string | null; due_time: string | null }>>(
    new Map(),
  );

  useLayoutEffect(() => {
    document.documentElement.dataset.fontWeight = fontWeight;
  }, [fontWeight]);

  const reloadFocus = useCallback(async () => {
    setFocusRecords(await v2Data.listFocus());
  }, []);

  const reloadGrowth = useCallback(async () => {
    setGrowth(await v2Data.loadGrowth());
  }, []);

  const reloadMemories = useCallback(async () => {
    setMemories(await v2Data.listMemories());
  }, []);

  const reloadAll = useCallback(async () => {
    const [settings, focus, gr, rem, mems, conflicts] = await Promise.all([
      v2Data
        .getSettings([
          'font-weight',
          'dashboard-modules',
          'ai-brief-enabled',
          'reminder-notify',
          'tray-background',
          'recent-searches',
        ])
        .catch(() => ({} as Record<string, string>)),
      v2Data.listFocus().catch(() => [] as FocusRecord[]),
      v2Data.loadGrowth().catch(() => emptyGrowth),
      v2Data.loadReminders().catch(() => emptyReminders),
      v2Data.listMemories().catch(() => [] as AssistantMemory[]),
      v2Data.listSyncConflicts().catch(() => [] as SyncConflictEntry[]),
    ]);
    const fw = fontWeightSchema.safeParse(settings['font-weight']);
    if (fw.success) setFontWeightState(fw.data);
    if (settings['dashboard-modules']) {
      try {
        const parsed = JSON.parse(settings['dashboard-modules']) as DashboardModulePref[];
        if (Array.isArray(parsed) && parsed.length) {
          const ids = new Set(parsed.map((p) => p.id));
          const merged = [
            ...parsed,
            ...defaultDashboardModules.filter((d) => !ids.has(d.id)),
          ];
          setDashboardModulesState(merged);
        }
      } catch {
        /* use default */
      }
    }
    if (settings['ai-brief-enabled'] === 'true') setAiBriefEnabledState(true);
    if (settings['reminder-notify'] === 'false') setReminderNotifyState(false);
    if (settings['tray-background'] === 'true') setTrayBackgroundState(true);
    if (settings['recent-searches']) {
      try {
        const arr = JSON.parse(settings['recent-searches']);
        if (Array.isArray(arr)) setRecentSearches(arr.slice(0, 12));
      } catch {
        /* ignore */
      }
    }
    setFocusRecords(focus);
    setGrowth(gr);
    setReminders(rem);
    setMemories(mems);
    setSyncConflicts(conflicts);
  }, []);

  const syncAllV2 = useCallback(async () => {
    if (!navigator.onLine) return;
    await Promise.allSettled([
      v2Data.syncFocus(),
      v2Data.syncGrowth(),
      v2Data.syncReminders(),
      v2Data.syncAssistant('memory'),
      v2Data.syncAssistant('history'),
    ]);
    await reloadAll();
  }, [reloadAll]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    void reloadAll().then(() => {
      if (cancelled) return;
      timer = window.setTimeout(() => void syncAllV2(), 1800);
    });
    const interval = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) void syncAllV2();
    }, 60000);
    const onOnline = () => void syncAllV2();
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener('online', onOnline);
    };
  }, [reloadAll, syncAllV2]);

  // Automatically record task completion dates & due-date deferrals into local growth ledger.
  useEffect(() => {
    const prev = prevTasksRef.current;
    const today = localDate();
    if (prev.size > 0) {
      let deferrals = 0;
      const completionsToUpdate: Array<[string, string | null]> = [];
      for (const t of data.tasks) {
        const old = prev.get(t.id);
        if (!old) continue;
        if (old.status !== 'done' && t.status === 'done') {
          completionsToUpdate.push([t.id, today]);
        } else if (old.status === 'done' && t.status !== 'done') {
          completionsToUpdate.push([t.id, null]);
        }
        if (
          old.due_date &&
          t.due_date &&
          `${t.due_date}T${t.due_time || '23:59'}` > `${old.due_date}T${old.due_time || '23:59'}`
        ) {
          deferrals++;
        }
      }
      if (completionsToUpdate.length || deferrals > 0) {
        void Promise.all([
          ...completionsToUpdate.map(([id, d]) => v2Data.recordCompletion(id, d)),
          deferrals > 0 ? v2Data.recordDeferral(today, deferrals) : Promise.resolve(),
        ])
          .then(() => reloadGrowth())
          .catch(() => {});
      }
    }
    prevTasksRef.current = new Map(
      data.tasks.map((t) => [t.id, { status: t.status, due_date: t.due_date, due_time: t.due_time }]),
    );
  }, [data.tasks, reloadGrowth]);

  const setFontWeight = async (w: FontWeight) => {
    setFontWeightState(w);
    await v2Data.setSetting('font-weight', w);
  };

  const setDashboardModules = async (mods: DashboardModulePref[]) => {
    setDashboardModulesState(mods);
    await v2Data.setSetting('dashboard-modules', JSON.stringify(mods));
  };

  const setAiBriefEnabled = async (v: boolean) => {
    setAiBriefEnabledState(v);
    await v2Data.setSetting('ai-brief-enabled', String(v));
  };

  const setReminderNotify = async (v: boolean) => {
    setReminderNotifyState(v);
    await v2Data.setSetting('reminder-notify', String(v));
  };

  const setTrayBackground = async (v: boolean) => {
    setTrayBackgroundState(v);
    await v2Data.setSetting('tray-background', String(v));
  };

  const pushRecentSearch = (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    setRecentSearches((old) => {
      const next = [clean, ...old.filter((x) => x !== clean)].slice(0, 12);
      void v2Data.setSetting('recent-searches', JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  const saveFocus = async (entry: FocusRecord, previousVersion?: string | null) => {
    await v2Data.saveFocus(entry, previousVersion);
    await reloadFocus();
    void v2Data
      .syncFocus()
      .then(() => Promise.all([reloadFocus(), reloadGrowth()]))
      .catch(() => {});
  };

  const deleteFocus = async (entry: FocusRecord, previousVersion?: string | null) => {
    await v2Data.deleteFocus(entry, previousVersion);
    await reloadFocus();
    void v2Data
      .syncFocus()
      .then(() => Promise.all([reloadFocus(), reloadGrowth()]))
      .catch(() => {});
  };

  const saveGrowthReport = async (key: string, payload: Record<string, unknown>) => {
    await v2Data.saveReport(key, payload);
    await reloadGrowth();
  };

  const setReminderMark = async (slot: string, state: 'skip' | 'cancel' | 'ignore' | null) => {
    await v2Data.setReminderMark(slot, state);
    setReminders((prev) => {
      const marks = { ...prev.marks };
      if (state) marks[slot] = state;
      else delete marks[slot];
      return { ...prev, marks };
    });
  };

  const setPlannerAlerts = async (alerts: string) => {
    await v2Data.setSetting('planner-alerts', alerts);
    setReminders((prev) => ({ ...prev, alerts }));
    notify('默认提醒规则已保存');
  };

  const setBufferMinutes = async (minutes: number) => {
    const clamped = Math.max(0, Math.min(120, Math.round(minutes)));
    await v2Data.setSetting('ai-buffer-minutes', String(clamped));
    setReminders((prev) => ({ ...prev, bufferMinutes: clamped }));
  };

  const saveMemory = async (m: Partial<AssistantMemory> & { content: string }) => {
    const saved = await v2Data.saveMemory(m);
    await reloadMemories();
    void v2Data.syncAssistant('memory', 'local').catch(() => {});
    return saved;
  };

  const deleteMemory = async (id: string) => {
    await v2Data.deleteMemory(id);
    await reloadMemories();
    void v2Data.syncAssistant('memory', 'local').catch(() => {});
  };

  const dismissSyncConflict = async (id: string) => {
    await v2Data.dismissSyncConflict(id);
    setSyncConflicts((old) => old.filter((c) => c.id !== id));
  };

  const launchFocus = (spec?: FocusLaunchSpec) => {
    setFocusLaunch(spec ?? {});
    onOpenFocusHandler.current?.(spec);
  };

  const openAiWithContext = (ctx: AssistantContextAttachment) => {
    setAiContext(ctx);
    onOpenAiHandler.current?.(ctx);
  };

  const openDailyStats = (date: string) => {
    onOpenDailyStatsHandler.current?.(date);
  };

  return (
    <V2Context.Provider
      value={{
        fontWeight,
        setFontWeight,
        dashboardModules,
        setDashboardModules,
        aiBriefEnabled,
        setAiBriefEnabled,
        reminderNotify,
        setReminderNotify,
        trayBackground,
        setTrayBackground,
        recentSearches,
        pushRecentSearch,
        focusRecords,
        reloadFocus,
        saveFocus,
        deleteFocus,
        growth,
        reloadGrowth,
        saveGrowthReport,
        reminders,
        setReminderMark,
        setPlannerAlerts,
        setBufferMinutes,
        memories,
        reloadMemories,
        saveMemory,
        deleteMemory,
        syncConflicts,
        dismissSyncConflict,
        syncAllV2,
        focusLaunch,
        launchFocus,
        clearFocusLaunch: () => setFocusLaunch(null),
        aiContext,
        openAiWithContext,
        clearAiContext: () => setAiContext(null),
        onOpenAiHandler,
        onOpenFocusHandler,
        onOpenDailyStatsHandler,
        openDailyStats,
      }}
    >
      {children}
    </V2Context.Provider>
  );
}

export function useOptionalV2(): V2Store | null {
  return useContext(V2Context);
}

export function useV2(): V2Store {
  const ctx = useContext(V2Context);
  if (!ctx) throw new Error('Missing V2Provider');
  return ctx;
}
