import { UserRound } from 'lucide-react';

export const localProfileName = '本地用户';

export function AccountAvatar({ large = false }: { large?: boolean }) {
  return (
    <span className={`account-avatar${large ? ' account-avatar-large' : ''}`} aria-hidden="true">
      <UserRound size={large ? 29 : 16} strokeWidth={1.65} />
    </span>
  );
}
