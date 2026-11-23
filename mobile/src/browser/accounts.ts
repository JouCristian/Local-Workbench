import type { AccountProfile, Login } from '../../../src/data/session';
import { demoPassword, demoUid, demoUsername, seedWorkspace } from './fixtures';
import { now, registry, workspace, type LocalAccount, type Session } from './storage';

const memoryKey = 'workbench:mobile-session';
const savedKey = 'workbench:mobile-remembered';
const encoder = new TextEncoder();
const normalize = (username: string) => username.trim().normalize('NFKC').toLowerCase();
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
const secret = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const digest = async (value: string) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));

async function passwordHash(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  return hex(
    new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: encoder.encode(salt), iterations: 600_000, hash: 'SHA-256' },
        key,
        256,
      ),
    ),
  );
}

function validateName(name: string) {
  const value = name.trim().normalize('NFKC');
  if (!/^[\p{L}\p{N}_.-]{3,32}$/u.test(value))
    throw new Error('账户名称须为 3–32 个字母、数字、汉字或 . _ -');
  return value;
}
function validatePassword(value: string) {
  if ([...value].length < 10 || value.length > 256) throw new Error('密码需要 10–256 个字符');
}
async function newRecovery() {
  const codes = Array.from({ length: 8 }, () => crypto.randomUUID());
  return { codes, hashes: await Promise.all(codes.map(digest)) };
}

let demoInitialization: Promise<void> | undefined;
function ensureDemo() {
  return (demoInitialization ??= (async () => {
    if (!(await registry((db) => db.accounts.some((account) => account.profile.uid === demoUid)))) {
      const salt = secret();
      const password = await passwordHash(demoPassword, salt);
      await registry((db) => {
        if (!db.accounts.some((account) => account.profile.uid === demoUid))
          db.accounts.push({
            profile: {
              uid: demoUid,
              username: demoUsername,
              display_name: '移动演示工作台',
              created_at: now(),
              avatar: null,
            },
            salt,
            password,
            recovery: [],
          });
      }, true);
    }
    await workspace(
      demoUid,
      (ws) => {
        if (ws.settings.seeded) return;
        seedWorkspace(ws);
        ws.settings.seeded = '1';
      },
      true,
    );
  })().catch((error) => {
    demoInitialization = undefined;
    throw error;
  }));
}

export async function activeSession(token: unknown): Promise<Session> {
  const session = await registry((db) =>
    db.sessions.find((item) => item.token === token && item.expires > Date.now()),
  );
  if (!session) throw new Error('请先登录');
  return session;
}

async function issue(profile: AccountProfile, remember: boolean): Promise<Login> {
  const token = `${secret()}${secret()}`;
  const previous = sessionStorage.getItem(memoryKey) ?? localStorage.getItem(savedKey);
  await registry((db) => {
    db.sessions = db.sessions.filter(
      (item) => item.expires > Date.now() && item.token !== previous,
    );
    db.sessions.push({
      token,
      uid: profile.uid,
      expires: Date.now() + (remember ? 30 : 1) * 86_400_000,
      remember,
    });
  }, true);
  sessionStorage.setItem(memoryKey, token);
  if (remember) localStorage.setItem(savedKey, token);
  else localStorage.removeItem(savedKey);
  return { token, profile };
}

export async function bootstrap() {
  const token = sessionStorage.getItem(memoryKey) ?? localStorage.getItem(savedKey);
  let login: Login | null = null;
  if (token) {
    login = await registry((db) => {
      const session = db.sessions.find((item) => item.token === token && item.expires > Date.now());
      const profile = db.accounts.find((account) => account.profile.uid === session?.uid)?.profile;
      return profile ? { token, profile } : null;
    });
  }
  return { login, legacy_pending: false, setup_username: null };
}

export async function login(username: string, password: string, remember: boolean) {
  const identity = normalize(username);
  if (identity === demoUsername) await ensureDemo();
  const id = `login:${identity.slice(0, 32)}`;
  const { account, attempt } = await registry((db) => ({
    account: db.accounts.find((entry) => normalize(entry.profile.username) === identity),
    attempt: db.attempts[id],
  }));
  if (attempt && attempt.count >= 5 && attempt.until > Date.now())
    throw new Error('尝试次数过多，请十分钟后重试');
  if (
    password.length > 256 ||
    (await passwordHash(password, account?.salt ?? 'workbench-invalid-account')) !==
      account?.password ||
    !account
  ) {
    await registry((db) => {
      const old = db.attempts[id];
      const current = Date.now();
      for (const key of Object.keys(db.attempts))
        if (db.attempts[key].until <= current) delete db.attempts[key];
      if (Object.keys(db.attempts).length < 1000 || old)
        db.attempts[id] = {
          count: (old?.until > current ? old.count : 0) + 1,
          until: current + 600_000,
        };
    }, true);
    throw new Error('账户名称或密码不正确');
  }
  await registry((db) => {
    delete db.attempts[id];
  }, true);
  return issue(account.profile, remember);
}

export async function register(username: string, password: string) {
  const name = validateName(username);
  validatePassword(password);
  const salt = secret();
  const [hashed, recovery] = await Promise.all([passwordHash(password, salt), newRecovery()]);
  const profile = {
    uid: crypto.randomUUID(),
    username: name,
    display_name: name,
    created_at: now(),
    avatar: null,
  };
  await registry((db) => {
    if (
      normalize(name) === demoUsername ||
      db.accounts.some((entry) => normalize(entry.profile.username) === normalize(name))
    )
      throw new Error('此账户名称已使用');
    db.accounts.push({ profile, salt, password: hashed, recovery: recovery.hashes });
  }, true);
  return {
    login: await issue(profile, false),
    recovery_codes: recovery.codes,
    migration_backup: null,
  };
}

function changeAccount<R>(uid: string, fn: (record: LocalAccount) => R) {
  return registry((db) => {
    const found = db.accounts.find((account) => account.profile.uid === uid);
    if (!found) throw new Error('账户不存在');
    return fn(found);
  }, true);
}

export async function logout(session: Session) {
  await registry((db) => {
    db.sessions = db.sessions.filter((item) => item.token !== session.token);
  }, true);
  sessionStorage.removeItem(memoryKey);
  if (localStorage.getItem(savedKey) === session.token) localStorage.removeItem(savedKey);
}

export function updateProfile(uid: string, name: string | null, displayName: string | null) {
  return registry((db) => {
    const entry = db.accounts.find((account) => account.profile.uid === uid);
    if (!entry) throw new Error('账户不存在');
    if (name !== null) {
      const next = validateName(name);
      if (entry.profile.uid === demoUid && normalize(next) !== demoUsername)
        throw new Error('公共演示账户的用户名为 demo');
      if (entry.profile.uid !== demoUid && normalize(next) === demoUsername)
        throw new Error('此账户名称已使用');
      if (
        db.accounts.some(
          (account) => account !== entry && normalize(account.profile.username) === normalize(next),
        )
      )
        throw new Error('此账户名称已使用');
      entry.profile.username = next;
    }
    if (displayName !== null) {
      const next = displayName.trim();
      if (!next || next.length > 60) throw new Error('显示名称需要 1–60 个字符');
      entry.profile.display_name = next;
    }
    return entry.profile;
  }, true);
}

export function avatar(uid: string, data: string | null) {
  if (data && (!data.startsWith('iVBORw0KGgo') || data.length > 3_000_000))
    throw new Error('头像图片格式或大小无效');
  return changeAccount(uid, (account) => {
    account.profile.avatar = data ? `data:image/png;base64,${data}` : null;
    return account.profile;
  });
}

async function verifyPassword(uid: string, password: string) {
  const account = await registry((db) => db.accounts.find((item) => item.profile.uid === uid));
  if (
    !account ||
    password.length > 256 ||
    (await passwordHash(password, account.salt)) !== account.password
  )
    throw new Error('当前密码不正确');
  return account.password;
}

export async function changePassword(session: Session, oldPassword: string, newPassword: string) {
  validatePassword(newPassword);
  const expected = await verifyPassword(session.uid, oldPassword);
  const salt = secret(),
    password = await passwordHash(newPassword, salt);
  await registry((db) => {
    const account = db.accounts.find((item) => item.profile.uid === session.uid);
    if (!account || account.password !== expected) throw new Error('密码已变化，请重试');
    account.salt = salt;
    account.password = password;
    db.sessions = db.sessions.filter(
      (item) => item.uid !== session.uid || item.token === session.token,
    );
    const active = db.sessions.find((item) => item.token === session.token);
    if (active) active.remember = false;
  }, true);
  if (localStorage.getItem(savedKey) === session.token) localStorage.removeItem(savedKey);
}

export async function rotateCodes(uid: string, password: string) {
  const expected = await verifyPassword(uid, password),
    recovery = await newRecovery();
  await changeAccount(uid, (account) => {
    if (account.password !== expected) throw new Error('密码已变化，请重试');
    account.recovery = recovery.hashes;
  });
  return recovery.codes;
}

export async function recover(username: string, code: string, newPassword: string) {
  validatePassword(newPassword);
  const hashedCode = await digest(code.trim().toLowerCase());
  const salt = secret();
  const [password, recovery] = await Promise.all([passwordHash(newPassword, salt), newRecovery()]);
  await registry((db) => {
    const account = db.accounts.find(
      (item) => normalize(item.profile.username) === normalize(username),
    );
    if (!account || !account.recovery.includes(hashedCode))
      throw new Error('账户名称或恢复码不正确');
    account.password = password;
    account.salt = salt;
    account.recovery = recovery.hashes;
    db.sessions = db.sessions.filter((item) => item.uid !== account.profile.uid);
  }, true);
  return recovery.codes;
}
