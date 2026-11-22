import { UserRound } from 'lucide-react';

export function AccountAvatar({
  large = false,
  avatar,
}: {
  large?: boolean;
  avatar?: string | null;
}) {
  return (
    <span className={`account-avatar${large ? ' account-avatar-large' : ''}`} aria-hidden="true">
      {avatar ? (
        <img src={avatar} alt="" />
      ) : (
        <UserRound size={large ? 29 : 16} strokeWidth={1.65} />
      )}
    </span>
  );
}
