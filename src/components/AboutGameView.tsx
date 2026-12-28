import { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Check,
  Copy,
  MapPin,
  Megaphone,
  MessageSquare,
  Mic,
  Scale,
  Settings,
  Shield,
  Skull,
  Sparkles,
  Users,
  Vote,
} from 'lucide-react';
import { ROLE_PORTRAITS, RYUK_REFEREE_ART } from '../lib/roleArt.ts';
import type { RoleId } from '../../shared/protocol.ts';
import { gameAudio } from '../lib/audio.ts';
import { useI18n } from '../lib/i18n.tsx';

interface AboutGameViewProps {
  onOpenRoles: () => void;
}

type AboutTab = 'GOAL' | 'DUTIES' | 'PRIVACY' | 'CREATOR';

interface RyukDutyItem {
  num: number;
  title: string;
  body: string;
  roleArt?: RoleId;
  icon?: 'users' | 'vote' | 'chart' | 'megaphone' | 'settings' | 'skull' | 'scale';
  accent?: string;
}

const RYUK_DUTIES: RyukDutyItem[] = [
  {
    num: 1,
    title: 'Assign Characters',
    body: 'Secretly deal canonical roles based on room size (6–10 players; Lind L. Tailor is 10P only).',
    icon: 'users',
  },
  {
    num: 2,
    title: 'L (Master Detective)',
    body: '9P/10P: Identifies Watari. Abilities: Suspicion (up to 3 distinct; 2 in 6P–8P) & Direct Challenge (Voting only, 2 distinct; 1 in 6P/7P).',
    roleArt: 'L',
  },
  {
    num: 3,
    title: 'Watari',
    body: '9P/10P: Identifies L. No special abilities.',
    roleArt: 'WATARI',
  },
  {
    num: 4,
    title: 'Soichiro & Matsuda',
    body: '9P/10P: Mutual private clues identifying each other. No special abilities.',
    roleArt: 'TOUTA_MATSUDA',
    accent: 'text-[#F0CF89]',
  },
  {
    num: 5,
    title: 'Naomi Misora',
    body: '9P/10P: Identifies Light Yagami (no ability). 6P–8P: No clues — receives private alert "Player [Name] Is Kira." if Raye dies.',
    roleArt: 'NAOMI_MISORA',
  },
  {
    num: 6,
    title: 'Raye Penber',
    body: '9P/10P: Identifies Misa Amane (2nd Kira). No special abilities.',
    roleArt: 'RAYE_PENBER',
  },
  {
    num: 7,
    title: 'Lind L. Tailor (10P Only)',
    body: '2 unlabeled leads (L & Fake Kira). If Kira selects him in the Death Note, L immediately receives a private alert naming Kira.',
    roleArt: 'LIND_L_TAILOR',
  },
  {
    num: 8,
    title: 'Fake Kira',
    body: '9P/10P: 3 unlabeled leads (Naomi, Raye, Light). No special abilities.',
    roleArt: 'FAKE_KIRA',
  },
  {
    num: 9,
    title: 'Light Yagami (Kira)',
    body: '9P/10P: Identifies Fake Kira. Ability: Death Note (1 per Investigation Round, 40s countdown).',
    roleArt: 'LIGHT_YAGAMI',
  },
  {
    num: 10,
    title: 'Misa Amane (2nd Kira)',
    body: 'NO starting clues. Ability: Shinigami Eyes (3 distinct in 9P/10P; 2 in 8P; not in 6P/7P).',
    roleArt: 'MISA_AMANE',
  },
  {
    num: 11,
    title: 'Collect Votes & Direct Challenges',
    body: 'Collect blind votes from alive players and process L’s Direct Challenges during the Voting Phase.',
    icon: 'vote',
  },
  {
    num: 12,
    title: 'Announcements & Voice',
    body: 'Deliver dramatic elimination announcements in Ryuk’s voice when Voting opens — victim names only, never roles.',
    icon: 'megaphone',
  },
  {
    num: 13,
    title: 'Strict Private Delivery',
    body: 'Every clue, inspection, and special trap notification is delivered privately only to the exact player’s device.',
    icon: 'skull',
  },
  {
    num: 14,
    title: 'Stay Neutral & Fair',
    body: 'Maintain complete server-side neutrality, anti-duplicate ability tracking, and strict role secrecy.',
    icon: 'scale',
  },
];

const MODE_MATRIX = [
  { mode: '6P', clues: 'Off', lSusp: '2', lChal: '1', misa: '—', special: 'Naomi Alert' },
  { mode: '7P', clues: 'Off', lSusp: '2', lChal: '1', misa: '—', special: 'Naomi Alert' },
  { mode: '8P', clues: 'Off', lSusp: '2', lChal: '2', misa: '2', special: 'Naomi Alert' },
  { mode: '9P', clues: 'Script', lSusp: '3', lChal: '2', misa: '3', special: 'No Tailor' },
  { mode: '10P', clues: 'Full', lSusp: '3', lChal: '2', misa: '3', special: 'Tailor Trap' },
];

function renderDutyIcon(icon: RyukDutyItem['icon']) {
  const cls = 'h-4 w-4 text-white';
  switch (icon) {
    case 'users':
      return <Users className={cls} />;
    case 'vote':
      return <Vote className={cls} />;
    case 'chart':
      return <BarChart3 className={cls} />;
    case 'megaphone':
      return <Megaphone className={cls} />;
    case 'settings':
      return <Settings className={cls} />;
    case 'skull':
      return <Skull className={cls} />;
    case 'scale':
      return <Scale className={cls} />;
    default:
      return null;
  }
}

export function AboutGameView({ onOpenRoles }: AboutGameViewProps) {
  const { lang } = useI18n();
  const isBn = lang === 'bn';
  const [tab, setTab] = useState<AboutTab>('GOAL');
  const [copiedKey, setCopiedKey] = useState<'gmail' | 'insta' | null>(null);

  const copyContact = (key: 'gmail' | 'insta', value: string) => {
    const done = () => {
      setCopiedKey(key);
      gameAudio.playClick();
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(value).then(done).catch(() => done());
    } else {
      done();
    }
  };

  return (
    <div className="space-y-4">
      {/* Segmented About Guide Tabs */}
      <div className="grid grid-cols-4 gap-1 rounded border border-[#C81E2B]/35 bg-black/60 p-1">
        <button
          type="button"
          onClick={() => {
            gameAudio.playClick();
            setTab('GOAL');
          }}
          className={`h-9 rounded text-[9.5px] font-bold tracking-wider uppercase transition-colors ${
            tab === 'GOAL'
              ? 'dn-btn-crimson text-white'
              : 'text-[#9499A6] hover:text-white'
          }`}
        >
          {isBn ? 'লক্ষ্য' : 'Goal'}
        </button>
        <button
          type="button"
          onClick={() => {
            gameAudio.playClick();
            setTab('DUTIES');
          }}
          className={`h-9 rounded text-[9.5px] font-bold tracking-wider uppercase transition-colors ${
            tab === 'DUTIES'
              ? 'dn-btn-crimson text-white'
              : 'text-[#9499A6] hover:text-white'
          }`}
        >
          {isBn ? 'নিয়ম' : 'Rules'}
        </button>
        <button
          type="button"
          onClick={() => {
            gameAudio.playClick();
            setTab('PRIVACY');
          }}
          className={`h-9 rounded text-[9.5px] font-bold tracking-wider uppercase transition-colors ${
            tab === 'PRIVACY'
              ? 'dn-btn-crimson text-white'
              : 'text-[#9499A6] hover:text-white'
          }`}
        >
          {isBn ? 'প্রাইভেসি' : 'Privacy'}
        </button>
        <button
          type="button"
          onClick={() => {
            gameAudio.playClick();
            setTab('CREATOR');
          }}
          className={`h-9 rounded text-[9.5px] font-bold tracking-wider uppercase transition-colors ${
            tab === 'CREATOR'
              ? 'dn-btn-crimson text-white'
              : 'text-[#9499A6] hover:text-white'
          }`}
        >
          {isBn ? 'নির্মাতা' : 'Creator'}
        </button>
      </div>

      {tab === 'GOAL' ? (
        <div className="animate-dossier-in space-y-3">
          {/* Header Banner */}
          <div className="border-b border-[#C81E2B]/35 pb-2.5 text-center">
            <div className="font-display text-2xl font-bold tracking-[0.14em] uppercase text-white">
              Death Note
            </div>
            <div className="mt-0.5 text-[11px] font-semibold tracking-[0.22em] uppercase text-[#C9A25B]">
              — Goal of the Game —
            </div>
          </div>

          {/* 1. Team Kira */}
          <section className="dn-game-card-kira p-3.5">
            <div className="flex items-center justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-lg font-bold leading-tight text-white">
                  Team Kira — <span className="text-[#FF7A85]">Find L</span>
                </h3>
                <div className="text-[11px] font-medium text-[#CBD0DA]">
                  (Light Yagami, Misa Amane &amp; Fake Kira)
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#E4E4E7]">
                  Eliminate L via Death Note or vote to win.{' '}
                  <strong className="text-[#FF7A85]">Team Kira wins immediately.</strong>
                </p>
              </div>
              <div className="flex shrink-0 -space-x-2.5">
                {(['LIGHT_YAGAMI', 'MISA_AMANE'] as RoleId[]).map((id) => (
                  <img
                    key={id}
                    src={ROLE_PORTRAITS[id]}
                    alt={id}
                    referrerPolicy="no-referrer"
                    className="h-14 w-14 rounded-full border-2 border-[#E0313E]/70 bg-black object-cover object-top shadow-lg"
                  />
                ))}
              </div>
            </div>
          </section>

          {/* 2. Team L */}
          <section className="dn-game-card-l p-3.5">
            <h3 className="font-display text-lg font-bold leading-tight text-white">
              Team L — <span className="text-[#8EC0F5]">Stop Light Yagami</span>
            </h3>
            <div className="text-[11px] font-medium text-[#CBD0DA]">
              (L, Soichiro, Watari, Matsuda, Naomi, Raye &amp; Lind L. Tailor)
            </div>
            <div className="mt-2.5 flex items-center gap-1.5">
              {(
                [
                  'L',
                  'SOICHIRO_YAGAMI',
                  'WATARI',
                  'TOUTA_MATSUDA',
                  'NAOMI_MISORA',
                ] as RoleId[]
              ).map((id) => (
                <img
                  key={id}
                  src={ROLE_PORTRAITS[id]}
                  alt={id}
                  referrerPolicy="no-referrer"
                  className="h-11 w-11 flex-1 rounded border border-[#7BA7D7]/55 bg-black object-cover object-top"
                />
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#E4E4E7]">
              Eliminate Light Yagami via Voting or L’s Direct Challenge.{' '}
              <strong className="text-[#8EC0F5]">Team L wins immediately.</strong>
            </p>
          </section>

          {/* 3. Fake Kira Warning */}
          <section className="dn-game-card-brass p-3.5">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-lg font-bold leading-tight text-white">
                  Fake Kira — Decoy Informant
                </h3>
                <div className="text-[11px] text-[#F0CF89]">(Team Kira)</div>
                <p className="mt-1 text-xs leading-relaxed text-[#E4E4E7]">
                  In 9P/10P, holds 3 unlabeled leads (Naomi, Raye, and Light). Draws heat away from Light Yagami without any special ability.
                </p>
              </div>
              <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded border border-[#C9A25B]/60 bg-black">
                <img
                  src={ROLE_PORTRAITS.FAKE_KIRA}
                  alt="Fake Kira"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover object-top opacity-75"
                />
                <span className="absolute inset-0 flex items-center justify-center bg-black/35 font-display text-2xl font-bold text-white drop-shadow">
                  ?
                </span>
              </div>
            </div>

            <div className="mt-2.5 rounded border border-[#E0313E]/65 bg-[#2A0B0F]/92 p-2.5 text-[11px] leading-relaxed text-[#FFD2D6]">
              <div className="flex items-center gap-1.5 font-bold tracking-wider uppercase text-[#FF7A85]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Trap Warning
              </div>
              <p className="mt-0.5">
                In <strong className="text-white">10P</strong>, selecting <strong className="text-white">Lind L. Tailor</strong> immediately alerts L. In <strong className="text-white">6P–8P</strong>, killing <strong className="text-white">Raye Penber</strong> alerts Naomi.
              </p>
            </div>
          </section>

          {/* 4. Ryuk — The Referee */}
          <section className="dn-game-card p-3.5">
            <div className="flex items-center gap-3">
              <img
                src={RYUK_REFEREE_ART}
                alt="Ryuk the Shinigami"
                referrerPolicy="no-referrer"
                className="h-16 w-16 shrink-0 rounded border border-white/20 bg-black object-cover object-top shadow-lg"
              />
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-lg font-bold leading-tight text-white">
                  Ryuk — The Referee
                </h3>
                <div className="text-[11px] text-[#9499A6]">(Neutral)</div>
                <p className="mt-1 text-xs leading-relaxed text-[#D8DCE5]">
                  Belongs to neither team. He oversees the game and keeps it fair.
                </p>
              </div>
            </div>
          </section>
        </div>
      ) : tab === 'DUTIES' ? (
        <div className="animate-dossier-in space-y-3">
          {/* Ryuk Referee Hero Banner */}
          <div className="dn-notebook-panel flex items-center gap-3.5 p-3">
            <img
              src={RYUK_REFEREE_ART}
              alt="Ryuk"
              referrerPolicy="no-referrer"
              className="h-24 w-20 shrink-0 rounded border border-[#E0313E]/55 bg-black object-cover object-top shadow-[0_0_16px_rgba(224,49,62,0.35)]"
            />
            <div className="min-w-0 flex-1">
              <div className="font-display text-2xl leading-none font-bold tracking-wide text-white">
                RYUK
              </div>
              <div className="mt-0.5 text-xs font-extrabold tracking-[0.16em] uppercase text-[#E0313E]">
                Main Duties
              </div>
              <div className="mt-2 rounded border border-[#E0313E]/45 bg-black/75 px-2 py-1 text-[10px] font-bold tracking-wider uppercase text-[#F0CF89]">
                No Bias. No Favor.
                <br />
                <span className="text-[#FF7A85]">Just Fair Play.</span>
              </div>
            </div>
          </div>

          {/* 6P–10P Mode Comparison Matrix */}
          <section className="dn-game-card-brass overflow-hidden p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[10px] font-bold tracking-[0.16em] uppercase text-[#F0CF89]">
                Mode Rules (6P–10P)
              </span>
              <span className="font-mono text-[9px] text-[#B8BEC9]">Distinct Targets Enforced</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-[10px]">
                <thead>
                  <tr className="border-b border-white/12 text-[#9499A6]">
                    <th className="py-1 pr-2">Mode</th>
                    <th className="py-1 px-1.5">Clues</th>
                    <th className="py-1 px-1.5">L S/C</th>
                    <th className="py-1 px-1.5">Misa</th>
                    <th className="py-1 pl-1.5 text-right">Rule</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8 text-[#E4E4E7]">
                  {MODE_MATRIX.map((row) => (
                    <tr key={row.mode}>
                      <td className="py-1.5 pr-2 font-bold text-[#F0CF89]">{row.mode}</td>
                      <td className="py-1.5 px-1.5">{row.clues}</td>
                      <td className="py-1.5 px-1.5 text-[#9BC4F0]">
                        {row.lSusp}/{row.lChal}
                      </td>
                      <td className="py-1.5 px-1.5 text-[#FF9EA6]">{row.misa}</td>
                      <td className="py-1.5 pl-1.5 text-right text-[#CBD0DA]">{row.special}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* All 14 Numbered Duties List */}
          <div className="space-y-1.5">
            {RYUK_DUTIES.map((duty) => (
              <div
                key={duty.num}
                className="flex items-center gap-2.5 rounded border border-[#C81E2B]/45 bg-[linear-gradient(90deg,rgba(28,9,13,0.92)_0%,rgba(10,11,15,0.92)_100%)] px-2.5 py-2"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded border border-white/15 bg-black/80">
                  {duty.roleArt ? (
                    <img
                      src={ROLE_PORTRAITS[duty.roleArt]}
                      alt={duty.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    renderDutyIcon(duty.icon)
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold leading-tight text-[#F0CF89]">
                    <span className="mr-1 font-mono text-white">{duty.num}.</span>
                    {duty.title}
                  </div>
                  <p className={`mt-0.5 text-[11px] leading-snug ${duty.accent ?? 'text-[#E4E4E7]'}`}>
                    {duty.body}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : tab === 'PRIVACY' ? (
        <div className="animate-dossier-in space-y-3">
          <section className="dn-game-card-l p-4">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-[#7BA7D7]" />
              <h3 className="font-display text-xl font-bold tracking-wide text-white">
                {isBn ? 'প্রাইভেসি পলিসি ও নিরাপত্তা' : 'Privacy Policy & Data Safety'}
              </h3>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#CBD0DA]">
              {isBn
                ? 'Death Note: Kira Investigation খেলোয়াড়দের গোপনীয়তা ও ন্যায্য খেলাকে সর্বোচ্চ অগ্রাধিকার দেয়।'
                : 'Death Note: Kira Investigation is built for private, fair, real-time multiplayer matches with minimal data collection.'}
            </p>
          </section>

          <div className="space-y-2">
            {[
              {
                title: isBn ? '১. অ্যাকাউন্ট ও ডাকনাম' : '1. Nickname & Account Data',
                body: isBn
                  ? 'আমরা কেবল আপনার নির্বাচিত ডাকনাম, প্রোফাইল পরিসংখ্যান (উইন/ম্যাচ/র‍্যাংক) এবং ঐচ্ছিক অ্যাকাউন্ট লগইন তথ্য সংরক্ষণ করি। রিয়েল নাম বা ঠিকানা প্রয়োজন নেই।'
                  : 'We only store your chosen player nickname, optional account credentials (hashed server-side), and match statistics such as wins, rank, and games played. No real name, phone number, or home address is required.',
              },
              {
                title: isBn ? '২. গোপন ক্লু ও প্রাইভেট ডিএম' : '2. Secret Clues & Private DMs',
                body: isBn
                  ? 'আপনার রোল, ক্লু, এবং প্রাইভেট মেসেজ শুধুমাত্র নির্ধারিত খেলোয়াড়ের ডিভাইসে পাঠানো হয়। সার্ভার অন্য খেলোয়াড়দের কাছ থেকে এসব সম্পূর্ণ গোপন রাখে।'
                  : 'Roles, starting clues, ability results, and private DMs are strictly isolated server-side so other players can never inspect or receive someone else’s secret intel.',
              },
              {
                title: isBn ? '৩. মাইক্রোফোন ও ভয়েস চ্যাট' : '3. Microphone & Voice Chat',
                body: isBn
                  ? 'ভয়েস চ্যাট সম্পূর্ণ ঐচ্ছিক। আপনি Mic বাটনে চাপ না দেওয়া পর্যন্ত ব্রাউজার মাইক্রোফোন ব্যবহার করে না। কোনো ভয়েস অডিও সার্ভারে রেকর্ড বা সেভ করা হয় না।'
                  : 'Voice chat is strictly opt-in. Your microphone is never accessed until you tap Join Mic, and live WebRTC voice audio is never recorded or stored on our servers.',
              },
              {
                title: isBn ? '৪. লোকাল প্রিফারেন্স ও ক্যাশ' : '4. Local Storage & Preferences',
                body: isBn
                  ? 'সাউন্ড ভলিউম, ভাষা (বাংলা/ইংরেজি), গ্রাফিক্স কোয়ালিটি, এবং Skip Intro সেটিং আপনার নিজের ডিভাইসে সেভ থাকে।'
                  : 'Audio levels, language preference (English/Bangla), Graphics Quality (Ultra VFX / Smooth 60), Skip Intro preference, and media caches stay locally in your browser storage.',
              },
              {
                title: isBn ? '৫. কোনো থার্ড-পার্টি অ্যাড ট্র্যাকিং নেই' : '5. Zero Ad Tracking',
                body: isBn
                  ? 'আমরা কোনো থার্ড-পার্টি বিজ্ঞাপন নেটওয়ার্কের কাছে আপনার ডেটা বিক্রি বা শেয়ার করি না।'
                  : 'We do not sell personal data or share player activity with third-party advertising networks. Ryuk announcement narration is generated on-demand strictly from game event text.',
              },
              {
                title: isBn ? '৬. ফেয়ার-প্লে ও কমিউনিটি' : '6. Fair Play & Contact',
                body: isBn
                  ? 'হয়রানি, চিটিং, বা ইচ্ছাকৃতভাবে অন্যের গেম নষ্ট করা নিষিদ্ধ। কোনো প্রশ্ন বা ডেটা রিমুভাল অনুরোধের জন্য Creator ট্যাবে যোগাযোগ করুন।'
                  : 'Harassment, cheating, and intentional match disruption are prohibited. For privacy questions or account removal requests, reach out via the Creator tab contact details.',
              },
            ].map((item) => (
              <section key={item.title} className="dn-game-card space-y-1 p-3.5">
                <h4 className="text-xs font-bold tracking-wide text-[#F0CF89]">{item.title}</h4>
                <p className="text-[11.5px] leading-relaxed text-[#D8DCE5]">{item.body}</p>
              </section>
            ))}
          </div>

          <p className="text-center font-mono text-[9.5px] tracking-wider uppercase text-[#7F8694]">
            Last Updated · 2026 · Death Note: Kira Investigation
          </p>
        </div>
      ) : (
        <div className="animate-dossier-in space-y-3.5">
          {/* Creator Profile Hero Card */}
          <section className="relative overflow-hidden rounded-lg border border-[#C9A25B]/55 bg-[linear-gradient(155deg,rgba(42,12,18,0.95)_0%,rgba(12,10,16,0.98)_55%,rgba(22,17,8,0.94)_100%)] p-4 shadow-[0_0_28px_rgba(200,30,43,0.2)]">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="inline-flex items-center gap-1.5 font-mono text-[9.5px] font-bold tracking-[0.18em] uppercase text-[#F0CF89]">
                  <Sparkles className="h-3 w-3 text-[#C9A25B]" />
                  {isBn ? 'গেম নির্মাতা' : 'Game Creator'}
                </div>
                <h3 className="mt-1 font-display text-2xl font-bold tracking-wide text-white">
                  Prapta Chakma
                </h3>
                <div className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-950/55 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-200">
                  <MapPin className="h-3 w-3 text-emerald-400" />
                  {isBn ? 'বাংলাদেশ থেকে' : 'From Bangladesh'}
                </div>
              </div>
            </div>
          </section>

          {/* Game Features Overview (Strictly Public Player Features Only) */}
          <section className="dn-game-card space-y-2.5 p-3.5">
            <div className="font-mono text-[10px] font-bold tracking-[0.16em] uppercase text-[#F0CF89]">
              {isBn ? 'গেমের মূল ফিচারসমূহ' : 'Game Features Overview'}
            </div>
            <div className="space-y-2 text-[11.5px] leading-snug text-[#D8DCE5]">
              {[
                {
                  Icon: Users,
                  title: isBn ? '৬–১০ জনের মাল্টিপ্লেয়ার রুম ও স্মার্ট বট' : '6–10 Player Rooms & Smart Bots',
                  desc: isBn
                    ? 'কাস্টম রুম তৈরি, কুইক ম্যাচ, ইনভাইট লিংক, এবং অনলাইন/অফলাইন খেলোয়াড় তালিকা থেকে সরাসরি ইনভাইট।'
                    : 'Create custom or password-protected lobbies, jump into Quick Match, or invite online friends directly from the side players drawer.',
                },
                {
                  Icon: Shield,
                  title: isBn ? '১০টি আসল চরিত্র ও গোপন ক্লু' : '10 Canonical Roles & Secret Clues',
                  desc: isBn
                    ? 'লাইট, মিসা, ফেক কিরা, এল, ওয়াতারি, সোইচিরো, রেই, নাওমি, মাতসুদা ও লিন্ড এল. টেইলর — প্রতি ম্যাচে নতুন রোল।'
                    : 'Play Light, Misa, Fake Kira, L, Watari, Soichiro, Raye, Naomi, Matsuda, and Lind L. Tailor with anti-repeat role dealing.',
                },
                {
                  Icon: MessageSquare,
                  title: isBn ? 'প্রাইভেট ডিএম, পাবলিক চ্যাট ও ব্লাইন্ড ভোটিং' : 'Private DMs, Public Chat & Blind Voting',
                  desc: isBn
                    ? 'তদন্ত পর্বে গোপন আলোচনা, ভোটিং পর্বে উন্মুক্ত বিতর্ক ও গোপন ভোট।'
                    : 'Coordinate secretly via isolated DMs during Investigation, then debate openly and cast blind votes during the Voting Tribunal.',
                },
                {
                  Icon: Skull,
                  title: isBn ? '৪০-সেকেন্ড ডেথ নোট ও ওপেন চ্যালেঞ্জ' : '40s Death Note & Open Challenge',
                  desc: isBn
                    ? 'রিয়েল-টাইম ডেথ নোট কাউন্টডাউন, শিনিগামি আইজ, সাসপিশন চেক এবং এল-এর সরাসরি অ্যারেস্ট চ্যালেঞ্জ।'
                    : 'Irreversible 40-second Death Note eliminations, Shinigami Eyes, Suspicion checks, Raye/Naomi & Tailor traps, and L’s Direct Challenge arrests.',
                },
                {
                  Icon: Mic,
                  title: isBn ? 'ভয়েস চ্যাট, রিউক ভয়েস ও মন্টেজ এডিট' : 'Voice Chat, Ryuk Voice & Victory Montages',
                  desc: isBn
                    ? 'লাইভ ইন-গেম ভয়েস চ্যাট, বাংলা ও ইংরেজি ভাষা অপশন, লাইভ পিং/রিজিয়ন এবং জয়ের সিনেম্যাটিক মন্টেজ।'
                    : 'Built-in voice chat, Ryuk voice announcements, English/Bangla language support, live ping & region indicator, and team victory montage edits.',
                },
              ].map(({ Icon, title, desc }, i) => (
                <div
                  key={i}
                  className="flex items-start gap-2.5 rounded border border-white/8 bg-black/45 p-2.5"
                >
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#C9A25B]/35 bg-[#1D160B] text-[#F0CF89]">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-white">{title}</div>
                    <p className="mt-0.5 text-[11px] text-[#A8AEBC]">{desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Contact Information */}
          <section className="dn-game-card-brass space-y-2 p-3.5">
            <div className="font-mono text-[10px] font-bold tracking-[0.16em] uppercase text-[#F0CF89]">
              {isBn ? 'যোগাযোগ' : 'Contact Info'}
            </div>
            <div className="flex items-center justify-between gap-2 rounded border border-white/12 bg-black/55 px-3 py-2">
              <div className="min-w-0">
                <div className="font-mono text-[9px] uppercase tracking-wider text-[#9499A6]">Gmail</div>
                <div className="truncate font-mono text-xs font-semibold text-white">prapta777@gmail.com</div>
              </div>
              <button
                type="button"
                onClick={() => copyContact('gmail', 'prapta777@gmail.com')}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded border border-white/15 bg-black/75 px-2.5 text-[10px] font-bold uppercase text-white hover:border-[#EA4335]/70"
              >
                {copiedKey === 'gmail' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey === 'gmail' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 rounded border border-white/12 bg-black/55 px-3 py-2">
              <div className="min-w-0">
                <div className="font-mono text-[9px] uppercase tracking-wider text-[#9499A6]">Instagram</div>
                <div className="truncate font-mono text-xs font-semibold text-white">@prapt.a4</div>
              </div>
              <button
                type="button"
                onClick={() => copyContact('insta', '@prapt.a4')}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded border border-white/15 bg-black/75 px-2.5 text-[10px] font-bold uppercase text-white hover:border-[#E1306C]/70"
              >
                {copiedKey === 'insta' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey === 'insta' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </section>

          {/* Stylized Calligraphic Owner Signature */}
          <div className="flex flex-col items-center justify-center rounded-lg border border-[#C9A25B]/35 bg-black/55 px-4 py-4 text-center">
            <span className="font-mono text-[9px] uppercase tracking-[0.24em] text-[#9499A6]">
              {isBn ? 'মালিকের স্বাক্ষর' : 'Owner Signature'}
            </span>
            <div
              className="mt-1 select-none bg-[linear-gradient(120deg,#F7E2AA_0%,#D4A44C_45%,#FFF3CE_70%,#C81E2B_100%)] bg-clip-text text-[46px] leading-none text-transparent drop-shadow-[0_2px_14px_rgba(201,162,91,0.35)]"
              style={{ fontFamily: "'Great Vibes', cursive" }}
            >
              Prapta
            </div>
            <div
              aria-hidden="true"
              className="mt-1 h-[1.5px] w-36 bg-gradient-to-r from-transparent via-[#C9A25B]/80 to-transparent"
            />
            <span className="mt-1.5 font-mono text-[9.5px] tracking-[0.18em] uppercase text-[#C9A25B]">
              Prapta Chakma · Bangladesh
            </span>
          </div>
        </div>
      )}

      {/* Compact Signature Footer */}
      {tab !== 'CREATOR' && (
        <section className="dn-game-card-brass flex items-center justify-between gap-3 p-3.5">
          <div className="min-w-0">
            <div className="font-mono text-[9px] font-bold tracking-[0.16em] uppercase text-[#E7C988]">
              {isBn ? 'নির্মাতা' : 'Created By'}
            </div>
            <div className="truncate font-display text-lg font-bold text-white">
              Prapta Chakma
            </div>
            <div className="font-mono text-[9.5px] text-[#B8BEC9]">From Bangladesh</div>
          </div>
          <div
            className="shrink-0 select-none bg-[linear-gradient(120deg,#F7E2AA_0%,#D4A44C_55%,#FFF3CE_100%)] bg-clip-text text-[32px] leading-none text-transparent"
            style={{ fontFamily: "'Great Vibes', cursive" }}
          >
            Prapta
          </div>
        </section>
      )}

      {/* Inspect Full Character Dossier */}
      <button
        type="button"
        onClick={onOpenRoles}
        className="dn-btn-crimson inline-flex h-11 w-full items-center justify-center gap-2 text-xs font-bold tracking-wider uppercase text-white"
      >
        <BookOpen className="h-4 w-4" />
        {isBn ? '১০টি রোল ও ক্লু দেখো' : 'Inspect All 10 Roles & Clues'}
      </button>
    </div>
  );
}
