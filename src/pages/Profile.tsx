import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AccountAvatar } from '../components/AccountAvatar';
import { Confirm, Modal } from '../components/Modal';
import { RecoveryCodes } from '../components/RecoveryCodes';
import { useContentEntrance } from '../components/motion';
import { accountApi, type AccountProfile } from '../data/session';
import { errorMessage, useStore } from '../state';
import { formatDate } from '../presentation/view';

function ProfileField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field profile-field">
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
    <ProfileField label={label}>
      <input
        name={name}
        type="password"
        maxLength={256}
        autoComplete={fresh ? 'new-password' : 'current-password'}
        required
      />
    </ProfileField>
  );
}

async function loadAvatar(file: File) {
  if (file.size === 0 || file.size > 5 * 1024 * 1024) throw new Error('头像文件须在 5 MB 以内');
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const header = String.fromCharCode(...bytes);
  const png = header.startsWith('\x89PNG\r\n\x1a\n');
  const jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = header.startsWith('RIFF') && header.slice(8) === 'WEBP';
  if (!png && !jpg && !webp) throw new Error('头像只支持 PNG、JPG 和 WebP');
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('无法解码所选图片');
  });
  if ([image.width, image.height].some((length) => length > 4096)) {
    image.close();
    throw new Error('头像图片边长须在 4096 像素以内');
  }
  return image;
}

function AvatarCrop({
  image,
  close,
  onSaved,
}: {
  image: ImageBitmap;
  close: () => void;
  onSaved: (profile: AccountProfile) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(1);
  const [x, setX] = useState(50);
  const [y, setY] = useState(50);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const size = Math.min(image.width, image.height) / zoom;
    context.clearRect(0, 0, 256, 256);
    context.drawImage(
      image,
      ((image.width - size) * x) / 100,
      ((image.height - size) * y) / 100,
      size,
      size,
      0,
      0,
      256,
      256,
    );
  }, [image, x, y, zoom]);

  async function save() {
    const data = canvas.current?.toDataURL('image/png').split(',')[1];
    if (!data) return;
    setBusy(true);
    setError('');
    try {
      onSaved(await accountApi.avatar(data));
      close();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="裁剪头像" close={close} busy={busy}>
      <div className="modal-scroll profile-crop">
        <canvas ref={canvas} width={256} height={256} aria-label="头像裁剪预览" />
        <ProfileField label="缩放">
          <input
            type="range"
            min="1"
            max="3"
            step="0.05"
            value={zoom}
            onChange={(e) => setZoom(e.currentTarget.valueAsNumber)}
          />
        </ProfileField>
        <ProfileField label="水平位置">
          <input
            type="range"
            min="0"
            max="100"
            value={x}
            onChange={(e) => setX(e.currentTarget.valueAsNumber)}
          />
        </ProfileField>
        <ProfileField label="垂直位置">
          <input
            type="range"
            min="0"
            max="100"
            value={y}
            onChange={(e) => setY(e.currentTarget.valueAsNumber)}
          />
        </ProfileField>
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
        <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
          保存头像
        </button>
      </footer>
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
  const [busy, setBusy] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [image, setImage] = useState<ImageBitmap>();
  const [codes, setCodes] = useState<string[]>();
  const [logout, setLogout] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => image?.close(), [image]);

  async function act(section: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(section);
    setErrors((current) => ({ ...current, [section]: '' }));
    try {
      await action();
    } catch (error) {
      setErrors((current) => ({ ...current, [section]: errorMessage(error) }));
    } finally {
      setBusy(undefined);
    }
  }
  const alert = (section: string) =>
    errors[section] && (
      <p role="alert" className="form-error">
        {errors[section]}
      </p>
    );
  const updateProfile = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    void act('profile', async () => {
      onProfileChange(
        await accountApi.profile(String(values.get('username')), String(values.get('displayName'))),
      );
      notify('个人资料已保存');
    });
  };
  const updatePassword = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    void act('password', async () => {
      const password = String(values.get('newPassword'));
      if (password !== values.get('confirm')) throw new Error('两次输入的新密码不一致');
      await accountApi.changePassword(String(values.get('oldPassword')), password);
      form.reset();
      notify('密码已修改，已撤销记住的登录状态');
    });
  };
  const refreshCodes = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    void act('codes', async () => {
      const result = await accountApi.rotateCodes(String(values.get('password')));
      form.reset();
      setCodes(result);
    });
  };
  return (
    <div className="profile-page settings-page">
      <div className="page-heading">
        <h1>个人资料</h1>
      </div>
      <div className="settings-layout">
        <motion.section
          className="panel settings-section"
          variants={entrance}
          aria-labelledby="profile-identity"
        >
          <h2 id="profile-identity">基本资料</h2>
          <div className="profile-identity">
            <AccountAvatar large avatar={profile.avatar} />
            <div>
              <strong>{profile.display_name}</strong>
              <p>本机账户 · 创建于 {formatDate(profile.created_at.slice(0, 10))}</p>
            </div>
          </div>
          <div className="button-group">
            <input
              type="file"
              ref={picker}
              className="sr-only"
              tabIndex={-1}
              aria-label="头像图片"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) void act('profile', async () => setImage(await loadAvatar(file)));
              }}
            />
            <button type="button" disabled={!!busy} onClick={() => picker.current?.click()}>
              {profile.avatar ? '更换头像' : '上传头像'}
            </button>
            {profile.avatar && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() =>
                  void act('profile', async () => onProfileChange(await accountApi.avatar(null)))
                }
              >
                恢复默认头像
              </button>
            )}
          </div>
          <div className="profile-uid">
            <span>账户 UID</span>
            <code>{profile.uid}</code>
            <button
              type="button"
              onClick={() =>
                void act('profile', async () => {
                  await navigator.clipboard.writeText(profile.uid);
                  notify('账户 UID 已复制');
                })
              }
            >
              复制 UID
            </button>
          </div>
          <form className="profile-form" onSubmit={updateProfile}>
            <ProfileField label="显示名称">
              <input
                name="displayName"
                defaultValue={profile.display_name}
                maxLength={48}
                required
              />
            </ProfileField>
            <ProfileField label="账户名称">
              <input
                name="username"
                defaultValue={profile.username}
                maxLength={32}
                autoComplete="username"
                required
              />
            </ProfileField>
            {alert('profile')}
            <button type="submit" className="primary" disabled={!!busy}>
              保存资料
            </button>
          </form>
        </motion.section>

        <motion.section
          className="panel settings-section"
          variants={entrance}
          aria-labelledby="profile-security"
        >
          <h2 id="profile-security">账户安全</h2>
          <form className="profile-form" onSubmit={updatePassword}>
            <h3>修改密码</h3>
            <Password name="oldPassword" label="当前密码" />
            <Password name="newPassword" label="新密码" fresh />
            <Password name="confirm" label="确认新密码" fresh />
            {alert('password')}
            <button type="submit" disabled={!!busy}>
              修改密码
            </button>
          </form>
          <form className="profile-form profile-security-divider" onSubmit={refreshCodes}>
            <h3>恢复码</h3>
            <p className="field-hint">重新生成后，旧恢复码立即失效。</p>
            <Password name="password" label="输入密码以生成恢复码" />
            {alert('codes')}
            <button type="submit" disabled={!!busy}>
              生成新的恢复码
            </button>
          </form>
        </motion.section>

        <motion.section
          className="panel settings-section"
          variants={entrance}
          aria-labelledby="profile-actions"
        >
          <h2 id="profile-actions">账户操作</h2>
          <button type="button" className="profile-logout" onClick={() => setLogout(true)}>
            退出登录
          </button>
        </motion.section>
      </div>
      <AnimatePresence>
        {image && (
          <AvatarCrop
            key="crop"
            image={image}
            close={() => setImage(undefined)}
            onSaved={onProfileChange}
          />
        )}
        {codes && (
          <Modal key="codes" title="保存恢复码" busy close={() => {}}>
            <div className="modal-scroll profile-recovery">
              <RecoveryCodes codes={codes} done={() => setCodes(undefined)} />
            </div>
          </Modal>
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
