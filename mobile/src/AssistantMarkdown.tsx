import {
  createContext,
  memo,
  useContext,
  useMemo,
  useState,
  Children,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Copy } from 'lucide-react';
import { OneStrokeCheck } from './AuthFlow';
import { ReplyLinks, focusIndex, hasFocusLinkContext, pickFocusRecord, taskIndex } from './ReplyLinks';
import type { FocusRecord } from './focus-records';
import { localDate, addDays } from '../../src/domain/dates';

const DisplayOnly = createContext(false);
function Block({ children, table = false }: { children: ReactNode; table?: boolean }) {
  const [state, set] = useState('');
  return (
    <div className="reply-block">
      <button
        type="button"
        aria-label={table ? '复制表格' : '复制代码'}
        onClick={async (e) => {
          const el = e.currentTarget.nextElementSibling!;
          const text = table
            ? Array.from(el.querySelectorAll('tr'), (row) =>
                Array.from(row.cells, (c) => c.innerText).join('\t'),
              ).join('\n')
            : el.textContent || '';
          try {
            await navigator.clipboard.writeText(text);
            set('ok');
          } catch {
            set('复制失败');
          }
          setTimeout(() => set(''), 1600);
        }}
      >
        {state === 'ok' ? <OneStrokeCheck durationScale={0.75} /> : state || <Copy size={16} />}
      </button>
      {table ? (
        <div className="assistant-markdown-table">
          <table>{children}</table>
        </div>
      ) : (
        <pre tabIndex={0}>{children}</pre>
      )}
    </div>
  );
}
export default memo(function AssistantMarkdown({
  text,
  streaming,
  sentAt,
}: {
  sentAt?: string;
  text: string;
  streaming?: boolean;
}) {
  const links = useContext(ReplyLinks);
  const components = useMemo<Components>(() => {
    const tasks = streaming || !links ? null : taskIndex(links.tasks);
    const events = streaming || !links?.schedules ? null : taskIndex(links.schedules);
    const focuses = streaming || !links?.focusRecords ? null : focusIndex(links.focusRecords);
    function rich(children: ReactNode, surrounding = '') {
      if (streaming || !links) return children;
      return Children.map(children, (c) => {
        if (typeof c !== 'string') return c;
        const parts: ReactNode[] = [];
        let begin = 0;
        const linked = new Set<string>();
        const pattern =
          /(?:(今天|明天|后天|\d{4}-\d{2}-\d{2}|(?:\d{4}年)?\d{1,2}月\d{1,2}日)\s*)?([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)|今天|明天|后天|\d{4}-\d{2}-\d{2}|(?:\d{4}年)?\d{1,2}月\d{1,2}日/y;
        for (let i = 0; i < c.length; i++) {
          const matches = [...(tasks?.get(c[i]) ?? []), ...(events?.get(c[i]) ?? [])].filter((t) =>
            c.startsWith(t.name, i) &&
            !(/[a-z0-9]/i.test(t.name[0]) && /[a-z0-9]/i.test(c[i-1]||'')) &&
            !(/[a-z0-9]/i.test(t.name.slice(-1)) && /[a-z0-9]/i.test(c[i+t.name.length]||'')),
          );
          const focusMatches = (focuses?.get(c[i]) ?? []).filter((t) =>
            c.startsWith(t.name, i) &&
            !(/[a-z0-9]/i.test(t.name[0]) && /[a-z0-9]/i.test(c[i-1]||'')) &&
            !(/[a-z0-9]/i.test(t.name.slice(-1)) && /[a-z0-9]/i.test(c[i+t.name.length]||'')),
          );
          const allNames = [...matches, ...focusMatches].sort((a, b) => b.name.length - a.name.length);
          const name = allNames[0]?.name;
          const beforeText = c.slice(0, i);
          const fullContext = `${surrounding} ${c}`;
          const isFocusContext = Boolean(name) && hasFocusLinkContext(beforeText, fullContext);

          let matchedFocus: FocusRecord | undefined;
          if (name && (isFocusContext || (!matches.length && focusMatches.length))) {
            let fCandidates = focusMatches
              .filter((t) => t.name === name)
              .map((t) => t.item);
            if (!fCandidates.length && links.focusRecords?.length) {
              const relatedIds = new Set(
                matches.filter((t) => t.name === name).map((t) => t.item.id),
              );
              fCandidates = links.focusRecords.filter(
                (f) =>
                  (f.taskId && relatedIds.has(f.taskId)) ||
                  (f.scheduleId && relatedIds.has(f.scheduleId)),
              );
            }
            const literalFocus = fCandidates.filter(
              (f) => f.title === name || f.scheduleTitle === name,
            );
            if (literalFocus.length) fCandidates = literalFocus;
            matchedFocus = pickFocusRecord(fCandidates, fullContext);
          }

          if (name && isFocusContext) {
            if (
              matchedFocus &&
              links.focus &&
              !linked.has(`focus:${matchedFocus.id}`) &&
              !/(?:草稿|拟新增|拟创建|建议新建|尚未写入|示例)[^。！？\n]{0,48}$/.test(beforeText)
            ) {
              linked.add(`focus:${matchedFocus.id}`);
              const targetFocus = matchedFocus;
              parts.push(
                c.slice(begin, i),
                <button
                  key={i}
                  className="reply-link"
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => links.focus?.(targetFocus)}
                >
                  {name}
                </button>,
              );
              begin = i + name.length;
              i = begin - 1;
            } else {
              // Explicitly a focus record reference with no matching record: do NOT mislink to a Task!
              i += name.length - 1;
            }
            continue;
          }

          let same = matches.filter((t) => t.name === name).map((t) => t.item);
          const literal = same.filter(t=>t.title===name);
          if(literal.length) same=literal;
          if (name && same.length > 1) {
            const before = c.slice(0, i),
              after = c.slice(i + name.length);
            const nearby =
              after.match(/^\s*[：:]?\s*(\d{1,2}:\d{2})/)?.[1] ??
              before.match(/(\d{1,2}:\d{2})\s*的?$/)?.[1] ??
              surrounding.match(/\*\*\s*[：:]?\s*(\d{1,2}:\d{2})/)?.[1] ??
              surrounding.match(/(\d{1,2}:\d{2})\s*的?\*\*/)?.[1];
            const timed = same.filter((t) => 'start_time' in t && t.start_time === nearby);
            if (timed.length) same = timed;
            const dateHint =
              surrounding.match(/\d{4}-\d{2}-\d{2}/)?.[0] ??
              c.match(/\d{4}-\d{2}-\d{2}/)?.[0] ??
              undefined;
            const dated = same.filter((t) => 'date' in t && dateHint === t.date);
            if (dated.length) same = dated;
            const exact = same.filter((t) => t.title === name);
            if (exact.length) same = exact;
          }
          const task =
            same.length === 1
              ? same[0]
              : same.find(
                  (t) =>
                    'status' in t &&
                    same.every((o) => o === t || ('task_id' in o && o.task_id === t.id)),
                );
          if (
            name &&
            /(?:草稿|拟新增|拟创建|建议新建|尚未写入|示例)[^。！？\n]{0,48}$/.test(c.slice(0, i))
          ) {
            i += name.length - 1;
            continue;
          }
          if (name && !task && matchedFocus && links.focus) {
            if (!linked.has(`focus:${matchedFocus.id}`)) {
              linked.add(`focus:${matchedFocus.id}`);
              const targetFocus = matchedFocus;
              parts.push(
                c.slice(begin, i),
                <button
                  key={i}
                  className="reply-link"
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => links.focus?.(targetFocus)}
                >
                  {name}
                </button>,
              );
              begin = i + name.length;
              i = begin - 1;
            } else {
              i += name.length - 1;
            }
            continue;
          }
          if (name && !task) {
            i += name.length - 1;
            continue;
          }
          pattern.lastIndex = i;
          const hit = pattern.exec(c);
          if (!task) {
            if (!hit?.[1] || !hit[2] || /\d/.test(c[i - 1] ?? '')) continue;
            const context =
              c
                .slice(0, i)
                .split(/[。！？；\n]/)
                .pop() ?? '';
            if (
              /已读取|已安排|已完成|已取消|截止|查询|已有|过去|逾期|记录于/.test(context) ||
              !/(建议|可安排|可以安排|推荐|不妨|新建|可选时段|可预约|可以在|计划在)/.test(context)
            )
              continue;
          }
          if (task && linked.has(task.id)) {
            i += name!.length - 1;
            continue;
          }
          if (task) linked.add(task.id);
          const label = task ? name! : hit![0];
          const raw = hit?.[2] ? hit[1] : hit?.[0];
          const today = localDate(new Date());
          const cn = raw?.match(/^(?:(\d+)年)?(\d+)月(\d+)日$/);
          const day = cn
            ? (cn[1] || today.slice(0, 4)) +
              '-' +
              cn[2].padStart(2, '0') +
              '-' +
              cn[3].padStart(2, '0')
            : raw?.endsWith('天')
              ? addDays(today, ['今天', '明天', '后天'].indexOf(raw))
              : raw;
          if (
            !task &&
            day &&
            (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)
          )
            continue;
          const time = hit?.[2] ? hit[2].padStart(2, '0') + ':' + hit[3] : undefined;
          parts.push(
            c.slice(begin, i),
            <button
              key={i}
              className="reply-link"
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                task
                  ? 'status' in task || !('date' in task)
                    ? links.task(task as import('../../src/domain/model').Task)
                    : links.existing?.(task)
                  : links.schedule(day, time)
              }
            >
              {label}
            </button>,
          );
          begin = i + label.length;
          i = begin - 1;
        }
        return [...parts, c.slice(begin)];
      });
    }
    function Inline({ children, context = '' }: { children: ReactNode; context?: string }) {
      return <>{useContext(DisplayOnly) ? children : rich(children, context)}</>;
    }
    function StrongText({ children, context }: { children: ReactNode; context: string }) {
      return <>{useContext(DisplayOnly) ? children : rich(children, context)}</>;
    }
    function cell(children: ReactNode) {
      if (streaming || !links || typeof children !== 'string') return children;
      const explicit = children.trim().match(/^(?:查看|打开)(任务|日程)[：:]\s*(.+)$/);
      if (!explicit) return children;
      const [, kind, name] = explicit;
      const rows = (kind === '任务' ? links.tasks : (links.schedules ?? [])).filter(
        (t) => t.title === name,
      );
      if (rows.length !== 1) return children;
      const row = rows[0];
      return (
        <button
          type="button"
          className="reply-link"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => ('status' in row ? links.task(row) : links.existing?.(row))}
        >
          {children}
        </button>
      );
    }
    return {
      a: ({ href, children }) =>
        href && /^https?:\/\//i.test(href) ? (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        ) : (
          <span>{children}</span>
        ),
      img: ({ alt }) => <span>[图片：{alt || '附件'}]</span>,
      table: ({ children }) => (
        <DisplayOnly.Provider value={true}>
          <Block table>{children}</Block>
        </DisplayOnly.Provider>
      ),
      pre: ({ children }) => <Block>{children}</Block>,
      p: ({ children, node }) => (
        <p>
          <Inline
            context={text.slice(
              Math.max(0, (node?.position?.start.offset ?? 0) - 48),
              Math.min(text.length, (node?.position?.end.offset ?? 0) + 48),
            )}
          >
            {children}
          </Inline>
        </p>
      ),
      li: ({ children, node }) => (
        <li>
          <Inline
            context={text.slice(
              Math.max(0, (node?.position?.start.offset ?? 0) - 48),
              Math.min(text.length, (node?.position?.end.offset ?? 0) + 48),
            )}
          >
            {children}
          </Inline>
        </li>
      ),
      td: ({ children }) => <td>{cell(children)}</td>,
      strong: ({ children, node }) => (
        <strong>
          <StrongText
            context={text.slice(
              Math.max(0, (node?.position?.start.offset ?? 0) - 64),
              Math.min(text.length, (node?.position?.end.offset ?? 0) + 64),
            )}
          >
            {children}
          </StrongText>
        </strong>
      ),
    };
  }, [links, streaming, sentAt, streaming ? null : text]);
  return (
    <div className="assistant-markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
        {text
          .split(/(\x60{3}[\s\S]*?\x60{3}|\x60[^\x60\n]*\x60)/g)
          .map((part, i) =>
            i % 2
              ? part
              : part.replace(/\*\*([^*\n]+?[）)])\s*\*\*(?=[\u4e00-\u9fff])/g, '**$1** '),
          )
          .join('')}
      </ReactMarkdown>
    </div>
  );
});
