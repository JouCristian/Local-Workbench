import {AssistantFocus} from './AssistantFocus'
import {localDate as memoryToday} from '../../src/domain/dates'
import { scheduleSlot, useReminders } from './Reminders';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { OneStrokeCheck } from './AuthFlow';
import { calendarMotionReduced } from './use-calendar-pager';
import { Brain, Search, Copy, RotateCcw, Pencil, Lightbulb, Send } from 'lucide-react';
import { AssistantLibrary } from './AssistantLibrary';
import { PlatformSelect } from './IosPickers';
import { FileChip, StoredImageChip } from './AttachmentView';
import { deleteAssistantThreadMedia, saveAssistantImage } from './assistant-media';
import { AssistantMemoryCard, AssistantMemoryDetails } from './AssistantMemoryProposal';
import { GradientText, TextType } from './AssistantTextEffects';
import {
  canRemember,
  readProfile,
  describe,
  addFact,memoryKey,memoryConflict,
  relevantProfile,
  type Profile,
} from './assistant-profile';
import './assistant-upgrade.css';
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  Clock3,
  FileText,
  ImagePlus,
  Paperclip,
  Plus,
  Sparkles,
  Square,
  SquarePen,
  X,
} from 'lucide-react';
import { MobileSheet } from './MobileSheet';
import { FogSwap } from './FogSwap';
import { captureSendOrigin, morphSentMessage, type SendOrigin } from './assistant-send-motion';
import { scopedDemoKey } from './demo-storage';
import { focusAssistantComposer } from './assistant-keyboard';
import { assistantReadEvent,assistantFollowLatestEvent, useAssistantScroll } from './assistant-scroll';
import { AssistantOrb } from './AssistantOrb';
import { AssistantConversation } from './AssistantConversation';
import { AssistantHistory } from './AssistantHistory';
import { AssistantSuggestions } from './AssistantSuggestions';
import { AssistantOperationCard, AssistantOperationDetails } from './AssistantOperation';
import { runAssistantAgent, type AssistantMemory } from './assistant-agent';
import {
  operationChanges,
  prepareOperation,
  type MobileOperation,
  type OperationAction,
} from './assistant-operations';
import { WorkspacePublishConflict, WorkspacePublishUnconfirmed } from './cloud-auth';
import type { WorkspaceView } from './cloud-workspace';
import {
  acceptedFiles,
  attachmentLimit,
  needsFlash,
  prepareAttachments,
  stageAttachment,
  type AttachmentKind,
  type MobileAttachment,
} from './assistant-attachments';
import { assistantSettingsLink } from './navigation';
import {
  DeepSeekFailure,
  deepSeekFailureText,
  deepSeekModelLabel,
  deepSeekModels,
  type DeepSeekFailureCode,
  type DeepSeekMessage,
  type DeepSeekModel,
  type DeepSeekSession,
} from './assistant-deepseek';
import {
  beginAssistantReply,
  deepSeekContext,
  deepSeekHistoryKey,buildAssistantBackup,
  finishAssistantReply,
  readAssistantStore,
  writeAssistantStore,
  type AssistantMessage,
  type AssistantReply,
  type AssistantStore,
  type AttachmentMeta,
  type MemoryProposal,
} from './assistant-conversations';
import './assistant.css';

const AssistantMarkdown = lazy(() => import('./AssistantMarkdown'));
function flashSearchHit(bubble: HTMLElement, match: string) {
  const reduced = calendarMotionReduced();
  const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
  const range = new Range();
  const start = (bubble.textContent ?? '').toLowerCase().indexOf(match.toLowerCase());
  const end = start + match.length;
  let offset = 0;
  let found = false;
  if (start >= 0) {
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const next = offset + (node.nodeValue?.length ?? 0);
      if (offset <= start && start < next) range.setStart(node, start - offset);
      if (offset < end && end <= next) {
        range.setEnd(node, end - offset);
        found = true;
        break;
      }
      offset = next;
    }
  }
  const behavior = reduced ? 'instant' : 'smooth';
  const area = bubble.closest('.assistant-reading');
  area?.dispatchEvent(new Event(assistantReadEvent));
  if (found && area) {
    const rect = range.getBoundingClientRect();
    area.scrollBy({
      top: rect.top + rect.height / 2 - area.getBoundingClientRect().top - area.clientHeight / 2,
      behavior,
    });
  } else bubble.scrollIntoView({ block: 'center', behavior });
  const base = getComputedStyle(bubble).backgroundColor;
  const accent = getComputedStyle(bubble).getPropertyValue('--accent').trim();
  const glow = 'color-mix(in srgb, ' + accent + ' 28%, ' + base + ')';
  const registered = found && typeof Highlight !== 'undefined' && CSS.highlights;
  const highlight = registered ? new Highlight(range) : null;
  if (highlight) CSS.highlights.set('assistant-match', highlight);
  const pulse = bubble.animate(
    [
      { backgroundColor: base },
      { backgroundColor: glow, offset: 0.25 },
      { backgroundColor: glow, offset: 0.58 },
      { backgroundColor: base },
    ],
    { duration: 1550, easing: 'ease-in-out' },
  );
  const clear = () => {
    if (highlight && CSS.highlights.get('assistant-match') === highlight)
      CSS.highlights.delete('assistant-match');
  };
  pulse.onfinish = clear;
  pulse.oncancel = clear;
}
const timestamps = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const composerPlaceholders = [
  '安排明天下午的深度工作…',
  '把「周报」拆成可执行步骤…',
  '拍张课表或日程截图，我来录入…',
  '今天计划打乱了，帮我顺延一下…',
  '复盘这周的专注时长和完成率…',
  '记下灵感，整理成待办清单…',
] as const;

type AssistantProgress = {
  phase: 'waiting' | 'output';
  text: string;
  thinking?: boolean;
  label?: string;
};
type AssistantRun = {
  sentAt?: string;
  regenerating?: boolean;
  id: string;
  timer?: number;
  reply?: AssistantReply;
  text: string;
  thinkingActive: boolean;
  controller?: AbortController;
  result?: Awaited<ReturnType<typeof runAssistantAgent>>;
};

const incompleteLabels = {
  stopped: '已停止 · 回复未完成',
  interrupted: '已中断 · 回复未完成',
} as const;

const ChatMessage = memo(function ChatMessage({
  message,
  animate,
  progress,
  cards,
  openCard,
  openMemoryProposal,
  morphing,
  holdReply,
  onContinue,
  onRetry,
  actions,
  rawFiles,
}: {
  message: AssistantMessage;
  animate: boolean;
  progress?: AssistantProgress;
  cards?: MobileOperation[];
  openCard: (id: string) => void;
  openMemoryProposal?: (proposalId: string) => void;
  morphing?: boolean;
  holdReply?: boolean;
  onContinue?: () => void;
  onRetry?: () => void;
  actions: import('react').ReactNode;
  rawFiles?: MobileAttachment[];
}) {
  if (message.role === 'user') {
    return (
      <article
        className="assistant-message assistant-user"
        data-message-id={message.id}
        data-enter={(animate && !morphing) || undefined}
        data-shared-message={morphing || undefined}
        aria-label="你的消息"
      >
        <time dateTime={message.at}>{timestamps.format(new Date(message.at))}</time>
        {message.text && <p>{message.text}</p>}
        {message.attachments?.length ? (
          <ul className="assistant-attachment-names">
            {message.attachments.map((name, index) => {
              const live = rawFiles?.[index];
              const meta = message.attachmentMeta?.[index];
              const isImage = live ? live.kind === 'image' : meta?.kind === 'image';
              return (
                <li key={index} data-image-only={isImage || undefined}>
                  {live ? (
                    <FileChip item={live} hideImageName />
                  ) : meta?.kind === 'image' && meta.mediaKey ? (
                    <StoredImageChip mediaKey={meta.mediaKey} name={name} />
                  ) : (
                    <>
                      <Paperclip aria-hidden="true" />
                      <span>{name}</span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
        {actions}
      </article>
    );
  }
  const visibleText = progress?.text ?? message.text;
  const proposals = message.memoryProposals ?? [];
  return (
    <article
      className="assistant-message assistant-reply"
      data-message-id={message.id}
      data-enter={(animate && !holdReply) || undefined}
      data-shared-reply={holdReply || undefined}
      aria-label="DeepSeek 回复"
      aria-busy={Boolean(progress)}
    >
      <div className="assistant-reply-text">
        <Sparkles aria-hidden="true" />
        <div className="assistant-reply-bubble">
          {holdReply || progress?.phase === 'waiting' ? (
            progress?.thinking ? (
              <p className="assistant-reply-status ai-deep-thinking" role="status">
                <Lightbulb size={14} aria-hidden="true" />
                <span>正在深度思考…</span>
              </p>
            ) : (
              <p className="assistant-reply-status ai-thinking">
                <FogSwap inline compact view={progress?.label ?? 'wait'}>
                  {progress?.label ?? '正在等待 DeepSeek…'}
                </FogSwap>
              </p>
            )
          ) : visibleText ? (
            <Suspense fallback={<p className="assistant-reply-plain">{visibleText}</p>}>
              <AssistantMarkdown sentAt={message.at} streaming={!!progress} text={visibleText} />
            </Suspense>
          ) : null}
          {!holdReply && !progress && message.incomplete && (
            <p className="assistant-reply-status">
              {message.incomplete === 'failed'
                ? message.failure === 'interrupted' && !message.text.trim()
                  ? 'DeepSeek 未返回完整回复，请重试。'
                  : Object.hasOwn(deepSeekFailureText, message.failure ?? '')
                    ? deepSeekFailureText[message.failure as DeepSeekFailureCode]
                    : deepSeekFailureText.interrupted
                : incompleteLabels[message.incomplete]}
            </p>
          )}
          {onContinue && (
            <button className="assistant-retry" onClick={onContinue}>
              继续生成
            </button>
          )}
          {!holdReply && !progress && onRetry && (
            <button type="button" className="assistant-retry" onClick={onRetry}>
              重试回复
            </button>
          )}

          {!holdReply &&
            !progress &&
            cards?.map((operation) => (
              <AssistantOperationCard
                key={operation.id}
                operation={operation}
                onOpen={() => openCard(operation.id)}
              />
            ))}

          {!holdReply &&
            !progress &&
            proposals.map((proposal) => (
              <AssistantMemoryCard
                key={proposal.id}
                proposal={proposal}
                onOpen={() => openMemoryProposal?.(proposal.id)}
              />
            ))}
        </div>
      </div>
      {!holdReply && !progress && actions}
    </article>
  );
});

export function createAssistantCache() {
  return {
    plan: '' as string,
    runs: new Map<string, AssistantRun>(),
    drafts: {} as Record<string, string>,
    files: {} as Record<string, MobileAttachment[]>,
    previews: new Map<string, MobileAttachment[]>(),
    retries: new Map<string, { reply: string; items: MobileAttachment[] }>(),
  };
}
interface AssistantPageProps {
  cache: ReturnType<typeof createAssistantCache>;
  active: boolean;
  header: HTMLElement | null;
  accountId?: string;
  deepSeek: DeepSeekSession | null;
  restoringKey: boolean;
  selection: RefObject<string | null>;
  model: DeepSeekModel;
  onModelChange: (model: DeepSeekModel) => void;
  workspace: WorkspaceView;
}

export function AssistantPage({
  cache,
  active,
  header,
  accountId,
  deepSeek,
  restoringKey,
  selection,
  model,
  onModelChange,
  workspace,
}: AssistantPageProps) {
  const storageKey = scopedDemoKey(deepSeekHistoryKey, accountId);
  const [store, setStore] = useState<AssistantStore>(() => ({
    threads: readAssistantStore(storageKey)?.threads ?? [],
    activeId: selection.current,
  }));
  const latest = useRef(store);
  const {marks}=useReminders();
  const profileKey = storageKey + ':preferences';
  const thinkingKey = storageKey + ':thinking';
  const [thinkingEnabled, setThinkingEnabled] = useState(() => {
    try {
      return localStorage.getItem(thinkingKey) === '1';
    } catch {
      return false;
    }
  });
  const [openedMemory, setOpenedMemory] = useState<{ messageId: string; proposalId: string } | null>(
    null,
  );
  const [composerEngaged, setComposerEngaged] = useState(false);

  const [library, openLibrary] = useState<'search' | null>(null);
  const [jump, seek] = useState<{ thread: string; id: string; match: string } | null>(null);
  const [copied, copy] = useState('');
  const filesByMessage = useRef(cache.previews);

  function saveProfile(next: Profile) {
    try {
      localStorage.setItem(profileKey, JSON.stringify(next));window.dispatchEvent(new CustomEvent('wb-ai-change',{detail:'memory'}))

      return true;
    } catch {
      return false;
    }
  }
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => copy(''), 1700);
    return () => clearTimeout(timer);
  }, [copied]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const canReadWorkspace = Boolean(workspace.inspect);
  const [openedOperation, setOpenedOperation] = useState<string | null>(null);
  const [departureLayer, setDepartureLayer] = useState<HTMLDivElement | null>(null);
  const [drafts, setDrafts] = useState(cache.drafts);
  const [attachmentMenu, setAttachmentMenu] = useState(false);
  const [attachmentDrafts, setAttachmentDrafts] = useState(cache.files);
  useLayoutEffect(() => {
    cache.drafts = drafts;
    cache.files = attachmentDrafts;
  }, [drafts, attachmentDrafts, cache]);
  const retryFiles = useRef(cache.retries);
  const imagePicker = useRef<HTMLInputElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<Record<string, AssistantProgress>>({});
  const [animatedReply, setAnimatedReply] = useState<string | null>(null);
  const [sentMorph, setSentMorph] = useState<{
    id: string;
    reply: string;
    origin: SendOrigin;
  } | null>(null);
  const sharedMessage = useRef<string | undefined>(undefined);
  const [notice, setNotice] = useState('');
  const runs = useRef(cache.runs);
  const starting = useRef<string | null>(null);
  const disposed = useRef(false);
  const compactAnchor = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const composerTap = useRef<{ x: number; y: number } | null>(null);
  const readingTap = useRef<{ x: number; y: number; at: number } | null>(null);
  const composing = useRef(false);
  const inMemoryOnly = useRef(false);
  const session = store.threads.find(({ id }) => id === store.activeId);
  const [replaceDraft,askReplace]=useState<(()=>void)|null>(null);
  // Preserve the privacy choice of conversations created before the mode was retired.
  const temporary=!!session?.temporary
  const draftKey = session?.id ?? 'welcome';
  const [planning, setPlanning] = useState(cache.plan);
  const draft = planning || drafts[draftKey] || '';
  const attachments = planning ? [] : (attachmentDrafts[draftKey] ?? []);
  const showInspiration = !session && !composerEngaged && !draft;

  useEffect(() => {
    try {
      localStorage.setItem(thinkingKey, thinkingEnabled ? '1' : '0');
    } catch {
      // Ignore storage failures.
    }
  }, [thinkingEnabled, thinkingKey]);
  const activeRun = session && runs.current.get(session.id);
  const operation = session?.operations?.find(({ id }) => id === openedOperation);
  const activeMemoryProposal = useMemo(() => {
    if (!session || !openedMemory) return null;
    const msg = session.messages.find((m) => m.id === openedMemory.messageId);
    if (!msg || msg.role !== 'assistant' || !msg.memoryProposals) return null;
    const proposal = msg.memoryProposals.find((p) => p.id === openedMemory.proposalId);
    return proposal ? { messageId: msg.id, proposal } : null;
  }, [openedMemory, session]);
  const cardsByMessage = useMemo(() => {
    const placements = new Map<string, string>();
    for (const message of session?.messages ?? []) {
      if (message.role === 'assistant')
        message.operationIds?.forEach((id) => placements.set(id, message.id));
    }
    const result = new Map<string, MobileOperation[]>();
    for (const card of session?.operations ?? []) {
      const id = placements.get(card.id);
      if (!id) continue;
      const cards = result.get(id);
      if (cards) cards.push(card);
      else result.set(id, [card]);
    }
    return result;
  }, [session?.messages, session?.operations]);
  const openCard = useCallback((id: string) => {
    composer.current?.blur();
    setOpenedOperation(id);
  }, []);
  useEffect(() => {
    if (active && cache.plan) {
      if (session) select(null);
      setPlanning(cache.plan);
      cache.plan = '';
    }
  }, [active, planning, cache]);
  const phase = activeRun && progress[activeRun.id]?.phase;
  const readingArea = useAssistantScroll(active, session?.id,phase==="output");
  useEffect(() => {
    if (!jump || !active || jump.thread !== session?.id) return;
    let tries = 0;
    const timer = setInterval(() => {
      const el = readingArea.current?.querySelector<HTMLElement>(
        '.content-fade-layer:not([inert]) [data-message-id="' + CSS.escape(jump.id) + '"]',
      );
      if (!el && ++tries < 32) return;
      clearInterval(timer);
      seek(null);

      if (!el) return;
      const targets = Array.from(
        el.querySelectorAll<HTMLElement>(
          ':scope > p,.assistant-reply-bubble,.assistant-attachment-names li',
        ),
      );
      const target =
        targets.find((node) =>
          node.textContent?.toLowerCase().includes(jump.match.toLowerCase()),
        ) ?? targets[0];
      if (target) flashSearchHit(target, jump.match);
    }, 50);
    return () => clearInterval(timer);
  }, [active, session?.id, jump, readingArea]);

  useLayoutEffect(() => {
    if (!sentMorph || !active) return;
    const area = readingArea.current;
    const article = area?.querySelector<HTMLElement>(
      `.content-fade-layer > .assistant-chat [data-message-id="${CSS.escape(sentMorph.id)}"]`,
    );
    const destination = article?.querySelector<HTMLElement>(
      ':scope > p,.assistant-attachment-names',
    );
    const form = composer.current?.form;
    const settle = () => setSentMorph((value) => (value === sentMorph ? null : value));
    if (!area || !destination || !form) {
      settle();
      return;
    }
    if (
      (article ?? destination).getBoundingClientRect().bottom > area.getBoundingClientRect().bottom
    ) {
      area.dispatchEvent(new Event(assistantFollowLatestEvent));
    }
    return morphSentMessage(sentMorph.origin, destination, form, settle);
  }, [active, readingArea, sentMorph]);
  useLayoutEffect(() => {
    if (!active) {
      setHistoryOpen(false);
      setAttachmentMenu(false);
      setOpenedOperation(null);
      setSentMorph(null);
    }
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
    // Tab changes and brief OS backgrounding do not cancel a live stream.
    window.addEventListener('pagehide', interruptAll);
    return () => window.removeEventListener('pagehide', interruptAll);
  }, [storageKey]);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== storageKey || inMemoryOnly.current) return;
      const incoming = readAssistantStore(storageKey)??(event.newValue===null?{activeId:null,threads:[]}:undefined);
      if (incoming) {
        if (!incoming.threads.some(({ id }) => id === selection.current)) selection.current = null;
        incoming.activeId = selection.current;
        latest.current = incoming;
        setStore(incoming);
        runs.current.forEach((run, id) => {
          if (!incoming.threads.some((thread) => thread.id === id)) complete(id, run, 'stopped');
        });
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [active, selection, storageKey]);

  const update = useCallback(
    function update(
      change: (state: AssistantStore) => AssistantStore,
      requireSave = false,
      onApplied?: () => void,
      onRejected?: () => void,
    ) {
      const apply = () => {
        const saved = inMemoryOnly.current
          ? latest.current
          : (readAssistantStore(storageKey) ?? latest.current);
        const current =
          saved.activeId === selection.current ? saved : { ...saved, activeId: selection.current };
        const next = change(current);
        if (next === current) {
          onApplied?.();
          return;
        }
        if (writeAssistantStore(storageKey, next)) {
          inMemoryOnly.current = false;
          if (!disposed.current) setNotice('');
        } else {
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
        if (!disposed.current) {
          selection.current = next.activeId;
          setStore(next);
        }
        onApplied?.();
      };
      if (navigator.locks) {
        void navigator.locks.request(storageKey, apply).catch(() => {
          onRejected?.();
          if (!disposed.current) setNotice('暂时无法保存，请重试。');
        });
      } else apply();
    },
    [selection, storageKey],
  );

  function showHistory() {
    composer.current?.blur();
    setHistoryOpen(true);
  }

  function select(id: string | null) {
    composer.current?.blur();
    setOpenedOperation(null);
    setOpenedMemory(null);
    if (id === null) setComposerEngaged(false);
    setSentMorph(null);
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
    if (!incomplete && run.result) retryFiles.current.delete(threadId);
    if (run.regenerating && incomplete && reply?.text && !reply.incomplete) {
      clearProgress();
      setNotice('重新生成未完成，已保留原回答');
      return;
    }
    if (reply) {
      const result: AssistantReply = incomplete
        ? {
            id: reply.id,
            at: new Date().toISOString(),
            role: 'assistant',
            text: run.text || reply.text,
            incomplete,
            failure,
          }
        : reply;
      update(
        (current) => {
          if (!run.result || incomplete) return finishAssistantReply(current, threadId, result);
          const agent = run.result;
          const thread = current.threads.find(({ id }) => id === threadId);
          if (!thread) return current;
          const operations = new Map(thread.operations?.map((op) => [op.id, op]));
          for (const { operation, expected } of agent.changes) {
            if (operations.get(operation.id)?.revision === expected)
              operations.set(operation.id, operation);
          }
          const next = finishAssistantReply(current, threadId, {
            ...result,
            operationIds: agent.presented.filter((id) => operations.has(id)),
          });
          return {
            ...next,
            threads: next.threads.map((entry) =>
              entry.id === threadId
                ? { ...entry, memory: agent.memory, operations: [...operations.values()] }
                : entry,
            ),
          };
        },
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
    memory?: AssistantMemory,
    operations?: MobileOperation[],
    files: MobileAttachment[] = [],
    prompt = '',
  ) {
    const controller = new AbortController();
    const citations=new Set<string>()
    run.controller = controller;
    const current = () => runs.current.get(threadId) === run;
    const scheduleProgress = () => {
      if (run.timer !== undefined) return;
      run.timer = window.setTimeout(() => {
        run.timer = undefined;
        if (current())
          setProgress((value) => ({
            ...value,
            [run.id]: {
              phase: run.text ? 'output' : 'waiting',
              text: run.text,
              thinking: !run.text && run.thinkingActive,
              label: value[run.id]?.label,
            },
          }));
      }, 45);
    };
    const onDelta = (delta: string) => {
      if (!current()) return;
      run.text += delta;
      run.thinkingActive = false;
      scheduleProgress();
    };
    const onReasoningDelta = () => {
      if (!current() || run.thinkingActive) return;
      run.thinkingActive = true;
      setProgress((value) => ({
        ...value,
        [run.id]: {
          phase: 'waiting',
          text: '',
          thinking: true,
          label: '正在深度思考…',
        },
      }));
    };
    async function respond() {
      function stage(label: string) {
        if (current())
          setProgress((v) => ({ ...v, [run.id]: { phase: 'waiting', text: '', label } }));
      }
      const history: DeepSeekMessage[] = files.length
        ? [
            ...context.slice(0, -1),
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt || '请查看我添加的附件。' },
                ...(await prepareAttachments(files, settings, controller.signal, stage)),
              ],
            },
          ]
        : context;
      if (files.length) stage('正在等待 DeepSeek 分析附件…');
      const saved:Profile=temporary?{auto:false,items:[]}:readProfile(profileKey)
      const relevant=relevantProfile(saved.items.filter(t=>(describe(saved,t).expires??'9999-12-31')>=memoryToday()),prompt);
      let remembered = false;
      const excludedEntries = (workspace.data?.schedules ?? []).flatMap((s) => {
        const m = marks[scheduleSlot(s)];
        return m === 'skip' || m === 'cancel' ? [[s.id, m] as const] : [];
      });
      return runAssistantAgent({
        profile: relevant,
        onCite:(facts)=>{
          if(temporary)return
          facts.forEach(t=>citations.add(t))
          if(!current())return
          const latest=readProfile(profileKey)
          saveProfile({...latest,meta:latest.items.map(t=>facts.includes(t)?{...describe(latest,t),used:new Date().toISOString()}:describe(latest,t))})
        },
        sentAt:run.sentAt,
        uid: accountId ?? '',
        reminderMarks: marks,
        excluded: excludedEntries.map(([id]) => id),
        excludedMarks: Object.fromEntries(excludedEntries),
        allowMemoryProposals: saved.auto && !files.length,
        thinking: thinkingEnabled,
        remember:
          saved.auto && !files.length
            ? (text) => {
                if (!current() || remembered || !canRemember(text, prompt ?? '')) return false;
                const prefs = readProfile(profileKey);
                if (!prefs.auto)
                  return false;
                if(memoryConflict(prefs.items,text))return false;const next=addFact(prefs,text);if(next===prefs)return false;remembered = saveProfile(next);
                if (remembered) setNotice('已加入长期记忆，可在右上角管理');
                return remembered;
              }
            : undefined,
        session: settings,
        history,
        workspace,
        memory,
        operations,
        signal: controller.signal,
        onDelta,
        onReasoningDelta: thinkingEnabled ? onReasoningDelta : undefined,
        onTool: (label) => {
          if (!current()) return;
          clearTimeout(run.timer);
          run.timer = undefined;
          run.text = '';
          run.thinkingActive = false;
          setProgress((value) => ({
            ...value,
            [run.id]: {
              phase: 'waiting',
              text: '',
              thinking: false,
              label,
            },
          }));
        },
      });
    }
    void respond().then(
      (result) => {
        if (!current() || !run.reply) return;
        run.result = result;
        run.reply = {
          id: run.reply.id,
          at: new Date().toISOString(),
          role: 'assistant',
          text: result.text,
          ...(result.focusDrafts?.length?{focusDrafts:result.focusDrafts}:{}),
          ...(citations.size?{citations:[...citations]}:{}),
          ...(result.memoryProposals?.length ? { memoryProposals: result.memoryProposals } : {}),
          workspaceContext: canReadWorkspace || undefined,
        };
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

  const departingReply = useRef<HTMLElement | null>(null);
  async function retryReply(index?: number, article?: HTMLElement | null) {
    if (
      !active ||
      !deepSeek ||
      !session ||
      document.hidden ||
      starting.current ||
      runs.current.has(session.id)
    )
      return;
    const position = index ?? session.messages.length - 1;
    const reply = session.messages[position];
    const prompt = session.messages[position - 1];
    if (
      reply?.role !== 'assistant' ||
      (index === undefined && !reply.incomplete) ||
      prompt?.role !== 'user'
    )
      return;
    const saved = retryFiles.current.get(session.id);
    const files =
      filesByMessage.current.get(prompt.id) ?? (saved?.reply === reply.id ? saved.items : []);
    if (prompt.attachments?.length && !files.length) {
      setNotice('请重新添加附件后发送。');
      return;
    }
    if (deepSeek.model !== 'deepseek-flash' && files.some(needsFlash)) {
      setNotice('图片和 Office、PDF 文档需要 DeepSeek Flash。');
      return;
    }

    if (departingReply.current) return;
    if (article && !calendarMotionReduced()) {
      departingReply.current = article;
      const exit = article.animate(
        [
          { opacity: 1, transform: 'none', filter: 'blur(0)' },
          { opacity: 0, transform: 'translateY(8px) scale(.96)', filter: 'blur(6px)' },
        ],
        {
          duration: 320,
          easing:
            getComputedStyle(article).getPropertyValue('--ease-ios-standard').trim() || 'ease',
          fill: 'forwards',
        },
      );
      try {
        await exit.finished;
      } catch {
        return;
      } finally {
        departingReply.current = null;
        exit.cancel();
      }
      if (
        !article.isConnected ||
        disposed.current ||
        document.hidden ||
        runs.current.has(session.id) ||
        !readingArea.current?.contains(article)
      )
        return;
    }
    if (article) {
      article.animate(
        [
          { opacity: 0, transform: 'translateY(6px) scale(.97)', filter: 'blur(5px)' },
          { opacity: 1, transform: 'none', filter: 'blur(0)' },
        ],
        {
          duration: calendarMotionReduced() ? 0 : 420,
          easing:
            getComputedStyle(article).getPropertyValue('--ease-ios-decel').trim() || 'ease-out',
        },
      );
    }
    const before = { ...session, messages: session.messages.slice(0, position - 1) };
    const run: AssistantRun = {sentAt:prompt.at, id: reply.id, text: '', thinkingActive: false, reply, regenerating: index !== undefined };
    runs.current.set(session.id, run);
    setNotice('');
    setProgress((state) => ({
      ...state,
      [reply.id]: { phase: 'waiting', text: '', label: files.length ? '正在准备附件…' : undefined },
    }));
    streamReply(
      session.id,
      run,
      deepSeek,
      deepSeekContext(before, prompt.text, canReadWorkspace),
      session.memory,
      session.operations,
      files,
      prompt.text,
    );
  }

  function addFiles(input: HTMLInputElement, kind: AttachmentKind, close: () => void) {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    try {
      if (attachments.length + files.length > attachmentLimit)
        throw new Error('每条消息最多添加 4 个附件。');
      const next = files.map((file) => stageAttachment(file, kind));
      setAttachmentDrafts((state) => ({
        ...state,
        [draftKey]: [...(state[draftKey] ?? []), ...next],
      }));
      setNotice('');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '无法添加附件。');
    }
    close();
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
          retryFiles.current.delete(id);
          void deleteAssistantThreadMedia(id);
          store.threads
            .find((t) => t.id === id)
            ?.messages.forEach((m) => filesByMessage.current.delete(m.id));
          setAttachmentDrafts((current) => {
            const next = { ...current };
            delete next[id];
            return next;
          });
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

  function send(text: string, fromComposer = false) {
    const value = text.trim();
    const files = fromComposer ? attachments : [];
    if (!active || document.hidden || (!value && !files.length) || starting.current || restoringKey)
      return;
    if (value.length > 12_000) {
      setNotice('消息过长，请分段发送。');
      return;
    }
    if (!deepSeek) {
      setNotice('请先在「AI 模型与 API」中启用 DeepSeek。');
      return;
    }
    if (deepSeek.model !== 'deepseek-flash' && files.some(needsFlash)) {
      setNotice('图片和 Office、PDF 文档需要 DeepSeek Flash。请先切换模型。');
      return;
    }
    const threadId = session?.id ?? crypto.randomUUID();
    if (runs.current.has(threadId)) return;
    const run: AssistantRun = {
      sentAt: new Date().toISOString(),
      id: crypto.randomUUID(),
      text: '',
      thinkingActive: false,
    };
    const attachmentMeta: AttachmentMeta[] | undefined = files.length
      ? files.map(({ file, kind }) => ({
          name: file.name,
          kind,
          ...(kind === 'image' ? { mediaKey: crypto.randomUUID() } : {}),
        }))
      : undefined;
    const origin =
      fromComposer && (value || files.length) ? captureSendOrigin(composer.current) : null;
    runs.current.set(threadId, run);
    starting.current = threadId;
    setAnimatedReply(run.id);
    setHistoryOpen(false);
    let context: DeepSeekMessage[] = [];
    let prior: AssistantStore['threads'][number] | undefined;
    let userId: string | undefined;
    update(
      (current) => {
        if (runs.current.get(threadId) !== run) return current;
        const previous = current.threads.find(({ id }) => id === threadId);
        if (session && !previous) return current;
        prior = previous;
        context = deepSeekContext(previous, value, canReadWorkspace);
        const started = beginAssistantReply(
          current,
          threadId,
          run.id,
          value,
          files.length ? files.map(({ file }) => file.name) : undefined,
          attachmentMeta,
        );
        run.reply = started.reply;
        userId = started.userId;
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

        setDrafts((current) =>
          fromComposer && current[draftKey] === draft ? { ...current, [draftKey]: '' } : current,
        );
        if (files.length) {
          if (userId) {
            const map = filesByMessage.current;
            map.set(userId, files);
            while (map.size > 8) map.delete(map.keys().next().value!);
          }
          if (attachmentMeta) {
            files.forEach((item, index) => {
              const key = attachmentMeta[index]?.mediaKey;
              if (item.kind === 'image' && key) {
                void saveAssistantImage(key, threadId, item.file.name, item.file);
              }
            });
          }
          retryFiles.current.set(threadId, { reply: run.id, items: files });
          setAttachmentDrafts((current) => ({ ...current, [draftKey]: [] }));
        } else retryFiles.current.delete(threadId);
        readingArea.current?.dispatchEvent(new Event(assistantFollowLatestEvent));
        sharedMessage.current = origin ? userId : undefined;
        setSentMorph(origin && userId ? { id: userId, reply: run.id, origin } : null);
        setProgress((current) => ({
          ...current,
          [run.id]: {
            phase: 'waiting',
            text: '',
            label: files.length ? '正在准备附件…' : undefined,
          },
        }));
        streamReply(
          threadId,
          run,
          deepSeek,
          context,
          prior?.memory,
          prior?.operations,
          files,
          value,
        );
      },
      () => {
        if (runs.current.get(threadId) !== run) return;
        complete(threadId, run);

        setDrafts((current) => ({ ...current, [draftKey]: current[draftKey] || value }));
      },
    );
  }

  function messageActions(message: AssistantMessage, index: number) {
    if (!session) return null;
    const user = message.role === 'user';
    const sourceIndex = user ? index : index - 1;
    const source = session.messages[sourceIndex];
    const files = source ? (filesByMessage.current.get(source.id) ?? []) : [];
    const usable = source?.role === 'user' && (!source.attachments?.length || files.length > 0);
    return (
      <>
      {!user&&!activeRun&&index===session.messages.length-1&&session.memory?.options?.length&&<div className="ai-clarify">{session.memory.options.map(option=><button key={option} disabled={!!activeRun} onClick={()=>send(option)}>{option.match(/选择 (\d\d:\d\d)/)?.[1]??option}</button>)}</div>}
      {message.role==='assistant'&&message.citations?.length?<details className="memory-citations"><summary>引用了 {message.citations.length} 条记忆</summary>{message.citations.map(t=><p key={t}>{t}</p>)}</details>:null}
      <div className="ai-msg-tools">
        {message.text && (
          <button
            aria-label={user ? '复制消息' : '复制回答'}
            title="复制"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(message.text);
                copy(message.id);
              } catch {
                setNotice('无法访问剪贴板，请长按文字复制');
              }
            }}
          >
            {copied === message.id ? <OneStrokeCheck durationScale={0.75} /> : <Copy />}
          </button>
        )}
        {user ? (
          <button
            aria-label="编辑重发"
            disabled={!!activeRun}
            onClick={() => {
              const replace=()=>{
              setDrafts((v) => ({ ...v, [draftKey]: message.text }));
              setAttachmentDrafts((v) => ({ ...v, [draftKey]: files }));
              if (!usable) setNotice('请重新添加原附件后再发送');
              if (composer.current) focusAssistantComposer(composer.current);
              };
              if(draft||attachments.length) askReplace(()=>replace);else replace();
            }}
          >
            <Pencil />
          </button>
        ) : (
          <button
            aria-label="重新生成"
            disabled={!!activeRun}
            onClick={(event) => {
              if (!deepSeek) {
                setNotice('请先在「AI 模型与 API」中启用 DeepSeek。');
                return;
              }
              void retryReply(index, event.currentTarget.closest('article'));
            }}
          >
            <RotateCcw />
          </button>
        )}
        {!user && <time dateTime={message.at}>{timestamps.format(new Date(message.at))}</time>}
      </div></>
    );
  }
  const toolsByMessage = useMemo(
    () => session?.messages.map(messageActions),
    [
      session,
      activeRun,
      active,
      deepSeek,
      copied,
      draft,
      attachmentDrafts,
      restoringKey,
      workspace,
    ],
  );

  useEffect(() => {
    if (!planning || !active || restoringKey || session) return;
    const timer = setTimeout(() => {
      if (document.hidden) return;
      if (!deepSeek) {
        setNotice('请先设置模型，再发送规划请求');
        return;
      }
      send(planning, true);
      setPlanning('');
    }, 800);
    return () => clearTimeout(timer);
  }, [active, planning, restoringKey, deepSeek?.key, deepSeek?.model, session?.id]);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (planning) {
      cache.plan = '';
      setPlanning('');
    }
    if (activeRun && session) complete(session.id, activeRun, 'stopped');
    else if (!composing.current) send(draft, true);
  }

  function persistOperation(threadId: string, before: MobileOperation, next: MobileOperation) {
    return new Promise<void>((resolve, reject) => {
      let accepted = false;
      update(
        (current) => {
          const thread = current.threads.find(({ id }) => id === threadId);
          const saved = thread?.operations?.find(({ id }) => id === before.id);
          if (!saved || saved.revision !== before.revision || saved.state !== before.state)
            return current;
          accepted = true;
          return {
            ...current,
            threads: current.threads.map((entry) =>
              entry === thread
                ? {
                    ...entry,
                    operations: entry.operations?.map((op) => (op.id === before.id ? next : op)),
                  }
                : entry,
            ),
          };
        },
        true,
        () => (accepted ? resolve() : reject(new Error('操作已变化，请重新核对。'))),
        () => reject(new Error('无法在本机保留操作状态，请重试。')),
      );
    });
  }

  async function confirmOperation(threadId: string, op: MobileOperation) {
    if (!workspace.commit || op.state !== 'pending' || !active)
      throw new Error('请登录并联网后确认。');
    const changes = operationChanges(op.items);
    const submitting: MobileOperation = {
      ...op,
      state: 'submitting',
      revision: op.revision + 1,
      note: undefined,
    };
    await persistOperation(threadId, op, submitting);
    try {
      await workspace.commit(changes, { submission: op.submission, revision: op.base });
    } catch (error) {
      const conflict = error instanceof WorkspacePublishConflict;
      const uncertain =
        error instanceof WorkspacePublishUnconfirmed ||
        error instanceof TypeError ||
        error instanceof DOMException;
      await persistOperation(threadId, submitting, {
        ...submitting,
        state: conflict ? 'conflict' : uncertain ? 'uncertain' : 'pending',
        note: conflict
          ? '工作台已变化，请生成新的预览后再确认。'
          : uncertain
            ? '暂未收到保存回执，可核对云端状态。'
            : error instanceof Error
              ? error.message
              : '暂时无法保存。',
      });
      throw error;
    }
    await persistOperation(threadId, submitting, {
      ...submitting,
      state: 'applied',
      note: '云端已确认保存。',
    });
  }

  async function verifyOperation(threadId: string, op: MobileOperation) {
    if (!workspace.inspect) throw new Error('请联网后核对保存状态。');
    const receipt = await workspace.inspect(AbortSignal.timeout(15000));
    if (receipt.writeId !== op.submission) throw new Error('尚未找到这笔操作的回执，未重新提交。');
    await persistOperation(threadId, op, {
      ...op,
      state: 'applied',
      revision: op.revision + 1,
      note: '云端已确认保存。',
    });
  }

  async function reviseOperation(
    threadId: string,
    op: MobileOperation,
    actions: OperationAction[],
  ) {
    const snapshot =
      op.base !== null && workspace.inspect
        ? await workspace.inspect(AbortSignal.timeout(15000))
        : null;
    if (op.base !== null && !snapshot) throw new Error('请联网后更新工作台预览。');
    await persistOperation(threadId, op, prepareOperation(snapshot, op.title, actions, op));
  }

  function respondMemoryProposal(
    threadId: string,
    messageId: string,
    proposalId: string,
    accept: boolean,
  ): Promise<void> {
    if(accept){
      const proposed=activeMemoryProposal?.proposal.text
      const currentFacts=readProfile(profileKey).items
      if(proposed&&currentFacts.some(t=>memoryKey(t)===memoryKey(proposed)))return Promise.reject(Error('已存在相同记忆，无需重复添加'))
      if(currentFacts.length>=24)return Promise.reject(Error('记忆已满，请先整理长期记忆'))
      const clash=proposed&&memoryConflict(currentFacts,proposed)
      if(clash){setNotice('与已有记忆「'+clash+'」可能冲突，请在长期记忆中修改');return Promise.reject(Error('与「'+clash+'」可能冲突，请到长期记忆中核对后修改'))}
    }
    let acceptedText = '';
    let acceptedCategory: MemoryProposal['category'] | undefined;
    return new Promise((resolve, reject) => {
      update(
        (current) => ({
          ...current,
          threads: current.threads.map((thread) =>
            thread.id !== threadId
              ? thread
              : {
                  ...thread,
                  messages: thread.messages.map((msg) => {
                    if (msg.id !== messageId || msg.role !== 'assistant' || !msg.memoryProposals)
                      return msg;
                    return {
                      ...msg,
                      memoryProposals: msg.memoryProposals.map((item) => {
                        if (item.id !== proposalId) return item;
                        if (accept) {
                          acceptedText = item.text;
                          acceptedCategory = item.category;
                        }
                        return { ...item, status: accept ? 'accepted' : 'dismissed' };
                      }),
                    };
                  }),
                },
          ),
        }),
        true,
        () => {
          if (accept && acceptedText) {
            const prefs = readProfile(profileKey);
            const next = addFact(prefs, acceptedText, acceptedCategory);
            if (next !== prefs && saveProfile(next)) {
              setNotice('已加入长期记忆，可在右上角管理');
            }
          }
          resolve();
        },
        () => reject(new Error('无法保存记忆状态，请重试。')),
      );
    });
  }

  const toolbar = (
    <>
      <div className="assistant-toolbar-title">
        <h1>AI 助手</h1>
        <label className="assistant-model-picker">
          <span aria-hidden="true">
            <span className="assistant-model-provider">DeepSeek </span>
            {deepSeekModelLabel(model).replace('DeepSeek ', '')}
          </span>
          <ChevronDown aria-hidden="true" />
          <PlatformSelect
            overlay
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
          </PlatformSelect>
        </label>
        <button
          type="button"
          className="assistant-thinking-toggle"
          aria-pressed={thinkingEnabled}
          aria-label={thinkingEnabled ? '关闭深度思考' : '开启深度思考'}
          onClick={() => setThinkingEnabled((prev) => !prev)}
        >
          <Lightbulb aria-hidden="true" />
          <span>深度思考</span>
        </button>
      </div>
      <div className="assistant-toolbar-actions">
        <button
          type="button"
          className="assistant-icon-button"
          aria-label="搜索对话"
          onClick={() => openLibrary('search')}
        >
          <Search />
        </button>
        <button
          type="button"
          className="assistant-icon-button"
          aria-label="长期记忆"
          onClick={() => {
            location.hash = '#/assistant/memory';
          }}
        >
          <Brain />
        </button>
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
        <div
          className="assistant-reading-viewport"
          data-conversation={Boolean(session) || undefined}
        >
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
                      rawFiles={filesByMessage.current.get(message.id)}
                      actions={message.role==='assistant'&&message.focusDrafts?.length?<>{toolsByMessage?.[index]}{message.focusDrafts.map(d=><AssistantFocus key={d.id} draft={d} uid={accountId} data={workspace.allData??workspace.data??undefined}/>)}</>:toolsByMessage?.[index]}
                      animate={
                        animatedReply !== null &&
                        sharedMessage.current !== message.id &&
                        (message.id === animatedReply ||
                          session.messages[index + 1]?.id === animatedReply)
                      }
                      progress={progress[message.id]}
                      morphing={sentMorph?.id === message.id}
                      holdReply={sentMorph?.reply === message.id}
                      onContinue={deepSeek&&!activeRun&&index===session.messages.length-1&&message.role==="assistant"&&message.incomplete&&message.text.trim()?()=>send("请从刚才中断处继续生成，不重复上文和已有操作。"):undefined}
                      onRetry={
                        deepSeek &&
                        !activeRun &&
                        index === session.messages.length - 1 &&
                        message.role === 'assistant' &&
                        (message.incomplete === 'interrupted' ||
                          (message.incomplete === 'failed' &&
                            ['interrupted', 'offline', 'timeout', 'unavailable'].includes(
                              message.failure ?? '',
                            )))
                          ? () => void retryReply()
                          : undefined
                      }
                      cards={cardsByMessage.get(message.id)}
                      openCard={openCard}
                      openMemoryProposal={
                        message.role === 'assistant' && message.memoryProposals?.length
                          ? (proposalId) => {
                              composer.current?.blur();
                              setOpenedMemory({ messageId: message.id, proposalId });
                            }
                          : undefined
                      }
                    />
                  ))}
                </div>
              ) : (
                <div className="assistant-welcome">
                  <div className="assistant-welcome-copy">
                    <div className="assistant-orb-welcome" aria-hidden="true" />
                    <div className="assistant-welcome-labels">
                      <h2>
                        <GradientText>今天，想安排些什么？</GradientText>
                      </h2>
                      <p>拆解复杂项目 · 规划全天日程 · 整理待办事务</p>
                    </div>
                  </div>
                  <AssistantSuggestions onChoose={send} canReadWorkspace={canReadWorkspace} />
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
        {attachments.length > 0 && (
          <ul className="assistant-attachment-drafts" aria-label="待发送附件">
            {attachments.map((item) => (
              <li key={item.id} data-image-only={item.kind === 'image' || undefined}>
                <FileChip item={item} hideImageName />
                <button
                  type="button"
                  className="assistant-draft-remove"
                  aria-label={`移除 ${item.file.name}`}
                  onClick={() =>
                    setAttachmentDrafts((state) => ({
                      ...state,
                      [draftKey]: (state[draftKey] ?? []).filter((entry) => entry.id !== item.id),
                    }))
                  }
                >
                  <X aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {(notice||inMemoryOnly.current) && (
          <p className="assistant-notice" role="status">
            {notice||'本次对话尚未保存。'}
            {inMemoryOnly.current&&<button type="button" style={{color:'inherit',textDecoration:'underline'}} onClick={()=>{
              const a=document.createElement('a')
              const url=URL.createObjectURL(new Blob([buildAssistantBackup(storageKey,profileKey,latest.current)],{type:'application/json'}))
              a.href=url;a.download='workbench-ai-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
            }}>导出完整备份</button>}
          </p>
        )}
        {!deepSeek && !restoringKey && (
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
          <button
            className="assistant-attach"
            type="button"
            aria-label="添加附件"
            aria-haspopup="dialog"
            disabled={Boolean(activeRun)}
            onClick={() => {
              composer.current?.blur();
              setAttachmentMenu(true);
            }}
          >
            <Plus aria-hidden="true" />
          </button>
          <div className="assistant-input" data-draft={draft}>
            {!session && (
              <span
                className="assistant-placeholder"
                data-hidden={!showInspiration || undefined}
                data-typed={Boolean(draft) || undefined}
                aria-hidden="true"
              >
                <TextType texts={composerPlaceholders} active={active && showInspiration} />
              </span>
            )}
            <textarea
              aria-label="输入消息"
              autoComplete="off"
              enterKeyHint="send"
              ref={composer}
              rows={1}
              maxLength={12_000}
              placeholder=""
              value={draft}
              onFocus={() => setComposerEngaged(true)}
              onChange={(event) => {
                const text = event.target.value;
                if (planning) {
                  cache.plan = '';
                  setPlanning('');
                }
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
                if (planning) setPlanning('');
                send(draft, true);
              }}
            />
          </div>
          <button
            className="assistant-send"
            type="submit"
            aria-label={activeRun ? '停止生成' : '发送消息'}
            data-stopping={Boolean(activeRun) || undefined}
            data-ready={Boolean(!activeRun && (draft.trim() || attachments.length)) || undefined}
            disabled={restoringKey || (!activeRun && !draft.trim() && !attachments.length)}
            onPointerDown={(event) => {
              if (document.activeElement === composer.current) event.preventDefault();
            }}
          >
            {activeRun ? (
              <Square aria-hidden="true" />
            ) : (
              <Send className="assistant-send-plane" strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </form>
      </div>

      {active && attachmentMenu && (
        <MobileSheet
          title="添加附件"
          kind="assistant-attach"
          subtitle={null}
          onDismiss={() => setAttachmentMenu(false)}
          swipeToClose
        >
          {(close) => (
            <div className="assistant-attach-sheet">
              <input
                ref={imagePicker}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(event) => addFiles(event.currentTarget, 'image', close)}
              />
              <input
                ref={filePicker}
                type="file"
                accept={acceptedFiles}
                multiple
                hidden
                onChange={(event) => addFiles(event.currentTarget, 'file', close)}
              />
              <div className="assistant-attach-grid">
                <button
                  type="button"
                  className="assistant-attach-tile"
                  onClick={() => imagePicker.current?.click()}
                >
                  <span className="assistant-attach-tile-icon" aria-hidden="true">
                    <ImagePlus size={22} strokeWidth={1.9} />
                  </span>
                  <strong>添加图片</strong>
                  <small>从相册选取或拍照</small>
                </button>
                <button
                  type="button"
                  className="assistant-attach-tile"
                  onClick={() => filePicker.current?.click()}
                >
                  <span className="assistant-attach-tile-icon" aria-hidden="true">
                    <FileText size={22} strokeWidth={1.9} />
                  </span>
                  <strong>添加文件</strong>
                  <small>PDF · Word · 文本等</small>
                </button>
              </div>
              <p className="assistant-attach-hint">
                单次最多附加 {attachmentLimit} 个附件，支持图片与常用文档
              </p>
            </div>
          )}
        </MobileSheet>
      )}

      {active && session && operation && (
        <AssistantOperationDetails
          key={operation.id}
          operation={operation}
          data={workspace.data}
          onClose={() => setOpenedOperation(null)}
          onConfirm={() => confirmOperation(session.id, operation)}
          onVerify={() => verifyOperation(session.id, operation)}
          onChange={(actions) => reviseOperation(session.id, operation, actions)}
          onCancel={() =>
            persistOperation(session.id, operation, {
              ...operation,
              state: 'cancelled',
              revision: operation.revision + 1,
            })
          }
        />
      )}

      {active && session && activeMemoryProposal && (
        <AssistantMemoryDetails
          key={activeMemoryProposal.proposal.id}
          proposal={activeMemoryProposal.proposal}
          onClose={() => setOpenedMemory(null)}
          onAccept={() =>
            respondMemoryProposal(
              session.id,
              activeMemoryProposal.messageId,
              activeMemoryProposal.proposal.id,
              true,
            )
          }
          onReject={() =>
            respondMemoryProposal(
              session.id,
              activeMemoryProposal.messageId,
              activeMemoryProposal.proposal.id,
              false,
            )
          }
        />
      )}

      {active && library && (
        <AssistantLibrary
          header={header}
          threads={store.threads}
          jump={(thread, id, match) => {
            select(thread);
            seek({ thread, id, match });
          }}
          close={() => openLibrary(null)}
        />
      )}
      {active && replaceDraft && <AssistantDeleteDialog headingText="替换当前输入的草稿？" title="编辑重发" description="当前文字和附件将被原消息替换。" confirmText="替换" onSettled={ok=>{askReplace(null);if(ok)replaceDraft()}}/>}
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
              onRename={(id,title)=>new Promise<void>((resolve,reject)=>update(current=>({
                ...current,threads:current.threads.map(t=>t.id===id?{...t,title}:t)
              }),true,resolve,()=>reject(Error('保存失败，请检查本机存储空间'))))}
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
