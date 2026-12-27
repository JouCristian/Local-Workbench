import { memo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';
import type { Data } from '../../domain/model';
import type { FocusRecord } from '../../data/v2';
import { resolveQuotedEntity, type EntityLinkMatch } from '../../domain/v2-reply-links';

function CodeBlock({ children }: { children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="assistant-code">
      <button
        type="button"
        className="icon-button"
        aria-label={copied ? '已复制代码' : '复制代码'}
        onClick={async (e) => {
          const text = e.currentTarget.parentElement?.querySelector('pre')?.textContent ?? '';
          try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
      <pre>{children}</pre>
    </div>
  );
}

const matchTooltips: Record<EntityLinkMatch['kind'], string> = {
  focus: '打开专注记录详情',
  task: '打开任务详情',
  schedule: '打开日程/提醒详情',
  project: '打开项目详情',
};

/**
 * Render quoted entity names like 「计网复习」 as clickable workspace links ONLY when
 * they match an actual real FocusRecord/Task/Schedule/Project record in context
 * (never natural-language words like 今天/明天, and never opening a Task when AI refers to a FocusRecord!).
 */
function LinkifyQuotes({
  node,
  data,
  focusRecords,
  surroundingBefore,
  surroundingContext,
  onOpenEntity,
}: {
  node: ReactNode;
  data?: Data;
  focusRecords?: FocusRecord[];
  surroundingBefore?: string;
  surroundingContext?: string;
  onOpenEntity?: (match: EntityLinkMatch) => void;
}) {
  if (!onOpenEntity || !data || typeof node !== 'string' || !node.includes('「')) return <>{node}</>;
  const parts = node.split(/(「[^「」]{2,60}」)/g);
  let offset = 0;
  return (
    <>
      {parts.map((part, i) => {
        const start = offset;
        offset += part.length;
        if (part.startsWith('「') && part.endsWith('」')) {
          const inner = part.slice(1, -1);
          const beforeText = `${surroundingBefore ?? ''}${node.slice(0, start)}`;
          const clause = `${surroundingContext ?? ''} ${node}`;
          const match = resolveQuotedEntity(inner, data, {
            focusRecords,
            beforeText,
            context: clause,
          });
          if (match) {
            return (
              <button
                key={i}
                type="button"
                className="text-button"
                title={matchTooltips[match.kind]}
                style={{
                  display: 'inline',
                  padding: '0 3px',
                  minHeight: 0,
                  fontWeight: 500,
                  textDecoration: 'underline',
                  textUnderlineOffset: 2,
                }}
                onClick={() => onOpenEntity(match)}
              >
                {part}
              </button>
            );
          }
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

/** Raw HTML is never executed; remote images are links, avoiding automatic tracking. */
export const MarkdownMessage = memo(function MarkdownMessage({
  text,
  data,
  focusRecords,
  onOpenEntity,
}: {
  text: string;
  data?: Data;
  focusRecords?: FocusRecord[];
  onOpenEntity?: (match: EntityLinkMatch) => void;
}) {
  const wrapChildren = (
    children: ReactNode,
    surroundingBefore = '',
    surroundingContext = '',
  ): ReactNode => {
    if (!onOpenEntity || !data) return children;
    if (typeof children === 'string')
      return (
        <LinkifyQuotes
          node={children}
          data={data}
          focusRecords={focusRecords}
          surroundingBefore={surroundingBefore}
          surroundingContext={surroundingContext}
          onOpenEntity={onOpenEntity}
        />
      );
    if (Array.isArray(children)) {
      let running = surroundingBefore;
      return children.map((child, idx) => {
        if (typeof child === 'string') {
          const prev = running;
          running += child;
          return (
            <LinkifyQuotes
              key={idx}
              node={child}
              data={data}
              focusRecords={focusRecords}
              surroundingBefore={prev}
              surroundingContext={surroundingContext}
              onOpenEntity={onOpenEntity}
            />
          );
        }
        return child;
      });
    }
    return children;
  };

  const contextSlice = (node?: { position?: { start?: { offset?: number }; end?: { offset?: number } } }) => {
    const start = node?.position?.start?.offset ?? 0;
    const end = node?.position?.end?.offset ?? start;
    const before = text.slice(Math.max(0, start - 72), start).replace(/[*_`]/g, '');
    const around = text.slice(Math.max(0, start - 72), Math.min(text.length, end + 96)).replace(/[*_`]/g, '');
    return { before, around };
  };

  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      skipHtml
      components={{
        p: ({ children, node }) => {
          const { before, around } = contextSlice(node);
          return <p>{wrapChildren(children, before, around)}</p>;
        },
        li: ({ children, node }) => {
          const { before, around } = contextSlice(node);
          return <li>{wrapChildren(children, before, around)}</li>;
        },
        strong: ({ children, node }) => {
          const { before, around } = contextSlice(node);
          return <strong>{wrapChildren(children, before, around)}</strong>;
        },
        a: ({ children, href }) => (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        ),
        img: ({ alt }) => (
          <span className="assistant-image-reference">[图片：{alt || '附件'}]</span>
        ),
        pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
        table: ({ children }) => (
          <div className="assistant-markdown-table">
            <table>{children}</table>
          </div>
        ),
      }}
    >
      {text}
    </ReactMarkdown>
  );
});
