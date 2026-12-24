import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { PublicRoomState, RoomConfig } from '../../../shared/types';
import { formatDurationJa } from '../utils/format';
import { RuleSettings } from './RuleSettings';

interface LobbyViewProps {
  roomState: PublicRoomState;
  isHost: boolean;
  isMonitor: boolean;
  myPlayerId: string | null;
  onUpdateConfig: (config: RoomConfig) => void;
  onKickPlayer: (targetPlayerId: string) => void;
  onStartGame: () => void;
  onOpenBriefing: () => void;
}

export const LobbyView: React.FC<LobbyViewProps> = ({
  roomState,
  isHost,
  isMonitor,
  myPlayerId,
  onUpdateConfig,
  onKickPlayer,
  onStartGame,
  onOpenBriefing,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [showRules, setShowRules] = useState(false);

  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  const joinUrl = `${baseUrl}?join=${roomState.roomCode}`;
  const boardUrl = `${baseUrl}?board=${roomState.roomCode}`;

  useEffect(() => {
    QRCode.toDataURL(joinUrl, {
      width: 220,
      margin: 1,
      color: { dark: '#111111', light: '#f6f3ec' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [joinUrl]);

  const copyJoinUrl = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const canStart = roomState.players.length >= 2;

  return (
    <main className={`main-container ${isMonitor ? 'main-container--wide' : ''}`}>
      <section className="panel lobby-hero">
        <span className="hero-eyebrow">ROOM CODE</span>
        <div className="code-display" id="lobby-room-code">
          {roomState.roomCode}
        </div>
        {qrDataUrl && (
          <div className="qr-frame">
            <img src={qrDataUrl} alt={`ルーム ${roomState.roomCode} 参加QRコード`} />
          </div>
        )}
        <p className="field-hint">スマホでQRコードを読み取るか、ルームコードを入力して参加</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button type="button" id="btn-copy-invite" className="btn btn-secondary btn-sm" onClick={copyJoinUrl}>
            {copied ? 'コピーしました' : '参加URLをコピー'}
          </button>
          <button type="button" id="btn-lobby-briefing" className="btn btn-secondary btn-sm" onClick={onOpenBriefing}>
            ▶ ルール説明を再生
          </button>
          {!isMonitor && (
            <a
              href={boardUrl}
              target="_blank"
              rel="noreferrer"
              className="btn btn-secondary btn-sm"
              style={{ textDecoration: 'none' }}
            >
              電光掲示板を別タブで開く
            </a>
          )}
        </div>
      </section>

      <section className="panel form-stack">
        <div className="panel-header">
          <h2 className="panel-title">参加プレイヤー（{roomState.players.length}人）</h2>
          <span className="mono" style={{ fontSize: '0.78rem', color: 'var(--ink-secondary)' }}>
            {formatDurationJa(roomState.config.initialTimeSec)} / {roomState.config.totalRounds}R
          </span>
        </div>

        {roomState.players.length === 0 ? (
          <p className="field-hint" style={{ textAlign: 'center', padding: '16px 0' }}>
            プレイヤーの参加を待っています...（2人以上で開始可能）
          </p>
        ) : (
          <div className="player-list">
            {roomState.players.map((p) => (
              <div key={p.id} className="player-row">
                <div className="player-row-left">
                  <span className={`status-dot ${p.connected ? '' : 'status-dot--off'}`} />
                  <span style={{ fontWeight: 600 }}>
                    {p.name}
                    {p.id === myPlayerId ? '（あなた）' : ''}
                  </span>
                  {p.isHost && <span className="tag">HOST</span>}
                </div>
                {isHost && !p.isHost && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => onKickPlayer(p.id)}
                  >
                    退出
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {isHost ? (
          <button
            type="button"
            id="btn-start-game"
            className="btn btn-primary btn-full"
            disabled={!canStart}
            onClick={onStartGame}
          >
            {canStart ? 'オークションを開始する' : 'あと1人以上の参加が必要です'}
          </button>
        ) : (
          <p className="field-hint" style={{ textAlign: 'center' }}>
            ホストがゲームを開始するまでお待ちください。
          </p>
        )}
      </section>

      <section className="panel form-stack">
        <div className="panel-header" style={{ marginBottom: showRules ? 14 : 0 }}>
          <h2 className="panel-title">現在のルール設定</h2>
          <button
            type="button"
            id="btn-toggle-rules"
            className="btn btn-secondary btn-sm"
            onClick={() => setShowRules((v) => !v)}
          >
            {showRules ? '閉じる' : isHost ? '変更する' : '確認する'}
          </button>
        </div>

        {!showRules ? (
          <p className="field-hint">
            持ち時間 {formatDurationJa(roomState.config.initialTimeSec)} ／ 全{roomState.config.totalRounds}ラウンド ／
            カウントダウン {roomState.config.countdownSec}秒 ／ 自分の残り時間：
            {roomState.config.showOwnRemainingTime ? '表示' : '非表示（記憶モード）'}
            {roomState.config.dokiDokiMode ? ' ／ ✦ ドキドキモード ON（1〜3個変動）' : ''}
          </p>
        ) : (
          <RuleSettings config={roomState.config} onChange={onUpdateConfig} disabled={!isHost} />
        )}
      </section>
    </main>
  );
};
