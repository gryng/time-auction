# TIME AUCTION — タイムオークション

Netflix『悪魔の計略 ～デビルズ・プラン～』シーズン2（2日目 監獄マッチ）の **「タイムオークション」** を、同じ部屋に集まってスマホ＋共有モニター（電光掲示板）で遊べるリアルタイムWebアプリです。

## 主な特徴

- **2種類の画面モード**
  - **プレイヤー画面（スマホ）**: 誤操作・画面スリープを防いだ大型HOLDボタン。
  - **電光掲示板モード（PC / タブレット / TV）**: QRコード表示、大画面タイマー、バッジ一覧、落札者発表。
- **ステルスUI**: 対面プレイで「スマホ画面の光り方・色変化」からボタン離脱が周囲にバレるのを防ぐ暗黒モード。
- **ルールカスタマイズ**: 番組準拠（10分 / 19R / 残り時間非表示）・サクッと（3分 / 9R）・カスタム設定（持ち時間・ラウンド数・カウントダウン秒数・同点判定精度・自動/手動進行・脱落表示ON/OFF）。
- **効果音（Web Audio API）**: カウントダウン、開始チャイム、落札発表、ゲーム終了SE（外部音声ファイル不要）。
- **感想戦ログ**: ゲーム終了後に、全ラウンドの全員の入札時間・パス・残り時間推移を一覧表示。

## ローカル起動方法

```bash
npm install
npm run dev
```

- フロントエンド: `http://localhost:5173`
- バックエンド（Socket.IO）: `http://localhost:3001`

### 同じ部屋のスマホからアクセスする場合（本番ビルド）

```bash
npm run build
npm start
```

起動時にコンソールへ表示される LAN IP（例: `http://192.168.x.x:3001`）をPCやスマホで開いてください。ルーム作成後に表示されるQRコードをスマホで読み取るだけで参加できます。

## テスト

```bash
npm test
```

## Render へのデプロイ（無料枠で公開）

1. [Render](https://render.com/) に GitHub アカウントでログイン
2. **New +** → **Blueprint** を選択し、このリポジトリ（`gryng/time-auction`）を指定（または下のボタンから直接起動）
3. `render.yaml` が自動で読み込まれるので **Apply** をクリック
4. 数分で `https://time-auction-xxxx.onrender.com` のようなURLが発行され、そのまま全員のスマホから遊べます

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/gryng/time-auction)

