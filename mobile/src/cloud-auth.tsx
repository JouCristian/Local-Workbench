import {readAvatar,cacheAvatar,warmImage,type AvatarSnapshot} from './avatar-cache'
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
  avatar_image?: string | null;
  email: string;
}

const projectUrl: string = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
const publishableKey: string = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';
const allowLocalTestOrigin = import.meta.env.VITE_WORKBENCH_TEST_LOCAL_AUTH === '1';
const configured =
  (/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(projectUrl) ||
    (allowLocalTestOrigin && /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(projectUrl))) &&
  /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey);

let client: SupabaseClient | null = null;
let transientClient: SupabaseClient | null = null;
let clientLoadPromise: Promise<SupabaseClient | null> | null = null;

/**
 * iOS Safari / standalone PWA can occasionally drop a keep-alive socket with
 * `TypeError: Load failed` right after waking from background or closing a modal.
 * Retry once cleanly on transport-level network failure before surfacing an error.
 */
async function resilientFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    const response = await fetch(input, init);
    if (
      (response.status === 502 || response.status === 503 || response.status === 504) &&
      (!init?.method || init.method.toUpperCase() === 'GET') &&
      !init?.signal?.aborted
    ) {
      await new Promise((resolve) => window.setTimeout(resolve, 350));
      return fetch(input, { ...init, cache: 'no-store' });
    }
    return response;
  } catch (err) {
    if (init?.signal?.aborted || !navigator.onLine) throw err;
    await new Promise((resolve) => window.setTimeout(resolve, 350));
    return fetch(input, { ...init, cache: 'no-store' });
  }
}

function loadClient(): Promise<SupabaseClient | null> {
  if (!configured) return Promise.resolve(null);
  if (client) return Promise.resolve(client);
  if (!clientLoadPromise) {
    clientLoadPromise = import('@supabase/supabase-js')
      .then(({ createClient }) => {
        client = createClient(projectUrl, publishableKey, {
          global: { fetch: resilientFetch },
          auth: {
            flowType: 'pkce',
            detectSessionInUrl: false,
            storageKey: `workbench:cloud-auth:v1:${new URL(projectUrl).host}`,
          },
        });
        return client;
      })
      .catch(() => {
        clientLoadPromise = null;
        return null;
      });
  }
  return clientLoadPromise;
}

const loadedClient = loadClient();

async function getTransientClient(): Promise<SupabaseClient> {
  requireClient();
  if (!transientClient) {
    const { createClient } = await import('@supabase/supabase-js');
    transientClient = createClient(projectUrl, publishableKey, {
      global: { fetch: resilientFetch },
      auth: {
        flowType: 'implicit',
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: 'workbench:cloud-transient:v1',
      },
    });
  }
  return transientClient;
}

export function cloudAvatar(url: string | null, image?: string | null) {
  if (image !== undefined)
    return image &&
      image.length <= 400000 &&
      /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)
      ? image
      : undefined;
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

function isFormalPasswordJwt(accessToken: string): boolean {
  try {
    const parts = accessToken.split('.');
    if (parts.length < 2) return false;
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const payload = JSON.parse(atob(padded)) as { amr?: Array<{ method?: string }> };
    if (!Array.isArray(payload.amr)) return false;
    const methods = payload.amr.map((entry) => entry?.method).filter(Boolean);
    return (
      methods.includes('password') &&
      !methods.some((m) => m === 'otp' || m === 'recovery' || m === 'invite' || m === 'magiclink')
    );
  } catch {
    return false;
  }
}

type PasswordLinkMode = 'recovery' | 'invite';
type EmailLinkMode = PasswordLinkMode | 'signup';

interface PendingRegistrationRecord {
  uid: string;
  email: string;
  accountName: string;
  passwordReady: boolean;
  updatedAt: number;
}

const PENDING_REGISTRATION_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_PROOF_TTL_MS = 10 * 60 * 1000;
const passwordLinkKey = `workbench:cloud-recovery:${projectUrl}`;
const pendingRegKey = `workbench:pending-registration:v1:${projectUrl}`;

let passwordLinkOwner: string | null = null;
let memoryPendingReg: PendingRegistrationRecord | null = null;

function pendingPasswordMode(uid: string): PasswordLinkMode | undefined {
  let owner = passwordLinkOwner;
  try {
    owner = localStorage.getItem(passwordLinkKey);
  } catch {
    /* Keep the in-memory owner when storage is unavailable. */
  }
  if (owner === uid) return 'recovery';
  if (owner === `invite:${uid}`) return 'invite';
}

function setPendingPasswordLink(uid: string | null, mode: PasswordLinkMode = 'recovery') {
  passwordLinkOwner = uid && mode === 'invite' ? `invite:${uid}` : uid;
  try {
    if (passwordLinkOwner) localStorage.setItem(passwordLinkKey, passwordLinkOwner);
    else localStorage.removeItem(passwordLinkKey);
  } catch {
    /* Browser storage can be unavailable. */
  }
}

function readPendingRegistration(): PendingRegistrationRecord | null {
  try {
    const raw = localStorage.getItem(pendingRegKey);
    if (!raw) return memoryPendingReg;
    const parsed = JSON.parse(raw) as PendingRegistrationRecord;
    if (
      !parsed?.uid ||
      !parsed?.email ||
      Date.now() - parsed.updatedAt > PENDING_REGISTRATION_TTL_MS
    ) {
      writePendingRegistration(null);
      return null;
    }
    memoryPendingReg = parsed;
    return parsed;
  } catch {
    return memoryPendingReg;
  }
}

function writePendingRegistration(record: PendingRegistrationRecord | null) {
  memoryPendingReg = record;
  try {
    if (record) localStorage.setItem(pendingRegKey, JSON.stringify(record));
    else localStorage.removeItem(pendingRegKey);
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

export function normalizeAccountName(input: string, allowJouCristian = false) {
  const name = input.trim().normalize('NFKC');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/.test(name))
    throw new Error('账户名称需为 3–32 位英文字母、数字、连字符或下划线，并以字母或数字开头。');
  const key = name.toLowerCase();
  if (reserved.has(key) || (!allowJouCristian && key === 'joucristian'))
    throw new Error('此账户名称已保留，请更换。');
  return name;
}

function normalizeEmail(input: string) {
  const email = input.trim().toLowerCase();
  if (
    !email ||
    email.length > 254 ||
    /\s/.test(email) ||
    !/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(email)
  ) {
    throw new Error('请输入有效的邮箱地址。');
  }
  return email;
}

function normalizeOtp(input: string) {
  const code = input.trim();
  if (!/^\d{6}$/.test(code)) throw new Error('请输入收到的 6 位数字验证码。');
  return code;
}

function isInvalidSessionError(
  error?: { code?: string; status?: number; message?: string } | null,
) {
  if (!error) return false;
  if (error.status === 400 || error.status === 401 || error.status === 403) return true;
  if (
    error.code &&
    [
      'bad_jwt',
      'invalid_jwt',
      'session_not_found',
      'user_not_found',
      'refresh_token_not_found',
      'invalid_refresh_token',
      'refresh_token_already_used',
    ].includes(error.code)
  ) {
    return true;
  }
  const msg = error.message?.toLowerCase() ?? '';
  return (
    msg.includes('invalid refresh token') ||
    msg.includes('session from session_id claim') ||
    msg.includes('token is expired') ||
    msg.includes('invalid jwt')
  );
}

function clearLocalAuthStorage() {
  if (!configured) return;
  try {
    localStorage.removeItem(`workbench:cloud-auth:v1:${new URL(projectUrl).host}`);
  } catch {
    /* Ignore unavailable storage. */
  }
}

function messageFor(error: { code?: string; status?: number; name?: string; message?: string }) {
  switch (error.code) {
    case 'signup_disabled':
      return '当前暂未开放邮箱注册。';
    case 'captcha_failed':
      return '人机验证失败，请重新验证后重试。';
    case 'invalid_credentials':
      return '邮箱或密码不正确。';
    case 'email_not_confirmed':
      return '请先通过邮箱验证码完成验证，再登录。';
    case 'user_already_exists':
    case 'email_exists':
      return '该邮箱已注册账户，请直接登录或使用忘记密码。';
    case 'otp_expired':
    case 'otp_disabled':
    case 'flow_state_expired':
      return '验证码错误或已过期，请核对后重试或重新发送。';
    case 'over_email_send_rate_limit':
      return '验证码发送过于频繁，请稍后再试。';
    case 'same_password':
      return '请输入与原密码不同的新密码。';
    case 'weak_password':
      return '密码不符合安全要求，请使用至少 10 位更复杂的密码。';
    case '23505':
      return '该账户名称已被使用，请更换。';
    case '23514':
      return '此账户名称不可用或已保留，请更换。';
    case '42501':
      return '当前会话无权执行此操作，请使用邮箱和密码重新登录。';
  }
  if (error.message?.includes('workbench_signup_restricted')) return '此邮箱尚未获准参与注册测试。';
  if (error.message?.toLowerCase().includes('already registered')) {
    return '该邮箱已注册账户，请直接登录或使用忘记密码。';
  }
  if (error.status === 429) return '操作过于频繁，请稍后重试。';
  const msg = error.message?.toLowerCase() ?? '';
  if (!navigator.onLine) return '设备当前离线，请联网后重试。';
  if (msg.includes('error sending') && msg.includes('email')) {
    return '验证码邮件暂时未能发出，请稍后重新发送。';
  }
  if ((error.status ?? 0) >= 500 || error.code === 'unexpected_failure') {
    return '云端认证服务暂时异常，请稍后重试。';
  }
  if (
    error.name === 'AuthRetryableFetchError' ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('networkerror')
  )
    return '暂时无法连接云端认证服务，请稍后重试。';
  return '云端操作未完成，请重试。';
}

function emailLinkMode(value: string | null): EmailLinkMode | undefined {
  if (value === 'invite' || value === 'recovery' || value === 'signup') return value;
}

// Strip authentication material before the router, worker, or any subsequent navigation.
const callback = (() => {
  const onCallbackPath = location.pathname === '/auth/callback';
  const query = new URLSearchParams(location.search);
  const fragment = new URLSearchParams(location.hash.slice(1));
  const access_token = fragment.get('access_token');
  const refresh_token = fragment.get('refresh_token');
  if (!onCallbackPath && (location.pathname !== '/' || (!access_token && !refresh_token))) return;
  const routedMode = emailLinkMode(query.get('mode'));
  const providerMode = emailLinkMode(fragment.get('type'));
  const mode = routedMode ?? providerMode;
  const session = access_token && refresh_token ? { access_token, refresh_token } : null;
  history.replaceState(history.state, '', '/#/me/profile');
  return {
    mode,
    session,
    token: onCallbackPath ? (fragment.get('token_hash') ?? query.get('token_hash')) : null,
    code: onCallbackPath ? query.get('code') : null,
    invalid:
      !mode ||
      (query.has('mode') && !routedMode) ||
      (Boolean(access_token || refresh_token) && (!session || providerMode !== mode)) ||
      query.has('error') ||
      fragment.has('error'),
  };
})();

export function hasPendingCloudEmailLink() {
  return Boolean(
    callback && !callback.invalid && (callback.session || callback.token || callback.code),
  );
}

function clearEmailLink() {
  if (!callback) return;
  callback.session = null;
  callback.token = null;
  callback.code = null;
}

let callbackResult: Promise<string> | undefined;
async function consumeCallback(email?: string) {
  if (!callback) return '';
  if (!client) return '当前版本缺少云端认证配置。';
  if (!hasPendingCloudEmailLink() || !callback.mode) {
    clearEmailLink();
    return callbackResult ?? '此验证链接无效或已过期，请重新申请。';
  }
  const auth = client.auth;
  const { mode, session, token, code } = callback;
  let verifiedEmailLinkUid: string | undefined;
  if (session) {
    const identity = await auth.getUser(session.access_token);
    if (identity.error) throw new Error(messageFor(identity.error));
    const user = identity.data.user;
    if (
      !user?.email_confirmed_at ||
      !email ||
      user.email?.toLowerCase() !== email.trim().toLowerCase()
    ) {
      throw new Error('邮箱与邮件链接对应的账户不一致，请核对后重试。');
    }
    verifiedEmailLinkUid = user.id;
  }
  return (callbackResult ??= (async () => {
    try {
      const result = session
        ? await auth.setSession(session)
        : token
          ? await auth.verifyOtp({ token_hash: token, type: mode === 'signup' ? 'email' : mode })
          : await auth.exchangeCodeForSession(code!);
      if (result.error) return messageFor(result.error);
      if (!result.data.session) return '验证已提交，请返回登录。';
      const user = result.data.session.user;
      if (!user.email_confirmed_at || (verifiedEmailLinkUid && user.id !== verifiedEmailLinkUid)) {
        await auth.signOut({ scope: 'local' });
        return '邮件链接未能确认账户身份，请重新申请。';
      }
      if (mode === 'signup') {
        writePendingRegistration({
          uid: user.id,
          email: user.email ?? email ?? '',
          accountName: '',
          passwordReady: false,
          updatedAt: Date.now(),
        });
        return '邮箱已验证，请继续设置账户名称与登录密码。';
      }
      setPendingPasswordLink(user.id, mode);
      return '';
    } catch {
      return '无法完成验证，请检查网络并重新申请。';
    } finally {
      clearEmailLink();
    }
  })());
}

export type AccountState =
  | { status: 'disabled' | 'loading' | 'signed-out' }
  | { status: PasswordLinkMode; email: string }
  | { status: 'confirmation'; mode: EmailLinkMode; needsEmail: boolean }
  | {
      status: 'register-resume';
      email: string;
      accountName: string;
      passwordReady: boolean;
      message?: string;
    }
  | { status: 'register-success'; email: string; accountName: string }
  | { status: 'reset-success'; email: string }
  | { status: 'setup'; email: string; name: string; message?: string }
  | { status: 'error'; message: string }
  | { status: 'ready'; profile: CloudProfile };

export interface CloudAccount {
  state: AccountState;
  notice: string;
  clearNotice(): void;
  acknowledgeSuccess(): void;
  login(email: string, password: string): Promise<void>;
  registerStart(email: string): Promise<string>;
  registerResend(email: string): Promise<void>;
  registerVerify(email: string, code: string): Promise<string>;
  registerSetName(name: string): Promise<string>;
  registerComplete(name: string, password: string): Promise<void>;
  cancelRegistration(): Promise<void>;
  passwordResetStart(email: string): Promise<string>;
  passwordResetVerify(email: string, code: string): Promise<void>;
  passwordResetComplete(password: string): Promise<void>;
  changePasswordStart(): Promise<string>;
  changePasswordVerify(code:string):Promise<(newPassword:string)=>Promise<void>>;
  completeLinkPassword(password: string): Promise<void>;
  updateAccountName(name: string): Promise<void>;
  updateAvatar(image: string | null): Promise<void>;
  setup(name: string): Promise<void>;
  finishDeletion(): Promise<void>;
  logout(): Promise<void>;
  finishLink(confirm: boolean, email?: string): Promise<void>;
  retry(): Promise<void>;
}

export function requireClient() {
  if (!client) throw new Error('此版本尚未配置云端账户。');
  return client;
}

export async function readSyncedWorkspace(
  uid: string,
  signal: AbortSignal,
  revision?: number,
): Promise<unknown> {
  const table = requireClient().from('workbench_workspace_snapshots');
  if (revision !== undefined) {
    const cursor = await table
      .select('revision')
      .eq('owner_id', uid)
      .abortSignal(signal)
      .maybeSingle<{ revision: number }>();
    if (cursor.error) throw new Error('无法刷新云端工作台。');
    if (cursor.data === null) return null;
    if (cursor.data.revision === revision) return undefined;
  }
  const result = await table
    .select('revision,write_id,synced_at,workspace')
    .eq('owner_id', uid)
    .abortSignal(signal)
    .maybeSingle();
  if (result.error) throw new Error('无法刷新云端工作台。');
  return result.data;
}

export class WorkspacePublishConflict extends Error {}
export class WorkspacePublishUnconfirmed extends Error {}

export async function publishWorkspace(
  uid: string,
  revision: number,
  submission: string,
  document: import('../../src/domain/model').Data,
  signal?: AbortSignal,
) {
  const client = requireClient();
  const identityQuery = client.rpc('workbench_workspace_identity');
  if (signal) identityQuery.abortSignal(signal);
  const identity = await identityQuery.single<{
    cloud_user_id: string;
    local_user_id: string;
  }>();
  if (identity.error || identity.data?.cloud_user_id !== uid || !identity.data?.local_user_id)
    throw new Error('当前会话无权写入工作空间，请重新登录。');
  const publish = client.rpc('workbench_publish_workspace', {
    source_id: identity.data.local_user_id,
    base_revision: revision,
    submission_id: submission,
    document,
  });
  if (signal) publish.retry(false).abortSignal(signal);
  const result = await publish.single<{ revision: number; write_id: string; synced_at: string }>();
  if (result.error) {
    if (result.error.code === '40001') throw new WorkspacePublishConflict('云端已有新改动，请刷新后重试。');
    if (result.error.code === '42501') throw new Error('当前会话无权同步，请重新登录。');
    if (result.error.code === '23514') throw new Error('工作空间数据超过云端限制或格式有误。');
    const receipt = await readSyncedWorkspace(uid, AbortSignal.timeout(12000)).catch(() => null);
    if (
      receipt &&
      typeof receipt === 'object' &&
      'write_id' in receipt &&
      receipt.write_id === submission
    )
      return receipt;
    throw new WorkspacePublishUnconfirmed('暂未确认保存结果，已保留表单。请联网核对。');
  }
  return result.data;
}

function requirePassword(password: string) {
  if (password.length < 10 || password.length > 128) throw new Error('密码需为 10–128 位字符。');
}

type RawCloudProfile = Omit<CloudProfile, 'email' | 'avatar_image'>;

function profileInsert(uid: string, name: string) {
  return requireClient()
    .from('workbench_profiles')
    .insert({ id: uid, account_name: name, display_name: name })
    .select(profileFields)
    .single<RawCloudProfile>();
}

function randomBootstrapPassword() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `Wb!${hex}`;
}

interface ResetProofState {
  email: string;
  uid: string;
  expiresAt: number;
}

const Context = createContext<CloudAccount | null>(null);
export function useCloudAccount() {
  return useContext(Context)!;
}

export function CloudAccountProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AccountState>({ status: configured ? 'loading' : 'disabled' });
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const pendingLink = useRef(hasPendingCloudEmailLink());
  const resetProof = useRef<ResetProofState | null>(null);
  const revalidating = useRef(false);
  const mutatingFlow = useRef(false);

  const [avatar, setAvatar] = useState<{ uid: string; image: string | null }>();
  const avatarCursor = useRef<{ uid: string; tag: string } | undefined>(undefined);
  const avatarWrite = useRef(0);
  const prefetch=useRef<{uid:string;job:Promise<{data:AvatarSnapshot|null;error:unknown}|undefined>}|undefined>(undefined)
  const loadAvatar=useCallback((uid:string)=>{
    if(prefetch.current?.uid===uid)return prefetch.current.job
    const job=(async()=>{
      if(!client||!navigator.onLine)return
      const result=await client.from('workbench_profile_avatars').select('image,image_etag').eq('owner_id',uid).abortSignal(AbortSignal.timeout(12000)).maybeSingle<AvatarSnapshot>()
      if(result.data)warmImage(cloudAvatar(null,result.data.image))
      return result
    })().catch(()=>undefined)
    prefetch.current={uid,job}
    return job
  },[])
  const activeUid = state.status === 'ready' ? state.profile.id : undefined;

  useEffect(() => {
    if (!activeUid) {
      prefetch.current=undefined
      setAvatar(undefined);
      avatarCursor.current = undefined;
      return;
    }
    const uid = activeUid;
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending || !navigator.onLine || document.hidden || !client) return;
      const currentWrite = avatarWrite.current;
      pending = true;
      try {
        const cached=avatarCursor.current?.uid===uid?avatarCursor.current:undefined
        if(!cached||prefetch.current?.uid===uid){
          const job=loadAvatar(uid)
          const result=await job
          if(controller.signal.aborted)return
          if(prefetch.current?.job===job)prefetch.current=undefined
          if(!result||result.error||avatarWrite.current!==currentWrite)return
          const row=result.data
          avatarCursor.current={uid,tag:row?.image_etag??''}
          void cacheAvatar(uid,row??undefined)
          setAvatar(row?{uid,image:row.image}:undefined)
          return
        }
        const table = client.from('workbench_profile_avatars');
        const cursor = await table
          .select('image_etag')
          .eq('owner_id', uid)
          .abortSignal(controller.signal)
          .maybeSingle<{ image_etag: string }>();
        if (cursor.error || controller.signal.aborted || currentWrite!==avatarWrite.current) return;
        if(!cursor.data){
          if(cached.tag){avatarCursor.current={uid,tag:''};void cacheAvatar(uid);setAvatar(undefined)}
          return
        }
        const tag = cursor.data.image_etag;
        if (avatarCursor.current?.uid === uid && avatarCursor.current.tag === tag) return;
        const { data, error } = await table
          .select('image')
          .eq('owner_id', uid)
          .eq('image_etag', tag)
          .abortSignal(controller.signal)
          .maybeSingle<{ image: string | null }>();
        if (!controller.signal.aborted && currentWrite === avatarWrite.current && !error && data) {
          avatarCursor.current = { uid, tag };
          warmImage(cloudAvatar(null,data.image))
          void cacheAvatar(uid,{image:data.image,image_etag:tag})
          setAvatar((previous) =>
            previous?.uid === uid && previous.image === data.image
              ? previous
              : { uid, image: data.image },
          );
        }
      } finally {
        pending = false;
      }
    }
    const sync = () => void refresh().catch(() => {});
    sync();
    const timer = window.setInterval(sync, 20000);
    window.addEventListener('pageshow', sync);
    window.addEventListener('hashchange', sync);
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('pageshow', sync);
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [activeUid,loadAvatar]);

  const synchronize = useCallback(async (session: Session | null) => {
    if (!client) return;
    const request = ++generation.current;
    const publish = (next: AccountState) => {
      if (generation.current === request) setState(next);
    };
    if (!session) {
      if (generation.current === request) {
        setState((previous) =>
          previous.status === 'register-success' || previous.status === 'reset-success'
            ? previous
            : { status: 'signed-out' },
        );
      }
      return;
    }
    const uid = session.user.id;
    const write=avatarWrite.current
    if(avatarCursor.current?.uid!==uid){
      void readAvatar(uid).then(row=>{
        if(!row||request!==generation.current||write!==avatarWrite.current||avatarCursor.current?.uid===uid)return
        const src=cloudAvatar(null,row.image)
        if(row.image!==null&&!src)return
        warmImage(src)
        setAvatar({uid,image:row.image})
        avatarCursor.current={uid,tag:row.image_etag}
      })
    }
    setState((previous) =>
      previous.status === 'ready' && previous.profile.id === uid ? previous : { status: 'loading' },
    );
    try {
      let activeSession = session;
      let authenticated = await client.auth.getUser(activeSession.access_token);
      if (authenticated.error && isInvalidSessionError(authenticated.error)) {
        const refreshed = await client.auth.refreshSession().catch(() => null);
        if (refreshed && !refreshed.error && refreshed.data.session) {
          activeSession = refreshed.data.session;
          authenticated = await client.auth.getUser(activeSession.access_token);
        }
      }
      if (authenticated.error || authenticated.data.user?.id !== activeSession.user.id) {
        if (isInvalidSessionError(authenticated.error) || !authenticated.error) {
          await client.auth.signOut({ scope: 'local' }).catch(() => {});
          clearLocalAuthStorage();
          setNotice('登录状态已失效，请重新登录。');
          publish({ status: 'signed-out' });
          return;
        }
        publish({ status: 'error', message: messageFor(authenticated.error) });
        return;
      }
      const user = authenticated.data.user;
      if (!user.email_confirmed_at || !user.email) {
        publish({ status: 'error', message: '请先验证邮箱。' });
        return;
      }
      const passwordMode = pendingPasswordMode(uid);
      if (passwordMode) {
        publish({ status: passwordMode, email: user.email });
        return;
      }
      const pendingReg = readPendingRegistration();
      if (!isFormalPasswordJwt(activeSession.access_token)) {
        if (pendingReg && pendingReg.uid === uid) {
          publish({
            status: 'register-resume',
            email: user.email,
            accountName: pendingReg.accountName,
            passwordReady: pendingReg.passwordReady,
          });
          return;
        }
        // Reject any OTP/recovery/magic-link session that has not established a password session.
        await client.auth.signOut({ scope: 'local' });
        publish({ status: 'signed-out' });
        return;
      }
      if (pendingReg && pendingReg.uid === uid && pendingReg.passwordReady) {
        // Password session established during registration, waiting for profile insert.
        const checkExisting = await client
          .from('workbench_profiles')
          .select(profileFields)
          .eq('id', uid)
          .maybeSingle<RawCloudProfile>();
        if (checkExisting.data) {
          writePendingRegistration(null);
          publish({
            status: 'ready',
            profile: { ...checkExisting.data, email: user.email },
          });
          return;
        }
        publish({
          status: 'register-resume',
          email: user.email,
          accountName: pendingReg.accountName,
          passwordReady: true,
        });
        return;
      }

      if(avatarCursor.current?.uid!==uid)void loadAvatar(uid)
      const result = await client
        .from('workbench_profiles')
        .select(profileFields)
        .eq('id', uid)
        .maybeSingle<RawCloudProfile>();
      if (result.error) {
        publish({ status: 'error', message: messageFor(result.error) });
        return;
      }
      if (result.data) {
        warmImage(cloudAvatar(result.data.avatar_url))
        writePendingRegistration(null);
        publish({
          status: 'ready',
          profile: {
            ...result.data,
            display_name: result.data.account_name,
            email: user.email,
          },
        });
        return;
      }
      publish({ status: 'setup', email: user.email, name: '' });
    } catch {
      publish({ status: 'error', message: '暂时无法读取云端账户，请检查网络后重试。' });
    }
  }, [loadAvatar]);

  const retry = useCallback(async () => {
    const activeClient = client ?? (await loadClient());
    if (!activeClient) {
      ++generation.current;
      setState({ status: 'error', message: '无法加载云端认证，请刷新页面后重试。' });
      return;
    }
    try {
      const result = await activeClient.auth.getSession();
      if (result.error) {
        if (isInvalidSessionError(result.error)) {
          await activeClient.auth.signOut({ scope: 'local' }).catch(() => {});
          clearLocalAuthStorage();
          ++generation.current;
          setNotice('登录状态已失效或已在其他设备更新密码，请重新登录。');
          setState({ status: 'signed-out' });
          return;
        }
        ++generation.current;
        setState({ status: 'error', message: messageFor(result.error) });
      } else {
        await synchronize(result.data.session);
      }
    } catch {
      ++generation.current;
      setState({ status: 'error', message: '暂时无法连接云端，请检查网络后重试。' });
    }
  }, [synchronize]);

  const revalidateOnReconnect = useCallback(async () => {
    if (!client || !navigator.onLine || revalidating.current || pendingLink.current) return;
    const current = await client.auth.getSession();
    if (!current.data.session) return;
    revalidating.current = true;
    try {
      const refreshed = await client.auth.refreshSession();
      if (refreshed.error) {
        if (
          refreshed.error.status === 400 ||
          refreshed.error.status === 401 ||
          refreshed.error.status === 403 ||
          refreshed.error.code === 'refresh_token_not_found'
        ) {
          ++generation.current;
          setPendingPasswordLink(null);
          writePendingRegistration(null);
          await client.auth.signOut({ scope: 'local' });
          setNotice('登录状态已失效或已在其他设备更新密码，请重新登录。');
          setState({ status: 'signed-out' });
        }
        return;
      }
      if (refreshed.data.session) {
        await synchronize(refreshed.data.session);
      }
    } finally {
      revalidating.current = false;
    }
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
        if (
          !active ||
          !initialized ||
          pendingLink.current ||
          mutatingFlow.current ||
          event === 'INITIAL_SESSION'
        )
          return;
        clearTimeout(timer);
        if (!session) {
          ++generation.current;
          setState((previous) =>
            previous.status === 'register-success' || previous.status === 'reset-success'
              ? previous
              : { status: 'signed-out' },
          );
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
      if (pendingLink.current && callback?.mode) {
        setState({
          status: 'confirmation',
          mode: callback.mode,
          needsEmail: Boolean(callback.session),
        });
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

  useEffect(() => {
    if (!configured) return;
    const onOnline = () => void revalidateOnReconnect();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void retry();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onVisible);
    };
  }, [revalidateOnReconnect, retry]);

  const account: CloudAccount = {
    state:
      state.status === 'ready' && avatar?.uid === state.profile.id
        ? { ...state, profile: { ...state.profile, avatar_image: avatar.image } }
        : state,
    notice,
    clearNotice() {
      setNotice('');
    },
    acknowledgeSuccess() {
      ++generation.current;
      setNotice('');
      setState({ status: 'signed-out' });
    },
    retry,
    async finishLink(confirm, email) {
      if (!pendingLink.current) return;
      if (!confirm) clearEmailLink();
      const message = confirm ? await consumeCallback(email) : '';
      pendingLink.current = false;
      setNotice(message);
      await retry();
    },
    async login(email, password) {
      setNotice('');
      const normalizedEmail = normalizeEmail(email);
      const result = await requireClient().auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
      if (result.error) throw new Error(messageFor(result.error));
      if (!result.data.session || !isFormalPasswordJwt(result.data.session.access_token)) {
        await requireClient().auth.signOut({ scope: 'local' });
        throw new Error('未能建立正式密码会话，请重试。');
      }
      await synchronize(result.data.session);
    },
    async registerStart(email) {
      setNotice('');
      const normalizedEmail = normalizeEmail(email);
      const transient = await getTransientClient();
      const result = await transient.auth.signUp({
        email: normalizedEmail,
        password: randomBootstrapPassword(),
      });
      if (result.error) throw new Error(messageFor(result.error));
      if (Array.isArray(result.data.user?.identities) && result.data.user.identities.length === 0) {
        throw new Error('该邮箱已注册账户，请直接登录或使用忘记密码。');
      }
      if (result.data.session) {
        throw new Error('云端未启用邮箱验证码确认，请检查认证配置。');
      }
      writePendingRegistration(null);
      return normalizedEmail;
    },
    async registerResend(email) {
      const normalizedEmail = normalizeEmail(email);
      const transient = await getTransientClient();
      const { error } = await transient.auth.resend({
        type: 'signup',
        email: normalizedEmail,
      });
      if (error) throw new Error(messageFor(error));
      setNotice('验证码已重新发送，请查收邮件。');
    },
    async registerVerify(email, code) {
      const normalizedEmail = normalizeEmail(email);
      const otp = normalizeOtp(code);
      mutatingFlow.current = true;
      try {
        const result = await requireClient().auth.verifyOtp({
          email: normalizedEmail,
          token: otp,
          type: 'signup',
        });
        if (result.error) throw new Error(messageFor(result.error));
        const user = result.data.session?.user;
        if (!user?.email_confirmed_at || !user.email) {
          await requireClient().auth.signOut({ scope: 'local' });
          throw new Error('邮箱尚未完成验证，请重试。');
        }
        writePendingRegistration({
          uid: user.id,
          email: user.email,
          accountName: '',
          passwordReady: false,
          updatedAt: Date.now(),
        });
        ++generation.current;
        setState({
          status: 'register-resume',
          email: user.email,
          accountName: '',
          passwordReady: false,
        });
        return user.email;
      } finally {
        mutatingFlow.current = false;
      }
    },
    async registerSetName(name) {
      const normalized = normalizeAccountName(name);
      const pending = readPendingRegistration();
      if (!pending) throw new Error('邮箱验证已过期，请重新获取验证码。');
      const check = await requireClient().rpc('workbench_check_account_name', {
        candidate: normalized,
      });
      if (check.error && check.error.code !== 'PGRST202') {
        throw new Error(messageFor(check.error));
      }
      const confirmed = typeof check.data === 'string' ? check.data : normalized;
      writePendingRegistration({
        ...pending,
        accountName: confirmed,
        updatedAt: Date.now(),
      });
      ++generation.current;
      setState({
        status: 'register-resume',
        email: pending.email,
        accountName: confirmed,
        passwordReady: pending.passwordReady,
      });
      return confirmed;
    },
    async registerComplete(name, password) {
      const normalized = normalizeAccountName(name);
      const pending = readPendingRegistration();
      if (!pending) throw new Error('邮箱验证已过期，请重新获取验证码。');

      mutatingFlow.current = true;
      try {
        if (!pending.passwordReady) {
          requirePassword(password);
          const updated = await requireClient().auth.updateUser({ password });
          if (updated.error && updated.error.code !== 'same_password') {
            throw new Error(messageFor(updated.error));
          }
          const formal = await requireClient().auth.signInWithPassword({
            email: pending.email,
            password,
          });
          if (formal.error || !formal.data.session) {
            throw new Error(messageFor(formal.error ?? {}));
          }
          const revoke = await requireClient().auth.signOut({ scope: 'others' });
          if (revoke.error) {
            throw new Error('密码已设置，但未能清理验证会话，请重试。');
          }
          writePendingRegistration({
            ...pending,
            accountName: normalized,
            passwordReady: true,
            updatedAt: Date.now(),
          });
        }

        const created = await profileInsert(pending.uid, normalized);
        if (created.error) {
          if (created.error.code === '23505') {
            const own = await requireClient()
              .from('workbench_profiles')
              .select(profileFields)
              .eq('id', pending.uid)
              .maybeSingle<RawCloudProfile>();
            if (own.data) {
              writePendingRegistration(null);
              await requireClient()
                .auth.signOut({ scope: 'local' })
                .catch(() => {});
              ++generation.current;
              setNotice('');
              setState({
                status: 'register-success',
                email: pending.email,
                accountName: own.data.account_name,
              });
              return;
            }
          }
          ++generation.current;
          setState({
            status: 'register-resume',
            email: pending.email,
            accountName: normalized,
            passwordReady: true,
            message: messageFor(created.error),
          });
          throw new Error(messageFor(created.error));
        }
        writePendingRegistration(null);
        await requireClient()
          .auth.signOut({ scope: 'local' })
          .catch(() => {});
        ++generation.current;
        setNotice('');
        setState({
          status: 'register-success',
          email: pending.email,
          accountName: normalized,
        });
      } finally {
        mutatingFlow.current = false;
      }
    },
    async cancelRegistration() {
      ++generation.current;
      writePendingRegistration(null);
      setNotice('');
      await requireClient().auth.signOut({ scope: 'local' });
      setState({ status: 'signed-out' });
    },
    async passwordResetStart(email) {
      const normalizedEmail = normalizeEmail(email);
      resetProof.current = null;
      const transient = await getTransientClient();
      const { error } = await transient.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: new URL('/auth/callback?mode=recovery', location.origin).href,
      });
      if (error) throw new Error(messageFor(error));
      return normalizedEmail;
    },
    async passwordResetVerify(email, code) {
      const normalizedEmail = normalizeEmail(email);
      const otp = normalizeOtp(code);
      const transient = await getTransientClient();
      const verified = await transient.auth.verifyOtp({
        email: normalizedEmail,
        token: otp,
        type: 'recovery',
      });
      if (verified.error) throw new Error(messageFor(verified.error));
      const user = verified.data.session?.user;
      if (!user?.email_confirmed_at || !user.email) {
        throw new Error('验证码未能确认已验证的邮箱账户。');
      }
      resetProof.current = {
        email: user.email,
        uid: user.id,
        expiresAt: Date.now() + RESET_PROOF_TTL_MS,
      };
    },
    async passwordResetComplete(password) {
      requirePassword(password);
      const proof = resetProof.current;
      if (!proof || proof.expiresAt <= Date.now()) {
        resetProof.current = null;
        throw new Error('验证码验证状态已过期，请重新获取验证码。');
      }
      mutatingFlow.current = true;
      try {
        const transient = await getTransientClient();
        const updated = await transient.auth.updateUser({ password });
        if (updated.error) throw new Error(messageFor(updated.error));
        resetProof.current = null;

        const formal = await requireClient().auth.signInWithPassword({
          email: proof.email,
          password,
        });
        if (formal.error || !formal.data.session) {
          throw new Error(messageFor(formal.error ?? {}));
        }
        const revoke = await requireClient().auth.signOut({ scope: 'others' });
        if (revoke.error) {
          throw new Error('密码已重置，但未能撤销其他设备的登录状态，请重新登录。');
        }
        await transient.auth.signOut({ scope: 'local' }).catch(() => {});
        await requireClient()
          .auth.signOut({ scope: 'local' })
          .catch(() => {});
        setPendingPasswordLink(null);
        ++generation.current;
        setNotice('');
        setState({ status: 'reset-success', email: proof.email });
      } finally {
        mutatingFlow.current = false;
      }
    },
    async changePasswordStart() {
      if (state.status !== 'ready') throw new Error('请先登录账户。');
      const email = normalizeEmail(state.profile.email);
      const transient = await getTransientClient();
      const { error } = await transient.auth.resetPasswordForEmail(email, {
        redirectTo: new URL('/auth/callback?mode=recovery', location.origin).href,
      });
      if (error) throw new Error(messageFor(error));
      return email;
    },
    async changePasswordVerify(code) {
      if (state.status !== 'ready') throw new Error('请先登录账户。');
      const otp = normalizeOtp(code);
      const currentProfile = state.profile;
      // This recovery session belongs only to this open form, never the signed-in client.
      const {createClient}=await import('@supabase/supabase-js')
      const transient=createClient(projectUrl,publishableKey,{global:{fetch:resilientFetch},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'workbench:password:'+crypto.randomUUID()}})
      const verified = await transient.auth.verifyOtp({
        email: currentProfile.email,
        token: otp,
        type: 'recovery',
      });
      if (verified.error) throw new Error(messageFor(verified.error));
      if (verified.data.session?.user.id !== currentProfile.id) {
        await transient.auth.signOut({ scope: 'local' }).catch(() => {});
        throw new Error('验证码对应的账户与当前登录账户不一致。');
      }
      const expires=Date.now()+600000
      let used=false
      return async (newPassword:string)=>{
      requirePassword(newPassword)
      const active=await requireClient().auth.getSession()
      if(used||Date.now()>expires||active.data.session?.user.id!==currentProfile.id)throw new Error('身份验证已失效，请关闭后重新验证。')
      const updated = await transient.auth.updateUser({ password: newPassword });
      if (updated.error) throw new Error(messageFor(updated.error));

      used=true;
      const formal = await requireClient().auth.signInWithPassword({
        email: currentProfile.email,
        password: newPassword,
      });
      if (formal.error || !formal.data.session) {
        throw new Error(messageFor(formal.error ?? {}));
      }
      const revoke = await requireClient().auth.signOut({ scope: 'others' });
      if (revoke.error) {
        throw new Error('密码已更新，但未能撤销其他设备的登录状态，请重试。');
      }
      await transient.auth.signOut({ scope: 'local' }).catch(() => {});
      setNotice('密码已更新，其他设备的登录状态已撤销。');
      await synchronize(formal.data.session);
      }
    },
    async completeLinkPassword(password) {
      requirePassword(password);
      if (state.status !== 'recovery' && state.status !== 'invite') {
        throw new Error('当前不在邮件密码设置流程中。');
      }
      const mode = state.status;
      const email = state.email;
      mutatingFlow.current = true;
      try {
        const { error } = await requireClient().auth.updateUser({ password });
        if (error) throw new Error(messageFor(error));
        const formal = await requireClient().auth.signInWithPassword({
          email,
          password,
        });
        if (formal.error || !formal.data.session) {
          throw new Error(messageFor(formal.error ?? {}));
        }
        const revoke = await requireClient().auth.signOut({ scope: 'others' });
        if (revoke.error) {
          throw new Error('密码已设置，但未能撤销其他会话，请重试。');
        }
        setPendingPasswordLink(null);
        if (mode === 'recovery') {
          await requireClient()
            .auth.signOut({ scope: 'local' })
            .catch(() => {});
          ++generation.current;
          setNotice('');
          setState({ status: 'reset-success', email });
        } else {
          setNotice('密码已更新，其他设备的登录状态已撤销。');
          await synchronize(formal.data.session);
        }
      } finally {
        mutatingFlow.current = false;
      }
    },
    async updateAccountName(name) {
      if (state.status !== 'ready') throw new Error('请先登录账户。');
      const allowJouCristian = state.profile.account_name.toLowerCase() === 'joucristian';
      const normalized = normalizeAccountName(name, allowJouCristian);
      const updated = await requireClient()
        .from('workbench_profiles')
        .update({ account_name: normalized, display_name: normalized })
        .eq('id', state.profile.id)
        .select(profileFields)
        .single<RawCloudProfile>();
      if (updated.error || !updated.data) {
        throw new Error(messageFor(updated.error ?? {}));
      }
      ++generation.current;
      setState({
        status: 'ready',
        profile: {
          ...updated.data,
          display_name: updated.data.account_name,
          email: state.profile.email,
        },
      });
      setNotice('账户名称已更新。');
    },
    async updateAvatar(image) {
      if (state.status !== 'ready') throw new Error('请先登录账户。');
      const uid = state.profile.id;
      ++avatarWrite.current;
      const result = await requireClient()
        .from('workbench_profile_avatars')
        .upsert({ owner_id: uid, image }, { onConflict: 'owner_id' });
      ++avatarWrite.current;
      if (result.error) throw new Error('云端未能保存头像，请检查网络后重试。');
      prefetch.current=undefined
      avatarCursor.current=undefined
      void cacheAvatar(uid,{image,image_etag:''})
      warmImage(cloudAvatar(null,image))
      setAvatar({ uid, image });
      setNotice(image ? '头像已更新。' : '已恢复默认头像。');
    },
    async setup(name) {
      const normalized = normalizeAccountName(name);
      const { data, error } = await requireClient().auth.getUser();
      if (error || !data.user?.email_confirmed_at) throw new Error('请先验证邮箱并登录。');
      const created = await profileInsert(data.user.id, normalized);
      if (created.error) throw new Error(messageFor(created.error));
      await retry();
    },
    async finishDeletion() {
      if(state.status!=='ready')return
      const id=state.profile.id
      ++generation.current;
      setPendingPasswordLink(null);
      writePendingRegistration(null);
      resetProof.current = null;
      await requireClient()
        .auth.signOut({ scope: 'local' })
        .catch(() => {});
      try {
        localStorage.removeItem(`workbench:cloud-auth:v1:${new URL(projectUrl).host}`);
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('workbench:') && key.endsWith(`:cloud:${id}`)) {
            localStorage.removeItem(key);
          }
        }
      } catch {
        // Browser storage may be unavailable. Supabase has already revoked the deleted account.
      }
      setState({ status: 'signed-out' });
      setNotice('云端账户已注销。');
    },
    async logout() {
      if ('serviceWorker' in navigator && 'PushManager' in window) {
        void navigator.serviceWorker.getRegistration().then(async reg=>{
          const sub=await reg?.pushManager.getSubscription()
          if(sub) await sub.unsubscribe()
        }).catch(()=>{})
      }
      ++generation.current;
      setNotice('');
      setPendingPasswordLink(null);
      writePendingRegistration(null);
      resetProof.current = null;
      if (client) {
        await client.auth.signOut({ scope: 'local' }).catch(() => {});
      }
      clearLocalAuthStorage();
      setState({ status: 'signed-out' });
    },
  };

  return <Context.Provider value={account}>{children}</Context.Provider>;
}
