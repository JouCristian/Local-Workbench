import { useState, useMemo, useEffect, useRef } from 'react';
import { Plus, Trash2, Search, Pencil, Check } from 'lucide-react';
import type { Profile } from './assistant-profile';
import type { AssistantThread } from './assistant-conversations';
import { MobileSheet } from './MobileSheet';
import { IosSwitch } from './IosSwitch';

export function AssistantLibrary({
  mode,
  threads,
  profile,
  save,
  jump,
  close,
}: {
  mode: 'memory' | 'search';
  threads: AssistantThread[];
  profile: Profile;
  save: (p: Profile) => boolean;
  jump: (thread: string, id: string) => void;
  close: () => void;
}) {
  const [query, type] = useState('');
  const [editing, edit] = useState(-1);
  const [error, report] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const search = mode === 'search';
  const term = query.trim().toLowerCase();
  const hits = useMemo(
    () =>
      !search || !term
        ? []
        : threads
            .flatMap((thread) =>
              thread.messages.flatMap((message) => {
                const text =
                  message.text +
                  (message.role === 'user' && message.attachments
                    ? ' ' + message.attachments.join(' ')
                    : '');
                const i = text.toLowerCase().indexOf(term);
                return i < 0
                  ? []
                  : [
                      {
                        thread: thread.id,
                        id: message.id,
                        title: thread.messages[0].text || '附件对话',
                        before: text.slice(Math.max(0, i - 22), i),
                        match: text.slice(i, i + term.length),
                        after: text.slice(i + term.length, i + term.length + 48),
                        at: message.at,
                      },
                    ];
              }),
            )
            .sort((a, b) => b.at.localeCompare(a.at)),
    [threads, term, search],
  );
  const persist = (next: Profile) => {
    if (!save(next)) {
      report('本机存储不可用，请检查可用空间');
      return;
    }
    report('');
    edit(-1);
    type('');
  };
  useEffect(() => {
    if (search) input.current?.focus({ preventScroll: true });
  }, [search]);
  return (
    <MobileSheet
      title={search ? '搜索对话' : '长期记忆'}
      subtitle={null}
      onDismiss={close}
      swipeToClose
      sizeKey={String(search ? (term ? hits.length : -1) : profile.items.length)}
    >
      {(dismiss) => (
        <div className="ai-library">
          {!search && (
            <>
              <div className="ai-library-toggle">
                自动记忆
                <IosSwitch
                  label="自动记忆"
                  checked={profile.auto}
                  onChange={(auto) => persist({ ...profile, auto })}
                />
              </div>
              <p>
                仅保存在本机当前账户。发消息时，以下内容会提供给
                DeepSeek。关闭自动记忆后不再自动新增。
              </p>
            </>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (search) return;
              const text = query.trim();
              if (text.length < 2 || profile.items.some((s, i) => s === text && i !== editing)) {
                report('请填写至少两个字，且不要重复');
                return;
              }
              if (editing < 0 && profile.items.length >= 24) {
                report('最多 24 条，请先整理已有记忆');
                return;
              }
              persist({
                ...profile,
                items:
                  editing < 0
                    ? [text, ...profile.items]
                    : profile.items.map((s, i) => (i === editing ? text : s)),
              });
            }}
          >
            {search && <Search />}
            <input
              ref={input}
              type={search ? 'search' : 'text'}
              maxLength={140}
              aria-label={search ? '搜索历史消息' : '记忆内容'}
              value={query}
              onChange={(e) => type(e.target.value)}
              placeholder={search ? '搜索历史消息' : '添加偏好或长期目标'}
            />
            {!search && (
              <button aria-label={editing < 0 ? '添加记忆' : '保存记忆'}>
                {editing < 0 ? <Plus /> : <Check />}
              </button>
            )}
          </form>
          {error && <p role="alert">{error}</p>}
          <div className="ai-results">
            {search
              ? term &&
                (!hits.length ? (
                  <p>没有匹配的消息</p>
                ) : (
                  hits.map((hit) => (
                    <button
                      className="ai-hit"
                      key={hit.id}
                      onClick={() => dismiss(() => jump(hit.thread, hit.id))}
                    >
                      <strong>{hit.title}</strong>
                      <span>
                        {hit.before}
                        <mark>{hit.match}</mark>
                        {hit.after}
                      </span>
                    </button>
                  ))
                ))
              : profile.items.map((text, i) => (
                  <div className="ai-fact" key={text}>
                    <span>{text}</span>
                    <button
                      aria-label="编辑记忆"
                      onClick={() => {
                        edit(i);
                        type(text);
                        input.current?.focus();
                      }}
                    >
                      <Pencil />
                    </button>
                    <button
                      aria-label="删除记忆"
                      onClick={() =>
                        persist({ ...profile, items: profile.items.filter((_, n) => i !== n) })
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>
                ))}
          </div>
        </div>
      )}
    </MobileSheet>
  );
}
