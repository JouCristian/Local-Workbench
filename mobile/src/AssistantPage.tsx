import {
  lazy,
  memo,
  Suspense,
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
  ArrowUp,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  Clock3,
  ListChecks,
  Sparkles,
  Square,
  SquarePen,
} from 'lucide-react';
import { MobileSheet } from './MobileSheet';
import { scopedDemoKey } from './demo-storage';
import { focusAssistantComposer } from './assistant-keyboard';
import { useAssistantScroll } from './assistant-scroll';
import { AssistantOrb } from './AssistantOrb';
import { AssistantConversation } from './AssistantConversation';
import { AssistantHistory } from './AssistantHistory';
import { assistantSettingsLink } from './navigation';
import {
  DeepSeekFailure,
  deepSeekFailureText,
  deepSeekModelLabel,
  deepSeekModels,
  streamDeepSeek,
  type DeepSeekFailureCode,
  type DeepSeekMessage,
  type DeepSeekModel,
  type DeepSeekSession,
} from './assistant-deepseek';
import {
  beginAssistantReply,
  deepSeekContext,
  deepSeekHistoryKey,
  finishAssistantReply,
  readAssistantStore,
  type AssistantMessage,
  type AssistantReply,
  type AssistantStore,
} from './assistant-conversations';
import './assistant.css';

const AssistantMarkdown = lazy(() => import('./AssistantMarkdown'));
const suggestedIcons = [CalendarDays, AlarmClock, ListChecks];
const timestamps = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

type AssistantProgress = { phase: 'waiting' | 'output'; text: string };
type AssistantRun = {
  id: string;
  timer?: number;
  reply?: AssistantReply;
  text: string;
  controller?: AbortController;
};

const incompleteLabels = {
  stopped: '已停止 · 回复未完成',
  interrupted: '已中断 · 回复未完成',
} as const;

const ChatMessage = memo(function ChatMessage({
  message,
  animate,
  progress,
}: {
  message: AssistantMessage;
  animate: boolean;
  progress?: AssistantProgress;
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
      aria-label="DeepSeek 回复"
      aria-busy={Boolean(progress)}
    >
      <div className="assistant-reply-text">
        <Sparkles aria-hidden="true" />
        <div className="assistant-reply-bubble">
          {progress?.phase === 'waiting' ? (
            <p className="assistant-reply-status">正在等待 DeepSeek…</p>
          ) : (progress?.text ?? message.text) ? (
            <Suspense
              fallback={<p className="assistant-reply-plain">{progress?.text ?? message.text}</p>}
            >
              <AssistantMarkdown text={progress?.text ?? message.text} />
            </Suspense>
          ) : null}
          {!progress && message.incomplete && (
            <p className="assistant-reply-status">
              {message.incomplete === 'failed'
                ? Object.hasOwn(deepSeekFailureText, message.failure ?? '')
                  ? deepSeekFailureText[message.failure as DeepSeekFailureCode]
                  : deepSeekFailureText.interrupted
                : incompleteLabels[message.incomplete]}
            </p>
          )}
        </div>
      </div>
    </article>
  );
});

interface AssistantPageProps {
  active: boolean;
  header: HTMLElement | null;
  accountId?: string;
  deepSeek: DeepSeekSession | null;
  model: DeepSeekModel;
  onModelChange: (model: DeepSeekModel) => void;
}

export function AssistantPage({
  active,
  header,
  accountId,
  deepSeek,
  model,
  onModelChange,
}: AssistantPageProps) {
  const storageKey = scopedDemoKey(deepSeekHistoryKey, accountId);
  const [store, setStore] = useState<AssistantStore>(
    () => readAssistantStore(storageKey) ?? { activeId: null, threads: [] },
  );
  const latest = useRef(store);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [departureLayer, setDepartureLayer] = useState<HTMLDivElement | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<Record<string, AssistantProgress>>({});
  const [animatedReply, setAnimatedReply] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const runs = useRef(new Map<string, AssistantRun>());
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
  useLayoutEffect(() => {
    if (!active) setHistoryOpen(false);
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
      change: (state: AssistantStore) => AssistantStore,
      requireSave = false,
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
              requireSave
                ? '本机存储不可用，历史对话未更改。'
                : '本机存储不可用，本次对话暂留在页面中。',
            );
          if (requireSave) {
            onRejected?.();
            return;
          }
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

  function showHistory() {
    composer.current?.blur();
    setHistoryOpen(true);
  }

  function select(id: string | null) {
    composer.current?.blur();
    setAnimatedReply(null);
    setHistoryOpen(false);
    update((current) => ({ ...current, activeId: id }));
  }

  function complete(
    threadId: string,
    run: AssistantRun,
    incomplete?: AssistantReply['incomplete'],
    failure?: DeepSeekFailureCode,
  ) {
    if (runs.current.get(threadId) !== run) return;
    runs.current.delete(threadId);
    if (starting.current === threadId) starting.current = null;
    clearTimeout(run.timer);
    run.controller?.abort();
    const reply = run.reply;
    if (reply) {
      const result: AssistantReply = incomplete
        ? { id: reply.id, at: reply.at, role: 'assistant', text: run.text, incomplete, failure }
        : reply;
      update(
        (current) => finishAssistantReply(current, threadId, result),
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
    run: AssistantRun,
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
      true,
    );
  }

  function removeThread(id: string) {
    const run = runs.current.get(id);
    if (run) complete(id, run, 'stopped');
    return new Promise<boolean>((resolve) => {
      update(
        (current) => ({
          ...current,
          activeId: current.activeId === id ? null : current.activeId,
          threads: current.threads.filter((thread) => thread.id !== id),
        }),
        true,
        () => {
          if (!disposed.current)
            setDrafts((current) => {
              const next = { ...current };
              delete next[id];
              return next;
            });
          resolve(true);
        },
        () => resolve(false),
      );
    });
  }

  function send(text: string) {
    const value = text.trim();
    if (!active || document.hidden || !value || starting.current) return;
    if (!deepSeek) {
      setNotice('请先在「AI 模型与 API」中启用 DeepSeek。');
      return;
    }
    const threadId = session?.id ?? crypto.randomUUID();
    if (runs.current.has(threadId)) return;
    const run: AssistantRun = { id: crypto.randomUUID(), text: '' };
    runs.current.set(threadId, run);
    starting.current = threadId;
    setAnimatedReply(run.id);
    setDrafts((current) => ({ ...current, [draftKey]: '' }));
    setHistoryOpen(false);
    let context: DeepSeekMessage[] = [];
    update(
      (current) => {
        if (runs.current.get(threadId) !== run) return current;
        const previous = current.threads.find(({ id }) => id === threadId);
        if (session && !previous) return current;
        context = deepSeekContext(previous, value);
        const started = beginAssistantReply(current, threadId, run.id, value);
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
        streamReply(threadId, run, deepSeek, context);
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
        <label className="assistant-model-picker">
          <span aria-hidden="true">{deepSeekModelLabel(model)}</span>
          <ChevronDown aria-hidden="true" />
          <select
            aria-label="切换 AI 模型"
            value={model}
            onChange={(event) => {
              const next = deepSeekModels.find(({ id }) => id === event.target.value);
              if (next) onModelChange(next.id);
            }}
          >
            {deepSeekModels.map(({ id, label, capability }) => (
              <option key={id} value={id}>
                {capability ? `${label} · ${capability}` : label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="assistant-toolbar-actions">
        <button
          type="button"
          className="assistant-icon-button"
          aria-label="历史对话"
          onClick={showHistory}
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
      {header && createPortal(toolbar, header)}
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
                    />
                  ))}
                </div>
              ) : (
                <div className="assistant-welcome">
                  <div className="assistant-welcome-copy">
                    <div className="assistant-orb-welcome" aria-hidden="true" />
                    <div className="assistant-welcome-labels">
                      <h2>今天想处理什么？</h2>
                      <p>与 DeepSeek 对话、写作或梳理思路。</p>
                    </div>
                  </div>
                  <div className="assistant-suggestions" aria-label="快捷提问">
                    {['帮我梳理一个学习计划', '询问一个编程问题', '给我几个写作思路'].map(
                      (text, index) => {
                        const Icon = suggestedIcons[index];
                        return (
                          <button type="button" key={text} onClick={() => send(text)}>
                            <Icon aria-hidden="true" />
                            <span>{text}</span>
                            <ArrowUpRight aria-hidden="true" />
                          </button>
                        );
                      },
                    )}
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
          covered={historyOpen}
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
        {!deepSeek && (
          <p className="assistant-model-status">
            模型未连接 · <a href={assistantSettingsLink}>设置模型</a>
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
          <div className="assistant-input" data-draft={draft}>
            <textarea
              aria-label="输入消息"
              autoComplete="off"
              enterKeyHint="send"
              ref={composer}
              rows={1}
              maxLength={4000}
              placeholder={session ? '继续提问…' : '发送消息给 DeepSeek…'}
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

      {active && historyOpen && (
        <MobileSheet
          title="历史对话"
          kind="assistant-history"
          subtitle={null}
          swipeToClose
          onDismiss={() => setHistoryOpen(false)}
        >
          {(close) => (
            <AssistantHistory
              threads={store.threads}
              activeId={session?.id}
              formatTime={(value) => timestamps.format(new Date(value))}
              onSelect={(id) => close(() => select(id))}
              onPin={setPinned}
              onDelete={removeThread}
              notice={notice}
            />
          )}
        </MobileSheet>
      )}
    </div>
  );
}
