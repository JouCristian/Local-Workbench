import {
  memo,
  useLayoutEffect,
  useContext,
  useMemo,
  useRef,
  useState,
  Children,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Copy } from 'lucide-react';
import { OneStrokeCheck } from './AuthFlow';
import { ReplyLinks, taskIndex } from './ReplyLinks';
import { localDate, addDays } from '../../src/domain/dates';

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
        <div className="assistant-markdown-table" tabIndex={0}>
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
}: {
  text: string;
  streaming?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const links = useContext(ReplyLinks);
  const [sections, outline] = useState<{ title: string; node: HTMLElement }[]>([]);
  useLayoutEffect(() => {
    if (streaming || text.length < 600 || !root.current) return;
    const content = root.current;
    let nodes = Array.from(
      content.querySelectorAll<HTMLElement>(':scope > :is(h1,h2,h3,h4,h5,h6)'),
    );
    if (nodes.length < 2) {
      const blocks = Array.from(
        content.querySelectorAll<HTMLElement>(':scope > :is(p,ul,ol,blockquote,pre)'),
      );
      nodes = blocks.filter((_, i) => i % Math.ceil(blocks.length / 8) === 0);
    }
    outline(
      nodes
        .slice(0, 40)
        .map((node) => ({ node, title: (node.textContent ?? '').trim().slice(0, 36) })),
    );
  }, [text, streaming, links]);
  const components = useMemo<Components>(() => {
    const tasks = streaming || !links ? null : taskIndex(links.tasks);
    function rich(children: ReactNode) {
      if (streaming || !links) return children;
      return Children.map(children, (c) => {
        if (typeof c !== 'string') return c;
        const parts: ReactNode[] = [];
        let begin = 0;
        const pattern =
          /(?:(今天|明天|后天|\d{4}-\d{2}-\d{2}|(?:\d{4}年)?\d{1,2}月\d{1,2}日)\s*)?([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)|今天|明天|后天|\d{4}-\d{2}-\d{2}|(?:\d{4}年)?\d{1,2}月\d{1,2}日/y;
        for (let i = 0; i < c.length; i++) {
          const task = tasks?.get(c[i])?.find((t) => c.startsWith(t.title, i));
          pattern.lastIndex = i;
          const hit = pattern.exec(c);
          if (!task && !hit) continue;
          const label = task ? task.title : hit![0];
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
              onClick={() => (task ? links.task(task) : links.schedule(day, time))}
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
      table: ({ children }) => <Block table>{children}</Block>,
      pre: ({ children }) => <Block>{children}</Block>,
      p: ({ children }) => <p>{rich(children)}</p>,
      li: ({ children }) => <li>{rich(children)}</li>,
      td: ({ children }) => <td>{rich(children)}</td>,
      strong: ({ children }) => <strong>{rich(children)}</strong>,
    };
  }, [links, streaming]);
  return (
    <div ref={root} className="assistant-markdown">
      {!streaming && text.length >= 600 && sections.length >= 2 && (
        <details>
          <summary>回答目录</summary>
          {sections.map(({ node, title }, i) => (
            <button
              key={i}
              className="reply-link"
              style={{ display: 'block' }}
              onClick={() =>
                node.scrollIntoView({
                  block: 'center',
                  behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'instant'
                    : 'smooth',
                })
              }
            >
              {title}
            </button>
          ))}
        </details>
      )}
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
