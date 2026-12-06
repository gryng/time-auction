import React, { useEffect, useState } from 'react';
import { PRESET_CONFIGS, RoomConfig } from '../../../shared/types';
import { formatDurationJa } from '../utils/format';

interface RulePresentationModalProps {
  open: boolean;
  onClose: () => void;
  config?: RoomConfig;
}

const TOTAL_SLIDES = 6;
const AUTO_ADVANCE_MS = 8500;

export const RulePresentationModal: React.FC<RulePresentationModalProps> = ({
  open,
  onClose,
  config,
}) => {
  const activeConfig = config ?? PRESET_CONFIGS.official;
  const [slide, setSlide] = useState(0);
  const [autoPlay, setAutoPlay] = useState(true);
  const [animKey, setAnimKey] = useState(0);

  // Reset to slide 0 whenever opened
  useEffect(() => {
    if (open) {
      setSlide(0);
      setAutoPlay(true);
      setAnimKey((k) => k + 1);
    }
  }, [open]);

  // Auto-advance timer
  useEffect(() => {
    if (!open || !autoPlay) return;
    if (slide >= TOTAL_SLIDES - 1) return;
    const t = setTimeout(() => {
      setSlide((s) => Math.min(TOTAL_SLIDES - 1, s + 1));
      setAnimKey((k) => k + 1);
    }, AUTO_ADVANCE_MS);
    return () => clearTimeout(t);
  }, [open, autoPlay, slide]);

  // Keyboard navigation
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        if (slide < TOTAL_SLIDES - 1) {
          setSlide((s) => s + 1);
          setAnimKey((k) => k + 1);
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (slide > 0) {
          setSlide((s) => s - 1);
          setAnimKey((k) => k + 1);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, slide, onClose]);

  if (!open) return null;

  const goTo = (nextIdx: number) => {
    setSlide(nextIdx);
    setAnimKey((k) => k + 1);
  };

  const timeLabel = formatDurationJa(activeConfig.initialTimeSec);
  const roundsLabel = `${activeConfig.totalRounds}ラウンド`;
  const cdLabel = `${activeConfig.countdownSec}秒`;

  return (
    <div
      className="briefing-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="タイムオークション ルールプレゼンテーション"
    >
      {/* Top Progress & Controls */}
      <header className="briefing-topbar">
        <div className="briefing-brand">
          <span className="brand-emblem">◆</span>
          <span className="briefing-brand-text">RULE BRIEFING</span>
        </div>

        <div className="briefing-progress-bars" aria-label="進行バー">
          {Array.from({ length: TOTAL_SLIDES }, (_, i) => (
            <button
              key={i}
              type="button"
              className={`briefing-seg ${i < slide ? 'briefing-seg--done' : ''} ${
                i === slide ? 'briefing-seg--active' : ''
              }`}
              onClick={() => goTo(i)}
              aria-label={`シーン ${i + 1}`}
            >
              {i === slide && autoPlay && i < TOTAL_SLIDES - 1 && (
                <span
                  key={animKey}
                  className="briefing-seg-fill"
                  style={{ animationDuration: `${AUTO_ADVANCE_MS}ms` }}
                />
              )}
            </button>
          ))}
        </div>

        <div className="briefing-top-actions">
          <button
            type="button"
            id="btn-briefing-autoplay"
            className={`btn btn-sm ${autoPlay ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setAutoPlay((v) => !v)}
          >
            {autoPlay ? '自動再生 ON' : '自動再生 OFF'}
          </button>
          <button
            type="button"
            id="btn-briefing-close"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
          >
            閉じる ✕
          </button>
        </div>
      </header>

      {/* Main Animated Stage */}
      <div className="briefing-body" key={`${slide}-${animKey}`}>
        {/* SCENE 0: TIME IS CURRENCY */}
        {slide === 0 && (
          <div className="briefing-scene reveal-fade-up">
            <span className="briefing-eyebrow">CHAPTER 01 // THE CURRENCY</span>
            <h2 className="briefing-heading">時間は命であり、通貨である</h2>

            <div className="briefing-stage-box">
              <div className="demo-currency-wrap">
                <div className="demo-clock-core">
                  <span className="demo-clock-label">INITIAL LIFE</span>
                  <span className="demo-clock-value mono">
                    {String(Math.floor(activeConfig.initialTimeSec / 60)).padStart(2, '0')}:
                    {String(activeConfig.initialTimeSec % 60).padStart(2, '0')}
                  </span>
                </div>
                <div className="demo-arrow">▼</div>
                <div className="demo-badge-strip">
                  {Array.from({ length: Math.min(7, activeConfig.totalRounds) }, (_, idx) => (
                    <span
                      key={idx}
                      className="demo-badge-token"
                      style={{ animationDelay: `${0.25 + idx * 0.1}s` }}
                    >
                      ★
                    </span>
                  ))}
                  {activeConfig.totalRounds > 7 && (
                    <span className="demo-badge-more mono">× {activeConfig.totalRounds}R</span>
                  )}
                </div>
              </div>
            </div>

            <p className="briefing-caption">
              全プレイヤーに <strong>{timeLabel}</strong> の持ち時間が与えられる。
              全 <strong>{roundsLabel}</strong> のオークションで、各ラウンド1個の
              <strong>勝利バッジ</strong>を競り落とせ。
            </p>
          </div>
        )}

        {/* SCENE 1: STANDBY & PASS */}
        {slide === 1 && (
          <div className="briefing-scene reveal-fade-up">
            <span className="briefing-eyebrow">CHAPTER 02 // STANDBY &amp; PASS</span>
            <h2 className="briefing-heading">全員ホールド → {cdLabel}カウントダウン</h2>

            <div className="briefing-stage-box">
              <div className="demo-countdown-scene">
                <div className="demo-cd-number mono">5 → 4 → 3 → 2 → 1</div>
                <div className="demo-players-row">
                  <div className="demo-player-pill demo-player-pill--hold">
                    <span>PLAYER A</span>
                    <span className="demo-pill-status">HOLD（参加）</span>
                  </div>
                  <div className="demo-player-pill demo-player-pill--pass">
                    <span>PLAYER B</span>
                    <span className="demo-pill-status">指を離す → PASS</span>
                  </div>
                  <div className="demo-player-pill demo-player-pill--hold">
                    <span>PLAYER C</span>
                    <span className="demo-pill-status">HOLD（参加）</span>
                  </div>
                </div>
              </div>
            </div>

            <p className="briefing-caption">
              全員がボタンを長押しするとカウントダウン開始。
              そのラウンドに<strong>不参加（パス）</strong>したい場合は、
              <strong>0になる前に指を離せば持ち時間は一切減らない。</strong>
            </p>
          </div>
        )}

        {/* SCENE 2: BURN YOUR LIFE */}
        {slide === 2 && (
          <div className="briefing-scene reveal-fade-up">
            <span className="briefing-eyebrow">CHAPTER 03 // BURN THE FUSE</span>
            <h2 className="briefing-heading">押している間、導火線が燃え続ける</h2>

            <div className="briefing-stage-box">
              <div className="demo-fuse-scene">
                <div className="demo-stopwatch mono">01:42.8</div>
                <div className="demo-fuse-row">
                  <span className="demo-fuse-name">PLAYER A</span>
                  <div className="demo-fuse-track">
                    <div className="demo-fuse-bar demo-fuse-bar--a" />
                  </div>
                  <span className="demo-fuse-val mono">01:12.4</span>
                </div>
                <div className="demo-fuse-row">
                  <span className="demo-fuse-name">PLAYER C</span>
                  <div className="demo-fuse-track">
                    <div className="demo-fuse-bar demo-fuse-bar--c">
                      <span className="demo-fuse-spark-dot" />
                    </div>
                  </div>
                  <span className="demo-fuse-val mono" style={{ color: 'var(--brass-bright)' }}>
                    01:42.8
                  </span>
                </div>
              </div>
            </div>

            <p className="briefing-caption">
              カウントダウン終了と同時に計測スタート。ボタンを押している間、自分のライフがリアルタイムに削られる。
              <strong>最後まで押し続けた1名</strong>がボタンを離した瞬間にオークション終了。
            </p>
          </div>
        )}

        {/* SCENE 3: ALL-PAY AUCTION */}
        {slide === 3 && (
          <div className="briefing-scene reveal-fade-up">
            <span className="briefing-eyebrow">CHAPTER 04 // ALL-PAY RULE</span>
            <h2 className="briefing-heading">敗者も、賭けた時間は戻らない</h2>

            <div className="briefing-stage-box">
              <div className="demo-allpay-grid">
                <div className="demo-allpay-card demo-allpay-card--win">
                  <span className="demo-allpay-tag">♛ WINNER</span>
                  <div className="demo-allpay-player">PLAYER C</div>
                  <div className="demo-allpay-cost mono">-01:42.8</div>
                  <div className="demo-allpay-reward">+1 BADGE</div>
                </div>
                <div className="demo-allpay-card demo-allpay-card--lose">
                  <span className="demo-allpay-tag demo-allpay-tag--crimson">OUTBID</span>
                  <div className="demo-allpay-player">PLAYER A</div>
                  <div className="demo-allpay-cost mono" style={{ color: 'var(--crimson-bright)' }}>
                    -01:12.4 没収
                  </div>
                  <div className="demo-allpay-reward" style={{ color: 'var(--ink-muted)' }}>
                    BADGE なし
                  </div>
                </div>
                <div className="demo-allpay-card">
                  <span className="demo-allpay-tag demo-allpay-tag--muted">PASS</span>
                  <div className="demo-allpay-player">PLAYER B</div>
                  <div className="demo-allpay-cost mono">00:00.0</div>
                  <div className="demo-allpay-reward" style={{ color: 'var(--emerald)' }}>
                    時間温存
                  </div>
                </div>
              </div>
            </div>

            <p className="briefing-caption">
              このゲームは<strong>オールペイ方式</strong>。
              競り負けたプレイヤーも押していた時間分はそのまま失われる。
              また、最高入札が同点だった場合は<strong>流札（誰もバッジ獲得なし）</strong>となる。
            </p>
          </div>
        )}

        {/* SCENE 4: BLIND INFORMATION */}
        {slide === 4 && (
          <div className="briefing-scene reveal-fade-up">
            <span className="briefing-eyebrow">CHAPTER 05 // PSYCHOLOGICAL WARFARE</span>
            <h2 className="briefing-heading">公開される情報、隠される情報</h2>

            <div className="briefing-stage-box">
              <div className="demo-info-split">
                <div className="demo-info-col demo-info-col--open">
                  <div className="demo-info-head">OPEN // 公開</div>
                  <ul className="demo-info-list">
                    <li>進行中の共通タイマー</li>
                    <li>各ラウンドの落札者名</li>
                    <li>落札時間（最後に離した時刻）</li>
                    <li>全員の獲得バッジ数</li>
                  </ul>
                </div>
                <div className="demo-info-col demo-info-col--hidden">
                  <div className="demo-info-head demo-info-head--crimson">HIDDEN // 非公開</div>
                  <ul className="demo-info-list">
                    <li>今、誰が押しているか</li>
                    <li>あと何人が残っているか</li>
                    <li>敗者がどれだけ時間を失ったか</li>
                    <li>他人の残り持ち時間</li>
                  </ul>
                </div>
              </div>
            </div>

            <p className="briefing-caption">
              隣のプレイヤーがまだ押しているのか、すでに離しているのかは画面からは分からない。
              <strong>表情・呼吸・同盟・ブラフ</strong>のすべてが武器になる。
            </p>
          </div>
        )}

        {/* SCENE 5: VICTORY & ELIMINATION */}
        {slide === 5 && (
          <div className="briefing-scene reveal-fade-up">
            <span className="briefing-eyebrow">CHAPTER 06 // SURVIVE OR BE ELIMINATED</span>
            <h2 className="briefing-heading">勝敗決定とタイブレーク</h2>

            <div className="briefing-stage-box">
              <div className="demo-final-stack">
                <div className="demo-final-row demo-final-row--win">
                  <span className="mono">#1</span>
                  <span>PLAYER C</span>
                  <span className="mono" style={{ color: 'var(--emerald)' }}>残り 02:14</span>
                  <span className="mono" style={{ color: 'var(--brass-bright)', fontWeight: 700 }}>
                    3 BADGES ♛
                  </span>
                </div>
                <div className="demo-final-row">
                  <span className="mono">#2</span>
                  <span>PLAYER A</span>
                  <span className="mono" style={{ color: 'var(--ink-muted)' }}>残り 00:41</span>
                  <span className="mono">3 BADGES</span>
                </div>
                <div className="demo-final-row demo-final-row--elim">
                  <span className="mono">#3</span>
                  <span>PLAYER B</span>
                  <span className="mono" style={{ color: 'var(--crimson-bright)' }}>ELIMINATED</span>
                  <span className="mono">1 BADGE</span>
                </div>
              </div>
            </div>

            <p className="briefing-caption">
              全 <strong>{roundsLabel}</strong> 終了時、バッジ最多が<strong>優勝</strong>、最少が<strong>脱落</strong>。
              バッジ数が同点の場合は、<strong>残り持ち時間が多い方が上位</strong>となる。
              終了後は全員の全ラウンド入札ログ（感想戦）が公開される。
            </p>
          </div>
        )}
      </div>

      {/* Bottom Navigation */}
      <footer className="briefing-footer">
        <button
          type="button"
          id="btn-briefing-prev"
          className="btn btn-secondary btn-sm"
          disabled={slide === 0}
          onClick={() => goTo(slide - 1)}
        >
          ← 前へ
        </button>

        <span className="mono" style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>
          {slide + 1} / {TOTAL_SLIDES}
        </span>

        {slide < TOTAL_SLIDES - 1 ? (
          <button
            type="button"
            id="btn-briefing-next"
            className="btn btn-primary btn-sm"
            onClick={() => goTo(slide + 1)}
          >
            次へ →
          </button>
        ) : (
          <button
            type="button"
            id="btn-briefing-done"
            className="btn btn-primary btn-sm"
            onClick={onClose}
          >
            準備完了 ✦
          </button>
        )}
      </footer>
    </div>
  );
};
