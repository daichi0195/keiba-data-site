# SEO ブラッシュアップの定期実行

既存ページを、検索結果の上位サイトと Google の AI による概要に照らして少しずつ磨く仕組み。
クラウドの定期実行（Claude Code のスケジュールタスク、月・水・金の 3:00 JST、モデルは Fable）が `cycle.md` の手順で動く。

| ファイル | 役割 |
|---|---|
| `seo/PLAYBOOK.md` | 型（対象の選び方・差分の分類・やってはいけないこと・見た目と文章のルール・学び） |
| `scripts/seo/cycle.md` | 1回の実行手順（クラウドのエージェントへの指示） |
| `scripts/seo/review-seo.md` | SEO コンサルタントの審査の指示 |
| `scripts/seo/review-design.md` | UI/UX デザイナーの審査の指示（2者とも ok でリリース） |
| `scripts/seo/pick.mjs` | Search Console（BigQuery）から伸びしろの大きい種別と見本ページを選ぶ |
| `scripts/seo/serp.mjs` | SerpApi で検索結果と AI による概要を取る |
| `scripts/seo/shot.mjs` | 幅ごとに分割撮影し、横はみ出し・JS エラーを測る |
| `scripts/seo/ledger.mjs` | 台帳 `seo/ledger.jsonl`（実施・未着手・対応しない・実行） |
| `scripts/seo/measure.mjs` | 反映後 14日・28日の効果を、比較対象との差で台帳に書く |
| `seo/runs/<日付>/` | 毎回の調査メモ・レビュー結果・報告 |

## クラウドの環境に必要なもの
- 環境変数 `GCP_SA_KEY_B64`：umadata の Search Console データを読むサービスアカウント（`seo-reader@umadata.iam.gserviceaccount.com`、BigQuery の読み取りとジョブ実行だけ）の鍵 JSON を base64 にしたもの
- 環境変数 `SERPAPI_KEY`：SerpApi の API キー
- ネットワーク：npm、GitHub、`bigquery.googleapis.com`・`oauth2.googleapis.com`、`serpapi.com`、`storage.googleapis.com`、`www.keibadata.com`、Playwright の chromium の配布元、上位サイトの本文取得（任意のサイト）

## 手元で試す
```bash
node scripts/seo/pick.mjs            # bq コマンド（umadata.daichi@gmail.com）で集計
node scripts/seo/ledger.mjs list
SERPAPI_KEY=… node scripts/seo/serp.mjs /tmp/serp "キズナ産駒 特徴"
```
