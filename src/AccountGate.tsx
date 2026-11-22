import { useEffect, useLayoutEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import App from './App';
import { Provider, errorMessage, useStore } from './state';
import { Welcome } from './components/Welcome';
import { Titlebar } from './components/Titlebar';
import { accountEntranceMs, appleEase, useMotionPreference } from './components/motion';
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

export function AccountGate() {
  const [bootstrap, setBootstrap] = useState<AccountBootstrap>();
  const [profile, setProfile] = useState<AccountProfile>();
  const [error, setError] = useState('');
  const [visit, retry] = useState(0);
  const [pendingLogin, setPendingLogin] = useState<Login>();
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [returning] = useState(() => sessionStorage.getItem(logoutHandoff) === '1');
  const reduced = useMotionPreference();
  const covered =
    leaving || !!pendingLogin || (!!profile && !workspaceReady) || (!bootstrap && !error);
  const enter = (login: Login) => {
    attachSession(login.token);
    setProfile(login.profile);
  };
  useLayoutEffect(() => {
    sessionStorage.removeItem(logoutHandoff);
  }, []);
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

  function onCovered() {
    if (leaving) {
      // Keep the cover painted during the reload that discards the old renderer and its pending callbacks.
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
          data-entering={workspaceReady && !reduced}
          style={{ animationDuration: `${accountEntranceMs}ms` }}
          inert={covered}
        >
          <Provider key={profile.uid}>
            <App profile={profile} onProfileChange={setProfile} onLogout={logout} />
            <WorkspaceReady ready={() => setWorkspaceReady(true)} />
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
            initial={{ opacity: 0, backdropFilter: 'blur(0px)' }}
            animate={{ opacity: 1, backdropFilter: reduced ? 'none' : 'blur(8px)' }}
            exit={{
              opacity: 0,
              backdropFilter: 'none',
              transition: {
                duration: reduced ? 0 : 0.28,
                ease: appleEase,
                backdropFilter: { duration: 0 },
              },
            }}
            transition={{ duration: reduced ? 0 : 0.28, ease: appleEase }}
            onAnimationComplete={onCovered}
          >
            <span className="account-handoff-spinner" aria-hidden="true" />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
