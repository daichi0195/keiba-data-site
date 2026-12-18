/**
 * 騎手ページの「今週の騎乗馬」。
 * gcs/v2/export_week_rides.py が JRA-VAN の出馬表（keibaai-v2 の ops.entry）と確定成績（core.entry）から
 * gs://umadata/site/week_rides.json を作る。サイトは 10 分ごとに読み直す（再ビルド不要）。
 */

export interface Ride {
  d: string; // YYYY-MM-DD
  v: string; // 競馬場
  r: number; // レース番号
  n: string; // レース名（特別競走以外は「2歳未勝利」の形）
  g?: 'G1' | 'G2' | 'G3' | 'L';
  sf: 'turf' | 'dirt' | 'jump' | string;
  dist: number;
  c?: string; // コースデータのページ
  h: string; // 馬名
  sa: string; // 性齢
  w: number | null; // 斤量
  t: string; // 調教師
  tid: number | null;
  cb: [number, number]; // この騎手とのコンビ：騎乗数・勝利数（中央のみ）
  gap: string; // 前走からの間隔
  f?: number; // 枠（確定後）
  no?: number; // 馬番（確定後）
  pv?: { n: string; pop: number | null; fin: number | null }; // 前走（中央のみ）
  pop?: number | null; // 人気（レース後）
  fin?: number; // 着順（レース後）
  st?: string; // 取消・除外・中止
}

export interface JockeyRides {
  week: Ride[];
}

const URL = process.env.WEEK_RIDES_URL ?? 'https://storage.googleapis.com/umadata/site/week_rides.json';

function todayJst() {
  return process.env.WEEK_RIDES_TODAY ?? new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 騎手1人分の今週の騎乗馬。開催が終わったら（最後の騎乗日が今日より前）出さない。取得できないときは空
 */
export async function getJockeyRides(id: number | string): Promise<JockeyRides> {
  try {
    const res = await fetch(URL, { next: { revalidate: 600 } });
    if (!res.ok) return { week: [] };
    const data = (await res.json()) as { jockeys?: Record<string, Partial<JockeyRides>> };
    const j = data.jockeys?.[String(Number(id))];
    const week = Array.isArray(j?.week) ? j.week : [];
    const last = week.reduce((m, r) => (r.d > m ? r.d : m), '');
    return { week: last >= todayJst() ? week : [] };
  } catch {
    return { week: [] };
  }
}

/** 開催日・競馬場ごとにまとめる */
export function ridesByDay(rides: Ride[]) {
  const keys = [...new Set(rides.map((r) => `${r.d}|${r.v}`))];
  return keys.map((k) => {
    const [d, v] = k.split('|');
    return { d, v, rides: rides.filter((r) => r.d === d && r.v === v).sort((a, b) => a.r - b.r) };
  });
}
