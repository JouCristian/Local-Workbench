import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { motion, useIsPresent } from 'motion/react';
import { appleEase, useMotionPreference } from './motion';
import { WelcomeRays } from './WelcomeRays';
import mark from '../../src-tauri/icons/welcome-mark.svg';

export const localModePreference = 'local-workbench:continue-locally';

export function Welcome({ onContinue }: { onContinue: () => void }) {
  const reduced = useMotionPreference();
  const present = useIsPresent();
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState<'login' | 'create' | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <motion.div
      className="workbench-welcome"
      inert={!present}
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : 0.34, ease: appleEase }}
    >
      <WelcomeRays active={!reduced} />
      <div className="welcome-scroll">
        <div className="welcome-layout">
          <div className="welcome-brand">
            <img src={mark} alt="" width={42} height={42} />
            Local Workbench
          </div>
          <motion.main
            className="welcome-content"
            aria-labelledby="welcome-title"
            initial={reduced ? false : { opacity: 0.65, y: 9 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduced ? 0 : 0.4, ease: appleEase }}
          >
            <h1 id="welcome-title" ref={heading} tabIndex={-1}>
              欢迎回来。
            </h1>
            <p className="welcome-intro">登录你的个人工作台，继续专注重要的事。</p>
            <form
              className="welcome-form"
              autoComplete="off"
              onSubmit={(event) => {
                event.preventDefault();
                setNotice('login');
              }}
            >
              <input
                className="welcome-field"
                type="text"
                placeholder="账户名称"
                aria-label="账户名称"
                aria-describedby="welcome-account-status"
                autoComplete="off"
              />
              <div className="welcome-field welcome-password">
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="密码"
                  aria-label="密码"
                  aria-describedby="welcome-account-status"
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? <EyeOff size={22} /> : <Eye size={22} />}
                </button>
              </div>
              <button type="submit" className="welcome-submit">
                登录工作台 <ArrowRight size={22} aria-hidden="true" />
              </button>
            </form>
            <div className="welcome-create">
              还没有账户？{' '}
              <button type="button" onClick={() => setNotice('create')}>
                创建账户
              </button>
            </div>
            <p id="welcome-account-status" className="welcome-notice" role="status">
              {notice === 'login'
                ? '登录暂未开放。你可以继续使用本地模式。'
                : notice === 'create'
                  ? '创建账户暂未开放。本地模式无需账户。'
                  : '账户功能暂未开放，本地模式可直接使用。'}
            </p>
          </motion.main>
          <footer className="welcome-footer">
            <button type="button" onClick={onContinue}>
              继续使用本地模式 <ArrowRight size={18} aria-hidden="true" />
            </button>
            <span>Local first · Private by design</span>
          </footer>
        </div>
      </div>
    </motion.div>
  );
}
