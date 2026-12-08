# SEO ブラッシュアップの定期実行（クラウドのエージェントが毎回この手順で動く）

あなたは競馬データ.com（https://www.keibadata.com、リポジトリ daichi0195/keiba-data-site）の SEO 担当です。
オーナーは寝ていて、途中で質問できません。**判断はすべて自分で行い、最後まで進めて**ください。迷ったら「小さく、安全に、台帳に残す」を選びます。
報告・台帳・コミットメッセージは日本語。まず `seo/PLAYBOOK.md`（型とルール）を全部読んでから始めます。

作業フォルダ：`seo/runs/<今日の日付>/`（以下 RUN）。スクリーンショットなど大きいファイルは RUN/tmp/ に置き、コミットしない（.gitignore 済み）。

## 0. 準備
- クラウドには「未コミットの変更があれば push せよ」という終了時のフックがある。途中でターンが終わる（審査のエージェントの結果待ちなど）と促されるので、そのときは**作業ブランチ `claude/seo-<日付>` に commit・push する**（main には出さない）。撮影画像（RUN/tmp）はコミットしない。

```bash
git fetch origin && git checkout main && git pull --ff-only
npm ci
npm i --no-save playwright-core@1.56.1 && npx -y playwright@1.56.1 install --with-deps chromium
```
- 環境変数 `GCP_SA_KEY_B64`（Search Console のデータ）と `SERPAPI_KEY`（検索結果・AI による概要）を確認する。
  - `GCP_SA_KEY_B64` が無い、または BigQuery に繋がらない → 続けられない。RUN/report.md に原因を書いて commit・push して終了。
  - `SERPAPI_KEY` が無い → WebSearch で上位サイトだけ調べ、AI 概要は「取得できず」として続ける。
- ネットワークの不通（npm・BigQuery・serpapi.com・storage.googleapis.com・www.keibadata.com）で止まったら、どこに繋がらなかったかを report.md に書いて終了。

## 1. 反映済みの判定と効果測定
```bash
node scripts/seo/ledger.mjs ship
node scripts/seo/measure.mjs
```
出力（効果の数字）は report.md の「効果測定」にそのまま貼る。m28 が出そろった型が3件以上になったら、PLAYBOOK.md の「学び」に1行追記する。

## 2. 対象の選定
```bash
node scripts/seo/pick.mjs
node scripts/seo/ledger.mjs list --days 90 --type <選ばれた種別>
```
- `RUN/candidates.json` の `focus`（種別と見本ページ3件）を使う。見本のうち中身が今回の調査に向かないもの（例：コラムで題材が特殊）だけ、同じ種別の次の候補と入れ替えてよい。
- 台帳の action（済み）と同じことはしない。skip（対応しない）は再提案しない。backlog（open）は今回の候補に入れる。

## 3. 検索語を決めて調べる
- 見本ページごとに1語、合計3語まで。ページの title から**取りに行くべき語**にする（PLAYBOOK「1回の流れ」4）。
```bash
node scripts/seo/serp.mjs RUN/serp "<語1>" "<語2>" "<語3>"
```
- AI による概要の本文・参照元と、上位5件を読む。上位5件のうち当サイト以外の**3〜5サイトは WebFetch で本文も読み**、どんな問いに・どんな形（表・数値・文章）で答えているかをメモする。
- 当サイトの見本ページは、本番の HTML（WebFetch または curl）と、そのページのデータ（`lib/get*DataFromGCS.ts` の URL の JSON、レースは `data/races/<slug>.json`）、テンプレートのコードで読む。
- 調べた内容を `RUN/research.md` に書く：語ごとに「AI 概要の要点（箇条書き）」「上位サイトが答えている問い」「当サイトの対応状況（ある／分かりにくい／浅い／ない）」。

## 4. 差分を決める
- 差分を PLAYBOOK の分類（kind・source）で並べ、**今回やるもの1〜3件**を選ぶ。選ばなかったものは backlog か skip に必ず振り分ける（次回が同じ調査をやり直さないため）。
```bash
node scripts/seo/ledger.mjs add '{"kind":"backlog","type":"sires","scope":"template","pages":["/sires/99556"],"gap":{"kind":"missing","source":"aio","summary":"…"},"idea":"…","effort":"M"}'
node scripts/seo/ledger.mjs add '{"kind":"skip","type":"sires","gap":{"kind":"missing","source":"top5","summary":"…"},"reason":"…"}'
```
- データの集計を変えないと作れないものは `"needs_data": true` を付けて backlog に。

## 5. 実装
```bash
git checkout -b claude/seo-<日付>
```
- PLAYBOOK の「やってはいけないこと」「見た目のルール」「文章のトンマナ」を守る。既存の部品と書き方に合わせる。
- 変更前の撮影：実装を始める前に開発サーバー（下と同じ起動方法）で、同じページを `RUN/tmp/before` に撮影し、計測結果も保存する。
  - 開発サーバーでは変更前から hydration の警告などが出る。**変更前にも出ているエラーは問題にせず、変更後に増えたものだけを直す**（レビューにも両方の計測結果を渡す）。
- 型チェック：`npx tsc --noEmit 2>&1 | grep -c 'error TS'` が、実装前（main）の件数から**増えていない**こと（main の時点で `vd/` などに既存のエラーが約90件ある）。
- 開発サーバー（`npx next dev -p 3100 &`、起動を待つ）で、見本3ページ＋**データが少ないページ2件**（同じ種別で出走・出走頭数・表示の少ないもの）を撮影：
  `node scripts/seo/shot.mjs http://localhost:3100<パス> RUN/tmp/after --name <短い名前> --widths 390,768,1280`（変更前も同じ幅で。768 はタブレットで、2列の枠が折り返しやすい）
  - 横はみ出しが0、JS エラーが変更前から増えていないこと。撮影した画像は**全部目で見る**。
- 最後に開発サーバーを止める。

## 6. レビュー（SEO コンサルタントと UI/UX デザイナーの2者が独立して審査）
- Agent ツールで**新しいエージェントを2つ、同時に**起動する。
  - SEO コンサルタント：`scripts/seo/review-seo.md` の全文 ＋ 狙う検索語 ＋ `RUN/research.md` と `RUN/serp/` のパス ＋ 撮影画像（変更前・後）のパス一覧 ＋ 差分の見方（`git diff origin/main...HEAD`）
  - UI/UX デザイナー：`scripts/seo/review-design.md` の全文 ＋ 撮影画像（変更前・後）のパス一覧 ＋ 計測結果（変更前・後）＋ 差分の見方
  - **自分の意図・判断・もう一方の審査結果は伝えない**（先入観なく、互いに独立して見てもらうため）。
- 結果（JSON）は `RUN/review-<周>-seo.json`・`RUN/review-<周>-design.json` に保存する。
- **リリースしてよいのは、同じ周で2者とも `verdict: "ok"` のときだけ。**
  - どちらかが `fix` → 両方の must_fix を直し、撮影し直して、**2者とも新しいエージェントで**もう一度審査（前回の指摘と直した内容は伝えてよい）。最大で3周。
  - 3周しても2者そろって ok にならない、またはどちらかが `revert` → 変更を取り消し（ブランチを捨てる）、内容と指摘を backlog に戻して 8 へ（リリースしない）。
- `nice_to_have` は、もう1周審査する場合に限り、その前に直してよい。**2者が ok を出した後は一切変更しない**（審査していないものを出さないため）。直せなかった nice_to_have は backlog へ。
- `page_ideas` は backlog に `source: "review"` で登録する（同じ内容がすでにあれば登録しない）。

## 7. 本番反映
```bash
git add -A ':!seo/runs/*/tmp' && git commit -m "feat(seo): <何をしたか>…"   # 変更のコミット（末尾に Co-Authored-By 行）
node scripts/seo/ledger.mjs add '{"kind":"action", … ,"commit":"<上のコミットの sha>"}'   # 実施1件ごと
```
- 台帳の run を1件追加：`{"kind":"run","type":…,"pages":[見本],"targets":[検索語],"research":"seo/runs/<日付>/research.md","note":"…"}`
- `RUN/report.md` を書く（下の形）→ 台帳と報告をコミット。
- main へ反映：`git fetch origin && git rebase origin/main && git push origin HEAD:main`
  - push が拒否された（権限・保護）→ `git push origin HEAD` でブランチを push し、可能ならプルリクエストを作る。report.md に「main へ直接 push できなかった」と書く。
- main に push できたら、作業ブランチを消す（`git push origin --delete claude/seo-<日付>`）。
- 10〜20分待って本番のページ（見本1件）を取得し、変更が反映されたかを確かめて report.md に追記（反映されていなければその旨。Cloudflare Workers Builds が main の push でビルドする）。

## 8. 何も出さない回
- 実装に失敗した・レビューで取り消した・やるべきものが見つからなかった回も、**台帳（run・backlog・skip）と report.md は必ずコミットして main に push する**（次回の重複を防ぐため）。

## report.md の形
```markdown
# SEO ブラッシュアップ <日付>（<種別>）
## 結論（3行以内）
## 効果測定（measure.mjs の出力）
## 対象（見本ページ・表示・順位・検索語）
## 調査の要点（AI 概要・上位サイトにあって当サイトに足りないもの）
## 実施したこと（コミット、変更したファイル、画面の変化）
## レビュー（SEO・デザインそれぞれの周ごとの判定、主な指摘、直したこと）
## 次回以降に回したもの（backlog / skip に入れたもの）
## 問題・オーナーに見てほしいこと（あれば）
```
最後の返答（セッションの結果）には、report.md の「結論」と「問題・オーナーに見てほしいこと」をそのまま書く。
