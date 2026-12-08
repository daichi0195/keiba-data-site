// SEO ブラッシュアップの定期実行（scripts/seo/README.md）で共通に使う部品
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SITE = 'https://www.keibadata.com';
export const LEDGER = join(ROOT, 'seo', 'ledger.jsonl');
export const TABLE = '`umadata.searchconsole.searchdata_url_impression`';

/** ページの種別（テンプレートの単位）。詳細ページだけを対象にし、一覧や固定ページは other */
export const TYPES = {
  sires: /^\/sires\/[^/]+$/,
  jockeys: /^\/jockeys\/[^/]+$/,
  trainers: /^\/trainers\/[^/]+$/,
  courses: /^\/courses\/[^/]+\/[^/]+\/[^/]+$/,
  races: /^\/races\/[^/]+$/,
  articles: /^\/articles\/[^/]+$/,
};
export const TYPE_LABEL = { sires: '種牡馬', jockeys: '騎手', trainers: '調教師', courses: 'コース', races: 'レース', articles: 'コラム' };

export const pathOf = (url) => {
  try {
    return decodeURI(new URL(url, SITE).pathname).replace(/\/$/, '') || '/';
  } catch {
    return String(url);
  }
};
export const typeOf = (path) => Object.keys(TYPES).find((t) => TYPES[t].test(path)) ?? 'other';

/** 日本時間の今日（YYYY-MM-DD） */
export const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
export const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400e3);

/**
 * BigQuery（umadata、Search Console のエクスポート）。テーブルは小さいので課金はごくわずか。
 * クラウドの定期実行では環境変数 GCP_SA_KEY_B64（読み取り専用のサービスアカウントの鍵 JSON を base64 にしたもの）で REST を使う。
 * 無ければ手元の bq コマンド（umadata.daichi@gmail.com）を使う。
 */
export async function bq(sql) {
  if (process.env.GCP_SA_KEY_B64) {
    const { GoogleAuth } = await import('google-auth-library');
    const credentials = JSON.parse(Buffer.from(process.env.GCP_SA_KEY_B64, 'base64').toString('utf8'));
    const client = await new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/bigquery.readonly'] }).getClient();
    const base = 'https://bigquery.googleapis.com/bigquery/v2/projects/umadata';
    let { data } = await client.request({ url: `${base}/queries`, method: 'POST', data: { query: sql, useLegacySql: false, timeoutMs: 60000, maxResults: 100000 } });
    const job = data.jobReference;
    while (!data.jobComplete) {
      ({ data } = await client.request({ url: `${base}/queries/${job.jobId}?location=${job.location}&timeoutMs=60000&maxResults=100000` }));
    }
    const fields = data.schema.fields.map((f) => f.name);
    const rows = [...(data.rows ?? [])];
    for (let token = data.pageToken; token; ) {
      const { data: page } = await client.request({ url: `${base}/queries/${job.jobId}?location=${job.location}&pageToken=${encodeURIComponent(token)}&maxResults=100000` });
      rows.push(...(page.rows ?? []));
      token = page.pageToken;
    }
    return rows.map((r) => Object.fromEntries(fields.map((f, i) => [f, r.f[i].v])));
  }
  const out = execFileSync('bq', ['query', '--project_id=umadata', '--use_legacy_sql=false', '--format=json', '--max_rows=200000', sql], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, CLOUDSDK_CORE_ACCOUNT: 'umadata.daichi@gmail.com' },
  });
  const i = out.indexOf('[');
  return i < 0 ? [] : JSON.parse(out.slice(i));
}

export function readLedger() {
  if (!existsSync(LEDGER)) return [];
  return readFileSync(LEDGER, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}
export function writeLedger(rows) {
  mkdirSync(dirname(LEDGER), { recursive: true });
  writeFileSync(LEDGER, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
}

/** 表示・クリック・掲載順位の合計から指標を作る */
export const metric = (a) => ({
  clicks: a.clicks,
  imp: a.imp,
  pos: a.imp ? Math.round((a.sp / a.imp + 1) * 10) / 10 : null,
  ctr: a.imp ? Math.round((a.clicks / a.imp) * 1000) / 10 : null,
});
