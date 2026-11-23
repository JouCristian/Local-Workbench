import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import App from './App';
import { Provider, errorMessage, useStore } from './state';
import { Welcome } from './components/Welcome';
import { Titlebar } from './components/Titlebar';
import { accountEntranceMs, appleEase, quickFadeMs, useMotionMode } from './components/motion';
import {
  accountApi,
  attachSession,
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

export function AccountGate({
  renderMobileNavigation,
  onDemoLogin,
}: Pick<React.ComponentProps<typeof App>, 'renderMobileNavigation'> & {
  onDemoLogin?: () => Promise<Login>;
} = {}) {
  const [bootstrap, setBootstrap] = useState<AccountBootstrap>();
  const [profile, setProfile] = useState<AccountProfile>();
  const [error, setError] = useState('');
  const [visit, retry] = useState(0);
  const [pendingLogin, setPendingLogin] = useState<Login>();
  const [workspaceEntrance, setWorkspaceEntrance] = useState<'full' | 'fade' | 'settled'>();
  const [leaving, setLeaving] = useState(false);
  const [returning, setReturning] = useState(() => sessionStorage.getItem(logoutHandoff) === '1');
  const mode = useMotionMode();
  const handoffSeconds = mode === 'full' ? 0.28 : mode === 'fade' ? quickFadeMs / 1000 : 0;
  const reloading = useRef(false);
  const covered =
    leaving || !!pendingLogin || (!!profile && !workspaceEntrance) || (!bootstrap && !error);
  const enter = (login: Login) => {
    attachSession(login.token);
    setProfile(login.profile);
  };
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
        if (result.login) enter(result.login);
      })
      .catch((error) => {
        if (active) setError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [visit]);

  async function logout() {
    await accountApi.logout();
    attachSession(null);
    setLeaving(true);
  }

  function finishMobileLogout() {
    setProfile(undefined);
    setWorkspaceEntrance(undefined);
    setBootstrap((current) => current && { ...current, login: null });
    setReturning(true);
    setLeaving(false);
  }

  useEffect(() => {
    if (!renderMobileNavigation || (!leaving && !pendingLogin)) return;
    const timer = window.setTimeout(() => {
      if (leaving) finishMobileLogout();
      else if (pendingLogin) {
        enter(pendingLogin);
        setPendingLogin(undefined);
      }
    }, handoffSeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [renderMobileNavigation, leaving, pendingLogin, handoffSeconds]);

  async function onCovered() {
    if (leaving) {
      if (reloading.current) return;
      reloading.current = true;
      // Match the WebView's clear color and the next document's first paint to this cover.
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
      enter(pendingLogin);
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
            <App
              profile={profile}
              onProfileChange={setProfile}
              onLogout={logout}
              renderMobileNavigation={renderMobileNavigation}
            />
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
          onDemoLogin={onDemoLogin}
          onLogin={setPendingLogin}
          titlebar={<Titlebar welcome report={(error) => setError(errorMessage(error))} />}
        />
      )}
      {renderMobileNavigation ? (
        <div
          className="account-handoff mobile-account-handoff"
          data-covered={covered}
          style={{ '--mobile-cover-time': `${handoffSeconds}s` } as CSSProperties}
          role="status"
          aria-hidden={!covered}
          aria-label={leaving ? '正在返回登录页' : '正在准备工作台'}
        >
          <span className="account-handoff-spinner" aria-hidden="true" />
        </div>
      ) : (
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
      )}
    </>
  );
}
