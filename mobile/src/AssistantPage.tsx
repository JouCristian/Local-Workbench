import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  AlarmClock,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  ChevronRight,
  Clock3,
  ListChecks,
  Plus,
  ShieldCheck,
  Sparkles,
  SquarePen,
} from 'lucide-react';
import { formatDate } from '../../src/domain/dates';
import { Crossfade } from './Crossfade';
import { MobileSheet } from './MobileSheet';
import { assistantViewportChanged } from './assistant-keyboard';
import {
  appendDemoMessage,
  assistantKey,
  newAssistantStore,
  readAssistantStore,
  resolveDemoAction,
  sampleRequest,
  suggestions,
  type DemoAction,
  type DemoMessage,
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

function ChatMessage({
  message,
  animate,
  onDecision,
}: {
  message: DemoMessage;
  animate: boolean;
  onDecision: (id: string, confirm: boolean) => void;
}) {
  if (message.role === 'user') {
    return (
      <article
        className="assistant-message assistant-user"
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
      data-enter={animate || undefined}
      aria-label="演示回复"
    >
      <div className="assistant-reply-text">
        <Sparkles aria-hidden="true" />
        <p>{message.text}</p>
      </div>
      {message.result && (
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
      {message.action && (
        <ActionCard
          action={message.action}
          onDecision={(confirm) => onDecision(message.id, confirm)}
        />
      )}
    </article>
  );
}

type Panel = 'history' | 'model' | 'actions';

export function AssistantPage({
  today,
  active,
  header,
}: {
  today: string;
  active: boolean;
  header: HTMLElement | null;
}) {
  const [store, setStore] = useState(() => readAssistantStore() ?? newAssistantStore(today));
  const latest = useRef(store);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [draft, setDraft] = useState('');
  const [animateThread, setAnimateThread] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const composer = useRef<HTMLTextAreaElement>(null);
  const readingArea = useRef<HTMLDivElement>(null);
  const readingHeight = useRef(0);
  const pinned = useRef(true);
  const inMemoryOnly = useRef(false);
  const session = store.threads.find(({ id }) => id === store.activeId);
  const lastMessageId = session?.messages.at(-1)?.id;
  const hasPending = session?.messages.some(
    (message) => message.role === 'assistant' && message.action?.status === 'pending',
  );

  function followLatest(follow: boolean) {
    pinned.current = follow;
    readingArea.current?.toggleAttribute('data-follow-latest', follow);
  }

  useLayoutEffect(() => {
    if (!active) setPanel(null);
  }, [active]);

  useLayoutEffect(() => {
    const field = composer.current;
    if (!field) return;
    field.style.height = '0px';
    field.style.height = `${Math.min(field.scrollHeight, 110)}px`;
  }, [draft]);

  useLayoutEffect(() => {
    if (active && pinned.current && readingArea.current)
      readingArea.current.scrollTop = readingArea.current.scrollHeight;
  }, [session?.id, lastMessageId, active]);

  useEffect(() => {
    const area = readingArea.current;
    if (!active || !area) return;
    const syncReadingPosition = () => {
      readingHeight.current = area.clientHeight;
      if (pinned.current) area.scrollTop = area.scrollHeight;
    };
    const observer = new ResizeObserver(syncReadingPosition);
    observer.observe(area);
    window.addEventListener(assistantViewportChanged, syncReadingPosition);
    return () => {
      window.removeEventListener(assistantViewportChanged, syncReadingPosition);
      observer.disconnect();
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    function sync(event: StorageEvent) {
      if (event.key !== assistantKey || inMemoryOnly.current) return;
      const incoming = readAssistantStore();
      if (incoming) {
        latest.current = incoming;
        setStore(incoming);
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [active]);

  function update(change: (state: DemoStore) => DemoStore, requireSave = false) {
    const apply = () => {
      const current = inMemoryOnly.current
        ? latest.current
        : (readAssistantStore() ?? latest.current);
      const next = change(current);
      try {
        localStorage.setItem(assistantKey, JSON.stringify(next));
        inMemoryOnly.current = false;
        setNotice('');
      } catch {
        inMemoryOnly.current = true;
        setNotice(
          requireSave
            ? '本机存储不可用，演示任务未更新。'
            : '本机存储不可用，本次对话暂留在页面中。',
        );
        if (requireSave) return;
      }
      latest.current = next;
      setStore(next);
    };
    if (navigator.locks) {
      void navigator.locks
        .request(assistantKey, apply)
        .catch(() => setNotice('暂时无法保存，请重试。'));
    } else apply();
  }

  function show(next: Panel) {
    composer.current?.blur();
    setPanel(next);
  }

  function select(id: string | null) {
    composer.current?.blur();
    setDraft('');
    setAnimateThread(null);
    setPanel(null);
    followLatest(true);
    update((current) => ({ ...current, activeId: id }));
  }

  function send(text: string) {
    const value = text.trim();
    if (!active || !value) return;
    const threadId = session?.id ?? crypto.randomUUID();
    followLatest(true);
    setAnimateThread(threadId);
    setDraft('');
    setPanel(null);
    update((current) => appendDemoMessage(current, threadId, value, today));
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send(draft);
  }

  const toolbar = (
    <>
      <div className="assistant-toolbar-title">
        <h1>AI 助手</h1>
        {session && <span>演示对话</span>}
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
      <div
        className="assistant-reading"
        ref={readingArea}
        data-follow-latest={pinned.current || undefined}
        onScroll={({ currentTarget }) => {
          if (readingHeight.current !== currentTarget.clientHeight) return;
          followLatest(
            currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 64,
          );
        }}
      >
        <Crossfade view={session?.id ?? 'welcome'} className="assistant-pane">
          {session ? (
            <div className="assistant-chat" aria-label="对话消息">
              {session.messages.map((message, index) => (
                <ChatMessage
                  key={message.id}
                  message={message}
                  animate={animateThread === session.id && index >= session.messages.length - 2}
                  onDecision={(id, confirm) =>
                    update(
                      (current) => resolveDemoAction(current, session.id, id, confirm),
                      confirm,
                    )
                  }
                />
              ))}
            </div>
          ) : (
            <div className="assistant-welcome">
              <div className="assistant-welcome-copy">
                <Sparkles aria-hidden="true" />
                <h2>今天想处理什么？</h2>
                <p>查询任务、规划时间，或者整理待办。</p>
              </div>
              <div className="assistant-suggestions" aria-label="快捷提问">
                {suggestions.map((text, index) => {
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
        </Crossfade>
      </div>

      <div className="assistant-composer-area">
        {notice && (
          <p className="assistant-notice" role="status">
            {notice}
          </p>
        )}
        {!session && (
          <p className="assistant-model-status">
            模型未连接 ·{' '}
            <button type="button" onClick={() => show('model')}>
              前往设置
            </button>
          </p>
        )}
        <form className="assistant-composer" onSubmit={onSubmit}>
          {!session && (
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
                  : '询问任务、DDL 或日程…'
            }
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onTouchEnd={(event) => {
              const field = event.currentTarget;
              if (
                !('standalone' in navigator) ||
                field === document.activeElement ||
                event.touches.length
              )
                return;
              event.preventDefault();
              const reading = readingArea.current;
              if (reading) {
                followLatest(reading.scrollHeight - reading.scrollTop - reading.clientHeight < 64);
              }
              // Give WebKit an out-of-view focus target for the native keyboard reveal.
              const previous = field.style.transform;
              field.style.transform = 'translateY(-200vh)';
              field.focus({ preventScroll: true });
              requestAnimationFrame(() => {
                field.style.transform = previous;
              });
            }}
            onKeyDown={(event) => {
              if (
                event.key !== 'Enter' ||
                event.shiftKey ||
                event.nativeEvent.isComposing ||
                event.keyCode === 229
              )
                return;
              event.preventDefault();
              send(draft);
            }}
          />
          <button
            className="assistant-send"
            type="submit"
            aria-label="发送消息"
            disabled={!draft.trim()}
            onMouseDown={(event) => {
              if (document.activeElement === composer.current) event.preventDefault();
            }}
          >
            <ArrowUp aria-hidden="true" />
          </button>
        </form>
      </div>

      {active && panel && (
        <MobileSheet
          title={panel === 'history' ? '历史对话' : panel === 'model' ? '模型设置' : '演示操作'}
          subtitle={panel === 'actions' ? '演示数据' : null}
          swipeToClose
          onDismiss={() => setPanel(null)}
        >
          {(close) =>
            panel === 'history' ? (
              store.threads.length ? (
                <ul className="assistant-history">
                  {store.threads.map((thread) => (
                    <li key={thread.id}>
                      <button
                        type="button"
                        data-thread-id={thread.id}
                        aria-current={thread.id === session?.id || undefined}
                        onClick={() => close(() => select(thread.id))}
                      >
                        <span>
                          <strong>{thread.messages[0].text}</strong>
                          <small>{timestamps.format(new Date(thread.messages.at(-1)!.at))}</small>
                        </span>
                        <ChevronRight aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="assistant-sheet-note">发送第一条消息后，对话会显示在这里。</p>
              )
            ) : panel === 'model' ? (
              <div className="assistant-sheet-copy">
                <strong>模型未连接</strong>
                <p>移动端暂未提供模型接入。可以使用本机演示体验查询和修改确认。</p>
              </div>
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
              </div>
            )
          }
        </MobileSheet>
      )}
    </div>
  );
}
