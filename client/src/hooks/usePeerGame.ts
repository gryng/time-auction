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
  { urls: 'stun:stun.cloudflare.com:3478' },
];

/**
 * Safely send over a PeerJS DataConnection.
 * Prevents one broken/half-closed peer from throwing and aborting broadcasts to other players.
 */
function safeSend(conn: DataConnection | undefined | null, payload: unknown): boolean {
  if (!conn || !conn.open) return false;
  const dc = (conn as unknown as { dataChannel?: RTCDataChannel }).dataChannel;
  if (dc && dc.readyState !== 'open') return false;
  try {
    conn.send(payload);
    return true;
  } catch {
    return false;
  }
}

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
  /** Tracks latest peerId per playerId on the Host so zombie connections are evicted cleanly */
  const playerPeerMapRef = useRef<Map<string, string>>(new Map());
  const clientConnRef = useRef<DataConnection | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const probeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    if (probeTimerRef.current) {
      clearTimeout(probeTimerRef.current);
      probeTimerRef.current = null;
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
    playerPeerMapRef.current.clear();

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

        const evictBrokenConn = (peerId: string, conn: DataConnection) => {
          if (hostConnsRef.current.get(peerId) === conn) {
            hostConnsRef.current.delete(peerId);
            gmRef.current?.handleDisconnect(peerId);
          }
          try {
            conn.close();
          } catch {
            // ignore
          }
        };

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

            // Broadcast public state safely — one broken peer never blocks others
            for (const [peerId, conn] of Array.from(hostConnsRef.current.entries())) {
              const msg: PeerMessageFromHost = { type: 'room:state', state };
              if (!safeSend(conn, msg)) {
                if (!conn.open) {
                  evictBrokenConn(peerId, conn);
                }
              }
            }

            // Send personal state to each remote player safely
            for (const { playerId, socketId } of gm.getRoomPlayerSockets(code)) {
              if (socketId === HOST_LOCAL_ID) continue;
              const conn = hostConnsRef.current.get(socketId);
              if (!conn) continue;
              const p = gm.getPersonalState(code, playerId);
              if (p) {
                const msg: PeerMessageFromHost = { type: 'player:personal', personal: p };
                safeSend(conn, msg);
              }
            }
          },
          onSoundCue: (_code, cue) => {
            onSoundCueRef.current(cue);
            for (const conn of Array.from(hostConnsRef.current.values())) {
              const msg: PeerMessageFromHost = { type: 'sound:cue', cue };
              safeSend(conn, msg);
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
              safeSend(conn, { type: 'pong', ts: msg.ts } satisfies PeerMessageFromHost);
              return;
            }

            if (msg.type === 'room:join') {
              const res = gm.joinRoom(conn.peer, msg.roomCode, msg.playerName, msg.token);
              if (res.ok) {
                // Evict any old zombie DataConnection for this same player
                const prevPeerId = playerPeerMapRef.current.get(res.playerId);
                if (prevPeerId && prevPeerId !== conn.peer) {
                  const prevConn = hostConnsRef.current.get(prevPeerId);
                  hostConnsRef.current.delete(prevPeerId);
                  try {
                    prevConn?.close();
                  } catch {
                    // ignore
                  }
                }
                playerPeerMapRef.current.set(res.playerId, conn.peer);
              }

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
              safeSend(conn, ack);
              if (res.ok) {
                const st = gm.getPublicState(res.roomCode);
                if (st) safeSend(conn, { type: 'room:state', state: st } satisfies PeerMessageFromHost);
                const ps = gm.getPersonalState(res.roomCode, res.playerId);
                if (ps) safeSend(conn, { type: 'player:personal', personal: ps } satisfies PeerMessageFromHost);
              }
            } else if (msg.type === 'room:join_monitor') {
              const res = gm.joinMonitor(conn.peer, msg.roomCode);
              const ack: PeerMessageFromHost = {
                type: 'join_ack',
                res: res.ok
                  ? { ok: true, roomCode: res.roomCode, playerId: null, token: '', isHost: false }
                  : res,
              };
              safeSend(conn, ack);
              if (res.ok) {
                const st = gm.getPublicState(res.roomCode);
                if (st) safeSend(conn, { type: 'room:state', state: st } satisfies PeerMessageFromHost);
              }
            } else if (msg.type === 'player:press') {
              gm.pressButton(conn.peer, msg.roomCode);
            } else if (msg.type === 'player:release') {
              gm.releaseButton(conn.peer, msg.roomCode);
            }
          });

          conn.on('close', () => {
            if (hostConnsRef.current.get(conn.peer) === conn) {
              hostConnsRef.current.delete(conn.peer);
              gm.handleDisconnect(conn.peer);
            }
          });

          conn.on('error', () => {
            if (hostConnsRef.current.get(conn.peer) === conn) {
              hostConnsRef.current.delete(conn.peer);
              gm.handleDisconnect(conn.peer);
            }
          });
        });

        // Persistent Host error & signaling recovery (never crash or drop existing P2P peers)
        peer.on('error', () => {
          if (!peer.destroyed && peer.disconnected) {
            setTimeout(() => {
              if (!peer.destroyed && peer.disconnected) {
                try {
                  peer.reconnect();
                } catch {
                  // ignore
                }
              }
            }, 2000);
          }
        });

        peer.on('disconnected', () => {
          if (!peer.destroyed) {
            setTimeout(() => {
              if (!peer.destroyed && peer.disconnected) {
                try {
                  peer.reconnect();
                } catch {
                  // ignore
                }
              }
            }, 1500);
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
        }, 12000);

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
        const oldConn = clientConnRef.current;
        clientConnRef.current = null;
        try {
          oldConn.close();
        } catch {
          // ignore
        }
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
        }, isAutoReconnect ? 9000 : 12000);

        const attachToPeer = (peer: Peer) => {
          const conn = peer.connect(`${PEER_PREFIX}${roomCode}`, { reliable: true });
          clientConnRef.current = conn;
          lastPongAtRef.current = Date.now();

          conn.on('open', () => {
            if (clientConnRef.current !== conn) return;
            lastPongAtRef.current = Date.now();
            if (role === 'player') {
              const req: PeerMessageFromClient = {
                type: 'room:join',
                roomCode,
                playerName: playerName.trim(),
                token: existingToken,
              };
              safeSend(conn, req);
            } else {
              const req: PeerMessageFromClient = {
                type: 'room:join_monitor',
                roomCode,
              };
              safeSend(conn, req);
            }
          });

          conn.on('data', (raw) => {
            if (clientConnRef.current !== conn) return;
            const msg = raw as PeerMessageFromHost;
            if (!msg || typeof msg !== 'object') return;
            lastPongAtRef.current = Date.now();

            if (msg.type === 'pong') return;

            if (msg.type === 'join_ack') {
              if (!msg.res.ok) {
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

              // Gentle 4s keepalive ping; only reconnect after 20s of complete silence
              if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
              pingIntervalRef.current = setInterval(() => {
                if (manualLeaveRef.current) return;
                const activeConn = clientConnRef.current;
                if (!activeConn || !activeConn.open) {
                  scheduleGuestReconnectRef.current();
                  return;
                }
                if (
                  document.visibilityState === 'visible' &&
                  Date.now() - lastPongAtRef.current > 20000
                ) {
                  scheduleGuestReconnectRef.current();
                  return;
                }
                if (!safeSend(activeConn, { type: 'ping', ts: Date.now() } satisfies PeerMessageFromClient)) {
                  scheduleGuestReconnectRef.current();
                }
              }, 4000);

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
            if (manualLeaveRef.current || clientConnRef.current !== conn) return;
            if (!settled) {
              finish(false, 'ホストとの接続が切断されました。');
            } else {
              setReconnecting(true);
              scheduleGuestReconnectRef.current();
            }
          });

          conn.on('error', () => {
            if (manualLeaveRef.current || clientConnRef.current !== conn) return;
            if (!settled) {
              finish(false, 'ホストへの接続に失敗しました。');
            } else {
              setReconnecting(true);
              scheduleGuestReconnectRef.current();
            }
          });
        };

        // Reuse existing open Peer if healthy (avoids PeerJS cloud rate-limiting on shared Wi-Fi)
        const existingPeer = peerRef.current;
        if (existingPeer && !existingPeer.destroyed && !existingPeer.disconnected && existingPeer.open) {
          attachToPeer(existingPeer);
          return;
        }

        if (existingPeer) {
          try {
            existingPeer.destroy();
          } catch {
            // ignore
          }
          peerRef.current = null;
        }

        const peer = new Peer({
          config: { iceServers: ICE_SERVERS },
        });
        peerRef.current = peer;

        peer.on('error', (err) => {
          if (peerRef.current !== peer) return;
          if (!settled) {
            const msg =
              err.type === 'peer-unavailable'
                ? 'ルームが見つかりません。コードを確認してください。'
                : '通信エラーが発生しました。もう一度お試しください。';
            finish(false, msg);
          } else if (
            !manualLeaveRef.current &&
            (!clientConnRef.current || !clientConnRef.current.open)
          ) {
            setReconnecting(true);
            scheduleGuestReconnectRef.current();
          }
        });

        peer.once('open', () => {
          if (peerRef.current !== peer) return;
          attachToPeer(peer);
        });
      });
    },
    [clearTimers, cleanupPeer]
  );

  // Wire up exponential-backoff guest auto-reconnection
  scheduleGuestReconnectRef.current = () => {
    const cur = sessionRef.current;
    if (!cur || cur.isHost || manualLeaveRef.current) return;
    if (reconnectTimerRef.current) return;

    setReconnecting(true);
    const attempt = reconnectAttemptRef.current;
    if (attempt >= 15) {
      setReconnecting(false);
      setError('接続が切れたまま復帰できませんでした。「再接続」ボタンを押してお試しください。');
      return;
    }

    const delayMs = Math.min(4500, 1000 + attempt * 650);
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
    // Force a fresh Peer on manual retry
    if (peerRef.current) {
      try {
        peerRef.current.destroy();
      } catch {
        // ignore
      }
      peerRef.current = null;
    }
    connectAsGuest(cur.roomCode, cur.role, cur.playerName, cur.token, true);
  }, [clearTimers, connectAsGuest]);

  // Smart visibility/online recovery: probe first instead of killing a healthy connection!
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

      const conn = clientConnRef.current;
      if (!conn || !conn.open) {
        clearTimers();
        reconnectAttemptRef.current = 0;
        setReconnecting(true);
        connectAsGuest(cur.roomCode, cur.role, cur.playerName, cur.token, true);
        return;
      }

      // Connection looks open: send a probe ping and only reconnect if no pong arrives within 3s
      const probeSentAt = Date.now();
      if (!safeSend(conn, { type: 'ping', ts: probeSentAt } satisfies PeerMessageFromClient)) {
        clearTimers();
        reconnectAttemptRef.current = 0;
        setReconnecting(true);
        connectAsGuest(cur.roomCode, cur.role, cur.playerName, cur.token, true);
        return;
      }

      if (probeTimerRef.current) clearTimeout(probeTimerRef.current);
      probeTimerRef.current = setTimeout(() => {
        probeTimerRef.current = null;
        if (manualLeaveRef.current) return;
        const latest = sessionRef.current;
        if (!latest || latest.isHost) return;
        if (lastPongAtRef.current < probeSentAt) {
          clearTimers();
          reconnectAttemptRef.current = 0;
          setReconnecting(true);
          connectAsGuest(latest.roomCode, latest.role, latest.playerName, latest.token, true);
        }
      }, 3000);
    };

    document.addEventListener('visibilitychange', handleVisibilityOrOnline);
    window.addEventListener('online', handleVisibilityOrOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
      window.removeEventListener('online', handleVisibilityOrOnline);
    };
  }, [clearTimers, connectAsGuest]);

  // Auto-restore guest session on full page reload
  const restoredOnMountRef = useRef(false);
  useEffect(() => {
    if (restoredOnMountRef.current) return;
    restoredOnMountRef.current = true;
    const saved = loadGuestSession();
    if (!saved) return;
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
      safeSend(conn, { type: 'room:kicked' } satisfies PeerMessageFromHost);
      setTimeout(() => {
        try {
          conn?.close();
        } catch {
          // ignore
        }
      }, 150);
      hostConnsRef.current.delete(kickedSocketId);
    }
    playerPeerMapRef.current.delete(targetPlayerId);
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
    } else {
      safeSend(clientConnRef.current, {
        type: 'player:press',
        roomCode: cur.roomCode,
      } satisfies PeerMessageFromClient);
    }
  }, []);

  const releaseButton = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur) return;
    if (cur.isHost && gmRef.current) {
      gmRef.current.releaseButton(HOST_LOCAL_ID, cur.roomCode);
    } else {
      safeSend(clientConnRef.current, {
        type: 'player:release',
        roomCode: cur.roomCode,
      } satisfies PeerMessageFromClient);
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
