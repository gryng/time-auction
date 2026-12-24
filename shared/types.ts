export type PresetId = 'official' | 'quick' | 'custom';

export type RoundAdvanceMode = 'manual' | 'auto';

export type GamePhase =
  | 'LOBBY'
  | 'READY'
  | 'COUNTDOWN'
  | 'BIDDING'
  | 'ROUND_RESULT'
  | 'GAME_OVER';

export interface RoomConfig {
  preset: PresetId;
  /** Initial time per player in seconds (official: 600 = 10 min) */
  initialTimeSec: number;
  /** Total number of auction rounds (official: 19) */
  totalRounds: number;
  /** Countdown seconds before bidding starts (official: 5) */
  countdownSec: number;
  /** Whether players can see their own remaining time (official: false) */
  showOwnRemainingTime: boolean;
  /** Whether the winning bid time is shown on the scoreboard (official: true) */
  showWinningBidTime: boolean;
  /** Precision in milliseconds for tie detection (e.g., 100 = 0.1s) */
  tiePrecisionMs: 10 | 100 | 1000;
  /** Manual next-round button (for room discussion) or automatic advance */
  roundAdvanceMode: RoundAdvanceMode;
  /** Auto-advance delay in seconds when roundAdvanceMode === 'auto' */
  autoAdvanceSec: number;
  /** Highlight lowest-ranked player as eliminated (official: true) */
  enableElimination: boolean;
  /** Require all eligible players to hold button to start countdown */
  requireAllHoldToStart: boolean;
  /** Default stealth UI enabled on player devices */
  stealthModeDefault: boolean;
  /** DokiDoki mode: random 1-3 badges per round (Round 1 is always 1; 1 most frequent, 3 rarest) */
  dokiDokiMode: boolean;
}

export const PRESET_CONFIGS: Record<Exclude<PresetId, 'custom'>, RoomConfig> = {
  official: {
    preset: 'official',
    initialTimeSec: 600,
    totalRounds: 19,
    countdownSec: 5,
    showOwnRemainingTime: true,
    showWinningBidTime: true,
    tiePrecisionMs: 100,
    roundAdvanceMode: 'manual',
    autoAdvanceSec: 12,
    enableElimination: true,
    requireAllHoldToStart: true,
    stealthModeDefault: true,
    dokiDokiMode: false,
  },
  quick: {
    preset: 'quick',
    initialTimeSec: 300,
    totalRounds: 11,
    countdownSec: 3,
    showOwnRemainingTime: true,
    showWinningBidTime: true,
    tiePrecisionMs: 100,
    roundAdvanceMode: 'manual',
    autoAdvanceSec: 12,
    enableElimination: true,
    requireAllHoldToStart: true,
    stealthModeDefault: true,
    dokiDokiMode: false,
  },
};

export interface PublicPlayer {
  id: string;
  name: string;
  badges: number;
  connected: boolean;
  isHost: boolean;
  /** Only true during READY phase to show who is ready/holding (NOT revealed during COUNTDOWN or BIDDING!) */
  isReadyHolding: boolean;
  /** True when the player has 0ms left at the start of a round (cannot bid anymore) */
  isExhausted: boolean;
}

export interface PublicBidBar {
  rank: number;
  /** Winner's name if isWinner is true; otherwise anonymized ('？？？') */
  label: string;
  /** Relative bar length 0..1 compared to the highest bid in the round (no exact seconds exposed) */
  ratio: number;
  isWinner: boolean;
}

export interface PublicRoundSummary {
  round: number;
  /** Number of victory badges awarded in this round (1, or 1-3 in DokiDoki mode) */
  badgeValue: number;
  winnerId: string | null;
  winnerName: string | null;
  /** Shown if config.showWinningBidTime is true and there was a winner or tie */
  winningBidMs: number | null;
  outcome: 'WINNER' | 'TIE' | 'NO_BID';
  tiedCount: number;
  /** Up to top 3 bidders' anonymized relative bar lengths */
  topBidBars: PublicBidBar[];
}

export interface FullRoundBidEntry {
  playerId: string;
  playerName: string;
  /** null means passed (released during countdown or exhausted) */
  bidMs: number | null;
  remainingAfterMs: number;
  won: boolean;
  autoReleased: boolean;
}

export interface FullRoundLog {
  round: number;
  badgeValue: number;
  outcome: 'WINNER' | 'TIE' | 'NO_BID';
  winnerId: string | null;
  winnerName: string | null;
  winningBidMs: number | null;
  bids: FullRoundBidEntry[];
}

export interface FinalStanding {
  rank: number;
  playerId: string;
  playerName: string;
  badges: number;
  remainingMs: number;
  totalSpentMs: number;
  isWinner: boolean;
  isEliminated: boolean;
}

export interface PersonalState {
  playerId: string;
  /** Only populated if config.showOwnRemainingTime === true OR phase === 'GAME_OVER' */
  remainingMs: number | null;
  isHolding: boolean;
  /** Whether the player has already released/passed in the current round */
  hasReleasedThisRound: boolean;
  /** Whether the player is exhausted (0ms remaining) */
  isExhausted: boolean;
  /** The player's own bid in the most recently finished round (ms), or null if passed */
  lastRoundMyBidMs: number | null;
}

export interface PublicRoomState {
  roomCode: string;
  phase: GamePhase;
  config: RoomConfig;
  hostRole: 'player' | 'monitor';
  currentRound: number;
  /** Number of badges up for grabs in the current round (1, or 1-3 in DokiDoki mode) */
  currentRoundBadges: number;
  players: PublicPlayer[];
  /** Timestamp (ms) when countdown ends (valid in COUNTDOWN phase) */
  countdownEndAt: number | null;
  /** Timestamp (ms) when bidding started (valid in BIDDING phase) */
  biddingStartedAt: number | null;
  /** Server's current timestamp at broadcast time for clock-skew compensation */
  serverNow: number;
  /** Number of active players who have remaining time > 0 */
  eligiblePlayerCount: number;
  /** Number of eligible players currently holding in READY phase (only populated in READY) */
  readyHoldingCount: number;
  lastRoundResult: PublicRoundSummary | null;
  roundHistory: PublicRoundSummary[];
  /** Populated ONLY in GAME_OVER phase */
  finalStandings: FinalStanding[] | null;
  /** Populated ONLY in GAME_OVER phase for post-game review (感想戦) */
  fullRoundLogs: FullRoundLog[] | null;
}

export interface ClientToServerEvents {
  'room:create': (
    payload: {
      hostName: string;
      hostRole: 'player' | 'monitor';
      config: RoomConfig;
    },
    cb: (
      res:
        | { ok: true; roomCode: string; playerId: string | null; token: string }
        | { ok: false; error: string }
    ) => void
  ) => void;

  'room:join': (
    payload: {
      roomCode: string;
      playerName: string;
      token?: string;
    },
    cb: (
      res:
        | { ok: true; roomCode: string; playerId: string; token: string }
        | { ok: false; error: string }
    ) => void
  ) => void;

  'room:join_monitor': (
    payload: {
      roomCode: string;
      token?: string;
    },
    cb: (res: { ok: true; roomCode: string; isHost: boolean } | { ok: false; error: string }) => void
  ) => void;

  'room:update_config': (payload: { roomCode: string; config: RoomConfig }) => void;
  'room:kick_player': (payload: { roomCode: string; targetPlayerId: string }) => void;
  'game:start': (payload: { roomCode: string }) => void;
  'game:force_countdown': (payload: { roomCode: string }) => void;
  'game:next_round': (payload: { roomCode: string }) => void;
  'game:reset_to_lobby': (payload: { roomCode: string }) => void;

  'player:press': (payload: { roomCode: string }) => void;
  'player:release': (payload: { roomCode: string }) => void;
}

export interface ServerToClientEvents {
  'room:state': (state: PublicRoomState) => void;
  'player:personal': (personal: PersonalState) => void;
  'room:error': (payload: { message: string }) => void;
  'room:kicked': () => void;
  'sound:cue': (payload: {
    cue: 'countdown_start' | 'bidding_start' | 'round_end_winner' | 'round_end_nobid' | 'game_over';
  }) => void;
}
