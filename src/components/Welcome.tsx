import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Eye, EyeOff, Moon, Sun, UserRound } from 'lucide-react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { useStore } from '../state';
import { appleEase, useMotionPreference } from './motion';
import { WelcomeFibers } from './WelcomeFibers';
import mark from '../assets/welcome-mark.svg?inline';
import darkMark from '../assets/welcome-mark-dark.svg?inline';
import '../welcome.css';

export const localModePreference = 'local-workbench:continue-locally';

type Mode = 'intro' | 'login' | 'register';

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
  enabled,
  visible = false,
  onToggle,
}: {
  label: string;
  enabled: boolean;
  visible?: boolean;
  onToggle?: () => void;
}) {
  return (
    <div className="welcome-field welcome-password">
      <input
        type={visible ? 'text' : 'password'}
        placeholder={label}
        aria-label={label}
        autoComplete="new-password"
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

export function Welcome({ onContinue }: { onContinue: () => void }) {
  const reduced = useMotionPreference();
  const present = useIsPresent();
  const { colorScheme, setTheme, themeReady, themeSaving } = useStore();
  const [themeError, setThemeError] = useState(false);
  const [mode, setMode] = useState<Mode>('intro');
  const [notice, setNotice] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const expanded = mode !== 'intro';
  const registering = mode === 'register';
  const title = registering ? '创建账户' : '欢迎回来';
  const subtitle = registering ? '注册以使用个人工作台' : '登录以继续使用工作台';
  const primaryLabel = registering ? '注册账户' : expanded ? '登录工作台' : '登录';
  const alternateLabel = registering ? '登录' : '注册';
  const status = notice
    ? `${registering ? '注册' : '登录'}暂未开放，可继续使用本地模式。`
    : '账户功能暂未开放';
  const dark = colorScheme === 'dark';
  const nextThemeLabel = dark ? '浅色模式' : '深色模式';
  useEffect(() => {
    if (themeReady) heading.current?.focus({ preventScroll: true });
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
  }, [mode, reduced, themeReady]);
  const toggleTheme = async () => {
    if (!themeReady || themeSaving) return;
    setThemeError(false);
    try {
      await setTheme(dark ? 'light' : 'dark');
    } catch {
      setThemeError(true);
    }
  };
  const changeMode = (next: Mode) => {
    if (next === mode) return;
    if (next !== 'intro') {
      form.current?.reset();
      setPasswordVisible(false);
    }
    setNotice(false);
    setMode(next);
  };
  return (
    <motion.div
      className="workbench-welcome"
      data-theme-ready={themeReady}
      inert={!present}
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : 0.34, ease: appleEase }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded) {
          event.preventDefault();
          changeMode('intro');
        }
      }}
    >
      <WelcomeFibers animated={!reduced} live={present && themeReady} colorScheme={colorScheme} />
      <div className="welcome-scroll">
        <main className="welcome-layout">
          <section className="welcome-content" data-mode={mode} aria-labelledby="welcome-title">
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
            <form
              className="welcome-form"
              ref={form}
              autoComplete="off"
              noValidate={!expanded}
              onSubmit={(event) => {
                event.preventDefault();
                if (!expanded) changeMode('login');
                else setNotice(true);
              }}
            >
              <div className="welcome-fields">
                <WelcomeRow open={expanded}>
                  <input
                    className="welcome-field"
                    placeholder="账户名称"
                    aria-label="账户名称"
                    disabled={!expanded}
                    required
                  />
                </WelcomeRow>
                <WelcomeRow open={expanded} index={1}>
                  <PasswordField
                    label="密码"
                    enabled={expanded}
                    visible={passwordVisible}
                    onToggle={() => setPasswordVisible((value) => !value)}
                  />
                </WelcomeRow>
                <WelcomeRow open={registering} index={2}>
                  <PasswordField label="确认密码" enabled={registering} />
                </WelcomeRow>
              </div>
              <button type="submit" className="welcome-submit" aria-label={primaryLabel}>
                <WelcomeText text={primaryLabel} icon={<UserRound />} reduced={reduced} />
              </button>
              <button
                type="button"
                className="welcome-switch welcome-text-button"
                aria-label={alternateLabel}
                onClick={() => changeMode(registering ? 'login' : 'register')}
              >
                <WelcomeText text={alternateLabel} reduced={reduced} />
              </button>
              <WelcomeRow open={expanded}>
                <div className="welcome-helper">
                  <button
                    type="button"
                    className="welcome-text-button"
                    onClick={() => changeMode('intro')}
                  >
                    返回
                  </button>
                  <p>
                    <span className="sr-only" role="status">
                      {status}
                    </span>
                    <WelcomeText
                      text={status}
                      measure="登录暂未开放，可继续使用本地模式。"
                      reduced={reduced}
                    />
                  </p>
                </div>
              </WelcomeRow>
            </form>
          </section>
        </main>
      </div>
      <footer className="welcome-footer">
        <button
          type="button"
          className="welcome-text-button"
          aria-disabled={themeSaving}
          onClick={() => {
            if (!themeSaving) onContinue();
          }}
        >
          继续使用本地模式
        </button>
        <div className="welcome-theme-control">
          {themeError && <p role="status">外观未能保存，请重试。</p>}
          <button
            type="button"
            className="welcome-text-button welcome-theme-toggle"
            aria-label={`切换到${nextThemeLabel}`}
            aria-disabled={!themeReady || themeSaving}
            onClick={toggleTheme}
          >
            {dark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
            {nextThemeLabel}
          </button>
        </div>
      </footer>
    </motion.div>
  );
}
