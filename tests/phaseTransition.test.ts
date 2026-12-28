import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computePhaseCountdownVisual,
  createPhaseTransitionCue,
  getPhaseDisplayLabel,
  getPhaseMood,
} from '../src/lib/phaseTransition';

test('getPhaseMood maps Investigation to day, Voting to night, and Resolution to resolution', () => {
  assert.equal(getPhaseMood('INVESTIGATION'), 'day');
  assert.equal(getPhaseMood('VOTING'), 'night');
  assert.equal(getPhaseMood('RESOLUTION'), 'resolution');
  assert.equal(getPhaseMood('LOBBY'), 'lobby');
  assert.equal(getPhaseMood('GAME_OVER'), 'lobby');
});

test('createPhaseTransitionCue generates dramatic Day -> Night Kira Judgment cue', () => {
  const cue = createPhaseTransitionCue('INVESTIGATION', 1, 'VOTING', 1, 'm1');
  assert.ok(cue);
  assert.equal(cue.mood, 'night');
  assert.equal(cue.title, 'Night Judgment');
  assert.deepEqual(cue.countdownSteps, [3, 2, 1]);
  assert.equal(cue.id, 'm1:VOTING:1');
});

test('createPhaseTransitionCue generates Day Discussion cue on subsequent rounds and ignores repeats', () => {
  const same = createPhaseTransitionCue('INVESTIGATION', 2, 'INVESTIGATION', 2, 'm2');
  assert.equal(same, null);

  const lobby = createPhaseTransitionCue('GAME_OVER', 2, 'LOBBY', 0, 'm2');
  assert.equal(lobby, null);

  const r1 = createPhaseTransitionCue(null, null, 'INVESTIGATION', 1, 'm2');
  assert.equal(r1?.mood, 'day');
  assert.equal(r1?.title, 'Investigation Begins');

  const r2 = createPhaseTransitionCue('RESOLUTION', 1, 'INVESTIGATION', 2, 'm2');
  assert.equal(r2?.mood, 'day');
  assert.equal(r2?.title, 'Day Discussion');
  assert.equal(getPhaseDisplayLabel('VOTING'), 'Night · Kira Judgment');
});

test('computePhaseCountdownVisual clamps progress and flags urgent/critical/center stamp thresholds', () => {
  const normal = computePhaseCountdownVisual(45_000, 90);
  assert.equal(normal.remainingSec, 45);
  assert.equal(normal.progress, 0.5);
  assert.equal(normal.isUrgent, false);
  assert.equal(normal.isCritical, false);
  assert.equal(normal.showCenterStamp, false);

  const urgent = computePhaseCountdownVisual(10_000, 90);
  assert.equal(urgent.remainingSec, 10);
  assert.equal(urgent.isUrgent, true);
  assert.equal(urgent.isCritical, false);
  assert.equal(urgent.showCenterStamp, true);

  const critical = computePhaseCountdownVisual(3_200, 60);
  assert.equal(critical.remainingSec, 4);
  assert.equal(critical.isUrgent, true);
  assert.equal(critical.isCritical, true);
  assert.equal(critical.showCenterStamp, true);

  const zero = computePhaseCountdownVisual(-500, 60);
  assert.equal(zero.remainingSec, 0);
  assert.equal(zero.progress, 0);
  assert.equal(zero.showCenterStamp, false);
});
