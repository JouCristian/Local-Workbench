import { invoke } from '@tauri-apps/api/core';
import { requestAuthCaptcha } from './auth-captcha';

export type AccountProfile = {
  uid: string;
  cloud_uid: string;
  email: string;
  username: string;
  display_name: string;
  created_at: string;
  avatar: string | null;
};

export type Login = { token: string; profile: AccountProfile };

export type PendingRegistration = {
  email: string;
  account_name: string | null;
  password_ready: boolean;
};

export type AccountBootstrap = {
  configured: boolean;
  login: Login | null;
  blocking_notice: string | null;
  session_notice: string | null;
  pending_registration: PendingRegistration | null;
};

export type AuthOutcome = {
  status: 'authenticated' | 'needs_account_name';
  login: Login | null;
  email: string | null;
};

export type Revalidation = {
  valid: boolean;
  profile: AccountProfile | null;
  notice: string | null;
};

let session: string | null = null;

export function attachSession(token: string | null) {
  session = token;
}

export function hasAttachedSession() {
  return session !== null;
}

export async function sessionInvoke<T>(
  command: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (!session) return Promise.reject(new Error('请先登录'));
  try {
    return await invoke<T>(command, { ...args, session });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('登录会话已失效')) {
      window.dispatchEvent(new CustomEvent('workbench:session-revoked', { detail: message }));
    }
    throw error;
  }
}

export const accountApi = {
  bootstrap: () => invoke<AccountBootstrap>('auth_bootstrap'),
  revalidate: () => sessionInvoke<Revalidation>('auth_revalidate'),
  login: async (email: string, password: string, remember: boolean) =>
    invoke<AuthOutcome>('auth_login', {
      email,
      password,
      remember,
      captchaToken: await requestAuthCaptcha({ interactionOnly: true }),
    }),
  registerStart: async (email: string) =>
    invoke<string>('auth_register_start', { email, captchaToken: await requestAuthCaptcha() }),
  registerResend: async (email: string) =>
    invoke<void>('auth_register_resend', { email, captchaToken: await requestAuthCaptcha() }),
  registerVerify: (email: string, code: string) =>
    invoke<PendingRegistration>('auth_register_verify', { email, code }),
  registerSetName: (accountName: string) =>
    invoke<PendingRegistration>('auth_register_set_name', { accountName }),
  registerComplete: async (accountName: string, password: string, remember: boolean) =>
    invoke<Login>('auth_register_complete', {
      accountName,
      password,
      remember,
      captchaToken: await requestAuthCaptcha({ interactionOnly: true }),
    }),
  completeProfile: (accountName: string, remember: boolean) =>
    invoke<Login>('auth_complete_profile', { accountName, remember }),
  registerCancel: () => invoke<void>('auth_register_cancel'),
  passwordResetStart: async (email: string) =>
    invoke<string>('auth_password_reset_start', {
      email,
      captchaToken: await requestAuthCaptcha(),
    }),
  passwordResetVerify: (email: string, code: string) =>
    invoke<string>('auth_password_reset_verify', { email, code }),
  passwordResetComplete: async (resetId: string, newPassword: string, remember: boolean) =>
    invoke<AuthOutcome>('auth_password_reset_complete', {
      resetId,
      newPassword,
      remember,
      captchaToken: await requestAuthCaptcha({ interactionOnly: true }),
    }),
  logout: () => sessionInvoke<void>('auth_logout'),
  profile: (name: string) => sessionInvoke<AccountProfile>('auth_update_profile', { name }),
  avatar: (data: string | null) => sessionInvoke<AccountProfile>('auth_avatar', { data }),
  refreshAvatar: () => sessionInvoke<AccountProfile | null>('auth_refresh_avatar'),
  changePasswordStart: async () =>
    sessionInvoke<string>('auth_change_password_start', {
      captchaToken: await requestAuthCaptcha(),
    }),
  changePasswordComplete: async (code: string, newPassword: string) =>
    sessionInvoke<void>('auth_change_password_complete', {
      code,
      newPassword,
      captchaToken: await requestAuthCaptcha({ interactionOnly: true }),
    }),
  deleteCloudAccount: async (password: string) => {
    await sessionInvoke<void>('auth_delete_cloud_account', {
      password,
      captchaToken: await requestAuthCaptcha(),
    });
    window.dispatchEvent(
      new CustomEvent('workbench:session-revoked', {
        detail: '云端账户已注销，此设备的工作空间文件保留。',
      }),
    );
  },
};

export function workspaceRead<T>(operation: string, values: unknown[] = []) {
  return sessionInvoke<T>('workspace_read', { operation, values });
}

export async function workspaceWrite(operation: string, values: unknown[] = []) {
  const rowsAffected = await sessionInvoke<number>('workspace_write', { operation, values });
  return { rowsAffected };
}
