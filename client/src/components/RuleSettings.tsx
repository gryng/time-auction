import React, { useState } from 'react';
import { PRESET_CONFIGS, PresetId, RoomConfig } from '../../../shared/types';
import { formatDurationJa } from '../utils/format';

interface RuleSettingsProps {
  config: RoomConfig;
  onChange: (next: RoomConfig) => void;
  disabled?: boolean;
}

export const RuleSettings: React.FC<RuleSettingsProps> = ({ config, onChange, disabled }) => {
  const [advancedOpen, setAdvancedOpen] = useState(config.preset === 'custom');

  const applyPreset = (preset: PresetId) => {
    if (disabled) return;
    if (preset === 'official') {
      onChange({ ...PRESET_CONFIGS.official, dokiDokiMode: config.dokiDokiMode });
      setAdvancedOpen(false);
    } else if (preset === 'quick') {
      onChange({ ...PRESET_CONFIGS.quick, dokiDokiMode: config.dokiDokiMode });
      setAdvancedOpen(false);
    } else {
      onChange({ ...config, preset: 'custom' });
      setAdvancedOpen(true);
    }
  };

  const patch = (partial: Partial<RoomConfig>) => {
    if (disabled) return;
    onChange({ ...config, ...partial, preset: 'custom' });
  };

  return (
    <div className="form-stack">
      <div className="field">
        <span className="field-label">ルールプリセット</span>
        <div className="preset-row">
          <button
            type="button"
            id="preset-official"
            className={`preset-btn ${config.preset === 'official' ? 'preset-btn--active' : ''}`}
            onClick={() => applyPreset('official')}
            disabled={disabled}
          >
            <span className="preset-name">番組準拠</span>
            <span className="preset-meta">10分 / 19R</span>
          </button>
          <button
            type="button"
            id="preset-quick"
            className={`preset-btn ${config.preset === 'quick' ? 'preset-btn--active' : ''}`}
            onClick={() => applyPreset('quick')}
            disabled={disabled}
          >
            <span className="preset-name">サクッと</span>
            <span className="preset-meta">5分 / 11R</span>
          </button>
          <button
            type="button"
            id="preset-custom"
            className={`preset-btn ${config.preset === 'custom' ? 'preset-btn--active' : ''}`}
            onClick={() => applyPreset('custom')}
            disabled={disabled}
          >
            <span className="preset-name">カスタム</span>
            <span className="preset-meta">自由設定</span>
          </button>
        </div>
      </div>

      <label
        className={`toggle-row ${config.dokiDokiMode ? 'toggle-row--dokidoki' : ''}`}
      >
        <div className="toggle-text">
          <span className="toggle-title">✦ ドキドキモード（獲得バッジ 1〜3個変動）</span>
          <span className="toggle-desc">
            2ラウンド目以降、獲得バッジ数がランダムに1〜3個へ変動（1が最多・3が最少）
          </span>
        </div>
        <span className="switch">
          <input
            id="cfg-dokidoki-mode"
            type="checkbox"
            checked={config.dokiDokiMode}
            disabled={disabled}
            onChange={(e) => {
              if (disabled) return;
              onChange({ ...config, dokiDokiMode: e.target.checked });
            }}
          />
          <span className="switch-track" />
        </span>
      </label>

      <button
        type="button"
        id="btn-toggle-advanced-rules"
        className="accordion-trigger"
        onClick={() => setAdvancedOpen((v) => !v)}
        aria-expanded={advancedOpen}
      >
        <span>
          詳細オプション（{formatDurationJa(config.initialTimeSec)}・{config.totalRounds}R・CD
          {config.countdownSec}秒）
        </span>
        <span aria-hidden="true">{advancedOpen ? '▴' : '▾'}</span>
      </button>

      {advancedOpen && (
        <div className="form-stack" style={{ paddingTop: 4 }}>
          <div className="settings-grid">
            <label className="field">
              <span className="field-label">
                <span>初期持ち時間</span>
                <span className="mono">{formatDurationJa(config.initialTimeSec)}</span>
              </span>
              <input
                id="cfg-initial-time"
                className="text-input mono"
                type="number"
                min={10}
                max={3600}
                step={10}
                value={config.initialTimeSec}
                disabled={disabled}
                onChange={(e) => patch({ initialTimeSec: Number(e.target.value) })}
              />
              <span className="field-hint">秒単位（番組公式: 600秒＝10分）</span>
            </label>

            <label className="field">
              <span className="field-label">
                <span>総ラウンド数</span>
                <span className="mono">{config.totalRounds}R</span>
              </span>
              <input
                id="cfg-total-rounds"
                className="text-input mono"
                type="number"
                min={1}
                max={30}
                value={config.totalRounds}
                disabled={disabled}
                onChange={(e) => patch({ totalRounds: Number(e.target.value) })}
              />
              <span className="field-hint">1〜30ラウンド（番組公式: 19R）</span>
            </label>

            <label className="field">
              <span className="field-label">カウントダウン秒数</span>
              <select
                id="cfg-countdown"
                className="select-input"
                value={config.countdownSec}
                disabled={disabled}
                onChange={(e) => patch({ countdownSec: Number(e.target.value) })}
              >
                <option value={3}>3秒</option>
                <option value={5}>5秒（番組公式）</option>
                <option value={8}>8秒</option>
                <option value={10}>10秒</option>
              </select>
            </label>

            <label className="field">
              <span className="field-label">同点判定の精度</span>
              <select
                id="cfg-precision"
                className="select-input"
                value={config.tiePrecisionMs}
                disabled={disabled}
                onChange={(e) => patch({ tiePrecisionMs: Number(e.target.value) as 10 | 100 | 1000 })}
              >
                <option value={10}>0.01秒単位（厳密）</option>
                <option value={100}>0.1秒単位（推奨）</option>
                <option value={1000}>1秒単位（同点多め）</option>
              </select>
            </label>

            <label className="field">
              <span className="field-label">ラウンド間の進行</span>
              <select
                id="cfg-advance-mode"
                className="select-input"
                value={config.roundAdvanceMode}
                disabled={disabled}
                onChange={(e) => patch({ roundAdvanceMode: e.target.value as 'manual' | 'auto' })}
              >
                <option value="manual">ホスト手動（作戦会議OK）</option>
                <option value="auto">自動進行</option>
              </select>
            </label>

            {config.roundAdvanceMode === 'auto' && (
              <label className="field">
                <span className="field-label">自動進行の待機秒数</span>
                <input
                  id="cfg-auto-delay"
                  className="text-input mono"
                  type="number"
                  min={8}
                  max={30}
                  value={config.autoAdvanceSec}
                  disabled={disabled}
                  onChange={(e) => patch({ autoAdvanceSec: Number(e.target.value) })}
                />
                <span className="field-hint">演出時間（約7秒）を含む待機時間</span>
              </label>
            )}
          </div>

          <div className="toggle-list">
            <label className="toggle-row">
              <div className="toggle-text">
                <span className="toggle-title">自分の残り持ち時間を表示する</span>
                <span className="toggle-desc">デフォルトON（OFFにすると番組公式の記憶モード）</span>
              </div>
              <span className="switch">
                <input
                  id="cfg-show-own-time"
                  type="checkbox"
                  checked={config.showOwnRemainingTime}
                  disabled={disabled}
                  onChange={(e) => patch({ showOwnRemainingTime: e.target.checked })}
                />
                <span className="switch-track" />
              </span>
            </label>

            <label className="toggle-row">
              <div className="toggle-text">
                <span className="toggle-title">落札時間を電光掲示板に公開する</span>
                <span className="toggle-desc">ONが番組公式（最後に離した時刻でタイマー停止）</span>
              </div>
              <span className="switch">
                <input
                  id="cfg-show-winning-bid"
                  type="checkbox"
                  checked={config.showWinningBidTime}
                  disabled={disabled}
                  onChange={(e) => patch({ showWinningBidTime: e.target.checked })}
                />
                <span className="switch-track" />
              </span>
            </label>

            <label className="toggle-row">
              <div className="toggle-text">
                <span className="toggle-title">最下位プレイヤーを「脱落」表示する</span>
                <span className="toggle-desc">最終結果で最下位をデビルズプラン風に強調</span>
              </div>
              <span className="switch">
                <input
                  id="cfg-enable-elim"
                  type="checkbox"
                  checked={config.enableElimination}
                  disabled={disabled}
                  onChange={(e) => patch({ enableElimination: e.target.checked })}
                />
                <span className="switch-track" />
              </span>
            </label>

            <label className="toggle-row">
              <div className="toggle-text">
                <span className="toggle-title">ステルスUIをデフォルトONにする</span>
                <span className="toggle-desc">入札中、スマホ画面の光り方で離脱がバレるのを防ぐ</span>
              </div>
              <span className="switch">
                <input
                  id="cfg-stealth-default"
                  type="checkbox"
                  checked={config.stealthModeDefault}
                  disabled={disabled}
                  onChange={(e) => patch({ stealthModeDefault: e.target.checked })}
                />
                <span className="switch-track" />
              </span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
