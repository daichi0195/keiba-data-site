#!/usr/bin/env node
// 今回の SEO ブラッシュアップの対象を選ぶ。
//   Search Console（BigQuery）の直近14日をページ単位で集計し、「表示が多いのに3位以内に入れていない」ページを伸びしろ順に並べる。
//   表示の約8割は匿名化クエリでクエリ名が見えないので、クエリ単位ではなくページ単位で選ぶ。
//   直すのは主にテンプレート（種別）なので、今回の「種別」を1つ決め、その中の上位ページを調査の見本にする。
//   台帳（seo/ledger.jsonl）を見て、最近手を入れたページ・種別は後回しにする。開催が近いレースのページは優先する。
// 出力：seo/runs/<日付>/candidates.json（scripts/seo/cycle.md が読む）
// 使い方：node scripts/seo/pick.mjs [--type sires] [--days 14]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, SITE, TABLE, TYPES, TYPE_LABEL, addDays, bq, daysBetween, metric, pathOf, readLedger, today, typeOf } from './lib.mjs';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const DAYS = Number(arg('days', 14));
const FORCE_TYPE = arg('type', null);
const SAMPLES = 3; // 1回に調査する見本ページの数
const PAGE_COOLDOWN = 21; // 同じページを見本にしない日数
const TODAY = today();

// 掲載順位ごとの、おおよそのクリック率（伸びしろの見積もり用。3位まで上げたときに増えるクリックを概算する）
const ctrAt = (pos) => (pos <= 1.5 ? 0.25 : pos <= 2.5 ? 0.14 : pos <= 3.5 ? 0.1 : pos <= 5 ? 0.06 : pos <= 10 ? 0.03 : pos <= 20 ? 0.01 : 0.003);

const [{ maxd }] = await bq(`SELECT CAST(MAX(data_date) AS STRING) maxd FROM ${TABLE}`);
const from = addDays(maxd, -(DAYS - 1));
const prevFrom = addDays(from, -DAYS);

const pages = await bq(`
  SELECT url,
    SUM(IF(data_date >= '${from}', clicks, 0)) clicks, SUM(IF(data_date >= '${from}', impressions, 0)) imp, SUM(IF(data_date >= '${from}', sum_position, 0)) sp,
    SUM(IF(data_date < '${from}', clicks, 0)) p_clicks, SUM(IF(data_date < '${from}', impressions, 0)) p_imp, SUM(IF(data_date < '${from}', sum_position, 0)) p_sp
  FROM ${TABLE} WHERE data_date BETWEEN '${prevFrom}' AND '${maxd}' AND search_type = 'WEB' GROUP BY url`);
const queries = await bq(`
  SELECT url, query, SUM(clicks) clicks, SUM(impressions) imp, SUM(sum_position) sp
  FROM ${TABLE} WHERE data_date BETWEEN '${from}' AND '${maxd}' AND search_type = 'WEB' AND NOT is_anonymized_query
  GROUP BY url, query HAVING imp >= 3`);

// URL の表記ゆれ（末尾スラッシュ・#）をまとめる
const byPath = new Map();
for (const r of pages) {
  const p = pathOf(r.url.split('#')[0]);
  const a = byPath.get(p) ?? { path: p, clicks: 0, imp: 0, sp: 0, p_clicks: 0, p_imp: 0, p_sp: 0, queries: [] };
  for (const k of ['clicks', 'imp', 'sp', 'p_clicks', 'p_imp', 'p_sp']) a[k] += Number(r[k]);
  byPath.set(p, a);
}
for (const q of queries) {
  const a = byPath.get(pathOf(q.url.split('#')[0]));
  if (a) a.queries.push({ query: q.query, ...metric({ clicks: Number(q.clicks), imp: Number(q.imp), sp: Number(q.sp) }) });
}

// 台帳：最近の実施
const ledger = readLedger();
const age = (e) => daysBetween(e.date, TODAY);
const touched = new Set(ledger.filter((e) => e.kind === 'action' && e.status !== 'reverted' && age(e) < PAGE_COOLDOWN).flatMap((e) => e.pages ?? []));
const recentRuns = {}; // 種別ごとに、直近10日でその種別を対象にした回数
for (const e of ledger) if (e.kind === 'run' && age(e) < 10) recentRuns[e.type] = (recentRuns[e.type] ?? 0) + 1;

// レース：昨年の開催日から今年の開催日を見積もる（開催の 5〜28 日前を優先）
const raceIndex = JSON.parse(readFileSync(join(ROOT, 'data', 'races', 'index.json'), 'utf8'));
// 開催が終わったばかり（45日以内）のレースは、検索需要が来年まで戻らないので後回しにする
const upcoming = new Map();
const justRun = new Set();
for (const r of raceIndex) {
  if (r.count < 5) continue;
  let next = r.last_date;
  while (next < TODAY) next = addDays(next, 364);
  const d = daysBetween(TODAY, next);
  if (d >= 5 && d <= 28) upcoming.set(`/races/${r.slug}`, { name: r.name, grade: r.grade, est_date: next, in_days: d });
  if (daysBetween(addDays(next, -364), TODAY) <= 45) justRun.add(`/races/${r.slug}`);
}
for (const p of upcoming.keys()) if (!byPath.has(p)) byPath.set(p, { path: p, clicks: 0, imp: 0, sp: 0, p_clicks: 0, p_imp: 0, p_sp: 0, queries: [] });

const rows = [...byPath.values()]
  .map((a) => {
    const type = typeOf(a.path);
    const m = metric(a);
    const prev = metric({ clicks: a.p_clicks, imp: a.p_imp, sp: a.p_sp });
    let potential = m.imp && m.pos > 3 ? m.imp * (ctrAt(3) - ctrAt(m.pos)) : 0;
    const up = upcoming.get(a.path);
    if (up) potential = Math.max(potential, 8) * 3; // 開催前に直さないと間に合わない
    if (justRun.has(a.path)) potential *= 0.1;
    return {
      path: a.path, type, ...m, prev, potential: Math.round(potential * 10) / 10,
      ...(up ? { upcoming: up } : {}),
      ...(justRun.has(a.path) ? { just_run: true } : {}),
      recently_touched: touched.has(a.path),
      queries: a.queries.sort((x, y) => y.imp - x.imp).slice(0, 12),
    };
  })
  .filter((r) => r.type !== 'other');

const types = Object.keys(TYPES)
  .map((type) => {
    const all = rows.filter((r) => r.type === type);
    const eligible = all.filter((r) => !r.recently_touched && r.potential > 0).sort((a, b) => b.potential - a.potential);
    const sum = all.reduce((s, r) => ({ clicks: s.clicks + r.clicks, imp: s.imp + r.imp, sp: s.sp + (r.pos ? (r.pos - 1) * r.imp : 0) }), { clicks: 0, imp: 0, sp: 0 });
    const top = eligible.slice(0, 5).reduce((s, r) => s + r.potential, 0);
    const backlog = ledger.filter((e) => e.kind === 'backlog' && e.type === type && e.status === 'open').length;
    return {
      type, label: TYPE_LABEL[type], pages_shown: all.filter((r) => r.imp).length, ...metric(sum),
      recent_runs: recentRuns[type] ?? 0, open_backlog: backlog,
      score: Math.round((top / (1 + (recentRuns[type] ?? 0))) * 10) / 10,
      candidates: eligible.slice(0, 8),
    };
  })
  .sort((a, b) => b.score - a.score);

const focus = types.find((t) => t.type === FORCE_TYPE) ?? types[0];
const samples = focus.candidates.slice(0, SAMPLES);
// 見本ページの現在のタイトルと説明文（狙う語を決める材料）
for (const s of samples) {
  try {
    const html = await (await fetch(SITE + encodeURI(s.path))).text();
    s.title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? null;
    s.description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? null;
  } catch (e) {
    s.title = null;
  }
}

const dir = join(ROOT, 'seo', 'runs', TODAY);
mkdirSync(dir, { recursive: true });
const out = {
  date: TODAY, window: { from, to: maxd, days: DAYS },
  focus: { type: focus.type, label: focus.label, forced: !!FORCE_TYPE, samples },
  types: types.map((t) => ({ ...t, candidates: t.candidates.map(({ queries, ...r }) => ({ ...r, queries: queries.slice(0, 5) })) })),
};
writeFileSync(join(dir, 'candidates.json'), JSON.stringify(out, null, 1));

console.log(`集計期間 ${from}〜${maxd}（${DAYS}日）`);
for (const t of types) console.log(`  ${t.label.padEnd(4, '　')} 表示${String(t.imp).padStart(6)} クリック${String(t.clicks).padStart(4)} 平均${t.pos ?? '-'}位  直近の実施${t.recent_runs}回  未着手の指摘${t.open_backlog}件  スコア${t.score}`);
console.log(`今回の種別：${focus.label}${FORCE_TYPE ? '（指定）' : ''}`);
for (const s of samples) console.log(`  ${s.path}  表示${s.imp} ${s.pos ?? '-'}位 クリック${s.clicks}${s.upcoming ? `  ※${s.upcoming.in_days}日後に開催見込み` : ''}  ${s.title ?? ''}`);
console.log(`→ ${join(dir, 'candidates.json')}`);
