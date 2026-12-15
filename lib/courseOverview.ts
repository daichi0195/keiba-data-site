/**
 * コースページの「コース概要」と冒頭の結論文（docs/seo/gap_analysis.md）
 *
 * - 形状は lib/courseFacts.ts（JRA 公式の記載値）、回り・内外回り・重賞・上がりはデータ（gcs/v2/generate_extras.py）
 * - 文の組み立ては lib/dataPageText.ts と同じ方針：数値が欠けた要素は省く、言い切りは判定がある場合だけ
 */

import { dirtStraightRank, getTrackFacts, hasTurfVariants, isDirtTurfStart, straightLabel, turfStraightRank } from './courseFacts';

export interface CourseProfile {
  direction?: string | null;
  track_variant?: string | null;
  graded_races?: { race_name: string; grade: string; last_date?: string }[];
}

export interface FinishStats {
  races?: number;
  fastest_runs?: number;
  fastest_win_rate?: number | null;
  fastest_place_rate?: number | null;
  winner_avg_last3f?: number | null;
  avg_winning_time_good?: number | null;
  good_races?: number;
}

export interface OverviewItem {
  label: string;
  value: string;
  sub?: string;
}

/**
 * 冠（スポンサー名）の有無だけが違う同じ重賞を1つにまとめる。
 * 例：「東海テレビ杯金鯱賞」と「金鯱賞」→「金鯱賞」。名前の末尾が別の重賞名と一致し、格付けも同じときだけまとめる
 * （「アイルランドトロフィー府中牝馬ステークス（G2）」と「府中牝馬ステークス（G3）」は別のレースなのでまとめない）。
 * 冠なしの名前が一覧に無い重賞（「農林水産省賞典 小倉記念」だけのとき）は、そのまま出す。
 */
export function mergeGradedRaces<T extends { race_name: string; grade: string }>(list: T[]): T[] {
  const base = (g: T) => list.find((o) => o !== g && o.grade === g.grade && o.race_name.length >= 3 && o.race_name.length < g.race_name.length && g.race_name.endsWith(o.race_name));
  const seen = new Set<string>();
  const out: T[] = [];
  for (const g of list) {
    const b = base(g);
    const name = b ? b.race_name : g.race_name;
    if (seen.has(`${g.grade}:${name}`)) continue;
    seen.add(`${g.grade}:${name}`);
    out.push(b ? { ...g, race_name: name } : g); // 並び順は元の一覧（格付け→新しい順）のまま、名前だけ冠なしにする
  }
  return out;
}

/** 秒 → 1:33.9 */
export function formatRaceTime(sec: number | null | undefined): string | null {
  if (!sec || sec <= 0) return null;
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return m > 0 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)}秒`;
}

/** 上がり最速馬の成績を表示するのに必要な最少レース数 */
const MIN_RACES_FOR_FINISH = 20;

export function buildCourseOverview(args: {
  venue: string; // 'nakayama'
  surface: string; // 'turf' | 'dirt' | 'steeplechase'
  distance: number;
  profile?: CourseProfile | null;
  finish?: FinishStats | null;
}) {
  const { venue, surface, distance, profile, finish } = args;
  if (surface !== 'turf' && surface !== 'dirt') return null;

  const facts = getTrackFacts(venue, surface, distance, profile?.track_variant);
  const variant = surface === 'turf' && hasTurfVariants(venue) && !(venue === 'niigata' && distance === 1000)
    ? (profile?.track_variant === '外' ? '外回り' : '内回り')
    : null;
  const straightCourse = venue === 'niigata' && surface === 'turf' && distance === 1000;
  const direction = straightCourse ? '直線コース' : profile?.direction ? `${profile.direction}回り` : null;
  const turfStart = isDirtTurfStart(venue, surface, distance);

  const items: OverviewItem[] = [];
  if (direction) items.push({ label: '回り', value: [direction, variant].filter(Boolean).join('・') });
  // ダートは全10場の中での順位を添える。長い順か短い順かが分かるよう、上位半分は「◯番目に長い」、下位半分は「◯番目に短い」と書く
  const sRank = surface === 'dirt' && facts?.straight ? dirtStraightRank(venue) : null;
  const rankWord = sRank
    ? sRank.rank === 1 ? '最も長い' : sRank.rank === sRank.total ? '最も短い'
      : sRank.rank <= sRank.total / 2 ? `${sRank.rank}番目に長い` : `${sRank.total - sRank.rank + 1}番目に短い`
    : null;
  // 芝は「新潟外回り、東京に次いで長い」のように、より長い（短い）直線の名前で書く（言い切れる上位・下位だけ）
  const tRank = surface === 'turf' && facts?.straight && !straightCourse ? turfStraightRank(venue, profile?.track_variant) : null;
  const tSide = tRank?.side === 'long' ? '長い' : '短い';
  const tNames = (withLength: boolean) => (tRank?.beyond ?? []).map((b) => (withLength ? `${b.name}（${b.straight.toLocaleString()}m）` : b.name)).join('、');
  // Q&A の括弧内用（短い形）
  const straightRankText = sRank
    ? `JRAのダート${sRank.total}場で${rankWord}`
    : tRank ? (tRank.beyond.length ? `JRAの芝では${tNames(false)}に次いで${tSide}` : `JRAの芝で最も${tSide}`) : null;
  // データ概要の冒頭用（1文）
  const straightRankLead = sRank
    ? `JRAのダート${sRank.total}場の中では${rankWord}直線です。`
    : tRank ? (tRank.beyond.length ? `JRAの芝では${tNames(true)}に次いで${tSide}直線です。` : `JRAの芝で最も${tSide}直線です。`) : null;
  // 概要の枠の補足には足さない（2列組みの幅で補足が途中で折れるため）。順位はデータ概要の冒頭の文と Q&A に出す
  if (facts?.straight) items.push({ label: '直線の長さ', value: `${facts.straight.toLocaleString()}m`, sub: straightCourse ? undefined : straightLabel(facts.straight) ?? undefined });
  if (facts?.lap && !straightCourse) items.push({ label: '1周の距離', value: `${facts.lap.toLocaleString()}m` });
  if (facts?.elevation) items.push({ label: '高低差', value: `${facts.elevation}m` });
  if (facts?.slope) items.push({ label: '坂', value: facts.slope });
  if (turfStart) items.push({ label: 'スタート', value: '芝スタート', sub: 'スタート直後に芝を走る' });

  const enoughFinish = (finish?.races ?? 0) >= MIN_RACES_FOR_FINISH;
  const winTime = (finish?.good_races ?? 0) >= 5 ? formatRaceTime(finish?.avg_winning_time_good) : null;
  if (winTime) items.push({ label: '平均勝ちタイム', value: winTime, sub: `良馬場・${finish?.good_races}レース` });
  if (enoughFinish && finish?.winner_avg_last3f) items.push({ label: '勝ち馬の上がり3F', value: `${finish.winner_avg_last3f.toFixed(1)}秒`, sub: '平均' });
  if (enoughFinish && typeof finish?.fastest_place_rate === 'number') {
    items.push({
      label: '上がり最速馬の複勝率',
      value: `${finish.fastest_place_rate.toFixed(1)}%`,
      sub: typeof finish.fastest_win_rate === 'number' ? `勝率${finish.fastest_win_rate.toFixed(1)}%` : undefined,
    });
  }

  const graded = mergeGradedRaces(profile?.graded_races ?? []);
  const gradedText = graded.length > 0 ? graded.map((g) => `${g.race_name}（${g.grade}）`).join('、') : null; // 集計期間に行われた重賞（直近の格付け）

  return { items, direction, variant, straight: facts?.straight, straightText: straightLabel(facts?.straight), straightRankText, straightRankLead, slope: facts?.slope, elevation: facts?.elevation, turfStart, gradedText, finish: enoughFinish ? finish : null };
}

export type CourseOverview = NonNullable<ReturnType<typeof buildCourseOverview>>;

/**
 * データ概要の先頭に置く結論文（AI概要の冒頭1文に相当）
 * 例：「中山ダート1200mは右回り・直線308mの直線が短いコースです。直近3年のデータでは逃げ・先行有利・外枠有利で、荒れやすさは標準です。」
 */
export function buildCourseLeadText(args: {
  courseName: string;
  periodYears: number;
  overview: CourseOverview | null;
  labels: { volatility?: string; gate?: string; runningStyle?: string };
}): string | null {
  const { courseName, periodYears, overview, labels } = args;
  const shape = overview && overview.direction
    ? [overview.direction + (overview.variant ? `（${overview.variant}）` : ''), overview.straight ? `直線${overview.straight.toLocaleString()}m` : null].filter(Boolean).join('・')
    : null;
  const straightAdj: Record<string, string> = { '直線が長い': '直線が長い', '直線は標準的': '直線の長さが標準的な', '直線が短い': '直線が短い' };
  // 直線の順位の文を続けるときは、長い・短いの形容を省く（「直線」が3回続いてくどくなるため。順位の文が同じことを言う）
  const adj = overview?.straightText && overview.direction !== '直線コース' && !overview.straightRankLead ? straightAdj[overview.straightText] : null;
  const first = overview?.direction === '直線コース' && overview.straight
    ? `${courseName}は**直線${overview.straight.toLocaleString()}m**のみのコースです。`
    : shape ? `${courseName}は**${shape}**の${adj ? `、${adj}` : ''}コースです。` : null;
  const trends: string[] = [];
  if (labels.runningStyle) trends.push(labels.runningStyle === '互角' ? '脚質の有利不利は小さめ' : `**${labels.runningStyle}**`);
  if (labels.gate) trends.push(labels.gate === '互角' ? '枠順の有利不利は小さめ' : `**${labels.gate}**`);
  const trendText = trends.length > 0 ? `${trends.join('、')}で、` : '';
  const volatilityPhrase: Record<string, string> = {
    '堅い': '配当は**堅く決まりやすい**傾向です。',
    'やや堅い': '配当は**やや堅く決まりやすい**傾向です。',
    '標準': '配当の荒れやすさは**標準的**です。',
    'やや荒れやすい': '配当は**やや荒れやすい**傾向です。',
    '荒れやすい': '配当は**荒れやすい**傾向です。',
  };
  const vol = labels.volatility ? volatilityPhrase[labels.volatility] : null;
  const second = vol ? `直近${periodYears}年のデータでは${trendText}${vol}` : trendText ? `直近${periodYears}年のデータでは${trendText.replace(/で、$/, 'です。')}` : null;
  // 直線の長さの順位を1文で添える（例：「JRAのダート10場の中では2番目に長い直線です。」「JRAの芝では新潟外回り（658.7m）、東京（525.9m）に次いで長い直線です。」）
  const rank = first && overview?.straightRankLead ? overview.straightRankLead : null;
  const text = [first, rank, second].filter(Boolean).join('');
  return text || null;
}

/** Q&A「〇〇はどんなコース？」 */
export function buildCourseShapeAnswer(courseName: string, overview: CourseOverview | null): string | null {
  if (!overview || overview.items.length === 0) return null;
  const parts: string[] = [];
  if (overview.direction) parts.push(`${overview.direction}${overview.variant ? `（${overview.variant}）` : ''}`);
  // 括弧内は、順位があれば順位だけ（「直線が長い、…で最も長い」と重ねない）
  const straightNotes = overview.direction !== '直線コース' ? (overview.straightRankText ?? overview.straightText ?? '') : '';
  if (overview.straight) parts.push(`直線は**${overview.straight.toLocaleString()}m**${straightNotes ? `（${straightNotes}）` : ''}`);
  if (overview.elevation) parts.push(`高低差${overview.elevation}m`);
  if (overview.slope) parts.push(overview.slope);
  if (overview.turfStart) parts.push('芝スタート');
  // 直線コース（新潟芝1000m）は「直線コース、直線は1,000m、直線のみのコースのコースです」と重なるので、1文にする
  const lines = [overview.direction === '直線コース' && overview.straight
    ? `${courseName}は直線**${overview.straight.toLocaleString()}m**のみのコースです。`
    : `${courseName}は${parts.join('、')}のコースです。`];
  if (overview.finish && typeof overview.finish.fastest_place_rate === 'number') {
    lines.push(`上がり3Fが最速だった馬の複勝率は**${overview.finish.fastest_place_rate.toFixed(1)}%**、勝ち馬の上がり3Fは平均${overview.finish.winner_avg_last3f?.toFixed(1)}秒です。`);
  }
  if (overview.gradedText) lines.push(`集計期間に行われた重賞：${overview.gradedText}`);
  return lines.join('\n');
}

/** Q&A「〇〇の道悪（重馬場）で有利な枠は？」 */
export function buildBadGateAnswer(courseName: string, bad: { gate: number; races: number; place_rate: number }[] | undefined): string | null {
  if (!bad || bad.length === 0) return null;
  const sum = (rows: typeof bad) => {
    const races = rows.reduce((a, r) => a + r.races, 0);
    const places = rows.reduce((a, r) => a + (r.place_rate * r.races) / 100, 0);
    return { races, rate: races > 0 ? (places / races) * 100 : 0 };
  };
  const inner = sum(bad.filter((r) => r.gate <= 4));
  const outer = sum(bad.filter((r) => r.gate >= 5));
  if (inner.races + outer.races < 50) return null;
  const diff = inner.rate - outer.rate;
  const verdict = Math.abs(diff) < 2 ? '内枠と外枠の差は小さめ' : diff > 0 ? (diff >= 5 ? '内枠有利' : 'やや内枠有利') : (diff <= -5 ? '外枠有利' : 'やや外枠有利');
  const best = [...bad].filter((r) => r.races >= 30).sort((a, b) => b.place_rate - a.place_rate)[0];
  return [
    `${courseName}の道悪（稍重〜不良）は${verdict}です。`,
    `内枠（1〜4枠）の複勝率は**${inner.rate.toFixed(1)}%**、外枠（5〜8枠）は**${outer.rate.toFixed(1)}%**。${best ? `複勝率が最も高いのは${best.gate}枠（${best.place_rate.toFixed(1)}%）です。` : ''}`,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// 2026-11 追加（gcs/v2/generate_extras.py course_extras、docs/seo/course_serp_2026-11.md）
// ---------------------------------------------------------------------------
export interface ClassTime { class_name: string; races: number; avg_time: number | null; best_time: number | null; avg_last3f: number | null }
export interface FastestTime { date: string; race_name: string; track_condition: string; horse_name: string; jockey_name: string; final_time: number }
export interface TrackConditionRow { condition: string; races: number; avg_time: number | null; front_place_rate: number | null; back_place_rate: number | null; fav1_place_rate: number | null; fav1_win_rate: number | null }
export interface GradedWinner { date: string; race_name: string; grade: string; track_condition: string; horse_id?: number; horse_name: string; jockey_name: string; trainer_name?: string; popularity: number | null; final_time: number | null }
export interface DistanceChangeRow { category: string; races: number; wins: number; place_rate: number; win_rate: number; place_payback: number; win_payback: number }

const TC_FULL: Record<string, string> = { 良: '良', 稍: '稍重', 重: '重', 不: '不良' };
export const jaYmd = (d: string) => {
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number);
  return `${y}年${m}月${dd}日`;
};

/** Q&A「平均タイム（標準タイム）は？」 */
export function buildClassTimeAnswer(courseName: string, rows: ClassTime[] | undefined, fastest: FastestTime | null | undefined, sinceYear = 2019): string | null {
  const ok = (rows ?? []).filter((r) => r.races >= 3 && r.avg_time);
  if (ok.length === 0) return null;
  const parts = ok.map((r) => `${r.class_name}${formatRaceTime(r.avg_time)}`).join('、');
  const lines = [`${courseName}の良馬場の平均勝ちタイムは、${parts}です。`];
  if (fastest) {
    lines.push(`${sinceYear}年以降で最も速い勝ちタイムは**${formatRaceTime(fastest.final_time)}**（${jaYmd(fastest.date)}・${fastest.race_name}・${fastest.horse_name}、馬場${TC_FULL[fastest.track_condition] ?? fastest.track_condition}）です。`);
  }
  lines.push(`※勝ち馬のタイム。クラスは3レース以上あるものを表示しています。最速タイムは${sinceYear}年以降のデータからの値で、JRA公式のコースレコードとは異なる場合があります。`);
  return lines.join('\n');
}

/** Q&A「道悪（重馬場）になるとどう変わる？」 */
export function buildTrackConditionAnswer(courseName: string, rows: TrackConditionRow[] | undefined): string | null {
  const good = (rows ?? []).find((r) => r.condition === '良');
  const wet = (rows ?? []).filter((r) => r.condition !== '良' && r.races > 0);
  const wetRaces = wet.reduce((a, r) => a + r.races, 0);
  if (!good || wetRaces < 10) return null;
  const avg = (k: keyof TrackConditionRow) => {
    const xs = wet.filter((r) => typeof r[k] === 'number');
    const n = xs.reduce((a, r) => a + r.races, 0);
    return n ? xs.reduce((a, r) => a + (r[k] as number) * r.races, 0) / n : null;
  };
  const wf = avg('front_place_rate');
  const wb = avg('back_place_rate');
  const w1 = avg('fav1_place_rate');
  const gf = good.front_place_rate ?? 0;
  const gb = good.back_place_rate ?? 0;
  const hasStyle = good.front_place_rate !== null && wf !== null && wb !== null;
  const shift = hasStyle ? (wf! - wb!) - (gf - gb) : 0;
  const fav = w1 !== null && good.fav1_place_rate !== null ? `1番人気の複勝率は良馬場${good.fav1_place_rate.toFixed(1)}%、道悪${w1.toFixed(1)}%です。` : '';
  if (!hasStyle) {
    if (!fav) return null;
    return [fav, `※道悪は稍重・重・不良の${wetRaces}レース。`].join('\n');
  }
  const head = shift >= 5
    ? '道悪（稍重〜不良）になると、**逃げ・先行がより有利**になる傾向です。'
    : shift <= -5
      ? '道悪（稍重〜不良）になると、**差し・追込が届きやすく**なる傾向です。'
      : '道悪（稍重〜不良）になっても、脚質の有利不利は大きく変わりません。';
  return [
    head,
    `逃げ・先行の複勝率は良馬場${gf.toFixed(1)}%→道悪${wf?.toFixed(1)}%、差し・追込は${gb.toFixed(1)}%→${wb?.toFixed(1)}%です。`,
    fav,
    `※道悪は稍重・重・不良の${wetRaces}レース。`,
  ].filter(Boolean).join('\n');
}

/** Q&A「距離短縮と延長、どちらが有利？」 */
export function buildCourseDistanceChangeAnswer(courseName: string, rows: DistanceChangeRow[] | undefined): string | null {
  const by = (c: string) => (rows ?? []).find((r) => r.category === c && r.races >= 30);
  const s = by('距離短縮');
  const e = by('距離延長');
  const same = by('同距離');
  if (!s || !e) return null;
  const diff = s.place_rate - e.place_rate;
  const head = Math.abs(diff) < 2 ? '距離短縮と延長で成績の差は小さめです。' : `**${diff > 0 ? '距離短縮' : '距離延長'}**の馬の方が成績が良い傾向です。`;
  return `${head}\n前走から距離短縮の馬の複勝率は${s.place_rate.toFixed(1)}%、延長は${e.place_rate.toFixed(1)}%${same ? `、同距離は${same.place_rate.toFixed(1)}%` : ''}です。\n※前走が平地（芝・ダート）の馬が対象。`;
}

/** Q&A「重賞の勝ち馬は？」 */
export function buildGradedWinnersAnswer(courseName: string, rows: GradedWinner[] | undefined, periodYears: number): string | null {
  const list = rows ?? [];
  if (list.length === 0) return null;
  const recent = list.slice(0, 5).map((w) => `${w.date.slice(0, 4)}年${w.race_name}（${w.horse_name}・${w.jockey_name}・${w.popularity ?? '-'}番人気）`).join('、');
  const fav = list.filter((w) => w.popularity === 1).length;
  return `直近${periodYears}年間に${courseName}で行われた重賞は${list.length}レースで、最近の勝ち馬は${recent}です。\n1番人気が勝ったのは${list.length}レース中${fav}レースです。`;
}

// ---------------------------------------------------------------------------
// 2026-12 追加（seo/runs/2026-12-08/research.md）
// ---------------------------------------------------------------------------

/**
 * Q&A「有利な脚質は？」に添える、4脚質それぞれの勝率
 * 判定（逃げ・先行／差し・追込の2区分の複勝率）だけでは「逃げ馬は残るのか」に答えられないため、勝率と出走数を並べる。
 * - 判定は複勝率、この文は勝率と、指標が違う。答えの中に結論が2つあるように読めないよう、ここでは「どれが最も高い」とは言わず数値だけを並べる
 * - 4脚質すべてが30走以上あるときだけ出す（少ない脚質の勝率はぶれが大きいため）
 */
export function buildRunningStyleWinText(rows: { style_label?: string; races?: number; win_rate?: number }[] | undefined): string {
  const ok = (rows ?? []).filter((r) => r.style_label && (r.races ?? 0) >= 30 && typeof r.win_rate === 'number');
  if (ok.length < 4) return '';
  const list = ok.map((r) => `${r.style_label}${(r.win_rate as number).toFixed(1)}%（${(r.races as number).toLocaleString()}走）`).join('、');
  return `勝率で見ると、${list}です。`;
}

/**
 * Q&A「馬体重の重い馬と軽い馬どちらが有利？」
 * 20kg刻みの集計を 460kg以下／461〜500kg／501kg以上 の3つにまとめて複勝率を比べる。
 * - 3区分のどれかが100走未満なら出さない（少ない区分の複勝率はぶれが大きく、言い切れないため）
 * - 「差がある」とみなすのは複勝率2ポイント以上（距離短縮・延長の判定と同じしきい値）
 * - 言い方は3区分の並びで決める。数字と合わない言い切りを避けるため、言えることだけを書く
 *     軽い＜中間＜重い（どちらも2ポイント以上の差） → 重い馬ほど成績が良い
 *     重いだけが高い（中間より2ポイント以上）        → 501kg以上の重い馬の成績が良い
 *     軽いだけが低い（中間と重いの差は2ポイント未満）→ 460kg以下の軽い馬は成績が落ちる
 *     逆向きも同じ。上のどれにも当たらなければ「差は小さめ」
 *     中間が軽い・重いの両方より2ポイント以上高いときは、先に「461〜500kgの馬の成績が良い」と書く
 * - 20kg刻みの最高の区分はここでは書かない（結論と逆向きに読めることがあるため。馬体重別データの表にある）
 */
export function buildHorseWeightAnswer(
  courseName: string,
  rows: { weight_category?: string; races?: number; wins?: number; places_2?: number; places_3?: number }[] | undefined,
): string | null {
  const groups = { light: { races: 0, places: 0 }, mid: { races: 0, places: 0 }, heavy: { races: 0, places: 0 } };
  for (const r of rows ?? []) {
    const cat = String(r.weight_category ?? '');
    const n = Number(cat.match(/\d+/)?.[0]);
    if (!n || !r.races) continue;
    // 「400kg以下」「401-420kg」…「541kg以上」。先頭の数値（下限）で振り分ける
    const g = cat.includes('以下') || n <= 441 ? groups.light : n >= 501 ? groups.heavy : groups.mid;
    g.races += r.races;
    g.places += (r.wins ?? 0) + (r.places_2 ?? 0) + (r.places_3 ?? 0);
  }
  const MIN = 100;
  if (groups.light.races < MIN || groups.mid.races < MIN || groups.heavy.races < MIN) return null;
  const rate = (g: { races: number; places: number }) => (g.places / g.races) * 100;
  const light = rate(groups.light);
  const mid = rate(groups.mid);
  const heavy = rate(groups.heavy);
  const GAP = 2;
  const verdict = (lo: number, hi: number): 'step' | 'top' | 'bottom' | null => {
    // lo → mid → hi の順に高くなっているかを見る（hi 側が有利かどうか）
    if (hi - lo < GAP) return null;
    if (mid - lo >= GAP && hi - mid >= GAP) return 'step';
    if (hi - mid >= GAP) return 'top';
    if (mid - lo >= GAP) return 'bottom';
    return null;
  };
  const up = verdict(light, heavy); // 重い側が有利
  const down = verdict(heavy, light); // 軽い側が有利
  const midPeak = mid - light >= GAP && mid - heavy >= GAP;
  const head = midPeak
    ? (Math.abs(heavy - light) < GAP
      ? '**461〜500kg**の馬の成績が良く、重い馬と軽い馬の差は小さめです。'
      : heavy > light
        ? '**461〜500kg**の馬の成績が最も良く、460kg以下の軽い馬は成績が落ちる傾向です。'
        : '**461〜500kg**の馬の成績が最も良く、501kg以上の重い馬は成績が落ちる傾向です。')
    : up === 'step' ? '馬体重が**重い馬ほど**成績が良い傾向です。'
    : up === 'top' ? '501kg以上の**重い馬**の成績が良い傾向です。'
    : up === 'bottom' ? '460kg以下の**軽い馬**は成績が落ちる傾向です。'
    : down === 'step' ? '馬体重が**軽い馬ほど**成績が良い傾向です。'
    : down === 'top' ? '460kg以下の**軽い馬**の成績が良い傾向です。'
    : down === 'bottom' ? '501kg以上の**重い馬**は成績が落ちる傾向です。'
    : '馬体重の重い馬と軽い馬で、成績の差は小さめです。';
  const fmt = (label: string, v: number, g: { races: number }) => `${label}${v.toFixed(1)}%（${g.races.toLocaleString()}走）`;
  return [
    head,
    `複勝率は${fmt('460kg以下が', light, groups.light)}、${fmt('461〜500kgが', mid, groups.mid)}、${fmt('501kg以上が', heavy, groups.heavy)}です。`,
    '※レース当日の馬体重で集計しています。3つの区分がそれぞれ100走以上あるコースが対象です。',
  ].join('\n');
}
