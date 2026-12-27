import { useMemo, useState, type FormEvent } from 'react';
import { Lock, Unlock, Trash2, Plus, Cloud, AlertTriangle, Check } from 'lucide-react';
import { useV2 } from '../../v2-state';
import { useStore } from '../../state';
import { v2Data, type AssistantMemory } from '../../data/v2';
import { localDate } from '../../domain/dates';
import { Modal } from '../Modal';
import { Select, DatePicker } from '../Controls';

const CATEGORIES = [
  '个人信息',
  '学习习惯',
  '工作偏好',
  '作息规律',
  '项目背景',
  '特殊要求',
] as const;

function normMem(s: string) {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s，。！？,!?；;]+/g, '');
}

export function MemoriesModal({ close }: { close: () => void }) {
  const { memories, saveMemory, deleteMemory, reloadMemories } = useV2();
  const { notify, report } = useStore();
  const today = localDate();

  const [category, setCategory] = useState<string>('工作偏好');
  const [content, setContent] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [locked, setLocked] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filterCat, setFilterCat] = useState('all');
  const [syncing, setSyncing] = useState(false);
  const [warning, setWarning] = useState('');

  const filtered = useMemo(
    () =>
      memories.filter((m) => filterCat === 'all' || m.category === filterCat),
    [memories, filterCat],
  );

  function checkDupOrConflict(text: string): string {
    const key = normMem(text);
    const others = memories.filter((m) => m.id !== editingId);
    if (others.some((m) => normMem(m.content) === key)) {
      return '已存在相同内容的长期记忆，请勿重复添加。';
    }
    const subjectRe = /^(?:我的|我每天的|我)?(起床时间|睡觉时间|工作时间|称呼|默认语言|学习时间|姓名|专业)(?:是|为|改为|改成|:)/;
    const subj = key.match(subjectRe)?.[1];
    if (subj) {
      const conflict = others.find((m) => normMem(m.content).match(subjectRe)?.[1] === subj);
      if (conflict) {
        return `与已有记忆「${conflict.content}」存在同主题冲突${conflict.locked ? '（该记忆已锁定）' : ''}，建议先编辑或删除旧记忆。`;
      }
    }
    return '';
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = content.trim();
    if (trimmed.length < 2) {
      setWarning('请输入至少 2 个字的记忆内容');
      return;
    }
    const issue = checkDupOrConflict(trimmed);
    if (issue && !warning) {
      setWarning(issue + '（再次点击保存将强制写入）');
      return;
    }
    setWarning('');
    try {
      await saveMemory({
        ...(editingId ? { id: editingId } : {}),
        category,
        content: trimmed,
        locked,
        expiresAt: expiresAt || null,
      });
      setContent('');
      setExpiresAt('');
      setLocked(false);
      setEditingId(null);
      notify(editingId ? '长期记忆已更新' : '已保存长期记忆');
    } catch (err) {
      report(err);
    }
  }

  function startEdit(m: AssistantMemory) {
    setEditingId(m.id);
    setCategory(m.category);
    setContent(m.content);
    setExpiresAt(m.expiresAt ?? '');
    setLocked(m.locked);
    setWarning('');
  }

  async function syncNow() {
    setSyncing(true);
    try {
      await Promise.all([
        v2Data.syncAssistant('memory'),
        v2Data.syncAssistant('history'),
      ]);
      await reloadMemories();
      notify('AI 长期记忆与历史对话已同步');
    } catch (err) {
      report(err);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Modal title="AI 长期记忆管理" close={close}>
      <div className="editor-body modal-scroll">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <p className="field-hint">
            有效记忆会在对话时自动召回，过期记忆会被自动排除；锁定记忆不会被自动覆盖。
          </p>
          <button type="button" disabled={syncing} onClick={() => void syncNow()}>
            <Cloud size={14} /> {syncing ? '同步中…' : '云端同步'}
          </button>
        </div>

        <form onSubmit={(e) => void submit(e)} className="panel" style={{ padding: 12, marginBottom: 14 }}>
          <div className="form-grid" style={{ marginBottom: 8 }}>
            <Select
              label="记忆分类"
              value={category}
              onChange={setCategory}
              options={CATEGORIES.map((c) => ({ value: c, label: c }))}
            />
            <DatePicker
              label="有效期（可选）"
              value={expiresAt}
              onChange={setExpiresAt}
            />
          </div>
          <textarea
            aria-label="记忆内容"
            rows={2}
            maxLength={1000}
            placeholder="例如：我习惯晚上 10 点后不安排高强度学习、默认使用中文简洁回复…"
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              setWarning('');
            }}
          />
          {warning && (
            <p className="form-error" style={{ marginTop: 6 }}>
              <AlertTriangle size={13} /> {warning}
            </p>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={locked}
                onChange={(e) => setLocked(e.target.checked)}
              />
              锁定记忆（防自动覆盖）
            </label>
            <div className="button-group">
              {editingId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setContent('');
                    setExpiresAt('');
                    setLocked(false);
                  }}
                >
                  取消编辑
                </button>
              )}
              <button type="submit" className="primary">
                {editingId ? <Check size={14} /> : <Plus size={14} />}
                {editingId ? '更新记忆' : '添加记忆'}
              </button>
            </div>
          </div>
        </form>

        <div className="button-group" style={{ marginBottom: 10 }}>
          {['all', ...CATEGORIES].map((c) => (
            <button
              key={c}
              type="button"
              className={`text-button ${filterCat === c ? 'selected' : ''}`}
              style={{ padding: '3px 8px', fontSize: '0.8rem' }}
              onClick={() => setFilterCat(c)}
            >
              {c === 'all' ? `全部 (${memories.length})` : c}
            </button>
          ))}
        </div>

        <div className="dash-mini-list">
          {filtered.map((m) => {
            const expired = Boolean(m.expiresAt && m.expiresAt < today);
            return (
              <div key={m.id} className={`memory-card ${expired ? 'is-expired' : ''}`}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="item-meta" style={{ marginBottom: 4 }}>
                    <span className="badge">{m.category}</span>
                    {m.locked && <span className="badge">已锁定</span>}
                    {m.expiresAt && (
                      <span className={expired ? 'overdue-text' : ''}>
                        {expired ? `已过期 (${m.expiresAt} · 自动排除)` : `有效期至 ${m.expiresAt}`}
                      </span>
                    )}
                  </div>
                  <p style={{ fontSize: '0.88rem', lineHeight: 1.5 }}>{m.content}</p>
                </div>
                <div className="button-group">
                  <button
                    type="button"
                    className="icon-button"
                    title={m.locked ? '取消锁定' : '锁定'}
                    onClick={() => void saveMemory({ ...m, locked: !m.locked })}
                  >
                    {m.locked ? <Lock size={14} /> : <Unlock size={14} />}
                  </button>
                  <button type="button" className="text-button" onClick={() => startEdit(m)}>
                    编辑
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    title="删除记忆"
                    onClick={() => void deleteMemory(m.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
          {!filtered.length && <p className="field-hint">暂无长期记忆，可在上方添加。</p>}
        </div>
      </div>

      <footer className="modal-footer">
        <button type="button" className="primary" onClick={close}>
          完成
        </button>
      </footer>
    </Modal>
  );
}
