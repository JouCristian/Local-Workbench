import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AtSign,
  Camera,
  ChevronRight,
  Copy,
  Fingerprint,
  LockKeyhole,
  LogOut,
  ShieldCheck,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { AccountAvatar } from '../components/AccountAvatar';
import { AvatarCrop, loadAvatar } from '../components/AvatarCrop';
import { Confirm, Modal } from '../components/Modal';
import { RecoveryCodes } from '../components/RecoveryCodes';
import { useContentEntrance } from '../components/motion';
import { accountApi, type AccountProfile } from '../data/session';
import { errorMessage, useStore } from '../state';
import { formatDate } from '../presentation/view';

const avatarFormats = 'image/png,image/jpeg,image/webp';
type Edit = 'displayName' | 'username' | 'password' | 'recovery';
const titles: Record<Edit, string> = {
  displayName: '修改显示名称',
  username: '修改账户名称',
  password: '修改密码',
  recovery: '账户恢复码',
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Password({
  name,
  label,
  fresh = false,
}: {
  name: string;
  label: string;
  fresh?: boolean;
}) {
  return (
    <Field label={label}>
      <input
        name={name}
        type="password"
        maxLength={256}
        autoComplete={fresh ? 'new-password' : 'current-password'}
        required
      />
    </Field>
  );
}

function AccountRow({
  label,
  value,
  icon: Icon,
  action,
  copy = false,
}: {
  label: string;
  value: string;
  icon: LucideIcon;
  action: () => void;
  copy?: boolean;
}) {
  return (
    <button
      type="button"
      className="profile-row"
      aria-label={copy ? '复制 UID' : undefined}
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

function AccountEditor({
  kind,
  profile,
  onProfileChange,
  close,
  notify,
}: {
  kind: Edit;
  profile: AccountProfile;
  onProfileChange: (value: AccountProfile) => void;
  close: () => void;
  notify: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [codes, setCodes] = useState<string[]>();
  const identity = kind === 'displayName' || kind === 'username';
  const title = titles[kind];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (identity) {
        const value = String(values.get('value'));
        onProfileChange(
          await accountApi.profile(
            kind === 'username' ? value : profile.username,
            kind === 'displayName' ? value : profile.display_name,
          ),
        );
        notify('个人资料已保存');
      } else if (kind === 'password') {
        const password = String(values.get('newPassword'));
        if (password !== values.get('confirm')) throw new Error('两次输入的新密码不一致');
        await accountApi.changePassword(String(values.get('oldPassword')), password);
        notify('密码已修改，已撤销记住的登录状态');
      } else {
        setCodes(await accountApi.rotateCodes(String(values.get('password'))));
        return;
      }
      close();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={codes ? '保存恢复码' : title}
      close={close}
      busy={busy || !!codes}
      className="profile-edit-modal"
      elastic
    >
      {codes ? (
        <div className="modal-scroll profile-editor">
          <RecoveryCodes codes={codes} done={close} />
        </div>
      ) : (
        <form className="modal-form" onSubmit={(event) => void submit(event)}>
          <div className="modal-scroll profile-editor">
            {identity ? (
              <Field label={kind === 'username' ? '账户名称' : '显示名称'}>
                <input
                  name="value"
                  defaultValue={kind === 'username' ? profile.username : profile.display_name}
                  maxLength={kind === 'username' ? 32 : 48}
                  autoComplete={kind === 'username' ? 'username' : 'off'}
                  required
                />
              </Field>
            ) : kind === 'password' ? (
              <>
                <Password name="oldPassword" label="当前密码" />
                <Password name="newPassword" label="新密码" fresh />
                <Password name="confirm" label="确认新密码" fresh />
              </>
            ) : (
              <>
                <p className="field-hint">
                  恢复码仅在生成时显示。生成新恢复码后，旧的一批立即失效。
                </p>
                <Password name="password" label="输入密码以生成恢复码" />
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
            <button type="submit" className="primary" disabled={busy}>
              {identity ? '保存资料' : kind === 'password' ? '保存新密码' : '生成新的恢复码'}
            </button>
          </footer>
        </form>
      )}
    </Modal>
  );
}

export function Profile({
  profile,
  onProfileChange,
  onLogout,
  mobileSection,
  overviewActions,
}: {
  profile: AccountProfile;
  onProfileChange: (profile: AccountProfile) => void;
  onLogout: () => Promise<void>;
  mobileSection?: 'overview' | 'info' | 'security';
  overviewActions?: React.ReactNode;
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
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function selectFile(file: File) {
    void act(async () => setImage(await loadAvatar(file)));
  }

  return (
    <div className="profile-page">
      {!mobileSection && (
        <motion.header className="profile-page-heading" variants={entrance}>
          <h1>个人资料</h1>
          <p>管理你的账户信息与安全设置</p>
        </motion.header>
      )}

      {(!mobileSection || mobileSection === 'overview') && (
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
            <strong>{profile.display_name}</strong>
            <div className="profile-identity-meta">
              <span>@{profile.username}</span>
              <span
                className="profile-account-type"
                title={`创建于 ${formatDate(profile.created_at.slice(0, 10))}`}
              >
                本机账户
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
      )}

      {error && !image && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {(!mobileSection || mobileSection === 'info') && (
        <motion.section
          className="profile-section"
          variants={entrance}
          aria-labelledby="profile-info"
        >
          <h2 id="profile-info">账户信息</h2>
          <AccountRow
            label="显示名称"
            value={profile.display_name}
            icon={UserRound}
            action={() => setEditor('displayName')}
          />
          <AccountRow
            label="账户名称"
            value={profile.username}
            icon={AtSign}
            action={() => setEditor('username')}
          />
          <AccountRow
            label="账户 UID"
            value={profile.uid}
            icon={Fingerprint}
            copy
            action={() =>
              void act(async () => {
                await navigator.clipboard.writeText(profile.uid);
                notify('账户 UID 已复制');
              })
            }
          />
        </motion.section>
      )}

      {(!mobileSection || mobileSection === 'security') && (
        <motion.section
          className="profile-section"
          variants={entrance}
          aria-labelledby="profile-security"
        >
          <h2 id="profile-security">安全与登录</h2>
          <AccountRow
            label="登录密码"
            value="修改密码"
            icon={LockKeyhole}
            action={() => setEditor('password')}
          />
          <AccountRow
            label="账户恢复码"
            value="查看与管理"
            icon={ShieldCheck}
            action={() => setEditor('recovery')}
          />
        </motion.section>
      )}

      {overviewActions}
      {(!mobileSection || mobileSection === 'overview') && (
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
      )}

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
        {editor && (
          <AccountEditor
            key={editor}
            kind={editor}
            profile={profile}
            onProfileChange={onProfileChange}
            close={() => setEditor(undefined)}
            notify={notify}
          />
        )}
        {logout && (
          <Confirm
            key="logout"
            title="退出登录"
            message="退出后将返回登录页，工作空间数据会保留。"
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
