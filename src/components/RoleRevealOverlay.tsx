import { X } from 'lucide-react';
import type { RoleId } from '../../shared/protocol.ts';
import { gameAudio } from '../lib/audio.ts';
import { RoleInfoCard } from './RoleInfoCard.tsx';

interface RoleRevealOverlayProps {
  roleId: RoleId;
  isInitialReveal?: boolean;
  onDismiss: () => void;
}

/**
 * Full-screen classified collector Role Card overlay shown privately to each player
 * immediately after roles are distributed (and re-openable anytime from Dossier).
 */
export function RoleRevealOverlay({
  roleId,
  isInitialReveal = false,
  onDismiss,
}: RoleRevealOverlayProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Your Assigned Role Card"
      className="animate-dossier-in absolute inset-0 z-50 flex flex-col bg-black/94 p-3.5 backdrop-blur-sm"
    >
      <div className="mb-2 flex shrink-0 items-center justify-between px-1">
        <div>
          <div className="text-[10px] font-bold tracking-[0.2em] uppercase text-[#E0313E]">
            {isInitialReveal ? 'Roles Assigned · Keep Secret' : 'Classified Role Card'}
          </div>
          <div className="font-display text-lg font-bold text-white">
            Your Secret Identity
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            gameAudio.playClick();
            onDismiss();
          }}
          aria-label="Close role card"
          className="flex h-9 w-9 items-center justify-center rounded border border-white/15 bg-black/60 text-[#CBD0DA] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto pb-3">
        <RoleInfoCard roleId={roleId} />
      </div>

      <button
        type="button"
        onClick={() => {
          gameAudio.playClick();
          onDismiss();
        }}
        className="dn-btn-crimson mt-2 h-11 w-full shrink-0 text-xs font-bold tracking-[0.16em] uppercase text-white"
      >
        {isInitialReveal ? 'Enter Investigation' : 'Close Card'}
      </button>
    </div>
  );
}
