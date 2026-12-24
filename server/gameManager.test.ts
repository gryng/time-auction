import test from 'node:test';
import assert from 'node:assert/strict';
import { GameManager } from './gameManager.js';
import { PRESET_CONFIGS, RoomConfig } from '../shared/types.js';

function createTestHarness(configOverrides: Partial<RoomConfig> = {}) {
  let now = 1_000_000;
  const cues: string[] = [];
  const gm = new GameManager(
    {
      onRoomUpdate: () => {},
      onSoundCue: (_code, cue) => cues.push(cue),
    },
    {
      nowFn: () => now,
      autoTick: false,
    }
  );
  const config: RoomConfig = {
    ...PRESET_CONFIGS.official,
    initialTimeSec: 10,
    totalRounds: 3,
    countdownSec: 5,
    tiePrecisionMs: 100,
    ...configOverrides,
  };
  return {
    gm,
    config,
    cues,
    advance(ms: number) {
      now += ms;
      gm.tickAll();
    },
  };
}

test('All-pay auction: winner gets badge, loser still pays bid time, hidden time respected', () => {
  const { gm, config, advance } = createTestHarness({ showOwnRemainingTime: false });
  const { roomCode, playerId: p1Id } = gm.createRoom('s1', 'Alice', 'player', config);
  const joinRes = gm.joinRoom('s2', roomCode, 'Bob');
  assert.equal(joinRes.ok, true);
  if (!joinRes.ok) return;
  const p2Id = joinRes.playerId;

  assert.equal(gm.startGame('s1', roomCode), null);
  assert.equal(gm.getPublicState(roomCode)?.phase, 'READY');

  // Both hold to trigger 5s countdown
  gm.pressButton('s1', roomCode);
  gm.pressButton('s2', roomCode);
  assert.equal(gm.getPublicState(roomCode)?.phase, 'COUNTDOWN');

  // Advance 5000ms -> BIDDING starts
  advance(5000);
  assert.equal(gm.getPublicState(roomCode)?.phase, 'BIDDING');

  // Alice releases at 2.0s, Bob releases at 3.5s
  advance(2000);
  gm.releaseButton('s1', roomCode);
  assert.equal(gm.getPublicState(roomCode)?.phase, 'BIDDING');

  advance(1500);
  gm.releaseButton('s2', roomCode);
  const state = gm.getPublicState(roomCode)!;
  assert.equal(state.phase, 'ROUND_RESULT');
  assert.equal(state.lastRoundResult?.outcome, 'WINNER');
  assert.equal(state.lastRoundResult?.winnerId, p2Id);
  assert.equal(state.lastRoundResult?.winningBidMs, 3500);
  assert.equal(state.lastRoundResult?.topBidBars.length, 2);
  assert.equal(state.lastRoundResult?.topBidBars[0].label, 'Bob');
  assert.equal(state.lastRoundResult?.topBidBars[0].ratio, 1);
  assert.equal(state.lastRoundResult?.topBidBars[1].label, '？？？');
  assert.equal(state.lastRoundResult?.topBidBars[1].ratio, Math.round((2000 / 3500) * 1000) / 1000);

  // Hidden remaining time during game
  assert.equal(gm.getPersonalState(roomCode, p1Id!)?.remainingMs, null);
  assert.equal(gm.getPersonalState(roomCode, p1Id!)?.lastRoundMyBidMs, 2000);
  assert.equal(gm.getPersonalState(roomCode, p2Id)?.lastRoundMyBidMs, 3500);
});

test('Pass during countdown deducts 0ms and tie results in NO badge', () => {
  const { gm, config, advance } = createTestHarness({
    initialTimeSec: 10,
    totalRounds: 2,
    showOwnRemainingTime: true,
    tiePrecisionMs: 100,
  });
  const { roomCode, playerId: p1Id } = gm.createRoom('s1', 'Alice', 'player', config);
  const join2 = gm.joinRoom('s2', roomCode, 'Bob');
  const join3 = gm.joinRoom('s3', roomCode, 'Charlie');
  assert.equal(join2.ok && join3.ok, true);
  if (!join2.ok || !join3.ok) return;

  gm.startGame('s1', roomCode);
  gm.pressButton('s1', roomCode);
  gm.pressButton('s2', roomCode);
  gm.pressButton('s3', roomCode);

  // Charlie releases during countdown -> PASS
  advance(2000);
  gm.releaseButton('s3', roomCode);

  // Countdown ends -> BIDDING
  advance(3000);
  assert.equal(gm.getPublicState(roomCode)?.phase, 'BIDDING');

  // Alice and Bob release within the same 100ms bucket (1010ms and 1050ms) -> TIE
  advance(1010);
  gm.releaseButton('s1', roomCode);
  advance(40);
  gm.releaseButton('s2', roomCode);

  const state = gm.getPublicState(roomCode)!;
  assert.equal(state.phase, 'ROUND_RESULT');
  assert.equal(state.lastRoundResult?.outcome, 'TIE');
  assert.equal(state.lastRoundResult?.winnerId, null);

  // Charlie paid 0ms; Alice & Bob paid their bid times
  assert.equal(gm.getPersonalState(roomCode, join3.playerId)?.remainingMs, 10000);
  assert.equal(gm.getPersonalState(roomCode, p1Id!)?.remainingMs, 8990);
  assert.equal(gm.getPersonalState(roomCode, join2.playerId)?.remainingMs, 8950);
});

test('Auto-release when remaining time hits 0 and final tiebreaker by remaining time', () => {
  const { gm, config, advance } = createTestHarness({
    initialTimeSec: 10,
    totalRounds: 2,
    showOwnRemainingTime: true,
  });
  const { roomCode, playerId: p1Id } = gm.createRoom('s1', 'Alice', 'player', config);
  const join2 = gm.joinRoom('s2', roomCode, 'Bob');
  assert.equal(join2.ok, true);
  if (!join2.ok) return;
  const p2Id = join2.playerId;

  gm.startGame('s1', roomCode);

  // Round 1: Alice bids 10.0s (auto-released at 0 remaining), Bob passes
  gm.pressButton('s1', roomCode);
  gm.pressButton('s2', roomCode);
  advance(1000);
  gm.releaseButton('s2', roomCode); // Bob passes
  advance(4000); // Bidding starts
  advance(10050); // Alice hits 0ms and auto-releases!

  let state = gm.getPublicState(roomCode)!;
  assert.equal(state.phase, 'ROUND_RESULT');
  assert.equal(state.lastRoundResult?.winnerId, p1Id);
  assert.equal(gm.getPersonalState(roomCode, p1Id!)?.remainingMs, 0);

  // Round 2: Alice is exhausted, so only Bob needs to hold!
  gm.nextRound('s1', roomCode);
  state = gm.getPublicState(roomCode)!;
  assert.equal(state.phase, 'READY');
  assert.equal(state.eligiblePlayerCount, 1);

  gm.pressButton('s2', roomCode);
  assert.equal(gm.getPublicState(roomCode)?.phase, 'COUNTDOWN');
  advance(5000);
  advance(1000);
  gm.releaseButton('s2', roomCode); // Bob wins with 1.0s, has 4.0s left

  // Advance to GAME_OVER
  gm.nextRound('s1', roomCode);
  state = gm.getPublicState(roomCode)!;
  assert.equal(state.phase, 'GAME_OVER');
  assert.ok(state.finalStandings);
  // Both have 1 badge, Bob has 4000ms left vs Alice 0ms -> Bob wins, Alice eliminated!
  assert.equal(state.finalStandings[0].playerId, p2Id);
  assert.equal(state.finalStandings[0].isWinner, true);
  assert.equal(state.finalStandings[1].playerId, p1Id);
  assert.equal(state.finalStandings[1].isEliminated, true);
  assert.equal(state.fullRoundLogs?.length, 2);
});

test('DokiDoki mode: Round 1 is always 1, count(1) > count(2) > count(3) >= 1, and awards badgeValue', async () => {
  const { generateDokiDokiDeck } = await import('./gameManager.js');

  for (const total of [11, 19]) {
    const deck = generateDokiDokiDeck(total, true);
    assert.equal(deck.length, total);
    assert.equal(deck[0], 1, 'Round 1 must always be 1 badge');
    const c1 = deck.filter((v) => v === 1).length;
    const c2 = deck.filter((v) => v === 2).length;
    const c3 = deck.filter((v) => v === 3).length;
    assert.ok(c1 > c2, `Expected count(1)=${c1} > count(2)=${c2}`);
    assert.ok(c2 > c3, `Expected count(2)=${c2} > count(3)=${c3}`);
    assert.ok(c3 >= 1, `Expected count(3)=${c3} >= 1`);
  }

  // Verify GameManager awards the exact round badgeValue
  const { gm, config, advance } = createTestHarness({
    initialTimeSec: 30,
    totalRounds: 6,
    dokiDokiMode: true,
  });
  const { roomCode } = gm.createRoom('s1', 'Alice', 'player', config);
  const join2 = gm.joinRoom('s2', roomCode, 'Bob');
  assert.equal(join2.ok, true);
  if (!join2.ok) return;

  gm.startGame('s1', roomCode);
  assert.equal(gm.getPublicState(roomCode)?.currentRoundBadges, 1);

  let expectedAliceBadges = 0;
  for (let r = 1; r <= 6; r++) {
    const badgeVal = gm.getPublicState(roomCode)!.currentRoundBadges;
    gm.pressButton('s1', roomCode);
    gm.pressButton('s2', roomCode);
    advance(1000);
    gm.releaseButton('s2', roomCode); // Bob passes
    advance(4000);
    advance(500);
    gm.releaseButton('s1', roomCode); // Alice wins
    expectedAliceBadges += badgeVal;

    const st = gm.getPublicState(roomCode)!;
    assert.equal(st.lastRoundResult?.badgeValue, badgeVal);
    assert.equal(st.players[0].badges, expectedAliceBadges);
    gm.nextRound('s1', roomCode);
  }
  assert.ok(expectedAliceBadges > 6, 'DokiDoki mode should award >6 total badges across 6 rounds');
});

