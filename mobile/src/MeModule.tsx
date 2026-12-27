import {DocumentSkeleton} from './AuthLegalSheet'
import {AssistantDeleteDialog as SyncDialog} from './AssistantDeleteDialog'
import {status,syncAssistant} from './assistant-sync'
import {FocusEditor as RecoveryEditor} from './FocusEditor'
import {persist as recoverRecord,type FocusRecord as RecoveryRecord} from './focus-records'
import {subscribePendingCount} from './offline-queue'
import {DangerAction} from './DangerAction';
import {NameSheet} from './NameSheet';

import {PasswordSheet} from './PasswordSheet';
import { IosSwitch } from './IosSwitch';
import { PlatformSelect } from './IosPickers';
import { isNativeAndroidApp } from './android-bridge';
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  Activity,
  AppWindow,
  AtSign,
  Camera,
  Check,
  ChevronRight,
  CircleDashed,
  Cloud,
  CloudOff,
  CreditCard,
  Database,
  FileCode2,
  Github,
  HardDrive,
  Info,
  Layers,
  LayoutGrid,
  Link2,
  Lock,
  Mail,
  Pipette,
  RefreshCw,
  Send,
  Share,
  Smartphone,
  Sparkles,
  SquarePlus,
  Trash2,
  User,
} from 'lucide-react';
import welcomeMarkDark from '../../src/assets/welcome-mark-dark.svg';
import welcomeMarkLight from '../../src/assets/welcome-mark.svg';
import {
  contactItems,
  getContactIconUrl,
  subscribeContactIcons,
} from './contact-icons';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import { prefersReducedMotionNow } from './AuthFlow';
import { useAiSettingsKeyboard } from './use-ai-settings-keyboard';
import { MobileSheet } from './MobileSheet';
import { AuthLegalSheet, type LegalDocument } from './AuthLegalSheet';
import { cloudAvatar, useCloudAccount, type CloudAccount } from './cloud-auth';
import { workspaceLabel, type WorkspaceView } from './cloud-workspace';
import { meLinks } from './navigation';
import {
  DeepSeekFailure,
  deepSeekModelLabel,
  deepSeekModels,
  streamDeepSeek,
  validDeepSeekKey,
  type DeepSeekModel,
  type DeepSeekSession,
} from './assistant-deepseek';
import { openInstallPrompt, useInstallPrompt, useOfflineReady } from './platform';
import {
  accentOptions,
  themeLabels,
  transitionLabels,
  type MobilePreferences,
  type ResolvedTheme,
  type ThemeMode,
  type TransitionStyle,
} from './preferences';
import './me.css';

const GITHUB_URL = 'https://github.com/JouCristian/Local-Workbench';

async function prepareAvatar(file: File) {
  if (file.size > 5 * 1024 * 1024) throw new Error('图片须在 5 MB 以内。');
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) &&
    (file.type || !/\.(png|jpe?g|webp)$/i.test(file.name))
  ) {
    throw new Error('请选择 PNG、JPG 或 WebP 图片。');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => {
      throw new Error('无法读取这张图片。');
    });
    const size = Math.min(image.naturalWidth, image.naturalHeight);
    if (!size || Math.max(image.naturalWidth, image.naturalHeight) > 4096)
      throw new Error('图片边长须在 4096 像素以内。');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理这张图片。');
    context.drawImage(
      image,
      (image.naturalWidth - size) / 2,
      (image.naturalHeight - size) / 2,
      size,
      size,
      0,
      0,
      256,
      256,
    );
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function BrandMark({
  resolvedTheme,
  size = 26,
  className,
}: {
  resolvedTheme: ResolvedTheme;
  size?: number;
  className?: string;
}) {
  return (
    <img
      src={resolvedTheme === 'light' ? welcomeMarkLight : welcomeMarkDark}
      alt=""
      width={size}
      height={size}
      className={className ? `me-brand-mark ${className}` : 'me-brand-mark'}
      decoding="async"
    />
  );
}

function DefaultAvatar({ size, url }: { size: 'sm' | 'md' | 'lg'; url?: string }) {
  return (
    <span className={`me-avatar me-avatar-${size}`} aria-hidden="true">
      <svg viewBox="0 0 64 64" fill="none">
        <circle cx="32" cy="24" r="11" fill="currentColor" />
        <path
          d="M12.5 55.5C15.2 44.8 22.8 39 32 39C41.2 39 48.8 44.8 51.5 55.5"
          fill="currentColor"
        />
      </svg>
      {url && (
        <img
          src={url}
          alt=""
          referrerPolicy="no-referrer"
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      )}
    </span>
  );
}

function SettingsGroup({
  title,
  footer,
  children,
}: {
  title?: string;
  footer?: string;
  children: ReactNode;
}) {
  return (
    <section className="me-section">
      {title && <h2 className="me-section-title">{title}</h2>}
      <div className="me-card">{children}</div>
      {footer && <p className="me-section-footer">{footer}</p>}
    </section>
  );
}

type IconTone = 'neutral' | 'blue' | 'muted';

interface SettingsRowProps {
  icon: ReactNode;
  iconTone?: IconTone;
  label: string;
  value?: ReactNode;
  valueTone?: 'secondary' | 'accent' | 'muted';
  href?: string;
  external?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  chevron?: boolean;
  trailing?: ReactNode;
}

function SettingsRow({
  icon,
  iconTone = 'neutral',
  label,
  value,
  valueTone = 'secondary',
  href,
  external = false,
  onClick,
  disabled = false,
  chevron = false,
  trailing,
}: SettingsRowProps) {
  const inner = (
    <>
      <span className={`me-row-icon me-tone-${iconTone}`} aria-hidden="true">
        {icon}
      </span>
      <span className="me-row-label">{label}</span>
      <span className="me-row-trailing">
        {value !== undefined && (
          <span className={`me-row-value me-value-${valueTone}`}>{value}</span>
        )}
        {trailing}
        {chevron && <ChevronRight className="me-row-chevron" aria-hidden="true" />}
      </span>
    </>
  );

  if (href && !disabled) {
    return (
      <a
        href={href}
        className="me-row me-row-interactive"
        target={external ? '_blank' : undefined}
        rel={external ? 'noopener noreferrer' : undefined}
      >
        {inner}
      </a>
    );
  }
  if (onClick && !disabled) {
    return (
      <button type="button" className="me-row me-row-interactive" onClick={onClick}>
        {inner}
      </button>
    );
  }
  return (
    <div
      className="me-row"
      data-disabled={disabled || undefined}
      aria-disabled={disabled || undefined}
    >
      {inner}
    </div>
  );
}

function detectDeviceType(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'iPad';
  }
  if (/Android/i.test(ua)) return 'Android';
  return '桌面浏览器';
}

function readReleaseLabel(): string {
  const release = document.querySelector<HTMLMetaElement>(
    'meta[name="workbench-release"]',
  )?.content;
  return import.meta.env.PROD && release && release !== 'development'
    ? release.slice(0, 8)
    : '开发版';
}

/* -------------------------------------------------------------------------- */
/* 图 1：我的（主页面）                                                        */
/* -------------------------------------------------------------------------- */
export function MeHomeHeader({
  title="我的",
  resolvedTheme,
  online,
}: {
  resolvedTheme: ResolvedTheme;
  title?:string;
  online: boolean;
}) {
  return (
    <header className="top-nav me-home-heading">
      <div className="me-home-title">
        <BrandMark resolvedTheme={resolvedTheme} size={28} className="me-home-logo" />
        <h1>{title}</h1>
        <span aria-hidden="true">· Workbench</span>
      </div>
      {!online && (
        <span className="offline-pill" role="status">
          <CloudOff aria-hidden="true" />
          离线
        </span>
      )}
    </header>
  );
}

function useSyncLabel(workspace:WorkspaceView,uid?:string){
 const [,tick]=useState(0)
 useEffect(()=>{
 const update=()=>tick(n=>n+1)
 window.addEventListener('wb-sync-state',update)
 return ()=>window.removeEventListener('wb-sync-state',update)
 },[])
 const current=workspaceLabel(workspace)
 if(!uid||current!=='已同步')return current
 const states=[status(uid,'history'),status(uid,'memory')]
 if(states.includes('需要核对'))return '需要核对'
 if(states.some(v=>v.includes('未完成')))return '同步未完成'
 if(states.some(v=>v!=='已同步'))return '同步中'
 return current
}
function SyncText({workspace,uid}:{workspace:WorkspaceView;uid?:string}){
 const label=useSyncLabel(workspace,uid)
 return <span className={label==='已同步'?'me-synced':undefined}>{label}</span>
}
export function MeHomePage({
  preferences,
  standalone,
  workspace,
  deepSeek,
}: {
  preferences: MobilePreferences;
  standalone: boolean;
  workspace: WorkspaceView;
  deepSeek: DeepSeekSession | null;
}) {
  const { state } = useCloudAccount();
  const profile = state.status === 'ready' ? state.profile : undefined;
  const demo = state.status === 'disabled';
  const syncLabel=useSyncLabel(workspace,profile?.id)
  return (
    <div className="me-page me-home">
      <a href={meLinks['me-profile']} className="me-profile-card">
        <DefaultAvatar
          size="md"
          url={profile && cloudAvatar(profile.avatar_url, profile.avatar_image)}
        />
        <div className="me-profile-meta">
          <div className="me-profile-name-row">
            <strong>{profile?.account_name ?? (demo ? localAccountName() : '云端账户')}</strong>
            <span className="me-pill" data-tone={profile ? 'signed-in' : undefined}>
              {profile ? '已登录' : demo ? '本机体验' : '账户管理'}
            </span>
          </div>
          <p>
            {profile ? profile.email : '演示空间 · 暂未同步'}
          </p>
        </div>
        <ChevronRight className="me-row-chevron" aria-hidden="true" />
      </a>

      <SettingsGroup title="偏好">
        <SettingsRow
          icon={<Pipette />}
          label="外观与动效"
          value={themeLabels[preferences.themeMode]}
          href={meLinks['me-appearance']}
          chevron
        />
        <SettingsRow
          icon={<Sparkles />}
          label="AI 模型与 API"
          value={deepSeek ? deepSeekModelLabel(deepSeek.model) : '未连接'}
          valueTone={deepSeek ? 'accent' : 'secondary'}
          href={meLinks['me-ai']}
          chevron
        />
      </SettingsGroup>

      <SettingsGroup title="数据">
        <SettingsRow
          icon={<Database />}
          label="数据与同步"
          value={workspace.phase === 'demo' ? '未启用' : syncLabel === '已同步' || syncLabel === '同步中' ? undefined : syncLabel}
          href={meLinks['me-data']}
          chevron
        />
        <SettingsRow
          icon={<Smartphone />}
          label="安装与设备"
          value={standalone ? '已安装' : '未安装'}
          href={meLinks['me-device']}
          chevron
        />
      </SettingsGroup>

      <SettingsGroup title="更多">
        <SettingsRow
          icon={<Info />}
          label="关于 Local Workbench"
          href={meLinks['me-about']}
          chevron
        />
      </SettingsGroup>

      <p className="me-bottom-caption">Local Workbench · 开源项目</p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 图 2：个人资料                                                              */
/* -------------------------------------------------------------------------- */
function localAccountName(){
  try{return localStorage.getItem('wb:local-profile-name') || '本机用户'}catch{return '本机用户'}
}
export function ProfilePage({ workspace }: { workspace: WorkspaceView }) {
  const cloud = useCloudAccount();
  const [editingName,editName]=useState(false)
  if (cloud.state.status !== 'disabled')
    return <CloudAccountPage cloud={cloud} workspace={workspace} />;
  return <div className="me-page me-subpage"><SettingsGroup title="基本信息">
    <SettingsRow icon={<AtSign/>} label="本机账户名称" value={localAccountName()} chevron onClick={()=>editName(true)}/>
    {editingName&&<NameSheet label="本机账户名称" value={localAccountName()} save={async name=>localStorage.setItem('wb:local-profile-name',name)} dismiss={()=>editName(false)}/>}
    <SettingsRow icon={<Cloud/>} label="云端同步" value="未启用"/>
  </SettingsGroup><p className="me-page-footnote">本机名称仅保存在当前设备。连接云端账户后可同步资料与头像。</p></div>
}

type SignedOutFlow = 'login' | 'register' | 'reset';
type RegisterStep = 'email' | 'otp' | 'name' | 'password';
type ResetStep = 'email' | 'otp' | 'password';
const RESEND_COOLDOWN_SECONDS = 60;

const emailLinkLabels = {
  invite: { title: '确认测试账户邀请', accept: '继续设置密码' },
  recovery: { title: '确认密码重置链接', accept: '继续重置密码' },
  signup: { title: '确认邮箱验证链接', accept: '继续验证邮箱' },
};

function CloudAccountPage({ cloud, workspace }: { cloud: CloudAccount; workspace: WorkspaceView }) {
  const { state, notice } = cloud;
  const [flow, setFlow] = useState<SignedOutFlow>('login');
  const [regStep, setRegStep] = useState<RegisterStep>('email');
  const [regEmail, setRegEmail] = useState('');
  const [regName, setRegName] = useState('');

  const [resetStep, setResetStep] = useState<ResetStep>('email');
  const [resetEmail, setResetEmail] = useState('');

  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [activeSheet, setActiveSheet] = useState<'name' | 'password' | 'avatar' | null>(
    null,
  );
  const [avatarDraft, setAvatarDraft] = useState<string>();
  const avatarInput = useRef<HTMLInputElement>(null);
  const avatarSave = useSaveFeedback();
  const avatarFeedback = avatarSave.phase;
  const avatarHadReset = useRef(false);


  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((value) => (value > 1 ? value - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  useEffect(() => {
    if (state.status !== 'register-resume') return;
    setFlow('register');
    setRegEmail(state.email);
    setRegName(state.accountName);
    setRegStep(state.accountName && !state.passwordReady ? 'password' : 'name');
  }, [state]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作未完成，请重试。');
    } finally {
      setBusy(false);
    }
  }

  function saveAvatar(image: string | null, hadResetAction: boolean) {
    void run(async () => {
      avatarHadReset.current = hadResetAction;
      await avatarSave.run(() => cloud.updateAvatar(image));
      setAvatarDraft(undefined);
    });
  }

  function renderSignedOutForm() {
    if (state.status === 'setup') {
      return (
        <form
          className="me-cloud-form"
          key="setup"
          onSubmit={(event) => {
            event.preventDefault();
            const target = event.currentTarget;
            const name = String(new FormData(target).get('name') ?? '');
            void run(async () => {
              await cloud.setup(name);
              target.reset();
            });
          }}
        >
          <label>
            账户名称
            <input
              name="name"
              autoComplete="off"
              autoCapitalize="none"
              defaultValue={state.name}
              maxLength={32}
              required
            />
          </label>
          {error && (
            <p role="alert" className="me-sheet-text">
              {error}
            </p>
          )}
          <button type="submit" className="workbench-detail-button" disabled={busy}>
            保存账户名称
          </button>
        </form>
      );
    }

    if (state.status === 'invite' || state.status === 'recovery') {
      return (
        <form
          className="me-cloud-form"
          key={state.status}
          onSubmit={(event) => {
            event.preventDefault();
            const target = event.currentTarget;
            const fields = new FormData(target);
            const password = String(fields.get('password') ?? '');
            const confirm = String(fields.get('confirm') ?? '');
            void run(async () => {
              if (password !== confirm) throw new Error('两次输入的密码不一致。');
              await cloud.completeLinkPassword(password);
              target.reset();
            });
          }}
        >
          <label>
            新密码
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
            />
          </label>
          <label>
            确认密码
            <input
              name="confirm"
              type="password"
              autoComplete="new-password"
              maxLength={128}
              required
            />
          </label>
          {error && (
            <p role="alert" className="me-sheet-text">
              {error}
            </p>
          )}
          <button type="submit" className="workbench-detail-button" disabled={busy}>
            {state.status === 'invite' ? '设置密码' : '保存新密码'}
          </button>
        </form>
      );
    }

    const resumingRegister = state.status === 'register-resume';
    const currentFlow: SignedOutFlow = resumingRegister ? 'register' : flow;
    const passwordReady = resumingRegister && state.passwordReady;

    if (currentFlow === 'login') {
      return (
        <form
          className="me-cloud-form"
          key="login"
          onSubmit={(event) => {
            event.preventDefault();
            const target = event.currentTarget;
            const fields = new FormData(target);
            void run(async () => {
              await cloud.login(
                String(fields.get('email') ?? ''),
                String(fields.get('password') ?? ''),
              );
              target.reset();
            });
          }}
        >
          <label>
            邮箱
            <input
              name="email"
              type="email"
              autoComplete="username"
              autoCapitalize="none"
              maxLength={254}
              required
            />
          </label>
          <label>
            密码
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              maxLength={128}
              required
            />
          </label>
          {error && (
            <p role="alert" className="me-sheet-text">
              {error}
            </p>
          )}
          <button type="submit" className="workbench-detail-button" disabled={busy}>
            登录
          </button>
        </form>
      );
    }

    if (currentFlow === 'register') {
      if (regStep === 'email' && !resumingRegister) {
        return (
          <form
            className="me-cloud-form"
            key="reg-email"
            onSubmit={(event) => {
              event.preventDefault();
              const email = String(new FormData(event.currentTarget).get('email') ?? '');
              void run(async () => {
                const normalized = await cloud.registerStart(email);
                setRegEmail(normalized);
                setRegName('');
                setCooldown(RESEND_COOLDOWN_SECONDS);
                setRegStep('otp');
              });
            }}
          >
            <label>
              邮箱
              <input
                name="email"
                type="email"
                defaultValue={regEmail}
                autoComplete="username"
                autoCapitalize="none"
                maxLength={254}
                required
              />
            </label>
            {error && (
              <p role="alert" className="me-sheet-text">
                {error}
              </p>
            )}
            <button type="submit" className="workbench-detail-button" disabled={busy}>
              发送验证码
            </button>
          </form>
        );
      }

      if (regStep === 'otp' && !resumingRegister) {
        return (
          <form
            className="me-cloud-form"
            key="reg-otp"
            onSubmit={(event) => {
              event.preventDefault();
              const code = String(new FormData(event.currentTarget).get('code') ?? '');
              void run(async () => {
                const verifiedEmail = await cloud.registerVerify(regEmail, code);
                setRegEmail(verifiedEmail);
                setRegStep('name');
              });
            }}
          >
            <label>
              验证邮箱
              <input value={regEmail} readOnly />
            </label>
            <label>
              邮箱验证码
              <input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
              />
            </label>
            {error && (
              <p role="alert" className="me-sheet-text">
                {error}
              </p>
            )}
            <button type="submit" className="workbench-detail-button" disabled={busy}>
              验证邮箱
            </button>
          </form>
        );
      }

      if (regStep === 'name') {
        const targetEmail = resumingRegister ? state.email : regEmail;
        return (
          <form
            className="me-cloud-form"
            key="reg-name"
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get('name') ?? '');
              void run(async () => {
                if (passwordReady) {
                  await cloud.registerComplete(name, '');
                  return;
                }
                const confirmed = await cloud.registerSetName(name);
                setRegName(confirmed);
                setRegStep('password');
              });
            }}
          >
            <label>
              已验证邮箱
              <input value={targetEmail} readOnly />
            </label>
            <label>
              账户名称
              <input
                name="name"
                autoComplete="off"
                autoCapitalize="none"
                defaultValue={resumingRegister ? state.accountName : regName}
                maxLength={32}
                required
              />
            </label>
            {error && (
              <p role="alert" className="me-sheet-text">
                {error}
              </p>
            )}
            <button type="submit" className="workbench-detail-button" disabled={busy}>
              {passwordReady ? '完成设置' : '下一步'}
            </button>
          </form>
        );
      }

      const activeName = regName || (resumingRegister ? state.accountName : '');
      return (
        <form
          className="me-cloud-form"
          key="reg-password"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const password = String(fields.get('password') ?? '');
            const confirm = String(fields.get('confirm') ?? '');
            void run(async () => {
              if (password !== confirm) throw new Error('两次输入的密码不一致。');
              try {
                await cloud.registerComplete(activeName, password);
              } catch (err) {
                const msg = err instanceof Error ? err.message : '';
                if (
                  msg.includes('账户名称已被使用') ||
                  msg.includes('不可用') ||
                  msg.includes('已保留')
                ) {
                  setRegStep('name');
                }
                throw err;
              }
            });
          }}
        >
          <label>
            账户名称
            <input value={activeName} readOnly />
          </label>
          <label>
            密码
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
            />
          </label>
          <label>
            确认密码
            <input
              name="confirm"
              type="password"
              autoComplete="new-password"
              maxLength={128}
              required
            />
          </label>
          {error && (
            <p role="alert" className="me-sheet-text">
              {error}
            </p>
          )}
          <button type="submit" className="workbench-detail-button" disabled={busy}>
            完成注册
          </button>
        </form>
      );
    }

    // Forgot password (`reset`)
    if (resetStep === 'email') {
      return (
        <form
          className="me-cloud-form"
          key="reset-email"
          onSubmit={(event) => {
            event.preventDefault();
            const email = String(new FormData(event.currentTarget).get('email') ?? '');
            void run(async () => {
              const normalized = await cloud.passwordResetStart(email);
              setResetEmail(normalized);
              setCooldown(RESEND_COOLDOWN_SECONDS);
              setResetStep('otp');
            });
          }}
        >
          <label>
            邮箱
            <input
              name="email"
              type="email"
              defaultValue={resetEmail}
              autoComplete="username"
              autoCapitalize="none"
              maxLength={254}
              required
            />
          </label>
          {error && (
            <p role="alert" className="me-sheet-text">
              {error}
            </p>
          )}
          <button type="submit" className="workbench-detail-button" disabled={busy}>
            发送验证码
          </button>
        </form>
      );
    }

    if (resetStep === 'otp') {
      return (
        <form
          className="me-cloud-form"
          key="reset-otp"
          onSubmit={(event) => {
            event.preventDefault();
            const code = String(new FormData(event.currentTarget).get('code') ?? '');
            void run(async () => {
              await cloud.passwordResetVerify(resetEmail, code);
              setResetStep('password');
            });
          }}
        >
          <label>
            接收邮箱
            <input value={resetEmail} readOnly />
          </label>
          <label>
            邮箱验证码
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
            />
          </label>
          {error && (
            <p role="alert" className="me-sheet-text">
              {error}
            </p>
          )}
          <button type="submit" className="workbench-detail-button" disabled={busy}>
            验证验证码
          </button>
        </form>
      );
    }

    return (
      <form
        className="me-cloud-form"
        key="reset-password"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const password = String(fields.get('password') ?? '');
          const confirm = String(fields.get('confirm') ?? '');
          void run(async () => {
            if (password !== confirm) throw new Error('两次输入的密码不一致。');
            await cloud.passwordResetComplete(password);
            setFlow('login');
            setResetStep('email');
          });
        }}
      >
        <label>
          新密码
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            maxLength={128}
            required
          />
        </label>
        <label>
          确认密码
          <input
            name="confirm"
            type="password"
            autoComplete="new-password"
            maxLength={128}
            required
          />
        </label>
        {error && (
          <p role="alert" className="me-sheet-text">
            {error}
          </p>
        )}
        <button type="submit" className="workbench-detail-button" disabled={busy}>
          保存新密码
        </button>
      </form>
    );
  }

  if (state.status !== 'ready') {
    const resumingRegister = state.status === 'register-resume';
    const currentFlow: SignedOutFlow = resumingRegister ? 'register' : flow;
    const sectionTitle =
      state.status === 'setup'
        ? '设置账户名称'
        : state.status === 'invite'
          ? '设置密码'
          : state.status === 'recovery'
            ? '保存新密码'
            : currentFlow === 'register'
              ? '创建邮箱账户'
              : currentFlow === 'reset'
                ? '重设密码'
                : '邮箱账户登录';
    const sectionFooter =
      state.status === 'setup'
        ? state.message
        : state.status === 'register-resume'
          ? (state.message ?? '已恢复上次验证进度，请继续完成账户名称与密码设置。')
          : currentFlow === 'login'
            ? '与 Windows 桌面端共用同一套邮箱与密码。'
            : undefined;

    return (
      <div className="me-page me-subpage">
        {notice && (
          <p className="me-page-footnote" role="status">
            {notice}
          </p>
        )}
        {state.status === 'loading' ? (
          <p role="status" className="me-page-footnote">
            正在检查云端会话…
          </p>
        ) : state.status === 'confirmation' ? (
          <SettingsGroup title={emailLinkLabels[state.mode].title}>
            {state.needsEmail ? (
              <form
                className="me-cloud-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const email = String(new FormData(event.currentTarget).get('email') ?? '');
                  void run(() => cloud.finishLink(true, email));
                }}
              >
                <label>
                  接收邮件的邮箱
                  <input
                    name="email"
                    type="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    maxLength={254}
                    required
                  />
                </label>
                <button type="submit" className="workbench-detail-button" disabled={busy}>
                  {emailLinkLabels[state.mode].accept}
                </button>
              </form>
            ) : (
              <SettingsRow
                icon={<Check />}
                label={emailLinkLabels[state.mode].accept}
                onClick={() => void run(() => cloud.finishLink(true))}
                disabled={busy}
              />
            )}
            <SettingsRow
              icon={<User />}
              label="取消"
              onClick={() => void run(() => cloud.finishLink(false))}
              disabled={busy}
            />
            {error && (
              <p role="alert" className="me-sheet-text">
                {error}
              </p>
            )}
          </SettingsGroup>
        ) : state.status === 'error' ? (
          <SettingsGroup title="云端账户" footer={state.message}>
            <SettingsRow
              icon={<Cloud />}
              label="重新连接"
              onClick={() => void run(cloud.retry)}
              disabled={busy}
            />
            <SettingsRow
              icon={<Lock />}
              label="退出云端登录"
              onClick={() => void run(cloud.logout)}
              disabled={busy}
            />
            {error && (
              <p role="alert" className="me-sheet-text">
                {error}
              </p>
            )}
          </SettingsGroup>
        ) : (
          <>
            <SettingsGroup title={sectionTitle} footer={sectionFooter}>
              {renderSignedOutForm()}
            </SettingsGroup>

            {(state.status === 'signed-out' || state.status === 'register-resume') && (
              <SettingsGroup>
                {currentFlow === 'login' && (
                  <>
                    <SettingsRow
                      icon={<User />}
                      label="注册账户"
                      chevron
                      onClick={() => {
                        setError('');
                        cloud.clearNotice();
                        setRegStep('email');
                        setFlow('register');
                      }}
                    />
                    <SettingsRow
                      icon={<Lock />}
                      label="忘记密码"
                      chevron
                      onClick={() => {
                        setError('');
                        cloud.clearNotice();
                        setResetStep('email');
                        setFlow('reset');
                      }}
                    />
                  </>
                )}

                {currentFlow === 'register' && regStep === 'otp' && !resumingRegister && (
                  <SettingsRow
                    icon={<RefreshCw />}
                    label={cooldown > 0 ? `重新发送验证码 (${cooldown}s)` : '重新发送验证码'}
                    disabled={busy || cooldown > 0}
                    onClick={() =>
                      void run(async () => {
                        await cloud.registerResend(regEmail);
                        setCooldown(RESEND_COOLDOWN_SECONDS);
                      })
                    }
                  />
                )}

                {currentFlow === 'register' && regStep === 'password' && (
                  <SettingsRow
                    icon={<AtSign />}
                    label="修改账户名称"
                    disabled={busy}
                    onClick={() => {
                      setError('');
                      setRegStep('name');
                    }}
                  />
                )}

                {currentFlow === 'register' && (resumingRegister || regStep !== 'email') && (
                  <SettingsRow
                    icon={<Mail />}
                    label="更换邮箱"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await cloud.cancelRegistration();
                        setRegEmail('');
                        setRegName('');
                        setCooldown(0);
                        setRegStep('email');
                        setFlow('register');
                      })
                    }
                  />
                )}

                {currentFlow === 'reset' && resetStep === 'otp' && (
                  <>
                    <SettingsRow
                      icon={<RefreshCw />}
                      label={cooldown > 0 ? `重新发送验证码 (${cooldown}s)` : '重新发送验证码'}
                      disabled={busy || cooldown > 0}
                      onClick={() =>
                        void run(async () => {
                          await cloud.passwordResetStart(resetEmail);
                          setCooldown(RESEND_COOLDOWN_SECONDS);
                        })
                      }
                    />
                    <SettingsRow
                      icon={<Mail />}
                      label="更换邮箱"
                      disabled={busy}
                      onClick={() => {
                        setError('');
                        setResetStep('email');
                      }}
                    />
                  </>
                )}

                {currentFlow !== 'login' && !resumingRegister && (
                  <SettingsRow
                    icon={<User />}
                    label="返回登录"
                    disabled={busy}
                    onClick={() => {
                      setError('');
                      setFlow('login');
                    }}
                  />
                )}
              </SettingsGroup>
            )}

            {(state.status === 'setup' ||
              state.status === 'invite' ||
              state.status === 'recovery') && (
              <SettingsGroup>
                <SettingsRow
                  icon={<Lock />}
                  label="退出云端登录"
                  onClick={() => void run(cloud.logout)}
                  disabled={busy}
                />
              </SettingsGroup>
            )}
          </>
        )}
        <p className="me-page-footnote">
          未完成登录时，工作台与日程展示本机演示数据。 <a href="/privacy.html">隐私政策</a>
        </p>
      </div>
    );
  }

  const { profile } = state;
  const avatar = cloudAvatar(profile.avatar_url, profile.avatar_image);
  const pendingAvatar = avatarDraft !== avatar ? avatarDraft : undefined;
  const avatarLocked = busy || avatarFeedback !== null;
  const showAvatarCheck = avatarFeedback === 'drawing' || avatarFeedback === 'returning';
  const avatarAction = pendingAvatar ? '保存头像' : '更换头像';
  const showResetAvatar = avatarFeedback ? avatarHadReset.current : Boolean(avatar);
  return (
    <div className="me-page me-subpage">
      <div className="me-profile-hero">
        <button className="profile-photo" aria-label="编辑头像" onClick={()=>{setAvatarDraft(undefined);setError("");setActiveSheet("avatar")}}><DefaultAvatar size="lg" key={avatar ?? profile.id} url={avatar} /></button>
        <h2>{profile.account_name}</h2>
        <p>云端账户 · <SyncText workspace={workspace} uid={profile.id}/></p>
      </div>
      <SettingsGroup title="基本信息">
        <SettingsRow
          icon={<User />}
          label="头像"
          trailing={<DefaultAvatar size="sm" key={avatar ?? profile.id} url={avatar} />}
          chevron
          onClick={() => {
            setError('');
            setAvatarDraft(undefined);
            setActiveSheet('avatar');
          }}
        />
        <SettingsRow
          icon={<AtSign />}
          label="账户名称"
          value={profile.account_name}
          chevron
          onClick={() => {
            setError('');
            setActiveSheet('name');
          }}
        />
        <SettingsRow icon={<Mail />} label="邮箱" value={profile.email} />
        <SettingsRow
          icon={<Link2 />}
          label="账户 UID"
          value={<span className="me-cloud-uid">{profile.id}</span>}
        />
      </SettingsGroup>
      <SettingsGroup title="安全与登录">
        <SettingsRow
          icon={<Lock />}
          label="修改密码"
          value="邮箱验证"
          chevron
          onClick={() => {
            setError('');

            setActiveSheet('password');
          }}
        />
        <SettingsRow
          icon={<User />}
          label="退出云端登录"
          disabled={busy}
          onClick={() => void run(cloud.logout)}
        />
        <DangerAction action="delete" workspace={workspace}/>
      </SettingsGroup>
      {notice && (
        <p role="status" className="me-page-footnote">
          {notice}
        </p>
      )}
      {error && !activeSheet && (
        <p role="alert" className="me-page-footnote">
          {error}
        </p>
      )}

      {activeSheet === 'avatar' && (
        <MobileSheet
          title="更换头像"
          subtitle={null}
          dismissDisabled={avatarLocked}
          onDismiss={() => setActiveSheet(null)}
        >
          <div className="me-cloud-form">
            <div className="me-profile-avatar-wrap me-avatar-editor-preview">
              <button type="button" className="profile-photo" disabled={avatarLocked} aria-label={pendingAvatar?"保存所选照片":"选择头像照片"} onClick={()=>pendingAvatar?saveAvatar(pendingAvatar,Boolean(avatar)):avatarInput.current?.click()}>
              <DefaultAvatar
                size="lg"
                key={avatarDraft ?? avatar ?? profile.id}
                url={avatarDraft ?? avatar}
              /></button>
              <button
                type="button"
                className="me-avatar-camera"
                aria-label="选择头像图片"
                disabled={avatarLocked}
                onClick={() => avatarInput.current?.click()}
              >
                <Camera aria-hidden="true" />
              </button>
            </div>
            <input
              ref={avatarInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              disabled={avatarLocked}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) {
                  void run(async () => {
                    setAvatarDraft(await prepareAvatar(file));
                  });
                }
              }}
            />
            <p className="me-sheet-text">保存后会同步到同一账户的其他设备。</p>
            {error && (
              <p role="alert" className="me-sheet-text">
                {error}
              </p>
            )}
            <button
              type="button"
              className="workbench-detail-button me-avatar-action"
              disabled={avatarLocked}
              data-feedback={avatarFeedback ?? undefined}
              aria-label={
                avatarFeedback === 'saving'
                  ? '正在保存…'
                  : showAvatarCheck
                    ? '头像已更新'
                    : avatarAction
              }
              onClick={() => {
                if (pendingAvatar) saveAvatar(pendingAvatar, Boolean(avatar));
                else avatarInput.current?.click();
              }}
            >
              <SaveFeedbackContent feedback={avatarSave}>{avatarAction}</SaveFeedbackContent>
            </button>
            <span role="status" className="me-avatar-action-status">
              {showAvatarCheck ? '头像已更新' : avatarFeedback === 'saving' ? '正在保存头像' : ''}
            </span>
            {showResetAvatar && (
              <button
                type="button"
                className="workbench-detail-button"
                disabled={avatarLocked}
                onClick={() => saveAvatar(null, true)}
              >
                恢复默认头像
              </button>
            )}
          </div>
        </MobileSheet>
      )}

      {activeSheet === 'name' && <NameSheet account value={profile.account_name} save={name=>cloud.updateAccountName(name)} dismiss={()=>setActiveSheet(null)}/>}



      {activeSheet === 'password' && <PasswordSheet email={profile.email} onDismiss={()=>setActiveSheet(null)}/>}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 图 3：外观与动效                                                            */
/* -------------------------------------------------------------------------- */
function PhoneMockup({ variant }: { variant: 'light' | 'dark' }) {
  return (
    <div className={`me-phone me-phone-${variant}`} aria-hidden="true">
      <div className="me-phone-status">
        <span>09:41</span>
        <i />
      </div>
      <div className="me-phone-title">本地工作台</div>
      <div className="me-phone-list">
        <span />
        <span />
        <span />
        <span />
      </div>
      <div className="me-phone-tabbar">
        <i className="active" />
        <i />
        <i />
      </div>
    </div>
  );
}

export function AppearancePage({
  preferences,
  resolvedTheme,
  onChange,
}: {
  preferences: MobilePreferences;
  resolvedTheme: ResolvedTheme;
  onChange: (patch: Partial<MobilePreferences>) => void;
}) {
  const [transitionSheet, setTransitionSheet] = useState(false);

  const themeOptions: ReadonlyArray<{ mode: ThemeMode; label: string }> = [
    { mode: 'system', label: '跟随系统' },
    { mode: 'light', label: '浅色' },
    { mode: 'dark', label: 'OLED 纯黑' },
  ];

  const themeCaption =
    preferences.themeMode === 'system'
      ? `当前跟随系统外观（${resolvedTheme === 'light' ? '浅色' : 'OLED 纯黑'}）`
      : `当前使用 ${themeLabels[preferences.themeMode]}主题`;

  return (
    <div className="me-page me-subpage">
      <section className="me-section">
        <h2 className="me-section-title">主题</h2>
        <div className="me-theme-grid" role="radiogroup" aria-label="主题">
          {themeOptions.map(({ mode, label }) => {
            const selected = preferences.themeMode === mode;
            return (
              <button
                type="button"
                key={mode}
                role="radio"
                aria-checked={selected}
                className="me-theme-card"
                data-selected={selected || undefined}
                onClick={() => onChange({ themeMode: mode })}
              >
                {selected && (
                  <span className="me-theme-check" aria-hidden="true">
                    <Check />
                  </span>
                )}
                <div className="me-phone-stage">
                  {mode === 'system' ? (
                    <div className="me-phone-split">
                      <PhoneMockup variant="light" />
                      <div className="me-phone-split-dark">
                        <PhoneMockup variant="dark" />
                      </div>
                    </div>
                  ) : (
                    <PhoneMockup variant={mode === 'light' ? 'light' : 'dark'} />
                  )}
                </div>
                <span className="me-theme-label">{label}</span>
              </button>
            );
          })}
        </div>
        <p className="me-section-footer">{themeCaption}</p>
      </section>

      <section className="me-section">
        <h2 className="me-section-title">强调色</h2>
        <div className="me-card me-accent-card">
          <span className="me-accent-title">界面强调色</span>
          <span className="me-accent-divider" aria-hidden="true" />
          <div className="swatch-window"><div className="me-accent-swatches" role="radiogroup" aria-label="界面强调色">
            {accentOptions.map((option) => {
              const selected = preferences.accent === option.id;
              return (
                <button
                  type="button"
                  key={option.id}
                  role="radio"
                  aria-checked={selected}
                  aria-label={option.label}
                  className="me-swatch"
                  data-selected={selected || undefined}
                  style={{ '--swatch-color': option.swatch } as React.CSSProperties}
                  onClick={() => onChange({ accent: option.id })}
                />
              );
            })}
            <label className="me-swatch custom-color" data-selected={preferences.accent.startsWith('#')||undefined} style={{'--swatch-color':preferences.accent} as React.CSSProperties}>
              <input type="color" aria-label="自定义强调色" value={preferences.accent.startsWith('#')?preferences.accent:'#3388ff'} onChange={e=>onChange({accent:e.target.value as typeof preferences.accent})}/>
            </label>
          </div></div>
        </div>
      </section>

      <SettingsGroup title="全局字体粗细">
        <div role="radiogroup" aria-label="全局字体粗细" className="weight-picker" style={{'--weight-index':['light','medium','bold'].indexOf(preferences.weight)} as React.CSSProperties}>
          {(['light','medium','bold'] as const).map((weight,i)=><button key={weight} type="button" role="radio" aria-checked={preferences.weight===weight} style={{fontWeight:[300,500,700][i]}} onClick={()=>onChange({weight})}>{['细','中','粗'][i]}</button>)}
        </div>
      </SettingsGroup>
      <SettingsGroup title="动效" footer="减少动态效果将降低页面切换与交互动画强度。">
        <SettingsRow
          icon={<Layers />}
          label="页面过渡"
          value={transitionLabels[preferences.pageTransition]}
          onClick={() => setTransitionSheet(true)}
          chevron
        />
        <SettingsRow
          icon={<Activity />}
          label="弹性反馈"
          trailing={
            <IosSwitch
              checked={preferences.springFeedback}
              label="弹性反馈"
              onChange={(springFeedback) => onChange({ springFeedback })}
            />
          }
        />
        <SettingsRow
          icon={<CircleDashed />}
          label="减少动态效果"
          trailing={
            <IosSwitch
              checked={preferences.reducedMotion}
              label="减少动态效果"
              onChange={(reducedMotion) => onChange({ reducedMotion })}
            />
          }
        />
      </SettingsGroup>

      {transitionSheet && (
        <MobileSheet
          title="页面过渡"
          subtitle="外观与动效"
          swipeToClose
          onDismiss={() => setTransitionSheet(false)}
        >
          {(close) => (
            <div className="me-sheet-options" role="radiogroup" aria-label="页面过渡方式">
              {(
                [
                  ['smooth', '柔和', '贴近 iOS 原生推入与返回节奏'],
                  ['snappy', '轻快', '缩短页面转场时间，更利落'],
                  ['off', '无过渡', '立即切换页面，不播放推入动画'],
                ] as Array<[TransitionStyle, string, string]>
              ).map(([value, title, desc]) => {
                const selected = preferences.pageTransition === value;
                return (
                  <button
                    type="button"
                    key={value}
                    role="radio"
                    aria-checked={selected}
                    className="me-sheet-option"
                    onClick={() => close(() => onChange({ pageTransition: value }))}
                  >
                    <span>
                      <strong>{title}</strong>
                      <small>{desc}</small>
                    </span>
                    {selected && <Check aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}
        </MobileSheet>
      )}
    </div>
  );
}

const DEEPSEEK_API_KEYS_URL = 'https://platform.deepseek.com/api_keys';
const loadGuide=()=>import('./ApiGuideMarkdown')
const ApiGuideMarkdown = lazy(loadGuide);

/* -------------------------------------------------------------------------- */
/* 图 4：AI 模型与 API                                                         */
/* -------------------------------------------------------------------------- */
export function AiSettingsPage({
  active,
  session,
  restoringKey,
  model,
  onModelChange,
  onKeyChange,
}: {
  active: boolean;
  session: DeepSeekSession | null;
  restoringKey: boolean;
  model: DeepSeekModel;
  onModelChange: (model: DeepSeekModel) => void;
  onKeyChange: (key: string | null) => Promise<void>;
}) {
  const keyField = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController>(null);
  const noticeNode = useRef<HTMLParagraphElement>(null);
  const feedback = useSaveFeedback();
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; success?: boolean } | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  useEffect(()=>{if(!active)return;const task=setTimeout(()=>void loadGuide().catch(()=>{}),420);return ()=>clearTimeout(task)},[active])
  const busy = Boolean(feedback.phase) || removing || restoringKey;
  useAiSettingsKeyboard(keyField, active);

  useLayoutEffect(() => {
    const element = noticeNode.current;
    if (!notice?.success || !element) return;
    const reduced = prefersReducedMotionNow();
    const enter = element.animate(
      [
        { opacity: 0, filter: reduced ? 'none' : 'blur(3px)' },
        { opacity: 1, filter: 'none' },
      ],
      { duration: reduced ? 100 : 460, easing: 'cubic-bezier(.65,0,.35,1)' },
    );
    let exit: Animation | undefined;
    const timer = window.setTimeout(() => {
      exit = element.animate(
        [
          { opacity: 1, filter: 'none' },
          { opacity: 0, filter: reduced ? 'none' : 'blur(7px)' },
        ],
        { duration: reduced ? 100 : 650, easing: 'cubic-bezier(.65,0,.35,1)', fill: 'forwards' },
      );
      void exit.finished.then(
        () => setNotice(null),
        () => {},
      );
    }, 5000);
    return () => {
      window.clearTimeout(timer);
      enter.cancel();
      exit?.cancel();
    };
  }, [notice]);

  useEffect(() => {
    if (!active) return;
    const abort = () => {
      request.current?.abort();
      if (keyField.current) keyField.current.value = '';
    };
    const onVisibility = () => {
      if (document.hidden) abort();
    };
    window.addEventListener('pagehide', abort);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      abort();
      window.removeEventListener('pagehide', abort);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active]);

  async function enable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || busy || session || !active) return;
    const key = keyField.current?.value.trim() ?? '';
    if (!validDeepSeekKey(key)) {
      setNotice({ text: '请输入有效的 DeepSeek API Key。' });
      return;
    }
    if (keyField.current) {
      keyField.current.value = '';
      keyField.current.blur();
    }
    const next = { key, model };
    const controller = new AbortController();
    request.current = controller;
    setNotice(null);
    try {
      await feedback.run(async () => {
        await streamDeepSeek(
          next,
          [{ role: 'user', content: 'Reply with the single word OK.' }],
          controller.signal,
          () => {},
          { maxTokens: 24, buffered: true },
        );
        controller.signal.throwIfAborted();
        try {
          await onKeyChange(key);
        } catch {
          throw new Error('此设备暂时无法保存密钥，请检查浏览器存储设置后重试。');
        }
      });
    } catch (error) {
      setNotice({
        text: controller.signal.aborted
          ? '已取消连接测试。'
          : error instanceof DeepSeekFailure
            ? error.message
            : error instanceof Error ? error.message : '暂时无法连接 DeepSeek。',
      });
    } finally {
      request.current = null;
    }
  }

  async function removeKey() {
    if (busy) return;
    setRemoving(true);
    try {
      await onKeyChange(null);
      setNotice({ text: '已移除此设备上的密钥。' });
    } catch {
      setNotice({ text: '暂时无法移除密钥，请重试。' });
    } finally {
      setRemoving(false);
    }
  }

  return (
    <form className="me-page me-subpage me-ai-settings" onSubmit={enable} autoComplete="off">
      <div className="me-status-banner">
        <span className="me-banner-icon me-tone-blue" aria-hidden="true">
          <Sparkles />
        </span>
        <div className="me-banner-copy">
          <strong>{restoringKey ? '正在读取本机配置…' : session ? 'DeepSeek 已启用' : '尚未连接 AI 服务'}</strong>
          <p>{session ? deepSeekModelLabel(session.model) : '输入 API Key 后可开始真实对话'}</p>
        </div>
      </div>

      <SettingsGroup title="模型配置">
        <SettingsRow icon={<Layers />} label="服务提供商" value="DeepSeek" />
        <SettingsRow icon={<Link2 />} label="API 地址" value="api.deepseek.com" />
        <label className="me-ai-model">
          <span>模型</span>
          <PlatformSelect
            aria-label="切换默认模型"
            value={model}
            onChange={(event) => {
              const selected = deepSeekModels.find(({ id }) => id === event.target.value);
              if (selected) onModelChange(selected.id);
            }}
            disabled={busy}
          >
            {deepSeekModels.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </PlatformSelect>
        </label>
      </SettingsGroup>

      <section className="me-section">
        <h2 className="me-section-title">访问密钥</h2>
        <div className="me-card me-key-field">
          <Lock className="me-key-icon" aria-hidden="true" />
          <input
            type="password"
            ref={keyField}
            disabled={busy || Boolean(session)}
            maxLength={260}
            aria-label="API Key"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={session ? '此设备已配置密钥' : '粘贴 DeepSeek API Key'}
          />
        </div>
        <p className="me-section-footer">
          密钥按账户加密保存在此设备的浏览器中。可随时移除，清除站点数据后需重新配置。
        </p>
      </section>

      <div className="me-ai-actions">
        <button
          type="submit"
          className="me-btn me-avatar-action me-ai-enable"
          data-feedback={feedback.phase ?? undefined}
          data-configured={Boolean(session) || undefined}
          aria-busy={busy}
          disabled={busy || Boolean(session)}
        >
          <SaveFeedbackContent
            feedback={feedback}
            progressLabel="正在测试…"
            onFinished={() => {
              setNotice({ text: '连接通过，可以返回 AI 助手开始对话。', success: true });
            }}
          >
            测试并启用
          </SaveFeedbackContent>
        </button>
        {session && !feedback.phase && (
          <button
            type="button"
            className="me-btn me-btn-secondary me-ai-remove"
            disabled={busy}
            onClick={() => void removeKey()}
          >
            移除密钥
          </button>
        )}
        {notice && (
          <p
            ref={noticeNode}
            className="me-inline-notice me-ai-notice"
            role="status"
            data-success={notice.success || undefined}
          >
            {notice.text}
          </p>
        )}
      </div>
      <p className="me-section-footer me-ai-footer">
        测试会发送一条固定的短消息。对话直接发送给 DeepSeek，调用费用由 DeepSeek 收取。
      </p>
      <button
        type="button"
        className="me-api-guide-trigger" onPointerDown={()=>void loadGuide().catch(()=>{})}
        onClick={() => setGuideOpen(true)}
      >
        什么是 API 以及如何配置？
      </button>
      {guideOpen && (
        <MobileSheet
          title="什么是 API 以及如何配置"
          subtitle={null}
          kind="auth-legal"
          swipeToClose
          onDismiss={() => setGuideOpen(false)}
        >
          <div className="me-api-guide-sheet">
            <Suspense fallback={<DocumentSkeleton/>}>
              <ApiGuideMarkdown />
            <a
              className="me-api-guide-cta"
              href={DEEPSEEK_API_KEYS_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              前往配置您的 API
            </a></Suspense>
          </div>
        </MobileSheet>
      )}
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/* 图 5：数据与同步                                                            */
/* -------------------------------------------------------------------------- */
function SyncOptions({uid,workspace}:{uid:string;workspace:WorkspaceView}){
 const [,tick]=useState(0)
 const [editing,edit]=useState<RecoveryRecord>()
 const [issue,viewIssue]=useState('')
 const [confirm,ask]=useState<{title:string;description:string;run:()=>void}>()
 const refresh=()=>tick(n=>n+1)
 useEffect(()=>{
 const stop=subscribePendingCount(uid,refresh)
 window.addEventListener('wb-sync-state',refresh)
 window.addEventListener('storage',refresh)
 return ()=>{stop();window.removeEventListener('wb-sync-state',refresh);window.removeEventListener('storage',refresh)}
 },[uid])
 const k='wb:focus-unmatched:'+uid
 let rows:RecoveryRecord[]=[]
 let issues:string[]=[]
 try{
 issues=Object.keys(localStorage).filter(x=>x.startsWith('wb:conflict:')&&x.endsWith(':'+uid))
 const parsed=JSON.parse(localStorage.getItem(k)||'[]')
 if(Array.isArray(parsed))rows=parsed
 else issues.push(k)
 }catch{issues.push(k)}
 function download(){
 const url=URL.createObjectURL(new Blob([JSON.stringify({records:localStorage.getItem(k),issues:issues.map(key=>localStorage.getItem(key))},null,2)],{type:'application/json'}))
 const link=document.createElement('a')
 link.href=url;link.download='workbench-recovery.json';link.click()
 setTimeout(()=>URL.revokeObjectURL(url),30000)
 }
 return <>
 {confirm&&<SyncDialog title={confirm.title} description={confirm.description} confirmText="确认" onSettled={ok=>{ask(undefined);if(ok)confirm.run()}}/>}
 {(['history','memory'] as const).map(kind=>{
 const label=kind==='history'?'历史对话':'长期记忆'
 const state=status(uid,kind)
 if(state==='已同步'||state==='等待同步')return null
 return <SettingsGroup key={kind} title={label}>{state!=='需要核对'?<SettingsRow icon={<Cloud/>} label="同步未完成" value="重试" onClick={()=>void syncAssistant(uid,kind)}/>:<>{(['local','remote'] as const).map(side=><SettingsRow key={side} icon={<Cloud/>} label={side==='local'?'以本机为准':'以云端为准'} onClick={()=>{ask({title:side==='local'?'使用本机'+label+'？':'使用云端'+label+'？',description:'将替换另一端的数据，被替换的副本会保存在本机的同步备份中。',run:()=>void syncAssistant(uid,kind,side)})}}/>)}</>}</SettingsGroup>
 })}
 {!!(rows.length+issues.length)&&<SettingsGroup title="同步冲突与备份" footer="冲突不会自动覆盖云端。旧记录请先核对已有总数，调整后保存会新增专注时长。">
 <SettingsRow icon={<Database/>} label="导出全部待核对数据" value={String(rows.length+issues.length)} onClick={download}/>
 {rows.map(r=><SettingsRow key={r.id} icon={<Database/>} label={r.title||r.scheduleTitle||'旧版专注'} value={new Date(r.started).toLocaleDateString()} chevron onClick={()=>edit(r)}/>)}
 {issues.map(key=>{
 const raw=localStorage.getItem(key)||''
 let label='待核对记录'
 try{label=JSON.parse(raw).reason||label}catch{}
 return <div key={key}><SettingsRow icon={<Database/>} label={label} chevron onClick={()=>viewIssue(issue===key?'':key)}/>
 {issue===key&&<><pre style={{maxHeight:200,overflow:'auto',whiteSpace:'pre-wrap',overflowWrap:'anywhere',padding:16,fontSize:12,userSelect:'text'}}>{raw}</pre>
 <SettingsRow icon={<Trash2/>} label="移除此副本" onClick={()=>{ask({title:'移除本机副本？',description:'此操作无法撤销，建议先导出备份。',run:()=>{localStorage.removeItem(key);viewIssue('')}})}}/></>}</div>
 })}
 </SettingsGroup>}
 {editing&&<RecoveryEditor initial={editing} data={workspace.allData} mode="edit" onDismiss={()=>edit(undefined)} onSave={async row=>{
 await recoverRecord(uid,uid,{...row,id:crypto.randomUUID(),version:undefined,source:'manual'})
 const latest=JSON.parse(localStorage.getItem(k)||'[]') as RecoveryRecord[]
 localStorage.setItem(k,JSON.stringify(latest.filter(r=>r.id!==editing.id)))
 refresh()
 }}/>}
 </>
}
export function DataSyncPage({ workspace,uid }: { workspace: WorkspaceView;uid?:string }) {
  const demo = workspace.phase === 'demo';
  const label = useSyncLabel(workspace,uid);
  return (
    <div className="me-page me-subpage sync-page">
      <div className="me-status-banner">
        <span className="me-banner-icon me-tone-blue" aria-hidden="true">
          <Database />
        </span>
        <div className="me-banner-copy">
          <strong>{demo ? '演示数据空间' : '云端工作台'}</strong>
          <p>
            {demo
              ? '登录后可使用云端工作空间'
              : workspace.syncedAt
                ? `最近同步 ${new Date(workspace.syncedAt).toLocaleString('zh-CN')}`
                : '可在手机日程中创建，或开启 Windows 自动同步。'}
          </p>
        </div>
        <span className="me-pill" data-tone={label==="已同步"?"signed-in":undefined} role="status">
          {demo ? '未同步' : label}
        </span>
      </div>

      {!demo&&<SettingsGroup title="数据管理"><SettingsRow icon={<Trash2/>} label="回收站" value="保留 30 天" chevron href={meLinks["me-recycle"]}/></SettingsGroup>}
      {uid&&<SyncOptions uid={uid} workspace={workspace}/>}
      <svg className="sync-link-art" viewBox="0 0 160 56" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path pathLength="1" d="M36 27V14Q36 9 31 9H16Q11 9 11 14V42Q11 47 16 47H31Q36 47 36 42V27H52C62 27 64 16 74 16C89 16 89 38 74 38C59 38 59 16 74 16C84 16 86 27 96 27H104V15Q104 11 108 11H145Q149 11 149 15V37Q149 41 145 41H108Q104 41 104 37V27"/>
        <path pathLength="1" d="M21 41H26M126.5 41V47M118 47H135"/>
      </svg>
      {!demo&&<DangerAction action="clear" workspace={workspace}/>}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 图 6：安装与设备                                                            */
/* -------------------------------------------------------------------------- */
export function DeviceInstallPage({
  standalone,
  resolvedTheme,
}: {
  standalone: boolean;
  resolvedTheme: ResolvedTheme;
}) {
  const offline = useOfflineReady();
  const nativeAndroid = isNativeAndroidApp();
  const installPrompt = useInstallPrompt();
  const [installNotice, setInstallNotice] = useState('');
  const deviceType = detectDeviceType();

  return (
    <div className="me-page me-subpage">
      <div className="me-device-hero">
        <div className="me-app-badge me-app-badge-md">
          <BrandMark resolvedTheme={resolvedTheme} size={34} />
        </div>
        <div className="me-device-hero-copy">
          <strong>Local Workbench</strong>
          <div className="me-device-status-line">
            <span className={standalone ? 'me-verified-dot' : 'me-pending-dot'} aria-hidden="true">
              {standalone && <Check />}
            </span>
            <span>
              {nativeAndroid ? 'Android 客户端已安装' : standalone ? '已添加到主屏幕' : '在浏览器中运行'}
            </span>
          </div>
          <p>
            {nativeAndroid
              ? '当前正在原生客户端中运行，数据离线可用并自动与云端同步'
              : standalone
                ? '可像普通 App 一样从桌面打开'
                : '添加到主屏幕后可像普通 App 一样打开'}
          </p>
        </div>
      </div>

      <SettingsGroup title="当前设备">
        <SettingsRow icon={<Smartphone />} label="设备类型" value={deviceType} />
        <SettingsRow
          icon={<AppWindow />}
          label="运行方式"
          value={nativeAndroid ? 'Android 应用' : standalone ? '独立 WebApp' : '浏览器'}
        />
        <SettingsRow
          icon={<LayoutGrid />}
          label="应用状态"
          value={standalone ? '已安装' : '未安装'}
        />
        <SettingsRow
          icon={<HardDrive />}
          label="离线缓存"
          value={nativeAndroid ? '内置本地包' : offline ? '已就绪' : '尚未就绪'}
        />
      </SettingsGroup>

      {!nativeAndroid && (
        <SettingsGroup title="安装与使用">
          {standalone ? (
            <SettingsRow icon={<SquarePlus />} label="添加到主屏幕" value="已完成" />
          ) : installPrompt ? (
            <SettingsRow
              icon={<SquarePlus />}
              label="添加到主屏幕"
              value="立即安装"
              valueTone="accent"
              chevron
              onClick={() => {
                setInstallNotice('');
                void openInstallPrompt().catch(() => setInstallNotice('请通过浏览器菜单安装。'));
              }}
            />
          ) : (
            <SettingsRow
              icon={<SquarePlus />}
              label="添加到主屏幕"
              value="未安装"
              href="#/install?from=device"
              chevron
            />
          )}
          <SettingsRow icon={<Share />} label="查看安装指南" href="#/install?from=device" chevron />
        </SettingsGroup>
      )}

      {installNotice && (
        <p className="me-inline-notice" role="status">
          {installNotice}
        </p>
      )}

      <div className="me-info-card">
        <div className="me-safari-glyph" aria-hidden="true">
          <Smartphone />
        </div>
        <div className="me-info-copy">
          <strong>在 Safari 中使用</strong>
          <p>
            未安装时，可通过分享菜单
            <br />
            将工作台添加到主屏幕。
          </p>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 图 7：关于 Local Workbench                                                  */
/* -------------------------------------------------------------------------- */
export function AboutPage({ resolvedTheme }: { resolvedTheme: ResolvedTheme }) {
  useEffect(()=>{
    const controller=new AbortController()
    const timer=setTimeout(()=>{for(const path of ['/privacy.html','/terms.html','/beta.html'])void fetch(path,{signal:controller.signal,cache:'force-cache'}).catch(()=>{})},500)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[])
  const [documentType, setDocumentType] = useState<LegalDocument | null>(null);
  const [, setIconTick] = useState(0);
  const versionLabel = readReleaseLabel();

  useEffect(() => subscribeContactIcons(() => setIconTick((tick) => tick + 1)), []);

  return (
    <div className="me-page me-subpage me-about-page">
      <div className="me-about-hero">
        <div className="me-app-badge me-app-badge-lg">
          <BrandMark resolvedTheme={resolvedTheme} size={52} />
        </div>
        <h2>Local Workbench</h2>
        <p>让计划更清晰，让时间更自由。</p>
        <span className="me-about-pill">
          {import.meta.env.VITE_WORKBENCH_TURNSTILE_SITE_KEY ? 'Public Beta' : '移动端预览版'} ·{' '}
          <span>{versionLabel}</span>
        </span>
      </div>

      <SettingsGroup title="项目信息">
        <SettingsRow icon={<User />} label="开发者" value="JouCristian" />
        <SettingsRow
          icon={<Info />}
          label="公测说明"
          value="查看"
          valueTone="accent"
          onClick={() => setDocumentType('beta')}
          chevron
        />
        <SettingsRow
          icon={<Lock />}
          label="隐私政策"
          value="查看"
          valueTone="accent"
          onClick={() => setDocumentType('privacy')}
          chevron
        />
        <SettingsRow
          icon={<Github />}
          label="GitHub 项目"
          value="查看"
          valueTone="accent"
          href={GITHUB_URL}
          external
          chevron
        />
        <SettingsRow
          icon={<FileCode2 />}
          label="开源许可"
          value="查看"
          valueTone="accent"
          onClick={() => setDocumentType('license')}
          chevron
        />
      </SettingsGroup>

      <section className="me-section me-contact-section" aria-label="Contact Me">
        <div className="me-card me-contact-card">
          <span className="me-contact-label">
            <Send aria-hidden="true" />
            <span>Contact Me</span>
          </span>
          <div className="me-contact-icons">
            {contactItems.map((item) => (
              <a
                key={item.id}
                className="me-contact-link"
                href={item.href}
                aria-label={item.label}
                title={item.label}
                {...(item.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              >
                <img
                  src={getContactIconUrl(item.icon)}
                  alt=""
                  decoding="sync"
                  draggable={false}
                />
              </a>
            ))}
          </div>
        </div>
      </section>

      <div className="me-about-philosophy">
        <strong>Local-first · Open Source</strong>
        <p>为每一天的专注而设计</p>
      </div>

      <p className="me-about-credit">Made with care by JouCristian</p>

      {documentType && (
        <AuthLegalSheet documentType={documentType} onDismiss={() => setDocumentType(null)} />
      )}
    </div>
  );
}
