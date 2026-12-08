#!/usr/bin/env node
// 検索語ごとに Google の検索結果（AI による概要＋上位の自然検索）を取って保存する。
// クラウドではブラウザで Google を開けないので、SerpApi（https://serpapi.com、環境変数 SERPAPI_KEY）を使う。
// スマホからの流入が8割なので device=mobile、日本の Google（google.co.jp / hl=ja / gl=jp）で取る。
// 使い方：node scripts/seo/serp.mjs <出力フォルダ> "<検索語1>" "<検索語2>" …
//   → <出力フォルダ>/serp-<連番>.json（生データ）と、標準出力に要約（AI 概要の本文・参照元、上位10件の順位・URL・タイトル、当サイトの順位）
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [outDir, ...queries] = process.argv.slice(2);
if (!outDir || !queries.length) {
  console.error('usage: serp.mjs <出力フォルダ> "<検索語>" …');
  process.exit(1);
}
const KEY = process.env.SERPAPI_KEY;
if (!KEY) {
  console.error('SERPAPI_KEY がありません。AI 概要は取れないので、WebSearch で上位サイトだけ調べ、台帳の run に note:"AI概要なし（SERPAPI_KEY 未設定）" と残すこと。');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const api = async (params) => {
  const u = new URL('https://serpapi.com/search.json');
  for (const [k, v] of Object.entries({ ...params, api_key: KEY })) u.searchParams.set(k, v);
  const res = await fetch(u);
  const j = await res.json();
  if (j.error) throw new Error(j.error);
  return j;
};

// AI 概要の本文（段落・箇条書き・表）を平文にする
const flat = (blocks = [], depth = 0) =>
  blocks
    .map((b) => {
      const pad = '  '.repeat(depth);
      if (b.type === 'list') return flat(b.list, depth + 1);
      if (b.type === 'table') return `${pad}[表] ${(b.table ?? []).map((r) => r.join(' | ')).join(' / ')}`;
      const head = b.title ? `${b.title}：` : '';
      const kids = b.list ? '\n' + flat(b.list, depth + 1) : '';
      return `${pad}${depth ? '- ' : ''}${head}${b.snippet ?? ''}${kids}`;
    })
    .join('\n');

let i = 0;
for (const q of queries) {
  i++;
  const base = { engine: 'google', q, google_domain: 'google.co.jp', hl: 'ja', gl: 'jp', device: 'mobile', num: 10 };
  let j;
  try {
    j = await api(base);
  } catch (e) {
    console.log(`\n## ${q}\n取得に失敗：${e.message}`);
    continue;
  }
  let aio = j.ai_overview ?? null;
  // AI 概要が後から読み込まれる形のときは page_token でもう一度取る
  if (aio?.page_token && !aio.text_blocks) {
    try {
      aio = (await api({ engine: 'google_ai_overview', page_token: aio.page_token })).ai_overview ?? aio;
    } catch (e) {
      aio = { ...aio, error: e.message };
    }
  }
  writeFileSync(join(outDir, `serp-${String(i).padStart(2, '0')}.json`), JSON.stringify({ q, fetched_at: new Date().toISOString(), ai_overview: aio, organic_results: j.organic_results, related_questions: j.related_questions }, null, 1));

  const org = (j.organic_results ?? []).slice(0, 10);
  const ours = org.find((r) => /keibadata\.com/.test(r.link));
  console.log(`\n## ${q}`);
  console.log(`当サイト：${ours ? `${ours.position}位 ${ours.link}` : '上位10件に無し'}`);
  if (aio?.text_blocks) {
    console.log('### AI による概要');
    console.log(flat(aio.text_blocks));
    const refs = (aio.references ?? []).map((r) => `${r.source ?? ''} ${r.link}`);
    console.log(`参照元：\n${refs.map((r) => `- ${r}`).join('\n') || '（なし）'}`);
  } else {
    console.log(`### AI による概要：${aio?.error ? `取得失敗（${aio.error}）` : '表示されない'}`);
  }
  console.log('### 上位の自然検索');
  for (const r of org) console.log(`${r.position}. ${r.title} — ${r.link}`);
  const paa = (j.related_questions ?? []).map((r) => r.question).filter(Boolean);
  if (paa.length) console.log(`### 他の人はこちらも質問\n${paa.map((x) => `- ${x}`).join('\n')}`);
}
