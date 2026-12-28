import { memo } from 'react';
import { UserRound } from 'lucide-react';
import type { AvatarId } from '../../shared/profileRank.ts';
import { ROLE_PORTRAITS, RYUK_REFEREE_ART } from '../lib/roleArt.ts';

interface AvatarFrameProps {
  avatarId: AvatarId | null | undefined;
  customAvatarUrl?: string | null;
  alt?: string;
  sizeClass?: string;
  borderColor?: string;
  className?: string;
}

/**
 * Renders priority:
 * 1. Custom gallery image (if uploaded & active)
 * 2. Ryuk owner portrait (when avatarId === 'RYUK')
 * 3. Unlocked Death Note character portrait (when equipped)
 * 4. Blank Unknown mystery silhouette (default unequipped / 0–4 wins)
 */
export const AvatarFrame = memo(function AvatarFrame({
  avatarId,
  customAvatarUrl = null,
  alt = 'Player avatar',
  sizeClass = 'h-12 w-12',
  borderColor = 'rgba(201,162,91,0.5)',
  className = '',
}: AvatarFrameProps) {
  if (customAvatarUrl && /^data:image\/(png|jpeg|webp);base64,/i.test(customAvatarUrl)) {
    return (
      <img
        src={customAvatarUrl}
        alt={alt}
        decoding="async"
        className={`shrink-0 rounded-xl border-2 bg-black object-cover object-center shadow-lg ${sizeClass} ${className}`}
        style={{ borderColor }}
      />
    );
  }

  const portraitSrc =
    avatarId === 'RYUK'
      ? RYUK_REFEREE_ART
      : avatarId && avatarId !== 'UNKNOWN'
        ? ROLE_PORTRAITS[avatarId]
        : null;

  if (!portraitSrc) {
    return (
      <div
        aria-label={alt}
        className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border-2 bg-[radial-gradient(circle_at_50%_30%,#1C1F2B_0%,#0B0C11_70%,#050508_100%)] shadow-inner ${sizeClass} ${className}`}
        style={{ borderColor }}
      >
        <UserRound className="h-[58%] w-[58%] text-[#565C6E]" strokeWidth={1.6} />
      </div>
    );
  }

  return (
    <img
      src={portraitSrc}
      alt={alt}
      decoding="async"
      referrerPolicy="no-referrer"
      className={`shrink-0 rounded-xl border-2 bg-black object-cover object-top shadow-lg ${sizeClass} ${className}`}
      style={{ borderColor }}
    />
  );
});
