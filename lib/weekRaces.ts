/**
 * 今週末のオープン以上（G1〜G3・リステッド・オープン特別）のレースと、トップで大きく見せる注目レース。
 * JRA-VAN の出馬表段階のデータ（keibaai-v2 の ops.race）から gcs/v2/export_week_races.py が
 * gs://umadata/site/week_races.json を作る（木曜夜の出走馬名表、土日月の朝の出馬表の取得のあと）。
 * サイトは AI 予測と同じく 60 秒ごとに読み直すので、週が変わると再ビルドなしで切り替わる。
 */

export type WeekGrade = 'G1' | 'G2' | 'G3' | 'L' | 'OP';

export interface WeekRace {
  date: string; // YYYY-MM-DD
  venue: string;
  venueId: string;
  raceNo: number;
  name: string;
  grade: WeekGrade;
  surface: 'turf' | 'dirt';
  distance: number;
  condition: string;
  weightType: string;
  /** 過去10年データのページ（/races/<slug>）がある場合 */
  slug?: string;
  /** コースデータのページ */
  course: string;
}

const WEEK_RACES_URL = 'https://storage.googleapis.com/umadata/site/week_races.json';

/** 日本時間の今日（YYYY-MM-DD） */
function todayJst() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 今週のレース。開催が終わった週（最後のレース日が今日より前）のデータは出さない
 * （次の週の出馬表が入るまで、トップの節ごと隠れる）。取得できないときも空
 */
export async function getWeekRaces(): Promise<WeekRace[]> {
  try {
    const res = await fetch(WEEK_RACES_URL, { next: { revalidate: 60 } });
    if (!res.ok) return [];
    const data = (await res.json()) as { races?: WeekRace[] };
    const races = Array.isArray(data.races) ? data.races : [];
    const last = races.reduce((m, r) => (r.date > m ? r.date : m), '');
    return last >= todayJst() ? races : [];
  } catch {
    return [];
  }
}

const GRADE_ORDER: Record<WeekGrade, number> = { G1: 0, G2: 1, G3: 2, L: 3, OP: 4 };

/** 日付ごとに、格の高い順→レース番号順 */
export function weekRacesByDate(weekRaces: WeekRace[]) {
  const dates = [...new Set(weekRaces.map((r) => r.date))].sort();
  return dates.map((date) => ({
    date,
    races: weekRaces.filter((r) => r.date === date).sort((a, b) => GRADE_ORDER[a.grade] - GRADE_ORDER[b.grade] || a.venue.localeCompare(b.venue) || a.raceNo - b.raceNo),
  }));
}

export function jaDateShort(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  const w = '日月火水木金土'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}月${d}日（${w}）`;
}

/** 「11/28（土）・29（日）」 */
export function weekSpan(dates: string[]) {
  return dates
    .map((iso, i) => {
      const [y, m, d] = iso.split('-').map(Number);
      const w = '日月火水木金土'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
      const prevMonth = i > 0 ? Number(dates[i - 1].split('-')[1]) : 0;
      return `${m === prevMonth ? '' : `${m}/`}${d}（${w}）`;
    })
    .join('・');
}
