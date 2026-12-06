import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BoardMonitorView } from './components/BoardMonitorView';
import { HomeView } from './components/HomeView';
import { LobbyView } from './components/LobbyView';
import { PlayerGameView } from './components/PlayerGameView';
import { ResultsView } from './components/ResultsView';
import { usePeerGame } from './hooks/usePeerGame';
import { SoundCue, useSound } from './hooks/useSound';

function parseUrlParams(): { tab: 'join' | 'create' | 'monitor'; code: string; autoBoard: boolean } {
  const params = new URLSearchParams(window.location.search);
  const joinCode = params.get('join');
  if (joinCode) {
    return { tab: 'join', code: joinCode.toUpperCase().slice(0, 4), autoBoard: false };
  }
  const boardCode = params.get('board');
  if (boardCode) {
    return { tab: 'monitor', code: boardCode.toUpperCase().slice(0, 4), autoBoard: true };
  }
  return { tab: 'join', code: '', autoBoard: false };
}

export const App: React.FC = () => {
  const initialParams = useMemo(() => parseUrlParams(), []);
  // Sound defaults ON for monitor URLs, OFF for smartphones in the same room (toggleable anytime)
  const sound = useSound(initialParams.autoBoard);

  const handleSoundCue = (cue: SoundCue) => {
    // RoundResultReveal plays suspense -> winner/nobid -> score_up in sync with the animation
    if (cue === 'round_end_winner' || cue === 'round_end_nobid') return;
    sound.play(cue);
  };

  const game = usePeerGame(handleSoundCue);
  const [stealthMode, setStealthMode] = useState(true);
  const autoJoinedBoardRef = useRef(false);

  // Sync default sound when entering monitor mode
  useEffect(() => {
    if (game.session?.role === 'monitor') {
      sound.setEnabled(true);
    }
  }, [game.session?.role]);

  // Sync stealth default from room config when joining a room
  useEffect(() => {
    if (game.roomState?.config) {
      setStealthMode(game.roomState.config.stealthModeDefault);
    }
  }, [game.roomState?.roomCode]);

  // Auto-join board monitor when opened via ?board=CODE
  useEffect(() => {
    if (
      initialParams.autoBoard &&
      initialParams.code.length === 4 &&
      game.connected &&
      !game.session &&
      !autoJoinedBoardRef.current
    ) {
      autoJoinedBoardRef.current = true;
      game.joinMonitor(initialParams.code);
    }
  }, [initialParams, game.connected, game.session, game.joinMonitor]);

  // Screen Wake Lock while in an active room to prevent mobile screen sleep
  useEffect(() => {
    if (!game.roomState) return;
    let wakeLock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };

    const requestLock = async () => {
      try {
        if (nav.wakeLock) {
          wakeLock = await nav.wakeLock.request('screen');
        }
      } catch {
        // ignore unsupported or denied wake lock
      }
    };

    requestLock();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        requestLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      wakeLock?.release().catch(() => {});
    };
  }, [Boolean(game.roomState)]);

  const isMonitor = game.session?.role === 'monitor';
  const isHost = Boolean(game.session?.isHost);
  const isStealthActive =
    !isMonitor &&
    stealthMode &&
    (game.roomState?.phase === 'COUNTDOWN' || game.roomState?.phase === 'BIDDING');

  return (
    <div className={`app-shell ${isStealthActive ? 'app-shell--stealth' : ''}`}>
      <header className={`topbar ${isStealthActive ? 'topbar--stealth' : ''}`}>
        <div className="brand-mark">
          <span className="brand-title">TIME AUCTION</span>
          {game.roomState && <span className="room-chip">{game.roomState.roomCode}</span>}
        </div>

        <div className="topbar-actions">
          {game.roomState && !isMonitor && (
            <button
              type="button"
              id="btn-toggle-stealth"
              className={`icon-btn ${stealthMode ? 'icon-btn--active' : ''}`}
              onClick={() => setStealthMode((v) => !v)}
              title="入札中に画面の明るさや色変化を抑えます"
            >
              ステルス {stealthMode ? 'ON' : 'OFF'}
            </button>
          )}

          <button
            type="button"
            id="btn-toggle-sound"
            className={`icon-btn ${sound.enabled ? 'icon-btn--active' : ''}`}
            onClick={() => sound.setEnabled((v) => !v)}
          >
            SE {sound.enabled ? 'ON' : 'OFF'}
          </button>

          {game.session && (
            <button type="button" id="btn-leave-room" className="icon-btn" onClick={game.leaveRoom}>
              退出
            </button>
          )}
        </div>
      </header>

      {game.error && (
        <div style={{ maxWidth: 560, width: '100%', margin: '12px auto 0', padding: '0 16px' }}>
          <div className="error-banner" role="alert">
            <span>{game.error}</span>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => game.setError(null)}
            >
              閉じる
            </button>
          </div>
        </div>
      )}

      {!game.roomState ? (
        <HomeView
          initialTab={initialParams.tab}
          initialRoomCode={initialParams.code}
          connected={game.connected}
          onCreateRoom={game.createRoom}
          onJoinRoom={game.joinRoom}
          onJoinMonitor={game.joinMonitor}
        />
      ) : game.roomState.phase === 'LOBBY' ? (
        <LobbyView
          roomState={game.roomState}
          isHost={isHost}
          isMonitor={isMonitor}
          myPlayerId={game.session?.playerId ?? null}
          onUpdateConfig={game.updateConfig}
          onKickPlayer={game.kickPlayer}
          onStartGame={game.startGame}
        />
      ) : game.roomState.phase === 'GAME_OVER' ? (
        <ResultsView
          roomState={game.roomState}
          isHost={isHost}
          onResetToLobby={game.resetToLobby}
        />
      ) : isMonitor ? (
        <BoardMonitorView
          roomState={game.roomState}
          isHost={isHost}
          clockOffsetMs={game.clockOffsetMs}
          onForceCountdown={game.forceCountdown}
          onNextRound={game.nextRound}
          onPlaySound={sound.play}
        />
      ) : (
        <PlayerGameView
          roomState={game.roomState}
          personal={game.personal}
          isHost={isHost}
          clockOffsetMs={game.clockOffsetMs}
          stealthMode={stealthMode}
          onPress={game.pressButton}
          onRelease={game.releaseButton}
          onForceCountdown={game.forceCountdown}
          onNextRound={game.nextRound}
          onPlaySound={sound.play}
        />
      )}
    </div>
  );
};
