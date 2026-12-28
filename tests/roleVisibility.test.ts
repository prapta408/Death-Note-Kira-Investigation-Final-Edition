import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assignRolesAntiRepeat,
  castDeathNote,
  castVote,
  createServerPlayer,
  createServerRoom,
  findPlayerByRole,
  getRoleRoster,
  markKiraVictoryEditDone,
  resolvePendingDeathNote,
  resolveVoting,
  returnToLobby,
  sendDirectMessage,
  sendPublicChat,
  serializeRoomForPlayer,
  startGame,
  tickRoom,
  transitionToNextInvestigation,
  transitionToVoting,
  useDirectChallenge,
  useShinigamiEyes,
  useSuspicion,
  type ServerRoom,
} from '../server/gameEngine.ts';
import {
  analyzeIncomingDmAndRelay,
  buildBotKnowledge,
  generateBotReplyMessage,
} from '../server/botAI.ts';
import { AccountService } from '../server/accountService.ts';
import { AdminConsoleService } from '../server/adminConsole.ts';
import { ProfileService } from '../server/profileService.ts';
import { RoomManager } from '../server/roomManager.ts';
import {
  CUSTOM_RANKS,
  STARS_PER_TIER,
  computeRankFromStars,
  getIqAvatarForScore,
} from '../shared/profileRank.ts';
import {
  DEATH_NOTE_COUNTDOWN_SECONDS,
  KIRA_VICTORY_AUTO_LOBBY_TIMEOUT_MS,
  KIRA_VICTORY_PEER_GRACE_MS,
  extractRoomCode,
  type RoleId,
} from '../shared/protocol.ts';

function setupTenPlayerMatch() {
  let clock = 1_000_000;
  const now = () => clock;
  const advanceMs = (ms: number) => {
    clock += ms;
  };
  const room: ServerRoom = createServerRoom({
    code: 'TEST10',
    settings: {
      name: 'Canonical 10P Test',
      maxPlayers: 10,
      investigationSeconds: 180,
      votingSeconds: 90,
      hasPassword: false,
    },
    now: clock,
  });

  const names = [
    'Akira',
    'Haruka',
    'Ren',
    'Sora',
    'Yuki',
    'Kaito',
    'Mina',
    'Daiki',
    'Emi',
    'Taro',
  ];

  const roster: RoleId[] = [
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

  names.forEach((name, idx) => {
    const id = `p${idx}`;
    room.players.set(id, createServerPlayer(id, name, { isHost: idx === 0 }));
    room.playerOrder.push(id);
  });

  const started = startGame(room, { now, randomInt: () => 0 }, roster);
  assert.equal(started.ok, true);

  return { room, now, advanceMs };
}

test('10-player official script role distribution and strict starting clues', () => {
  const roster = getRoleRoster(10);
  assert.equal(roster.length, 10);
  assert.equal(new Set(roster).size, 10);

  const { room } = setupTenPlayerMatch();
  const byRole = (r: RoleId) => findPlayerByRole(room, r)!;

  const light = byRole('LIGHT_YAGAMI');
  const misa = byRole('MISA_AMANE');
  const fakeKira = byRole('FAKE_KIRA');
  const L = byRole('L');
  const watari = byRole('WATARI');
  const soichiro = byRole('SOICHIRO_YAGAMI');
  const raye = byRole('RAYE_PENBER');
  const naomi = byRole('NAOMI_MISORA');
  const matsuda = byRole('TOUTA_MATSUDA');
  const tailor = byRole('LIND_L_TAILOR');

  // 1. L -> identifies Watari + 3 Suspicion / 2 Direct Challenge
  assert.deepEqual(L.clues.map((c) => c.playerNames[0]), [watari.name]);
  assert.equal(L.clues[0].kind, 'CONFIRMED');
  assert.equal(L.suspicionRemaining, 3);
  assert.equal(L.directChallengeRemaining, 2);

  // 2. Watari -> identifies L (no abilities)
  assert.equal(watari.clues.length, 1);
  assert.equal(watari.clues[0].kind, 'CONFIRMED');
  assert.equal(watari.clues[0].playerNames[0], L.name);

  // 3. Soichiro -> identifies Matsuda (no abilities)
  assert.equal(soichiro.clues.length, 1);
  assert.equal(soichiro.clues[0].kind, 'CONFIRMED');
  assert.equal(soichiro.clues[0].playerNames[0], matsuda.name);

  // 4. Matsuda -> identifies Soichiro (no abilities)
  assert.equal(matsuda.clues.length, 1);
  assert.equal(matsuda.clues[0].kind, 'CONFIRMED');
  assert.equal(matsuda.clues[0].playerNames[0], soichiro.name);

  // 5. Naomi Misora -> identifies Light Yagami (Kira)
  assert.equal(naomi.clues.length, 1);
  assert.equal(naomi.clues[0].kind, 'CONFIRMED');
  assert.equal(naomi.clues[0].playerNames[0], light.name);

  // 6. Raye Penber -> identifies Misa Amane (2nd Kira)
  assert.equal(raye.clues.length, 1);
  assert.equal(raye.clues[0].kind, 'CONFIRMED');
  assert.equal(raye.clues[0].playerNames[0], misa.name);

  // 7. Lind L. Tailor -> 2 separate unlabeled MYSTERY clues covering [L, Fake Kira]
  assert.equal(tailor.clues.length, 2);
  assert.ok(tailor.clues.every((c) => c.kind === 'MYSTERY' && !c.roleLabel));
  assert.deepEqual(
    tailor.clues.map((c) => c.playerNames[0]).sort(),
    [L.name, fakeKira.name].sort(),
  );

  // 8. Fake Kira -> 3 separate unlabeled MYSTERY clues covering [Naomi, Raye, Light]
  assert.equal(fakeKira.clues.length, 3);
  assert.ok(fakeKira.clues.every((c) => c.kind === 'MYSTERY' && !c.roleLabel));
  assert.deepEqual(
    fakeKira.clues.map((c) => c.playerNames[0]).sort(),
    [naomi.name, raye.name, light.name].sort(),
  );
  assert.equal(
    fakeKira.clues.some((c) => c.playerIds.includes(misa.id)),
    false,
  );

  // 9. Light Yagami -> identifies Fake Kira
  assert.equal(light.clues.length, 1);
  assert.equal(light.clues[0].kind, 'CONFIRMED');
  assert.equal(light.clues[0].playerNames[0], fakeKira.name);

  // 10. Misa Amane -> NO starting clues, 3 Shinigami Eyes
  assert.equal(misa.clues.length, 0);
  assert.equal(misa.shinigamiEyesRemaining, 3);
});

function setupModeMatch(playerCount: 6 | 7 | 8 | 9 | 10) {
  let clock = 2_000_000;
  const now = () => clock;
  const advanceMs = (ms: number) => {
    clock += ms;
  };
  const room: ServerRoom = createServerRoom({
    code: `TST${playerCount}P`,
    settings: {
      name: `${playerCount}P Mode Test`,
      maxPlayers: playerCount,
      investigationSeconds: 180,
      votingSeconds: 90,
      hasPassword: false,
    },
    now: clock,
  });
  const names = ['Akira', 'Haruka', 'Ren', 'Sora', 'Yuki', 'Kaito', 'Mina', 'Daiki', 'Emi', 'Taro'];
  const roster = getRoleRoster(playerCount);
  roster.forEach((_role, idx) => {
    const id = `p${idx}`;
    room.players.set(id, createServerPlayer(id, names[idx], { isHost: idx === 0 }));
    room.playerOrder.push(id);
  });
  const started = startGame(room, { now, randomInt: () => 0 }, roster);
  assert.equal(started.ok, true);
  return { room, now, advanceMs };
}

test('Separate 6P, 7P, 8P, and 9P mode rules, clue toggles, ability limits, and Naomi alert', () => {
  // 6P: no clues, L 2/1, no Misa, no Tailor, Naomi alert enabled
  const m6 = setupModeMatch(6);
  for (const p of m6.room.players.values()) assert.equal(p.clues.length, 0);
  assert.equal(findPlayerByRole(m6.room, 'L')!.suspicionRemaining, 2);
  assert.equal(findPlayerByRole(m6.room, 'L')!.directChallengeRemaining, 1);
  assert.equal(findPlayerByRole(m6.room, 'MISA_AMANE'), undefined);
  assert.equal(findPlayerByRole(m6.room, 'LIND_L_TAILOR'), undefined);
  const light6 = findPlayerByRole(m6.room, 'LIGHT_YAGAMI')!;
  const raye6 = findPlayerByRole(m6.room, 'RAYE_PENBER')!;
  const naomi6 = findPlayerByRole(m6.room, 'NAOMI_MISORA')!;
  assert.equal(castDeathNote(m6.room, light6.id, raye6.name, { now: m6.now }).ok, true);
  m6.advanceMs(DEATH_NOTE_COUNTDOWN_SECONDS * 1000);
  resolvePendingDeathNote(m6.room, { now: m6.now });
  assert.ok(
    naomi6.privateEvents.some((e) => e.kind === 'NAOMI_ALERT' && e.body === `Player ${light6.name} Is Kira.`),
  );

  // 7P: no clues, adds Watari, L 2/1, Naomi alert enabled
  const m7 = setupModeMatch(7);
  for (const p of m7.room.players.values()) assert.equal(p.clues.length, 0);
  assert.ok(findPlayerByRole(m7.room, 'WATARI'));
  assert.equal(findPlayerByRole(m7.room, 'L')!.suspicionRemaining, 2);
  assert.equal(findPlayerByRole(m7.room, 'L')!.directChallengeRemaining, 1);
  assert.equal(findPlayerByRole(m7.room, 'MISA_AMANE'), undefined);

  // 8P: no clues, adds Misa (2 Eyes), L 2/2, Naomi alert enabled
  const m8 = setupModeMatch(8);
  for (const p of m8.room.players.values()) assert.equal(p.clues.length, 0);
  assert.equal(findPlayerByRole(m8.room, 'L')!.suspicionRemaining, 2);
  assert.equal(findPlayerByRole(m8.room, 'L')!.directChallengeRemaining, 2);
  assert.equal(findPlayerByRole(m8.room, 'MISA_AMANE')!.shinigamiEyesRemaining, 2);
  const light8 = findPlayerByRole(m8.room, 'LIGHT_YAGAMI')!;
  const raye8 = findPlayerByRole(m8.room, 'RAYE_PENBER')!;
  const naomi8 = findPlayerByRole(m8.room, 'NAOMI_MISORA')!;
  castDeathNote(m8.room, light8.id, raye8.name, { now: m8.now });
  m8.advanceMs(DEATH_NOTE_COUNTDOWN_SECONDS * 1000);
  resolvePendingDeathNote(m8.room, { now: m8.now });
  assert.ok(
    naomi8.privateEvents.some((e) => e.kind === 'NAOMI_ALERT' && e.body === `Player ${light8.name} Is Kira.`),
  );

  // 9P: script clues enabled, adds Fake Kira, NO Lind L. Tailor, L 3/2, Misa 3, NO Naomi alert
  const m9 = setupModeMatch(9);
  assert.equal(findPlayerByRole(m9.room, 'LIND_L_TAILOR'), undefined);
  assert.ok(findPlayerByRole(m9.room, 'FAKE_KIRA'));
  assert.equal(findPlayerByRole(m9.room, 'L')!.suspicionRemaining, 3);
  assert.equal(findPlayerByRole(m9.room, 'L')!.directChallengeRemaining, 2);
  assert.equal(findPlayerByRole(m9.room, 'MISA_AMANE')!.shinigamiEyesRemaining, 3);
  assert.equal(findPlayerByRole(m9.room, 'MISA_AMANE')!.clues.length, 0);
  assert.equal(findPlayerByRole(m9.room, 'FAKE_KIRA')!.clues.length, 3);
  assert.equal(findPlayerByRole(m9.room, 'NAOMI_MISORA')!.clues[0].playerNames[0], findPlayerByRole(m9.room, 'LIGHT_YAGAMI')!.name);
  const light9 = findPlayerByRole(m9.room, 'LIGHT_YAGAMI')!;
  const raye9 = findPlayerByRole(m9.room, 'RAYE_PENBER')!;
  const naomi9 = findPlayerByRole(m9.room, 'NAOMI_MISORA')!;
  castDeathNote(m9.room, light9.id, raye9.name, { now: m9.now });
  m9.advanceMs(DEATH_NOTE_COUNTDOWN_SECONDS * 1000);
  resolvePendingDeathNote(m9.room, { now: m9.now });
  assert.equal(naomi9.privateEvents.some((e) => e.kind === 'NAOMI_ALERT'), false);
});

test('Role visibility: players never see other roles during active game', () => {
  const { room, now } = setupTenPlayerMatch();
  for (const viewerId of room.playerOrder) {
    const view = serializeRoomForPlayer(room, viewerId, now());
    for (const p of view.players) {
      assert.equal(p.revealedRole, null);
      assert.equal(p.revealedTeam, null);
    }
    assert.ok(view.self.role !== null);
  }
});

test('Death Note 40s countdown is irreversible, hidden from others until Voting, and reveals name only', () => {
  const { room, now, advanceMs } = setupTenPlayerMatch();
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  const victim = findPlayerByRole(room, 'TOUTA_MATSUDA')!;
  const observer = findPlayerByRole(room, 'SOICHIRO_YAGAMI')!;

  const dn = castDeathNote(room, light.id, victim.name, { now });
  assert.equal(dn.ok, true);

  // Only Light sees the active 40s Death Note countdown
  assert.ok(serializeRoomForPlayer(room, light.id, now()).self.activeDeathNote !== null);
  assert.equal(serializeRoomForPlayer(room, victim.id, now()).self.activeDeathNote, null);
  assert.equal(serializeRoomForPlayer(room, observer.id, now()).self.activeDeathNote, null);

  // Second Death Note in same round rejected (irreversible single use)
  assert.equal(castDeathNote(room, light.id, observer.name, { now }).ok, false);

  // Before 40s completes, victim is still alive
  advanceMs((DEATH_NOTE_COUNTDOWN_SECONDS - 1) * 1000);
  assert.equal(resolvePendingDeathNote(room, { now }), false);
  assert.equal(serializeRoomForPlayer(room, victim.id, now()).self.alive, true);

  // At 40s: executes!
  advanceMs(1000);
  assert.equal(resolvePendingDeathNote(room, { now }), true);

  // Victim sees Dead screen immediately
  const victimView = serializeRoomForPlayer(room, victim.id, now());
  assert.equal(victimView.self.alive, false);
  assert.equal(victimView.self.secretlyDead, true);

  // Victim immediately loses DM & chat access
  assert.equal(sendDirectMessage(room, victim.id, observer.id, 'help', { now }).ok, false);

  // Light privately receives name + exact role
  const lightView = serializeRoomForPlayer(room, light.id, now());
  assert.ok(
    lightView.self.privateEvents.some(
      (e) => e.kind === 'DEATH_NOTE_COMPLETE' && e.body.includes(victim.name) && e.body.includes('Touta Matsuda'),
    ),
  );

  // Other players STILL see victim as alive until next Voting Round
  const obsViewBeforeVote = serializeRoomForPlayer(room, observer.id, now());
  assert.equal(obsViewBeforeVote.players.find((p) => p.id === victim.id)?.alive, true);

  // Transition to Voting Round: Ryuk announces NAME ONLY (no role!)
  transitionToVoting(room, { now });
  const obsViewVote = serializeRoomForPlayer(room, observer.id, now());
  const victimPublic = obsViewVote.players.find((p) => p.id === victim.id)!;
  assert.equal(victimPublic.alive, false);
  assert.equal(victimPublic.revealedRole, null);
  const lastAnnouncement = obsViewVote.announcements[obsViewVote.announcements.length - 1];
  assert.ok(lastAnnouncement.body.includes(victim.name));
  assert.equal(lastAnnouncement.body.includes('Touta Matsuda'), false);
});

test('Lind L. Tailor fake L trap sends immediate private notification to L on selection without duplicate at 40s', () => {
  const { room, now, advanceMs } = setupTenPlayerMatch();
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  const tailor = findPlayerByRole(room, 'LIND_L_TAILOR')!;
  const realL = findPlayerByRole(room, 'L')!;
  const watari = findPlayerByRole(room, 'WATARI')!;

  assert.equal(castDeathNote(room, light.id, tailor.name, { now }).ok, true);

  // Real L receives SECRET ALERT immediately when Light selects Lind L. Tailor
  const lViewImmediate = serializeRoomForPlayer(room, realL.id, now());
  const immediateAlerts = lViewImmediate.self.privateEvents.filter(
    (e) => e.kind === 'TRAP_ALERT' && e.body.includes(light.name),
  );
  assert.equal(immediateAlerts.length, 1);

  // Watari does NOT receive the secret alert
  const watariView = serializeRoomForPlayer(room, watari.id, now());
  assert.equal(watariView.self.privateEvents.some((e) => e.kind === 'TRAP_ALERT'), false);

  // After 40s resolution, no duplicate TRAP_ALERT is sent
  advanceMs(DEATH_NOTE_COUNTDOWN_SECONDS * 1000);
  resolvePendingDeathNote(room, { now });
  const lViewAfter = serializeRoomForPlayer(room, realL.id, now());
  assert.equal(
    lViewAfter.self.privateEvents.filter((e) => e.kind === 'TRAP_ALERT').length,
    1,
  );
});

test('Naomi Misora does NOT receive Raye death alert in 10P mode (scripted clues only)', () => {
  const { room, now, advanceMs } = setupTenPlayerMatch();
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  const raye = findPlayerByRole(room, 'RAYE_PENBER')!;
  const naomi = findPlayerByRole(room, 'NAOMI_MISORA')!;
  const realL = findPlayerByRole(room, 'L')!;

  assert.equal(castDeathNote(room, light.id, raye.name, { now }).ok, true);
  advanceMs(DEATH_NOTE_COUNTDOWN_SECONDS * 1000);
  resolvePendingDeathNote(room, { now });

  assert.equal(
    serializeRoomForPlayer(room, naomi.id, now()).self.privateEvents.some((e) => e.kind === 'NAOMI_ALERT'),
    false,
  );
  assert.equal(
    serializeRoomForPlayer(room, realL.id, now()).self.privateEvents.some((e) => e.kind === 'NAOMI_ALERT'),
    false,
  );
});

test('Killing L via Death Note gives Team Kira immediate victory', () => {
  const { room, now, advanceMs } = setupTenPlayerMatch();
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  const realL = findPlayerByRole(room, 'L')!;

  castDeathNote(room, light.id, realL.name, { now });
  advanceMs(DEATH_NOTE_COUNTDOWN_SECONDS * 1000);
  resolvePendingDeathNote(room, { now });

  assert.equal(room.phase, 'GAME_OVER');
  assert.equal(room.gameOver?.winner, 'KIRA');
});

test('L Suspicion, Direct Challenge (double-use allowed, silent no-op on Team L), and Misa Shinigami Eyes', () => {
  const { room, now } = setupTenPlayerMatch();
  const realL = findPlayerByRole(room, 'L')!;
  const misa = findPlayerByRole(room, 'MISA_AMANE')!;
  const fakeKira = findPlayerByRole(room, 'FAKE_KIRA')!;
  const soichiro = findPlayerByRole(room, 'SOICHIRO_YAGAMI')!;

  // Misa Shinigami Eyes (3 distinct players)
  assert.equal(useShinigamiEyes(room, misa.id, soichiro.id, { now }).revealedRole, 'SOICHIRO_YAGAMI');
  assert.equal(misa.shinigamiEyesRemaining, 2);
  // Duplicate target rejected
  assert.equal(useShinigamiEyes(room, misa.id, soichiro.id, { now }).ok, false);
  assert.equal(misa.shinigamiEyesRemaining, 2);

  // L Suspicion (3 distinct players)
  assert.equal(useSuspicion(room, realL.id, soichiro.id, { now }).result, 'NOT_KIRA');
  assert.equal(useSuspicion(room, realL.id, soichiro.id, { now }).ok, false);
  assert.equal(useSuspicion(room, realL.id, fakeKira.id, { now }).result, 'FAKE_KIRA');
  assert.equal(realL.suspicionRemaining, 1);

  // Transition to Voting Round for Direct Challenge
  transitionToVoting(room, { now });

  // Double-use in same round on distinct targets: first on Team L (silent no-op), duplicate blocked, second on Fake Kira
  const miss = useDirectChallenge(room, realL.id, soichiro.id, { now });
  assert.equal(miss.ok, true);
  assert.equal(miss.hit, false);
  assert.equal(soichiro.alive, true);
  assert.equal(realL.directChallengeRemaining, 1);

  assert.equal(useDirectChallenge(room, realL.id, soichiro.id, { now }).ok, false);
  assert.equal(realL.directChallengeRemaining, 1);

  const hit = useDirectChallenge(room, realL.id, fakeKira.id, { now });
  assert.equal(hit.ok, true);
  assert.equal(hit.hit, true);
  assert.equal(fakeKira.alive, false);
  assert.equal(realL.directChallengeRemaining, 0);

  const observerView = serializeRoomForPlayer(room, soichiro.id, now());
  const fakeKiraPub = observerView.players.find((p) => p.id === fakeKira.id)!;
  assert.equal(fakeKiraPub.revealedRole, 'FAKE_KIRA');
  assert.equal(fakeKiraPub.alive, false);
});

test('Blind voting hides ballots until end, public chat locked in Investigation, DM isolated', () => {
  const { room, now } = setupTenPlayerMatch();
  const a = room.players.get('p0')!;
  const b = room.players.get('p1')!;
  const c = room.players.get('p2')!;

  // Public chat locked during Investigation
  assert.equal(sendPublicChat(room, a.id, 'public test', { now }).ok, false);

  // Private DM between A and B is completely invisible to C
  assert.equal(sendDirectMessage(room, a.id, b.id, 'secret plan', { now }).ok, true);
  assert.equal(serializeRoomForPlayer(room, a.id, now()).dmThreads[b.id]?.length, 1);
  assert.equal(serializeRoomForPlayer(room, b.id, now()).dmThreads[a.id]?.length, 1);
  assert.equal(Object.keys(serializeRoomForPlayer(room, c.id, now()).dmThreads).length, 0);

  // Voting round opens public chat & blind voting
  transitionToVoting(room, { now });
  assert.equal(sendPublicChat(room, a.id, 'who is Kira?', { now }).ok, true);

  castVote(room, a.id, c.id, { now });
  castVote(room, b.id, c.id, { now });

  // During Voting Round, tallies/voters stay completely hidden
  const viewDuringVote = serializeRoomForPlayer(room, a.id, now());
  assert.equal(viewDuringVote.lastVoteResult, null);
  assert.equal(viewDuringVote.votesCastCount, 2);

  // After Voting Round resolves, tally & outcome are revealed
  const res = resolveVoting(room, { now });
  assert.equal(res?.outcome, 'ELIMINATED');
  assert.equal(res?.eliminatedPlayerId, c.id);
  assert.equal(res?.tallies[c.id], 2);
});

test('Voting resolves instantaneously as soon as every alive player casts a vote', () => {
  const { room, now } = setupTenPlayerMatch();
  transitionToVoting(room, { now });
  assert.equal(room.phase, 'VOTING');

  const target = room.players.get('p8')!;
  const allPlayers = room.playerOrder.map((id) => room.players.get(id)!);

  // First 9 voters vote — still in VOTING phase with blind tallies
  for (let i = 0; i < 9; i++) {
    const voter = allPlayers[i];
    const choice = voter.id === target.id ? 'SKIP' : target.id;
    const result = castVote(room, voter.id, choice, { now });
    assert.equal(result.ok, true);
    assert.equal(result.resolvedInstantly, false);
    assert.equal(room.phase, 'VOTING');
    assert.equal(serializeRoomForPlayer(room, voter.id, now()).lastVoteResult, null);
  }

  // 10th (final) alive voter casts ballot -> instant resolution without waiting for timer!
  const lastVoter = allPlayers[9];
  const lastResult = castVote(room, lastVoter.id, target.id, { now });
  assert.equal(lastResult.ok, true);
  assert.equal(lastResult.resolvedInstantly, true);
  assert.equal(room.phase, 'RESOLUTION');
  const view = serializeRoomForPlayer(room, lastVoter.id, now());
  assert.equal(view.lastVoteResult?.outcome, 'ELIMINATED');
  assert.equal(view.lastVoteResult?.eliminatedPlayerId, target.id);
  assert.equal(view.lastVoteResult?.tallies[target.id], 9);
});

test('extractRoomCode normalizes formatted codes and full invite URLs', () => {
  assert.equal(extractRoomCode(' a7k 9p2 '), 'A7K9P2');
  assert.equal(extractRoomCode('#a7k-9p2'), 'A7K9P2');
  assert.equal(extractRoomCode('https://example.app/?join=b8m4q9&foo=1'), 'B8M4Q9');
  assert.equal(extractRoomCode(''), '');
});

test('RoomManager persists rooms across restarts and accepts formatted room codes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-rooms-'));
  const snapshotPath = path.join(tmpDir, 'rooms.json');
  try {
    const manager1 = new RoomManager({ persistPath: snapshotPath });
    const created = manager1.createRoom({
      playerName: 'Ryuzaki',
      roomName: 'Task Force Alpha',
      maxPlayers: 10,
      investigationSeconds: 120,
      votingSeconds: 90,
      password: 'kira',
    });
    assert.equal(created.ok, true);
    const code = created.roomCode!;
    manager1.persistNow();

    // Simulate server restart with fresh RoomManager reading the same disk snapshot
    const manager2 = new RoomManager({ persistPath: snapshotPath });
    const summary = manager2.getRoomSummaryByCode(`#${code.toLowerCase().slice(0, 3)} ${code.slice(3)}`);
    assert.equal(summary?.code, code);
    assert.equal(summary?.hasPassword, true);

    // Wrong password rejected cleanly
    const badPass = manager2.joinRoom({
      code: `https://example.app/?join=${code}`,
      playerName: 'Misa',
      password: 'wrong',
    });
    assert.equal(badPass.ok, false);
    assert.equal(badPass.error, 'Incorrect room password.');

    // Formatted invite URL + correct password joins smoothly
    const joined = manager2.joinRoom({
      code: `https://example.app/?join=${code}`,
      playerName: 'Misa',
      password: 'kira',
    });
    assert.equal(joined.ok, true);
    assert.equal(joined.roomCode, code);
    assert.ok(manager2.resolveSession(created.token) !== null);
    assert.ok(manager2.resolveSession(joined.token) !== null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Anti-repeat role distribution never repeats previous role across 20 rematches and stays varied', () => {
  const { room, now } = setupTenPlayerMatch();
  const seenByPlayer = new Map<string, Set<RoleId>>();
  let prevRoles = new Map<string, RoleId>();

  for (const pid of room.playerOrder) {
    const r = room.players.get(pid)!.role!;
    prevRoles.set(pid, r);
    seenByPlayer.set(pid, new Set([r]));
  }

  let prevMatchId = room.matchId;

  for (let match = 0; match < 20; match++) {
    returnToLobby(room, { now });
    const started = startGame(room, { now });
    assert.equal(started.ok, true);
    assert.notEqual(room.matchId, prevMatchId);
    prevMatchId = room.matchId;

    const assignedThisMatch = new Set<RoleId>();
    for (const pid of room.playerOrder) {
      const role = room.players.get(pid)!.role!;
      assert.ok(!assignedThisMatch.has(role), `duplicate role ${role} in same match`);
      assignedThisMatch.add(role);
      assert.notEqual(
        role,
        prevRoles.get(pid),
        `player ${pid} repeated role ${role} back-to-back on rematch ${match + 1}`,
      );
      prevRoles.set(pid, role);
      seenByPlayer.get(pid)!.add(role);
    }
  }

  // Every player should experience a wide variety of roles across 21 matches
  for (const pid of room.playerOrder) {
    assert.ok(
      seenByPlayer.get(pid)!.size >= 5,
      `player ${pid} only got ${seenByPlayer.get(pid)!.size} distinct roles`,
    );
  }

  // Direct check on 6-player roster derangement helper
  const roster6 = getRoleRoster(6);
  const hist6: RoleId[][] = roster6.map((r) => [r]);
  const next6 = assignRolesAntiRepeat(hist6, roster6);
  assert.equal(new Set(next6).size, 6);
  for (let i = 0; i < 6; i++) {
    assert.notEqual(next6[i], roster6[i]);
  }
});

test('onChatAlert notifies strictly recipient on DM and all other alive players on Public Chat', () => {
  const { room, now } = setupTenPlayerMatch();
  const a = room.players.get('p0')!;
  const b = room.players.get('p1')!;
  const alerts: Array<{ recipientId: string; channel: string; senderId: string; text: string }> = [];
  const cb = {
    now,
    onChatAlert: (
      _room: ServerRoom,
      recipientId: string,
      payload: { channel: 'PUBLIC' | 'DM'; senderId: string; text: string },
    ) => {
      alerts.push({ recipientId, channel: payload.channel, senderId: payload.senderId, text: payload.text });
    },
  };

  assert.equal(sendDirectMessage(room, a.id, b.id, 'psst secret', cb).ok, true);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].recipientId, b.id);
  assert.equal(alerts[0].channel, 'DM');
  assert.equal(alerts[0].senderId, a.id);

  alerts.length = 0;
  transitionToVoting(room, { now });
  assert.equal(sendPublicChat(room, a.id, 'vote now', cb).ok, true);
  assert.equal(alerts.length, room.playerOrder.length - 1);
  assert.ok(alerts.every((ev) => ev.recipientId !== a.id && ev.channel === 'PUBLIC'));
});

test('Ryuk elimination announcements reveal victim real name only and killer role only across all causes', () => {
  const { room, now, advanceMs } = setupTenPlayerMatch();
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  const realL = findPlayerByRole(room, 'L')!;
  const fakeKira = findPlayerByRole(room, 'FAKE_KIRA')!;
  const matsuda = findPlayerByRole(room, 'TOUTA_MATSUDA')!;
  const watari = findPlayerByRole(room, 'WATARI')!;

  const emitted: Array<{ title: string; body: string; victimNames: string[]; killerRole: string; voiceText: string; cause: string }> = [];
  const cb = {
    now,
    onRyukAnnouncement: (
      _room: ServerRoom,
      ann: { title: string; body: string; elimination?: { victimNames: string[]; killerRole: string; voiceText: string; cause: string } },
    ) => {
      if (ann.elimination) {
        emitted.push({ title: ann.title, body: ann.body, ...ann.elimination });
      }
    },
  };

  // 1) Death Note elimination of Matsuda -> announces Matsuda's real name (NOT "Touta Matsuda"), killer role Light Yagami (NOT light.name)
  assert.equal(castDeathNote(room, light.id, matsuda.name, cb).ok, true);
  advanceMs(DEATH_NOTE_COUNTDOWN_SECONDS * 1000);
  assert.equal(resolvePendingDeathNote(room, cb), true);
  transitionToVoting(room, cb);

  const dnAnn = emitted[emitted.length - 1];
  assert.equal(dnAnn.cause, 'DEATH_NOTE');
  assert.deepEqual(dnAnn.victimNames, [matsuda.name]);
  assert.equal(dnAnn.killerRole, 'Light Yagami (Kira)');
  assert.ok(dnAnn.body.includes(matsuda.name));
  assert.ok(dnAnn.body.toLowerCase().includes('hidden in the shadows'));
  assert.equal(dnAnn.body.includes('Touta Matsuda'), false);
  assert.equal(dnAnn.body.includes(light.name), false);
  assert.ok(dnAnn.voiceText.includes(matsuda.name));
  assert.ok(dnAnn.voiceText.toLowerCase().includes('hidden in the shadows'));
  assert.equal(dnAnn.voiceText.includes('Touta Matsuda'), false);
  assert.equal(dnAnn.voiceText.includes(light.name), false);

  // 2) Direct Challenge arrest of Fake Kira -> announces Fake Kira's real name (NOT "Fake Kira"), L arrests (never kill/eliminated)
  assert.equal(useDirectChallenge(room, realL.id, fakeKira.id, cb).hit, true);
  const dcAnn = emitted[emitted.length - 1];
  assert.equal(dcAnn.cause, 'DIRECT_CHALLENGE');
  assert.deepEqual(dcAnn.victimNames, [fakeKira.name]);
  assert.equal(dcAnn.killerRole, 'L');
  assert.ok(dcAnn.body.includes(fakeKira.name));
  assert.ok(dcAnn.body.toLowerCase().includes('arrest'));
  assert.equal(dcAnn.body.toLowerCase().includes('kill'), false);
  assert.equal(dcAnn.body.includes('Fake Kira'), false);
  assert.equal(dcAnn.body.includes(realL.name), false);
  assert.ok(dcAnn.voiceText.includes(fakeKira.name));
  assert.ok(dcAnn.voiceText.toLowerCase().includes('open challenge'));
  assert.ok(dcAnn.voiceText.toLowerCase().includes('arrest'));
  assert.ok(dcAnn.body.toLowerCase().includes('open challenge'));
  assert.equal(dcAnn.voiceText.includes('Fake Kira'), false);
  assert.equal(dcAnn.voiceText.includes(realL.name), false);

  // 3) Vote arrest of Watari -> announces Watari's real name (NOT "Watari"), Task Force Vote arrests
  castVote(room, realL.id, watari.id, cb);
  castVote(room, light.id, watari.id, cb);
  const voteRes = resolveVoting(room, cb);
  assert.equal(voteRes?.outcome, 'ELIMINATED');
  const voteAnn = emitted[emitted.length - 1];
  assert.equal(voteAnn.cause, 'VOTE');
  assert.deepEqual(voteAnn.victimNames, [watari.name]);
  assert.equal(voteAnn.killerRole, 'Task Force Vote');
  assert.ok(voteAnn.body.includes(watari.name));
  assert.ok(voteAnn.body.toLowerCase().includes('arrest'));
  assert.equal(voteAnn.body.includes('Watari'), false);
  assert.ok(voteAnn.voiceText.includes(watari.name));
  assert.ok(voteAnn.voiceText.toLowerCase().includes('arrest'));
  assert.equal(voteAnn.voiceText.includes('Watari'), false);

  // 4) Direct Challenge arrest of REAL Kira (Light Yagami) during Voting -> announces open challenge + arrest + Kira caught + Team L win
  transitionToNextInvestigation(room, cb);
  transitionToVoting(room, cb);
  assert.equal(useDirectChallenge(room, realL.id, light.id, cb).hit, true);
  const kiraCaughtAnn = emitted[emitted.length - 1];
  assert.equal(kiraCaughtAnn.cause, 'DIRECT_CHALLENGE');
  assert.ok(kiraCaughtAnn.voiceText.toLowerCase().includes('open challenge'));
  assert.ok(kiraCaughtAnn.voiceText.toLowerCase().includes('arrest'));
  assert.ok(kiraCaughtAnn.voiceText.toLowerCase().includes('kira'));
  assert.ok(kiraCaughtAnn.voiceText.includes(light.name));
  assert.equal(kiraCaughtAnn.voiceText.includes(realL.name), false);
  assert.ok(room.gameOver?.reason?.toLowerCase().includes('arrested'));
  assert.equal(room.phase, 'GAME_OVER');
  assert.equal(room.gameOver?.winner, 'L');
  assert.ok(room.gameOver?.reason.toLowerCase().includes('open challenge'));
});

test('Eliminated spectator can read all public and private DMs but cannot message or vote; alive players stay isolated', () => {
  const { room, now, advanceMs } = setupTenPlayerMatch();
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  const victim = findPlayerByRole(room, 'TOUTA_MATSUDA')!;
  const alice = findPlayerByRole(room, 'SOICHIRO_YAGAMI')!;
  const bob = findPlayerByRole(room, 'NAOMI_MISORA')!;

  // Private DM between alice and bob
  assert.equal(sendDirectMessage(room, alice.id, bob.id, 'secret clue between us', { now }).ok, true);

  // While alive, victim MUST NOT see alice/bob's DM in spectatorDmFeed or dmThreads
  const aliveView = serializeRoomForPlayer(room, victim.id, now());
  assert.equal(aliveView.spectatorDmFeed.length, 0);
  assert.equal(Object.keys(aliveView.dmThreads).length, 0);

  // Eliminate victim via Death Note
  assert.equal(castDeathNote(room, light.id, victim.name, { now }).ok, true);
  advanceMs(DEATH_NOTE_COUNTDOWN_SECONDS * 1000);
  assert.equal(resolvePendingDeathNote(room, { now }), true);

  // Eliminated spectator now sees alice & bob's DM read-only
  const specView = serializeRoomForPlayer(room, victim.id, now());
  assert.equal(specView.self.alive, false);
  assert.equal(specView.spectatorDmFeed.length, 1);
  assert.equal(specView.spectatorDmFeed[0].text, 'secret clue between us');

  // Active players STILL have zero access to spectatorDmFeed
  assert.equal(serializeRoomForPlayer(room, light.id, now()).spectatorDmFeed.length, 0);
  assert.equal(serializeRoomForPlayer(room, alice.id, now()).spectatorDmFeed.length, 0);

  // Spectator CANNOT send DM, public chat, or vote
  assert.equal(sendDirectMessage(room, victim.id, alice.id, 'leak!', { now }).ok, false);
  transitionToVoting(room, { now });
  assert.equal(sendPublicChat(room, victim.id, 'I know who kira is!', { now }).ok, false);
  assert.equal(castVote(room, victim.id, light.id, { now }).ok, false);
});

test('AdminConsoleService enforces PRAPTA-only locked auth, rate limiting, and live room commands', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-admin-'));
  const roomsPath = path.join(tmpDir, 'rooms.json');
  const prevEnv = process.env.ADMIN_CONSOLE_PASSWORD;
  delete process.env.ADMIN_CONSOLE_PASSWORD;

  try {
    const admin = new AdminConsoleService();
    const manager = new RoomManager({ persistPath: roomsPath });

    // Permanently locked with no setup/reset mode
    const status = admin.getStatus();
    assert.equal(status.configured, true);
    assert.equal(status.needsSetup, false);
    assert.equal(status.locked, true);
    assert.equal(status.ownerOnly, true);

    // Non-PRAPTA nickname is rejected even with the correct password
    assert.equal(admin.login('Light', 'GALLE11426', 'ip0').ok, false);
    assert.equal(admin.login('', 'GALLE11426', 'ip0').ok, false);

    // 5 failed logins trigger lockout
    for (let i = 0; i < 5; i++) {
      assert.equal(admin.login('PRAPTA', 'wrong', 'ip1').ok, false);
    }
    const locked = admin.login('PRAPTA', 'GALLE11426', 'ip1');
    assert.equal(locked.ok, false);
    assert.ok(locked.error?.includes('Wait'));

    // Valid PRAPTA login succeeds (case-insensitive nickname match) from another client key
    const login = admin.login('prapta', 'GALLE11426', 'ip2');
    assert.equal(login.ok, true);
    assert.ok(admin.verifyToken(login.token));

    // Create a room and exercise EssentialsX-style commands
    const created = manager.createRoom({
      playerName: 'HostOne',
      roomName: 'Admin Test Room',
      maxPlayers: 6,
      investigationSeconds: 120,
      votingSeconds: 60,
    });
    assert.equal(created.ok, true);
    const code = created.roomCode!;

    assert.equal(admin.executeCommand(manager, '/list', null).ok, true);
    const used = admin.executeCommand(manager, `/use ${code}`, null);
    assert.equal(used.ok, true);
    assert.equal(used.selectedRoomCode, code);

    assert.equal(admin.executeCommand(manager, '/start', code).ok, true);
    assert.equal(admin.executeCommand(manager, '/settings inv 150', code).ok, true);
    assert.equal(admin.executeCommand(manager, '/timer 45', code).ok, true);
    assert.equal(admin.executeCommand(manager, '/broadcast Hello world', code).ok, true);
    assert.equal(admin.executeCommand(manager, '/kill HostOne note', code).ok, true);
    assert.equal(admin.executeCommand(manager, '/revive HostOne', code).ok, true);
    assert.equal(admin.executeCommand(manager, '/save', code).ok, true);

    // Logout revokes token immediately
    admin.revokeToken(login.token);
    assert.equal(admin.verifyToken(login.token), false);
  } finally {
    if (prevEnv !== undefined) process.env.ADMIN_CONSOLE_PASSWORD = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('L Direct Challenge is strictly allowed during Voting Phase only', () => {
  const { room, now } = setupTenPlayerMatch();
  const realL = findPlayerByRole(room, 'L')!;
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  assert.equal(room.phase, 'INVESTIGATION');

  const blocked = useDirectChallenge(room, realL.id, light.id, { now });
  assert.equal(blocked.ok, false);
  assert.equal(light.alive, true);

  transitionToVoting(room, { now });
  const strike = useDirectChallenge(room, realL.id, light.id, { now });
  assert.equal(strike.ok, true);
  assert.equal(strike.hit, true);
  assert.equal(light.alive, false);
  assert.equal(room.phase, 'GAME_OVER');
  assert.equal(room.gameOver?.winner, 'L');
});

test('reconnectRoom reclaims an offline seat during a live match and blocks hijacking online players', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-rec-'));
  const roomsPath = path.join(tmpDir, 'rooms.json');
  try {
    const manager = new RoomManager({ persistPath: roomsPath });
    const created = manager.createRoom({
      playerName: 'Ryuzaki',
      roomName: 'Live Reconnect Room',
      maxPlayers: 6,
      investigationSeconds: 120,
      votingSeconds: 60,
    });
    assert.equal(created.ok, true);
    const code = created.roomCode!;
    assert.equal(manager.adminStartRoom(code).ok, true);

    // While player seat is marked online, reconnect MUST be rejected
    const onlineAttempt = manager.reconnectRoom({ code, playerName: 'Ryuzaki' });
    assert.equal(onlineAttempt.ok, false);

    // Simulate player leaving / minimizing & losing socket during live match
    const session = manager.resolveSession(created.token)!;
    manager.leaveRoom(session);

    // Now seat is offline -> player can reconnect smoothly with matching name and gets a fresh token
    const rec = manager.reconnectRoom({ code, playerName: 'Ryuzaki' });
    assert.equal(rec.ok, true);
    assert.ok(rec.token);
    assert.notEqual(rec.token, created.token);
    assert.equal(manager.resolveSession(created.token), null);
    assert.ok(manager.resolveSession(rec.token) !== null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Misa and Fake Kira have zero mutual knowledge; Misa bot treats Task Force pair as non-suspects', () => {
  const { room } = setupTenPlayerMatch();
  const misa = findPlayerByRole(room, 'MISA_AMANE')!;
  const fakeKira = findPlayerByRole(room, 'FAKE_KIRA')!;
  const soichiro = findPlayerByRole(room, 'SOICHIRO_YAGAMI')!;
  const matsuda = findPlayerByRole(room, 'TOUTA_MATSUDA')!;

  const misaKb = buildBotKnowledge(room, misa);
  assert.equal(misaKb.knownKiraIds.includes(fakeKira.id), false);
  assert.equal(misaKb.knownTeammateIds.includes(fakeKira.id), false);
  assert.equal(misaKb.pairSuspectIds.includes(soichiro.id), false);
  assert.equal(misaKb.pairSuspectIds.includes(matsuda.id), false);
  assert.equal(misa.botKnownRoles.has(fakeKira.id), false);

  assert.equal(fakeKira.botKnownRoles.has(misa.id), false);
  assert.equal(
    fakeKira.clues.some((c) => c.playerIds.includes(misa.id) || /misa/i.test(c.description)),
    false,
  );
});

test('L bot operates in Average Mode (paced, never insta-snipes Kira in early Round 1)', () => {
  const { room, now, advanceMs } = setupTenPlayerMatch();
  const L = findPlayerByRole(room, 'L')!;
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  L.isBot = true;
  L.botKnownRoles.set(light.id, 'LIGHT_YAGAMI');
  room.botNextActionAt = now();

  // At 8s into Round 1 Investigation, Average Mode L bot must NOT burn Suspicion or Direct Challenge
  advanceMs(8000);
  tickRoom(room, { now, randomInt: () => 0 });
  assert.equal(L.suspicionRemaining, 3);
  assert.equal(L.directChallengeRemaining, 2);
  assert.equal(light.alive, true);

  // At 20s into Round 1 Investigation, L bot may use at most 1 Suspicion, still holds Direct Challenge
  advanceMs(12000);
  room.botNextActionAt = now();
  tickRoom(room, { now, randomInt: () => 0 });
  assert.equal(L.suspicionRemaining, 2);
  assert.equal(L.directChallengeRemaining, 2);
  assert.equal(light.alive, true);
});

test('Bots allow natural role hinting and bluffing without rigid refusal', () => {
  const { room } = setupTenPlayerMatch();
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  const raye = findPlayerByRole(room, 'RAYE_PENBER')!;
  const soichiro = findPlayerByRole(room, 'SOICHIRO_YAGAMI')!;

  const kiraReply = generateBotReplyMessage(room, light, soichiro, 'What role are you?', () => 0);
  assert.ok(/task force|investigator|team l/i.test(kiraReply));
  const lReply = generateBotReplyMessage(room, raye, light, 'Are you on our team?', () => 0);
  assert.ok(/task force|investigation|helping l|l stay alive/i.test(lReply));
});

test('Team Kira victory waits for connected humans to finish edit then auto-returns everyone to lobby', () => {
  const { room, now, advanceMs } = setupTenPlayerMatch();
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  const realL = findPlayerByRole(room, 'L')!;
  // Mark 2 humans + 8 bots so we test multi-human sync precisely
  for (const p of room.players.values()) {
    p.isBot = p.id !== light.id && p.id !== realL.id;
  }

  castDeathNote(room, light.id, realL.name, { now });
  advanceMs(DEATH_NOTE_COUNTDOWN_SECONDS * 1000);
  resolvePendingDeathNote(room, { now });

  assert.equal(room.phase, 'GAME_OVER');
  assert.equal(room.gameOver?.winner, 'KIRA');
  assert.equal(room.gameOver?.autoReturnLobbyAt, now() + KIRA_VICTORY_AUTO_LOBBY_TIMEOUT_MS);
  assert.equal(room.phaseEndsAt, now() + KIRA_VICTORY_AUTO_LOBBY_TIMEOUT_MS);

  // Stale matchId is rejected
  const stale = markKiraVictoryEditDone(room, light.id, 'match_stale', { now });
  assert.equal(stale.ok, false);
  assert.equal(room.phase, 'GAME_OVER');

  // First human finishes -> stays in GAME_OVER briefly with tightened grace deadline
  const first = markKiraVictoryEditDone(room, light.id, room.matchId, { now });
  assert.equal(first.ok, true);
  assert.equal(first.returnedToLobby, false);
  assert.equal(room.phase, 'GAME_OVER');
  assert.equal(room.phaseEndsAt, now() + KIRA_VICTORY_PEER_GRACE_MS);

  // Second (last connected) human finishes -> immediately returns everyone to LOBBY
  const second = markKiraVictoryEditDone(room, realL.id, room.matchId, { now });
  assert.equal(second.ok, true);
  assert.equal(second.returnedToLobby, true);
  assert.equal(room.phase, 'LOBBY');
  assert.equal(room.gameOver, null);
  assert.equal(room.phaseEndsAt, null);
  assert.equal(room.kiraVictoryDonePlayerIds.size, 0);
  assert.equal(room.playerOrder.length, 10);
});

test('tickRoom auto-returns to lobby on Team Kira victory deadline but keeps Team L victory manual', () => {
  // Kira timeout fallback
  const kiraMatch = setupTenPlayerMatch();
  const light = findPlayerByRole(kiraMatch.room, 'LIGHT_YAGAMI')!;
  const realL = findPlayerByRole(kiraMatch.room, 'L')!;
  castDeathNote(kiraMatch.room, light.id, realL.name, { now: kiraMatch.now });
  kiraMatch.advanceMs(DEATH_NOTE_COUNTDOWN_SECONDS * 1000);
  resolvePendingDeathNote(kiraMatch.room, { now: kiraMatch.now });
  assert.equal(kiraMatch.room.phase, 'GAME_OVER');

  kiraMatch.advanceMs(KIRA_VICTORY_AUTO_LOBBY_TIMEOUT_MS - 1);
  tickRoom(kiraMatch.room, { now: kiraMatch.now });
  assert.equal(kiraMatch.room.phase, 'GAME_OVER');

  kiraMatch.advanceMs(1);
  tickRoom(kiraMatch.room, { now: kiraMatch.now });
  assert.equal(kiraMatch.room.phase, 'LOBBY');
  assert.equal(kiraMatch.room.gameOver, null);

  // Team L win stays on GAME_OVER until host manually returns to lobby
  const lMatch = setupTenPlayerMatch();
  const lPlayer = findPlayerByRole(lMatch.room, 'L')!;
  const kiraPlayer = findPlayerByRole(lMatch.room, 'LIGHT_YAGAMI')!;
  transitionToVoting(lMatch.room, { now: lMatch.now });
  useDirectChallenge(lMatch.room, lPlayer.id, kiraPlayer.id, { now: lMatch.now });
  assert.equal(lMatch.room.phase, 'GAME_OVER');
  assert.equal(lMatch.room.gameOver?.winner, 'L');
  assert.equal(lMatch.room.phaseEndsAt, null);
  lMatch.advanceMs(KIRA_VICTORY_AUTO_LOBBY_TIMEOUT_MS * 2);
  tickRoom(lMatch.room, { now: lMatch.now });
  assert.equal(lMatch.room.phase, 'GAME_OVER');
});

test('Smart teammate relay forwards Kira identity intel from Naomi -> Matsuda -> Watari -> L', () => {
  const { room, now } = setupTenPlayerMatch();
  const light = findPlayerByRole(room, 'LIGHT_YAGAMI')!;
  const naomi = findPlayerByRole(room, 'NAOMI_MISORA')!;
  const matsuda = findPlayerByRole(room, 'TOUTA_MATSUDA')!;
  const watari = findPlayerByRole(room, 'WATARI')!;
  const realL = findPlayerByRole(room, 'L')!;

  // Mark bots as teammates so relay chain operates cleanly
  matsuda.isBot = true;
  watari.isBot = true;
  realL.isBot = true;
  // Give Matsuda a known contact to Watari so he can forward upward to L's handler
  matsuda.clues.push({
    id: 'test-watari-link',
    kind: 'CONFIRMED',
    title: 'Task Force Link',
    description: `${watari.name} is Watari.`,
    playerIds: [watari.id],
    playerNames: [watari.name],
    roleLabel: 'Watari',
  });

  // 1) Naomi reports Light is real Kira to Matsuda
  const step1 = analyzeIncomingDmAndRelay(
    room,
    matsuda,
    naomi,
    `${light.name} is real Kira!`,
    () => 0,
  );
  assert.ok(step1.replyText.includes(light.name) || /got it|received|relay|pass/i.test(step1.replyText));

  // 2) Player tells Matsuda to tell the information to L -> Matsuda names Light directly & relays
  const step2 = analyzeIncomingDmAndRelay(
    room,
    matsuda,
    naomi,
    'Tell the information to L',
    () => 0,
  );
  assert.ok(step2.replyText.includes(light.name));
  assert.ok(step2.relayAction !== null);
  assert.equal(step2.relayAction?.targetId, light.id);

  // 3) Watari receives the relayed intel and relays to L
  const step3 = analyzeIncomingDmAndRelay(
    room,
    watari,
    matsuda,
    `${light.name} is confirmed Kira!`,
    () => 0,
  );
  assert.equal(step3.relayAction?.recipientId, realL.id);
  assert.equal(step3.relayAction?.targetId, light.id);

  // 4) L receives confirmed Kira intel and triggers Direct Challenge
  const step4 = analyzeIncomingDmAndRelay(
    room,
    realL,
    watari,
    `${light.name} is confirmed Kira!`,
    () => 0,
  );
  assert.equal(step4.shouldTriggerLChallenge, light.id);
});

test('computeRankFromStars, getIqAvatarForScore, and ProfileService track rank, IQ, visitors, likes, and friends', () => {
  assert.equal(computeRankFromStars(0).name, CUSTOM_RANKS[0].name);
  assert.equal(computeRankFromStars(0).stars, 0);
  assert.equal(computeRankFromStars(STARS_PER_TIER).tierIndex, 1);
  assert.equal(computeRankFromStars(STARS_PER_TIER).stars, 0);
  const topStars = (CUSTOM_RANKS.length - 1) * STARS_PER_TIER + 7;
  const top = computeRankFromStars(topStars);
  assert.equal(top.isTopTier, true);
  assert.equal(top.stars, 7);

  assert.equal(getIqAvatarForScore(40).roleId, 'TOUTA_MATSUDA');
  assert.equal(getIqAvatarForScore(185).roleId, 'L');
  assert.equal(getIqAvatarForScore(300).roleId, 'L');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-profile-'));
  const filePath = path.join(tmpDir, 'profiles.json');
  try {
    const svc = new ProfileService({ persistPath: filePath });
    const p1 = svc.getProfile('Alice', 'Bob');
    assert.ok(p1);
    assert.equal(p1?.visitorsCount, 1);
    // Repeat visit by same viewer stays unique
    assert.equal(svc.getProfile('Alice', 'bob')?.visitorsCount, 1);

    // Like toggle
    const liked = svc.toggleLike('Alice', 'Bob');
    assert.equal(liked?.likesCount, 1);
    assert.equal(liked?.likedByMe, true);
    const unliked = svc.toggleLike('Alice', 'Bob');
    assert.equal(unliked?.likesCount, 0);
    assert.equal(unliked?.likedByMe, false);

    // Friend request + accept
    assert.equal(svc.sendFriendRequest('Bob', 'Alice').status, 'PENDING_OUT');
    assert.equal(svc.getFriendsSummary('Alice').incoming.length, 1);
    assert.equal(svc.acceptFriendRequest('Alice', 'Bob').status, 'FRIEND');
    assert.equal(svc.getProfile('Alice', 'Bob')?.friendStatus, 'FRIEND');

    // Match outcomes: balanced Chess-style IQ (+2 early win / -1 loss), Level/XP, Rank (+1/-1 star), and Match History
    svc.recordMatchOutcome([
      { matchId: 'm1', name: 'Alice', won: true, rolePlayed: 'L', survived: true },
      { matchId: 'm1', name: 'Bob', won: false, rolePlayed: 'Light Yagami', survived: false },
    ]);
    const aliceAfter = svc.getProfile('Alice', 'Alice')!;
    assert.equal(aliceAfter.gamesPlayed, 1);
    assert.equal(aliceAfter.wins, 1);
    assert.equal(aliceAfter.iq, 87); // balanced early +2 IQ from default 85 baseline
    assert.equal(aliceAfter.rank.totalStars, 1);
    assert.equal(aliceAfter.avatarId, 'UNKNOWN'); // stays blank default until 5 wins
    assert.equal(aliceAfter.matchHistory.length, 1);
    assert.equal(aliceAfter.matchHistory[0].rolePlayed, 'L');
    assert.equal(aliceAfter.matchHistory[0].won, true);

    const bobAfter = svc.getProfile('Bob', 'Bob')!;
    assert.equal(bobAfter.losses, 1);
    assert.equal(bobAfter.iq, 85); // floor-protected at lowest normal human IQ baseline (85)
    assert.equal(bobAfter.rank.totalStars, 0);
    assert.equal(bobAfter.matchHistory.length, 1);

    // 4 more wins (5 total) unlocks Touta Matsuda
    for (let i = 2; i <= 5; i++) {
      svc.recordMatchOutcome([{ matchId: `m${i}`, name: 'Alice', won: true, rolePlayed: 'Watari', survived: true }]);
    }
    const alice5 = svc.getProfile('Alice', 'Alice')!;
    assert.equal(alice5.wins, 5);
    assert.equal(alice5.avatarUnlocks.find((a) => a.id === 'TOUTA_MATSUDA')?.unlocked, true);
    assert.equal(alice5.avatarUnlocks.find((a) => a.id === 'L')?.unlocked, false);
    assert.equal(alice5.avatarUnlocks.find((a) => a.id === 'RYUK')?.unlocked, false); // owner-only

    // Reaching 25 wins increases IQ steadily; additional wins reach 130+ IQ to unlock rare L Lawliet
    for (let i = 6; i <= 25; i++) {
      svc.recordMatchOutcome([{ matchId: `m${i}`, name: 'Alice', won: true, rolePlayed: 'L', survived: true }]);
    }
    const alice25 = svc.getProfile('Alice', 'Alice')!;
    assert.equal(alice25.wins, 25);
    assert.ok(alice25.iq >= 110, `expected IQ >= 110 after 25 wins from 85, got ${alice25.iq}`);
    assert.equal(alice25.matchHistory.length, 20); // capped to latest 20
    assert.equal(alice25.avatarUnlocks.find((a) => a.id === 'L')?.unlocked, false);

    // Push past 130 IQ via more wins -> unlocks rare L Lawliet
    for (let i = 26; i <= 45; i++) {
      svc.recordMatchOutcome([{ matchId: `m${i}`, name: 'Alice', won: true, rolePlayed: 'L', survived: true }]);
    }
    const alice45 = svc.getProfile('Alice', 'Alice')!;
    assert.ok(alice45.iq >= 130, `expected IQ >= 130 after 45 wins from 85, got ${alice45.iq}`);
    assert.equal(alice45.avatarUnlocks.find((a) => a.id === 'L')?.unlocked, true);

    // PRAPTA owner perks: Ryuk avatar, verified badge, all avatars unlocked, IQ 240, max rank & level 200
    const owner = svc.getProfile('PRAPTA', 'Alice')!;
    assert.equal(owner.isVerified, true);
    assert.equal(owner.isOwner, true);
    assert.equal(owner.avatarId, 'RYUK');
    assert.ok(owner.iq >= 240);
    assert.equal(owner.level.level, 200);
    assert.equal(owner.rank.isTopTier, true);
    assert.equal(owner.avatarUnlocks.every((a) => a.unlocked), true);

    // Custom gallery avatar upload + unequip
    const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const customRes = svc.setCustomAvatar('Alice', samplePng);
    assert.equal(customRes.ok, true);
    assert.equal(customRes.profile?.customAvatarUrl, samplePng);
    const badRes = svc.setCustomAvatar('Alice', 'https://evil.example/a.png');
    assert.equal(badRes.ok, false);
    const unequipped = svc.unequipOrClearAvatar('Alice');
    assert.equal(unequipped.ok, true);
    assert.equal(unequipped.profile?.customAvatarUrl, null);
    assert.equal(unequipped.profile?.avatarId, 'UNKNOWN');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AccountService secures local Nickname+Password accounts, supports Guest, defaults permissions on, and strips hashes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dn-acc-'));
  const filePath = path.join(tmpDir, 'accounts.json');
  try {
    const svc = new AccountService({ persistPath: filePath });

    // Owner name PRAPTA is blocked from public registration / guest use
    assert.equal(
      svc.registerLocal({ playerName: 'PRAPTA', password: 'password123' }).ok,
      false,
    );
    assert.equal(svc.createOrResumeGuest({ playerName: 'prapta' }).ok, false);

    // Valid local Nickname + Password registration + login verification
    const reg = svc.registerLocal({
      playerName: 'Near',
      password: 'strongpassword',
      ip: '127.0.0.1',
      device: 'Mobile Chrome',
    });
    assert.equal(reg.ok, true);
    assert.equal(reg.account?.accountType, 'LOCAL');
    assert.equal(reg.account?.permissions.mic, 'granted');
    assert.equal(reg.account?.permissions.notifications, 'granted');
    assert.equal(svc.loginLocal({ playerName: 'Near', password: 'wrongpassword' }).ok, false);
    assert.equal(svc.loginLocal({ playerName: 'Near', password: 'strongpassword' }).ok, true);

    // Guest creation + permissions default to granted
    const guest = svc.createOrResumeGuest({ playerName: 'Mello', ip: '10.0.0.2', device: 'iPhone' });
    assert.equal(guest.ok, true);
    assert.equal(guest.account?.accountType, 'GUEST');
    const perm = svc.updatePermissions({ playerName: 'Mello', mic: 'granted', notifications: 'denied' });
    assert.equal(perm?.permissions.mic, 'granted');
    assert.equal(perm?.permissions.notifications, 'denied');

    // Role promotion works for normal player, blocked for PRAPTA
    assert.equal(svc.setRole('Near', 'ADMIN'), true);
    assert.equal(svc.setRole('PRAPTA', 'PLAYER'), false);

    // Admin snapshot includes pre-seeded PRAPTA owner + Near + Mello and never leaks passwordHash or salt
    const snap = svc.getAdminAccountsSnapshot();
    assert.equal(snap.summary.local, 2); // PRAPTA + Near
    assert.equal(snap.summary.guest, 1); // Mello
    assert.equal(snap.summary.micAllowed, 3);
    for (const acc of snap.accounts) {
      assert.equal('passwordHash' in acc, false);
      assert.equal('salt' in acc, false);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});




