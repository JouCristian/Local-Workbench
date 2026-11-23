import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Eye, EyeOff, Moon, Sun, UserRound } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { errorMessage } from '../state';
import { accountApi, type AccountBootstrap, type Login } from '../data/session';
import { useColorScheme } from '../presentation/themeTransition';
import type { ThemePreference } from '../domain/preferences';
import { RecoveryCodes } from './RecoveryCodes';
import { accountEntranceMs, appleEase, useMotionMode } from './motion';
import { WelcomeFibers } from './WelcomeFibers';
import mark from '../assets/welcome-mark.svg?inline';
import darkMark from '../assets/welcome-mark-dark.svg?inline';
import '../welcome.css';

type Mode = 'intro' | 'login' | 'register' | 'recover';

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
        required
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
  onDemoLogin,
  onLogin,
  titlebar,
}: {
  bootstrap?: AccountBootstrap;
  startupError: string;
  retry: () => void;
  blocked: boolean;
  returning: boolean;
  onDemoLogin?: () => Promise<Login>;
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
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<{
    codes: string[];
    login?: Login;
    backup?: string | null;
  }>();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const expanded = mode !== 'intro';
  const registering = mode === 'register';
  const recovering = mode === 'recover';
  const setup = bootstrap?.legacy_pending === true;
  const title = receipt
    ? '保存恢复码'
    : recovering
      ? '重设密码'
      : registering
        ? '创建账户'
        : '欢迎回来';
  const subtitle = receipt
    ? '为账户保留恢复方式'
    : setup
      ? '创建首个账户并迁移已有工作台'
      : recovering
        ? '使用预先保存的一枚恢复码'
        : registering
          ? '注册以使用个人工作台'
          : '登录以继续使用工作台';
  const primaryLabel = busy
    ? '正在处理…'
    : recovering
      ? '重设密码'
      : registering
        ? '注册账户'
        : expanded
          ? '登录工作台'
          : setup
            ? '开始迁移'
            : '登录';
  const alternateLabel = registering ? '登录' : '注册';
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
  const changeMode = (next: Mode) => {
    if (next === mode || busy || receipt) return;
    if (next !== 'intro') {
      const input = form.current?.elements.namedItem('password');
      if (input instanceof HTMLInputElement) input.value = '';
      if (next === 'recover' || next === 'register') {
        for (const key of ['confirm', 'code']) {
          const field = form.current?.elements.namedItem(key);
          if (field instanceof HTMLInputElement) field.value = '';
        }
      }
      setPasswordVisible(false);
    }
    setError('');
    setMode(next);
  };
  async function submit(element: HTMLFormElement) {
    if (!bootstrap || busy) return;
    if (!expanded) {
      changeMode(setup ? 'register' : 'login');
      return;
    }
    const fields = new FormData(element);
    const name = String(fields.get('username') ?? '');
    const password = String(fields.get('password') ?? '');
    if ((registering || recovering) && password !== fields.get('confirm')) {
      setError('两次输入的密码不一致');
      return;
    }
    setError('');
    setBusy(true);
    try {
      if (registering) {
        const result = await accountApi.register(name, password);
        element.reset();
        setReceipt({
          codes: result.recovery_codes,
          login: result.login,
          backup: result.migration_backup,
        });
      } else if (recovering) {
        const codes = await accountApi.recover(name, String(fields.get('code') ?? ''), password);
        element.reset();
        setReceipt({ codes });
      } else {
        const login = await accountApi.login(name, password, fields.has('remember'));
        element.reset();
        onLogin(login);
      }
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className="desktop-shell auth-entry"
      inert={blocked}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded && !receipt) {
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
                    measure="登录以继续使用工作台"
                    delay={0.07}
                    reduced={reduced}
                  />
                </p>
              </div>
              {receipt ? (
                <div className="welcome-form">
                  {receipt.backup && (
                    <p className="welcome-account-hint" title={receipt.backup}>
                      已有工作台已迁移，旧库和迁移备份已保留。
                    </p>
                  )}
                  <RecoveryCodes
                    codes={receipt.codes}
                    done={() => {
                      setReceipt(undefined);
                      if (receipt.login) onLogin(receipt.login);
                      else setMode('login');
                    }}
                  />
                </div>
              ) : startupError && !bootstrap ? (
                <div className="welcome-form">
                  <p role="alert" className="welcome-account-error">
                    {startupError}
                  </p>
                  <button type="button" onClick={retry}>
                    重试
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
                    <WelcomeRow open={expanded}>
                      <input
                        className="welcome-field"
                        name="username"
                        autoComplete="username"
                        defaultValue={setup ? (bootstrap?.setup_username ?? '') : ''}
                        readOnly={setup && !!bootstrap?.setup_username}
                        maxLength={32}
                        placeholder="账户名称"
                        aria-label="账户名称"
                        disabled={!expanded}
                        required
                      />
                    </WelcomeRow>
                    <WelcomeRow open={expanded} index={1}>
                      <PasswordField
                        label={recovering ? '新密码' : '密码'}
                        autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
                        enabled={expanded}
                        visible={passwordVisible}
                        onToggle={() => setPasswordVisible((value) => !value)}
                      />
                    </WelcomeRow>
                    <WelcomeRow open={registering || recovering} index={2}>
                      <PasswordField
                        name="confirm"
                        label="确认密码"
                        enabled={registering || recovering}
                      />
                    </WelcomeRow>
                    <WelcomeRow open={recovering} index={3}>
                      <input
                        className="welcome-field"
                        name="code"
                        placeholder="恢复码"
                        aria-label="恢复码"
                        autoComplete="off"
                        maxLength={64}
                        disabled={!recovering}
                        required
                      />
                    </WelcomeRow>
                  </div>
                  <WelcomeRow open={mode === 'login'}>
                    <label className="welcome-remember">
                      <input name="remember" type="checkbox" disabled={mode !== 'login'} />
                      <span>记住登录状态（30 天）</span>
                    </label>
                  </WelcomeRow>
                  {error && (
                    <p role="alert" className="welcome-account-error">
                      {error}
                    </p>
                  )}
                  {setup && !expanded && (
                    <p className="welcome-account-hint">创建账户时将自动备份并验证旧库。</p>
                  )}
                  <button
                    type="submit"
                    className="welcome-submit"
                    aria-label={primaryLabel}
                    disabled={busy || !bootstrap}
                  >
                    <WelcomeText text={primaryLabel} icon={<UserRound />} reduced={reduced} />
                  </button>
                  {onDemoLogin && mode === 'intro' && !busy && (
                    <button
                      type="button"
                      className="welcome-text-button mobile-demo-entry"
                      onClick={() => {
                        setBusy(true);
                        setError('');
                        void onDemoLogin()
                          .then(onLogin)
                          .catch((error) => setError(errorMessage(error)))
                          .finally(() => setBusy(false));
                      }}
                    >
                      登录演示账户
                    </button>
                  )}
                  <WelcomeRow open={!setup && !recovering}>
                    <button
                      type="button"
                      className="welcome-switch welcome-text-button"
                      aria-label={alternateLabel}
                      disabled={busy || !bootstrap || setup || recovering}
                      onClick={() => changeMode(registering ? 'login' : 'register')}
                    >
                      <WelcomeText text={alternateLabel} reduced={reduced} />
                    </button>
                  </WelcomeRow>
                  <WelcomeRow open={expanded}>
                    <div className="welcome-helper">
                      <button
                        type="button"
                        className="welcome-text-button"
                        disabled={busy}
                        onClick={() => changeMode(recovering ? 'login' : 'intro')}
                      >
                        返回
                      </button>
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
                      {(registering || recovering) && (
                        <p className="welcome-account-hint">密码至少 10 个字符</p>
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
