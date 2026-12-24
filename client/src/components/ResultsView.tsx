import React, { useState } from 'react';
import { PublicRoomState } from '../../../shared/types';
import { formatMs } from '../utils/format';

interface ResultsViewProps {
  roomState: PublicRoomState;
  isHost: boolean;
  onResetToLobby: () => void;
}

export const ResultsView: React.FC<ResultsViewProps> = ({ roomState, isHost, onResetToLobby }) => {
  const [logMode, setLogMode] = useState<'bid' | 'remaining'>('bid');
  const standings = roomState.finalStandings ?? [];
  const logs = roomState.fullRoundLogs ?? [];
  const precision = roomState.config.tiePrecisionMs;

  return (
    <main className="main-container main-container--wide">
      <section className="hero" style={{ paddingTop: 12 }}>
        <span className="hero-eyebrow">GAME OVER // FINAL RESULTS</span>
        <h1 className="hero-title">最終結果</h1>
        <p className="hero-sub">
          全{roomState.roundHistory.length}ラウンド終了。獲得バッジ数（同数の場合は残り持ち時間）で順位を決定しました。
        </p>
      </section>

      {/* Final Standings */}
      <section className="panel form-stack">
        <div className="panel-header">
          <h2 className="panel-title">最終順位</h2>
          {isHost && (
            <button
              type="button"
              id="btn-reset-lobby"
              className="btn btn-primary btn-sm"
              onClick={onResetToLobby}
            >
              ロビーに戻って再戦
            </button>
          )}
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
    </main>
  );
};
