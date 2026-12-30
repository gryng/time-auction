import React, { useEffect, useMemo, useState } from 'react';
import { PublicRoomState } from '../../../shared/types';
import { formatMs } from '../utils/format';

interface ResultsViewProps {
  roomState: PublicRoomState;
  isHost: boolean;
  isMonitor: boolean;
  onResetToLobby: () => void;
}

const FINALE_EMBERS = [
  { id: 0, left: '6%', delay: '0s', dur: '7.5s', size: 4 },
  { id: 1, left: '14%', delay: '1.2s', dur: '9.2s', size: 3 },
  { id: 2, left: '23%', delay: '2.4s', dur: '8.1s', size: 5 },
  { id: 3, left: '34%', delay: '0.6s', dur: '10.4s', size: 3 },
  { id: 4, left: '46%', delay: '3.1s', dur: '8.6s', size: 4 },
  { id: 5, left: '58%', delay: '1.8s', dur: '9.5s', size: 5 },
  { id: 6, left: '69%', delay: '0.3s', dur: '7.8s', size: 3 },
  { id: 7, left: '78%', delay: '2.9s', dur: '8.9s', size: 4 },
  { id: 8, left: '87%', delay: '1.1s', dur: '10.1s', size: 3 },
  { id: 9, left: '94%', delay: '2.1s', dur: '8.3s', size: 4 },
];

interface AwardCard {
  id: string;
  icon: string;
  titleJa: string;
  titleEn: string;
  playerName: string;
  detail: string;
}

function formatMatchDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}.${m}.${day}`;
}

export const ResultsView: React.FC<ResultsViewProps> = ({
  roomState,
  isHost,
  isMonitor,
  onResetToLobby,
}) => {
  const [logMode, setLogMode] = useState<'bid' | 'remaining'>('bid');
  const [photoMode, setPhotoMode] = useState(false);

  const standings = roomState.finalStandings ?? [];
  const logs = roomState.fullRoundLogs ?? [];
  const precision = roomState.config.tiePrecisionMs;
  const matchDate = useMemo(() => formatMatchDate(), []);

  useEffect(() => {
    if (!photoMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPhotoMode(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [photoMode]);

  const champions = useMemo(() => standings.filter((s) => s.isWinner), [standings]);
  const topThree = useMemo(() => standings.slice(0, 3), [standings]);
  const restStandings = useMemo(() => standings.slice(3), [standings]);

  // Podium display order: [2nd, 1st, 3rd] for 3+ players, [1st, 2nd] for 2 players
  const podiumSlots = useMemo(() => {
    if (topThree.length >= 3) {
      return [
        { entry: topThree[1], slot: 'second' as const, medal: '2ND' },
        { entry: topThree[0], slot: 'first' as const, medal: '1ST' },
        { entry: topThree[2], slot: 'third' as const, medal: '3RD' },
      ];
    }
    return topThree.map((entry, idx) => ({
      entry,
      slot: idx === 0 ? ('first' as const) : ('second' as const),
      medal: idx === 0 ? '1ST' : '2ND',
    }));
  }, [topThree]);

  const awards = useMemo<AwardCard[]>(() => {
    const list: AwardCard[] = [];

    // 1. Longest single-round bid (鉄の心臓)
    let bestSingle: { name: string; bidMs: number; round: number } | null = null;
    for (const r of logs) {
      for (const b of r.bids) {
        if (b.bidMs !== null && b.bidMs > 0) {
          if (!bestSingle || b.bidMs > bestSingle.bidMs) {
            bestSingle = { name: b.playerName, bidMs: b.bidMs, round: r.round };
          }
        }
      }
    }
    if (bestSingle) {
      list.push({
        id: 'iron_nerve',
        icon: '🔥',
        titleJa: '鉄の心臓',
        titleEn: 'IRON NERVE',
        playerName: bestSingle.name,
        detail: `R${bestSingle.round} 最大入札 ${formatMs(bestSingle.bidMs, precision)}`,
      });
    }

    // 2. Most total time spent (勝負師)
    const mostSpent = [...standings].sort((a, b) => b.totalSpentMs - a.totalSpentMs)[0];
    if (mostSpent && mostSpent.totalSpentMs > 0) {
      list.push({
        id: 'high_roller',
        icon: '⚡',
        titleJa: '狂気の勝負師',
        titleEn: 'HIGH ROLLER',
        playerName: mostSpent.playerName,
        detail: `総消費 ${formatMs(mostSpent.totalSpentMs, precision)}`,
      });
    }

    // 3. Most remaining time conserved (氷の戦略家)
    const mostRemaining = [...standings].sort((a, b) => b.remainingMs - a.remainingMs)[0];
    if (mostRemaining && mostRemaining.remainingMs > 0) {
      list.push({
        id: 'cold_calculator',
        icon: '🧊',
        titleJa: '氷の戦略家',
        titleEn: 'COLD CALCULATOR',
        playerName: mostRemaining.playerName,
        detail: `残り時間 ${formatMs(mostRemaining.remainingMs, precision)}`,
      });
    }

    return list;
  }, [logs, standings, precision]);

  const championTitleText =
    champions.length > 0 ? champions.map((c) => c.playerName).join(' & ') : standings[0]?.playerName ?? '—';
  const primaryChampion = champions[0] ?? standings[0] ?? null;

  return (
    <main className="main-container main-container--wide">
      {/* Grand Finale Photo-Booth Backdrop Stage */}
      <section
        className={[
          'finale-stage',
          isMonitor ? 'finale-stage--monitor' : '',
          photoMode ? 'finale-stage--fullscreen' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-label="最終結果・記念撮影ステージ"
      >
        {/* Ornate double-brass studio corner brackets */}
        <span className="finale-corner finale-corner--tl" aria-hidden="true" />
        <span className="finale-corner finale-corner--tr" aria-hidden="true" />
        <span className="finale-corner finale-corner--bl" aria-hidden="true" />
        <span className="finale-corner finale-corner--br" aria-hidden="true" />

        {/* Ambient theatrical spotlight & floating gold embers */}
        <div className="finale-spotlight" aria-hidden="true" />
        <div className="finale-embers" aria-hidden="true">
          {FINALE_EMBERS.map((e) => (
            <span
              key={e.id}
              className="finale-ember"
              style={{
                left: e.left,
                width: e.size,
                height: e.size,
                animationDelay: e.delay,
                animationDuration: e.dur,
              }}
            />
          ))}
        </div>

        {/* Studio Match Header Stamp (perfect keepsake metadata for group photos) */}
        <header className="finale-header">
          <div className="finale-brand">TIME AUCTION // GRAND FINALE</div>
          <div className="finale-meta mono">
            <span>{matchDate}</span>
            <span className="finale-meta-dot">◆</span>
            <span>ROOM {roomState.roomCode}</span>
            <span className="finale-meta-dot">◆</span>
            <span>{roomState.roundHistory.length} ROUNDS</span>
            {roomState.config.dokiDokiMode && (
              <>
                <span className="finale-meta-dot">◆</span>
                <span className="finale-meta-doki">DOKIDOKI MODE</span>
              </>
            )}
          </div>
        </header>

        {/* Grand Champion Hero Banner */}
        {primaryChampion && (
          <div className="finale-champion">
            <div className="finale-crown" aria-hidden="true">
              ♛
            </div>
            <div className="finale-champion-eyebrow">GRAND WINNER</div>
            <h1 className="finale-champion-name">{championTitleText}</h1>
            <div className="finale-champion-stats mono">
              <span className="finale-stat-pill finale-stat-pill--gold">
                ★ {primaryChampion.badges} BADGES
              </span>
              <span className="finale-stat-pill">
                残り {formatMs(primaryChampion.remainingMs, precision)}
              </span>
            </div>
          </div>
        )}

        {/* 3-Tier Luxury Podium */}
        {podiumSlots.length > 0 && (
          <div className={`finale-podium finale-podium--count-${podiumSlots.length}`}>
            {podiumSlots.map(({ entry, slot, medal }) => (
              <div
                key={entry.playerId}
                className={[
                  'finale-podium-card',
                  `finale-podium-card--${slot}`,
                  entry.isEliminated ? 'finale-podium-card--eliminated' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className="finale-podium-rank">{medal}</div>
                <div className="finale-podium-name">{entry.playerName}</div>
                <div className="finale-podium-badges mono">
                  <span className="finale-podium-badge-num">{entry.badges}</span>
                  <span className="finale-podium-badge-unit">BADGES</span>
                </div>
                <div className="finale-podium-time mono">
                  残り {formatMs(entry.remainingMs, precision)}
                </div>
                {entry.isEliminated && <span className="finale-elim-stamp">☠ ELIMINATED</span>}
              </div>
            ))}
          </div>
        )}

        {/* Remaining Cast Strip (4th place and below so everyone's name is in the photo) */}
        {restStandings.length > 0 && (
          <div className="finale-cast-strip">
            {restStandings.map((s) => (
              <div
                key={s.playerId}
                className={`finale-cast-chip ${s.isEliminated ? 'finale-cast-chip--eliminated' : ''}`}
              >
                <span className="finale-cast-rank mono">#{s.rank}</span>
                <span className="finale-cast-name">{s.playerName}</span>
                <span className="finale-cast-score mono">★{s.badges}</span>
                {s.isEliminated && <span className="finale-cast-elim">☠ 脱落</span>}
              </div>
            ))}
          </div>
        )}

        {/* Fun Special Awards Row */}
        {awards.length > 0 && (
          <div className="finale-awards">
            {awards.map((a) => (
              <div key={a.id} className="finale-award-card">
                <div className="finale-award-top">
                  <span className="finale-award-icon" aria-hidden="true">
                    {a.icon}
                  </span>
                  <span className="finale-award-label">{a.titleJa}</span>
                  <span className="finale-award-en">{a.titleEn}</span>
                </div>
                <div className="finale-award-winner">{a.playerName}</div>
                <div className="finale-award-detail mono">{a.detail}</div>
              </div>
            ))}
          </div>
        )}

        {/* Discreet Exit Button when in Fullscreen Photo Mode */}
        {photoMode ? (
          <button
            type="button"
            id="btn-exit-photo-mode"
            className="finale-photo-exit"
            onClick={() => setPhotoMode(false)}
          >
            × 通常画面に戻る
          </button>
        ) : (
          <div className="finale-toolbar">
            <button
              type="button"
              id="btn-enter-photo-mode"
              className="btn btn-primary btn-sm"
              onClick={() => setPhotoMode(true)}
            >
              📸 記念撮影モード（全画面）
            </button>
            {isHost && (
              <button
                type="button"
                id="btn-reset-lobby"
                className="btn btn-secondary btn-sm"
                onClick={onResetToLobby}
              >
                ロビーに戻って再戦
              </button>
            )}
          </div>
        )}
      </section>

      {/* Detailed Standings & Post-game Analysis Log (hidden while in Fullscreen Photo Mode) */}
      {!photoMode && (
        <>
          <section className="panel form-stack">
            <div className="panel-header">
              <h2 className="panel-title">詳細順位・消費時間</h2>
              <span className="mono" style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
                全{roomState.roundHistory.length}ラウンド
              </span>
            </div>

            <div className="form-stack" style={{ gap: 10 }}>
              {standings.map((s) => (
                <div
                  key={s.playerId}
                  className={[
                    'standing-row',
                    s.isWinner ? 'standing-row--winner' : '',
                    s.isEliminated ? 'standing-row--eliminated' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <span className="rank-num">#{s.rank}</span>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, fontSize: '1.05rem' }}>{s.playerName}</span>
                      {s.isWinner && <span className="tag">WINNER / PIECE獲得</span>}
                      {s.isEliminated && <span className="tag tag--crimson">ELIMINATED / 脱落</span>}
                    </div>
                    <div className="mono" style={{ fontSize: '0.76rem', color: 'var(--ink-muted)', marginTop: 3 }}>
                      総消費：{formatMs(s.totalSpentMs, precision)}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--ink-muted)' }}>残り時間</div>
                    <div className="mono" style={{ fontWeight: 700, fontSize: '0.95rem' }}>
                      {formatMs(s.remainingMs, precision)}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', minWidth: 56 }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--ink-muted)' }}>バッジ</div>
                    <div className="mono" style={{ fontWeight: 700, fontSize: '1.4rem', color: 'var(--brass-bright)' }}>
                      {s.badges}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Post-game Analysis Log (感想戦ログ) */}
          <section className="panel form-stack">
            <div className="panel-header" style={{ flexWrap: 'wrap' }}>
              <div>
                <h2 className="panel-title">感想戦ログ（全ラウンド詳細）</h2>
                <p className="field-hint" style={{ marginTop: 4 }}>
                  誰がどのラウンドでどれだけ入札し、誰とバッティングしたかを全公開
                </p>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  id="btn-log-bids"
                  className={`btn btn-sm ${logMode === 'bid' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setLogMode('bid')}
                >
                  入札時間
                </button>
                <button
                  type="button"
                  id="btn-log-remaining"
                  className={`btn btn-sm ${logMode === 'remaining' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setLogMode('remaining')}
                >
                  残り時間推移
                </button>
              </div>
            </div>

            <div className="table-scroll">
              <table className="log-table">
                <thead>
                  <tr>
                    <th>R</th>
                    <th>結果</th>
                    {roomState.players.map((p) => (
                      <th key={p.id}>{p.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {logs.map((r) => (
                    <tr key={r.round}>
                      <td className="mono" style={{ color: 'var(--ink-muted)' }}>
                        R{r.round}
                        {r.badgeValue > 1 && (
                          <span style={{ color: 'var(--brass-bright)', marginLeft: 4, fontWeight: 700 }}>
                            ×{r.badgeValue}
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'left' }}>
                        {r.outcome === 'WINNER' ? (
                          <span style={{ color: 'var(--brass-bright)', fontWeight: 700 }}>{r.winnerName}</span>
                        ) : r.outcome === 'TIE' ? (
                          <span style={{ color: 'var(--ink-secondary)' }}>同点流札</span>
                        ) : (
                          <span style={{ color: 'var(--ink-muted)' }}>入札なし</span>
                        )}
                      </td>
                      {roomState.players.map((p) => {
                        const entry = r.bids.find((b) => b.playerId === p.id);
                        if (!entry) return <td key={p.id}>-</td>;

                        if (logMode === 'remaining') {
                          return (
                            <td
                              key={p.id}
                              className={`mono ${entry.won ? 'log-cell-win' : 'log-cell-bid'}`}
                            >
                              {formatMs(entry.remainingAfterMs, precision)}
                            </td>
                          );
                        }

                        if (entry.bidMs === null) {
                          return (
                            <td key={p.id} className="mono log-cell-pass">
                              PASS
                            </td>
                          );
                        }

                        return (
                          <td
                            key={p.id}
                            className={`mono ${entry.won ? 'log-cell-win' : 'log-cell-bid'}`}
                          >
                            {formatMs(entry.bidMs, precision)}
                            {entry.won ? ' ★' : ''}
                            {entry.autoReleased ? ' (0)' : ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </main>
  );
};
