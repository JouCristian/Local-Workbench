import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AtSign,
  Camera,
  ChevronRight,
  Clock3,
  Cloud,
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
import {
  accountApi,
  type AccountProfile,
  type CloudLink,
  type CloudLinkPreview,
  type CloudLinkStatus,
} from '../data/session';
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

function CloudLinkEditor({
  profile,
  close,
  saved,
}: {
  profile: AccountProfile;
  close: () => void;
  saved: (link: CloudLink) => void;
}) {
  const [preview, setPreview] = useState<CloudLinkPreview>();
  const [activity, setActivity] = useState<'verifying' | 'confirming'>();
  const [rechecking, setRechecking] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const reverifyCancellation = useRef<Promise<void> | undefined>(undefined);
  const confirmation = preview?.confirmation;

  async function perform(next: NonNullable<typeof activity>, action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setActivity(next);
    setError('');
    try {
      await action();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      inFlight.current = false;
      setActivity(undefined);
    }
  }

  function dismiss() {
    void accountApi.cancelCloudLink().catch(() => {});
    close();
  }

  function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    form.reset();
    void perform('verifying', async () => {
      await reverifyCancellation.current;
      setPreview(
        await accountApi.cloudLinkPreview(
          String(fields.get('localPassword')),
          String(fields.get('email')),
          String(fields.get('cloudPassword')),
        ),
      );
    });
  }

  function reverify() {
    setRechecking(true);
    setPreview(undefined);
    setError('');
    reverifyCancellation.current = accountApi.cancelCloudLink().catch(() => {});
  }

  return (
    <Modal
      title="关联云端账户"
      busy={Boolean(activity)}
      close={dismiss}
      className="profile-edit-modal"
      elastic
    >
      {activity ? (
        <div className="modal-scroll profile-editor profile-link-progress">
          <div className="profile-link-status" role="status">
            <span className="account-handoff-spinner" aria-hidden="true" />
            <div>
              <strong>{activity === 'verifying' ? '正在验证账户…' : '正在保存关联…'}</strong>
              <p>
                {activity === 'verifying'
                  ? '正在核对本地与云端身份，并查询管理员审批。'
                  : '正在核对审批记录并保存关联。'}
              </p>
            </div>
          </div>
        </div>
      ) : preview ? (
        <div className="modal-form">
          <div className="modal-scroll profile-editor">
            <div className="profile-link-status" role="status">
              {confirmation ? <ShieldCheck aria-hidden="true" /> : <Clock3 aria-hidden="true" />}
              <div>
                <strong>{confirmation ? '管理员已批准' : '等待管理员审批'}</strong>
                <p>
                  {confirmation
                    ? '核对双方 UID 后即可确认关联。'
                    : '两端身份已验证。请等待管理员核对并批准这对 UID，期间可以关闭此窗口。'}
                </p>
              </div>
            </div>
            <Field label="本地账户">
              <span>
                {profile.username} · {preview.local_display_name}
              </span>
            </Field>
            <Field label="本地 UID">
              <code>{profile.uid}</code>
            </Field>
            <Field label="已验证云端账户">
              <span>
                {preview.account_name} · {preview.email}
              </span>
            </Field>
            <Field label="云端 UID">
              <code>{preview.cloud_user_id}</code>
            </Field>
            {confirmation && (
              <p className="field-hint">
                确认后将当前本地显示名称写入云端资料，并保存两端身份的关联。工作台业务数据仍保存在本机。
              </p>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </div>
          <footer className="modal-footer">
            {!confirmation && (
              <button type="button" onClick={dismiss}>
                关闭
              </button>
            )}
            <button type="button" onClick={reverify}>
              {confirmation ? '重新验证' : '已获批准，重新验证'}
            </button>
            {confirmation && (
              <button
                type="button"
                className="primary"
                onClick={() =>
                  void perform('confirming', async () => {
                    saved(await accountApi.confirmCloudLink(confirmation));
                    close();
                  })
                }
              >
                确认关联
              </button>
            )}
          </footer>
        </div>
      ) : (
        <form className="modal-form" onSubmit={verify}>
          <div className="modal-scroll profile-editor">
            <p className="field-hint">
              {rechecking
                ? '请再次输入两端凭据，以核对最新的管理员审批。'
                : '请先接受云端账户邀请，验证邮箱并完成个人资料登记。'}
            </p>
            <Password name="localPassword" label="本地账户密码" />
            <Field label="云端邮箱">
              <input name="email" type="email" autoComplete="off" maxLength={254} required />
            </Field>
            <Password name="cloudPassword" label="云端账户密码" />
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </div>
          <footer className="modal-footer">
            <button type="submit" className="primary">
              验证并预览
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
  const [cloudStatus, setCloudStatus] = useState<CloudLinkStatus>();
  const [cloudError, setCloudError] = useState('');
  const [linking, setLinking] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => image?.close(), [image]);
  useEffect(() => {
    let active = true;
    void accountApi
      .cloudLinkStatus()
      .then((value) => {
        if (active) setCloudStatus(value);
      })
      .catch((error) => {
        if (active) setCloudError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [profile.uid]);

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
      <motion.header className="profile-page-heading" variants={entrance}>
        <h1>个人资料</h1>
        <p>管理你的账户信息与安全设置</p>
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

      {(cloudStatus || cloudError) && (
        <motion.section
          className="profile-section"
          variants={entrance}
          aria-labelledby="profile-cloud"
        >
          <h2 id="profile-cloud">云端账户</h2>
          {cloudStatus?.link ? (
            <>
              <AccountRow
                label="已关联云端账户"
                value={cloudStatus.link.account_name}
                icon={Cloud}
                action={() =>
                  void act(async () => {
                    await navigator.clipboard.writeText(cloudStatus.link!.cloud_user_id);
                    notify('云端 UID 已复制');
                  })
                }
              />
              <p className="muted">本机独立登录 · 云端仅验证关联 · 业务数据未同步</p>
            </>
          ) : cloudStatus?.configured ? (
            <AccountRow
              label="关联云端账户"
              value="未关联"
              icon={Cloud}
              action={() => setLinking(true)}
            />
          ) : (
            <p className="muted">{cloudError || '当前桌面版本尚未配置云端认证。'}</p>
          )}
        </motion.section>
      )}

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
        {linking && (
          <CloudLinkEditor
            key="cloud-link"
            profile={profile}
            close={() => setLinking(false)}
            saved={(link) => {
              setCloudStatus({ configured: true, link });
              notify('云端身份已关联');
            }}
          />
        )}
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
