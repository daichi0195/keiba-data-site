#!/usr/bin/env node
// 本番反映した変更（台帳の action / shipped）の効果を測って台帳に書く。毎回の実行の最初に走る。
//   baseline：反映日の前14日　　m14：反映の翌日から14日　　m28：その次の14日
//   対象（target）＝ scope が page ならそのページ、template ならその種別の全ページ。
//   比較（control）＝ page なら同じ種別のほかのページ、template ならほかの種別の全ページ。
//   週次のデータ更新やレース開催で全体が上下するので、対象だけの前後比較ではなく control との差で見る。
// 使い方：node scripts/seo/measure.mjs
import { TABLE, TYPES, addDays, bq, daysBetween, metric, pathOf, readLedger, typeOf, writeLedger } from './lib.mjs';

const rows = readLedger();
const acts = rows.filter((r) => r.kind === 'action' && r.status === 'shipped' && r.shipped_at && !(r.baseline && r.m14 && r.m28));
if (!acts.length) {
  console.log('効果測定：対象なし');
  process.exit(0);
}
const [{ maxd }] = await bq(`SELECT CAST(MAX(data_date) AS STRING) maxd FROM ${TABLE}`);
const minShip = acts.map((r) => r.shipped_at).sort()[0];
const daily = (await bq(`
  SELECT CAST(data_date AS STRING) d, url, SUM(clicks) clicks, SUM(impressions) imp, SUM(sum_position) sp
  FROM ${TABLE} WHERE data_date >= '${addDays(minShip, -14)}' AND search_type = 'WEB' GROUP BY 1, 2`)).map((r) => {
  const path = pathOf(r.url.split('#')[0]);
  return { d: r.d, path, type: typeOf(path), clicks: Number(r.clicks), imp: Number(r.imp), sp: Number(r.sp) };
});

const sum = (from, to, pred) => {
  const a = { clicks: 0, imp: 0, sp: 0 };
  for (const r of daily) if (r.d >= from && r.d <= to && pred(r)) (a.clicks += r.clicks), (a.imp += r.imp), (a.sp += r.sp);
  return metric(a);
};
const window = (e, from, to) => {
  const set = new Set(e.pages ?? []);
  const isTarget = e.scope === 'page' ? (r) => set.has(r.path) : (r) => r.type === e.type;
  const isControl = e.scope === 'page' ? (r) => r.type === e.type && !set.has(r.path) : (r) => r.type !== e.type && TYPES[r.type];
  return { from, to, target: sum(from, to, isTarget), control: sum(from, to, isControl) };
};
const pct = (a, b) => (a ? `${b >= a ? '+' : ''}${Math.round(((b - a) / a) * 100)}%` : '—');

let changed = 0;
for (const e of acts) {
  const s = e.shipped_at;
  if (!e.baseline) (e.baseline = window(e, addDays(s, -14), addDays(s, -1))), changed++;
  for (const [key, a, b] of [['m14', 1, 14], ['m28', 15, 28]]) {
    if (e[key] || daysBetween(addDays(s, b), maxd) < 0) continue; // 期間の最終日までデータが出そろってから
    e[key] = window(e, addDays(s, a), addDays(s, b));
    changed++;
    const B = e.baseline, M = e[key];
    console.log(`${e.id} ${e.type}/${e.scope} ${key}：クリック ${B.target.clicks}→${M.target.clicks}（${pct(B.target.clicks, M.target.clicks)}、比較 ${pct(B.control.clicks, M.control.clicks)}） 表示 ${B.target.imp}→${M.target.imp}（${pct(B.target.imp, M.target.imp)}、比較 ${pct(B.control.imp, M.control.imp)}） 順位 ${B.target.pos}→${M.target.pos}｜${e.action}`);
  }
}
if (changed) writeLedger(rows);
console.log(`効果測定：${acts.length}件を確認、${changed}件を更新（データは ${maxd} まで）`);
