/**
 * データページ（騎手・調教師・種牡馬・コース）の「今週の出走」と「直近の成績（100件まで）」。
 * gcs/v2/export_week_rides.py が JRA-VAN の出馬表（keibaai-v2 の ops.entry）と確定成績（core.entry）から
 * gs://umadata/site/rides/<kind>/<key>.json を作る。サイトは 10 分ごとに読み直す（再ビルド不要）。
 */

/** 1出走（騎手・調教師・種牡馬ページ） */
export interface Run {
  d: string; // YYYY-MM-DD
  v: string; // 競馬場
  r: number; // レース番号
  n: string; // レース名（特別競走以外は「2歳未勝利」の形）
  g?: string; // G1 / G2 / G3 / L
  sf: string; // turf / dirt / jump
  dist: number;
  c?: string; // コースデータのページ
  h: string; // 馬名
  j: string; // 騎手
  jid?: number; // 騎手ページがある場合
  t: string; // 調教師
  tid?: number;
  s?: string; // 父
  sid?: number;
  f?: number; // 枠（確定後）
  no?: number; // 馬番（確定後）
  pop?: number | null; // 人気（レース後）
  fin?: number; // 着順（レース後）
  st?: string; // 取消・除外・中止
  wp?: number; // 単勝の払戻（100円あたり。1着のときだけ）
  pp?: number; // 複勝の払戻（100円あたり。的中のときだけ）
  // 今週の出走だけ
  pt?: string | null; // 発走時刻 HH:MM
  sa?: string; // 性齢
  w?: number | null; // 斤量
  cb?: [number, number]; // 騎手とのコンビ：騎乗数・勝利数（中央のみ）
  gap?: string; // 前走からの間隔
  pv?: { n: string; pop: number | null; fin: number | null }; // 前走（中央のみ）
}

/** 1レース（コースページ） */
export interface CourseRace {
  d: string;
  v: string;
  r: number;
  n: string;
  g?: string;
  sf: string;
  dist: number;
  nr?: number | null; // 頭数
  going?: string; // 馬場状態
  win?: Pick<Run, 'h' | 'j' | 'jid' | 't' | 'tid' | 'f' | 'no' | 'pop'> & { time?: string | null };
}

type Kind = 'jockey' | 'trainer' | 'sire' | 'course' | 'race';
const BASE = process.env.WEEK_RIDES_BASE ?? 'https://storage.googleapis.com/umadata/site/rides';

function todayJst() {
  return process.env.WEEK_RIDES_TODAY ?? new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 今週の出走と直近の成績。今週の分は、開催が終わったら（最後の出走日が今日より前）出さない。
 * 取得できないときは空（節ごと出ない）
 */
export async function getRides<T extends { d: string } = Run>(kind: Kind, key: string | number): Promise<{ week: T[]; recent: T[] }> {
  try {
    const res = await fetch(`${BASE}/${kind}/${encodeURIComponent(String(key))}.json`, { next: { revalidate: 600 } });
    if (!res.ok) return { week: [], recent: [] };
    const data = (await res.json()) as { week?: T[]; recent?: T[] };
    const week = Array.isArray(data.week) ? data.week : [];
    const recent = Array.isArray(data.recent) ? data.recent : [];
    const last = week.reduce((m, r) => (r.d > m ? r.d : m), '');
    if (last >= todayJst()) return { week, recent };
    // 今週の開催が終わったら「今週」は出さず、結果が入っている分を「直近」の先頭に回す（火曜の週次更新までの穴を埋める）
    const done = week.filter((r) => { const x = r as { fin?: number; st?: string; win?: unknown }; return Boolean(x.fin || x.st || x.win); }).reverse();
    return { week: [], recent: [...done, ...recent].slice(0, 100) };
  } catch {
    return { week: [], recent: [] };
  }
}

/**
 * レース別ページ（/races/<slug>）の今週の出走馬（馬番順）。そのレースが今週あるときだけ入っている。
 * レースの2日後まで出す（火曜の週次更新で「年度別の結果」に入るまでのつなぎ）
 */
export async function getRaceEntries(slug: string): Promise<Run[]> {
  try {
    const res = await fetch(`${BASE}/race/${encodeURIComponent(slug)}.json`, { next: { revalidate: 600 } });
    if (!res.ok) return [];
    const data = (await res.json()) as { week?: Run[] };
    const week = Array.isArray(data.week) ? data.week : [];
    if (!week.length) return [];
    const until = new Date(Date.parse(`${week[0].d}T00:00:00Z`) + 2 * 86400000).toISOString().slice(0, 10);
    return until >= todayJst() ? week : [];
  } catch {
    return [];
  }
}

/** コースページのキー（/courses/tokyo/turf/1600 → tokyo__turf__1600） */
export const courseRidesKey = (racecourse: string, surface: string, distance: string) => `${racecourse}__${surface}__${distance}`;

/** 開催日・競馬場ごとにまとめる */
export function byDay<T extends { d: string; v: string; r: number }>(rows: T[]) {
  const keys = [...new Set(rows.map((r) => `${r.d}|${r.v}`))];
  return keys.map((k) => {
    const [d, v] = k.split('|');
    return { d, v, rides: rows.filter((r) => r.d === d && r.v === v) };
  });
}
