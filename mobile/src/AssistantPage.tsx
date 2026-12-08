import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlarmClock,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  Clock3,
  ListChecks,
  Plus,
  ShieldCheck,
  Sparkles,
  Square,
  SquarePen,
} from 'lucide-react';
import { formatDate } from '../../src/domain/dates';
import { Crossfade } from './Crossfade';
import { MobileSheet } from './MobileSheet';
import { scopedDemoKey } from './demo-storage';
import { focusAssistantComposer } from './assistant-keyboard';
import { useAssistantScroll } from './assistant-scroll';
import { AssistantOrb } from './AssistantOrb';
import { AssistantConversation } from './AssistantConversation';
import { AssistantHistory, type AssistantMode } from './AssistantHistory';
import { assistantSettingsLink } from './navigation';
import {
  DeepSeekFailure,
  deepSeekFailureText,
  deepSeekModelLabel,
  streamDeepSeek,
  type DeepSeekFailureCode,
  type DeepSeekMessage,
  type DeepSeekSession,
} from './assistant-deepseek';
import {
  assistantKey,
  beginAssistantReply,
  beginDemoReply,
  deepSeekContext,
  deepSeekHistoryKey,
  finishDemoReply,
  newAssistantStore,
  readAssistantStore,
  resolveDemoAction,
  sampleRequest,
  suggestions,
  type DemoAction,
  type DemoMessage,
  type DemoReply,
  type DemoStore,
} from './assistant-demo';
import './assistant.css';

const suggestedIcons = [CalendarDays, AlarmClock, ListChecks];
const timestamps = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const actionStatuses = {
  pending: ['待确认', '确认前不会修改任何记录。'],
  applied: ['已更新', '已保存至本机演示数据。'],
  cancelled: ['已取消', '演示数据保留原值。'],
  superseded: ['已替换', '请核对更新后的预览。'],
  stale: ['已失效', '原截止时间已有变化，请重新生成预览。'],
} as const;

function ActionCard({
  action,
  onDecision,
}: {
  action: DemoAction;
  onDecision: (confirm: boolean) => void;
}) {
  const pending = action.status === 'pending';
  const [label, note] = actionStatuses[action.status];
  return (
    <div className="assistant-action">
      <section className="assistant-card" aria-label="修改任务截止时间">
        <header className="assistant-card-heading">
          <CalendarClock aria-hidden="true" />
          <div>
            <h3>修改任务截止时间</h3>
            <p>
              {action.changes.length} 项演示任务{pending && ' · 尚未保存'}
            </p>
          </div>
          <span className="assistant-action-status" data-status={action.status}>
            {label}
          </span>
        </header>
        <ul>
          {action.changes.map((change) => (
            <li className="assistant-change" key={change.taskId}>
              <strong>{change.title}</strong>
              <div>
                <div>
                  <span>原截止</span>
                  <time dateTime={`${change.before}T${change.time}`}>
                    {formatDate(change.before)} {change.time}
                  </time>
                </div>
                <ArrowRight aria-hidden="true" />
                <div>
                  <span>修改后</span>
                  <time dateTime={`${change.after}T${change.time}`}>
                    {formatDate(change.after)} {change.time}
                  </time>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <p className="assistant-action-scope">
          <ShieldCheck aria-hidden="true" />
          仅调整演示任务的截止日期
        </p>
        {pending && (
          <div className="assistant-action-buttons">
            <button type="button" onClick={() => onDecision(false)}>
              取消
            </button>
            <button type="button" onClick={() => onDecision(true)}>
              确认修改
            </button>
          </div>
        )}
      </section>
      <Crossfade view={action.status} className="assistant-action-note">
        <p role="status">{note}</p>
      </Crossfade>
    </div>
  );
}

type DemoProgress = { phase: 'waiting' | 'output'; text: string };
type DemoRun = {
  id: string;
  timer?: number;
  reply?: DemoReply;
  text: string;
  controller?: AbortController;
};

const incompleteLabels = {
  stopped: '已停止 · 回复未完成',
  failed: '演示连接失败 · 回复未完成',
  interrupted: '已中断 · 回复未完成',
} as const;

const ChatMessage = memo(function ChatMessage({
  message,
  animate,
  progress,
  mode,
  onDecision,
}: {
  message: DemoMessage;
  animate: boolean;
  progress?: DemoProgress;
  mode: AssistantMode;
  onDecision: (id: string, confirm: boolean) => void;
}) {
  if (message.role === 'user') {
    return (
      <article
        className="assistant-message assistant-user"
        data-message-id={message.id}
        data-enter={animate || undefined}
        aria-label="你的消息"
      >
        <time dateTime={message.at}>{timestamps.format(new Date(message.at))}</time>
        <p>{message.text}</p>
      </article>
    );
  }
  return (
    <article
      className="assistant-message assistant-reply"
      data-message-id={message.id}
      data-enter={animate || undefined}
      aria-label={mode === 'live' ? 'DeepSeek 回复' : '演示回复'}
      aria-busy={Boolean(progress)}
    >
      <div className="assistant-reply-text">
        <Sparkles aria-hidden="true" />
        <div>
          {progress?.phase === 'waiting' ? (
            <p className="assistant-reply-status">
              {mode === 'live' ? '正在等待 DeepSeek…' : '正在生成演示回复…'}
            </p>
          ) : (progress?.text ?? message.text) ? (
            <p>{progress?.text ?? message.text}</p>
          ) : null}
          {!progress && message.incomplete && (
            <p className="assistant-reply-status">
              {mode === 'live' && message.incomplete === 'failed'
                ? Object.hasOwn(deepSeekFailureText, message.failure ?? '')
                  ? deepSeekFailureText[message.failure as DeepSeekFailureCode]
                  : deepSeekFailureText.interrupted
                : incompleteLabels[message.incomplete]}
            </p>
          )}
        </div>
      </div>
      {mode === 'demo' && message.result && (
        <section className="assistant-card assistant-result" aria-label={message.result.title}>
          <header className="assistant-card-heading">
            <CalendarDays aria-hidden="true" />
            <div>
              <h3>{message.result.title}</h3>
              <p>演示数据</p>
            </div>
          </header>
          {message.result.rows.length ? (
            <ul>
              {message.result.rows.map((row, index) => (
                <li key={`${index}-${row.title}`}>
                  <strong>{row.title}</strong>
                  <span>{row.detail}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="assistant-result-empty">此时段暂无演示记录。</p>
          )}
          {message.result.note && <p className="assistant-result-note">{message.result.note}</p>}
        </section>
      )}
      {mode === 'demo' && message.action && (
        <ActionCard
          action={message.action}
          onDecision={(confirm) => onDecision(message.id, confirm)}
        />
      )}
    </article>
  );
});

type Panel = 'history' | 'actions';

interface AssistantPageProps {
  today: string;
  active: boolean;
  header: HTMLElement | null;
  demoUid?: string;
  deepSeek: DeepSeekSession | null;
}

export function AssistantPage(props: AssistantPageProps) {
  const [selection, setSelection] = useState<{
    mode: AssistantMode;
    configured: DeepSeekSession | null;
  }>(() => ({
    configured: props.deepSeek,
    mode:
      props.deepSeek ||
      readAssistantStore(scopedDemoKey(deepSeekHistoryKey, props.demoUid))?.threads.length
        ? 'live'
        : 'demo',
  }));
  if (props.deepSeek !== selection.configured) {
    setSelection({ configured: props.deepSeek, mode: props.deepSeek ? 'live' : selection.mode });
  }
  return (
    <AssistantChat
      key={selection.mode}
      {...props}
      mode={selection.mode}
      onModeChange={(mode) => setSelection({ ...selection, mode })}
    />
  );
}

function AssistantChat({
  today,
  active,
  header,
  demoUid,
  deepSeek,
  mode,
  onModeChange,
}: AssistantPageProps & { mode: AssistantMode; onModeChange: (mode: AssistantMode) => void }) {
  const live = mode === 'live';
  const storageKey = scopedDemoKey(live ? deepSeekHistoryKey : assistantKey, demoUid);
  const [store, setStore] = useState(
    () => readAssistantStore(storageKey) ?? newAssistantStore(today),
  );
  const latest = useRef(store);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [departureLayer, setDepartureLayer] = useState<HTMLDivElement | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<Record<string, DemoProgress>>({});
  const [animatedReply, setAnimatedReply] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const runs = useRef(new Map<string, DemoRun>());
  const starting = useRef<string | null>(null);
  const disposed = useRef(false);
  const compactAnchor = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const composerTap = useRef<{ x: number; y: number } | null>(null);
  const readingTap = useRef<{ x: number; y: number; at: number } | null>(null);
  const composing = useRef(false);
  const inMemoryOnly = useRef(false);
  const session = store.threads.find(({ id }) => id === store.activeId);
  const draftKey = session?.id ?? 'welcome';
  const draft = drafts[draftKey] ?? '';
  const activeRun = session && runs.current.get(session.id);
  const phase = activeRun && progress[activeRun.id]?.phase;
  const readingArea = useAssistantScroll(active, session?.id);
  const hasPending = session?.messages.some(
    (message) => message.role === 'assistant' && message.action?.status === 'pending',
  );

  useLayoutEffect(() => {
    if (!active) setPanel(null);
  }, [active]);

  useLayoutEffect(() => {
    const reading = readingArea.current;
    if (!reading) return;
    reading.toggleAttribute(
      'data-welcome-locked',
      !session && Boolean(reading.closest('.assistant-page[data-assistant-typed]')),
    );
  }, [readingArea, session?.id]);

  useLayoutEffect(() => {
    if (!active) return;
    const reading = readingArea.current;
    reading?.closest('.assistant-page')?.removeAttribute('data-assistant-typed');
    reading?.removeAttribute('data-welcome-locked');
    const suggestions = reading?.querySelector<HTMLElement>(
      '.assistant-suggestions[data-disappearing]',
    );
    if (suggestions) {
      suggestions.inert = false;
      suggestions.removeAttribute('data-disappearing');
    }
  }, [active, readingArea]);

  useLayoutEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      interruptAll();
    };
    // Each account owns a keyed AssistantPage and its request registry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  useEffect(() => {
    if (!active) {
      interruptAll();
      return;
    }
    const onVisibility = () => {
      if (document.hidden) interruptAll();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', interruptAll);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', interruptAll);
    };
    // Storage and requests remain scoped to this mounted account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, storageKey]);

  useEffect(() => {
    if (!active) return;
    function sync(event: StorageEvent) {
      if (event.key !== storageKey || inMemoryOnly.current) return;
      const incoming = readAssistantStore(storageKey);
      if (incoming) {
        latest.current = incoming;
        setStore(incoming);
        runs.current.forEach((run, id) => {
          if (!incoming.threads.some((thread) => thread.id === id)) complete(id, run, 'stopped');
        });
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [active, storageKey]);

  const update = useCallback(
    function update(
      change: (state: DemoStore) => DemoStore,
      requireSave: 'demo-task' | 'history' | false = false,
      onApplied?: () => void,
      onRejected?: () => void,
    ) {
      const apply = () => {
        const current = inMemoryOnly.current
          ? latest.current
          : (readAssistantStore(storageKey) ?? latest.current);
        const next = change(current);
        if (next === current) {
          onApplied?.();
          return;
        }
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
          inMemoryOnly.current = false;
          if (!disposed.current) setNotice('');
        } catch {
          inMemoryOnly.current = true;
          if (!disposed.current)
            setNotice(
              requireSave === 'demo-task'
                ? '本机存储不可用，演示任务未更新。'
                : requireSave === 'history'
                  ? '本机存储不可用，历史对话未更改。'
                  : '本机存储不可用，本次对话暂留在页面中。',
            );
          if (requireSave) return;
        }
        latest.current = next;
        if (!disposed.current) setStore(next);
        onApplied?.();
      };
      if (navigator.locks) {
        void navigator.locks.request(storageKey, apply).catch(() => {
          onRejected?.();
          if (!disposed.current) setNotice('暂时无法保存，请重试。');
        });
      } else apply();
    },
    [storageKey],
  );

  const activeThreadId = session?.id;
  const decide = useCallback(
    (id: string, confirm: boolean) => {
      if (!activeThreadId) return;
      update(
        (current) => resolveDemoAction(current, activeThreadId, id, confirm),
        confirm ? 'demo-task' : false,
      );
    },
    [activeThreadId, update],
  );

  function show(next: Panel) {
    composer.current?.blur();
    setPanel(next);
  }

  function select(id: string | null) {
    composer.current?.blur();
    setAnimatedReply(null);
    setPanel(null);
    update((current) => ({ ...current, activeId: id }));
  }

  function complete(
    threadId: string,
    run: DemoRun,
    incomplete?: DemoReply['incomplete'],
    failure?: DeepSeekFailureCode,
  ) {
    if (runs.current.get(threadId) !== run) return;
    runs.current.delete(threadId);
    if (starting.current === threadId) starting.current = null;
    clearTimeout(run.timer);
    run.controller?.abort();
    const reply = run.reply;
    if (reply) {
      const result: DemoReply = incomplete
        ? { id: reply.id, at: reply.at, role: 'assistant', text: run.text, incomplete, failure }
        : reply;
      update(
        (current) => finishDemoReply(current, threadId, result),
        false,
        clearProgress,
        clearProgress,
      );
    } else clearProgress();

    function clearProgress() {
      if (disposed.current) return;
      setProgress((current) => {
        const next = { ...current };
        delete next[run.id];
        return next;
      });
    }
  }

  function interruptAll() {
    runs.current.forEach((run, threadId) => complete(threadId, run, 'interrupted'));
  }

  function streamReply(
    threadId: string,
    run: DemoRun,
    settings: DeepSeekSession,
    context: DeepSeekMessage[],
  ) {
    const controller = new AbortController();
    run.controller = controller;
    const current = () => runs.current.get(threadId) === run;
    void streamDeepSeek(settings, context, controller.signal, (delta) => {
      if (!current()) return;
      run.text += delta;
      if (run.timer !== undefined) return;
      run.timer = window.setTimeout(() => {
        run.timer = undefined;
        if (current())
          setProgress((value) => ({ ...value, [run.id]: { phase: 'output', text: run.text } }));
      }, 45);
    }).then(
      () => {
        if (!current() || !run.reply) return;
        run.reply = { ...run.reply, text: run.text };
        complete(threadId, run);
      },
      (error: unknown) => {
        if (current())
          complete(
            threadId,
            run,
            'failed',
            error instanceof DeepSeekFailure ? error.code : 'offline',
          );
      },
    );
  }

  function setPinned(id: string, pinned: boolean) {
    update(
      (current) => ({
        ...current,
        threads: current.threads.map((thread) =>
          thread.id === id
            ? { ...thread, pinnedAt: pinned ? new Date().toISOString() : undefined }
            : thread,
        ),
      }),
      'history',
    );
  }

  function removeThread(id: string) {
    const run = runs.current.get(id);
    if (run) complete(id, run, 'stopped');
    update(
      (current) => ({
        ...current,
        activeId: current.activeId === id ? null : current.activeId,
        threads: current.threads.filter((thread) => thread.id !== id),
      }),
      'history',
      () =>
        setDrafts((current) => {
          const next = { ...current };
          delete next[id];
          return next;
        }),
    );
  }

  function send(text: string, simulateFailure = false) {
    const value = text.trim();
    if (!active || document.hidden || !value || starting.current) return;
    if (live && !deepSeek) {
      setNotice('请先在「AI 模型与 API」中启用 DeepSeek。');
      return;
    }
    const threadId = session?.id ?? crypto.randomUUID();
    if (runs.current.has(threadId)) return;
    const run: DemoRun = { id: crypto.randomUUID(), text: '' };
    runs.current.set(threadId, run);
    starting.current = threadId;
    setAnimatedReply(run.id);
    setDrafts((current) => ({ ...current, [draftKey]: '' }));
    setPanel(null);
    let context: DeepSeekMessage[] = [];
    update(
      (current) => {
        if (runs.current.get(threadId) !== run) return current;
        const previous = current.threads.find(({ id }) => id === threadId);
        if (session && !previous) return current;
        if (live) context = deepSeekContext(previous, value);
        const started = live
          ? beginAssistantReply(current, threadId, run.id, value)
          : beginDemoReply(current, threadId, run.id, value, today);
        run.reply = started.reply;
        return started.store;
      },
      false,
      () => {
        starting.current = null;
        if (runs.current.get(threadId) !== run) return;
        if (!run.reply) {
          complete(threadId, run);
          setNotice('这条对话已删除，请新建对话。');
          return;
        }
        setProgress((current) => ({ ...current, [run.id]: { phase: 'waiting', text: '' } }));
        if (live && deepSeek) {
          streamReply(threadId, run, deepSeek, context);
          return;
        }
        const letters = Array.from(run.reply.text);
        let shown = 0;
        const advance = () => {
          if (runs.current.get(threadId) !== run) return;
          shown = Math.min(shown + 5, letters.length);
          run.text = letters.slice(0, shown).join('');
          if (simulateFailure && shown >= 10) {
            complete(threadId, run, 'failed');
          } else if (shown === letters.length) {
            complete(threadId, run);
          } else {
            setProgress((current) => ({
              ...current,
              [run.id]: { phase: 'output', text: run.text },
            }));
            run.timer = window.setTimeout(advance, 55);
          }
        };
        run.timer = window.setTimeout(advance, 540);
      },
      () => {
        if (runs.current.get(threadId) !== run) return;
        complete(threadId, run);
        setDrafts((current) => ({ ...current, [draftKey]: current[draftKey] || value }));
      },
    );
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeRun && session) complete(session.id, activeRun, 'stopped');
    else if (!composing.current) send(draft);
  }

  const toolbar = (
    <>
      <div className="assistant-toolbar-title">
        <h1>AI 助手</h1>
        {session && <span>{live ? 'DeepSeek' : '演示对话'}</span>}
      </div>
      <div className="assistant-toolbar-actions">
        <button
          type="button"
          className="assistant-icon-button"
          aria-label="历史对话"
          onClick={() => show('history')}
        >
          <Clock3 />
        </button>
        <button
          type="button"
          className="assistant-icon-button"
          aria-label="新建对话"
          onClick={() => select(null)}
        >
          <SquarePen />
        </button>
      </div>
    </>
  );

  return (
    <div className="assistant-page">
      {active && header && createPortal(toolbar, header)}
      <div className="assistant-stage">
        {session && (
          <div className="assistant-orb-band" aria-hidden="true">
            <div className="assistant-orb-compact" ref={compactAnchor} />
          </div>
        )}
        <div className="assistant-reading-viewport">
          <div
            className="assistant-reading"
            data-welcome={!session || undefined}
            ref={readingArea}
            onTouchStart={(event) => {
              if (
                event.touches.length !== 1 ||
                document.activeElement !== composer.current ||
                !(event.target instanceof Element) ||
                event.target.closest('button, a, input, textarea, [role="button"]')
              ) {
                readingTap.current = null;
                return;
              }
              const touch = event.touches[0];
              readingTap.current = { x: touch.clientX, y: touch.clientY, at: event.timeStamp };
            }}
            onTouchEnd={(event) => {
              const start = readingTap.current;
              readingTap.current = null;
              if (
                !start ||
                event.touches.length ||
                document.activeElement !== composer.current ||
                !event.changedTouches.length
              )
                return;
              const touch = event.changedTouches[0];
              const moved = Math.hypot(touch.clientX - start.x, touch.clientY - start.y);
              if (
                moved <= 8 &&
                event.timeStamp - start.at <= 300 &&
                !window.getSelection()?.toString()
              ) {
                composer.current?.blur();
              }
            }}
            onTouchCancel={() => {
              readingTap.current = null;
            }}
          >
            <AssistantConversation view={session?.id ?? 'welcome'} overlay={departureLayer}>
              {session ? (
                <div className="assistant-chat" aria-label="对话消息">
                  {session.messages.map((message, index) => (
                    <ChatMessage
                      key={message.id}
                      message={message}
                      animate={
                        animatedReply !== null &&
                        (message.id === animatedReply ||
                          session.messages[index + 1]?.id === animatedReply)
                      }
                      progress={progress[message.id]}
                      mode={mode}
                      onDecision={decide}
                    />
                  ))}
                </div>
              ) : (
                <div className="assistant-welcome">
                  <div className="assistant-welcome-copy">
                    <div className="assistant-orb-welcome" aria-hidden="true" />
                    <div className="assistant-welcome-labels">
                      <h2>今天想处理什么？</h2>
                      <p>
                        {live
                          ? '与 DeepSeek 对话、写作或梳理思路。'
                          : '查询任务、规划时间，或者整理待办。'}
                      </p>
                    </div>
                  </div>
                  <div className="assistant-suggestions" aria-label="快捷提问">
                    {(live
                      ? ['帮我梳理一个学习计划', '询问一个编程问题', '给我几个写作思路']
                      : suggestions
                    ).map((text, index) => {
                      const Icon = suggestedIcons[index];
                      return (
                        <button type="button" key={text} onClick={() => send(text)}>
                          <Icon aria-hidden="true" />
                          <span>{text}</span>
                          <ArrowUpRight aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </AssistantConversation>
          </div>
        </div>
        <div
          className="assistant-transition-layer"
          ref={setDepartureLayer}
          aria-hidden="true"
          inert
        />
        <AssistantOrb
          active={active}
          covered={panel !== null}
          threadOpen={Boolean(session)}
          phase={phase || 'idle'}
          compactAnchor={compactAnchor}
          reading={readingArea}
        />
      </div>

      <div className="assistant-composer-area">
        {notice && (
          <p className="assistant-notice" role="status">
            {notice}
          </p>
        )}
        {(!session || (live && !deepSeek)) && (
          <p className="assistant-model-status">
            {live && deepSeek ? deepSeekModelLabel(deepSeek.model) : '模型未连接'} ·{' '}
            <a href={assistantSettingsLink}>设置模型</a>
          </p>
        )}
        <form
          className="assistant-composer"
          onSubmit={onSubmit}
          onClick={(event) => {
            if (
              !(event.target instanceof Element) ||
              event.target.closest('button, textarea') ||
              !composer.current ||
              document.activeElement === composer.current
            )
              return;
            if ('standalone' in navigator) focusAssistantComposer(composer.current);
            else composer.current.focus();
          }}
          onTouchStart={(event) => {
            if (
              event.touches.length !== 1 ||
              !(event.target instanceof Element) ||
              event.target.closest('button') ||
              document.activeElement === composer.current
            ) {
              composerTap.current = null;
              return;
            }
            const touch = event.touches[0];
            composerTap.current = { x: touch.clientX, y: touch.clientY };
          }}
          onTouchEnd={(event) => {
            const start = composerTap.current;
            composerTap.current = null;
            const field = composer.current;
            if (
              !start ||
              !field ||
              !('standalone' in navigator) ||
              field === document.activeElement ||
              event.touches.length ||
              !event.changedTouches.length
            )
              return;
            const touch = event.changedTouches[0];
            if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10) return;
            event.preventDefault();
            focusAssistantComposer(field);
          }}
          onTouchCancel={() => {
            composerTap.current = null;
          }}
        >
          {!session && !live && (
            <div className="assistant-composer-tools">
              <button
                type="button"
                className="assistant-icon-button"
                aria-label="打开演示操作"
                onClick={() => show('actions')}
              >
                <Plus />
              </button>
            </div>
          )}
          <div className="assistant-input" data-draft={draft}>
            <textarea
              aria-label="输入消息"
              autoComplete="off"
              enterKeyHint="send"
              ref={composer}
              rows={1}
              maxLength={4000}
              placeholder={
                hasPending
                  ? '继续提问或调整这次修改…'
                  : session
                    ? '继续提问…'
                    : live
                      ? '发送消息给 DeepSeek…'
                      : '询问任务、DDL 或日程…'
              }
              value={draft}
              onChange={(event) => {
                const text = event.target.value;
                setDrafts((current) => ({ ...current, [draftKey]: text }));
              }}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onKeyDown={(event) => {
                if (
                  event.key !== 'Enter' ||
                  event.shiftKey ||
                  composing.current ||
                  event.nativeEvent.isComposing ||
                  event.keyCode === 229
                )
                  return;
                event.preventDefault();
                send(draft);
              }}
            />
          </div>
          <button
            className="assistant-send"
            type="submit"
            aria-label={activeRun ? '停止生成' : '发送消息'}
            data-stopping={Boolean(activeRun) || undefined}
            disabled={!activeRun && !draft.trim()}
            onPointerDown={(event) => {
              if (document.activeElement === composer.current) event.preventDefault();
            }}
          >
            {activeRun ? <Square aria-hidden="true" /> : <ArrowUp aria-hidden="true" />}
          </button>
        </form>
      </div>

      {active && panel && (
        <MobileSheet
          title={panel === 'history' ? '历史对话' : '演示操作'}
          subtitle={panel === 'actions' ? '演示数据' : null}
          swipeToClose
          onDismiss={() => setPanel(null)}
        >
          {(close) =>
            panel === 'history' ? (
              <AssistantHistory
                threads={store.threads}
                mode={mode}
                activeId={session?.id}
                formatTime={(value) => timestamps.format(new Date(value))}
                onSelect={(id) => close(() => select(id))}
                onModeChange={(value) => close(() => onModeChange(value))}
                onPin={setPinned}
                onDelete={removeThread}
                notice={notice}
              />
            ) : (
              <div className="assistant-sheet-copy">
                <p>查看两项任务的截止日期如何调整。确认后仅更新本机演示数据。</p>
                <button
                  type="button"
                  className="workbench-detail-button"
                  onClick={() => close(() => send(sampleRequest))}
                >
                  演示批量推迟截止日期
                </button>
                <button
                  type="button"
                  className="assistant-demo-failure"
                  onClick={() => close(() => send('看看今天有哪些安排', true))}
                >
                  体验回复中断
                </button>
              </div>
            )
          }
        </MobileSheet>
      )}
    </div>
  );
}
