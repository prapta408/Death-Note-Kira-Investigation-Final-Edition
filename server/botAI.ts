import { ROLE_DEFINITIONS } from '../shared/protocol.ts';
import type { ServerPlayer, ServerRoom } from './gameEngine.ts';

export interface BotKnowledge {
  knownKiraIds: string[];
  knownLTeamIds: string[];
  knownTeammateIds: string[];
  pairSuspectIds: string[];
  unknownIds: string[];
  knownLId: string | null;
}

function getAliveOthers(room: ServerRoom, bot: ServerPlayer): ServerPlayer[] {
  return room.playerOrder
    .map((id) => room.players.get(id))
    .filter((p): p is ServerPlayer => Boolean(p && p.id !== bot.id && !p.eliminatedPublicly && p.alive));
}

export function buildBotKnowledge(room: ServerRoom, bot: ServerPlayer): BotKnowledge {
  const aliveOthers = getAliveOthers(room, bot);
  const aliveSet = new Set(aliveOthers.map((p) => p.id));

  const kiraSet = new Set<string>();
  const lTeamSet = new Set<string>();
  const suspectSet = new Set<string>();
  let knownLId: string | null = null;

  // 1) Confirmed knowledge from abilities & alerts
  for (const [pid, role] of bot.botKnownRoles.entries()) {
    if (!aliveSet.has(pid)) continue;
    const def = ROLE_DEFINITIONS[role];
    if (role === 'L') knownLId = pid;
    if (def.team === 'KIRA') kiraSet.add(pid);
    else lTeamSet.add(pid);
  }

  // 2) Known not Kira (from Suspicion checks)
  for (const pid of bot.botKnownNotKira) {
    if (aliveSet.has(pid)) lTeamSet.add(pid);
  }

  // 3) Starting clues (CONFIRMED, PAIR, GROUP, ALERT)
  for (const clue of bot.clues) {
    if (clue.kind === 'CONFIRMED' && clue.playerIds.length === 1) {
      const pid = clue.playerIds[0];
      if (!aliveSet.has(pid)) continue;
      const label = (clue.roleLabel ?? '').toLowerCase();
      if (label === 'l') knownLId = pid;
      if (label.includes('light') || label.includes('misa') || label.includes('fake kira')) {
        kiraSet.add(pid);
      } else if (label) {
        lTeamSet.add(pid);
      }
    } else if (clue.kind === 'ALERT') {
      for (const pid of clue.playerIds) {
        if (aliveSet.has(pid)) kiraSet.add(pid);
      }
    } else if (clue.kind === 'MYSTERY') {
      // Unlabeled identity lead (e.g., Fake Kira or Lind L. Tailor) — do NOT assume team affiliation.
      for (const pid of clue.playerIds) {
        if (!aliveSet.has(pid)) continue;
        if (!lTeamSet.has(pid) && !kiraSet.has(pid)) {
          suspectSet.add(pid);
        }
      }
    } else if (clue.kind === 'PAIR' || clue.kind === 'GROUP') {
      for (const pid of clue.playerIds) {
        if (!aliveSet.has(pid)) continue;
        if (!lTeamSet.has(pid) && !kiraSet.has(pid)) {
          suspectSet.add(pid);
        }
      }
    }
  }

  // 4) High-confidence relayed intel from teammates (e.g. Naomi -> Matsuda -> Watari -> L)
  for (const intel of bot.botRelayedIntel ?? []) {
    if (!aliveSet.has(intel.targetId)) continue;
    if (intel.teamClaim === 'KIRA' && intel.confidence === 'CONFIRMED') {
      kiraSet.add(intel.targetId);
    } else if (intel.teamClaim === 'KIRA') {
      if (!lTeamSet.has(intel.targetId)) suspectSet.add(intel.targetId);
    } else if (intel.teamClaim === 'L' && intel.roleClaim === 'L' && bot.team === 'KIRA') {
      knownLId = intel.targetId;
    }
  }

  // NOTE: Misa has NO automatic knowledge of Fake Kira.
  // She can only identify Fake Kira if she inspects them with Shinigami Eyes.

  const knownTeammateIds =
    bot.team === 'KIRA' ? [...kiraSet] : [...lTeamSet];

  const unknownIds = aliveOthers
    .map((p) => p.id)
    .filter((id) => !kiraSet.has(id) && !lTeamSet.has(id));

  return {
    knownKiraIds: [...kiraSet],
    knownLTeamIds: [...lTeamSet],
    knownTeammateIds,
    pairSuspectIds: [...suspectSet],
    unknownIds,
    knownLId,
  };
}

function getBotRoleName(bot: ServerPlayer): string {
  return bot.role ? ROLE_DEFINITIONS[bot.role].displayName : 'Task Force';
}

function pickName(room: ServerRoom, id: string | undefined): string {
  if (!id) return 'someone';
  return room.players.get(id)?.name ?? 'someone';
}

function pickRandom<T>(arr: T[], randomInt: (max: number) => number): T | null {
  if (arr.length === 0) return null;
  return arr[randomInt(arr.length)] ?? arr[0] ?? null;
}

/** Light Yagami bot picks L or high-value investigators, never teammates. */
export function pickBotDeathNoteTarget(
  room: ServerRoom,
  bot: ServerPlayer,
  randomInt: (max: number) => number,
): ServerPlayer | null {
  const candidates = getAliveOthers(room, bot).filter((p) => p.team !== 'KIRA');
  if (candidates.length === 0) return null;

  const kb = buildBotKnowledge(room, bot);
  if (kb.knownLId) {
    const lTarget = candidates.find((c) => c.id === kb.knownLId);
    if (lTarget) return lTarget;
  }

  const confirmedTaskForce = candidates.filter((c) => kb.knownLTeamIds.includes(c.id));
  if (confirmedTaskForce.length > 0 && randomInt(100) < 55) {
    return pickRandom(confirmedTaskForce, randomInt);
  }

  return pickRandom(candidates, randomInt);
}

/**
 * Average Mode investigation targeting:
 * - L checks a lead suspect only ~45% of the time and otherwise checks an unknown player.
 * - Misa checks non-Team-Kira unknowns to hunt for L or Task Force roles.
 */
export function pickBotInvestigationTarget(
  room: ServerRoom,
  bot: ServerPlayer,
  randomInt: (max: number) => number,
): ServerPlayer | null {
  const usedIds = new Set(
    bot.role === 'L'
      ? (bot.suspicionUsedTargetIds ?? [])
      : (bot.shinigamiEyesUsedTargetIds ?? []),
  );
  const canCheck = (p: ServerPlayer | undefined): p is ServerPlayer =>
    Boolean(p && p.alive && !p.eliminatedPublicly && p.id !== bot.id && !usedIds.has(p.id));

  const kb = buildBotKnowledge(room, bot);
  const suspectTargets = kb.pairSuspectIds
    .map((id) => room.players.get(id))
    .filter(canCheck);
  const unknowns = kb.unknownIds
    .map((id) => room.players.get(id))
    .filter(canCheck);

  if (bot.role === 'L') {
    if (suspectTargets.length > 0 && randomInt(100) < 45) {
      return pickRandom(suspectTargets, randomInt);
    }
    if (unknowns.length > 0) {
      return pickRandom(unknowns, randomInt);
    }
    return pickRandom(suspectTargets, randomInt);
  }

  if (unknowns.length > 0) {
    return pickRandom(unknowns, randomInt);
  }
  const lLeads = kb.knownLTeamIds
    .map((id) => room.players.get(id))
    .filter(canCheck);
  if (lLeads.length > 0) {
    return pickRandom(lLeads, randomInt);
  }
  const fallback = getAliveOthers(room, bot).filter(canCheck);
  return pickRandom(fallback, randomInt);
}

/** Clue-based voting: prioritizes confirmed Kira intel from clues or relayed teammates. */
export function pickBotVoteTarget(
  room: ServerRoom,
  bot: ServerPlayer,
  randomInt: (max: number) => number,
): string {
  const candidates = room.playerOrder
    .map((id) => room.players.get(id))
    .filter((p): p is ServerPlayer => Boolean(p && !p.eliminatedPublicly && p.id !== bot.id));
  if (candidates.length === 0) return 'SKIP';

  const kb = buildBotKnowledge(room, bot);

  if (bot.team === 'L') {
    if (kb.knownKiraIds.length > 0) {
      const hitChance = bot.role === 'L' ? 88 : 92;
      if (randomInt(100) < hitChance) {
        return pickRandom(kb.knownKiraIds, randomInt) ?? 'SKIP';
      }
    }
    const suspects = kb.pairSuspectIds.filter((id) => candidates.some((c) => c.id === id));
    if (suspects.length > 0 && randomInt(100) < 65) {
      return pickRandom(suspects, randomInt) ?? 'SKIP';
    }
    const safePool = candidates.filter((c) => !kb.knownLTeamIds.includes(c.id));
    if (safePool.length > 0 && randomInt(100) < 55) {
      return pickRandom(safePool, randomInt)?.id ?? 'SKIP';
    }
    return randomInt(100) < 40 ? 'SKIP' : pickRandom(candidates, randomInt)?.id ?? 'SKIP';
  }

  const nonKira = candidates.filter(
    (c) => !kb.knownKiraIds.includes(c.id) && (bot.role === 'LIGHT_YAGAMI' ? c.team !== 'KIRA' : true),
  );
  if (kb.knownLId && nonKira.some((c) => c.id === kb.knownLId)) {
    return kb.knownLId;
  }
  const targets = nonKira.length > 0 ? nonKira : candidates;
  if (randomInt(100) < 28) return 'SKIP';
  return pickRandom(targets, randomInt)?.id ?? 'SKIP';
}

export interface DmRelayAction {
  recipientId: string;
  text: string;
  targetId: string;
  targetName: string;
  teamClaim: 'KIRA' | 'L';
  roleClaim?: 'LIGHT_YAGAMI' | 'KIRA_TEAM' | 'L';
  confidence: 'CONFIRMED' | 'REPORTED';
  sourceName: string;
}

export interface IncomingDmAnalysis {
  replyText: string;
  relayAction: DmRelayAction | null;
  shouldTriggerLChallenge: string | null;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findMentionedPlayers(
  text: string,
  candidates: ServerPlayer[],
): ServerPlayer[] {
  const lower = text.toLowerCase();
  const matches: Array<{ player: ServerPlayer; index: number }> = [];
  for (const p of candidates) {
    if (!p.name || p.name.length < 2) continue;
    const escaped = escapeRegex(p.name.toLowerCase());
    const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
    const m = re.exec(lower);
    if (m) {
      matches.push({ player: p, index: m.index });
    } else if (lower.includes(p.name.toLowerCase()) && p.name.length >= 4) {
      matches.push({ player: p, index: lower.indexOf(p.name.toLowerCase()) });
    }
  }
  return matches.sort((a, b) => a.index - b.index).map((m) => m.player);
}

function getLatestKiraIntelFromThread(
  room: ServerRoom,
  bot: ServerPlayer,
  sender: ServerPlayer,
): { target: ServerPlayer; roleClaim: 'LIGHT_YAGAMI' | 'KIRA_TEAM'; confidence: 'CONFIRMED' | 'REPORTED'; sourceName: string } | null {
  const aliveOthers = getAliveOthers(room, bot).filter((p) => p.id !== sender.id);
  const aliveSet = new Set(aliveOthers.map((p) => p.id));

  // First check bot's saved relayed intel memory (newest first)
  for (let i = (bot.botRelayedIntel?.length ?? 0) - 1; i >= 0; i--) {
    const entry = bot.botRelayedIntel[i];
    if (entry.teamClaim === 'KIRA' && aliveSet.has(entry.targetId)) {
      const target = room.players.get(entry.targetId);
      if (target) {
        return {
          target,
          roleClaim: entry.roleClaim === 'LIGHT_YAGAMI' ? 'LIGHT_YAGAMI' : 'KIRA_TEAM',
          confidence: entry.confidence,
          sourceName: entry.sourceName,
        };
      }
    }
  }

  // Fallback: inspect recent DM history between sender and bot
  const thread = room.dmMessages
    .filter(
      (m) =>
        (m.senderId === sender.id && m.recipientId === bot.id) ||
        (m.senderId === bot.id && m.recipientId === sender.id),
    )
    .slice(-10)
    .reverse();

  const kiraSignal = /\b(kira|light|killer|death note|misa|fake kira|real kira|confirmed|arrest|challenge|execute|eliminate)\b/i;
  for (const m of thread) {
    const mentioned = findMentionedPlayers(m.text, aliveOthers);
    if (mentioned.length > 0 && kiraSignal.test(m.text)) {
      const target = mentioned[0];
      const isStrong = /\b(real kira|confirmed|definitely|100%|is kira|is light|found kira|identity|alert|killed raye)\b/i.test(
        m.text,
      );
      return {
        target,
        roleClaim: /\b(real kira|light|death note|is kira|found kira|killed raye)\b/i.test(m.text)
          ? 'LIGHT_YAGAMI'
          : 'KIRA_TEAM',
        confidence: isStrong || m.senderId === sender.id ? 'CONFIRMED' : 'REPORTED',
        sourceName: sender.name,
      };
    }
  }

  return null;
}

function upsertBotIntel(
  bot: ServerPlayer,
  entry: {
    targetId: string;
    targetName: string;
    teamClaim: 'KIRA' | 'L';
    roleClaim?: 'LIGHT_YAGAMI' | 'KIRA_TEAM' | 'L';
    sourceId: string;
    sourceName: string;
    confidence: 'CONFIRMED' | 'REPORTED';
    round: number;
  },
) {
  if (!bot.botRelayedIntel) bot.botRelayedIntel = [];
  const existing = bot.botRelayedIntel.find(
    (e) => e.targetId === entry.targetId && e.teamClaim === entry.teamClaim,
  );
  if (existing) {
    if (entry.confidence === 'CONFIRMED') existing.confidence = 'CONFIRMED';
    if (entry.roleClaim) existing.roleClaim = entry.roleClaim;
    existing.sourceName = entry.sourceName;
    existing.round = entry.round;
    return existing;
  }
  const created = {
    ...entry,
    relayedToIds: [] as string[],
  };
  bot.botRelayedIntel.push(created);
  if (bot.botRelayedIntel.length > 20) {
    bot.botRelayedIntel = bot.botRelayedIntel.slice(-20);
  }
  return created;
}

function findRelayRecipientForTeamL(
  room: ServerRoom,
  bot: ServerPlayer,
  excludeIds: Set<string>,
  allowEmergencyWatariBridge: boolean,
): { player: ServerPlayer; kind: 'L' | 'WATARI' | 'ALLY' } | null {
  const kb = buildBotKnowledge(room, bot);
  const alive = (id: string | null | undefined) => {
    if (!id || excludeIds.has(id) || id === bot.id) return null;
    const p = room.players.get(id);
    return p && p.alive && !p.eliminatedPublicly ? p : null;
  };

  // 1) If bot already knows L (e.g. Watari), report straight to L
  const knownL = alive(kb.knownLId);
  if (knownL) return { player: knownL, kind: 'L' };

  // 2) If bot knows Watari via clues, contact Watari
  for (const [pid, role] of bot.botKnownRoles.entries()) {
    if (role === 'WATARI') {
      const w = alive(pid);
      if (w) return { player: w, kind: 'WATARI' };
    }
  }

  // 3) Emergency Task Force relay bridge: when a confirmed Team L ally (like Naomi via Matsuda)
  // passes urgent Kira identity intel and explicitly tells the bot to contact Watari/L,
  // allow routing through Watari so the chain Naomi -> Matsuda -> Watari -> L executes seamlessly!
  if (allowEmergencyWatariBridge) {
    const actualWatari = room.playerOrder
      .map((id) => room.players.get(id))
      .find((p) => p && p.role === 'WATARI' && p.alive && !p.eliminatedPublicly && p.id !== bot.id && !excludeIds.has(p.id));
    if (actualWatari) {
      return { player: actualWatari, kind: 'WATARI' };
    }
    const actualL = room.playerOrder
      .map((id) => room.players.get(id))
      .find((p) => p && p.role === 'L' && p.alive && !p.eliminatedPublicly && p.id !== bot.id && !excludeIds.has(p.id));
    if (actualL) {
      return { player: actualL, kind: 'L' };
    }
  }

  // 4) Otherwise forward to the strongest known alive Team L ally
  for (const tid of kb.knownLTeamIds) {
    const ally = alive(tid);
    if (ally) return { player: ally, kind: 'ALLY' };
  }

  return null;
}

/**
 * Smart DM processor called when any message arrives at an alive bot:
 * - Saves confirmed/reported Kira or L identity claims into bot memory
 * - Produces a direct, specific, human-like response referencing the exact player name & request
 * - Schedules an actual DM relay along the Task Force chain (e.g. Naomi -> Matsuda -> Watari -> L)
 * - Flags L bot to execute Direct Challenge promptly when confirmed Kira intel arrives
 */
export function analyzeIncomingDmAndRelay(
  room: ServerRoom,
  bot: ServerPlayer,
  sender: ServerPlayer,
  incomingText: string,
  randomInt: (max: number) => number,
): IncomingDmAnalysis {
  const lower = incomingText.toLowerCase();
  const kb = buildBotKnowledge(room, bot);
  const myRole = getBotRoleName(bot);
  const isConfirmedTeammate = kb.knownTeammateIds.includes(sender.id);
  const aliveOthers = getAliveOthers(room, bot).filter((p) => p.id !== sender.id);

  const wantsRelayToL =
    /\b(tell|inform|contact|message|dm|call|report|pass|send|forward|alert|notify|let)\b.{0,28}\b(l|watari|info|information|him|her|them|it|this|that|team|chief|head)\b/i.test(
      incomingText,
    ) ||
    /\b(tell l|tell watari|contact watari|contact l|report to l|send to l|pass to l|inform l)\b/i.test(
      incomingText,
    );

  const claimsKira = /\b(is kira|is real kira|real kira|the kira|is light|light yagami|found kira|confirmed kira|kira is|death note|killed raye|killer is|fake kira|misa|is bad|enemy|team kira)\b/i.test(
    incomingText,
  );
  const claimsLightExact = /\b(is real kira|real kira|is light|light yagami|confirmed kira|found kira|killed raye|death note|kira identity|is the kira)\b/i.test(
    incomingText,
  );
  const claimsL = /\b(is l|real l|the real l|l is|found l|confirmed l)\b/i.test(incomingText);
  const asksChallengeOrArrest = /\b(challenge|direct challenge|arrest|catch|detain|strike|kill|eliminate|vote)\b/i.test(
    incomingText,
  );
  const asksCheck = /\b(check|inspect|suspicion|scan|eyes|verify|investigate)\b/i.test(incomingText);

  const mentionedList = findMentionedPlayers(incomingText, aliveOthers);
  const primaryMention = mentionedList[0] ?? null;

  // --- CASE A: TEAM L RELAY / CONFIRMED KIRA INTEL ---
  if (bot.team === 'L') {
    const trustedSender =
      isConfirmedTeammate ||
      sender.role === 'NAOMI_MISORA' ||
      sender.role === 'WATARI' ||
      sender.role === 'TOUTA_MATSUDA' ||
      sender.role === 'RAYE_PENBER' ||
      sender.role === 'SOICHIRO_YAGAMI' ||
      sender.role === 'LIND_L_TAILOR';

    const originalSourceMatch = incomingText.match(/\b(?:from|via)\s+([A-Za-z0-9_]+)\b/i);
    const originalSourceName = originalSourceMatch?.[1] ?? sender.name;

    // 1) If message explicitly names someone as Kira (e.g., "Makima is real Kira")
    if (primaryMention && (claimsKira || (asksChallengeOrArrest && !/\b(don't|dont|not)\b/i.test(lower)))) {
      const confidence: 'CONFIRMED' | 'REPORTED' =
        trustedSender && (claimsKira || claimsLightExact) ? 'CONFIRMED' : 'REPORTED';
      const intel = upsertBotIntel(bot, {
        targetId: primaryMention.id,
        targetName: primaryMention.name,
        teamClaim: 'KIRA',
        roleClaim: claimsLightExact ? 'LIGHT_YAGAMI' : 'KIRA_TEAM',
        sourceId: sender.id,
        sourceName: originalSourceName,
        confidence,
        round: room.round,
      });

      // If this bot IS L: respond directly and trigger Direct Challenge promptly when confirmed!
      if (bot.role === 'L') {
        if (confidence === 'CONFIRMED' && bot.directChallengeRemaining > 0) {
          bot.botKnownRoles.set(
            primaryMention.id,
            claimsLightExact ? 'LIGHT_YAGAMI' : primaryMention.role === 'FAKE_KIRA' ? 'FAKE_KIRA' : 'LIGHT_YAGAMI',
          );
          return {
            replyText: `Received, ${sender.name}. Locking onto ${primaryMention.name} as Kira — I'm issuing a Direct Challenge right now to arrest them.`,
            relayAction: null,
            shouldTriggerLChallenge: primaryMention.id,
          };
        }
        return {
          replyText: `Got ${primaryMention.name} on my radar, ${sender.name}. I'll verify and move with a Direct Challenge the moment it checks out.`,
          relayAction: null,
          shouldTriggerLChallenge: confidence === 'CONFIRMED' ? primaryMention.id : null,
        };
      }

      // If bot is Watari / Matsuda / Task Force teammate: relay straight up the chain!
      const exclude = new Set([sender.id, primaryMention.id, ...intel.relayedToIds]);
      const hop = findRelayRecipientForTeamL(
        room,
        bot,
        exclude,
        confidence === 'CONFIRMED' || wantsRelayToL,
      );
      if (hop) {
        intel.relayedToIds.push(hop.player.id);
        const relayText =
          hop.kind === 'L'
            ? `URGENT — ${originalSourceName} confirmed ${primaryMention.name} is real Kira. Issue a Direct Challenge and arrest ${primaryMention.name} immediately!`
            : hop.kind === 'WATARI'
              ? `URGENT from ${originalSourceName} (relayed by ${myRole}): ${primaryMention.name} is confirmed real Kira! Contact L right now so L can arrest ${primaryMention.name} via Direct Challenge.`
              : `Heads up from ${originalSourceName}: ${primaryMention.name} is flagged as Kira. Pass this straight to Watari or L so they can arrest ${primaryMention.name}.`;
        const replyText =
          hop.kind === 'L'
            ? `Understood, ${sender.name}. Passing ${primaryMention.name}'s name straight to L right now for an immediate Direct Challenge.`
            : hop.kind === 'WATARI'
              ? `Got it, ${sender.name} (${myRole} here). I'm contacting Watari right now so L gets ${primaryMention.name}'s name and arrests them immediately.`
              : `Copy that, ${sender.name}. I'm forwarding ${primaryMention.name} to ${hop.player.name} so it reaches L fast.`;
        return {
          replyText,
          relayAction: {
            recipientId: hop.player.id,
            text: relayText,
            targetId: primaryMention.id,
            targetName: primaryMention.name,
            teamClaim: 'KIRA',
            roleClaim: claimsLightExact ? 'LIGHT_YAGAMI' : 'KIRA_TEAM',
            confidence,
            sourceName: originalSourceName,
          },
          shouldTriggerLChallenge: null,
        };
      }

      return {
        replyText: `Got it, ${sender.name} — ${primaryMention.name} is locked in my notes as Kira. I don't have Watari or L's link confirmed yet; tell me who Watari or L is and I'll pass it instantly.`,
        relayAction: null,
        shouldTriggerLChallenge: null,
      };
    }

    // 2) Player says "Tell the information to L" / "Tell Watari" without repeating the name!
    if (wantsRelayToL) {
      const remembered = getLatestKiraIntelFromThread(room, bot, sender);
      if (remembered) {
        const intel = upsertBotIntel(bot, {
          targetId: remembered.target.id,
          targetName: remembered.target.name,
          teamClaim: 'KIRA',
          roleClaim: remembered.roleClaim,
          sourceId: sender.id,
          sourceName: remembered.sourceName || sender.name,
          confidence: isConfirmedTeammate || trustedSender ? 'CONFIRMED' : remembered.confidence,
          round: room.round,
        });

        if (bot.role === 'L') {
          return {
            replyText: `I already have the message — moving on ${remembered.target.name} with a Direct Challenge now!`,
            relayAction: null,
            shouldTriggerLChallenge: bot.directChallengeRemaining > 0 ? remembered.target.id : null,
          };
        }

        const exclude = new Set([sender.id, remembered.target.id, ...intel.relayedToIds]);
        const hop = findRelayRecipientForTeamL(room, bot, exclude, true);
        if (hop) {
          intel.relayedToIds.push(hop.player.id);
          const relayText =
            hop.kind === 'L'
              ? `URGENT — ${remembered.sourceName} confirmed ${remembered.target.name} is real Kira. Issue a Direct Challenge and arrest ${remembered.target.name} immediately!`
              : `URGENT from ${remembered.sourceName} (via ${myRole}): ${remembered.target.name} is real Kira! Contact L right now so L can arrest ${remembered.target.name} with Direct Challenge.`;
          const replyText =
            hop.kind === 'L'
              ? `On it, ${sender.name}. Sending ${remembered.target.name}'s name directly to L right now!`
              : `Got it, ${sender.name} — contacting Watari immediately so L gets ${remembered.target.name}'s name and arrests them via Direct Challenge!`;
          return {
            replyText,
            relayAction: {
              recipientId: hop.player.id,
              text: relayText,
              targetId: remembered.target.id,
              targetName: remembered.target.name,
              teamClaim: 'KIRA',
              roleClaim: remembered.roleClaim,
              confidence: 'CONFIRMED',
              sourceName: remembered.sourceName || sender.name,
            },
            shouldTriggerLChallenge: null,
          };
        }
      }

      // If bot has NO suspect name in memory yet, ask directly for the exact name (no filler!)
      return {
        replyText: `Ready to pass it straight to Watari and L right now — send me the exact Kira suspect name so I can report it immediately!`,
        relayAction: null,
        shouldTriggerLChallenge: null,
      };
    }

    // 3) Check request on a specific player
    if (primaryMention && asksCheck) {
      if (bot.role === 'L') {
        return {
          replyText:
            bot.suspicionRemaining > 0
              ? `Copy — putting ${primaryMention.name} high on my Suspicion check list.`
              : `I'm out of Suspicion checks, so I'm tracking ${primaryMention.name}'s DMs and voting closely.`,
          relayAction: null,
          shouldTriggerLChallenge: null,
        };
      }
      return {
        replyText: `I can't scan roles myself (${myRole}), so I'll keep pressure on ${primaryMention.name} and flag them to L if anything lines up.`,
        relayAction: null,
        shouldTriggerLChallenge: null,
      };
    }
  }

  // --- CASE B: TEAM KIRA INTEL (e.g. Misa tells Light who L is!) ---
  if (bot.team === 'KIRA' && primaryMention && (claimsL || asksChallengeOrArrest)) {
    if (claimsL) {
      upsertBotIntel(bot, {
        targetId: primaryMention.id,
        targetName: primaryMention.name,
        teamClaim: 'L',
        roleClaim: 'L',
        sourceId: sender.id,
        sourceName: sender.name,
        confidence: isConfirmedTeammate ? 'CONFIRMED' : 'REPORTED',
        round: room.round,
      });
      if (bot.role === 'LIGHT_YAGAMI') {
        bot.botKnownRoles.set(primaryMention.id, 'L');
        return {
          replyText: `Got it — locking ${primaryMention.name} as L. Stay quiet and don't let anyone trace us together.`,
          relayAction: null,
          shouldTriggerLChallenge: null,
        };
      }
      return {
        replyText: `Understood — keeping eyes on ${primaryMention.name} as L. I'll push suspicion away from us.`,
        relayAction: null,
        shouldTriggerLChallenge: null,
      };
    }
  }

  return {
    replyText: generateBotReplyMessage(room, bot, sender, incomingText, randomInt),
    relayAction: null,
    shouldTriggerLChallenge: null,
  };
}

/**
 * Natural, deduction-focused DM outreach:
 * Allows hinting, subtle role discussion, bluffing, and strategic probing.
 * Direct role cards stay private on the server.
 */
export function generateBotDmMessage(
  room: ServerRoom,
  bot: ServerPlayer,
  peer: ServerPlayer,
  randomInt: (max: number) => number,
): string {
  const kb = buildBotKnowledge(room, bot);
  const myRole = getBotRoleName(bot);
  const isConfirmedTeammate = kb.knownTeammateIds.includes(peer.id);

  // 1) Confirmed teammate: share useful intel & hint/coordinate openly
  if (isConfirmedTeammate) {
    if (bot.team === 'L' && kb.knownKiraIds.length > 0 && kb.knownKiraIds[0] !== peer.id) {
      const kName = pickName(room, kb.knownKiraIds[0]);
      return `I'm ${myRole} — verified ally. My lead points straight at ${kName}. Should we report them to L right now?`;
    }
    if (bot.team === 'L' && kb.pairSuspectIds.length > 0) {
      const sNames = kb.pairSuspectIds
        .slice(0, 2)
        .map((id) => pickName(room, id))
        .filter((n) => n !== peer.name);
      if (sNames.length > 0) {
        return `Between us (I'm ${myRole}), my clue puts doubt on ${sNames.join(' or ')}. Anything tying them together on your side?`;
      }
    }
    if (bot.team === 'KIRA') {
      const nonKira = getAliveOthers(room, bot).filter((p) => p.team !== 'KIRA' && p.id !== peer.id);
      const target = pickRandom(nonKira, randomInt)?.name;
      return target
        ? `Keep this low — I'm ${myRole}. ${target} looks dangerous, any read on who L is?`
        : `I'm ${myRole}. Stay cautious and compare who seems too confident in chat.`;
    }
    return `Confirmed ally (${myRole}). If you get Kira's name or a strong alert, send it here and I'll act on it right away.`;
  }

  // 2) Unknown peer: natural hinting, deduction questions, or gentle bluffing
  if (bot.team === 'L') {
    if (kb.pairSuspectIds.length > 0) {
      const suspect = pickName(room, pickRandom(kb.pairSuspectIds, randomInt) ?? undefined);
      if (suspect !== peer.name) {
        const prompts = [
          `I'm leaning Task Force myself — what's your honest read on ${suspect}?`,
          `My starting lead overlaps with ${suspect}. Do you trust them or keep them on watch?`,
        ];
        return pickRandom(prompts, randomInt) ?? prompts[0];
      }
    }
    if (kb.knownKiraIds.length > 0 && kb.knownKiraIds[0] !== peer.id) {
      const kName = pickName(room, kb.knownKiraIds[0]);
      return `I have a strong reason to doubt ${kName}, though I'm testing reactions first. What do you think of them?`;
    }
    const questions = [
      `I don't hold a killing role — just trying to connect clues. Anyone acting oddly defensive to you?`,
      `Are you playing investigator side? Even a hint about your clue helps narrow things down.`,
      `Who's your top safe pick vs top suspect right now?`,
    ];
    return pickRandom(questions, randomInt) ?? questions[0];
  }

  // Team Kira bluffs naturally as Task Force and fishes for hints
  const kiraBluffs = [
    `Feels like I'm working off a partial Task Force lead — who are you leaning toward clearing?`,
    `I'm trying to figure out who's actually backing L here. Any name that feels trustworthy to you?`,
    `Not showing my full hand yet, just checking who's got real evidence vs bluffing. Who stands out?`,
  ];
  return pickRandom(kiraBluffs, randomInt) ?? kiraBluffs[0];
}

/**
 * Natural interactive reply: supports role hinting, strategic bluffing,
 * suspicion discussions, and logical deduction without lazy filler questions.
 */
export function generateBotReplyMessage(
  room: ServerRoom,
  bot: ServerPlayer,
  sender: ServerPlayer,
  incomingText: string,
  randomInt: (max: number) => number,
): string {
  const lower = incomingText.toLowerCase();
  const kb = buildBotKnowledge(room, bot);
  const myRole = getBotRoleName(bot);
  const isConfirmedTeammate = kb.knownTeammateIds.includes(sender.id);

  const asksSus = /\b(who|kira|sus|suspect|doubt|killer|vote|target|light|misa|fake)\b/.test(lower);
  const asksInfo = /\b(info|clue|hint|lead|intel|know|confirm|verify|safe|clean|proof|trust)\b/.test(lower);
  const asksRoleOrTeam = /\b(role|team|teammate|ally|side|task force|what are you|are you)\b/.test(lower);

  const mentioned = getAliveOthers(room, bot).find(
    (p) => p.id !== sender.id && p.name.length >= 2 && lower.includes(p.name.toLowerCase()),
  );

  // 1) Specific player verification / opinion
  if (mentioned) {
    if (kb.knownKiraIds.includes(mentioned.id) && bot.team === 'L') {
      return `My evidence flags ${mentioned.name} as Team Kira. Let's push this straight to L for an arrest.`;
    }
    if (kb.knownLTeamIds.includes(mentioned.id)) {
      return bot.team === 'L'
        ? `I trust ${mentioned.name} — nothing in my clue puts them on Kira's side.`
        : `Hard to say on ${mentioned.name}, they feel pretty clean so far. You got something on them?`;
    }
    if (kb.pairSuspectIds.includes(mentioned.id) && bot.team === 'L') {
      return `${mentioned.name} shows up in my suspect clue. I'm watching their votes and DMs closely.`;
    }
    const unsure = [
      `Haven't pinned down ${mentioned.name} yet — tell me what you saw on them so we can act.`,
      `${mentioned.name} is still unconfirmed on my side. If you have proof, send it and I'll back you.`,
    ];
    return pickRandom(unsure, randomInt) ?? unsure[0];
  }

  // 2) Role / team discussion — allow natural hinting & bluffing!
  if (asksRoleOrTeam) {
    if (isConfirmedTeammate) {
      if (bot.team === 'L' && kb.knownKiraIds.length > 0) {
        return `Since we're linked — I'm ${myRole}. ${pickName(room, kb.knownKiraIds[0])} is our main Kira lead.`;
      }
      return `I'm ${myRole}, verified on your side. Share any alert or Kira name immediately and I'll relay it.`;
    }
    if (bot.team === 'L') {
      const lHints = [
        `I'm Task Force — keeping my exact role quiet so Kira doesn't snipe me, just tracking real leads.`,
        `I'm working to protect L and catch Kira. What lead are you holding?`,
      ];
      return pickRandom(lHints, randomInt) ?? lHints[0];
    }
    const kiraBluffs = [
      `I'm Task Force — no fancy power, just trying to piece together the pairs without getting framed.`,
      `Keeping my exact role quiet so Kira can't snipe me, definitely leaning Team L.`,
    ];
    return pickRandom(kiraBluffs, randomInt) ?? kiraBluffs[0];
  }

  // 3) Info / suspect inquiry
  if (asksSus || asksInfo) {
    if (bot.team === 'L') {
      if (kb.knownKiraIds.length > 0 && kb.knownKiraIds[0] !== sender.id) {
        const suspect = pickName(room, kb.knownKiraIds[0]);
        return isConfirmedTeammate
          ? `My confirmed lead flags ${suspect}. We need to get this to L and arrest them.`
          : `I'm strongly doubting ${suspect} right now — keeping pressure on them.`;
      }
      if (kb.pairSuspectIds.length > 0) {
        const sNames = kb.pairSuspectIds
          .slice(0, 2)
          .map((id) => pickName(room, id))
          .filter((n) => n !== sender.name);
        if (sNames.length > 0) {
          return `My clue ties suspicion to ${sNames.join(' or ')}. One of them is bluffing.`;
        }
      }
      return `No confirmed Kira name yet on my side — I'm checking voting patterns and watching who deflects.`;
    }

    const nonKira = getAliveOthers(room, bot).filter((p) => p.team !== 'KIRA' && p.id !== sender.id);
    const target = pickRandom(nonKira, randomInt)?.name;
    return target
      ? `Something about ${target} feels off to me — maybe pushing too hard or too quiet. Agree?`
      : `Still comparing stories. Who feels most dangerous to you?`;
  }

  // 4) Actionable acknowledgement (no lazy "drop a name" filler when teammate speaks urgently!)
  if (isConfirmedTeammate) {
    if (bot.team === 'L' && kb.knownKiraIds.length > 0) {
      return `Understood (${myRole}). Our strongest lead is still ${pickName(room, kb.knownKiraIds[0])} — ready to move whenever you confirm.`;
    }
    if (bot.team === 'L' && kb.pairSuspectIds.length > 0) {
      return `Copy that (${myRole}). Still watching ${pickName(room, kb.pairSuspectIds[0])} closely — send me any confirmed alert right away.`;
    }
    return `Copy that (${myRole}). I'm standing by — send me any confirmed name and I'll pass it straight up the chain.`;
  }
  return `Noted — I'm comparing notes across the room. Share any concrete clue or suspect name when you're ready.`;
}

/** Focused public Voting Round message — shares natural suspicion, hints, or bluffs. */
export function generateBotPublicMessage(
  room: ServerRoom,
  bot: ServerPlayer,
  randomInt: (max: number) => number,
): string | null {
  const kb = buildBotKnowledge(room, bot);

  if (bot.team === 'L' && kb.knownKiraIds.length > 0) {
    const kName = pickName(room, kb.knownKiraIds[0]);
    return `Confirmed lead points at ${kName}. We should vote to arrest them now.`;
  }
  if (bot.team === 'L' && kb.pairSuspectIds.length > 0) {
    const sName = pickName(room, pickRandom(kb.pairSuspectIds, randomInt) ?? undefined);
    return `Can anyone vouch for ${sName}? They're tied to my suspect clue.`;
  }
  if (bot.team === 'KIRA') {
    const decoyPool = getAliveOthers(room, bot).filter((p) => !kb.knownKiraIds.includes(p.id) && (bot.role === 'LIGHT_YAGAMI' ? p.team !== 'KIRA' : true));
    const decoy = pickRandom(decoyPool, randomInt)?.name;
    if (decoy) {
      return `Not totally buying ${decoy}'s story yet — anyone actually clear them?`;
    }
  }
  return null;
}
