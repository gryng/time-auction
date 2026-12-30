import {
  FinalStanding,
  FullRoundBidEntry,
  FullRoundLog,
  GamePhase,
  PersonalState,
  PublicPlayer,
  PublicRoomState,
  PublicRoundSummary,
  RoomConfig,
} from '../shared/types.js';

interface InternalPlayer {
  id: string;
  name: string;
  token: string;
  socketId: string | null;
  connected: boolean;
  isHost: boolean;
  badges: number;
  remainingMs: number;
  isHolding: boolean;
  isBiddingThisRound: boolean;
  hasReleasedThisRound: boolean;
  currentRoundBidMs: number | null;
  currentRoundAutoReleased: boolean;
  lastRoundMyBidMs: number | null;
}

interface InternalRoom {
  roomCode: string;
  phase: GamePhase;
  config: RoomConfig;
  hostRole: 'player' | 'monitor';
  hostToken: string;
  hostSocketId: string | null;
  currentRound: number;
  roundBadgeDeck: number[];
  players: InternalPlayer[];
  countdownEndAt: number | null;
  biddingStartedAt: number | null;
  lastRoundResult: PublicRoundSummary | null;
  roundHistory: PublicRoundSummary[];
  fullRoundLogs: FullRoundLog[];
  finalStandings: FinalStanding[] | null;
  autoAdvanceTimer: ReturnType<typeof setTimeout> | null;
  createdAt: number;
  lastActivityAt: number;
}

export interface GameManagerCallbacks {
  onRoomUpdate: (roomCode: string) => void;
  onSoundCue: (
    roomCode: string,
    cue: 'countdown_start' | 'bidding_start' | 'round_end_winner' | 'round_end_nobid' | 'game_over'
  ) => void;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateRoomCode(existing: Set<string> = new Set()): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    if (!existing.has(code)) return code;
  }
  return randomHex(2).toUpperCase();
}

function generateToken(): string {
  return randomHex(12);
}

/**
 * Generates a per-round badge deck for DokiDoki mode:
 * - Round 1 is ALWAYS 1.
 * - Rounds 2..N randomly vary between 1, 2, and 3.
 * - Guaranteed count(1) > count(2) > count(3) >= 1 for totalRounds >= 6.
 */
export function generateDokiDokiDeck(totalRounds: number, enabled: boolean): number[] {
  const n = Math.max(1, Math.round(totalRounds));
  if (!enabled || n === 1) {
    return Array(n).fill(1);
  }

  let c3 = 0;
  let c2 = 0;
  if (n >= 6) {
    c3 = Math.max(1, Math.floor(n * 0.14));
    c2 = Math.max(c3 + 1, Math.floor(n * 0.28));
    while (n - c2 - c3 <= c2 && c2 > c3 + 1) {
      c2 -= 1;
    }
    while (n - c2 - c3 <= c2 && c3 > 1) {
      c3 -= 1;
      if (c2 > c3 + 1) c2 -= 1;
    }
  } else if (n >= 4) {
    c3 = 1;
    c2 = 1;
  } else if (n === 3) {
    c2 = 1;
  } else if (n === 2) {
    c2 = 1;
  }

  const c1 = Math.max(1, n - c2 - c3);
  const rest: number[] = [
    ...Array(Math.max(0, c1 - 1)).fill(1),
    ...Array(c2).fill(2),
    ...Array(c3).fill(3),
  ];

  // Fisher-Yates shuffle for rounds 2..N
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }

  return [1, ...rest];
}

function sanitizeConfig(input: RoomConfig): RoomConfig {
  const initialTimeSec = Math.max(10, Math.min(3600, Math.round(input.initialTimeSec || 600)));
  const totalRounds = Math.max(1, Math.min(30, Math.round(input.totalRounds || 19)));
  const countdownSec = Math.max(1, Math.min(15, Math.round(input.countdownSec || 5)));
  const autoAdvanceSec = Math.max(8, Math.min(30, Math.round(input.autoAdvanceSec || 12)));
  const tiePrecisionMs: 10 | 100 | 1000 =
    input.tiePrecisionMs === 10 || input.tiePrecisionMs === 1000 ? input.tiePrecisionMs : 100;

  return {
    preset: input.preset === 'official' || input.preset === 'quick' ? input.preset : 'custom',
    initialTimeSec,
    totalRounds,
    countdownSec,
    showOwnRemainingTime: Boolean(input.showOwnRemainingTime),
    showWinningBidTime: Boolean(input.showWinningBidTime),
    tiePrecisionMs,
    roundAdvanceMode: input.roundAdvanceMode === 'auto' ? 'auto' : 'manual',
    autoAdvanceSec,
    enableElimination: Boolean(input.enableElimination),
    requireAllHoldToStart: Boolean(input.requireAllHoldToStart),
    stealthModeDefault: Boolean(input.stealthModeDefault),
    dokiDokiMode: Boolean(input.dokiDokiMode),
  };
}

export class GameManager {
  private rooms = new Map<string, InternalRoom>();
  private socketToRoom = new Map<string, { roomCode: string; playerId: string | null; isMonitor: boolean }>();
  private callbacks: GameManagerCallbacks;
  private nowFn: () => number;
  private tickInterval: ReturnType<typeof setInterval> | null = null;

  constructor(callbacks: GameManagerCallbacks, options?: { nowFn?: () => number; autoTick?: boolean }) {
    this.callbacks = callbacks;
    this.nowFn = options?.nowFn ?? (() => Date.now());
    if (options?.autoTick !== false) {
      this.tickInterval = setInterval(() => this.tickAll(), 25);
    }
  }

  public destroy(): void {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    for (const room of this.rooms.values()) {
      if (room.autoAdvanceTimer) {
        clearTimeout(room.autoAdvanceTimer);
      }
    }
  }

  public createRoom(
    socketId: string,
    hostName: string,
    hostRole: 'player' | 'monitor',
    rawConfig: RoomConfig,
    forcedRoomCode?: string
  ): { roomCode: string; playerId: string | null; token: string } {
    const config = sanitizeConfig(rawConfig);
    const roomCode = forcedRoomCode
      ? forcedRoomCode.trim().toUpperCase()
      : generateRoomCode(new Set(this.rooms.keys()));
    const token = generateToken();
    const now = this.nowFn();

    const players: InternalPlayer[] = [];
    let playerId: string | null = null;

    if (hostRole === 'player') {
      playerId = generateToken().slice(0, 10);
      players.push({
        id: playerId,
        name: hostName.trim().slice(0, 16) || 'ホスト',
        token,
        socketId,
        connected: true,
        isHost: true,
        badges: 0,
        remainingMs: config.initialTimeSec * 1000,
        isHolding: false,
        isBiddingThisRound: false,
        hasReleasedThisRound: false,
        currentRoundBidMs: null,
        currentRoundAutoReleased: false,
        lastRoundMyBidMs: null,
      });
    }

    const room: InternalRoom = {
      roomCode,
      phase: 'LOBBY',
      config,
      hostRole,
      hostToken: token,
      hostSocketId: socketId,
      currentRound: 0,
      roundBadgeDeck: [],
      players,
      countdownEndAt: null,
      biddingStartedAt: null,
      lastRoundResult: null,
      roundHistory: [],
      fullRoundLogs: [],
      finalStandings: null,
      autoAdvanceTimer: null,
      createdAt: now,
      lastActivityAt: now,
    };

    this.rooms.set(roomCode, room);
    this.socketToRoom.set(socketId, {
      roomCode,
      playerId,
      isMonitor: hostRole === 'monitor',
    });

    this.callbacks.onRoomUpdate(roomCode);
    return { roomCode, playerId, token };
  }

  public joinRoom(
    socketId: string,
    rawRoomCode: string,
    playerName: string,
    existingToken?: string
  ): { ok: true; roomCode: string; playerId: string; token: string } | { ok: false; error: string } {
    const roomCode = rawRoomCode.trim().toUpperCase();
    const room = this.rooms.get(roomCode);
    if (!room) {
      return { ok: false, error: 'ルームが見つかりません。コードを確認してください。' };
    }

    // Attempt token-based reconnection first (works in any phase)
    if (existingToken) {
      const existing = room.players.find((p) => p.token === existingToken);
      if (existing) {
        existing.socketId = socketId;
        existing.connected = true;
        if (existing.isHost) {
          room.hostSocketId = socketId;
        }
        this.socketToRoom.set(socketId, {
          roomCode,
          playerId: existing.id,
          isMonitor: false,
        });
        room.lastActivityAt = this.nowFn();
        this.callbacks.onRoomUpdate(roomCode);
        return { ok: true, roomCode, playerId: existing.id, token: existing.token };
      }
    }

    // Reconnect by stable client identifier (e.g. Firebase Anonymous Auth UID) in any phase
    // Prevents duplicate zombie seats on re-join or cleared localStorage
    const cleanName = playerName.trim().slice(0, 16);
    if (socketId && socketId !== 'HOST_LOCAL') {
      const sameClient = room.players.find((p) => p.socketId === socketId);
      if (sameClient) {
        sameClient.connected = true;
        if (room.phase === 'LOBBY' && cleanName && cleanName !== sameClient.name) {
          const duplicateOther = room.players.some((p) => p.id !== sameClient.id && p.name === cleanName);
          sameClient.name = duplicateOther ? sameClient.name : cleanName;
        }
        this.socketToRoom.set(socketId, {
          roomCode,
          playerId: sameClient.id,
          isMonitor: false,
        });
        room.lastActivityAt = this.nowFn();
        this.callbacks.onRoomUpdate(roomCode);
        return { ok: true, roomCode, playerId: sameClient.id, token: sameClient.token };
      }
    }

    // Fallback: if game already started, allow reclaiming a disconnected player's seat by exact name
    if (room.phase !== 'LOBBY') {
      const disconnectedMatch = room.players.find((p) => !p.connected && p.name === cleanName);
      if (disconnectedMatch) {
        disconnectedMatch.socketId = socketId;
        disconnectedMatch.connected = true;
        this.socketToRoom.set(socketId, {
          roomCode,
          playerId: disconnectedMatch.id,
          isMonitor: false,
        });
        room.lastActivityAt = this.nowFn();
        this.callbacks.onRoomUpdate(roomCode);
        return {
          ok: true,
          roomCode,
          playerId: disconnectedMatch.id,
          token: disconnectedMatch.token,
        };
      }
      return { ok: false, error: 'ゲームはすでに開始されています。観戦モニターとして参加できます。' };
    }

    if (room.players.length >= 12) {
      return { ok: false, error: 'ルームが満員です（最大12人）。' };
    }

    if (!cleanName) {
      return { ok: false, error: 'プレイヤー名を入力してください。' };
    }

    const duplicate = room.players.some((p) => p.name === cleanName);
    const finalName = duplicate ? `${cleanName}#${room.players.length + 1}` : cleanName;

    const playerId = generateToken().slice(0, 10);
    const token = generateToken();
    room.players.push({
      id: playerId,
      name: finalName,
      token,
      socketId,
      connected: true,
      isHost: false,
      badges: 0,
      remainingMs: room.config.initialTimeSec * 1000,
      isHolding: false,
      isBiddingThisRound: false,
      hasReleasedThisRound: false,
      currentRoundBidMs: null,
      currentRoundAutoReleased: false,
      lastRoundMyBidMs: null,
    });

    this.socketToRoom.set(socketId, {
      roomCode,
      playerId,
      isMonitor: false,
    });
    room.lastActivityAt = this.nowFn();
    this.callbacks.onRoomUpdate(roomCode);
    return { ok: true, roomCode, playerId, token };
  }

  public joinMonitor(
    socketId: string,
    rawRoomCode: string,
    existingToken?: string
  ): { ok: true; roomCode: string; isHost: boolean } | { ok: false; error: string } {
    const roomCode = rawRoomCode.trim().toUpperCase();
    const room = this.rooms.get(roomCode);
    if (!room) {
      return { ok: false, error: 'ルームが見つかりません。コードを確認してください。' };
    }

    const isHost = Boolean(existingToken && existingToken === room.hostToken && room.hostRole === 'monitor');
    if (isHost) {
      room.hostSocketId = socketId;
    }

    this.socketToRoom.set(socketId, {
      roomCode,
      playerId: null,
      isMonitor: true,
    });
    room.lastActivityAt = this.nowFn();
    this.callbacks.onRoomUpdate(roomCode);
    return { ok: true, roomCode, isHost };
  }

  public handleDisconnect(socketId: string): void {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(ref.roomCode);
    if (!room) return;

    if (ref.playerId) {
      const player = room.players.find((p) => p.id === ref.playerId);
      if (player && player.socketId === socketId) {
        player.connected = false;
        player.socketId = null;
        // If disconnected during READY or COUNTDOWN, treat as released
        if (room.phase === 'READY' || room.phase === 'COUNTDOWN') {
          player.isHolding = false;
        }
        // Note: During BIDDING, we do NOT immediately force-release on brief disconnect
        // so brief Wi-Fi hiccups don't ruin a bid; if they stay disconnected, their remainingMs cap protects the game.
        // However, if they reconnect, they can release immediately.
        this.callbacks.onRoomUpdate(room.roomCode);
      }
    }
  }

  public updateConfig(socketId: string, rawRoomCode: string, rawConfig: RoomConfig): string | null {
    const room = this.getHostRoom(socketId, rawRoomCode);
    if (!room) return 'ホスト権限がありません。';
    if (room.phase !== 'LOBBY') return 'ゲーム中はルールを変更できません。';

    room.config = sanitizeConfig(rawConfig);
    for (const p of room.players) {
      p.remainingMs = room.config.initialTimeSec * 1000;
    }
    room.lastActivityAt = this.nowFn();
    this.callbacks.onRoomUpdate(room.roomCode);
    return null;
  }

  public kickPlayer(socketId: string, rawRoomCode: string, targetPlayerId: string): { kickedSocketId: string | null; error: string | null } {
    const room = this.getHostRoom(socketId, rawRoomCode);
    if (!room) return { kickedSocketId: null, error: 'ホスト権限がありません。' };
    if (room.phase !== 'LOBBY') return { kickedSocketId: null, error: 'ロビー中のみ退出させられます。' };

    const idx = room.players.findIndex((p) => p.id === targetPlayerId && !p.isHost);
    if (idx === -1) return { kickedSocketId: null, error: '対象プレイヤーが見つかりません。' };

    const [removed] = room.players.splice(idx, 1);
    if (removed.socketId) {
      this.socketToRoom.delete(removed.socketId);
    }
    this.callbacks.onRoomUpdate(room.roomCode);
    return { kickedSocketId: removed.socketId, error: null };
  }

  public startGame(socketId: string, rawRoomCode: string): string | null {
    const room = this.getHostRoom(socketId, rawRoomCode);
    if (!room) return 'ホスト権限がありません。';
    if (room.phase !== 'LOBBY') return 'すでにゲームが進行中です。';
    if (room.players.length < 2) return '2人以上のプレイヤーが必要です。';

    this.clearAutoAdvance(room);
    room.currentRound = 0;
    room.roundBadgeDeck = generateDokiDokiDeck(room.config.totalRounds, room.config.dokiDokiMode);
    room.roundHistory = [];
    room.fullRoundLogs = [];
    room.lastRoundResult = null;
    room.finalStandings = null;

    for (const p of room.players) {
      p.badges = 0;
      p.remainingMs = room.config.initialTimeSec * 1000;
      p.isHolding = false;
      p.isBiddingThisRound = false;
      p.hasReleasedThisRound = false;
      p.currentRoundBidMs = null;
      p.currentRoundAutoReleased = false;
      p.lastRoundMyBidMs = null;
    }

    this.prepareNextRound(room);
    return null;
  }

  public forceStartCountdown(socketId: string, rawRoomCode: string): string | null {
    const room = this.getHostRoom(socketId, rawRoomCode);
    if (!room) return 'ホスト権限がありません。';
    if (room.phase !== 'READY') return '準備フェーズではありません。';

    this.beginCountdown(room);
    return null;
  }

  public nextRound(socketId: string, rawRoomCode: string): string | null {
    const room = this.getHostRoom(socketId, rawRoomCode);
    if (!room) return 'ホスト権限がありません。';
    if (room.phase !== 'ROUND_RESULT') return 'ラウンド結果画面ではありません。';

    this.clearAutoAdvance(room);
    this.advanceAfterRoundResult(room);
    return null;
  }

  public resetToLobby(socketId: string, rawRoomCode: string): string | null {
    const room = this.getHostRoom(socketId, rawRoomCode);
    if (!room) return 'ホスト権限がありません。';

    this.clearAutoAdvance(room);
    room.phase = 'LOBBY';
    room.currentRound = 0;
    room.roundBadgeDeck = [];
    room.countdownEndAt = null;
    room.biddingStartedAt = null;
    room.lastRoundResult = null;
    room.roundHistory = [];
    room.fullRoundLogs = [];
    room.finalStandings = null;

    for (const p of room.players) {
      p.badges = 0;
      p.remainingMs = room.config.initialTimeSec * 1000;
      p.isHolding = false;
      p.isBiddingThisRound = false;
      p.hasReleasedThisRound = false;
      p.currentRoundBidMs = null;
      p.currentRoundAutoReleased = false;
      p.lastRoundMyBidMs = null;
    }

    room.lastActivityAt = this.nowFn();
    this.callbacks.onRoomUpdate(room.roomCode);
    return null;
  }

  public pressButton(socketId: string, rawRoomCode: string): void {
    const ref = this.socketToRoom.get(socketId);
    if (!ref || !ref.playerId) return;
    const room = this.rooms.get(rawRoomCode.trim().toUpperCase());
    if (!room || room.roomCode !== ref.roomCode) return;

    const player = room.players.find((p) => p.id === ref.playerId);
    if (!player || player.remainingMs <= 0) return;

    if (room.phase === 'READY') {
      if (!player.isHolding) {
        player.isHolding = true;
        room.lastActivityAt = this.nowFn();

        if (room.config.requireAllHoldToStart) {
          const eligible = room.players.filter((p) => p.remainingMs > 0);
          if (eligible.length > 0 && eligible.every((p) => p.isHolding)) {
            this.beginCountdown(room);
            return;
          }
        }
        this.callbacks.onRoomUpdate(room.roomCode);
      }
    } else if (room.phase === 'COUNTDOWN') {
      // Allow re-holding before countdown hits 0
      if (!player.isHolding) {
        player.isHolding = true;
        this.callbacks.onRoomUpdate(room.roomCode);
      }
    }
    // During BIDDING, pressing again is NOT allowed once released
  }

  public releaseButton(socketId: string, rawRoomCode: string): void {
    const ref = this.socketToRoom.get(socketId);
    if (!ref || !ref.playerId) return;
    const room = this.rooms.get(rawRoomCode.trim().toUpperCase());
    if (!room || room.roomCode !== ref.roomCode) return;

    const player = room.players.find((p) => p.id === ref.playerId);
    if (!player) return;

    if (room.phase === 'READY') {
      if (player.isHolding) {
        player.isHolding = false;
        this.callbacks.onRoomUpdate(room.roomCode);
      }
    } else if (room.phase === 'COUNTDOWN') {
      // Releasing during countdown = PASS (0ms deducted)
      if (player.isHolding) {
        player.isHolding = false;
        this.callbacks.onRoomUpdate(room.roomCode);
      }
    } else if (room.phase === 'BIDDING') {
      if (player.isBiddingThisRound && !player.hasReleasedThisRound && room.biddingStartedAt !== null) {
        const now = this.nowFn();
        const elapsed = Math.max(1, now - room.biddingStartedAt);
        const bidMs = Math.min(player.remainingMs, elapsed);
        player.remainingMs = Math.max(0, player.remainingMs - bidMs);
        player.currentRoundBidMs = bidMs;
        player.currentRoundAutoReleased = bidMs >= player.remainingMs + bidMs && player.remainingMs === 0 && elapsed >= bidMs;
        player.isHolding = false;
        player.hasReleasedThisRound = true;
        room.lastActivityAt = now;

        const stillBidding = room.players.some((p) => p.isBiddingThisRound && !p.hasReleasedThisRound);
        if (!stillBidding) {
          this.finalizeRound(room);
        } else {
          // Only notify the releasing player's personal state; do NOT leak to others!
          this.callbacks.onRoomUpdate(room.roomCode);
        }
      }
    }
  }

  public tickAll(): void {
    const now = this.nowFn();
    for (const room of this.rooms.values()) {
      this.tickRoom(room, now);
    }
    // Clean up abandoned rooms older than 6 hours
    for (const [code, room] of this.rooms.entries()) {
      if (now - room.lastActivityAt > 6 * 60 * 60 * 1000) {
        this.clearAutoAdvance(room);
        this.rooms.delete(code);
      }
    }
  }

  private tickRoom(room: InternalRoom, now: number): void {
    if (room.phase === 'COUNTDOWN' && room.countdownEndAt !== null) {
      if (now >= room.countdownEndAt) {
        this.beginBidding(room, room.countdownEndAt);
      }
    } else if (room.phase === 'BIDDING' && room.biddingStartedAt !== null) {
      const elapsed = now - room.biddingStartedAt;
      let anyAutoReleased = false;
      for (const p of room.players) {
        if (p.isBiddingThisRound && !p.hasReleasedThisRound && elapsed >= p.remainingMs) {
          p.currentRoundBidMs = p.remainingMs;
          p.remainingMs = 0;
          p.currentRoundAutoReleased = true;
          p.isHolding = false;
          p.hasReleasedThisRound = true;
          anyAutoReleased = true;
        }
      }

      if (anyAutoReleased) {
        const stillBidding = room.players.some((p) => p.isBiddingThisRound && !p.hasReleasedThisRound);
        if (!stillBidding) {
          this.finalizeRound(room);
        } else {
          this.callbacks.onRoomUpdate(room.roomCode);
        }
      }
    }
  }

  private prepareNextRound(room: InternalRoom): void {
    const eligible = room.players.filter((p) => p.remainingMs > 0);
    if (room.currentRound >= room.config.totalRounds || eligible.length === 0) {
      this.finishGame(room);
      return;
    }

    room.currentRound += 1;
    room.phase = 'READY';
    room.countdownEndAt = null;
    room.biddingStartedAt = null;
    room.lastRoundResult = null;

    for (const p of room.players) {
      p.isHolding = false;
      p.isBiddingThisRound = false;
      p.hasReleasedThisRound = false;
      p.currentRoundBidMs = null;
      p.currentRoundAutoReleased = false;
    }

    room.lastActivityAt = this.nowFn();
    this.callbacks.onRoomUpdate(room.roomCode);
  }

  private beginCountdown(room: InternalRoom): void {
    const now = this.nowFn();
    room.phase = 'COUNTDOWN';
    room.countdownEndAt = now + room.config.countdownSec * 1000;
    room.biddingStartedAt = null;
    room.lastActivityAt = now;

    this.callbacks.onSoundCue(room.roomCode, 'countdown_start');
    this.callbacks.onRoomUpdate(room.roomCode);
  }

  private beginBidding(room: InternalRoom, startedAt: number): void {
    room.phase = 'BIDDING';
    room.countdownEndAt = null;
    room.biddingStartedAt = startedAt;

    let activeBidders = 0;
    for (const p of room.players) {
      if (p.isHolding && p.remainingMs > 0) {
        p.isBiddingThisRound = true;
        p.hasReleasedThisRound = false;
        p.currentRoundBidMs = null;
        p.currentRoundAutoReleased = false;
        activeBidders += 1;
      } else {
        p.isHolding = false;
        p.isBiddingThisRound = false;
        p.hasReleasedThisRound = true;
        p.currentRoundBidMs = null;
        p.currentRoundAutoReleased = false;
      }
    }

    room.lastActivityAt = startedAt;
    if (activeBidders === 0) {
      this.finalizeRound(room);
      return;
    }

    this.callbacks.onSoundCue(room.roomCode, 'bidding_start');
    this.callbacks.onRoomUpdate(room.roomCode);
  }

  private finalizeRound(room: InternalRoom): void {
    const precision = room.config.tiePrecisionMs;
    const bidders = room.players.filter((p) => p.currentRoundBidMs !== null && p.currentRoundBidMs > 0);

    let outcome: 'WINNER' | 'TIE' | 'NO_BID' = 'NO_BID';
    let winner: InternalPlayer | null = null;
    const badgeValue = room.roundBadgeDeck[room.currentRound - 1] ?? 1;
    let winningBidMs: number | null = null;
    let tiedCount = 0;

    if (bidders.length > 0) {
      let maxBucket = -1;
      for (const b of bidders) {
        const bucket = Math.floor((b.currentRoundBidMs as number) / precision);
        if (bucket > maxBucket) {
          maxBucket = bucket;
        }
      }
      const topBidders = bidders.filter((b) => Math.floor((b.currentRoundBidMs as number) / precision) === maxBucket);
      const maxExactMs = Math.max(...topBidders.map((b) => b.currentRoundBidMs as number));

      if (topBidders.length === 1) {
        outcome = 'WINNER';
        winner = topBidders[0];
        winner.badges += badgeValue;
        winningBidMs = winner.currentRoundBidMs;
        tiedCount = 1;
      } else {
        outcome = 'TIE';
        winningBidMs = maxExactMs;
        tiedCount = topBidders.length;
      }
    }

    const sortedBidders = [...bidders].sort(
      (a, b) => (b.currentRoundBidMs as number) - (a.currentRoundBidMs as number)
    );
    const maxBidMs = sortedBidders.length > 0 ? (sortedBidders[0].currentRoundBidMs as number) : 0;
    const topBidBars =
      maxBidMs > 0
        ? sortedBidders.slice(0, 3).map((b, idx) => {
            const isWin = outcome === 'WINNER' && winner?.id === b.id;
            const rawRatio = (b.currentRoundBidMs as number) / maxBidMs;
            return {
              rank: idx + 1,
              label: isWin ? b.name : '？？？',
              ratio: Math.max(0.04, Math.round(rawRatio * 1000) / 1000),
              isWinner: isWin,
            };
          })
        : [];

    const summary: PublicRoundSummary = {
      round: room.currentRound,
      badgeValue,
      winnerId: winner ? winner.id : null,
      winnerName: winner ? winner.name : null,
      winningBidMs: room.config.showWinningBidTime ? winningBidMs : null,
      outcome,
      tiedCount,
      topBidBars,
    };

    const fullBids: FullRoundBidEntry[] = room.players.map((p) => {
      p.lastRoundMyBidMs = p.currentRoundBidMs;
      return {
        playerId: p.id,
        playerName: p.name,
        bidMs: p.currentRoundBidMs,
        remainingAfterMs: p.remainingMs,
        won: winner?.id === p.id,
        autoReleased: p.currentRoundAutoReleased,
      };
    });

    room.fullRoundLogs.push({
      round: room.currentRound,
      badgeValue,
      outcome,
      winnerId: winner ? winner.id : null,
      winnerName: winner ? winner.name : null,
      winningBidMs,
      bids: fullBids,
    });

    room.roundHistory.push(summary);
    room.lastRoundResult = summary;
    room.phase = 'ROUND_RESULT';
    room.biddingStartedAt = null;
    room.countdownEndAt = null;
    room.lastActivityAt = this.nowFn();

    this.callbacks.onSoundCue(room.roomCode, outcome === 'WINNER' ? 'round_end_winner' : 'round_end_nobid');
    this.callbacks.onRoomUpdate(room.roomCode);

    if (room.config.roundAdvanceMode === 'auto') {
      this.clearAutoAdvance(room);
      room.autoAdvanceTimer = setTimeout(() => {
        room.autoAdvanceTimer = null;
        if (room.phase === 'ROUND_RESULT') {
          this.advanceAfterRoundResult(room);
        }
      }, room.config.autoAdvanceSec * 1000);
    }
  }

  private advanceAfterRoundResult(room: InternalRoom): void {
    const eligible = room.players.filter((p) => p.remainingMs > 0);
    if (room.currentRound >= room.config.totalRounds || eligible.length === 0) {
      this.finishGame(room);
    } else {
      this.prepareNextRound(room);
    }
  }

  private finishGame(room: InternalRoom): void {
    this.clearAutoAdvance(room);
    room.phase = 'GAME_OVER';
    room.countdownEndAt = null;
    room.biddingStartedAt = null;
    room.finalStandings = this.computeFinalStandings(room);
    room.lastActivityAt = this.nowFn();

    this.callbacks.onSoundCue(room.roomCode, 'game_over');
    this.callbacks.onRoomUpdate(room.roomCode);
  }

  private computeFinalStandings(room: InternalRoom): FinalStanding[] {
    const precision = room.config.tiePrecisionMs;
    const initialMs = room.config.initialTimeSec * 1000;

    const sorted = [...room.players].sort((a, b) => {
      if (b.badges !== a.badges) return b.badges - a.badges;
      const aBucket = Math.floor(a.remainingMs / precision);
      const bBucket = Math.floor(b.remainingMs / precision);
      if (bBucket !== aBucket) return bBucket - aBucket;
      return b.remainingMs - a.remainingMs;
    });

    const standings: FinalStanding[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i];
      let rank = i + 1;
      if (i > 0) {
        const prev = sorted[i - 1];
        const sameBadges = p.badges === prev.badges;
        const sameTime = Math.floor(p.remainingMs / precision) === Math.floor(prev.remainingMs / precision);
        if (sameBadges && sameTime) {
          rank = standings[i - 1].rank;
        }
      }
      standings.push({
        rank,
        playerId: p.id,
        playerName: p.name,
        badges: p.badges,
        remainingMs: p.remainingMs,
        totalSpentMs: Math.max(0, initialMs - p.remainingMs),
        isWinner: rank === 1,
        isEliminated: false,
      });
    }

    if (room.config.enableElimination && standings.length >= 2) {
      const worstRank = standings[standings.length - 1].rank;
      if (worstRank > 1) {
        for (const s of standings) {
          if (s.rank === worstRank) {
            s.isEliminated = true;
          }
        }
      }
    }

    return standings;
  }

  private clearAutoAdvance(room: InternalRoom): void {
    if (room.autoAdvanceTimer) {
      clearTimeout(room.autoAdvanceTimer);
      room.autoAdvanceTimer = null;
    }
  }

  private getHostRoom(socketId: string, rawRoomCode: string): InternalRoom | null {
    const room = this.rooms.get(rawRoomCode.trim().toUpperCase());
    if (!room) return null;
    if (room.hostSocketId !== socketId) return null;
    return room;
  }

  public getPublicState(roomCode: string): PublicRoomState | null {
    const room = this.rooms.get(roomCode);
    if (!room) return null;

    const eligiblePlayers = room.players.filter((p) => p.remainingMs > 0);
    const showReadyState = room.phase === 'READY';

    const publicPlayers: PublicPlayer[] = room.players.map((p) => ({
      id: p.id,
      name: p.name,
      badges: p.badges,
      connected: p.connected,
      isHost: p.isHost,
      isReadyHolding: showReadyState && p.isHolding,
      isExhausted: p.remainingMs <= 0 && room.phase !== 'LOBBY',
    }));

    return {
      roomCode: room.roomCode,
      phase: room.phase,
      config: room.config,
      hostRole: room.hostRole,
      currentRound: room.currentRound,
      currentRoundBadges: room.currentRound > 0 ? (room.roundBadgeDeck[room.currentRound - 1] ?? 1) : 1,
      players: publicPlayers,
      countdownEndAt: room.countdownEndAt,
      biddingStartedAt: room.biddingStartedAt,
      serverNow: this.nowFn(),
      eligiblePlayerCount: eligiblePlayers.length,
      readyHoldingCount: showReadyState ? eligiblePlayers.filter((p) => p.isHolding).length : 0,
      lastRoundResult: room.lastRoundResult,
      roundHistory: room.roundHistory,
      finalStandings: room.phase === 'GAME_OVER' ? room.finalStandings : null,
      fullRoundLogs: room.phase === 'GAME_OVER' ? room.fullRoundLogs : null,
    };
  }

  public getPersonalState(roomCode: string, playerId: string): PersonalState | null {
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return null;

    const canSeeTime = room.config.showOwnRemainingTime || room.phase === 'GAME_OVER';
    return {
      playerId: player.id,
      remainingMs: canSeeTime ? player.remainingMs : null,
      isHolding: player.isHolding,
      hasReleasedThisRound: player.hasReleasedThisRound,
      isExhausted: player.remainingMs <= 0 && room.phase !== 'LOBBY',
      lastRoundMyBidMs: player.lastRoundMyBidMs,
    };
  }

  public getRoomPlayerSockets(roomCode: string): Array<{ playerId: string; socketId: string }> {
    const room = this.rooms.get(roomCode);
    if (!room) return [];
    return room.players
      .filter((p): p is InternalPlayer & { socketId: string } => Boolean(p.socketId))
      .map((p) => ({ playerId: p.id, socketId: p.socketId }));
  }
}
