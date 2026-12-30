import React, { useState } from 'react';
import { PRESET_CONFIGS, RoomConfig } from '../../../shared/types';
import { RuleSettings } from './RuleSettings';

interface HomeViewProps {
  initialTab: 'join' | 'create' | 'monitor';
  initialRoomCode: string;
  connected: boolean;
  onCreateRoom: (hostName: string, hostRole: 'player' | 'monitor', config: RoomConfig) => Promise<boolean>;
  onJoinRoom: (roomCode: string, playerName: string) => Promise<boolean>;
  onJoinMonitor: (roomCode: string) => Promise<boolean>;
  onOpenBriefing: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  initialTab,
  initialRoomCode,
  connected,
  onCreateRoom,
  onJoinRoom,
  onJoinMonitor,
  onOpenBriefing,
}) => {
  const [tab, setTab] = useState<'join' | 'create' | 'monitor'>(initialTab);
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [playerName, setPlayerName] = useState('');
  const [hostName, setHostName] = useState('');
  const [hostRole, setHostRole] = useState<'player' | 'monitor'>('player');
  const [config, setConfig] = useState<RoomConfig>({ ...PRESET_CONFIGS.official });
  const [submitting, setSubmitting] = useState(false);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !roomCode.trim() || !playerName.trim()) return;
    setSubmitting(true);
    await onJoinRoom(roomCode.trim().toUpperCase(), playerName.trim());
    setSubmitting(false);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || (hostRole === 'player' && !hostName.trim())) return;
    setSubmitting(true);
    await onCreateRoom(hostRole === 'player' ? hostName.trim() : 'ディーラー', hostRole, config);
    setSubmitting(false);
  };

  const handleMonitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !roomCode.trim()) return;
    setSubmitting(true);
    await onJoinMonitor(roomCode.trim().toUpperCase());
    setSubmitting(false);
  };

  return (
    <main className="main-container">
      <section className="hero">
        <span className="hero-eyebrow">DEATH ROOM // PRISON MATCH</span>
        <h1 className="hero-title">TIME AUCTION</h1>
        <div className="ornament-divider" aria-hidden="true">◆</div>
        <p className="hero-sub">
          自分の「持ち時間」を賭けてバッジを競り落とす心理戦オークション。
          ボタンを押している間だけ時間が減り、最後まで押し続けた1名だけが落札する。
        </p>
        <button
          type="button"
          id="btn-home-briefing"
          className="btn btn-secondary btn-sm"
          style={{ marginTop: 6 }}
          onClick={onOpenBriefing}
        >
          ▶ ルール説明プレゼンを見る
        </button>
      </section>

      <nav className="tab-bar" aria-label="モード選択">
        <button
          type="button"
          id="tab-join"
          className={`tab-btn ${tab === 'join' ? 'tab-btn--active' : ''}`}
          onClick={() => setTab('join')}
        >
          ルームに参加
        </button>
        <button
          type="button"
          id="tab-create"
          className={`tab-btn ${tab === 'create' ? 'tab-btn--active' : ''}`}
          onClick={() => setTab('create')}
        >
          ルームを作成
        </button>
        <button
          type="button"
          id="tab-monitor"
          className={`tab-btn ${tab === 'monitor' ? 'tab-btn--active' : ''}`}
          onClick={() => setTab('monitor')}
        >
          電光掲示板
        </button>
      </nav>

      {tab === 'join' && (
        <form className="panel form-stack" onSubmit={handleJoin}>
          <div className="panel-header">
            <h2 className="panel-title">プレイヤーとして参加</h2>
          </div>

          <label className="field">
            <span className="field-label">ルームコード（4文字）</span>
            <input
              id="input-join-code"
              className="text-input text-input--code"
              type="text"
              maxLength={4}
              placeholder="ABCD"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              autoComplete="off"
              required
            />
          </label>

          <label className="field">
            <span className="field-label">あなたの名前</span>
            <input
              id="input-join-name"
              className="text-input"
              type="text"
              maxLength={16}
              placeholder="例: セドル"
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              required
            />
          </label>

          <button
            type="submit"
            id="btn-join-submit"
            className="btn btn-primary btn-full"
            disabled={!connected || submitting || roomCode.trim().length < 4 || !playerName.trim()}
          >
            {submitting ? '接続中...' : 'オークションに参加する'}
          </button>
        </form>
      )}

      {tab === 'create' && (
        <form className="panel form-stack" onSubmit={handleCreate}>
          <div className="panel-header">
            <h2 className="panel-title">新しいルームを作成</h2>
          </div>

          <div className="field">
            <span className="field-label">この端末の役割</span>
            <div className="role-grid">
              <button
                type="button"
                id="role-player"
                className={`role-card ${hostRole === 'player' ? 'role-card--active' : ''}`}
                onClick={() => setHostRole('player')}
              >
                <span className="role-card-title">ホスト兼プレイヤー</span>
                <span className="role-card-desc">自分のスマホで進行しつつゲームにも参加</span>
              </button>
              <button
                type="button"
                id="role-monitor"
                className={`role-card ${hostRole === 'monitor' ? 'role-card--active' : ''}`}
                onClick={() => setHostRole('monitor')}
              >
                <span className="role-card-title">電光掲示板（進行専用）</span>
                <span className="role-card-desc">PC・TV・タブレットに映して進行＆タイマー表示</span>
              </button>
            </div>
          </div>

          {hostRole === 'player' && (
            <label className="field">
              <span className="field-label">ホストのプレイヤー名</span>
              <input
                id="input-host-name"
                className="text-input"
                type="text"
                maxLength={16}
                placeholder="例: ハリン"
                value={hostName}
                onChange={(e) => setHostName(e.target.value)}
                required
              />
            </label>
          )}

          <div className="divider" />

          <RuleSettings config={config} onChange={setConfig} />

          <button
            type="submit"
            id="btn-create-submit"
            className="btn btn-primary btn-full"
            disabled={!connected || submitting || (hostRole === 'player' && !hostName.trim())}
          >
            {submitting ? '作成中...' : 'ルームを作成する'}
          </button>
        </form>
      )}

      {tab === 'monitor' && (
        <form className="panel form-stack" onSubmit={handleMonitor}>
          <div className="panel-header">
            <h2 className="panel-title">共有モニター（電光掲示板）を開く</h2>
          </div>
          <p className="field-hint">
            PC・タブレット・TVなどでこの画面を開くと、共通タイマーや獲得バッジ数、落札者発表、最終結果の感想戦ログを大きく表示できます。
          </p>

          <label className="field">
            <span className="field-label">ルームコード（4文字）</span>
            <input
              id="input-monitor-code"
              className="text-input text-input--code"
              type="text"
              maxLength={4}
              placeholder="ABCD"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              autoComplete="off"
              required
            />
          </label>

          <button
            type="submit"
            id="btn-monitor-submit"
            className="btn btn-primary btn-full"
            disabled={!connected || submitting || roomCode.trim().length < 4}
          >
            {submitting ? '接続中...' : '電光掲示板を表示する'}
          </button>
        </form>
      )}
    </main>
  );
};
