import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AtSign,
  Camera,
  ChevronRight,
  Copy,
  Fingerprint,
  HardDrive,
  LockKeyhole,
  LogOut,
  Mail,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { AccountAvatar } from '../components/AccountAvatar';
import { AvatarCrop, loadAvatar } from '../components/AvatarCrop';
import { Confirm, Modal } from '../components/Modal';
import { useContentEntrance } from '../components/motion';
import { accountApi, type AccountProfile } from '../data/session';
import { errorMessage, useStore } from '../state';
import { formatDate } from '../presentation/view';

const avatarFormats = 'image/png,image/jpeg,image/webp';
const RESEND_COOLDOWN_SECONDS = 60;
type Edit = 'username' | 'password' | 'delete';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Password({ name, label }: { name: string; label: string }) {
  return (
    <Field label={label}>
      <input name={name} type="password" maxLength={128} autoComplete="new-password" required />
    </Field>
  );
}

function AccountRow({
  label,
  value,
  icon: Icon,
  action,
  copy = false,
  copyLabel,
}: {
  label: string;
  value: string;
  icon: LucideIcon;
  action?: () => void;
  copy?: boolean;
  copyLabel?: string;
}) {
  if (!action) {
    return (
      <div className="profile-row profile-row-static">
        <Icon size={18} aria-hidden="true" />
        <span>{label}</span>
        <span className="profile-row-value">{value}</span>
        <span aria-hidden="true" />
      </div>
    );
  }
  return (
    <button
      type="button"
      className="profile-row"
      aria-label={copy ? (copyLabel ?? `复制${label}`) : undefined}
      title={copy ? value : undefined}
      onClick={action}
    >
      <Icon size={18} aria-hidden="true" />
      <span>{label}</span>
      <span className="profile-row-value">{value}</span>
      {copy ? <Copy size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
    </button>
  );
}

function AccountNameModal({
  profile,
  onProfileChange,
  close,
  notify,
}: {
  profile: AccountProfile;
  onProfileChange: (value: AccountProfile) => void;
  close: () => void;
  notify: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const nextName = String(values.get('value') ?? '');
    setBusy(true);
    setError('');
    try {
      onProfileChange(await accountApi.profile(nextName));
      notify('账户名称已更新');
      close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="修改账户名称" close={close} busy={busy} className="profile-edit-modal" elastic>
      <form className="modal-form" onSubmit={(event) => void submit(event)}>
        <div className="modal-scroll profile-editor">
          <Field label="账户名称">
            <input
              name="value"
              defaultValue={profile.username}
              maxLength={32}
              autoComplete="off"
              required
            />
          </Field>
          <p className="field-hint">
            3–32 位英文字母、数字、连字符或下划线，以字母或数字开头。修改后 Windows 侧边栏与 iPhone
            资料同步更新，UID 与工作台数据保持不变。
          </p>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </div>
        <footer className="modal-footer">
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="submit" className="primary" disabled={busy}>
            保存资料
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function DeleteAccountModal({ close }: { close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const password = String(new FormData(event.currentTarget).get('password') ?? '');
    setBusy(true);
    setError('');
    try {
      await accountApi.deleteCloudAccount(password);
      close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="注销云端账户" close={close} busy={busy} className="profile-edit-modal" elastic>
      <form className="modal-form" onSubmit={(event) => void submit(event)}>
        <div className="modal-scroll profile-editor">
          <p className="field-hint">
            将永久删除云端账户、资料和同步快照。设备上的
            SQLite、头像和导出备份仍保留。请输入当前密码确认。
          </p>
          <Field label="当前密码">
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              maxLength={128}
              required
            />
          </Field>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </div>
        <footer className="modal-footer">
          <button type="button" onClick={close} disabled={busy}>
            取消
          </button>
          <button type="submit" className="danger" disabled={busy}>
            确认注销
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function PasswordChangeModal({
  profile,
  close,
  notify,
}: {
  profile: AccountProfile;
  close: () => void;
  notify: (message: string) => void;
}) {
  const [sent, setSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((value) => (value > 1 ? value - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  async function sendCode() {
    if (busy || cooldown > 0) return;
    setBusy(true);
    setError('');
    try {
      const targetEmail = await accountApi.changePasswordStart();
      setSent(true);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setHint(`验证码已发送至 ${targetEmail}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!sent) {
      await sendCode();
      return;
    }
    const values = new FormData(event.currentTarget);
    const code = String(values.get('code') ?? '').trim();
    const password = String(values.get('newPassword') ?? '');
    const confirm = String(values.get('confirm') ?? '');
    if (password !== confirm) {
      setError('两次输入的新密码不一致');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await accountApi.changePasswordComplete(code, password);
      notify('密码已修改，其他设备的登录状态已撤销');
      close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="修改密码" close={close} busy={busy} className="profile-edit-modal" elastic>
      <form className="modal-form" onSubmit={(event) => void submit(event)}>
        <div className="modal-scroll profile-editor">
          <Field label="验证邮箱">
            <input value={profile.email} readOnly aria-label="验证邮箱" />
          </Field>
          {!sent ? (
            <p className="field-hint">
              修改密码需先向当前已验证邮箱发送一次性验证码。修改成功后，其他设备的续期会话将立即失效。
            </p>
          ) : (
            <>
              <Field label="邮箱验证码">
                <input
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                />
              </Field>
              <Password name="newPassword" label="新密码" />
              <Password name="confirm" label="确认新密码" />
              <p className="field-hint">
                {hint || `验证码已发送至 ${profile.email}`} · 密码需为 10–128 个字符。
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </div>
        <footer className="modal-footer">
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          {sent && (
            <button type="button" disabled={busy || cooldown > 0} onClick={() => void sendCode()}>
              {cooldown > 0 ? `重新发送 (${cooldown}s)` : '重新发送验证码'}
            </button>
          )}
          <button type="submit" className="primary" disabled={busy}>
            {sent ? '保存新密码' : '发送验证码'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function Profile({
  profile,
  onProfileChange,
  onLogout,
}: {
  profile: AccountProfile;
  onProfileChange: (profile: AccountProfile) => void;
  onLogout: () => Promise<void>;
}) {
  const entrance = useContentEntrance();
  const { notify } = useStore();
  const [editor, setEditor] = useState<Edit>();
  const [image, setImage] = useState<ImageBitmap>();
  const [logout, setLogout] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => image?.close(), [image]);

  async function act(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function selectFile(file: File) {
    void act(async () => setImage(await loadAvatar(file)));
  }

  return (
    <div className="profile-page">
      <motion.header className="profile-page-heading" variants={entrance}>
        <h1>个人资料</h1>
        <p>管理你的跨端邮箱账户信息与安全设置</p>
      </motion.header>

      <motion.div className="profile-identity" variants={entrance}>
        <input
          type="file"
          ref={picker}
          className="sr-only"
          tabIndex={-1}
          aria-label="头像图片"
          accept={avatarFormats}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) selectFile(file);
          }}
        />
        <button
          type="button"
          className="profile-photo"
          disabled={busy}
          aria-label={profile.avatar ? '更换头像' : '上传头像'}
          onClick={() => picker.current?.click()}
        >
          <AccountAvatar large avatar={profile.avatar} />
          <span className="profile-photo-camera">
            <Camera size={15} aria-hidden="true" />
          </span>
        </button>
        <div className="profile-identity-copy">
          <strong>{profile.username}</strong>
          <div className="profile-identity-meta">
            <span>{profile.email || `@${profile.username}`}</span>
            <span
              className="profile-account-type"
              title={`创建于 ${formatDate(profile.created_at.slice(0, 10))}`}
            >
              云端账户
            </span>
          </div>
          {profile.avatar && (
            <button
              type="button"
              className="text-button profile-avatar-remove"
              disabled={busy}
              onClick={() => void act(async () => onProfileChange(await accountApi.avatar(null)))}
            >
              恢复默认头像
            </button>
          )}
        </div>
      </motion.div>

      {error && !image && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <motion.section
        className="profile-section"
        variants={entrance}
        aria-labelledby="profile-info"
      >
        <h2 id="profile-info">账户信息</h2>
        <AccountRow
          label="账户名称"
          value={profile.username}
          icon={AtSign}
          action={() => setEditor('username')}
        />
        <AccountRow label="邮箱" value={profile.email || '未读取'} icon={Mail} />
        <AccountRow
          label="账户 UID"
          value={profile.cloud_uid}
          icon={Fingerprint}
          copy
          copyLabel="复制 UID"
          action={() =>
            void act(async () => {
              await navigator.clipboard.writeText(profile.cloud_uid);
              notify('账户 UID 已复制');
            })
          }
        />
        {profile.uid !== profile.cloud_uid && (
          <AccountRow
            label="本地工作空间 UID"
            value={profile.uid}
            icon={HardDrive}
            copy
            copyLabel="复制本地工作空间 UID"
            action={() =>
              void act(async () => {
                await navigator.clipboard.writeText(profile.uid);
                notify('本地工作空间 UID 已复制');
              })
            }
          />
        )}
      </motion.section>

      <motion.section
        className="profile-section"
        variants={entrance}
        aria-labelledby="profile-security"
      >
        <h2 id="profile-security">安全与登录</h2>
        <AccountRow
          label="登录密码"
          value="邮箱验证修改"
          icon={LockKeyhole}
          action={() => setEditor('password')}
        />
        {import.meta.env.VITE_WORKBENCH_ACCOUNT_DELETION === '1' && (
          <AccountRow
            label="注销云端账户"
            value=""
            icon={Trash2}
            action={() => setEditor('delete')}
          />
        )}
      </motion.section>

      <motion.div className="profile-actions" variants={entrance}>
        <button
          type="button"
          className="profile-row profile-logout"
          onClick={() => setLogout(true)}
        >
          <LogOut size={18} aria-hidden="true" />
          <span>退出登录</span>
        </button>
      </motion.div>

      <AnimatePresence>
        {image && (
          <AvatarCrop
            key="crop"
            image={image}
            close={() => {
              setImage(undefined);
              setError('');
            }}
            replace={selectFile}
            replacing={busy}
            replaceError={error}
            onSaved={onProfileChange}
          />
        )}
        {editor === 'username' && (
          <AccountNameModal
            key="username"
            profile={profile}
            onProfileChange={onProfileChange}
            close={() => setEditor(undefined)}
            notify={notify}
          />
        )}
        {editor === 'password' && (
          <PasswordChangeModal
            key="password"
            profile={profile}
            close={() => setEditor(undefined)}
            notify={notify}
          />
        )}
        {editor === 'delete' && (
          <DeleteAccountModal key="delete" close={() => setEditor(undefined)} />
        )}
        {logout && (
          <Confirm
            key="logout"
            title="退出登录"
            message="退出后将返回登录页，重新登录需要联网。本地工作空间数据会完整保留。"
            label="确认退出"
            action={onLogout}
            close={() => setLogout(false)}
            danger={false}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
