import type { Session, SupabaseClient } from '@supabase/supabase-js';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export interface CloudProfile {
  id: string;
  account_name: string;
  display_name: string;
  avatar_url: string | null;
}

const projectUrl: string = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
const publishableKey: string = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';
const configured =
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(projectUrl) &&
  /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey);
let client: SupabaseClient | null = null;
const loadedClient = configured
  ? import('@supabase/supabase-js')
      .then(({ createClient }) => {
        client = createClient(projectUrl, publishableKey, {
          auth: {
            flowType: 'pkce',
            detectSessionInUrl: false,
            storageKey: `workbench:cloud-auth:v1:${new URL(projectUrl).hostname}`,
          },
        });
        return client;
      })
      .catch(() => null)
  : Promise.resolve(null);

export function cloudAvatar(url: string | null) {
  if (!url || !client) return;
  try {
    const image = new URL(url);
    if (
      image.origin === new URL(projectUrl).origin &&
      !image.username &&
      !image.password &&
      image.pathname.startsWith('/storage/v1/object/public/')
    )
      return image.href;
  } catch {
    /* Invalid profile image. */
  }
}

const recoveryKey = `workbench:cloud-recovery:${projectUrl}`;
let recoveryOwner: string | null = null;
function recoveryIdentity() {
  try {
    return localStorage.getItem(recoveryKey);
  } catch {
    return recoveryOwner;
  }
}
function setRecoveryIdentity(uid: string | null) {
  recoveryOwner = uid;
  try {
    if (uid) localStorage.setItem(recoveryKey, uid);
    else localStorage.removeItem(recoveryKey);
  } catch {
    /* Browser storage can be unavailable. */
  }
}
const profileFields = 'id,account_name,display_name,avatar_url' as const;
const reserved = new Set([
  'admin',
  'administrator',
  'root',
  'support',
  'system',
  'workbench',
  'localworkbench',
]);
export function normalizeAccountName(input: string) {
  const name = input.trim().normalize('NFKC');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/.test(name))
    throw new Error('账户名称需为 3–32 位英文字母、数字、连字符或下划线，并以字母或数字开头。');
  if (reserved.has(name.toLowerCase())) throw new Error('此账户名称已保留，请更换。');
  return name;
}

function messageFor(error: { code?: string; status?: number; name?: string }) {
  switch (error.code) {
    case 'invalid_credentials':
      return '邮箱或密码不正确。';
    case 'email_not_confirmed':
      return '请先通过邮件验证邮箱，再登录。';
    case 'otp_expired':
      return '此验证链接已过期或已使用，请重新申请。';
    case 'same_password':
      return '请输入与原密码不同的新密码。';
    case 'weak_password':
      return '密码不符合云端安全要求，请使用更长、更复杂的密码。';
    case '23505':
      return '该账户名称已被使用，请更换。';
    case '23514':
      return '该账户名称不可用，请更换。';
    case '42501':
      return '资料操作需要已验证的邮箱和有效会话。';
  }
  if (error.status === 429) return '操作过于频繁，请稍后重试。';
  if (
    !navigator.onLine ||
    error.name === 'AuthRetryableFetchError' ||
    error.code === '' ||
    (error.status ?? 0) >= 500
  )
    return '暂时无法连接云端，请检查网络后重试。';
  return '云端操作未完成，请重试。';
}

function callbackUrl(mode: 'signup' | 'recovery') {
  return new URL(`/auth/callback?mode=${mode}`, location.origin).href;
}

// Strip authentication material before the router, worker, or any subsequent navigation.
const callback = (() => {
  if (location.pathname !== '/auth/callback') return;
  const query = new URLSearchParams(location.search);
  const fragment = new URLSearchParams(location.hash.slice(1));
  history.replaceState(history.state, '', '/#/me/profile');
  const recovery = query.get('mode') === 'recovery';
  return {
    recovery,
    token: fragment.get('token_hash') ?? query.get('token_hash'),
    code: query.get('code'),
    invalid: query.has('error') || fragment.has('error'),
  };
})();

let callbackResult: Promise<string> | undefined;
function consumeCallback() {
  return (callbackResult ??= (async () => {
    if (!callback) return '';
    if (!client) return '当前版本缺少云端认证配置。';
    if (callback.invalid || (!callback.token && !callback.code))
      return '此验证链接无效或已过期，请重新申请。';
    try {
      const result = callback.token
        ? await client.auth.verifyOtp({
            token_hash: callback.token,
            type: callback.recovery ? 'recovery' : 'email',
          })
        : await client.auth.exchangeCodeForSession(callback.code!);
      if (result.error) return messageFor(result.error);
      if (!result.data.session) return '验证已提交，请返回登录。';
      if (callback.recovery) setRecoveryIdentity(result.data.session.user.id);
      return callback.recovery ? '' : '邮箱已验证。';
    } catch {
      return '无法完成验证，请检查网络并重新申请链接。';
    } finally {
      callback.token = null;
      callback.code = null;
    }
  })());
}

type AccountState =
  | { status: 'disabled' | 'loading' | 'signed-out' | 'recovery' }
  | { status: 'confirmation'; recovery: boolean }
  | { status: 'setup'; name: string; message?: string }
  | { status: 'error'; message: string }
  | { status: 'ready'; profile: CloudProfile };

export interface CloudAccount {
  state: AccountState;
  notice: string;
  login(email: string, password: string): Promise<void>;
  register(email: string, password: string, name: string): Promise<void>;
  requestReset(email: string): Promise<void>;
  changePassword(password: string, currentPassword?: string): Promise<void>;
  setup(name: string): Promise<void>;
  logout(): Promise<void>;
  finishLink(confirm: boolean): Promise<void>;
  retry(): Promise<void>;
}

function requireClient() {
  if (!client) throw new Error('此版本尚未配置云端账户。');
  return client;
}

function requirePassword(password: string) {
  if (password.length < 10 || password.length > 128) throw new Error('密码需为 10–128 位字符。');
}

function profileInsert(uid: string, name: string) {
  return requireClient()
    .from('workbench_profiles')
    .insert({ id: uid, account_name: name, display_name: name })
    .select(profileFields)
    .single<CloudProfile>();
}

const Context = createContext<CloudAccount | null>(null);
export function useCloudAccount() {
  return useContext(Context)!;
}

export function CloudAccountProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AccountState>({ status: configured ? 'loading' : 'disabled' });
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const pendingLink = useRef(
    Boolean(callback && !callback.invalid && (callback.token || callback.code)),
  );

  const synchronize = useCallback(async (session: Session | null) => {
    if (!client) return;
    const request = ++generation.current;
    const publish = (next: AccountState) => {
      if (generation.current === request) setState(next);
    };
    if (!session) {
      publish({ status: 'signed-out' });
      return;
    }
    const uid = session.user.id;
    setState((previous) =>
      previous.status === 'ready' && previous.profile.id === uid ? previous : { status: 'loading' },
    );
    try {
      const authenticated = await client.auth.getUser(session.access_token);
      if (authenticated.error || authenticated.data.user?.id !== uid) {
        if (authenticated.error?.status === 401 || authenticated.error?.status === 403) {
          publish({ status: 'signed-out' });
          return;
        }
        publish({ status: 'error', message: messageFor(authenticated.error ?? {}) });
        return;
      }
      const user = authenticated.data.user;
      if (!user.email_confirmed_at) {
        publish({ status: 'error', message: '请先验证邮箱。' });
        return;
      }
      if (recoveryIdentity() === uid) {
        publish({ status: 'recovery' });
        return;
      }
      const result = await client
        .from('workbench_profiles')
        .select(profileFields)
        .eq('id', uid)
        .maybeSingle<CloudProfile>();
      if (result.error) {
        publish({ status: 'error', message: messageFor(result.error) });
        return;
      }
      if (result.data) {
        publish({ status: 'ready', profile: result.data });
        return;
      }
      const proposed = user.user_metadata.workbench_account_name;
      let name = '';
      try {
        if (typeof proposed === 'string') name = normalizeAccountName(proposed);
      } catch {
        /* Offer a new name. */
      }
      if (!name || generation.current !== request) {
        publish({ status: 'setup', name });
        return;
      }
      const created = await profileInsert(uid, name);
      if (created.data) publish({ status: 'ready', profile: created.data });
      else if (created.error.code === '23505' || created.error.code === '23514') {
        // Two tabs may finish the same verification event concurrently.
        const existing = await client
          .from('workbench_profiles')
          .select(profileFields)
          .eq('id', uid)
          .maybeSingle<CloudProfile>();
        if (existing.data) publish({ status: 'ready', profile: existing.data });
        else publish({ status: 'setup', name, message: messageFor(created.error) });
      } else publish({ status: 'error', message: messageFor(created.error) });
    } catch {
      publish({ status: 'error', message: '暂时无法读取云端账户，请检查网络后重试。' });
    }
  }, []);

  const retry = useCallback(async () => {
    if (!client) return;
    const result = await client.auth.getSession();
    if (result.error) {
      ++generation.current;
      setState({ status: 'error', message: messageFor(result.error) });
    } else await synchronize(result.data.session);
  }, [synchronize]);

  useEffect(() => {
    if (!configured) return;
    let active = true;
    let initialized = false;
    let timer = 0;
    let unsubscribe: (() => void) | undefined;
    void loadedClient.then(async (loaded) => {
      if (!active) return;
      if (!loaded) {
        setState({ status: 'error', message: '无法加载云端认证，请重新打开应用。' });
        return;
      }
      const subscription = loaded.auth.onAuthStateChange((event, session) => {
        if (!active || !initialized || pendingLink.current || event === 'INITIAL_SESSION') return;
        clearTimeout(timer);
        if (!session) {
          ++generation.current;
          setState({ status: 'signed-out' });
        } else {
          ++generation.current;
          setState((previous) =>
            previous.status === 'ready' && previous.profile.id !== session.user.id
              ? { status: 'loading' }
              : previous,
          );
          timer = window.setTimeout(() => void synchronize(session), 0);
        }
      });
      unsubscribe = () => subscription.data.subscription.unsubscribe();
      initialized = true;
      if (pendingLink.current) {
        setState({ status: 'confirmation', recovery: callback?.recovery === true });
        return;
      }
      const message = await consumeCallback();
      if (!active) return;
      setNotice(message);
      return retry();
    });
    return () => {
      active = false;
      ++generation.current;
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [retry, synchronize]);

  const account: CloudAccount = {
    state,
    notice,
    retry,
    async finishLink(confirm) {
      if (!pendingLink.current) return;
      if (!confirm && callback) {
        callback.token = null;
        callback.code = null;
      }
      const message = confirm ? await consumeCallback() : '';
      pendingLink.current = false;
      setNotice(message);
      await retry();
    },
    async login(email, password) {
      setNotice('');
      const result = await requireClient().auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (result.error) throw new Error(messageFor(result.error));
    },
    async register(email, password, name) {
      requirePassword(password);
      const result = await requireClient().auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: callbackUrl('signup'),
          data: { workbench_account_name: normalizeAccountName(name) },
        },
      });
      if (result.error) throw new Error(messageFor(result.error));
      if (result.data.session) {
        await requireClient().auth.signOut({ scope: 'local' });
        throw new Error('云端邮箱验证配置异常，请联系管理员。');
      }
      setNotice('请检查邮箱并完成验证。验证后可以在此登录。');
    },
    async requestReset(email) {
      const { error } = await requireClient().auth.resetPasswordForEmail(email.trim(), {
        redirectTo: callbackUrl('recovery'),
      });
      if (error) throw new Error(messageFor(error));
      setNotice('如果该邮箱已注册，重置链接将发送至你的邮箱。');
    },
    async changePassword(password, currentPassword) {
      requirePassword(password);
      const { error } = await requireClient().auth.updateUser({
        password,
        current_password: currentPassword,
      });
      if (error) throw new Error(messageFor(error));
      setRecoveryIdentity(null);
      setNotice('云端密码已更新。');
      await retry();
    },
    async setup(name) {
      const normalized = normalizeAccountName(name);
      const { data, error } = await requireClient().auth.getUser();
      if (error || !data.user?.email_confirmed_at) throw new Error('请先验证邮箱并登录。');
      const created = await profileInsert(data.user.id, normalized);
      if (created.error) throw new Error(messageFor(created.error));
      await retry();
    },
    async logout() {
      ++generation.current;
      setNotice('');
      setRecoveryIdentity(null);
      const { error } = await requireClient().auth.signOut({ scope: 'local' });
      if (error) {
        const current = await requireClient().auth.getSession();
        if (current.data.session) throw new Error(messageFor(error));
      }
      setState({ status: 'signed-out' });
    },
  };

  return <Context.Provider value={account}>{children}</Context.Provider>;
}
