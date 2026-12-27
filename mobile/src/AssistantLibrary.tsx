import {localDate} from '../../src/domain/dates'
import { useMemoryViewport, useMemoryFocus } from './use-memory-viewport';
import { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { Trash2, Search, Pencil, X, Brain, Download, Upload } from 'lucide-react';
import { type Profile, memoryKey,memoryConflict,readProfile, describe, categories, type MemoryMeta } from './assistant-profile';
import {
  buildAssistantBackup,
  deepSeekHistoryKey,
  mergeAssistantBackup,
  type AssistantThread,
} from './assistant-conversations';
import { scopedDemoKey } from './demo-storage';
import { MobileSheet } from './MobileSheet';
import { IosSwitch } from './IosSwitch';
import { PlatformDateInput, PlatformSelect } from './IosPickers';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { calendarMotionReduced } from './use-calendar-pager';

export function AssistantLibrary({
  header,
  threads,
  jump,
  close,
}: {
  header: HTMLElement | null;
  threads: AssistantThread[];
  jump: (thread: string, id: string, match: string) => void;
  close: () => void;
}) {
  const [query, type] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const closing = useRef(false);
  const results = useRef<HTMLDivElement>(null);
  const term = query.trim().toLowerCase();
  const hits = useMemo(
    () =>
      !term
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
                        title: thread.title || thread.messages[0].text || '附件对话',
                        before: text.slice(Math.max(0, i - 22), i),
                        match: text.slice(i, i + term.length),
                        after: text.slice(i + term.length, i + term.length + 48),
                        at: message.at,
                      },
                    ];
              }),
            )
            .sort((a, b) => b.at.localeCompare(a.at)),
    [threads, term],
  );

  useLayoutEffect(() => {
    const el = dialog.current!;
    const position = () => {
      const vv = window.visualViewport;
      const pan = vv?.offsetTop ?? 0;
      const top = (header?.getBoundingClientRect().bottom ?? 54) + 10;
      const limit = pan + Math.min(innerHeight / 2, (vv?.height ?? innerHeight) - 12);
      el.style.top = top + 'px';
      el.style.setProperty('--ai-room', Math.max(60, limit - top) + 'px');
    };
    position();
    if (!el.open) el.showModal();
    input.current?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    if (header) observer.observe(header);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
      window.removeEventListener('resize', position);
      el.close();
    };
  }, [header]);
  useLayoutEffect(() => {
    const el = results.current!;
    el.scrollTop = 0;
    const rows = el.firstElementChild as HTMLElement;
    if (calendarMotionReduced()) {
      el.style.height = rows.offsetHeight + 'px';
      return;
    }
    el.style.height = rows.offsetHeight + 'px';
    const observer = new ResizeObserver(() => (el.style.height = rows.offsetHeight + 'px'));
    observer.observe(rows);
    return () => observer.disconnect();
  }, [term, hits]);
  function dismiss(hit?: (typeof hits)[number]) {
    if (closing.current) return;
    closing.current = true;
    input.current?.blur();
    const finish = () => {
      dialog.current?.close();
      close();
      if (hit) jump(hit.thread, hit.id, hit.match);
    };
    if (calendarMotionReduced()) {
      finish();
      return;
    }
    const el = dialog.current!;
    el.dataset.closing = 'true';
    el.animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateY(-18px) scale(.98)' },
      ],
      { duration: 280, easing: 'ease-in', fill: 'forwards' },
    ).onfinish = finish;
  }
  return (
    <dialog
      ref={dialog}
      aria-label="搜索对话"
      className="ai-library ai-search-top"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            input.current?.blur();
          }}
        >
          <Search />
          <input
            type="search"
            ref={input}
            placeholder="搜索历史消息"
            aria-label="搜索历史消息"
            value={query}
            maxLength={140}
            onChange={(e) => type(e.target.value)}
          />
          <button type="button" aria-label="关闭搜索" onClick={() => dismiss()}>
            <X />
          </button>
        </form>
        <div className="ai-results" ref={results}>
          <div>
            {term &&
              (!hits.length ? (
                <p>没有匹配的消息</p>
              ) : (
                hits.map((hit) => (
                  <button key={hit.id} className="ai-hit" onClick={() => dismiss(hit)}>
                    <strong>{hit.title}</strong>
                    <span>
                      {hit.before}
                      <mark>{hit.match}</mark>
                      {hit.after}
                    </span>
                  </button>
                ))
              ))}
          </div>
        </div>
      </div>
    </dialog>
  );
}

export function MemoryPage({
  accountId,
  adding,
  finish,
}: {
  accountId?: string;
  adding: boolean;
  finish: () => void;
}) {
  useMemoryViewport('memory');
  const list = useRef<HTMLDivElement>(null);
  const [retiring, retire] = useState<string | null>(null);
  const storageKey = scopedDemoKey(deepSeekHistoryKey, accountId);
  const key = storageKey + ':preferences';
  const [profile, set] = useState(() => readProfile(key));
  const [editing, edit] = useState<string | null>(null);
  const [deleting, remove] = useState<string | null>(null);
  const [error, report] = useState('');
  const [backupStatus, setBackupStatus] = useState('');
  const importInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === key) set(readProfile(key));
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key]);
  useLayoutEffect(() => {
    if (!retiring) return;
    const node = list.current?.querySelector<HTMLElement>('[data-retiring]');
    function finishExit() {
      retire(null);
      set(readProfile(key));
    }
    if (!node || calendarMotionReduced()) {
      finishExit();
      return;
    }
    const timing = getComputedStyle(node);
    const exit = node.animate(
      [
        { opacity: 1, filter: 'blur(0)', transform: 'none' },
        { opacity: 0, filter: 'blur(6px)', transform: 'translateY(9px) scale(.95)' },
      ],
      {
        duration: 360,
        easing: timing.getPropertyValue('--ease-ios-standard').trim() || 'ease',
        fill: 'forwards',
      },
    );
    const collapse = node.animate(
      [{ height: node.getBoundingClientRect().height + 'px' }, { height: '0px' }],
      {
        delay: 210,
        duration: 390,
        fill: 'both',
        easing: timing.getPropertyValue('--ease-ios-decel').trim() || 'ease-out',
      },
    );
    collapse.onfinish = finishExit;
    return () => {
      exit.cancel();
      collapse.cancel();
    };
  }, [retiring, key]);
  function persist(next: Profile, depart?: string) {
    try {
      localStorage.setItem(key, JSON.stringify(next));window.dispatchEvent(new CustomEvent('wb-ai-change',{detail:'memory'}))
      if (depart) retire(depart);
      else set(next);
      report('');
      return true;
    } catch {
      report('本机存储不可用，请检查可用空间');
      return false;
    }
  }
  return (
    <div className="ai-library ai-memory" ref={list} inert={!!retiring}>
      <div className="ai-library-toggle">
        自动记忆
        <IosSwitch
          label="自动记忆"
          checked={profile.auto}
          onChange={(auto) => persist({ ...profile, auto })}
        />
      </div>
      <p>
        {accountId?'记忆和历史对话随账户自动同步。':'演示数据仅保存在本机。'}发送消息时会向 DeepSeek 提供相关记忆。关闭自动记忆后不再自动新增。
      </p>
      <div className="ai-memory-count">
        已保存的记忆 <span>{profile.items.length} / 24</span>
      </div>
      <div className="ai-memory-list">
      {profile.items.length === 0 && (
        <div className="ai-memory-empty">
          <Brain />
          <p>还没有记忆，轻点右上角 ＋ 新增</p>
        </div>
      )}
      {profile.items.map((text) => (
        <div key={text} className="ai-memory-row" data-retiring={retiring === text || undefined}>
          <div className="ai-fact">
            <span>{text}<small style={{display:'block',fontSize:11,opacity:.65,marginTop:5}}>{memoryCaption(describe(profile,text))}</small></span>
            <button aria-label="编辑记忆" onClick={() => edit(text)}>
              <Pencil />
            </button>
            <button aria-label="删除记忆" onClick={() => remove(text)}>
              <Trash2 />
            </button>
          </div>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      </div>
      <div className="ai-memory-backup">
        <div className="ai-memory-count">
          持久性备份 <span>记忆与历史对话</span>
        </div>
        <div className="ai-memory-backup-actions">
          <button
            type="button"
            onClick={() => {
              try {
                const json = buildAssistantBackup(storageKey, key);
                const blob = new Blob([json], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `workbench-ai-backup-${new Date().toISOString().slice(0, 10)}.json`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                setBackupStatus('已导出本机长期记忆与对话备份（不含 API 密钥）');
                report('');
              } catch {
                report('导出备份失败，请重试');
              }
            }}
          >
            <Download size={16} aria-hidden="true" />
            导出备份
          </button>
          <button type="button" onClick={() => importInput.current?.click()}>
            <Upload size={16} aria-hidden="true" />
            导入恢复
          </button>
          <input
            ref={importInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (!file) return;
              try {
                const text = await file.text();
                const res = mergeAssistantBackup(storageKey, key, text);
                set(res.profile);
                setBackupStatus(
                  `已合并恢复：新增 ${res.memoriesAdded} 条记忆、${res.threadsAdded} 段对话`,
                );
                report('');
              } catch (err) {
                report(
                  err instanceof Error && err.message.includes('存储')
                    ? err.message
                    : '备份文件格式无效，请选择本应用导出的 JSON 备份。',
                );
              }
            }}
          />
        </div>
        <p>
          {backupStatus ||
            '包含当前账户的长期记忆与 AI 对话历史（不含 API 密钥），换设备或清理浏览器缓存前可随时导出留存。'}
        </p>
      </div>
      {(adding || editing !== null) && (
        <MobileSheet
          kind="memory-editor"
          title={editing ? '编辑记忆' : '新增记忆'}
          subtitle={null}
          onDismiss={() => {
            finish();
            edit(null);
            report('');
          }}
          swipeToClose
        >
          {(dismiss) => (
            <MemoryEditor
              initial={editing ?? ''}
              meta={editing?describe(profile,editing):undefined} save={(value,category,locked,expires) => {
                const current = readProfile(key);
                if (editing && !current.items.includes(editing)) return '该记忆已更新，请重新打开';
                if (current.items.some(t=>t!==editing&&memoryKey(t)===memoryKey(value))) return '已经有这条记忆了';
                const clash=memoryConflict(current.items.filter(t=>t!==editing),value)
                if(clash)return '与「'+clash+'」可能冲突，请先修改原记忆'
                if (!editing && current.items.length >= 24) return '最多 24 条，请先整理已有记忆';
                if (
                  !persist({
                    ...current,
                    meta:[...current.meta?.filter(m=>m.text!==editing)??[],{...(editing?describe(current,editing):{source:'手动' as const,created:new Date().toISOString()}),category,locked,expires:expires||undefined,text:value}],
                    items: editing
                      ? current.items.map((t) => (t === editing ? value : t))
                      : [value, ...current.items],
                  })
                )
                  return '暂时无法保存';
                dismiss();
                return '';
              }}
            />
          )}
        </MobileSheet>
      )}
      {deleting && (
        <AssistantDeleteDialog
          kind="memory"
          headingText="删除这条记忆？"
          title={deleting}
          description="删除后，AI 不会再从长期记忆中读取这条内容。原对话会保留。"
          onSettled={(confirmed) => {
            if (confirmed) {
              const current = readProfile(key);
              persist({ ...current,meta:current.meta?.filter(m=>m.text!==deleting), items: current.items.filter((t) => t !== deleting) }, deleting);
            }
            remove(null);
          }}
        />
      )}
    </div>
  );
}

function memoryCaption(m:MemoryMeta){
const time=(t?:string)=>t?new Date(t).toLocaleString('zh-CN',{dateStyle:'short',timeStyle:'short'}):'暂无记录'
return (m.expires?(m.expires<localDate()?'已过期':'有效至 '+m.expires)+' · ':'')+m.category+' · '+m.source+(m.locked?' · 已锁定':'')+' · 创建 '+time(m.created)+' · 最近使用 '+time(m.used)
}
function MemoryEditor({ initial, save,meta }: { initial: string;meta?:MemoryMeta; save: (value: string,category:MemoryMeta['category'],locked:boolean,expires:string) => string }) {
const [expires,setExpires]=useState(meta?.expires??'')
const [category,choose]=useState<MemoryMeta['category']>(meta?.category??'个人信息'),[locked,lock]=useState(meta?.locked??false)
  const input = useMemoryFocus();
  const [text, type] = useState(initial);
  const [error, report] = useState('');
  return (
    <form
      className="ai-memory-editor"
      onSubmit={(e) => {
        e.preventDefault();
        report(save(text.trim(),category,locked,expires));
      }}
    >
      <div className="ai-library-toggle">分类<PlatformSelect aria-label="记忆分类" value={category} onChange={e=>choose(e.target.value as MemoryMeta['category'])}>{categories.map(c=><option key={c}>{c}</option>)}</PlatformSelect></div>
      <div className="ai-library-toggle">有效期<IosSwitch label="设置有效期" checked={!!expires} onChange={v=>setExpires(v?localDate():'')}/></div>
      {expires&&<label className="ai-library-toggle">有效至<PlatformDateInput aria-label="有效至" value={expires} min={localDate()} onChange={e=>setExpires(e.target.value)}/></label>}
      <div className="ai-library-toggle">禁止 AI 修改<IosSwitch label="禁止 AI 修改" checked={locked} onChange={lock}/></div>
      <textarea
        ref={input}
        aria-label="记忆内容"
        maxLength={140}
        placeholder="添加偏好或长期目标"
        rows={4}
        value={text}
        onChange={(e) => type(e.target.value)}
      />
      {error && <p role="alert">{error}</p>}
      <button className="workbench-detail-button" disabled={text.trim().length < 2}>
        {initial ? '保存记忆' : '添加记忆'}
      </button>
    </form>
  );
}
