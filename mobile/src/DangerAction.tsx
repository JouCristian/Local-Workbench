import {photoStore} from './focus-wallpapers';
import { cancelReports } from './GrowthReport';
import { useState, useRef, useEffect } from 'react';
import { Trash2 } from 'lucide-react';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { CodeDialog } from './PasswordSheet';
import { useMemoryViewport } from './use-memory-viewport';
import { requireClient, useCloudAccount } from './cloud-auth';
import { writeDeepSeekCredential } from './assistant-credential';
import type { WorkspaceView } from './cloud-workspace';

type Action = 'clear' | 'delete';
type Ticket = { expires: number; signature: string };
async function call(action: Action, uid: string, revision: number, code?: string, ticket?: Ticket) {
  const session = (await requireClient().auth.getSession()).data.session;
  if (!session || session.user.id !== uid) throw Error('登录已失效，请重新登录');
  const response = await fetch(
    new URL('/functions/v1/workbench-verified-action', import.meta.env.VITE_SUPABASE_URL),
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + session.access_token,
        apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action,
        uid,
        revision,
        step: code ? 'execute' : 'send',
        code,
        ticket,
      }),
      signal: AbortSignal.timeout(30000),
    },
  );
  if (response.status === 204 && code) return;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ticket)
    throw Error(
      response.status === 429
        ? '操作频繁，请稍后再试'
        : ((
            {
              identity: '账户身份不一致',
              login: '请重新登录后再试',
              code: '验证码错误或已失效',
              expired: '验证过期，请重新发送',
              legacy: '旧版关联账户需通过隐私联系渠道核验后注销',
              conflict: '操作未完成，请刷新同步数据后重新验证',
              send: '验证码发送失败，请稍后重试',
            } as Record<string, string>
          )[data?.code] ?? '未能确认结果，请刷新后检查'),
    );
  return data.ticket as Ticket;
}
export function DangerAction({ action, workspace }: { action: Action; workspace: WorkspaceView }) {
  const cloud = useCloudAccount(),
    deleting = action === 'delete';
  const [confirm, ask] = useState(false),
    [sending, send] = useState(false),
    [error, warn] = useState(''),
    [cooldown, wait] = useState(0);
  const [proof, set] = useState<{ ticket: Ticket; revision: number; uid: string }>();
  const success = useRef(false);
  useMemoryViewport(proof ? 'password' : undefined);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => wait((x) => x - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  if (cloud.state.status !== 'ready') return null;
  const { id, email } = cloud.state.profile;
  const label = deleting ? '注销账号' : '清空所有数据';
  async function start() {
    if (sending || cooldown) return;
    send(true);
    warn('');
    try {
      const revision = deleting
        ? 0
        : (await workspace.inspect?.(AbortSignal.timeout(12000)))?.revision;
      if (revision == null) throw Error('请联网并等待同步完成后再试');
      const ticket = await call(action, id, revision);
      if (!ticket) throw Error('发送失败');
      set({ ticket, revision, uid: id });
      wait(60);
    } catch (e) {
      warn(e instanceof Error ? e.message : '请检查网络后再试');
    } finally {
      send(false);
    }
  }
  async function execute(code: string) {
    if (!proof || proof.uid !== id || success.current) throw Error('请重新验证');
    await call(action, id, proof.revision, code, proof.ticket);
    success.current = true;
    cancelReports(id);
    try {
      for (const key of Object.keys(localStorage)) {
        if (
          (key.startsWith('wb:') || key.startsWith('workbench:')) &&
          (key.endsWith(':cloud:' + id) ||
            key.endsWith(':cloud:' + id + ':preferences') ||
            key.endsWith(':' + id) ||
            key.startsWith('wb:report:' + id + ':'))
        )
          localStorage.removeItem(key);
      }
      await Promise.all(['light','dark'].map(mode=>photoStore(id+':'+mode,null).catch(()=>{})));
      await writeDeepSeekCredential('account:' + id, null);
      await navigator.clearAppBadge?.();
    } catch {
      warn('云端操作已完成，本机缓存可能仍需手动清理');
    }
  }
  async function finish() {
    if (!success.current) {
      set(undefined);
      warn('');
      return;
    }
    if (deleting) {
      await cloud.finishDeletion();
      return;
    }
    history.replaceState(null, '', location.pathname + '#/');
    location.reload();
  }
  return (
    <>
      <button
        type="button"
        className="me-row me-row-interactive danger-action"
        disabled={sending || (!proof && cooldown > 0)}
        onClick={() => ask(true)}
      >
        <span className="me-row-icon">
          <Trash2 />
        </span>
        <span className="me-row-label">
          {label}
          {!proof && cooldown > 0 ? '（' + cooldown + 's）' : ''}
        </span>
        {sending && <span className="auth-spinner" aria-label="正在发送" />}
      </button>
      {error && !proof && (
        <p role="alert" className="me-sheet-text">
          {error}
        </p>
      )}
      {confirm && (
        <AssistantDeleteDialog
          headingText={label + '？'}
          title={email}
          description={
            (deleting
              ? '永久删除账号、资料及全部云端工作台数据。'
              : '清空日程、任务、项目、回收站及提醒规则，保留账号与个人资料。') +
            '同时清除本机该账号的 AI 记录、密钥和统计。其他设备上的本地文件和备份保留。确认后将发送邮箱验证码。'
          }
          confirmText={deleting ? '确认注销' : '确认删除'}
          onSettled={(ok) => {
            ask(false);
            if (ok) void start();
          }}
        />
      )}
      {proof && (
        <CodeDialog
          action={{
            title: deleting ? '验证并注销账号' : '验证并清空数据',
            success: deleting ? '账号已注销' : '数据已清空',
            execute,
          }}
          email={email}
          sending={sending}
          error={error}
          cooldown={cooldown}
          resend={start}
          accept={() => {}}
          dismiss={() => void finish()}
        />
      )}
    </>
  );
}
