import { useCallback, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  ClientToServerEvents,
  PersonalState,
  PublicRoomState,
  RoomConfig,
  ServerToClientEvents,
} from '../../../shared/types';
import { SoundCue } from './useSound';

type TypedSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface SessionInfo {
  roomCode: string;
  role: 'player' | 'monitor';
  playerId: string | null;
  playerName: string;
  token: string;
  isHost: boolean;
}

const SESSION_KEY = 'time_auction_session_v1';

function loadSession(): SessionInfo | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SessionInfo;
  } catch {
    return null;
  }
}

function saveSession(session: SessionInfo | null): void {
  try {
    if (!session) {
      sessionStorage.removeItem(SESSION_KEY);
    } else {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

export function useGameSocket(onSoundCue: (cue: SoundCue) => void) {
  const socketRef = useRef<TypedSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [session, setSession] = useState<SessionInfo | null>(() => loadSession());
  const [roomState, setRoomState] = useState<PublicRoomState | null>(null);
  const [personal, setPersonal] = useState<PersonalState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const onSoundCueRef = useRef(onSoundCue);
  onSoundCueRef.current = onSoundCue;

  const sessionRef = useRef(session);
  sessionRef.current = session;

  useEffect(() => {
    const socket: TypedSocket = io({
      autoConnect: true,
      reconnection: true,
      reconnectionDelay: 500,
      reconnectionAttempts: Infinity,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      const saved = sessionRef.current;
      if (saved) {
        if (saved.role === 'monitor') {
          socket.emit('room:join_monitor', { roomCode: saved.roomCode, token: saved.token }, (res) => {
            if (!res.ok) {
              saveSession(null);
              setSession(null);
              setRoomState(null);
            }
          });
        } else {
          socket.emit(
            'room:join',
            { roomCode: saved.roomCode, playerName: saved.playerName, token: saved.token },
            (res) => {
              if (!res.ok) {
                saveSession(null);
                setSession(null);
                setRoomState(null);
              }
            }
          );
        }
      }
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('room:state', (state) => {
      setClockOffsetMs(state.serverNow - Date.now());
      setRoomState(state);
    });

    socket.on('player:personal', (p) => {
      setPersonal(p);
    });

    socket.on('room:error', ({ message }) => {
      setError(message);
    });

    socket.on('room:kicked', () => {
      saveSession(null);
      setSession(null);
      setRoomState(null);
      setPersonal(null);
      setError('ホストによりルームから退出させられました。');
    });

    socket.on('sound:cue', ({ cue }) => {
      onSoundCueRef.current(cue);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  const createRoom = useCallback(
    (hostName: string, hostRole: 'player' | 'monitor', config: RoomConfig): Promise<boolean> => {
      return new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket) return resolve(false);
        setError(null);
        socket.emit('room:create', { hostName, hostRole, config }, (res) => {
          if (!res.ok) {
            setError(res.error);
            resolve(false);
            return;
          }
          const next: SessionInfo = {
            roomCode: res.roomCode,
            role: hostRole,
            playerId: res.playerId,
            playerName: hostName.trim() || 'ホスト',
            token: res.token,
            isHost: true,
          };
          saveSession(next);
          setSession(next);
          resolve(true);
        });
      });
    },
    []
  );

  const joinRoom = useCallback((roomCode: string, playerName: string): Promise<boolean> => {
    return new Promise((resolve) => {
      const socket = socketRef.current;
      if (!socket) return resolve(false);
      setError(null);
      socket.emit('room:join', { roomCode, playerName }, (res) => {
        if (!res.ok) {
          setError(res.error);
          resolve(false);
          return;
        }
        const next: SessionInfo = {
          roomCode: res.roomCode,
          role: 'player',
          playerId: res.playerId,
          playerName: playerName.trim(),
          token: res.token,
          isHost: false,
        };
        saveSession(next);
        setSession(next);
        resolve(true);
      });
    });
  }, []);

  const joinMonitor = useCallback((roomCode: string): Promise<boolean> => {
    return new Promise((resolve) => {
      const socket = socketRef.current;
      if (!socket) return resolve(false);
      setError(null);
      socket.emit('room:join_monitor', { roomCode }, (res) => {
        if (!res.ok) {
          setError(res.error);
          resolve(false);
          return;
        }
        const next: SessionInfo = {
          roomCode: res.roomCode,
          role: 'monitor',
          playerId: null,
          playerName: '電光掲示板',
          token: '',
          isHost: res.isHost,
        };
        saveSession(next);
        setSession(next);
        resolve(true);
      });
    });
  }, []);

  const leaveRoom = useCallback(() => {
    saveSession(null);
    setSession(null);
    setRoomState(null);
    setPersonal(null);
    setError(null);
    // Clean URL params if present
    if (window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    // Reconnect socket cleanly to drop server room membership
    const socket = socketRef.current;
    if (socket) {
      socket.disconnect();
      socket.connect();
    }
  }, []);

  const updateConfig = useCallback((config: RoomConfig) => {
    if (!socketRef.current || !sessionRef.current) return;
    socketRef.current.emit('room:update_config', { roomCode: sessionRef.current.roomCode, config });
  }, []);

  const kickPlayer = useCallback((targetPlayerId: string) => {
    if (!socketRef.current || !sessionRef.current) return;
    socketRef.current.emit('room:kick_player', {
      roomCode: sessionRef.current.roomCode,
      targetPlayerId,
    });
  }, []);

  const startGame = useCallback(() => {
    if (!socketRef.current || !sessionRef.current) return;
    socketRef.current.emit('game:start', { roomCode: sessionRef.current.roomCode });
  }, []);

  const forceCountdown = useCallback(() => {
    if (!socketRef.current || !sessionRef.current) return;
    socketRef.current.emit('game:force_countdown', { roomCode: sessionRef.current.roomCode });
  }, []);

  const nextRound = useCallback(() => {
    if (!socketRef.current || !sessionRef.current) return;
    socketRef.current.emit('game:next_round', { roomCode: sessionRef.current.roomCode });
  }, []);

  const resetToLobby = useCallback(() => {
    if (!socketRef.current || !sessionRef.current) return;
    socketRef.current.emit('game:reset_to_lobby', { roomCode: sessionRef.current.roomCode });
  }, []);

  const pressButton = useCallback(() => {
    if (!socketRef.current || !sessionRef.current) return;
    socketRef.current.emit('player:press', { roomCode: sessionRef.current.roomCode });
  }, []);

  const releaseButton = useCallback(() => {
    if (!socketRef.current || !sessionRef.current) return;
    socketRef.current.emit('player:release', { roomCode: sessionRef.current.roomCode });
  }, []);

  return {
    connected,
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
