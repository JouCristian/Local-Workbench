import {Recycle} from './Recycle';
import {
  setReducedMotionSetting,
  useContentEntrance,
  useReducedMotionSetting,
} from '../components/motion';
import SquishSwitch from '../vendor/squish-switch/SquishSwitch';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import {
  Download,
  Upload,
  Monitor,
  Moon,
  Sun,
  ShieldCheck,
  Database,
  FileJson,
  FolderArchive,
  KeyRound,
  ChevronRight,
  Cloud,
  Check,
  RefreshCw,
} from 'lucide-react';
import { open, save } from '@tauri-apps/plugin-dialog';
import { getVersion } from '@tauri-apps/api/app';
import { useStore, errorMessage } from '../state';
import { repository } from '../data/repository';
import { parseSnapshot, type Snapshot } from '../domain/model';
import { localDate } from '../domain/dates';
import { Confirm } from '../components/Modal';
import type { useCloudSync } from '../data/cloud-sync';
import { sessionInvoke } from '../data/session';
import { accents, contrastOnHex, type FontWeight } from '../domain/preferences';
import { useV2 } from '../v2-state';

export function Settings({
  onAssistantSettings,
  cloudSync,
}: {
  onAssistantSettings: () => void;
  cloudSync: ReturnType<typeof useCloudSync>;
}) {
  const entrance = useContentEntrance();
  const reduceMotion = useReducedMotionSetting();
  const {
    data,
    theme,
    themeReady,
    themeSaving,
    setTheme,
    fontScale,
    setFontScale,
    accent,
    setAccent,
    restore,
    reload,
    notify,
    report,
    busy,
  } = useStore();
  const [directory, setDirectory] = useState('正在读取…'),
    [version, setVersion] = useState('0.1.0');
  const [pending, setPending] = useState<Snapshot | null>(null),
    [working, setWorking] = useState(false),
    [result, setResult] = useState('');
  const {
    fontWeight,
    setFontWeight,
    reminderNotify,
    setReminderNotify,
    trayBackground,
    setTrayBackground,
    reminders,
    setPlannerAlerts,
    setBufferMinutes,
    syncConflicts,
    dismissSyncConflict,
    syncAllV2,
  } = useV2();
  const [customHex, setCustomHex] = useState(accent.startsWith('#') ? accent : '#2f5d8a');
  const [alertsDraft, setAlertsDraft] = useState(reminders.alerts);
  const [syncingV2, setSyncingV2] = useState(false);
  const [syncConsent, setSyncConsent] = useState(false);
  const [sample, setSample] = useState<'active' | 'legacy' | 'none'>();
  const [sampleAction, setSampleAction] = useState<'import' | 'withdraw'>();
  useEffect(() => {
    setAlertsDraft(reminders.alerts);
  }, [reminders.alerts]);
  useEffect(() => {
    let current = true;
    void sessionInvoke<typeof sample>('workspace_sample_status').then(
      (status) => {
        if (current) setSample(status);
      },
      (cause) => {
        if (current) report(cause);
      },
    );
    return () => {
      current = false;
    };
  }, [data]);
  useEffect(() => {
    repository.directory().then(setDirectory).catch(report);
    getVersion().then(setVersion).catch(report);
  }, []);

  const syncStatus = cloudSync.status;
  const syncAvailable = syncStatus && !['unconfigured', 'unlinked'].includes(syncStatus.phase);
  const syncHint = !syncStatus
    ? '正在读取同步状态。'
    : syncStatus.phase === 'unconfigured'
      ? '当前版本未配置云端账户。'
      : syncStatus.phase === 'unlinked'
        ? '当前工作空间尚未绑定云端账户。'
        : syncStatus.phase === 'disabled'
          ? syncStatus.synced_at
            ? '自动同步已关闭。云端保留上次同步的数据。'
            : '开启后，此设备会自动与云端同步。'
          : syncStatus.phase === 'sample'
            ? '正在使用示例，自动同步已暂停。'
            : syncStatus.synced_at
              ? `最近同步 ${new Date(syncStatus.synced_at).toLocaleString('zh-CN')} · 自动同步`
              : '已开启自动同步。';

  async function exportFile(backup: boolean) {
    setWorking(true);
    try {
      const path = await save({
        title: backup ? '备份工作台' : '导出 JSON',
        defaultPath: `local-workbench-${backup ? 'backup-' : ''}${localDate()}.json`,
        filters: [{ name: 'Local Workbench JSON', extensions: ['json'] }],
      });
      if (!path) return;
      await repository.writeBackup(path);
      setResult(`已${backup ? '备份' : '导出'}：${path}`);
      notify(backup ? '备份已保存' : 'JSON 已导出');
    } catch (e) {
      report(e);
      setResult(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }
  async function importFile(fromSample = false) {
    setWorking(true);
    try {
      const path = await open({
        title: fromSample ? '选择导入示例前的备份' : '导入或恢复工作台',
        defaultPath: fromSample ? `${await repository.directory()}\\backups` : undefined,
        multiple: false,
        directory: false,
        filters: [{ name: 'Local Workbench JSON', extensions: ['json'] }],
      });
      if (!path) return;
      setPending(parseSnapshot(await repository.readBackup(path)));
    } catch (e) {
      report(e);
      setResult(`导入未执行：${errorMessage(e)}`);
    } finally {
      setWorking(false);
    }
  }
  const total =
    data.projects.length +
    data.stages.length +
    data.tasks.length +
    data.schedules.length +
    data.events.length;
  return (
    <div className="settings-page">
      <motion.div variants={entrance} className="page-heading">
        <div>
          <h1>设置</h1>
        </div>
      </motion.div>
      <div className="settings-layout">
        <motion.section variants={entrance} className="panel settings-section">
          <h2>外观</h2>
          <p>选择适合当下环境的界面。</p>
          <div className="theme-options">
            {(
              [
                { value: 'light', title: '浅色', icon: Sun },
                { value: 'dark', title: '深色', icon: Moon },
                { value: 'system', title: '跟随系统', icon: Monitor },
              ] as const
            ).map(({ value, title, icon: Icon }) => (
              <button
                key={value}
                aria-pressed={theme === value}
                className={`theme-option ${theme === value ? 'selected' : ''}`}
                onClick={() => {
                  if (!themeSaving && theme !== value) void setTheme(value).catch(() => {});
                }}
                disabled={busy || !themeReady}
              >
                <span className={`theme-preview ${value}`}>
                  <span />
                  <span />
                  <span />
                </span>
                <span>
                  <Icon size={16} />
                  {title}
                </span>
              </button>
            ))}
          </div>
          <div className="accent-setting">
            <h3>个性化颜色</h3>
            <p>为导航、按钮和焦点选择强调色。截止状态与项目色保留原意。</p>
            <div className="accent-options" role="group" aria-label="个性化颜色">
              {accents.map((color) => (
                <button
                  type="button"
                  key={color.id}
                  aria-label={color.label}
                  aria-pressed={accent === color.id}
                  className="accent-option"
                  disabled={busy}
                  onClick={() => void setAccent(color.id).catch(() => {})}
                >
                  <span style={{ background: `var(--accent-${color.id})` }}>
                    {accent === color.id && <Check size={14} />}
                  </span>
                  {color.label}
                </button>
              ))}
              <label
                className={`accent-option accent-custom-option ${accent.startsWith('#') ? 'selected' : ''}`}
                title="自定义强调色"
              >
                <span
                  style={{
                    background: accent.startsWith('#') ? accent : customHex,
                    color: contrastOnHex(accent.startsWith('#') ? accent : customHex),
                  }}
                >
                  {accent.startsWith('#') && <Check size={14} />}
                </span>
                <input
                  type="color"
                  aria-label="自定义强调色"
                  value={accent.startsWith('#') ? accent : customHex}
                  onChange={(e) => {
                    const hex = e.target.value as `#${string}`;
                    setCustomHex(hex);
                    void setAccent(hex).catch(() => {});
                  }}
                />
                自定义
              </label>
            </div>
          </div>
          <div className="font-size-setting">
            <div>
              <h3>全局字体粗细</h3>
              <p>调节正文字重以适配不同屏幕与 DPI 清晰度。</p>
            </div>
            <div className="segmented" role="group" aria-label="全局字体粗细">
              {(
                [
                  ['light', '细'],
                  ['medium', '中'],
                  ['bold', '粗'],
                ] as [FontWeight, string][]
              ).map(([value, label]) => (
                <button
                  key={value}
                  className={fontWeight === value ? 'selected' : ''}
                  aria-pressed={fontWeight === value}
                  onClick={() => void setFontWeight(value).catch(report)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="font-size-setting">
            <div>
              <h3>字体大小</h3>
              <p>随窗口宽度自适应，也可以选择更适合你的阅读大小。</p>
            </div>
            <div className="segmented" role="group" aria-label="字体大小">
              {[
                ['compact', '紧凑'],
                ['standard', '标准'],
                ['large', '大号'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  className={fontScale === value ? 'selected' : ''}
                  aria-pressed={fontScale === value}
                  onClick={() => void setFontScale(value).catch(report)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="font-size-setting">
            <div>
              <h3>减少动画效果</h3>
              <p id="reduce-motion-hint">
                开启后，以短暂淡入淡出切换页面。始终遵循 Windows 的动画设置。
              </p>
            </div>
            <SquishSwitch
              ariaLabel="减少动画效果"
              ariaDescribedBy="reduce-motion-hint"
              checked={reduceMotion}
              onChange={setReducedMotionSetting}
              width={44}
              height={26}
              trackColor="var(--scroll-thumb)"
              trackOnColor="var(--primary)"
              thumbColor="var(--on-primary)"
              thumbOnColor="var(--on-primary)"
            />
          </div>
        </motion.section>
        <motion.section
          variants={entrance}
          className="panel settings-section assistant-settings-entry"
        >
          <button className="setting-row" onClick={onAssistantSettings}>
            <span className="setting-icon">
              <KeyRound size={19} />
            </span>
            <span>
              <strong>工作台助手 API 设置</strong>
              <span>配置 DeepSeek 密钥、连接与隐私</span>
            </span>
            <ChevronRight size={17} />
          </button>
          <div className="setting-row">
            <span className="setting-icon">
              <ShieldCheck size={19} />
            </span>
            <div>
              <h3>桌面系统通知与提醒规则</h3>
              <p>控制到期提醒弹窗、默认日程提醒与 AI 排程缓冲时间</p>
            </div>
            <SquishSwitch
              ariaLabel="桌面系统通知"
              checked={reminderNotify}
              onChange={(v) => void setReminderNotify(v)}
              width={44}
              height={26}
              trackColor="var(--scroll-thumb)"
              trackOnColor="var(--primary)"
              thumbColor="var(--on-primary)"
              thumbOnColor="var(--on-primary)"
            />
          </div>
          <div className="setting-row">
            <span className="setting-icon">
              <Monitor size={19} />
            </span>
            <div>
              <h3>关闭主窗口时最小化到系统托盘</h3>
              <p>保持提醒与悬浮专注时钟在后台运行；从托盘菜单可彻底退出应用</p>
            </div>
            <SquishSwitch
              ariaLabel="最小化到系统托盘"
              checked={trayBackground}
              onChange={(v) => void setTrayBackground(v)}
              width={44}
              height={26}
              trackColor="var(--scroll-thumb)"
              trackOnColor="var(--primary)"
              thumbColor="var(--on-primary)"
              thumbOnColor="var(--on-primary)"
            />
          </div>
          <div className="setting-row">
            <span className="setting-icon">
              <Cloud size={19} />
            </span>
            <div>
              <h3>默认提醒与 AI 排程缓冲</h3>
              <p>
                提前提醒支持 0,5,15,30,60,1440,-1（逗号分隔）；AI 排程预留{' '}
                {reminders.bufferMinutes} 分钟缓冲
              </p>
            </div>
            <div className="setting-inline-fields">
              <label className="setting-mini-field">
                <span>提前提醒(分)</span>
                <input
                  aria-label="默认提醒分钟"
                  style={{ width: 96 }}
                  value={alertsDraft}
                  onChange={(e) => setAlertsDraft(e.target.value)}
                  onBlur={() => {
                    const val = alertsDraft.trim();
                    if (val !== reminders.alerts) void setPlannerAlerts(val).catch(report);
                  }}
                />
              </label>
              <label className="setting-mini-field">
                <span>缓冲(分)</span>
                <input
                  aria-label="AI 缓冲分钟"
                  type="number"
                  min={0}
                  max={120}
                  style={{ width: 72 }}
                  value={reminders.bufferMinutes}
                  onChange={(e) => void setBufferMinutes(Number(e.target.value) || 0)}
                />
              </label>
            </div>
          </div>
        </motion.section>
        <motion.section variants={entrance} className="panel settings-section">
          <h2>数据与备份</h2>
          <p>完整 JSON 包含项目、阶段、任务、日程和特殊日期。外观设置留在当前设备。</p>
          <div className="setting-row">
            <span className="setting-icon">
              <Cloud size={19} />
            </span>
            <div>
              <h3>云端同步</h3>
              <p id="cloud-sync-status" role="status">
                {cloudSync.changing ? '正在保存同步设置…' : syncHint}
              </p>
            </div>
            {syncAvailable && (
              <SquishSwitch
                ariaLabel="云端同步"
                ariaDescribedBy="cloud-sync-status"
                width={44}
                height={26}
                trackColor="var(--scroll-thumb)"
                trackOnColor="var(--primary)"
                thumbColor="var(--on-primary)"
                thumbOnColor="var(--on-primary)"
                checked={syncStatus.enabled}
                disabled={cloudSync.changing}
                onChange={(enabled) => {
                  if (enabled) setSyncConsent(true);
                  else void cloudSync.setEnabled(false);
                }}
              />
            )}
          </div>
          {syncStatus?.enabled && (
            <Recycle
              refresh={() => void Promise.all([reload(), cloudSync.syncNow()])}
              suppressError={cloudSync.error}
            />
          )}
          {cloudSync.error && (
            <div className="sync-conflict-box" role="alert">
              <p>{cloudSync.error}</p>
              {cloudSync.error.includes('本地和云端各有改动') && (
                <div className="button-group">
                  <button
                    type="button"
                    disabled={cloudSync.changing}
                    onClick={() =>
                      void cloudSync.resolveConflict('local').then((ok) => {
                        if (ok) notify('已备份并保留本地版本，已同步到云端');
                      })
                    }
                  >
                    保留本地覆盖云端
                  </button>
                  <button
                    type="button"
                    disabled={cloudSync.changing}
                    onClick={() =>
                      void cloudSync.resolveConflict('remote').then((ok) => {
                        if (ok) notify('已备份本地并恢复云端版本');
                      })
                    }
                  >
                    拉取云端覆盖本地
                  </button>
                </div>
              )}
            </div>
          )}
          {syncStatus?.enabled && (
            <div className="setting-row">
              <span className="setting-icon">
                <Cloud size={17} />
              </span>
              <div>
                <h3>立即同步扩展数据</h3>
                <p>手动同步专注记录、成长统计、提醒状态与 AI 记忆/历史对话</p>
              </div>
              <button
                type="button"
                disabled={working || busy || syncingV2}
                onClick={() => {
                  setSyncingV2(true);
                  void Promise.all([cloudSync.syncNow(), syncAllV2()])
                    .then(() => notify('跨端数据已同步'))
                    .catch(report)
                    .finally(() => setSyncingV2(false));
                }}
              >
                <RefreshCw size={14} className={syncingV2 ? 'v2-spin' : ''} />
                {syncingV2 ? '同步中…' : '立即同步'}
              </button>
            </div>
          )}
          {syncConflicts.length > 0 && (
            <div className="sync-conflict-box">
              <strong>发现 {syncConflicts.length} 条待核对的专注同步冲突副本</strong>
              {syncConflicts.map((c) => (
                <div key={c.id} className="sync-conflict-item">
                  <span>
                    {c.kind} · {c.action} · {c.reason ?? '冲突已保留'}
                  </span>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void dismissSyncConflict(c.id)}
                  >
                    已核对并忽略
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="setting-row">
            <span className="setting-icon">
              <Download size={19} />
            </span>
            <div>
              <h3>JSON 导出</h3>
              <p>可阅读、可迁移的完整数据文件</p>
            </div>
            <button disabled={working || busy} onClick={() => void exportFile(false)}>
              导出 JSON
            </button>
          </div>
          <div className="setting-row">
            <span className="setting-icon">
              <Upload size={19} />
            </span>
            <div>
              <h3>JSON 导入</h3>
              <p>校验格式、UUID、日期和关联关系后覆盖</p>
            </div>
            <button disabled={working || busy} onClick={() => void importFile()}>
              导入 JSON
            </button>
          </div>
          <div className="setting-row">
            <span className="setting-icon">
              <FolderArchive size={19} />
            </span>
            <div>
              <h3>数据备份与恢复</h3>
              <p>备份为完整 JSON；恢复前会自动保存原数据</p>
            </div>
            <div className="button-group">
              <button disabled={working || busy} onClick={() => void exportFile(true)}>
                创建备份
              </button>
              <button disabled={working || busy} onClick={() => void importFile()}>
                恢复备份
              </button>
            </div>
          </div>
          <div className="setting-row">
            <span className="setting-icon">
              <FileJson size={19} />
            </span>
            <div>
              <h3>{sample && sample !== 'none' ? '撤回示例' : '通用示例'}</h3>
              <p>
                {sample === 'active'
                  ? '恢复导入示例前的数据，示例中的修改会另存备份'
                  : sample === 'legacy'
                    ? '此示例由旧版导入，请选择当时留下的原数据备份'
                    : '不含个人资料的示例，用于熟悉工作流'}
              </p>
            </div>
            <button
              disabled={!sample || working || busy}
              onClick={() => {
                if (sample === 'legacy') void importFile(true);
                else setSampleAction(sample === 'active' ? 'withdraw' : 'import');
              }}
            >
              {sample && sample !== 'none' ? '撤回示例' : '导入示例'}
            </button>
          </div>
          {result && (
            <p className="file-result" role="status">
              {result}
            </p>
          )}
        </motion.section>
        <motion.section variants={entrance} className="panel settings-section">
          <h2>本地存储</h2>
          <div className="storage-summary">
            <Database size={24} />
            <div>
              <strong>SQLite · {total} 条记录</strong>
              <p>
                {data.projects.length} 项目 · {data.stages.length} 阶段 · {data.tasks.length} 任务 ·{' '}
                {data.schedules.length} 日程 · {data.events.length} 事件
              </p>
            </div>
          </div>
          <label className="field">
            <span>应用数据目录（数据库与自动恢复备份）</span>
            <input aria-label="应用数据目录" readOnly value={directory} />
          </label>
          <p className="field-hint">
            数据库文件：workbench.db。恢复前的自动备份位于 backups
            子目录，需自行定期清理。卸载前请导出备份。
          </p>
        </motion.section>
        <motion.section variants={entrance} className="about-workbench">
          <ShieldCheck size={22} />
          <div>
            <h2>
              Local Workbench <span>v{version}</span>
            </h2>
            <p>本地优先 · 跨端同步 · MIT 开源</p>
            <p>业务数据存储在本地 SQLite，记住登录状态后支持短期离线使用。</p>
          </div>
        </motion.section>
      </div>

      <AnimatePresence>
        {syncConsent && (
          <Confirm
            key="sync-consent"
            title="开启自动云端同步"
            message="开启后，项目、任务、日程和特殊日期会自动与云端同步。空工作区会先读取已有云端数据。你可随时关闭。"
            label="开启自动同步"
            danger={false}
            close={() => setSyncConsent(false)}
            action={async () => {
              if (!(await cloudSync.setEnabled(true)))
                throw new Error('未能保存上传授权，请重试。');
            }}
          />
        )}
        {sampleAction && (
          <Confirm
            key="workspace-sample"
            title={sampleAction === 'import' ? '导入示例' : '撤回示例'}
            message={
              sampleAction === 'import'
                ? '当前工作台数据会先备份，再替换为示例。使用示例期间会暂停自动同步。'
                : '将恢复导入示例之前的数据。当前示例及其中的修改会保存为单独的备份。'
            }
            label={sampleAction === 'import' ? '备份并导入示例' : '恢复原工作台'}
            danger={false}
            close={() => setSampleAction(undefined)}
            action={async () => {
              const activate = sampleAction === 'import';
              const path = await sessionInvoke<string>('workspace_sample', { activate });
              await reload();
              setSample(activate ? 'active' : 'none');
              setResult(`${activate ? '已导入示例' : '已恢复原工作台'}。备份：${path}`);
              notify(activate ? '示例已导入' : '示例已撤回');
            }}
          />
        )}
        {pending && (
          <Confirm
            key="restore-backup"
            title="确认导入数据"
            message={`将导入 ${pending.projects.length} 个项目、${pending.stages.length} 个阶段、${pending.tasks.length} 个任务、${pending.schedules.length} 条日程、${pending.events.length} 个事件。当前工作台数据将被完整替换，恢复前会在应用数据目录自动备份。外观设置保留。`}
            label="备份当前数据并导入"
            danger={false}
            close={() => setPending(null)}
            action={async () => {
              const path = await restore(pending);
              setResult(`导入完成。原数据备份：${path}`);
              notify('数据已导入并保存到 SQLite');
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
