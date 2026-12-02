import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Eye, EyeOff, Moon, Sun, UserRound } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { errorMessage } from '../state';
import { accountApi, type AccountBootstrap, type Login } from '../data/session';
import { useColorScheme } from '../presentation/themeTransition';
import type { ThemePreference } from '../domain/preferences';
import { accountEntranceMs, appleEase, useMotionMode } from './motion';
import { WelcomeFibers } from './WelcomeFibers';
import mark from '../assets/welcome-mark.svg?inline';
import darkMark from '../assets/welcome-mark-dark.svg?inline';
import '../welcome.css';

type Mode = 'intro' | 'login' | 'register' | 'recover';
type RegisterStep = 'email' | 'otp' | 'name' | 'password';
type RecoverStep = 'email' | 'otp' | 'password';

const RESEND_COOLDOWN_SECONDS = 60;

function WelcomeText({
  text,
  delay = 0,
  measure = text,
  icon,
  reduced,
}: {
  text: string;
  delay?: number;
  measure?: string;
  icon?: ReactNode;
  reduced: boolean;
}) {
  return (
    <span className="welcome-text-motion" aria-hidden="true">
      <span className="welcome-text-line welcome-text-measure">
        {icon}
        {measure}
      </span>
      {reduced ? (
        <span className="welcome-text-line">
          {icon}
          {text}
        </span>
      ) : (
        <AnimatePresence initial={false} mode="wait">
          <motion.span
            className="welcome-text-line"
            key={text}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -5, transition: { duration: 0.18, ease: appleEase } }}
            transition={{ duration: 0.36, ease: appleEase, delay }}
            data-welcome-text
          >
            {icon}
            {text}
          </motion.span>
        </AnimatePresence>
      )}
    </span>
  );
}

function WelcomeRow({
  open,
  index = 0,
  children,
}: {
  open: boolean;
  index?: number;
  children: ReactNode;
}) {
  return (
    <div className="welcome-row" data-open={open} data-index={index} inert={!open}>
      <div className="welcome-row-clip">
        <div className="welcome-row-content">{children}</div>
      </div>
    </div>
  );
}

function PasswordField({
  label,
  name = 'password',
  autocomplete = 'new-password',
  enabled,
  visible = false,
  onToggle,
}: {
  label: string;
  name?: string;
  autocomplete?: string;
  enabled: boolean;
  visible?: boolean;
  onToggle?: () => void;
}) {
  return (
    <div className="welcome-field welcome-password">
      <input
        name={name}
        type={visible ? 'text' : 'password'}
        placeholder={label}
        aria-label={label}
        autoComplete={autocomplete}
        maxLength={256}
        disabled={!enabled}
        required={enabled}
      />
      {onToggle && (
        <button
          type="button"
          disabled={!enabled}
          aria-label={visible ? '隐藏密码' : '显示密码'}
          onClick={onToggle}
        >
          {visible ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}

export function Welcome({
  bootstrap,
  startupError,
  retry,
  blocked,
  returning,
  onLogin,
  titlebar,
}: {
  bootstrap?: AccountBootstrap;
  startupError: string;
  retry: () => void;
  blocked: boolean;
  returning: boolean;
  onLogin: (login: Login) => void;
  titlebar: ReactNode;
}) {
  const motionMode = useMotionMode();
  const reduced = motionMode !== 'full';
  const [theme, setTheme] = useState<ThemePreference>('system');
  const [darkSystem, setDarkSystem] = useState(
    () => matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const colorScheme = useColorScheme(
    theme === 'system' ? (darkSystem ? 'dark' : 'light') : theme,
    true,
  );

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setDarkSystem(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  const [mode, setMode] = useState<Mode>('intro');
  const [regStep, setRegStep] = useState<RegisterStep>('email');
  const [regEmail, setRegEmail] = useState('');
  const [regName, setRegName] = useState('');
  const [regPasswordReady, setRegPasswordReady] = useState(false);

  const [recoverStep, setRecoverStep] = useState<RecoverStep>('email');
  const [recoverEmail, setRecoverEmail] = useState('');
  const [resetId, setResetId] = useState('');

  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (bootstrap?.session_notice) {
      setNotice(bootstrap.session_notice);
    }
  }, [bootstrap?.session_notice]);

  useEffect(() => {
    const pending = bootstrap?.pending_registration;
    if (!pending) return;
    setRegEmail(pending.email);
    setRegName(pending.account_name ?? '');
    setRegPasswordReady(pending.password_ready);
    setRegStep(pending.account_name && !pending.password_ready ? 'password' : 'name');
  }, [bootstrap?.pending_registration]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((value) => (value > 1 ? value - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const expanded = mode !== 'intro';
  const blockingNotice = bootstrap?.blocking_notice ?? null;
  const unconfigured = bootstrap ? !bootstrap.configured : false;

  const title = blockingNotice
    ? '已暂停登录'
    : mode === 'register'
      ? regStep === 'email'
        ? '创建账户'
        : regStep === 'otp'
          ? '验证邮箱'
          : regStep === 'name'
            ? '设置账户名称'
            : '设置登录密码'
      : mode === 'recover'
        ? recoverStep === 'email'
          ? '忘记密码'
          : recoverStep === 'otp'
            ? '验证邮箱'
            : '设置新密码'
        : '欢迎回来';

  const subtitle = blockingNotice
    ? '检测到需要保护的本地旧版数据'
    : mode === 'register'
      ? regStep === 'email'
        ? '使用邮箱验证码创建跨端工作台账户'
        : regStep === 'otp'
          ? `验证码已发送至 ${regEmail}`
          : regStep === 'name'
            ? `已验证邮箱 ${regEmail}`
            : `账户名称：${regName}`
      : mode === 'recover'
        ? recoverStep === 'email'
          ? '向已验证邮箱发送验证码以重设密码'
          : recoverStep === 'otp'
            ? `如该邮箱已注册，验证码已发送至 ${recoverEmail}`
            : '重设成功后将撤销其他设备的登录状态'
        : '登录以同步并使用个人工作台';

  const primaryLabel = busy
    ? '正在处理…'
    : mode === 'register'
      ? regStep === 'email'
        ? '发送验证码'
        : regStep === 'otp'
          ? '验证邮箱'
          : regStep === 'name'
            ? regPasswordReady
              ? '完成设置'
              : '下一步'
            : '完成注册'
      : mode === 'recover'
        ? recoverStep === 'email'
          ? '发送验证码'
          : recoverStep === 'otp'
            ? '验证验证码'
            : '保存新密码'
        : expanded
          ? '登录工作台'
          : '登录';

  const alternateLabel = mode === 'register' ? '登录' : '注册账户';
  const dark = colorScheme === 'dark';
  const nextThemeLabel = dark ? '浅色模式' : '深色模式';

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    if (mode !== 'intro') return;
    const clear = () => {
      form.current?.reset();
      setPasswordVisible(false);
    };
    if (reduced) {
      clear();
      return;
    }
    const timer = window.setTimeout(clear, 220);
    return () => window.clearTimeout(timer);
  }, [mode, reduced]);

  function clearSensitiveInputs() {
    for (const key of ['password', 'confirm', 'code']) {
      const field = form.current?.elements.namedItem(key);
      if (field instanceof HTMLInputElement) field.value = '';
    }
    setPasswordVisible(false);
  }

  function changeMode(next: Mode) {
    if (next === mode || busy) return;
    clearSensitiveInputs();
    setError('');
    if (next === 'register') {
      const pending = bootstrap?.pending_registration;
      if (regEmail && (regStep === 'name' || regStep === 'password')) {
        // Resume existing verified step in memory.
      } else if (pending) {
        setRegEmail(pending.email);
        setRegName(pending.account_name ?? '');
        setRegPasswordReady(pending.password_ready);
        setRegStep(pending.account_name && !pending.password_ready ? 'password' : 'name');
      } else {
        setRegStep('email');
      }
    } else if (next === 'recover') {
      setRecoverStep('email');
      setResetId('');
    }
    setMode(next);
  }

  async function resetRegistrationEmail() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await accountApi.registerCancel();
    } catch {
      // Local cleanup is best-effort.
    } finally {
      setBusy(false);
    }
    clearSensitiveInputs();
    setRegEmail('');
    setRegName('');
    setRegPasswordReady(false);
    setCooldown(0);
    setRegStep('email');
  }

  async function resendCode() {
    if (busy || cooldown > 0) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'register') {
        await accountApi.registerResend(regEmail);
      } else if (mode === 'recover') {
        await accountApi.passwordResetStart(recoverEmail);
      }
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setNotice('验证码已重新发送，请查收邮件。');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(element: HTMLFormElement) {
    if (!bootstrap || busy || blockingNotice) return;
    if (!expanded) {
      changeMode('login');
      return;
    }

    const fields = new FormData(element);
    const emailInput = String(fields.get('email') ?? '').trim();
    const codeInput = String(fields.get('code') ?? '').trim();
    const accountNameInput = String(fields.get('accountName') ?? '').trim();
    const password = String(fields.get('password') ?? '');
    const confirm = String(fields.get('confirm') ?? '');
    const remember = fields.has('remember');

    const checkingConfirm =
      (mode === 'register' && regStep === 'password') ||
      (mode === 'recover' && recoverStep === 'password');
    if (checkingConfirm && password !== confirm) {
      setError('两次输入的密码不一致');
      return;
    }

    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (mode === 'login') {
        const outcome = await accountApi.login(emailInput, password, remember);
        clearSensitiveInputs();
        if (outcome.status === 'needs_account_name') {
          setRegEmail(outcome.email ?? emailInput);
          setRegName('');
          setRegPasswordReady(true);
          setRegStep('name');
          setMode('register');
          setNotice('邮箱与密码已验证，请设置唯一的账户名称以完成初始化。');
          return;
        }
        element.reset();
        onLogin(outcome.login!);
        return;
      }

      if (mode === 'register') {
        if (regStep === 'email') {
          const normalized = await accountApi.registerStart(emailInput);
          setRegEmail(normalized);
          setRegName('');
          setRegPasswordReady(false);
          setCooldown(RESEND_COOLDOWN_SECONDS);
          clearSensitiveInputs();
          setRegStep('otp');
          return;
        }
        if (regStep === 'otp') {
          const info = await accountApi.registerVerify(regEmail, codeInput);
          setRegEmail(info.email);
          setRegName(info.account_name ?? '');
          setRegPasswordReady(info.password_ready);
          clearSensitiveInputs();
          setRegStep('name');
          return;
        }
        if (regStep === 'name') {
          if (regPasswordReady) {
            const login = await accountApi.completeProfile(accountNameInput, remember);
            element.reset();
            onLogin(login);
            return;
          }
          const info = await accountApi.registerSetName(accountNameInput);
          setRegName(info.account_name ?? accountNameInput);
          clearSensitiveInputs();
          setRegStep('password');
          return;
        }
        try {
          const login = await accountApi.registerComplete(regName, password, remember);
          element.reset();
          onLogin(login);
        } catch (err) {
          const msg = errorMessage(err);
          if (
            msg.includes('账户名称已被使用') ||
            msg.includes('账户名称不可用') ||
            msg.includes('已保留')
          ) {
            setRegPasswordReady(true);
            clearSensitiveInputs();
            setRegStep('name');
          }
          throw err;
        }
        return;
      }

      if (mode === 'recover') {
        if (recoverStep === 'email') {
          const normalized = await accountApi.passwordResetStart(emailInput);
          setRecoverEmail(normalized);
          setCooldown(RESEND_COOLDOWN_SECONDS);
          clearSensitiveInputs();
          setRecoverStep('otp');
          return;
        }
        if (recoverStep === 'otp') {
          const id = await accountApi.passwordResetVerify(recoverEmail, codeInput);
          setResetId(id);
          clearSensitiveInputs();
          setRecoverStep('password');
          return;
        }
        const outcome = await accountApi.passwordResetComplete(resetId, password, remember);
        clearSensitiveInputs();
        setResetId('');
        if (outcome.status === 'needs_account_name') {
          setRegEmail(outcome.email ?? recoverEmail);
          setRegName('');
          setRegPasswordReady(true);
          setRegStep('name');
          setMode('register');
          setNotice('新密码已生效，请设置账户名称以完成注册。');
          return;
        }
        element.reset();
        onLogin(outcome.login!);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const showEmailField =
    mode === 'login' ||
    (mode === 'register' && regStep === 'email') ||
    (mode === 'recover' && recoverStep === 'email');
  const showOtpField =
    (mode === 'register' && regStep === 'otp') || (mode === 'recover' && recoverStep === 'otp');
  const showAccountNameField = mode === 'register' && regStep === 'name';
  const showPasswordField =
    mode === 'login' ||
    (mode === 'register' && regStep === 'password') ||
    (mode === 'recover' && recoverStep === 'password');
  const showConfirmField =
    (mode === 'register' && regStep === 'password') ||
    (mode === 'recover' && recoverStep === 'password');
  const showRememberCheckbox =
    mode === 'login' ||
    (mode === 'register' && (regStep === 'password' || (regStep === 'name' && regPasswordReady))) ||
    (mode === 'recover' && recoverStep === 'password');

  return (
    <div
      className="desktop-shell auth-entry"
      inert={blocked}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded && !busy) {
          event.preventDefault();
          changeMode('intro');
        }
      }}
    >
      {titlebar}
      <div className="workbench-welcome">
        <WelcomeFibers animated={!reduced} reveal={returning} colorScheme={colorScheme} />
        <div className="welcome-scroll">
          <main className="welcome-layout">
            <section
              className="welcome-content"
              data-mode={mode}
              data-entering={returning ? motionMode : undefined}
              style={
                motionMode === 'full' ? { animationDuration: `${accountEntranceMs}ms` } : undefined
              }
              aria-labelledby="welcome-title"
            >
              <img
                className="welcome-mark"
                src={dark ? darkMark : mark}
                alt="Local Workbench"
                width={100}
                height={100}
                draggable={false}
              />
              <div className="welcome-copy">
                <h1 id="welcome-title" ref={heading} tabIndex={-1} aria-label={title}>
                  <WelcomeText text={title} reduced={reduced} />
                </h1>
                <p>
                  <span className="sr-only">{subtitle}</span>
                  <WelcomeText
                    text={subtitle}
                    measure="登录以同步并使用个人工作台"
                    delay={0.07}
                    reduced={reduced}
                  />
                </p>
              </div>

              {startupError && !bootstrap ? (
                <div className="welcome-form">
                  <p role="alert" className="welcome-account-error">
                    {startupError}
                  </p>
                  <button type="button" className="welcome-submit" onClick={retry}>
                    重试
                  </button>
                </div>
              ) : blockingNotice ? (
                <div className="welcome-form">
                  <p role="alert" className="welcome-account-error">
                    {blockingNotice}
                  </p>
                  <button type="button" className="welcome-submit" onClick={retry}>
                    重新检查
                  </button>
                </div>
              ) : (
                <form
                  className="welcome-form"
                  ref={form}
                  autoComplete="off"
                  noValidate={!expanded}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submit(event.currentTarget);
                  }}
                >
                  <div className="welcome-fields">
                    <WelcomeRow open={expanded && showEmailField} index={0}>
                      <input
                        className="welcome-field"
                        name="email"
                        type="email"
                        autoComplete="username"
                        defaultValue={
                          mode === 'register' ? regEmail : mode === 'recover' ? recoverEmail : ''
                        }
                        maxLength={254}
                        placeholder="邮箱"
                        aria-label="邮箱"
                        disabled={!expanded || !showEmailField}
                        required={expanded && showEmailField}
                      />
                    </WelcomeRow>

                    <WelcomeRow open={expanded && showOtpField} index={0}>
                      <input
                        className="welcome-field"
                        name="code"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        placeholder="邮箱验证码"
                        aria-label="邮箱验证码"
                        disabled={!expanded || !showOtpField}
                        required={expanded && showOtpField}
                      />
                    </WelcomeRow>

                    <WelcomeRow open={expanded && showAccountNameField} index={0}>
                      <input
                        className="welcome-field"
                        name="accountName"
                        key={`name-${regEmail}-${regName}`}
                        autoComplete="off"
                        defaultValue={regName}
                        maxLength={32}
                        placeholder="账户名称"
                        aria-label="账户名称"
                        disabled={!expanded || !showAccountNameField}
                        required={expanded && showAccountNameField}
                      />
                    </WelcomeRow>

                    <WelcomeRow open={expanded && showPasswordField} index={1}>
                      <PasswordField
                        label={mode === 'recover' ? '新密码' : '密码'}
                        autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
                        enabled={expanded && showPasswordField}
                        visible={passwordVisible}
                        onToggle={() => setPasswordVisible((value) => !value)}
                      />
                    </WelcomeRow>

                    <WelcomeRow open={expanded && showConfirmField} index={2}>
                      <PasswordField
                        name="confirm"
                        label="确认密码"
                        enabled={expanded && showConfirmField}
                      />
                    </WelcomeRow>
                  </div>

                  <WelcomeRow open={expanded && showRememberCheckbox}>
                    <label className="welcome-remember">
                      <input
                        name="remember"
                        type="checkbox"
                        disabled={!expanded || !showRememberCheckbox}
                      />
                      <span>记住登录状态（30 天）</span>
                    </label>
                  </WelcomeRow>

                  {unconfigured && expanded && (
                    <p role="alert" className="welcome-account-error">
                      当前桌面版本尚未配置云端账户服务。
                    </p>
                  )}
                  {notice && !error && (
                    <p role="status" className="welcome-account-hint">
                      {notice}
                    </p>
                  )}
                  {error && (
                    <p role="alert" className="welcome-account-error">
                      {error}
                    </p>
                  )}
                  {mode === 'intro' && bootstrap?.pending_registration && (
                    <p role="status" className="welcome-account-hint">
                      检测到未完成的邮箱注册（{bootstrap.pending_registration.email}
                      ），点击「注册账户」可继续完成设置。
                    </p>
                  )}

                  <button
                    type="submit"
                    className="welcome-submit"
                    aria-label={primaryLabel}
                    disabled={busy || !bootstrap || (expanded && unconfigured)}
                  >
                    <WelcomeText text={primaryLabel} icon={<UserRound />} reduced={reduced} />
                  </button>

                  <WelcomeRow open={mode !== 'recover'}>
                    <button
                      type="button"
                      className="welcome-switch welcome-text-button"
                      aria-label={alternateLabel}
                      disabled={busy || !bootstrap || mode === 'recover'}
                      onClick={() => changeMode(mode === 'register' ? 'login' : 'register')}
                    >
                      <WelcomeText text={alternateLabel} reduced={reduced} />
                    </button>
                  </WelcomeRow>

                  <WelcomeRow open={expanded}>
                    <div className="welcome-helper">
                      {mode === 'register' && (regStep === 'otp' || regStep === 'name') ? (
                        <button
                          type="button"
                          className="welcome-text-button"
                          disabled={busy}
                          onClick={() => void resetRegistrationEmail()}
                        >
                          更换邮箱
                        </button>
                      ) : mode === 'register' && regStep === 'password' ? (
                        <button
                          type="button"
                          className="welcome-text-button"
                          disabled={busy}
                          onClick={() => {
                            clearSensitiveInputs();
                            setError('');
                            setRegStep('name');
                          }}
                        >
                          修改账户名称
                        </button>
                      ) : mode === 'recover' && recoverStep !== 'email' ? (
                        <button
                          type="button"
                          className="welcome-text-button"
                          disabled={busy}
                          onClick={() => {
                            clearSensitiveInputs();
                            setError('');
                            setResetId('');
                            setRecoverStep('email');
                          }}
                        >
                          更换邮箱
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="welcome-text-button"
                          disabled={busy}
                          onClick={() => changeMode(mode === 'recover' ? 'login' : 'intro')}
                        >
                          返回
                        </button>
                      )}

                      {mode === 'login' && (
                        <button
                          type="button"
                          className="welcome-text-button"
                          disabled={busy}
                          onClick={() => changeMode('recover')}
                        >
                          忘记密码
                        </button>
                      )}

                      {showOtpField && (
                        <button
                          type="button"
                          className="welcome-text-button"
                          disabled={busy || cooldown > 0}
                          onClick={() => void resendCode()}
                        >
                          {cooldown > 0 ? `重新发送 (${cooldown}s)` : '重新发送验证码'}
                        </button>
                      )}

                      {showAccountNameField && (
                        <p className="welcome-account-hint">3–32 位字母、数字、_ 或 -</p>
                      )}

                      {showConfirmField && (
                        <p className="welcome-account-hint">密码需为 10–128 个字符</p>
                      )}
                    </div>
                  </WelcomeRow>
                </form>
              )}
            </section>
          </main>
        </div>
        <footer className="welcome-footer">
          <div className="welcome-theme-control">
            <button
              type="button"
              className="welcome-text-button welcome-theme-toggle"
              aria-label={`切换到${nextThemeLabel}`}
              onClick={() => setTheme(dark ? 'light' : 'dark')}
            >
              {dark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
              {nextThemeLabel}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
