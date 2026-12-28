import { ROLE_DEFINITIONS, type RoomViewState } from '../../shared/protocol.ts';
import { getRolePortrait } from '../lib/roleArt.ts';

interface GameOverModalProps {
  state: RoomViewState;
  onReturnLobby: () => void;
  onLeave: () => void;
  returningToLobby?: boolean;
}

export function GameOverModal({
  state,
  onReturnLobby,
  onLeave,
  returningToLobby = false,
}: GameOverModalProps) {
  const over = state.gameOver;
  if (!over) return null;

  const kiraWon = over.winner === 'KIRA';

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#060608]/94 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Game Over"
    >
      <div
        className={`animate-dossier-in flex max-h-[90%] w-full max-w-sm flex-col overflow-hidden p-5 ${
          kiraWon ? 'dn-game-card-kira' : 'dn-game-card-l'
        }`}
      >
        <div className="border-b border-white/10 pb-4">
          <div
            className={`text-xs font-bold tracking-[0.16em] uppercase ${
              kiraWon ? 'text-[#FF7A85]' : 'text-[#8EC0F5]'
            }`}
          >
            Match Concluded
          </div>
          <h2 className="mt-1 font-display text-3xl font-bold tracking-wide text-[#F4F4F5]">
            {kiraWon ? 'Team Kira Wins' : 'Team L Wins'}
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#CBD0DA]">{over.reason}</p>
        </div>

        {/* Final Role Reveal Table with Character Portraits */}
        <div className="mt-3 flex-1 divide-y divide-white/8 overflow-y-auto border-b border-white/8">
          {over.finalRoles.map((row) => {
            const def = ROLE_DEFINITIONS[row.role];
            const art = getRolePortrait(row.role);
            return (
              <div
                key={row.playerId}
                className="flex items-center justify-between gap-2.5 py-2.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {art && (
                    <img
                      src={art}
                      alt={def.displayName}
                      referrerPolicy="no-referrer"
                      className={`h-10 w-10 shrink-0 rounded border bg-black object-cover object-top ${
                        row.team === 'KIRA' ? 'border-[#E0313E]/60' : 'border-[#7BA7D7]/55'
                      }`}
                    />
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[#F4F4F5]">{row.playerName}</div>
                    <div
                      className={`flex items-center gap-1.5 truncate text-[11px] font-medium ${
                        row.team === 'KIRA' ? 'text-[#FF7A85]' : 'text-[#8EC0F5]'
                      }`}
                    >
                      <span className="truncate">{def.displayName}</span>
                      <span
                        className={`shrink-0 rounded border px-1 py-px font-mono text-[8px] font-bold uppercase tracking-wider ${
                          row.team === 'KIRA'
                            ? 'border-[#E0313E]/50 bg-[#2A0D12] text-[#FFB3B9]'
                            : 'border-[#7BA7D7]/50 bg-[#102033] text-[#CBE0F7]'
                        }`}
                      >
                        {row.team === 'KIRA' ? 'Kira' : 'Team L'}
                      </span>
                    </div>
                  </div>
                </div>
                <span className="shrink-0 text-right text-[10.5px] text-[#9499A6]">
                  {row.alive
                    ? 'Survived'
                    : row.eliminatedBy === 'DEATH_NOTE'
                      ? 'Eliminated by Kira'
                      : row.eliminatedBy === 'DIRECT_CHALLENGE'
                        ? 'Arrested (Challenge)'
                        : row.role === 'L'
                          ? 'Eliminated (Task Force Vote)'
                          : 'Arrested (Vote)'}
                </span>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-col gap-2">
          {returningToLobby && (
            <div
              role="status"
              className="rounded border border-[#E0313E]/40 bg-[#2A0D12]/65 px-3 py-2 text-center font-mono text-[11px] font-medium tracking-wider uppercase text-[#FFE4E6]"
            >
              All roles revealed · returning to lobby...
            </div>
          )}
          <button
            type="button"
            onClick={onReturnLobby}
            className={`${kiraWon ? 'dn-btn-crimson' : 'dn-btn-forensic'} h-11 w-full text-xs font-bold tracking-wider uppercase text-white`}
          >
            Back to Lobby
          </button>
          <button
            type="button"
            onClick={onLeave}
            className="dn-game-card h-10 w-full text-xs font-semibold tracking-wider uppercase text-[#E4E4E7] hover:text-white"
          >
            Back to Menu
          </button>
        </div>
      </div>
    </div>
  );
}
