import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, UserRound } from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion, useIsPresent } from 'motion/react';
import { appleEase, useMotionPreference } from './motion';
import { WelcomeFibers } from './WelcomeFibers';
import mark from '../assets/welcome-mark.svg';
import '../welcome.css';

export const localModePreference = 'local-workbench:continue-locally';

type Mode = 'intro' | 'login' | 'register';
const spring = { type: 'spring', stiffness: 420, damping: 38 } as const;

function PasswordField({ label, confirm = false }: { label: string; confirm?: boolean }) {
  const [visible, setVisible] = useState(false);
  const present = useIsPresent();
  return (
    <div className="welcome-field welcome-password">
      <input
        type={visible ? 'text' : 'password'}
        placeholder={label}
        aria-label={label}
        autoComplete="new-password"
        disabled={!present}
        required
      />
      {!confirm && (
        <button
          type="button"
          disabled={!present}
          aria-label={visible ? '隐藏密码' : '显示密码'}
          onClick={() => setVisible(!visible)}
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
  const [mode, setMode] = useState<Mode>('intro');
  const [notice, setNotice] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const expanded = mode !== 'intro';
  const registering = mode === 'register';
  const transition = { layout: reduced ? { duration: 0 } : spring };
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [mode]);
  const changeMode = (next: Mode) => {
    if (next === mode) return;
    form.current?.reset();
    setNotice(false);
    setMode(next);
  };
  const fieldAnimation = (index: number) => ({
    initial: reduced ? (false as const) : { opacity: 0, y: 13 },
    animate: { opacity: 1, y: 0 },
    exit: {
      opacity: 0,
      y: reduced ? 0 : 7,
      transition: { duration: reduced ? 0 : 0.13, ease: appleEase },
    },
    transition: {
      opacity: {
        duration: reduced ? 0 : 0.21,
        ease: appleEase,
        delay: reduced ? 0 : 0.045 * index,
      },
      y: reduced ? { duration: 0 } : { ...spring, delay: 0.045 * index },
    },
  });
  return (
    <motion.div
      className="workbench-welcome"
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
      <WelcomeFibers animated={!reduced} live={present} />
      <motion.div layoutScroll className="welcome-scroll">
        <LayoutGroup>
          <main className="welcome-layout">
            <section className="welcome-content" data-mode={mode} aria-labelledby="welcome-title">
              <motion.img
                layout="position"
                layoutDependency={mode}
                transition={transition}
                className="welcome-mark"
                src={mark}
                alt="Local Workbench"
                width={100}
                height={100}
                draggable={false}
              />
              <motion.div
                layout="position"
                layoutDependency={mode}
                transition={transition}
                className="welcome-copy"
              >
                <h1 id="welcome-title" ref={heading} tabIndex={-1}>
                  {registering ? '创建账户' : '欢迎回来'}
                </h1>
                <p>{registering ? '注册以使用个人工作台' : '登录以继续使用工作台'}</p>
              </motion.div>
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
                <div className="welcome-fields" inert={!expanded}>
                  <AnimatePresence initial={false} mode="popLayout">
                    {expanded && (
                      <motion.div key="name" {...fieldAnimation(0)}>
                        <input
                          className="welcome-field"
                          placeholder="账户名称"
                          aria-label="账户名称"
                          required
                        />
                      </motion.div>
                    )}
                    {expanded && (
                      <motion.div key="password" {...fieldAnimation(1)}>
                        <PasswordField key={mode} label="密码" />
                      </motion.div>
                    )}
                    {registering && (
                      <motion.div key="confirmation" {...fieldAnimation(2)}>
                        <PasswordField label="确认密码" confirm />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                <motion.button
                  layout="position"
                  layoutDependency={mode}
                  transition={transition}
                  type="submit"
                  className="welcome-submit"
                >
                  <UserRound aria-hidden="true" />
                  {registering ? '注册账户' : expanded ? '登录工作台' : '登录'}
                </motion.button>
                <motion.button
                  layout="position"
                  layoutDependency={mode}
                  transition={transition}
                  type="button"
                  className="welcome-switch welcome-text-button"
                  onClick={() => changeMode(registering ? 'login' : 'register')}
                >
                  {registering ? '登录' : '注册'}
                </motion.button>
                {expanded && (
                  <div className="welcome-helper">
                    <button
                      type="button"
                      className="welcome-text-button"
                      onClick={() => changeMode('intro')}
                    >
                      返回
                    </button>
                    <p role="status">
                      {notice
                        ? registering
                          ? '注册暂未开放，可继续使用本地模式。'
                          : '登录暂未开放，可继续使用本地模式。'
                        : '账户功能暂未开放'}
                    </p>
                  </div>
                )}
              </form>
            </section>
          </main>
        </LayoutGroup>
      </motion.div>
      <footer className="welcome-footer">
        <button type="button" className="welcome-text-button" onClick={onContinue}>
          继续使用本地模式
        </button>
      </footer>
    </motion.div>
  );
}
