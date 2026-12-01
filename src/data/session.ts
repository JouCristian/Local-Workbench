import { invoke } from '@tauri-apps/api/core';

export type AccountProfile = {
  uid: string;
  username: string;
  display_name: string;
  created_at: string;
  avatar: string | null;
};
export type Login = { token: string; profile: AccountProfile };
export type AccountBootstrap = {
  login: Login | null;
  legacy_pending: boolean;
  setup_username: string | null;
};
export type Registration = {
  login: Login;
  recovery_codes: string[];
  migration_backup: string | null;
};

export type CloudLink = {
  local_user_id: string;
  cloud_user_id: string;
  account_name: string;
  linked_at: string;
};

export type CloudLinkStatus = { configured: boolean; link: CloudLink | null };
export type CloudLinkPreview = {
  cloud_user_id: string;
  account_name: string;
  email: string;
  local_display_name: string;
  confirmation: string | null;
};

let session: string | null = null;

export function attachSession(token: string | null) {
  session = token;
}

export function sessionInvoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!session) return Promise.reject(new Error('请先登录'));
  return invoke<T>(command, { ...args, session });
}

export const accountApi = {
  bootstrap: () => invoke<AccountBootstrap>('auth_bootstrap'),
  login: (username: string, password: string, remember: boolean) =>
    invoke<Login>('auth_login', { username, password, remember }),
  register: (username: string, password: string) =>
    invoke<Registration>('auth_register', { username, password }),
  recover: (username: string, code: string, password: string) =>
    invoke<string[]>('auth_recover', { username, code, password }),
  logout: () => sessionInvoke<void>('auth_logout'),
  profile: (name: string, displayName: string) =>
    sessionInvoke<AccountProfile>('auth_update_profile', { name, displayName }),
  avatar: (data: string | null) => sessionInvoke<AccountProfile>('auth_avatar', { data }),
  changePassword: (oldPassword: string, newPassword: string) =>
    sessionInvoke<void>('auth_change_password', { oldPassword, newPassword }),
  rotateCodes: (password: string) => sessionInvoke<string[]>('auth_rotate_codes', { password }),
  cloudLinkStatus: () => sessionInvoke<CloudLinkStatus>('cloud_link_status'),
  cloudLinkPreview: (localPassword: string, email: string, cloudPassword: string) =>
    sessionInvoke<CloudLinkPreview>('cloud_link_preview', { localPassword, email, cloudPassword }),
  confirmCloudLink: (confirmation: string) =>
    sessionInvoke<CloudLink>('cloud_link_confirm', { confirmation }),
  cancelCloudLink: () => sessionInvoke<void>('cloud_link_cancel'),
};

export function workspaceRead<T>(operation: string, values: unknown[] = []) {
  return sessionInvoke<T>('workspace_read', { operation, values });
}

export async function workspaceWrite(operation: string, values: unknown[] = []) {
  const rowsAffected = await sessionInvoke<number>('workspace_write', { operation, values });
  return { rowsAffected };
}
