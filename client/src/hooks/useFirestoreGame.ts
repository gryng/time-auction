import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  onSnapshot,
  setDoc,
  Unsubscribe,
} from 'firebase/firestore';
import { GameManager, generateRoomCode } from '../../../server/gameManager';
import { PersonalState, PublicRoomState, RoomConfig } from '../../../shared/types';
import { db, ensureAnonymousAuth } from '../network/firebase';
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

interface FirestoreSoundCue {
  id: number;
  cue: 'countdown_start' | 'bidding_start' | 'round_end_winner' | 'round_end_nobid' | 'game_over';
}

interface FirestoreRoomDoc {
  hostUid: string;
  roomCode: string;
  state: PublicRoomState;
  soundCue?: FirestoreSoundCue | null;
  updatedAt: number;
}

interface FirestoreActionDoc {
  uid: string;
  type: 'join' | 'press' | 'release';
  playerName?: string;
  token?: string | null;
  createdAt: number;
}

interface FirestorePrivateDoc {
  uid: string;
  playerId: string | null;
  token: string | null;
  personal: PersonalState | null;
  joinError: string | null;
  kicked: boolean;
  updatedAt: number;
}

const ROOMS_COLLECTION = 'time_auction_rooms';
const HOST_LOCAL_ID = 'HOST_LOCAL';
const STORAGE_KEY = 'time_auction_guest_session_v3';
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;

function stripUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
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

function formatFirestoreError(err: unknown, fallback: string): string {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'permission-denied') {
    return 'Firestore へのアクセスが拒否されました。Firebase Console で最新の firestore.rules が公開されているか確認してください。';
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

export function useFirestoreGame(onSoundCue: (cue: SoundCue) => void) {
  const gmRef = useRef<GameManager | null>(null);
  const uidRef = useRef<string | null>(null);
  const unsubActionsRef = useRef<Unsubscribe | null>(null);
  const unsubRoomRef = useRef<Unsubscribe | null>(null);
  const unsubPrivateRef = useRef<Unsubscribe | null>(null);
  const processedActionIdsRef = useRef<Set<string>>(new Set());
  const playerTokensRef = useRef<Map<string, { playerId: string; token: string }>>(new Map());
  const lastPublicJsonRef = useRef<string>('');
  const lastPrivateJsonRef = useRef<Map<string, string>>(new Map());
  const soundCueSeqRef = useRef<number>(0);
  const latestSoundCueRef = useRef<FirestoreSoundCue | null>(null);
  const lastPlayedSoundIdRef = useRef<number>(-1);
  const manualLeaveRef = useRef<boolean>(false);
  const hostRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const cleanupSubscriptions = useCallback(() => {
    if (hostRetryTimerRef.current) {
      clearTimeout(hostRetryTimerRef.current);
      hostRetryTimerRef.current = null;
    }
    if (gmRef.current) {
      gmRef.current.destroy();
      gmRef.current = null;
    }
    if (unsubActionsRef.current) {
      unsubActionsRef.current();
      unsubActionsRef.current = null;
    }
    if (unsubRoomRef.current) {
      unsubRoomRef.current();
      unsubRoomRef.current = null;
    }
    if (unsubPrivateRef.current) {
      unsubPrivateRef.current();
      unsubPrivateRef.current = null;
    }
    processedActionIdsRef.current.clear();
    playerTokensRef.current.clear();
    lastPublicJsonRef.current = '';
    lastPrivateJsonRef.current.clear();
    soundCueSeqRef.current = 0;
    latestSoundCueRef.current = null;
    lastPlayedSoundIdRef.current = -1;
  }, []);

  useEffect(() => {
    return () => {
      cleanupSubscriptions();
    };
  }, [cleanupSubscriptions]);

  const allocateUniqueRoomCode = useCallback(async (): Promise<string> => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = generateRoomCode();
      const snap = await getDoc(doc(db, ROOMS_COLLECTION, code));
      if (!snap.exists()) {
        return code;
      }
    }
    throw new Error('ルームコードの発行に失敗しました。もう一度お試しください。');
  }, []);

  const syncPrivateDoc = useCallback(
    (
      roomCode: string,
      targetUid: string,
      payload: Omit<FirestorePrivateDoc, 'uid' | 'updatedAt'>,
      attempt = 0
    ): Promise<void> => {
      const privRef = doc(db, ROOMS_COLLECTION, roomCode, 'private', targetUid);
      const docData: FirestorePrivateDoc = stripUndefined({
        uid: targetUid,
        ...payload,
        updatedAt: Date.now(),
      });
      return setDoc(privRef, docData).catch(() => {
        if (attempt < 3 && !manualLeaveRef.current) {
          return new Promise<void>((resolve) => {
            setTimeout(() => {
              syncPrivateDoc(roomCode, targetUid, payload, attempt + 1).then(resolve);
            }, 350 * (attempt + 1));
          });
        }
      });
    },
    []
  );

  const createRoom = useCallback(
    async (hostName: string, hostRole: 'player' | 'monitor', config: RoomConfig): Promise<boolean> => {
      manualLeaveRef.current = false;
      cleanupSubscriptions();
      saveGuestSession(null);
      setError(null);
      setReconnecting(false);

      try {
        const hostUid = await ensureAnonymousAuth();
        uidRef.current = hostUid;

        const roomCode = await allocateUniqueRoomCode();
        const roomRef = doc(db, ROOMS_COLLECTION, roomCode);

        const pushRoomStateToFirestore = (
          state: PublicRoomState,
          force = false,
          attempt = 0
        ): Promise<void> => {
          const fingerprint = JSON.stringify({
            ...state,
            serverNow: 0,
            _cueId: latestSoundCueRef.current?.id ?? 0,
          });
          if (!force && fingerprint === lastPublicJsonRef.current) {
            return Promise.resolve();
          }
          lastPublicJsonRef.current = fingerprint;

          const payload: FirestoreRoomDoc = stripUndefined({
            hostUid,
            roomCode,
            state,
            soundCue: latestSoundCueRef.current,
            updatedAt: Date.now(),
          });
          return setDoc(roomRef, payload).catch((err) => {
            // Clear fingerprint so subsequent updates or retries are not suppressed
            if (lastPublicJsonRef.current === fingerprint) {
              lastPublicJsonRef.current = '';
            }
            if (attempt < 5 && gmRef.current === gm && !manualLeaveRef.current) {
              if (hostRetryTimerRef.current) clearTimeout(hostRetryTimerRef.current);
              hostRetryTimerRef.current = setTimeout(() => {
                hostRetryTimerRef.current = null;
                if (gmRef.current !== gm || manualLeaveRef.current) return;
                const latest = gm.getPublicState(roomCode);
                if (latest) {
                  pushRoomStateToFirestore(latest, true, attempt + 1).catch(() => {});
                }
              }, 350 * (attempt + 1));
            }
            throw err;
          });
        };

        let isInitialized = false;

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

            if (!isInitialized) return;

            pushRoomStateToFirestore(state).catch(() => {});

            // Sync personal states only for already-registered players whose private state actually changed.
            // Players currently inside gm.joinRoom() are synced right after joinRoom returns with their token.
            for (const { playerId, socketId: playerUid } of gm.getRoomPlayerSockets(code)) {
              if (playerUid === HOST_LOCAL_ID) continue;
              const meta = playerTokensRef.current.get(playerUid);
              if (!meta) continue;
              const p = gm.getPersonalState(code, playerId);
              if (!p) continue;
              const privJson = JSON.stringify(p);
              if (lastPrivateJsonRef.current.get(playerUid) === privJson) continue;
              lastPrivateJsonRef.current.set(playerUid, privJson);

              syncPrivateDoc(code, playerUid, {
                playerId,
                token: meta.token,
                personal: p,
                joinError: null,
                kicked: false,
              });
            }
          },
          onSoundCue: (code, cue) => {
            onSoundCueRef.current(cue);
            soundCueSeqRef.current += 1;
            latestSoundCueRef.current = { id: soundCueSeqRef.current, cue };
            if (!isInitialized) return;
            const state = gm.getPublicState(code);
            if (state) {
              pushRoomStateToFirestore(state, true).catch(() => {});
            }
          },
        });
        gmRef.current = gm;

        const created = gm.createRoom(HOST_LOCAL_ID, hostName, hostRole, config, roomCode);
        const initialState = gm.getPublicState(created.roomCode);
        if (!initialState) {
          throw new Error('ルーム状態の初期化に失敗しました。');
        }

        // Write initial room document synchronously so we surface any Firestore rule error immediately
        await pushRoomStateToFirestore(initialState, true);
        isInitialized = true;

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
        setRoomState(initialState);
        if (created.playerId) {
          const initialPersonal = gm.getPersonalState(created.roomCode, created.playerId);
          if (initialPersonal) setPersonal(initialPersonal);
        }

        // Listen for incoming guest actions in real time
        const actionsRef = collection(db, ROOMS_COLLECTION, created.roomCode, 'actions');
        unsubActionsRef.current = onSnapshot(
          actionsRef,
          (snapshot) => {
            const added = snapshot
              .docChanges()
              .filter((change) => change.type === 'added')
              .map((change) => ({
                id: change.doc.id,
                ref: change.doc.ref,
                data: change.doc.data() as FirestoreActionDoc,
              }))
              .sort((a, b) => (a.data.createdAt ?? 0) - (b.data.createdAt ?? 0));

            for (const item of added) {
              if (processedActionIdsRef.current.has(item.id)) continue;
              processedActionIdsRef.current.add(item.id);
              const action = item.data;

              // Delete processed action asynchronously
              deleteDoc(item.ref).catch(() => {});

              if (!action || typeof action !== 'object' || !action.uid) continue;

              if (action.type === 'join') {
                const res = gm.joinRoom(
                  action.uid,
                  created.roomCode,
                  action.playerName ?? '',
                  action.token ?? undefined
                );
                if (res.ok) {
                  playerTokensRef.current.set(action.uid, {
                    playerId: res.playerId,
                    token: res.token,
                  });
                  const p = gm.getPersonalState(res.roomCode, res.playerId);
                  if (p) {
                    lastPrivateJsonRef.current.set(action.uid, JSON.stringify(p));
                  }
                  syncPrivateDoc(res.roomCode, action.uid, {
                    playerId: res.playerId,
                    token: res.token,
                    personal: p,
                    joinError: null,
                    kicked: false,
                  });
                } else {
                  syncPrivateDoc(created.roomCode, action.uid, {
                    playerId: null,
                    token: null,
                    personal: null,
                    joinError: res.error,
                    kicked: false,
                  });
                }
              } else if (action.type === 'press') {
                gm.pressButton(action.uid, created.roomCode);
              } else if (action.type === 'release') {
                gm.releaseButton(action.uid, created.roomCode);
              }
            }
          },
          (err) => {
            setError(
              formatFirestoreError(
                err,
                'Firestore のリアルタイム監視エラーが発生しました。通信環境を確認してください。'
              )
            );
          }
        );

        return true;
      } catch (err) {
        cleanupSubscriptions();
        setError(
          formatFirestoreError(
            err,
            'ルームの作成に失敗しました。ネットワーク接続と Firebase 設定を確認してください。'
          )
        );
        return false;
      }
    },
    [allocateUniqueRoomCode, cleanupSubscriptions, syncPrivateDoc]
  );

  const connectAsGuest = useCallback(
    async (
      rawRoomCode: string,
      role: 'player' | 'monitor',
      playerName: string,
      existingToken?: string,
      isAutoReconnect = false
    ): Promise<boolean> => {
      manualLeaveRef.current = false;
      cleanupSubscriptions();

      if (!isAutoReconnect) {
        setError(null);
      }

      const roomCode = rawRoomCode.trim().toUpperCase();
      if (!/^[A-Z0-9]{4,6}$/.test(roomCode)) {
        setError('ルームコードは4文字の英数字で入力してください。');
        return false;
      }

      try {
        const uid = await ensureAnonymousAuth();
        uidRef.current = uid;

        const roomRef = doc(db, ROOMS_COLLECTION, roomCode);
        const snap = await getDoc(roomRef);
        if (!snap.exists()) {
          if (isAutoReconnect) {
            saveGuestSession(null);
            setSession(null);
            setRoomState(null);
            setPersonal(null);
            setReconnecting(false);
          }
          setError('ルームが見つかりません。コードを確認してください。');
          return false;
        }

        const initialDoc = snap.data() as Partial<FirestoreRoomDoc>;
        if (!initialDoc?.state) {
          setError('ルームデータの読み込みに失敗しました。');
          return false;
        }

        lastPlayedSoundIdRef.current = initialDoc.soundCue?.id ?? 0;
        setClockOffsetMs(initialDoc.state.serverNow - Date.now());
        setRoomState(initialDoc.state);

        // Subscribe to public room document
        unsubRoomRef.current = onSnapshot(
          roomRef,
          (docSnap) => {
            if (manualLeaveRef.current) return;
            if (!docSnap.exists()) {
              saveGuestSession(null);
              cleanupSubscriptions();
              sessionRef.current = null;
              setSession(null);
              setRoomState(null);
              setPersonal(null);
              setReconnecting(false);
              setError('ホストがルームを終了しました。');
              return;
            }
            const data = docSnap.data() as Partial<FirestoreRoomDoc>;
            if (!data?.state) return;

            setReconnecting(false);
            setClockOffsetMs(data.state.serverNow - Date.now());
            setRoomState(data.state);

            if (data.soundCue && data.soundCue.id > lastPlayedSoundIdRef.current) {
              lastPlayedSoundIdRef.current = data.soundCue.id;
              onSoundCueRef.current(data.soundCue.cue);
            }
          },
          (err) => {
            if (manualLeaveRef.current) return;
            setError(formatFirestoreError(err, 'Firestore 接続エラーが発生しました。'));
          }
        );

        // Monitor only needs the public room snapshot — no write or private doc required
        if (role === 'monitor') {
          const nextSession: SessionInfo = {
            roomCode,
            role: 'monitor',
            playerId: null,
            playerName: '電光掲示板',
            token: '',
            isHost: false,
          };
          sessionRef.current = nextSession;
          setSession(nextSession);
          saveGuestSession(nextSession);
          setReconnecting(false);
          setError(null);
          return true;
        }

        // Player mode: subscribe to own private/{uid} doc and send join action
        const joinSubmittedAt = Date.now();
        return await new Promise<boolean>((resolve) => {
          let settled = false;
          let joinPollInterval: ReturnType<typeof setInterval> | null = null;

          const finish = (ok: boolean, errMsg?: string) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutId);
            if (joinPollInterval) {
              clearInterval(joinPollInterval);
              joinPollInterval = null;
            }
            if (!ok) {
              cleanupSubscriptions();
              if (isAutoReconnect) {
                saveGuestSession(null);
                sessionRef.current = null;
                setSession(null);
                setRoomState(null);
                setPersonal(null);
                setReconnecting(false);
              }
              if (errMsg) setError(errMsg);
            } else {
              setReconnecting(false);
              setError(null);
            }
            resolve(ok);
          };

          const timeoutId = setTimeout(() => {
            finish(
              false,
              'ホストからの応答がありませんでした。ホスト端末が開いているか確認してください。'
            );
          }, 12000);

          const handlePrivateData = (data: FirestorePrivateDoc) => {
            if (data.kicked) {
              // Ignore stale kicked:true docs left over from before this new join attempt
              if (!settled && data.updatedAt < joinSubmittedAt - 1000) {
                return;
              }
              manualLeaveRef.current = true;
              saveGuestSession(null);
              cleanupSubscriptions();
              sessionRef.current = null;
              setSession(null);
              setRoomState(null);
              setPersonal(null);
              setReconnecting(false);
              setError('ホストによりルームから退出させられました。');
              if (!settled) {
                settled = true;
                clearTimeout(timeoutId);
                if (joinPollInterval) {
                  clearInterval(joinPollInterval);
                  joinPollInterval = null;
                }
                resolve(false);
              }
              return;
            }

            // Ignore stale error docs from before this join attempt
            if (data.joinError && data.updatedAt >= joinSubmittedAt - 1000) {
              finish(false, data.joinError);
              return;
            }

            if (data.playerId) {
              const nextSession: SessionInfo = {
                roomCode,
                role: 'player',
                playerId: data.playerId,
                playerName: playerName.trim(),
                token: data.token ?? existingToken ?? '',
                isHost: false,
              };
              sessionRef.current = nextSession;
              setSession(nextSession);
              saveGuestSession(nextSession);

              if (data.personal) {
                setPersonal(data.personal);
              }
              finish(true);
            }
          };

          const privRef = doc(db, ROOMS_COLLECTION, roomCode, 'private', uid);
          unsubPrivateRef.current = onSnapshot(
            privRef,
            (privSnap) => {
              if (manualLeaveRef.current || !privSnap.exists()) return;
              handlePrivateData(privSnap.data() as FirestorePrivateDoc);
            },
            (err) => {
              if (manualLeaveRef.current) return;
              finish(false, formatFirestoreError(err, 'プレイヤー情報の同期に失敗しました。'));
            }
          );

          // Fallback poll during join handshake in case mobile onSnapshot misses initial doc creation
          joinPollInterval = setInterval(async () => {
            if (settled || manualLeaveRef.current) return;
            try {
              const snap = await getDocFromServer(privRef).catch(() => getDoc(privRef));
              if (!settled && !manualLeaveRef.current && snap.exists()) {
                handlePrivateData(snap.data() as FirestorePrivateDoc);
              }
            } catch {
              // ignore transient errors while polling
            }
          }, 1800);

          const actionsRef = collection(db, ROOMS_COLLECTION, roomCode, 'actions');
          const actionPayload: FirestoreActionDoc = {
            uid,
            type: 'join',
            playerName: playerName.trim().slice(0, 32),
            token: existingToken ?? null,
            createdAt: Date.now(),
          };
          addDoc(actionsRef, actionPayload).catch((err) => {
            finish(false, formatFirestoreError(err, 'ルームへの参加リクエスト送信に失敗しました。'));
          });
        });
      } catch (err) {
        cleanupSubscriptions();
        setError(formatFirestoreError(err, 'Firebase への接続に失敗しました。'));
        return false;
      }
    },
    [cleanupSubscriptions]
  );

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

  // Guest watchdog: if a device stays in COUNTDOWN past countdownEndAt (e.g. mobile snapshot hiccup),
  // actively pull the latest room document from Firestore server so it transitions to BIDDING immediately.
  useEffect(() => {
    const cur = sessionRef.current;
    if (!cur || cur.isHost || !roomState) return;
    if (roomState.phase !== 'COUNTDOWN' || roomState.countdownEndAt === null) return;

    let cancelled = false;
    let pollInterval: ReturnType<typeof setInterval> | null = null;

    const pullLatestFromServer = async () => {
      if (cancelled || manualLeaveRef.current) return;
      try {
        const roomRef = doc(db, ROOMS_COLLECTION, cur.roomCode);
        const snap = await getDocFromServer(roomRef).catch(() => getDoc(roomRef));
        if (cancelled || !snap.exists()) return;
        const data = snap.data() as Partial<FirestoreRoomDoc>;
        if (!data?.state) return;
        if (data.state.phase !== 'COUNTDOWN') {
          setClockOffsetMs(data.state.serverNow - Date.now());
          setRoomState(data.state);
          if (data.soundCue && data.soundCue.id > lastPlayedSoundIdRef.current) {
            lastPlayedSoundIdRef.current = data.soundCue.id;
            onSoundCueRef.current(data.soundCue.cue);
          }
          if (pollInterval) {
            clearInterval(pollInterval);
            pollInterval = null;
          }
        }
      } catch {
        // ignore transient network errors; next poll will retry
      }
    };

    const serverNow = Date.now() + clockOffsetMs;
    const waitMs = Math.max(300, roomState.countdownEndAt - serverNow + 700);
    const startTimer = setTimeout(() => {
      pullLatestFromServer();
      pollInterval = setInterval(pullLatestFromServer, 1100);
    }, waitMs);

    return () => {
      cancelled = true;
      clearTimeout(startTimer);
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [session?.roomCode, session?.isHost, roomState?.phase, roomState?.countdownEndAt, clockOffsetMs]);

  // Guest visibility/online catch-up: pull latest server state whenever the tab returns to foreground
  useEffect(() => {
    const syncNow = async () => {
      if (document.visibilityState !== 'visible') return;
      const cur = sessionRef.current;
      if (!cur || cur.isHost || manualLeaveRef.current) return;
      try {
        const roomRef = doc(db, ROOMS_COLLECTION, cur.roomCode);
        const snap = await getDocFromServer(roomRef).catch(() => getDoc(roomRef));
        if (!snap.exists()) return;
        const data = snap.data() as Partial<FirestoreRoomDoc>;
        if (data?.state) {
          setClockOffsetMs(data.state.serverNow - Date.now());
          setRoomState(data.state);
          if (data.soundCue && data.soundCue.id > lastPlayedSoundIdRef.current) {
            lastPlayedSoundIdRef.current = data.soundCue.id;
            onSoundCueRef.current(data.soundCue.cue);
          }
        }
        const uid = uidRef.current;
        if (cur.role === 'player' && uid) {
          const privRef = doc(db, ROOMS_COLLECTION, cur.roomCode, 'private', uid);
          const privSnap = await getDocFromServer(privRef).catch(() => getDoc(privRef));
          if (privSnap.exists()) {
            const pData = privSnap.data() as FirestorePrivateDoc;
            if (pData.personal) {
              setPersonal(pData.personal);
            }
          }
        }
      } catch {
        // ignore
      }
    };

    document.addEventListener('visibilitychange', syncNow);
    window.addEventListener('online', syncNow);
    return () => {
      document.removeEventListener('visibilitychange', syncNow);
      window.removeEventListener('online', syncNow);
    };
  }, []);

  const retryReconnectNow = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur || cur.isHost) return;
    setReconnecting(true);
    setError(null);
    connectAsGuest(cur.roomCode, cur.role, cur.playerName, cur.token, true);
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
    const cur = sessionRef.current;
    if (cur?.isHost && cur.roomCode) {
      deleteDoc(doc(db, ROOMS_COLLECTION, cur.roomCode)).catch(() => {});
    }
    saveGuestSession(null);
    cleanupSubscriptions();
    sessionRef.current = null;
    setSession(null);
    setRoomState(null);
    setPersonal(null);
    setReconnecting(false);
    setError(null);
    if (window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [cleanupSubscriptions]);

  const updateConfig = useCallback((config: RoomConfig) => {
    const gm = gmRef.current;
    const cur = sessionRef.current;
    if (!gm || !cur) return;
    const err = gm.updateConfig(HOST_LOCAL_ID, cur.roomCode, config);
    if (err) setError(err);
  }, []);

  const kickPlayer = useCallback(
    (targetPlayerId: string) => {
      const gm = gmRef.current;
      const cur = sessionRef.current;
      if (!gm || !cur) return;
      const { kickedSocketId, error: err } = gm.kickPlayer(HOST_LOCAL_ID, cur.roomCode, targetPlayerId);
      if (err) {
        setError(err);
        return;
      }
      if (kickedSocketId && kickedSocketId !== HOST_LOCAL_ID) {
        playerTokensRef.current.delete(kickedSocketId);
        lastPrivateJsonRef.current.delete(kickedSocketId);
        syncPrivateDoc(cur.roomCode, kickedSocketId, {
          playerId: null,
          token: null,
          personal: null,
          joinError: null,
          kicked: true,
        });
      }
    },
    [syncPrivateDoc]
  );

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

  const pushGuestAction = useCallback((type: 'press' | 'release') => {
    const cur = sessionRef.current;
    const uid = uidRef.current;
    if (!cur || cur.isHost || !uid) return;
    const roomCode = cur.roomCode;
    const actionsRef = collection(db, ROOMS_COLLECTION, roomCode, 'actions');
    const payload: FirestoreActionDoc = {
      uid,
      type,
      createdAt: Date.now(),
    };
    const sendWithRetry = (attempt: number) => {
      addDoc(actionsRef, payload).catch(() => {
        if (attempt < 3 && !manualLeaveRef.current && sessionRef.current?.roomCode === roomCode) {
          setTimeout(() => sendWithRetry(attempt + 1), 250 * (attempt + 1));
        }
      });
    };
    sendWithRetry(0);
  }, []);

  const pressButton = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur) return;
    if (cur.isHost && gmRef.current) {
      gmRef.current.pressButton(HOST_LOCAL_ID, cur.roomCode);
    } else {
      pushGuestAction('press');
    }
  }, [pushGuestAction]);

  const releaseButton = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur) return;
    if (cur.isHost && gmRef.current) {
      gmRef.current.releaseButton(HOST_LOCAL_ID, cur.roomCode);
    } else {
      pushGuestAction('release');
    }
  }, [pushGuestAction]);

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
