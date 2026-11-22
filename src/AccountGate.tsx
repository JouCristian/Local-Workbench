import { useEffect, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import App from './App';
import { Provider, errorMessage } from './state';
import { Welcome } from './components/Welcome';
import { Titlebar } from './components/Titlebar';
import {
  accountApi,
  attachSession,
  type AccountBootstrap,
  type AccountProfile,
  type Login,
} from './data/session';

export function AccountGate() {
  const [bootstrap, setBootstrap] = useState<AccountBootstrap>();
  const [profile, setProfile] = useState<AccountProfile>();
  const [error, setError] = useState('');
  const [visit, retry] = useState(0);
  const enter = (login: Login) => {
    attachSession(login.token);
    setProfile(login.profile);
  };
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
    setProfile(undefined);
    // Discard pending renderer callbacks, chat drafts, and cached pages before another login.
    window.location.reload();
  }

  return (
    <>
      {profile && (
        <Provider key={profile.uid}>
          <App profile={profile} onProfileChange={setProfile} onLogout={logout} />
        </Provider>
      )}
      <AnimatePresence initial={false}>
        {!profile && (
          <Welcome
            bootstrap={bootstrap}
            startupError={error}
            retry={() => retry((value) => value + 1)}
            onLogin={enter}
            titlebar={<Titlebar welcome report={(error) => setError(errorMessage(error))} />}
          />
        )}
      </AnimatePresence>
    </>
  );
}
