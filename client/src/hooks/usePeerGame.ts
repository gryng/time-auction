import { useCallback, useEffect, useRef, useState } from 'react';
import Peer, { DataConnection } from 'peerjs';
import { GameManager, generateRoomCode } from '../../../server/gameManager';
import { PersonalState, PublicRoomState, RoomConfig } from '../../../shared/types';
import { SoundCue } from './useSound';

export interface SessionInfo {
  roomCode: string;
  role: 'player' | 'monitor';
  playerId: string | null;
  playerName: string;
  token: string;
  isHost: boolean;
}

interface StoredGuestSession extends SessionInfo {
  savedAt: number;
}

type PeerMessageFromClient =
  | { type: 'room:join'; roomCode: string; playerName: string; token?: string }
  | { type: 'room:join_monitor'; roomCode: string }
  | { type: 'player:press'; roomCode: string }
  | { type: 'player:release'; roomCode: string }
  | { type: 'ping'; ts: number };

type PeerMessageFromHost =
  | {
      type: 'join_ack';
      res:
        | { ok: true; roomCode: string; playerId: string | null; token: string; isHost: boolean }
        | { ok: false; error: string };
    }
  | { type: 'room:state'; state: PublicRoomState }
  | { type: 'player:personal'; personal: PersonalState }
  | { type: 'room:error'; message: string }
  | { type: 'room:kicked' }
  | {
      type: 'sound:cue';
      cue: 'countdown_start' | 'bidding_start' | 'round_end_winner' | 'round_end_nobid' | 'game_over';
    }
  | { type: 'pong'; ts: number };

const PEER_PREFIX = 'ta-dp2-';
const HOST_LOCAL_ID = 'HOST_LOCAL';
const STORAGE_KEY = 'time_auction_guest_session_v2';
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

function saveGuestSession(session: SessionInfo | null): void {
  try {
    if (!session || session.isHost) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      const payload: StoredGuestSession = { ...session, savedAt: Date.now() };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    }
  } catch {
    // ignore storage errors
  }
}

function loadGuestSession(): SessionInfo | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredGuestSession;
    if (!parsed.roomCode || Date.now() - parsed.savedAt > SESSION_TTL_MS) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return {
      roomCode: parsed.roomCode,
      role: parsed.role,
      playerId: parsed.playerId,
      playerName: parsed.playerName,
      token: parsed.token,
      isHost: false,
    };
  } catch {
    return null;
  }
}

export function usePeerGame(onSoundCue: (cue: SoundCue) => void) {
  const peerRef = useRef<Peer | null>(null);
  const gmRef = useRef<GameManager | null>(null);
  const hostConnsRef = useRef<Map<string, DataConnection>>(new Map());
  const clientConnRef = useRef<DataConnection | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastPongAtRef = useRef<number>(Date.now());
  const manualLeaveRef = useRef<boolean>(false);
  const reconnectAttemptRef = useRef<number>(0);

  const [session, setSession] = useState<SessionInfo | null>(null);
  const [roomState, setRoomState] = useState<PublicRoomState | null>(null);
  const [personal, setPersonal] = useState<PersonalState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const onSoundCueRef = useRef(onSoundCue);
  onSoundCueRef.current = onSoundCue;

  const sessionRef = useRef(session);
  sessionRef.current = session;

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
  }, []);

  const cleanupPeer = useCallback(() => {
    clearTimers();
    if (gmRef.current) {
      gmRef.current.destroy();
      gmRef.current = null;
    }
    for (const conn of hostConnsRef.current.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    hostConnsRef.current.clear();

    if (clientConnRef.current) {
      try {
        clientConnRef.current.close();
      } catch {
        // ignore
      }
      clientConnRef.current = null;
    }

    if (peerRef.current) {
      try {
        peerRef.current.destroy();
      } catch {
        // ignore
      }
      peerRef.current = null;
    }
  }, [clearTimers]);

  useEffect(() => {
    return () => {
      cleanupPeer();
    };
  }, [cleanupPeer]);

  const openHostPeer = useCallback(async (): Promise<{ peer: Peer; roomCode: string }> => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const code = generateRoomCode();
      try {
        const peer = await new Promise<Peer>((resolve, reject) => {
          const p = new Peer(`${PEER_PREFIX}${code}`, {
            config: { iceServers: ICE_SERVERS },
          });
          const timeout = setTimeout(() => {
            p.destroy();
            reject(new Error('timeout'));
          }, 12000);

          p.once('open', () => {
            clearTimeout(timeout);
            resolve(p);
          });
          p.once('error', (err) => {
            clearTimeout(timeout);
            p.destroy();
            reject(err);
          });
        });
        return { peer, roomCode: code };
      } catch (err: unknown) {
        const peerErr = err as { type?: string };
        if (peerErr?.type === 'unavailable-id') {
          continue;
        }
        throw err;
      }
    }
    throw new Error('ルームコードの発行に失敗しました。もう一度お試しください。');
  }, []);

  const createRoom = useCallback(
    async (hostName: string, hostRole: 'player' | 'monitor', config: RoomConfig): Promise<boolean> => {
      manualLeaveRef.current = false;
      cleanupPeer();
      saveGuestSession(null);
      setError(null);
      setReconnecting(false);

      try {
        const { peer, roomCode } = await openHostPeer();
        peerRef.current = peer;

        const gm = new GameManager({
          onRoomUpdate: (code) => {
            const state = gm.getPublicState(code);
            if (!state) return;

            setClockOffsetMs(0);
            setRoomState(state);
            const curSession = sessionRef.current;
            if (curSession?.playerId) {
              const p = gm.getPersonalState(code, curSession.playerId);
              if (p) setPersonal(p);
            }

            for (const conn of hostConnsRef.current.values()) {
              if (conn.open) {
                const msg: PeerMessageFromHost = { type: 'room:state', state };
                conn.send(msg);
              }
            }

            for (const { playerId, socketId } of gm.getRoomPlayerSockets(code)) {
              if (socketId === HOST_LOCAL_ID) continue;
              const conn = hostConnsRef.current.get(socketId);
              if (conn?.open) {
                const p = gm.getPersonalState(code, playerId);
                if (p) {
                  const msg: PeerMessageFromHost = { type: 'player:personal', personal: p };
                  conn.send(msg);
                }
              }
            }
          },
          onSoundCue: (_code, cue) => {
            onSoundCueRef.current(cue);
            for (const conn of hostConnsRef.current.values()) {
              if (conn.open) {
                const msg: PeerMessageFromHost = { type: 'sound:cue', cue };
                conn.send(msg);
              }
            }
          },
        });
        gmRef.current = gm;

        const created = gm.createRoom(HOST_LOCAL_ID, hostName, hostRole, config, roomCode);
        const nextSession: SessionInfo = {
          roomCode: created.roomCode,
          role: hostRole,
          playerId: created.playerId,
          playerName: hostName.trim() || 'ホスト',
          token: created.token,
          isHost: true,
        };
        sessionRef.current = nextSession;
        setSession(nextSession);

        const initialState = gm.getPublicState(created.roomCode);
        if (initialState) setRoomState(initialState);
        if (created.playerId) {
          const initialPersonal = gm.getPersonalState(created.roomCode, created.playerId);
          if (initialPersonal) setPersonal(initialPersonal);
        }

        peer.on('connection', (conn) => {
          hostConnsRef.current.set(conn.peer, conn);

          conn.on('data', (raw) => {
            const msg = raw as PeerMessageFromClient;
            if (!msg || typeof msg !== 'object') return;

            if (msg.type === 'ping') {
              if (conn.open) {
                conn.send({ type: 'pong', ts: msg.ts } satisfies PeerMessageFromHost);
              }
              return;
            }

            if (msg.type === 'room:join') {
              const res = gm.joinRoom(conn.peer, msg.roomCode, msg.playerName, msg.token);
              const ack: PeerMessageFromHost = {
                type: 'join_ack',
                res: res.ok
                  ? {
                      ok: true,
                      roomCode: res.roomCode,
                      playerId: res.playerId,
                      token: res.token,
                      isHost: false,
                    }
                  : res,
              };
              conn.send(ack);
              if (res.ok) {
                const st = gm.getPublicState(res.roomCode);
                if (st) conn.send({ type: 'room:state', state: st } satisfies PeerMessageFromHost);
                const ps = gm.getPersonalState(res.roomCode, res.playerId);
                if (ps) conn.send({ type: 'player:personal', personal: ps } satisfies PeerMessageFromHost);
              }
            } else if (msg.type === 'room:join_monitor') {
              const res = gm.joinMonitor(conn.peer, msg.roomCode);
              const ack: PeerMessageFromHost = {
                type: 'join_ack',
                res: res.ok
                  ? { ok: true, roomCode: res.roomCode, playerId: null, token: '', isHost: false }
                  : res,
              };
              conn.send(ack);
              if (res.ok) {
                const st = gm.getPublicState(res.roomCode);
                if (st) conn.send({ type: 'room:state', state: st } satisfies PeerMessageFromHost);
              }
            } else if (msg.type === 'player:press') {
              gm.pressButton(conn.peer, msg.roomCode);
            } else if (msg.type === 'player:release') {
              gm.releaseButton(conn.peer, msg.roomCode);
            }
          });

          conn.on('close', () => {
            hostConnsRef.current.delete(conn.peer);
            gm.handleDisconnect(conn.peer);
          });

          conn.on('error', () => {
            hostConnsRef.current.delete(conn.peer);
            gm.handleDisconnect(conn.peer);
          });
        });

        peer.on('disconnected', () => {
          if (!peer.destroyed) {
            try {
              peer.reconnect();
            } catch {
              // ignore
            }
          }
        });

        // Keep host signaling connection alive so reconnecting guests can always find it
        pingIntervalRef.current = setInterval(() => {
          if (peerRef.current && peerRef.current.disconnected && !peerRef.current.destroyed) {
            try {
              peerRef.current.reconnect();
            } catch {
              // ignore
            }
          }
        }, 15000);

        return true;
      } catch {
        cleanupPeer();
        setError('ルームの作成に失敗しました。ネットワーク接続を確認してもう一度お試しください。');
        return false;
      }
    },
    [cleanupPeer, openHostPeer]
  );

  // Ref for triggering automatic guest reconnection
  const scheduleGuestReconnectRef = useRef<() => void>(() => {});

  const connectAsGuest = useCallback(
    (
      rawRoomCode: string,
      role: 'player' | 'monitor',
      playerName: string,
      existingToken?: string,
      isAutoReconnect = false
    ): Promise<boolean> => {
      manualLeaveRef.current = false;
      clearTimers();
      if (clientConnRef.current) {
        try {
          clientConnRef.current.close();
        } catch {
          // ignore
        }
        clientConnRef.current = null;
      }
      if (peerRef.current) {
        try {
          peerRef.current.destroy();
        } catch {
          // ignore
        }
        peerRef.current = null;
      }

      if (!isAutoReconnect) {
        setError(null);
      }
      const roomCode = rawRoomCode.trim().toUpperCase();

      return new Promise((resolve) => {
        let settled = false;
        const finish = (ok: boolean, errMsg?: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutId);
          if (!ok) {
            if (isAutoReconnect) {
              // Keep session & retry automatically in background
              scheduleGuestReconnectRef.current();
            } else {
              cleanupPeer();
              if (errMsg) setError(errMsg);
            }
          } else {
            reconnectAttemptRef.current = 0;
            setReconnecting(false);
            setError(null);
          }
          resolve(ok);
        };

        const timeoutId = setTimeout(() => {
          finish(
            false,
            'ホストに接続できませんでした。ルームコードとホスト端末の画面を確認してください。'
          );
        }, isAutoReconnect ? 8000 : 12000);

        const peer = new Peer({
          config: { iceServers: ICE_SERVERS },
        });
        peerRef.current = peer;

        peer.once('error', (err) => {
          const msg =
            err.type === 'peer-unavailable'
              ? 'ルームが見つかりません。コードを確認してください。'
              : '通信エラーが発生しました。もう一度お試しください。';
          finish(false, msg);
        });

        peer.once('open', () => {
          const conn = peer.connect(`${PEER_PREFIX}${roomCode}`, { reliable: true });
          clientConnRef.current = conn;
          lastPongAtRef.current = Date.now();

          conn.on('open', () => {
            lastPongAtRef.current = Date.now();
            if (role === 'player') {
              const req: PeerMessageFromClient = {
                type: 'room:join',
                roomCode,
                playerName: playerName.trim(),
                token: existingToken,
              };
              conn.send(req);
            } else {
              const req: PeerMessageFromClient = {
                type: 'room:join_monitor',
                roomCode,
              };
              conn.send(req);
            }
          });

          conn.on('data', (raw) => {
            const msg = raw as PeerMessageFromHost;
            if (!msg || typeof msg !== 'object') return;
            lastPongAtRef.current = Date.now();

            if (msg.type === 'pong') return;

            if (msg.type === 'join_ack') {
              if (!msg.res.ok) {
                // Hard rejection (e.g., room full or game already started with unknown name)
                if (isAutoReconnect) {
                  saveGuestSession(null);
                  cleanupPeer();
                  setSession(null);
                  setRoomState(null);
                  setPersonal(null);
                  setReconnecting(false);
                  setError(msg.res.error);
                  settled = true;
                  clearTimeout(timeoutId);
                  resolve(false);
                  return;
                }
                finish(false, msg.res.error);
                return;
              }
              const nextSession: SessionInfo = {
                roomCode: msg.res.roomCode,
                role,
                playerId: msg.res.playerId,
                playerName: role === 'player' ? playerName.trim() : '電光掲示板',
                token: msg.res.token,
                isHost: false,
              };
              sessionRef.current = nextSession;
              setSession(nextSession);
              saveGuestSession(nextSession);

              // Start 5-second keepalive ping to prevent mobile NAT timeouts & detect silent drops
              if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
              pingIntervalRef.current = setInterval(() => {
                if (manualLeaveRef.current) return;
                const activeConn = clientConnRef.current;
                if (!activeConn || !activeConn.open) {
                  scheduleGuestReconnectRef.current();
                  return;
                }
                // If no pong/data received for >12s while visible, trigger reconnect
                if (
                  document.visibilityState === 'visible' &&
                  Date.now() - lastPongAtRef.current > 12000
                ) {
                  scheduleGuestReconnectRef.current();
                  return;
                }
                try {
                  activeConn.send({ type: 'ping', ts: Date.now() } satisfies PeerMessageFromClient);
                } catch {
                  scheduleGuestReconnectRef.current();
                }
              }, 5000);

              finish(true);
            } else if (msg.type === 'room:state') {
              setClockOffsetMs(msg.state.serverNow - Date.now());
              setRoomState(msg.state);
            } else if (msg.type === 'player:personal') {
              setPersonal(msg.personal);
            } else if (msg.type === 'room:error') {
              setError(msg.message);
            } else if (msg.type === 'room:kicked') {
              manualLeaveRef.current = true;
              saveGuestSession(null);
              cleanupPeer();
              setSession(null);
              setRoomState(null);
              setPersonal(null);
              setReconnecting(false);
              setError('ホストによりルームから退出させられました。');
            } else if (msg.type === 'sound:cue') {
              onSoundCueRef.current(msg.cue);
            }
          });

          conn.on('close', () => {
            if (manualLeaveRef.current) return;
            if (!settled) {
              finish(false, 'ホストとの接続が切断されました。');
            } else {
              // Seamless auto-reconnect instead of kicking player back to Home!
              setReconnecting(true);
              scheduleGuestReconnectRef.current();
            }
          });

          conn.on('error', () => {
            if (manualLeaveRef.current) return;
            if (!settled) {
              finish(false, 'ホストへの接続に失敗しました。');
            } else {
              setReconnecting(true);
              scheduleGuestReconnectRef.current();
            }
          });
        });
      });
    },
    [clearTimers, cleanupPeer]
  );

  // Wire up exponential-backoff guest auto-reconnection
  scheduleGuestReconnectRef.current = () => {
    const cur = sessionRef.current;
    if (!cur || cur.isHost || manualLeaveRef.current) return;
    if (reconnectTimerRef.current) return; // already scheduled

    setReconnecting(true);
    const attempt = reconnectAttemptRef.current;
    if (attempt >= 12) {
      setReconnecting(false);
      setError('接続が切れたまま復帰できませんでした。上の「今すぐ再接続」または再参加をお試しください。');
      return;
    }

    const delayMs = Math.min(4000, 800 + attempt * 600);
    reconnectAttemptRef.current = attempt + 1;

    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      const latest = sessionRef.current;
      if (!latest || latest.isHost || manualLeaveRef.current) return;
      connectAsGuest(latest.roomCode, latest.role, latest.playerName, latest.token, true);
    }, delayMs);
  };

  const retryReconnectNow = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur || cur.isHost) return;
    clearTimers();
    reconnectAttemptRef.current = 0;
    setReconnecting(true);
    setError(null);
    connectAsGuest(cur.roomCode, cur.role, cur.playerName, cur.token, true);
  }, [clearTimers, connectAsGuest]);

  // Immediately reconnect when returning from another app / unlocking smartphone!
  useEffect(() => {
    const handleVisibilityOrOnline = () => {
      if (document.visibilityState !== 'visible') return;
      const cur = sessionRef.current;
      if (!cur) return;

      if (cur.isHost) {
        if (peerRef.current && peerRef.current.disconnected && !peerRef.current.destroyed) {
          try {
            peerRef.current.reconnect();
          } catch {
            // ignore
          }
        }
        return;
      }

      // Guest returned to app: check if connection dropped while backgrounded
      const conn = clientConnRef.current;
      const stale = Date.now() - lastPongAtRef.current > 8000;
      if (!conn || !conn.open || stale) {
        clearTimers();
        reconnectAttemptRef.current = 0;
        setReconnecting(true);
        connectAsGuest(cur.roomCode, cur.role, cur.playerName, cur.token, true);
      } else {
        try {
          conn.send({ type: 'ping', ts: Date.now() } satisfies PeerMessageFromClient);
        } catch {
          clearTimers();
          reconnectAttemptRef.current = 0;
          setReconnecting(true);
          connectAsGuest(cur.roomCode, cur.role, cur.playerName, cur.token, true);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrOnline);
    window.addEventListener('online', handleVisibilityOrOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
      window.removeEventListener('online', handleVisibilityOrOnline);
    };
  }, [clearTimers, connectAsGuest]);

  // Auto-restore guest session on full page reload (e.g., if iOS Safari purged the tab in background)
  const restoredOnMountRef = useRef(false);
  useEffect(() => {
    if (restoredOnMountRef.current) return;
    restoredOnMountRef.current = true;
    const saved = loadGuestSession();
    if (!saved) return;
    // Don't hijack if user explicitly opened a different ?join= or ?board= URL
    const params = new URLSearchParams(window.location.search);
    const urlCode = (params.get('join') || params.get('board') || '').toUpperCase();
    if (urlCode && urlCode !== saved.roomCode) return;

    sessionRef.current = saved;
    setSession(saved);
    setReconnecting(true);
    connectAsGuest(saved.roomCode, saved.role, saved.playerName, saved.token, true);
  }, [connectAsGuest]);

  const joinRoom = useCallback(
    (roomCode: string, playerName: string) => connectAsGuest(roomCode, 'player', playerName),
    [connectAsGuest]
  );

  const joinMonitor = useCallback(
    (roomCode: string) => connectAsGuest(roomCode, 'monitor', '電光掲示板'),
    [connectAsGuest]
  );

  const leaveRoom = useCallback(() => {
    manualLeaveRef.current = true;
    saveGuestSession(null);
    cleanupPeer();
    sessionRef.current = null;
    setSession(null);
    setRoomState(null);
    setPersonal(null);
    setReconnecting(false);
    setError(null);
    if (window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [cleanupPeer]);

  const updateConfig = useCallback((config: RoomConfig) => {
    const gm = gmRef.current;
    const cur = sessionRef.current;
    if (!gm || !cur) return;
    const err = gm.updateConfig(HOST_LOCAL_ID, cur.roomCode, config);
    if (err) setError(err);
  }, []);

  const kickPlayer = useCallback((targetPlayerId: string) => {
    const gm = gmRef.current;
    const cur = sessionRef.current;
    if (!gm || !cur) return;
    const { kickedSocketId, error: err } = gm.kickPlayer(HOST_LOCAL_ID, cur.roomCode, targetPlayerId);
    if (err) {
      setError(err);
      return;
    }
    if (kickedSocketId) {
      const conn = hostConnsRef.current.get(kickedSocketId);
      if (conn?.open) {
        conn.send({ type: 'room:kicked' } satisfies PeerMessageFromHost);
        setTimeout(() => conn.close(), 150);
      }
      hostConnsRef.current.delete(kickedSocketId);
    }
  }, []);

  const startGame = useCallback(() => {
    const gm = gmRef.current;
    const cur = sessionRef.current;
    if (!gm || !cur) return;
    const err = gm.startGame(HOST_LOCAL_ID, cur.roomCode);
    if (err) setError(err);
  }, []);

  const forceCountdown = useCallback(() => {
    const gm = gmRef.current;
    const cur = sessionRef.current;
    if (!gm || !cur) return;
    const err = gm.forceStartCountdown(HOST_LOCAL_ID, cur.roomCode);
    if (err) setError(err);
  }, []);

  const nextRound = useCallback(() => {
    const gm = gmRef.current;
    const cur = sessionRef.current;
    if (!gm || !cur) return;
    const err = gm.nextRound(HOST_LOCAL_ID, cur.roomCode);
    if (err) setError(err);
  }, []);

  const resetToLobby = useCallback(() => {
    const gm = gmRef.current;
    const cur = sessionRef.current;
    if (!gm || !cur) return;
    const err = gm.resetToLobby(HOST_LOCAL_ID, cur.roomCode);
    if (err) setError(err);
  }, []);

  const pressButton = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur) return;
    if (cur.isHost && gmRef.current) {
      gmRef.current.pressButton(HOST_LOCAL_ID, cur.roomCode);
    } else if (clientConnRef.current?.open) {
      clientConnRef.current.send({ type: 'player:press', roomCode: cur.roomCode } satisfies PeerMessageFromClient);
    }
  }, []);

  const releaseButton = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur) return;
    if (cur.isHost && gmRef.current) {
      gmRef.current.releaseButton(HOST_LOCAL_ID, cur.roomCode);
    } else if (clientConnRef.current?.open) {
      clientConnRef.current.send({ type: 'player:release', roomCode: cur.roomCode } satisfies PeerMessageFromClient);
    }
  }, []);

  return {
    connected: true,
    reconnecting,
    retryReconnectNow,
    session,
    roomState,
    personal,
    error,
    setError,
    clockOffsetMs,
    createRoom,
    joinRoom,
    joinMonitor,
    leaveRoom,
    updateConfig,
    kickPlayer,
    startGame,
    forceCountdown,
    nextRound,
    resetToLobby,
    pressButton,
    releaseButton,
  };
}
