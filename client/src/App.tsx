import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BoardMonitorView } from './components/BoardMonitorView';
import { HomeView } from './components/HomeView';
import { LobbyView } from './components/LobbyView';
import { PlayerGameView } from './components/PlayerGameView';
import { ResultsView } from './components/ResultsView';
import { usePeerGame } from './hooks/usePeerGame';
import { SoundCue, useSound } from './hooks/useSound';
import { formatDurationJa } from './utils/format';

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
  // Sound defaults ON for monitor URLs, OFF for smartphones in the same room (toggleable in menu)
  const sound = useSound(initialParams.autoBoard);

  const handleSoundCue = (cue: SoundCue) => {
    // RoundResultReveal plays suspense -> winner/nobid -> score_up in sync with the animation
    if (cue === 'round_end_winner' || cue === 'round_end_nobid') return;
    sound.play(cue);
  };

  const game = usePeerGame(handleSoundCue);
  const [stealthMode, setStealthMode] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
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

  // Close menu on Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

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

  const handleLeave = () => {
    setMenuOpen(false);
    game.leaveRoom();
  };

  return (
    <div className={`app-shell ${isStealthActive ? 'app-shell--stealth' : ''}`}>
      <header className={`topbar ${isStealthActive ? 'topbar--stealth' : ''}`}>
        <div className="brand-mark">
          <span className="brand-emblem" aria-hidden="true">◆</span>
          <span className="brand-title">TIME AUCTION</span>
          {game.roomState && <span className="room-chip">{game.roomState.roomCode}</span>}
        </div>

        <button
          type="button"
          id="btn-open-menu"
          className="menu-trigger"
          onClick={() => setMenuOpen(true)}
          aria-label="メニューを開く"
          aria-expanded={menuOpen}
        >
          <span>MENU</span>
          <span aria-hidden="true">☰</span>
        </button>
      </header>

      {/* Slide-Over Settings & Room Menu */}
      {menuOpen && (
        <div
          className="menu-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="オプションメニュー"
          onClick={() => setMenuOpen(false)}
        >
          <div className="menu-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="menu-drawer-header">
              <span className="menu-drawer-title">◆ MENU</span>
              <button
                type="button"
                id="btn-close-menu"
                className="btn btn-secondary btn-sm"
                onClick={() => setMenuOpen(false)}
              >
                閉じる
              </button>
            </div>

            <div className="menu-section">
              <span className="menu-section-label">オプション設定</span>

              <label className="toggle-row">
                <div className="toggle-text">
                  <span className="toggle-title">効果音（SE）</span>
                  <span className="toggle-desc">カウントダウン・落札発表・順位音</span>
                </div>
                <span className="switch">
                  <input
                    id="btn-toggle-sound"
                    type="checkbox"
                    checked={sound.enabled}
                    onChange={(e) => sound.setEnabled(e.target.checked)}
                  />
                  <span className="switch-track" />
                </span>
              </label>

              {game.roomState && !isMonitor && (
                <label className="toggle-row">
                  <div className="toggle-text">
                    <span className="toggle-title">ステルスUI</span>
                    <span className="toggle-desc">入札中、画面の光で離脱がバレるのを防ぐ</span>
                  </div>
                  <span className="switch">
                    <input
                      id="btn-toggle-stealth"
                      type="checkbox"
                      checked={stealthMode}
                      onChange={(e) => setStealthMode(e.target.checked)}
                    />
                    <span className="switch-track" />
                  </span>
                </label>
              )}
            </div>

            {game.roomState && (
              <div className="menu-section">
                <span className="menu-section-label">現在のルーム情報</span>
                <div
                  style={{
                    padding: '12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'rgba(7, 7, 9, 0.85)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: '0.78rem',
                    color: 'var(--ink-secondary)',
                    lineHeight: 1.7,
                  }}
                >
                  <div>
                    ルームコード：<span className="mono" style={{ color: 'var(--brass-bright)', fontWeight: 700 }}>{game.roomState.roomCode}</span>
                  </div>
                  <div>
                    持ち時間：{formatDurationJa(game.roomState.config.initialTimeSec)} ／ 全{game.roomState.config.totalRounds}R
                  </div>
                  <div>
                    残り時間表示：{game.roomState.config.showOwnRemainingTime ? 'ON' : 'OFF（記憶モード）'}
                  </div>
                </div>
              </div>
            )}

            {game.session && (
              <div className="menu-footer">
                {isHost && game.roomState?.phase === 'READY' && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm btn-full"
                    onClick={() => {
                      setMenuOpen(false);
                      game.forceCountdown();
                    }}
                  >
                    カウントダウンを強制開始
                  </button>
                )}
                <button
                  type="button"
                  id="btn-leave-room"
                  className="btn btn-danger btn-sm btn-full"
                  onClick={handleLeave}
                >
                  ルームから退出する
                </button>
              </div>
            )}
          </div>
        </div>
      )}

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
