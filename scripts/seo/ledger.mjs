#!/usr/bin/env node
// SEO ブラッシュアップの台帳（seo/ledger.jsonl、1行1件）を読み書きする。
// 「何を調べ、何が足りず、何をしたか／しなかったか」を残し、次回が同じことを繰り返さないようにする。
//
//   node scripts/seo/ledger.mjs list [--days 60] [--type sires] [--kind action|backlog|skip|run] [--status open] [--json]
//   node scripts/seo/ledger.mjs add '<JSON>'        # 1件追加（JSON は下の形。- で標準入力から）
//   node scripts/seo/ledger.mjs set <id> key=value… # 項目を書き換える（値は JSON として読めればその値、だめなら文字列）
//   node scripts/seo/ledger.mjs ship                # 未反映（pending）の実施のうち、commit が origin/main に入ったものを「本番反映済み」にする
//
// kind ごとの必須項目
//   run     1回の実行。{ type, pages:[見本のパス], targets:[調べた検索語], research:"seo/runs/<日付>/serp-….md", note }
//   action  実施した変更。{ type, scope:"template"|"page", pages:[確認したページ], targets, gap:{kind,source,summary}, action:"何をしたか", files:[…], commit }
//           status: pending（ブランチにあり未反映）→ shipped（本番反映）→ 効果測定（measure.mjs が baseline / m14 / m28 を書く）
//   backlog 見つけたが今回はやらなかった不足。{ type, scope, pages, gap, idea:"どう直すか", effort:"S|M|L" }  status: open → done（実施した action の id を done_by に）
//   skip    対応しないと決めた不足。{ type, gap, reason }（次回また提案しないため）
// gap.kind   missing（ない）／unclear（あるが分かりにくい）／thin（あるが浅い）／ux（見せ方・使い勝手）
// gap.source aio（AI による概要）／top5（上位サイト）／review（デザイン・内容のレビュー）
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { TYPES, readLedger, today, writeLedger } from './lib.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const opt = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] ?? true : null;
};
const die = (m) => {
  console.error(m);
  process.exit(1);
};
const rows = readLedger();
const TODAY = today();

const REQ = {
  run: ['type', 'pages', 'targets'],
  action: ['type', 'scope', 'pages', 'gap', 'action'],
  backlog: ['type', 'scope', 'gap', 'idea'],
  skip: ['type', 'gap', 'reason'],
};

if (cmd === 'add') {
  const src = rest[0] === '-' || !rest[0] ? readFileSync(0, 'utf8') : rest[0];
  let e;
  try {
    e = JSON.parse(src);
  } catch (err) {
    die(`JSON として読めません：${err.message}`);
  }
  if (!REQ[e.kind]) die(`kind は ${Object.keys(REQ).join(' / ')} のどれか`);
  for (const k of REQ[e.kind]) if (e[k] == null || e[k] === '') die(`${e.kind} には ${k} が必要`);
  if (!TYPES[e.type] && e.type !== 'site') die(`type は ${Object.keys(TYPES).join(' / ')} / site のどれか`);
  if (e.scope && !['template', 'page'].includes(e.scope)) die('scope は template / page');
  if (e.gap) {
    if (!['missing', 'unclear', 'thin', 'ux'].includes(e.gap.kind)) die('gap.kind は missing / unclear / thin / ux');
    if (!['aio', 'top5', 'review'].includes(e.gap.source)) die('gap.source は aio / top5 / review');
    if (!e.gap.summary) die('gap.summary が必要');
  }
  const n = rows.filter((r) => r.id?.startsWith(TODAY.replaceAll('-', ''))).length + 1;
  const entry = {
    id: `${TODAY.replaceAll('-', '')}-${String(n).padStart(2, '0')}`,
    date: TODAY,
    ...e,
    ...(e.kind === 'action' ? { status: e.status ?? 'pending' } : {}),
    ...(e.kind === 'backlog' ? { status: e.status ?? 'open' } : {}),
  };
  rows.push(entry);
  writeLedger(rows);
  console.log(`追加：${entry.id} ${entry.kind} ${entry.type}`);
} else if (cmd === 'set') {
  const [id, ...kv] = rest;
  const e = rows.find((r) => r.id === id) ?? die(`id がありません：${id}`);
  for (const s of kv) {
    const i = s.indexOf('=');
    if (i < 0) die(`key=value の形で：${s}`);
    let v = s.slice(i + 1);
    try {
      v = JSON.parse(v);
    } catch {}
    e[s.slice(0, i)] = v;
  }
  writeLedger(rows);
  console.log(`更新：${id}`);
} else if (cmd === 'ship') {
  // 反映日＝その commit を含む main の最初のコミットの日付（直接 push ならその commit 自身、PR ならマージの日）
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let n = 0;
  for (const e of rows.filter((r) => r.kind === 'action' && r.status === 'pending' && r.commit)) {
    try {
      git('merge-base', '--is-ancestor', e.commit, 'origin/main');
    } catch {
      continue; // まだ main に入っていない
    }
    const after = git('log', 'origin/main', '--ancestry-path', '--format=%cs', `${e.commit}..origin/main`).split('\n').filter(Boolean);
    e.status = 'shipped';
    e.shipped_at = after.length ? after[after.length - 1] : git('log', '-1', '--format=%cs', e.commit);
    n++;
  }
  writeLedger(rows);
  console.log(`本番反映済みにした実施：${n}件（未反映のまま：${rows.filter((r) => r.kind === 'action' && r.status === 'pending').length}件）`);
} else if (cmd === 'list') {
  const days = Number(opt('days') ?? 90);
  const sel = rows.filter(
    (r) =>
      (Date.parse(TODAY) - Date.parse(r.date)) / 86400e3 <= days &&
      (!opt('type') || r.type === opt('type')) &&
      (!opt('kind') || r.kind === opt('kind')) &&
      (!opt('status') || r.status === opt('status')),
  );
  if (opt('json')) {
    console.log(JSON.stringify(sel, null, 1));
  } else {
    if (!sel.length) console.log('（該当なし）');
    for (const r of sel) {
      const head = `${r.id} ${r.kind}${r.status ? `(${r.status})` : ''} ${r.type}${r.scope ? `/${r.scope}` : ''}`;
      const body =
        r.kind === 'run' ? `調査 ${r.targets.join('、')}｜${r.pages.join(' ')}${r.note ? `｜${r.note}` : ''}`
        : r.kind === 'action' ? `[${r.gap.kind}/${r.gap.source}] ${r.gap.summary} → ${r.action}${r.commit ? ` (${String(r.commit).slice(0, 7)})` : ''}`
        : r.kind === 'backlog' ? `[${r.gap.kind}/${r.gap.source}] ${r.gap.summary} → 案：${r.idea}${r.effort ? `（${r.effort}）` : ''}`
        : `[${r.gap.kind}/${r.gap.source}] ${r.gap.summary} → 対応しない：${r.reason}`;
      const eff = ['m14', 'm28'].filter((k) => r[k]).map((k) => `${k}: クリック${r.baseline?.target.clicks}→${r[k].target.clicks}（他ページ ${r.baseline?.control.clicks}→${r[k].control.clicks}）順位${r.baseline?.target.pos}→${r[k].target.pos}`);
      console.log(`${head}\n  ${body}${eff.length ? `\n  効果 ${eff.join(' / ')}` : ''}`);
    }
  }
} else {
  die('使い方：ledger.mjs list|add|set|ship（先頭のコメントを参照）');
}
