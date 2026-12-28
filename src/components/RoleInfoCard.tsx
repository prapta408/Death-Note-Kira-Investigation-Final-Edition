import {
  AlertTriangle,
  Brain,
  Crosshair,
  Eye,
  Search,
  Shield,
  Skull,
  Star,
} from 'lucide-react';
import { ROLE_DEFINITIONS, type RoleId } from '../../shared/protocol.ts';
import { getRolePortrait } from '../lib/roleArt.ts';

interface RoleCardData {
  teamLabel: string;
  subtitle: string;
  roleLine: string;
  accentHex: string;
  borderClass: string;
  bannerBg: string;
  starClass: string;
  tasks: string[];
  abilityTitle: string;
  abilityBody: string[];
  clueText: string;
  warningTitle?: string;
  warningText?: string;
  footerTagline: string;
  icon: 'skull' | 'eye' | 'brain' | 'shield' | 'search' | 'crosshair';
}

const ROLE_CARD_MAP: Record<RoleId, RoleCardData> = {
  LIGHT_YAGAMI: {
    teamLabel: 'TEAM KIRA — LEADER',
    subtitle: '(Kira)',
    roleLine: 'Leader of Team Kira',
    accentHex: '#E0313E',
    borderClass: 'border-[#E0313E]/80 shadow-[0_0_28px_rgba(200,30,43,0.32)]',
    bannerBg: 'bg-gradient-to-r from-[#7F0E17] via-[#C81E2B] to-[#7F0E17]',
    starClass: 'text-[#E0313E]',
    tasks: [
      'Use deduction, misdirection, and private DMs to stay completely hidden.',
      'Coordinate quietly with Fake Kira (9P/10P) without exposing your true name.',
      'Deduce who holds L’s identity and avoid springing Lind L. Tailor’s trap (10P).',
      'Ultimate Goal: Eliminate L via the Death Note or vote for instant victory.',
    ],
    abilityTitle: 'Special Ability — Death Note',
    abilityBody: [
      'Select one alive player during the Investigation Round (once per round).',
      'Triggers a 40-second heart attack countdown according to Death Note rules.',
      'WARNING: In 10P, selecting Lind L. Tailor immediately alerts L privately. In 6P–8P, killing Raye Penber alerts Naomi Misora.',
    ],
    clueText: '9P/10P: Privately identifies Fake Kira. (6P–8P: No starting clues.)',
    warningTitle: 'Defeat Condition',
    warningText: 'Team Kira loses immediately if Light Yagami is eliminated by Vote or Direct Challenge.',
    footerTagline: 'Become the god of the new world. Eliminate L.',
    icon: 'skull',
  },
  MISA_AMANE: {
    teamLabel: 'TEAM KIRA — SECOND KIRA',
    subtitle: '(2nd Kira)',
    roleLine: 'Kira’s Supporter (Shinigami Eyes)',
    accentHex: '#E84A93',
    borderClass: 'border-[#E84A93]/80 shadow-[0_0_28px_rgba(232,74,147,0.28)]',
    bannerBg: 'bg-gradient-to-r from-[#7A1847] via-[#C83579] to-[#7A1847]',
    starClass: 'text-[#F472B6]',
    tasks: [
      'Rely on your Shinigami Eyes, observation, and clever deduction.',
      'Inspect a different player each time to map out both teams privately.',
      'Blend in carefully during Task Force discussions and avoid Raye Penber (9P/10P).',
      'Ultimate Goal: Help Light Yagami uncover and eliminate L.',
    ],
    abilityTitle: 'Special Ability — Shinigami Eyes',
    abilityBody: [
      'Reveals a selected player’s actual character identity privately.',
      '9P/10P: Up to 3 different players. 8P: Up to 2 different players. (Not in 6P/7P.)',
    ],
    clueText: 'NO starting clues in any mode. Rely on Shinigami Eyes, communication, and deduction.',
    warningTitle: 'Caution',
    warningText: 'In 9P/10P, Raye Penber starts knowing who you are — play smart!',
    footerTagline: 'See through every mask. Protect Kira.',
    icon: 'eye',
  },
  FAKE_KIRA: {
    teamLabel: 'TEAM KIRA — DECOY INFORMANT',
    subtitle: '— The Decoy Kira —',
    roleLine: 'No Special Ability · 3 Mystery Leads',
    accentHex: '#F04438',
    borderClass: 'border-[#F04438]/75 shadow-[0_0_28px_rgba(224,49,62,0.28)]',
    bannerBg: 'bg-gradient-to-r from-[#6E1A16] via-[#B42318] to-[#6E1A16]',
    starClass: 'text-[#F97066]',
    tasks: [
      'You hold 3 unlabeled identity leads covering Naomi Misora, Raye Penber, and Light Yagami.',
      'Observe conversations carefully to figure out which player is each character.',
      'Draw suspicion away from Light Yagami and protect Team Kira through mind games.',
    ],
    abilityTitle: 'No Special Ability',
    abilityBody: [
      'Fake Kira has no active or passive special ability.',
      'Rely purely on your 3 starting identity leads, communication, and deduction.',
    ],
    clueText: '9P/10P: 3 separate unlabeled identity clues identifying Naomi Misora, Raye Penber, and Light Yagami (roles hidden — deduce who is who).',
    warningTitle: 'High-Value Decoy',
    warningText: 'Light Yagami knows you are Fake Kira; in 10P, Lind L. Tailor receives an unlabeled lead containing you and L.',
    footerTagline: 'Sow doubt. Become the shadow.',
    icon: 'skull',
  },
  L: {
    teamLabel: 'TEAM L — LEADER',
    subtitle: '— World’s Greatest Detective —',
    roleLine: 'Leader of Team L',
    accentHex: '#3B82F6',
    borderClass: 'border-[#3B82F6]/80 shadow-[0_0_28px_rgba(59,130,246,0.3)]',
    bannerBg: 'bg-gradient-to-r from-[#173A6B] via-[#2563EB] to-[#173A6B]',
    starClass: 'text-[#60A5FA]',
    tasks: [
      'Coordinate privately with Watari (7P+) and trusted Task Force investigators.',
      'Use Suspicion to investigate distinct suspects during Investigation Rounds.',
      'Strike confirmed Kira targets with Direct Challenge during the Voting Phase.',
      'Ultimate Goal: Identify and eliminate Light Yagami before he finds you.',
    ],
    abilityTitle: 'Special Abilities — Suspicion & Direct Challenge',
    abilityBody: [
      'Suspicion (Investigation): 9P/10P up to 3 different players; 6P–8P up to 2 different players.',
      'Direct Challenge (Voting Phase only): 8P–10P up to 2 different players; 6P/7P up to 1 player.',
    ],
    clueText: '9P/10P: Privately identifies Watari. In 10P, if Kira selects Lind L. Tailor in the Death Note, you receive an immediate private alert revealing Kira.',
    warningTitle: 'Defeat Condition',
    warningText: 'If L is eliminated, Team L loses immediately.',
    footerTagline: 'Think logically. Stay undercover. Lead Team L to victory.',
    icon: 'brain',
  },
  WATARI: {
    teamLabel: 'TEAM L — INTELLIGENCE & COORDINATION',
    subtitle: '— The Intelligent Coordinator —',
    roleLine: 'No Special Ability · Trusted Ally of L',
    accentHex: '#569CD6',
    borderClass: 'border-[#569CD6]/80 shadow-[0_0_28px_rgba(86,156,214,0.28)]',
    bannerBg: 'bg-gradient-to-r from-[#173854] via-[#2C6C9E] to-[#173854]',
    starClass: 'text-[#7DD3FC]',
    tasks: [
      'Protect L’s true identity at all costs during public discussions.',
      'Cross-check whispers and intel privately to verify Task Force allies.',
      'Relay verified leads smoothly so L can strike safely during Voting.',
    ],
    abilityTitle: 'No Special Ability',
    abilityBody: [
      'Watari has no active or passive special ability.',
      'Rely on your assigned clue, communication, observation, and deduction.',
    ],
    clueText: '9P/10P: Privately identifies L. (7P/8P: No starting clues.)',
    warningTitle: 'Important Rule',
    warningText: 'Never reveal L’s identity in public chat.',
    footerTagline: 'Gather intelligence. Protect L. Coordinate victory.',
    icon: 'shield',
  },
  SOICHIRO_YAGAMI: {
    teamLabel: 'TEAM L — POLICE DEPARTMENT',
    subtitle: 'The Police Chief',
    roleLine: 'No Special Ability · Task Force Chief',
    accentHex: '#22C55E',
    borderClass: 'border-[#22C55E]/80 shadow-[0_0_28px_rgba(34,197,94,0.26)]',
    bannerBg: 'bg-gradient-to-r from-[#0F4C28] via-[#16A34A] to-[#0F4C28]',
    starClass: 'text-[#4ADE80]',
    tasks: [
      'Link up quietly with Touta Matsuda to build a verified Task Force core.',
      'Study voting patterns, hesitation, and conflicting stories in chat.',
      'Help steer votes toward Light Yagami without exposing L.',
    ],
    abilityTitle: 'No Special Ability',
    abilityBody: [
      'Soichiro Yagami has no active or passive special ability.',
      'Rely on your assigned clue, communication, observation, and deduction.',
    ],
    clueText: '9P/10P: Privately identifies Touta Matsuda. (6P–8P: No starting clues.)',
    warningTitle: 'Critical Warning',
    warningText: 'Keep verified Task Force identities protected from Kira spies.',
    footerTagline: 'Protect L. Investigate carefully. Catch Kira.',
    icon: 'shield',
  },
  TOUTA_MATSUDA: {
    teamLabel: 'TEAM L — INVESTIGATION SUPPORT',
    subtitle: '— The Supportive Investigator —',
    roleLine: 'No Special Ability · Field Detective',
    accentHex: '#EAB308',
    borderClass: 'border-[#EAB308]/80 shadow-[0_0_28px_rgba(234,179,8,0.25)]',
    bannerBg: 'bg-gradient-to-r from-[#6B4E07] via-[#CA8A04] to-[#6B4E07]',
    starClass: 'text-[#FACC15]',
    tasks: [
      'Verify your connection with Chief Soichiro Yagami (9P/10P) privately.',
      'Listen carefully for contradictions and suspicious pushes during Voting.',
      'Support Team L through honest observation and smart deduction.',
    ],
    abilityTitle: 'No Special Ability',
    abilityBody: [
      'Touta Matsuda has no active or passive special ability.',
      'Rely on your assigned clue, communication, observation, and deduction.',
    ],
    clueText: '9P/10P: Privately identifies Soichiro Yagami (Chief). (6P–8P: No starting clues.)',
    warningTitle: 'Stay Alert',
    warningText: 'Verify who approaches you before sharing sensitive clues.',
    footerTagline: 'Trust smartly. Share intel carefully. Help L.',
    icon: 'search',
  },
  NAOMI_MISORA: {
    teamLabel: 'TEAM L — INVESTIGATION DIVISION',
    subtitle: '— The Analytical Detective —',
    roleLine: 'No Special Ability (9P/10P) · Analytical Detective',
    accentHex: '#38BDF8',
    borderClass: 'border-[#38BDF8]/80 shadow-[0_0_28px_rgba(56,189,248,0.28)]',
    bannerBg: 'bg-gradient-to-r from-[#0C4A6E] via-[#0284C7] to-[#0C4A6E]',
    starClass: 'text-[#38BDF8]',
    tasks: [
      'In 9P/10P, you start knowing Light Yagami — prove your intel subtly without getting eliminated.',
      'In 6P–8P, watch Raye Penber closely; if Kira kills him, Ryuk privately names Kira to you.',
      'Coordinate quietly so L can confirm and strike Light during Voting.',
    ],
    abilityTitle: 'Mode-Dependent Intel',
    abilityBody: [
      '9P/10P: No special ability — uses confirmed starting clue on Light Yagami.',
      '6P–8P: No starting clues — receives private alert "Player [Name] Is Kira." if Light kills Raye Penber.',
    ],
    clueText: '9P/10P: Privately identifies Light Yagami (Kira). (6P–8P: No starting clues.)',
    warningTitle: 'Stay Subtle',
    warningText: 'Fake Kira also knows your name in 9P/10P — choose allies wisely.',
    footerTagline: 'Stay sharp. Outsmart Kira.',
    icon: 'search',
  },
  RAYE_PENBER: {
    teamLabel: 'TEAM L — FBI FIELD AGENT',
    subtitle: '— The Shadow Operative —',
    roleLine: 'No Special Ability · FBI Agent',
    accentHex: '#94A3B8',
    borderClass: 'border-[#94A3B8]/80 shadow-[0_0_28px_rgba(148,163,184,0.26)]',
    bannerBg: 'bg-gradient-to-r from-[#27303F] via-[#475569] to-[#27303F]',
    starClass: 'text-[#CBD5E1]',
    tasks: [
      'In 9P/10P, track Misa Amane (2nd Kira) quietly to stop her Shinigami Eyes intel.',
      'Observe who protects Misa or pushes falsely against Task Force players.',
      'In 6P–8P, your Death Note elimination alerts Naomi Misora to Kira’s true identity.',
    ],
    abilityTitle: 'No Special Ability',
    abilityBody: [
      '9P/10P: No special ability — rely on your clue on Misa Amane and deduction.',
      '6P–8P: If Light Yagami kills you via Death Note, Naomi Misora receives a private alert naming Kira.',
    ],
    clueText: '9P/10P: Privately identifies Misa Amane (2nd Kira). (6P–8P: No starting clues.)',
    warningTitle: 'Danger Notice',
    warningText: 'Fake Kira also knows who you are in 9P/10P — stay cautious.',
    footerTagline: 'Track the shadow. Protect the truth.',
    icon: 'crosshair',
  },
  LIND_L_TAILOR: {
    teamLabel: 'TEAM L — FAKE L (10P ONLY)',
    subtitle: '— The Fatal Bait —',
    roleLine: 'Fake L · Special Notification Trap',
    accentHex: '#A855F7',
    borderClass: 'border-[#A855F7]/80 shadow-[0_0_28px_rgba(168,85,247,0.3)]',
    bannerBg: 'bg-gradient-to-r from-[#4C1D95] via-[#7E22CE] to-[#4C1D95]',
    starClass: 'text-[#C084FC]',
    tasks: [
      '10-Player Mode only (removed in 6P–9P).',
      'Deduce which of your two unlabeled identity leads is real L and which is Fake Kira.',
      'Bait Light Yagami into selecting you in the Death Note to expose him to L.',
    ],
    abilityTitle: 'Special Ability — Special Notification',
    abilityBody: [
      'If Light Yagami selects Lind L. Tailor as a Death Note target, an immediate private notification revealing Light’s identity as Kira is sent to real L.',
      'No other player receives this notification.',
    ],
    clueText: '10P only: 2 separate unlabeled identity clues identifying L and Fake Kira (roles hidden — figure out who is who).',
    warningTitle: 'Sacrifice Strategy',
    warningText: 'Stand confident and protect real L while baiting Kira into springing your trap.',
    footerTagline: 'Stand on stage. Spring the trap. Win for L.',
    icon: 'crosshair',
  },
};

function renderAbilityIcon(icon: RoleCardData['icon'], hex: string) {
  const props = { className: 'h-4 w-4 shrink-0', style: { color: hex } };
  switch (icon) {
    case 'skull':
      return <Skull {...props} />;
    case 'eye':
      return <Eye {...props} />;
    case 'brain':
      return <Brain {...props} />;
    case 'shield':
      return <Shield {...props} />;
    case 'search':
      return <Search {...props} />;
    case 'crosshair':
      return <Crosshair {...props} />;
  }
}

interface RoleInfoCardProps {
  roleId: RoleId;
  compact?: boolean;
}

export function RoleInfoCard({ roleId }: RoleInfoCardProps) {
  const def = ROLE_DEFINITIONS[roleId];
  const card = ROLE_CARD_MAP[roleId];
  const portrait = getRolePortrait(roleId) ?? '';

  return (
    <article
      className={`overflow-hidden rounded-lg border-2 bg-[#050507] text-[#F4F4F5] ${card.borderClass}`}
    >
      {/* Top Hero Portrait with DEATH NOTE watermark & Team Header */}
      <div className="relative aspect-[4/3.1] w-full overflow-hidden bg-black">
        <img
          src={portrait}
          alt={def.displayName}
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover object-top"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(0,0,0,0.68)_0%,transparent_28%,transparent_54%,#050507_100%)]"
        />
        {/* Corner DEATH NOTE mini wordmark */}
        <div className="absolute left-2.5 top-2 font-display text-xs font-bold leading-none tracking-[0.14em] uppercase text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
          Death
          <br />
          Note
        </div>
        {/* Team Badge */}
        <div
          className="absolute right-2.5 top-2 rounded border border-white/25 bg-black/75 px-2 py-0.5 text-[9px] font-bold tracking-[0.14em] uppercase backdrop-blur-[2px]"
          style={{ color: card.accentHex }}
        >
          {card.teamLabel}
        </div>

        {/* Chamfered Nameplate */}
        <div className="absolute inset-x-3 bottom-1.5">
          <div className="menu-plate-outer bg-gradient-to-r from-white/60 via-white/85 to-white/60 p-[1.5px] shadow-xl">
            <div className="menu-plate-inner bg-[#070709]/95 px-4 py-1 text-center">
              <div className="font-display text-2xl leading-none font-bold tracking-wide text-white">
                {def.displayName}
              </div>
              <div
                className="mt-0.5 text-[10px] font-semibold italic tracking-wider"
                style={{ color: card.accentHex }}
              >
                {card.subtitle}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Role Ribbon */}
      <div className={`${card.bannerBg} px-3 py-1 text-center text-[11px] font-bold tracking-wide text-white`}>
        Role: {card.roleLine}
      </div>

      {/* Body Sections */}
      <div className="space-y-2.5 p-3">
        {/* Tasks & Objectives */}
        <section className="rounded border border-white/14 bg-[#0B0C10]/95 p-2.5">
          <div className="mb-1.5 flex items-center justify-center">
            <span className="rounded border border-white/20 bg-black px-3 py-0.5 text-[10px] font-bold tracking-[0.14em] uppercase text-[#E4E4E7]">
              Tasks &amp; Objectives
            </span>
          </div>
          <ul className="space-y-1.5 text-[11px] leading-snug text-[#E4E4E7]">
            {card.tasks.map((task, idx) => (
              <li key={idx} className="flex items-start gap-1.5">
                <Star className={`mt-0.5 h-3 w-3 shrink-0 fill-current ${card.starClass}`} />
                <span>{task}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Special Ability */}
        <section className="rounded border border-white/14 bg-[#0B0C10]/95 p-2.5">
          <div className="mb-1.5 flex items-center gap-1.5">
            {renderAbilityIcon(card.icon, card.accentHex)}
            <h4
              className="font-display text-sm font-bold leading-tight tracking-wide"
              style={{ color: card.accentHex }}
            >
              {card.abilityTitle}
            </h4>
          </div>
          <div className="space-y-1 text-[11px] leading-snug text-[#D8DCE5]">
            {card.abilityBody.map((line, idx) => (
              <p key={idx}>• {line}</p>
            ))}
          </div>
        </section>

        {/* Clues */}
        <section className="flex items-start gap-2.5 rounded border border-white/14 bg-[#0B0C10]/95 p-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-white/15 bg-black">
            <Search className="h-3.5 w-3.5 text-[#E7C988]" />
          </div>
          <div className="min-w-0 flex-1 text-[11px] leading-snug text-[#E4E4E7]">
            <span className="font-bold uppercase tracking-wider text-[#F0CF89]">Clues: </span>
            {card.clueText}
          </div>
        </section>

        {/* Warning / Defeat Condition */}
        {card.warningTitle && card.warningText && (
          <section className="flex items-start gap-2 rounded border border-[#E0313E]/60 bg-[#22090C]/90 p-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF7A85]" />
            <div className="min-w-0 flex-1 text-[11px] leading-snug text-[#FFD2D6]">
              <strong className="font-bold uppercase tracking-wider text-[#FF7A85]">
                {card.warningTitle}:{' '}
              </strong>
              {card.warningText}
            </div>
          </section>
        )}

        {/* Footer Motto */}
        <div className="border-t border-white/10 pt-2 text-center font-display text-xs italic tracking-wide text-[#CBD0DA]">
          — {card.footerTagline} —
        </div>
      </div>
    </article>
  );
}
