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

type PeerMessageFromClient =
  | { type: 'room:join'; roomCode: string; playerName: string; token?: string }
  | { type: 'room:join_monitor'; roomCode: string }
  | { type: 'player:press'; roomCode: string }
  | { type: 'player:release'; roomCode: string };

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
    };

const PEER_PREFIX = 'ta-dp2-';
const HOST_LOCAL_ID = 'HOST_LOCAL';
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

export function usePeerGame(onSoundCue: (cue: SoundCue) => void) {
  const peerRef = useRef<Peer | null>(null);
  const gmRef = useRef<GameManager | null>(null);
  const hostConnsRef = useRef<Map<string, DataConnection>>(new Map());
  const clientConnRef = useRef<DataConnection | null>(null);

  const [session, setSession] = useState<SessionInfo | null>(null);
  const [roomState, setRoomState] = useState<PublicRoomState | null>(null);
  const [personal, setPersonal] = useState<PersonalState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const onSoundCueRef = useRef(onSoundCue);
  onSoundCueRef.current = onSoundCue;

  const sessionRef = useRef(session);
  sessionRef.current = session;

  const cleanupPeer = useCallback(() => {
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
  }, []);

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
      cleanupPeer();
      setError(null);

      try {
        const { peer, roomCode } = await openHostPeer();
        peerRef.current = peer;

        const gm = new GameManager({
          onRoomUpdate: (code) => {
            const state = gm.getPublicState(code);
            if (!state) return;

            // Update local host UI immediately
            setClockOffsetMs(0);
            setRoomState(state);
            const curSession = sessionRef.current;
            if (curSession?.playerId) {
              const p = gm.getPersonalState(code, curSession.playerId);
              if (p) setPersonal(p);
            }

            // Broadcast public state to all connected peers
            for (const conn of hostConnsRef.current.values()) {
              if (conn.open) {
                const msg: PeerMessageFromHost = { type: 'room:state', state };
                conn.send(msg);
              }
            }

            // Send personal state to each remote player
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

        // Handle incoming peer connections from players & monitors
        peer.on('connection', (conn) => {
          hostConnsRef.current.set(conn.peer, conn);

          conn.on('data', (raw) => {
            const msg = raw as PeerMessageFromClient;
            if (!msg || typeof msg !== 'object') return;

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
          // Try reconnecting to signaling server without dropping existing WebRTC peers
          try {
            peer.reconnect();
          } catch {
            // ignore
          }
        });

        return true;
      } catch {
        cleanupPeer();
        setError('ルームの作成に失敗しました。ネットワーク接続を確認してもう一度お試しください。');
        return false;
      }
    },
    [cleanupPeer, openHostPeer]
  );

  const connectAsGuest = useCallback(
    (
      rawRoomCode: string,
      role: 'player' | 'monitor',
      playerName: string
    ): Promise<boolean> => {
      cleanupPeer();
      setError(null);
      const roomCode = rawRoomCode.trim().toUpperCase();

      return new Promise((resolve) => {
        let settled = false;
        const finish = (ok: boolean, errMsg?: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutId);
          if (!ok) {
            cleanupPeer();
            if (errMsg) setError(errMsg);
          }
          resolve(ok);
        };

        const timeoutId = setTimeout(() => {
          finish(false, 'ホストに接続できませんでした。ルームコードとホスト端末の画面を確認してください。');
        }, 12000);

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

          conn.on('open', () => {
            if (role === 'player') {
              const req: PeerMessageFromClient = {
                type: 'room:join',
                roomCode,
                playerName: playerName.trim(),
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

            if (msg.type === 'join_ack') {
              if (!msg.res.ok) {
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
              finish(true);
            } else if (msg.type === 'room:state') {
              setClockOffsetMs(msg.state.serverNow - Date.now());
              setRoomState(msg.state);
            } else if (msg.type === 'player:personal') {
              setPersonal(msg.personal);
            } else if (msg.type === 'room:error') {
              setError(msg.message);
            } else if (msg.type === 'room:kicked') {
              cleanupPeer();
              setSession(null);
              setRoomState(null);
              setPersonal(null);
              setError('ホストによりルームから退出させられました。');
            } else if (msg.type === 'sound:cue') {
              onSoundCueRef.current(msg.cue);
            }
          });

          conn.on('close', () => {
            if (!settled) {
              finish(false, 'ホストとの接続が切断されました。');
            } else {
              cleanupPeer();
              setSession(null);
              setRoomState(null);
              setPersonal(null);
              setError('ホストがルームを終了したため接続が切れました。');
            }
          });

          conn.on('error', () => {
            if (!settled) {
              finish(false, 'ホストへの接続に失敗しました。');
            }
          });
        });
      });
    },
    [cleanupPeer]
  );

  const joinRoom = useCallback(
    (roomCode: string, playerName: string) => connectAsGuest(roomCode, 'player', playerName),
    [connectAsGuest]
  );

  const joinMonitor = useCallback(
    (roomCode: string) => connectAsGuest(roomCode, 'monitor', '電光掲示板'),
    [connectAsGuest]
  );

  const leaveRoom = useCallback(() => {
    cleanupPeer();
    sessionRef.current = null;
    setSession(null);
    setRoomState(null);
    setPersonal(null);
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
