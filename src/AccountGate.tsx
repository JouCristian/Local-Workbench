import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import App from './App';
import { Provider, errorMessage, useStore } from './state';
import { V2Provider } from './v2-state';
import { Welcome } from './components/Welcome';
import { Titlebar } from './components/Titlebar';
import { accountEntranceMs, appleEase, quickFadeMs, useMotionMode } from './components/motion';
import {
  accountApi,
  attachSession,
  hasAttachedSession,
  type AccountBootstrap,
  type AccountProfile,
  type Login,
} from './data/session';

const logoutHandoff = 'workbench:logout-handoff';

function WorkspaceReady({ ready }: { ready: () => void }) {
  const { loading, themeReady } = useStore();
  useEffect(() => {
    if (!loading && themeReady) ready();
  }, [loading, themeReady, ready]);
  return null;
}

export function AccountGate() {
  const [bootstrap, setBootstrap] = useState<AccountBootstrap>();
  const [profile, setProfile] = useState<AccountProfile>();
  const [error, setError] = useState('');
  const [visit, retry] = useState(0);
  const [pendingLogin, setPendingLogin] = useState<Login>();
  const [workspaceEntrance, setWorkspaceEntrance] = useState<'full' | 'fade' | 'settled'>();
  const [leaving, setLeaving] = useState(false);
  const [returning] = useState(() => sessionStorage.getItem(logoutHandoff) === '1');
  const mode = useMotionMode();
  const handoffSeconds = mode === 'full' ? 0.28 : mode === 'fade' ? quickFadeMs / 1000 : 0;
  const reloading = useRef(false);
  const freshLogin = useRef(false);
  const revalidating = useRef(false);
  const covered =
    leaving || !!pendingLogin || (!!profile && !workspaceEntrance) || (!bootstrap && !error);

  const enter = useCallback((login: Login, fresh: boolean) => {
    freshLogin.current = fresh;
    attachSession(login.token);
    setProfile(login.profile);
  }, []);

  const expireToWelcome = useCallback((notice: string) => {
    attachSession(null);
    freshLogin.current = false;
    setPendingLogin(undefined);
    setWorkspaceEntrance(undefined);
    setProfile(undefined);
    setBootstrap((current) =>
      current
        ? {
            ...current,
            login: null,
            session_notice: notice,
          }
        : current,
    );
  }, []);

  const checkOnlineSession = useCallback(async () => {
    if (!hasAttachedSession() || !navigator.onLine || revalidating.current) return;
    revalidating.current = true;
    try {
      const result = await accountApi.revalidate();
      if (!result.valid) {
        expireToWelcome(result.notice ?? '登录状态已失效，请重新登录');
      } else if (result.profile) {
        setProfile(result.profile);
      }
    } catch {
      // Keep local workspace accessible on transient errors; explicit revocations return valid=false.
    } finally {
      revalidating.current = false;
    }
  }, [expireToWelcome]);

  useLayoutEffect(() => {
    sessionStorage.removeItem(logoutHandoff);
  }, []);

  useLayoutEffect(() => {
    if (workspaceEntrance && workspaceEntrance !== 'settled' && workspaceEntrance !== mode) {
      setWorkspaceEntrance('settled');
    }
  }, [workspaceEntrance, mode]);

  useEffect(() => {
    let active = true;
    setError('');
    void accountApi
      .bootstrap()
      .then((result) => {
        if (!active) return;
        setBootstrap(result);
        if (result.login) enter(result.login, false);
      })
      .catch((error) => {
        if (active) setError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [visit, enter]);

  useEffect(() => {
    if (!profile) return;
    if (!freshLogin.current && navigator.onLine) {
      void checkOnlineSession();
    }
    const onReconnect = () => void checkOnlineSession();
    const onRevoked = (event: Event) => {
      const detail =
        event instanceof CustomEvent && typeof event.detail === 'string'
          ? event.detail
          : '登录状态已失效，请重新登录';
      expireToWelcome(detail);
    };
    window.addEventListener('online', onReconnect);
    window.addEventListener('focus', onReconnect);
    window.addEventListener('workbench:session-revoked', onRevoked);
    return () => {
      window.removeEventListener('online', onReconnect);
      window.removeEventListener('focus', onReconnect);
      window.removeEventListener('workbench:session-revoked', onRevoked);
    };
  }, [profile?.uid, checkOnlineSession, expireToWelcome]);

  useEffect(() => {
    if (!profile) return;
    const uid = profile.uid;
    let active = true;
    let pending = false;
    const refresh = () => {
      if (!active || pending || !navigator.onLine || document.hidden) return;
      pending = true;
      void accountApi
        .refreshAvatar()
        .then((next) => {
          if (active && next?.uid === uid) {
            setProfile((current) =>
              current?.uid === uid ? { ...current, avatar: next.avatar } : current,
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          pending = false;
        });
    };
    refresh();
    const timer = window.setInterval(refresh, 20000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [profile?.uid]);

  async function logout() {
    await accountApi.logout();
    attachSession(null);
    setLeaving(true);
  }

  async function onCovered() {
    if (leaving) {
      if (reloading.current) return;
      reloading.current = true;
      const color = getComputedStyle(document.documentElement)
        .getPropertyValue('--account-cover')
        .trim();
      try {
        await getCurrentWebviewWindow().setBackgroundColor(color);
      } catch {
        // The CSS cover still stays opaque when the host does not support this API.
      }
      sessionStorage.setItem(logoutHandoff, '1');
      requestAnimationFrame(() => requestAnimationFrame(() => window.location.reload()));
    } else if (pendingLogin) {
      enter(pendingLogin, true);
      setPendingLogin(undefined);
    }
  }

  return (
    <>
      {profile && (
        <div
          className="account-workspace"
          data-entering={workspaceEntrance === 'settled' ? undefined : workspaceEntrance}
          style={
            workspaceEntrance === 'full'
              ? { animationDuration: `${accountEntranceMs}ms` }
              : undefined
          }
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) setWorkspaceEntrance('settled');
          }}
          inert={covered}
        >
          <Provider key={profile.uid}>
            <V2Provider>
              <App profile={profile} onProfileChange={setProfile} onLogout={logout} />
            </V2Provider>
            <WorkspaceReady
              ready={() =>
                setWorkspaceEntrance((current) => current ?? (mode === 'system' ? 'settled' : mode))
              }
            />
          </Provider>
        </div>
      )}
      {!profile && (bootstrap || error) && (
        <Welcome
          bootstrap={bootstrap}
          startupError={error}
          retry={() => retry((value) => value + 1)}
          blocked={covered}
          returning={returning}
          onLogin={setPendingLogin}
          titlebar={<Titlebar welcome report={(error) => setError(errorMessage(error))} />}
        />
      )}
      <AnimatePresence initial={false}>
        {covered && (
          <motion.div
            className="account-handoff"
            role="status"
            aria-label={leaving ? '正在返回登录页' : '正在准备工作台'}
            initial={{ opacity: 0 }}
            animate={{
              opacity: 1,
              backdropFilter: mode === 'full' && !leaving ? 'blur(8px)' : 'none',
            }}
            exit={{
              opacity: 0,
              backdropFilter: 'none',
              transition: {
                duration: handoffSeconds,
                ease: appleEase,
                backdropFilter: { duration: 0 },
              },
            }}
            transition={{ duration: handoffSeconds, ease: appleEase }}
            onAnimationComplete={onCovered}
          >
            <span className="account-handoff-spinner" aria-hidden="true" />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
