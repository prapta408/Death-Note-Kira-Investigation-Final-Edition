import { useState } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { ROLE_DEFINITIONS, type RoleId } from '../../shared/protocol.ts';
import { getRolePortrait } from '../lib/roleArt.ts';
import { RoleInfoCard } from './RoleInfoCard.tsx';

interface RolesDrawerProps {
  open: boolean;
  onClose: () => void;
}

const ORDERED_ROLES: RoleId[] = [
  'LIGHT_YAGAMI',
  'MISA_AMANE',
  'FAKE_KIRA',
  'L',
  'WATARI',
  'SOICHIRO_YAGAMI',
  'RAYE_PENBER',
  'NAOMI_MISORA',
  'TOUTA_MATSUDA',
  'LIND_L_TAILOR',
];

export function RolesDrawer({ open, onClose }: RolesDrawerProps) {
  const [selectedRole, setSelectedRole] = useState<RoleId | null>(null);

  if (!open) return null;

  const selectedDef = selectedRole ? ROLE_DEFINITIONS[selectedRole] : null;

  return (
    <div
      className="absolute inset-0 z-50 flex justify-end bg-black/84"
      onClick={() => {
        setSelectedRole(null);
        onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="10-Player Role Dossier"
    >
      <div
        className="animate-dossier-in flex h-full w-full flex-col bg-[#08090C]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="dn-header-ribbon flex items-center justify-between px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            {selectedRole && (
              <button
                type="button"
                onClick={() => setSelectedRole(null)}
                aria-label="Back to role list"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-white/12 bg-black/50 text-[#CBD0DA] hover:text-white"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            )}
            <div className="min-w-0">
              <h2 className="truncate font-display text-2xl font-bold tracking-wide text-[#F4F4F5]">
                {selectedDef ? selectedDef.displayName : 'Character Dossier'}
              </h2>
              <p className="text-[11px] text-[#9499A6]">
                {selectedDef
                  ? `${selectedDef.team === 'KIRA' ? 'Team Kira' : 'Team L'} · Role Card`
                  : 'All 10 Roles · Tap any card for full abilities & clues'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelectedRole(null);
              onClose();
            }}
            aria-label="Close role dossier"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-white/12 bg-black/50 text-[#9499A6] transition-colors hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Full Collector Role Info Card View */}
        {selectedRole ? (
          <div className="animate-dossier-in flex-1 overflow-y-auto p-3.5">
            <RoleInfoCard roleId={selectedRole} />
          </div>
        ) : (
          /* All 10 Character Portrait Grid */
          <div className="flex-1 space-y-5 overflow-y-auto p-4">
            {(['KIRA', 'L'] as const).map((team) => {
              const roles = ORDERED_ROLES.filter((id) => ROLE_DEFINITIONS[id].team === team);
              return (
                <section key={team} className="space-y-2.5">
                  <h3
                    className={`text-xs font-bold tracking-[0.14em] uppercase ${
                      team === 'KIRA' ? 'text-[#E0313E]' : 'text-[#7BA7D7]'
                    }`}
                  >
                    {team === 'KIRA'
                      ? 'Team Kira — Kill L via Death Note'
                      : 'Team L — Identify & Eliminate Kira'}
                  </h3>

                  <div className="grid grid-cols-2 gap-2.5">
                    {roles.map((id) => {
                      const def = ROLE_DEFINITIONS[id];
                      const art = getRolePortrait(id);
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setSelectedRole(id)}
                          className={`group flex flex-col overflow-hidden text-left transition-transform duration-150 active:scale-[0.98] ${
                            team === 'KIRA' ? 'dn-game-card-kira' : 'dn-game-card-l'
                          }`}
                        >
                          <div className="aspect-square w-full overflow-hidden bg-black">
                            {art && (
                              <img
                                src={art}
                                alt={def.displayName}
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover object-top transition-transform duration-200 group-hover:scale-105"
                              />
                            )}
                          </div>
                          <div className="p-2">
                            <div className="truncate font-display text-base font-bold text-[#F4F4F5]">
                              {def.displayName}
                            </div>
                            <div className="truncate text-[10px] text-[#9499A6]">
                              {def.shortTitle}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
