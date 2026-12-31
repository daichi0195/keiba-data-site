import { hasEnoughRaces, MIN_RACES_FOR_MENTION, MIN_RACES_FOR_TRENDS } from './dataPageRules';
import { sireConditionTrend } from './entityExtras';

/**
 * 検索結果に出る meta description を、ページ固有の数値入りで作る。
 * 定型文だけだと全ページ同じ説明文になり、検索結果で差別化できない（Search Console でクリック率が低かった）。
 * データが少ない（noindex の）ページや、数値が取れないときは定型文に戻す。
 */

type StatRow = {
  races?: number;
  wins?: number;
  places_2?: number;
  places_3?: number;
  win_rate?: number;
  place_rate?: number;
};

const pct = (v: number) => `${v.toFixed(1)}%`;

/** 出走数が十分な行の中で複勝率が最も高い行 */
function bestByPlaceRate<T extends StatRow>(rows: T[] | undefined, minRaces = MIN_RACES_FOR_TRENDS): T | undefined {
  return (rows ?? [])
    .filter((r) => (r.races ?? 0) >= minRaces && typeof r.place_rate === 'number')
    .sort((a, b) => (b.place_rate ?? 0) - (a.place_rate ?? 0))[0];
}

/** 複数行を合算した複勝率（行ごとの率の平均ではなく、着数の合計から計算する） */
function pooledPlaceRate(rows: StatRow[]): { races: number; rate: number } {
  const races = rows.reduce((s, r) => s + (r.races ?? 0), 0);
  const places = rows.reduce((s, r) => s + (r.wins ?? 0) + (r.places_2 ?? 0) + (r.places_3 ?? 0), 0);
  return { races, rate: races > 0 ? (places / races) * 100 : 0 };
}

// 種牡馬の説明文で条件ごとの数値を出す最低出走数（個別の条件に言及する下限 MIN_RACES_FOR_MENTION と同じ20戦）
const enough = (r: StatRow | undefined): r is StatRow => !!r && (r.races ?? 0) >= MIN_RACES_FOR_MENTION && typeof r.place_rate === 'number';

/**
 * 種牡馬ページの説明文。検索の多い「重馬場」「距離」「早熟」に、ページの「特徴」と同じ判定・同じ数値で答える。
 * - 芝・ダート：characteristics.surface_trend_position（ページの「特徴 - コース」と同じ。芝・ダートとも20戦以上のときだけ）
 * - 重馬場：sireConditionTrend（芝・ダート別。良 対 稍重〜不良、差5ポイント以上＝高い／低い、2ポイント以上＝やや、良・道悪のどちらかが20戦未満は出さない）
 * - 距離：距離別の表（200m刻み、平地）で、30走以上の区分のうち複勝率が最も高いもの
 * - 成長：growth_trend（ページの「特徴 - 成長曲線」と同じ表示名）
 */
export function sireDescription(name: string, d: any): string {
  const fallback = `${name}産駒の特徴を直近3年のデータで分析。芝・ダート、得意距離、競馬場別、重馬場・道悪の成績、母父別の相性まで。毎週更新。`;
  const total = d?.total_stats;
  if (!d || !hasEnoughRaces(d.total_races) || !total) return fallback;

  const parts: string[] = [`${name}産駒の特徴を直近3年・${d.total_races.toLocaleString('ja-JP')}走で分析。`];

  // 芝・ダート
  const turf = (d.surface_stats ?? []).find((r: any) => r.surface === '芝');
  const dirt = (d.surface_stats ?? []).find((r: any) => r.surface === 'ダート');
  if (enough(turf) && enough(dirt)) {
    const pos = Math.min(5, Math.max(1, Math.round(d.characteristics?.surface_trend_position) || 3));
    const verdict = ['芝が得意', 'やや芝が得意', '差は小さい', 'ややダートが得意', 'ダートが得意'][pos - 1];
    parts.push(`複勝率は芝${pct(turf.place_rate!)}・ダート${pct(dirt.place_rate!)}で${verdict}。`);
  } else {
    parts.push(`勝率${pct(total.win_rate)}・複勝率${pct(total.place_rate)}。`);
  }

  // 重馬場（稍重〜不良）：芝・ダート別に、良馬場の複勝率を括弧で添える
  const CW = ['良馬場より低い', '良馬場よりやや低い', '良馬場と同程度', '良馬場よりやや高い', '良馬場より高い'];
  const conds = (['芝', 'ダート'] as const)
    .map((sf) => ({ sf, t: sireConditionTrend(d.track_condition_stats, sf) }))
    .filter((c): c is { sf: '芝' | 'ダート'; t: NonNullable<ReturnType<typeof sireConditionTrend>> } => !!c.t && !c.t.unjudged);
  if (conds.length > 0) {
    const num = (c: (typeof conds)[number]) => `${c.sf}${pct(c.t.bad.rate)}（良${pct(c.t.good.rate)}）`;
    const same = conds.length === 2 && conds[0].t.pos === conds[1].t.pos;
    const body = same
      ? `${conds.map(num).join('、')}でともに${CW[conds[0].t.pos - 1]}`
      : conds.map((c) => `${num(c)}で${CW[c.t.pos - 1]}`).join('、');
    parts.push(`重馬場（稍重〜不良）は${body}。`);
  }

  // 距離：200m刻みの区分で複勝率が最も高いもの
  const band = bestByPlaceRate<StatRow & { key?: string }>(d.split_stats?.all?.distance_band);
  if (band?.key) parts.push(`距離は${band.key}が${pct(band.place_rate!)}で最高。`);

  // 成長（早熟・晩成）
  const growth: string | undefined = d.growth_trend?.label;
  if (growth) parts.push(`成長曲線は${growth}。`);

  parts.push('コース・母父別まで毎週更新。');
  return parts.join('');
}

export function jockeyDescription(d: any): string {
  const name = d?.name ?? '';
  const fallback = `${name}騎手の特徴を直近3年のデータで分析。勝率・複勝率・回収率、得意な競馬場・コース・距離、乗り替わり・道悪・人気別の成績、お手馬まで。毎週更新。`;
  const total = d?.total_stats;
  if (!d || !hasEnoughRaces(d.total_races) || !total) return fallback;

  const profile = [d.affiliation && `${d.affiliation}所属`, d.debut_year && `${d.debut_year}年デビュー`].filter(Boolean).join('・');
  const parts: string[] = [
    `${name}騎手${profile ? `（${profile}）` : ''}の成績を直近3年・${d.total_races.toLocaleString('ja-JP')}走で分析。勝率${pct(total.win_rate)}・複勝率${pct(total.place_rate)}。`,
  ];
  const course = bestByPlaceRate(d.racecourse_stats);
  if (course) parts.push(`得意な競馬場は${course.name}（複勝率${pct(course.place_rate)}）。`);
  parts.push('コース・距離・乗り替わり・道悪の成績と回収率、狙い目の条件を毎週更新。');
  return parts.join('');
}

export function trainerDescription(d: any): string {
  const name = d?.name ?? '';
  const fallback = `${name}調教師${d?.stable ? `（${d.stable}）` : ''}の成績を直近3年のデータで分析。勝率・回収率、得意な距離・コース、主戦騎手、乗り替わり・遠征・2歳戦の成績、代表馬まで。毎週更新。`;
  const total = d?.total_stats;
  if (!d || !hasEnoughRaces(d.total_races) || !total) return fallback;

  const parts: string[] = [
    `${name}調教師${d.stable ? `（${d.stable}）` : ''}の成績を直近3年・${d.total_races.toLocaleString('ja-JP')}走で分析。勝率${pct(total.win_rate)}・複勝率${pct(total.place_rate)}。`,
  ];
  const course = bestByPlaceRate(d.racecourse_stats);
  if (course) parts.push(`得意な競馬場は${course.name}（複勝率${pct(course.place_rate)}）。`);
  parts.push('主戦騎手・乗り替わり・遠征・2歳戦の成績と狙い目の条件を毎週更新。');
  return parts.join('');
}

export function courseDescription(courseLabel: string, periodYears: number, d: any): string {
  const totalRaces: number = d?.total_races ?? d?.course_info?.total_races ?? 0;
  // 脚質別のデータが1行も無いコース（直線だけの新潟芝1000m）では「脚質」をうたわない
  const gateStyle = Array.isArray(d?.running_style_stats) && d.running_style_stats.length === 0 ? '有利な枠順' : '有利な枠順・脚質';
  const fallback = `${courseLabel}の傾向を直近${periodYears}年${totalRaces ? `・${totalRaces.toLocaleString('ja-JP')}レース` : ''}のデータで分析。${gateStyle}、得意な騎手・種牡馬・調教師、荒れやすさまで。毎週更新。`;
  if (!d || !hasEnoughRaces(totalRaces)) return fallback;

  const parts: string[] = [`${courseLabel}の傾向を直近${periodYears}年・${totalRaces.toLocaleString('ja-JP')}レースのデータで分析。`];
  // getCourseDataFromGCS は popularity_stats を { fav1: {...}, ... } の形に変換して返す（生の配列でも読めるようにしておく）
  const pop = d.popularity_stats;
  const fav1 = Array.isArray(pop) ? pop.find((r: any) => r.popularity_group === 'fav1') : pop?.fav1;
  if (fav1 && typeof fav1.place_rate === 'number') parts.push(`1番人気の複勝率は${pct(fav1.place_rate)}。`);
  const sire = Array.isArray(d.pedigree_stats) ? d.pedigree_stats[0] : undefined;
  if (sire?.name && sire.wins) parts.push(`種牡馬の最多勝は${sire.name}（${sire.wins}勝）。`);
  parts.push(`${gateStyle}、得意な騎手・調教師まで毎週更新。`);
  return parts.join('');
}
