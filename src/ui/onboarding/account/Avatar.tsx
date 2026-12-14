import { useState } from 'react';
import { avatarTone, initials } from './helpers';

export interface AvatarProps {
  readonly name: string | null;
  readonly email: string | null;
  readonly picture: string | null;
  readonly size?: 'sm' | 'lg';
}

/** The Google picture when it loads, otherwise the person's initials on a disc in a stable colour. */
export function Avatar({ name, email, picture, size = 'sm' }: AvatarProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const showPicture = picture !== null && failed !== picture;
  return (
    <span
      className={`acct-avatar acct-avatar-${size} acct-tone-${avatarTone(email ?? name ?? '')}`}
      aria-hidden="true"
      data-testid="avatar"
    >
      {showPicture ? (
        <img src={picture} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(picture)} />
      ) : (
        <span className="acct-initials">{initials(name, email)}</span>
      )}
    </span>
  );
}
