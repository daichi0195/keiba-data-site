/**
 * レース別ページの文章（冒頭の要約・傾向ポイント・消去法・Q&A）をデータから組み立てる。
 * AI による概要が載せる「勝ち馬一覧＋人気・年齢・前走・枠・脚質・配当の傾向」に合わせる（docs/seo/race_serp_2026-11.md）。
 */
import type { RaceData, RaceEdition, RaceRunner, RaceStat, StatKey } from './races';

const SURF: Record<string, string> = { turf: '芝', dirt: 'ダート' };

export const rec = (s: Pick<RaceStat, 'races' | 'wins' | 'places_2' | 'places_3'>) =>
  `【${s.wins}-${s.places_2}-${s.places_3}-${s.races - s.wins - s.places_2 - s.places_3}】`;
const placed = (s: RaceStat) => s.wins + s.places_2 + s.places_3;
const pct = (v: number) => `${v.toFixed(1)}%`;
const yen = (v: number) => `${v.toLocaleString('ja-JP')}円`;

export function courseLabel(d: RaceData) {
  // 内回り・外回りでコースが分かれているもの（京都芝1400・1600m、新潟芝2000m）は回りも書く
  const v = d.course?.endsWith('-outer') ? '（外回り）' : d.course?.endsWith('-inner') ? '（内回り）' : '';
  return `${d.venue}${SURF[d.surface] ?? ''}${d.distance}m${v}`;
}

export function periodLabel(d: RaceData) {
  return `過去${d.period.count}年（${d.period.from}〜${d.period.to}年）`;
}

/** 集計対象の回の勝ち馬 */
export function winners(d: RaceData) {
  return d.editions.filter((e) => e.included).map((e) => ({ e, w: e.results.find((r) => r.fin === 1) ?? e.results[0] }));
}

/** 3連単の配当（同着は高い方） */
export function trifectaByYear(d: RaceData) {
  return d.editions
    .filter((e) => e.included && e.payouts.trifecta.length > 0)
    .map((e) => ({ year: e.year, yen: Math.max(...e.payouts.trifecta.map((p) => p.yen)) }));
}

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n === 0 ? 0 : n % 2 ? s[(n - 1) / 2] : Math.round((s[n / 2 - 1] + s[n / 2]) / 2);
}

export interface Point {
  key: string;
  title: string;
  /** 文章（FAQ でも使う） */
  text: string;
  /** 画面では、同じ項目（成績・勝率・複勝率）が続くところを文章でなく表で見せる。tbl があるときは text の代わりに note＋表 */
  note?: string;
  tbl?: { label: string; r: RaceStat }[];
}

function byWins(rows: RaceStat[]) {
  return [...rows].sort((a, b) => b.wins - a.wins || placed(b) - placed(a) || b.place_rate - a.place_rate);
}

/** 3着以内が1頭もいない行（出走10以上） */
function zeroRows(rows: RaceStat[], min = 10) {
  return rows.filter((r) => r.races >= min && placed(r) === 0);
}

/** 3着以内がない年齢を「6歳以上」のようにまとめる（上の年齢から続いている場合） */
function ageZeroLabel(ages: RaceStat[]): string {
  const zero = zeroRows(ages, 1).filter((r) => r.races > 0);
  if (!zero.length) return '';
  const last = ages[ages.length - 1];
  const idx = ages.indexOf(zero[0]);
  const tail = ages.slice(idx);
  if (zero.includes(last) && tail.every((r) => zero.includes(r) || r.races === 0) && tail.reduce((a, r) => a + r.races, 0) >= 10) {
    return `${(zero[0].label ?? '').replace('以上', '')}以上`;
  }
  return zeroRows(ages).map((r) => r.label).join('・');
}

function sumRows(rows: RaceStat[]): RaceStat {
  const s = rows.reduce((a, r) => ({ races: a.races + r.races, wins: a.wins + r.wins, places_2: a.places_2 + r.places_2, places_3: a.places_3 + r.places_3 }), { races: 0, wins: 0, places_2: 0, places_3: 0 });
  return {
    ...s,
    win_rate: s.races ? (s.wins / s.races) * 100 : 0,
    quinella_rate: s.races ? ((s.wins + s.places_2) / s.races) * 100 : 0,
    place_rate: s.races ? ((s.wins + s.places_2 + s.places_3) / s.races) * 100 : 0,
    win_payback: 0, place_payback: 0, avg_popularity: null, avg_rank: 0, median_popularity: null, median_rank: 0,
  };
}

/** 出走馬の並びから成績（着度数と率）を作る。回収率などは持たない */
function statOf(runners: RaceRunner[]): RaceStat {
  const n = (k: number) => runners.filter((x) => x.fin === k).length;
  return sumRows([{ races: runners.length, wins: n(1), places_2: n(2), places_3: n(3) } as RaceStat]);
}

/**
 * 前走レース別の各行について「その前走で3着以内だった馬」の成績を、年度別の結果から数える。
 * 前走レース名の表記が年によって違うなどで、行の出走数と数が合わないときは出さない（null）。
 */
export function prevRaceTop3(d: RaceData): Record<string, RaceStat | null> {
  const all = d.editions.filter((e) => e.included).flatMap((e) => e.results);
  const out: Record<string, RaceStat | null> = {};
  for (const row of d.stats.prev_race) {
    const label = row.label ?? '';
    if (!label || label === 'その他') continue;
    const same = all.filter((x) => x.prev?.name === label);
    out[label] = same.length === row.races ? statOf(same.filter((x) => x.prev?.finish != null && x.prev.finish <= 3)) : null;
  }
  return out;
}

/** 1〜3着馬の表に添える要約を出す下限。集計が5回未満のレースは回数が少なく、内訳や「2回以上」を語れないので出さない（検索に出す下限 MIN_INDEX_COUNT と同じ） */
const TOP3_SUMMARY_MIN = 5;

/**
 * 年度別の結果（集計対象の回）から、条件に合う馬の成績を13項目そろえて数える。JSON に集計が無い切り口（斤量など）を、集計を変えずに画面側で作るためのもの。
 * 数え方は JSON の集計（stats）に合わせてある：回収率は単勝・複勝の払戻の合計÷出走数、中央値は小さい方の中央値（競走中止は最下位扱い）。
 * 枠順別で全レースを突き合わせ、着度数・率・回収率・平均人気・中央値は一致することを確かめた（2026-12-30）。
 * 平均着順だけは競走中止の馬を除いて平均する（JSON 側の中止の扱いが結果からは分からないため。中止の馬がいる行だけ、他の表と数え方がわずかに違う）。
 */
export function statFromResults(d: RaceData, pick: (x: RaceRunner, e: RaceEdition) => boolean): RaceStat {
  // 小数1桁への丸めは JSON の集計（Python の round）と同じにする。ちょうど半分になるのは小数部が .25 と .75 のときだけで、そのときは偶数側へ（31.25 → 31.2、0.75 → 0.8）
  const r1 = (v: number) => (Number.isInteger(v * 4) && !Number.isInteger(v * 2) ? Math.round(v * 5) / 5 : Number(v.toFixed(1)));
  const lowMedian = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)] : null);
  const picked: RaceRunner[] = [];
  let winYen = 0;
  let placeYen = 0;
  for (const e of d.editions) {
    if (!e.included) continue;
    const yenOf = (ps: { combo: string; yen: number }[], num: number | null) => ps.find((p) => Number(p.combo) === num)?.yen ?? 0;
    for (const x of e.results) {
      if (!pick(x, e)) continue;
      picked.push(x);
      if (x.fin === 1) winYen += yenOf(e.payouts.win, x.num);
      if (x.fin >= 1 && x.fin <= 3) placeYen += yenOf(e.payouts.place, x.num);
    }
  }
  const n = picked.length;
  const cnt = (k: number) => picked.filter((x) => x.fin === k).length;
  const [w, p2, p3] = [cnt(1), cnt(2), cnt(3)];
  const pops = picked.map((x) => x.pop).filter((v): v is number => v != null && v > 0);
  const fins = picked.map((x) => x.fin);
  const finished = fins.filter((v) => v < 90);
  return {
    races: n, wins: w, places_2: p2, places_3: p3,
    win_rate: n ? r1((w / n) * 100) : 0,
    quinella_rate: n ? r1(((w + p2) / n) * 100) : 0,
    place_rate: n ? r1(((w + p2 + p3) / n) * 100) : 0,
    win_payback: n ? r1(winYen / n) : 0,
    place_payback: n ? r1(placeYen / n) : 0,
    avg_popularity: pops.length ? r1(pops.reduce((a, v) => a + v, 0) / pops.length) : null,
    avg_rank: finished.length ? r1(finished.reduce((a, v) => a + v, 0) / finished.length) : 0,
    median_popularity: lowMedian(pops),
    median_rank: lowMedian(fins) ?? 0,
  };
}

/** 斤量の区分：1kg ごと（0.5kg 単位は切り捨てて 57.5kg は「57kg」）。端は「〜52kg」「58kg〜」にまとめる（ハンデ戦の出走馬のうち 52kg 以下は約7%、58kg 以上は約7%） */
const KG_BANDS = ['〜52kg', '53kg', '54kg', '55kg', '56kg', '57kg', '58kg〜'];
const kgBand = (kg: number) => {
  const k = Math.floor(kg);
  return k <= 52 ? KG_BANDS[0] : k >= 58 ? KG_BANDS[KG_BANDS.length - 1] : `${k}kg`;
};

/** 斤量別の区分を「母数がある」とみなす出走数（条件別の表で棒を灰色にする下限・消去法の下限と同じ） */
const KG_ROW_MIN = 10;

/**
 * 斤量別の成績（軽い順）。斤量に差がつくハンデ戦・別定戦だけ。馬齢・定量は性別・年齢で斤量が決まり、性別・年齢別と同じ話になるので出さない。
 * 次のレースも出さない（rows は空）：
 * - 世代限定（出走馬の年齢が1種類）の別定戦。斤量がほぼ性別と、2023年の基準斤量の引き上げ（+1kg）の前後で決まり、性別データの並べ直しになる
 * - 集計が5回未満（1〜3着馬の要約・検索に出す下限と同じ）
 * - 出走10頭以上の区分が3つ未満（数頭の区分ばかりでは傾向が読めない）
 * - 斤量の無い馬が1頭でもいる（古いデータ）
 * half＝0.5kg 単位の馬がいる、before2023＝2022年以前の回を含む（注記の出し分けに使う）
 */
export function kgStats(d: RaceData): { rows: RaceStat[]; half: boolean; before2023: boolean } {
  const none = { rows: [], half: false, before2023: false };
  if (d.weight_type !== 'ハンデ' && d.weight_type !== '別定') return none;
  if (d.weight_type === '別定' && d.stats.age.filter((r) => r.races > 0).length <= 1) return none;
  if (d.period.count < TOP3_SUMMARY_MIN) return none;
  const eds = d.editions.filter((e) => e.included);
  const all = eds.flatMap((e) => e.results);
  if (!all.length || all.some((x) => x.kg == null)) return none;
  const rows = KG_BANDS.map((label) => ({ ...statFromResults(d, (x) => kgBand(x.kg as number) === label), label })).filter((r) => r.races > 0);
  if (rows.filter((r) => r.races >= KG_ROW_MIN).length < 3) return none;
  return { rows, half: all.some((x) => !Number.isInteger(x.kg as number)), before2023: eds.some((e) => e.year <= 2022) };
}

/**
 * 1〜3着馬の表に添える要約（集計対象の回だけ）。
 * - 3着以内馬の人気の内訳（人気別データと同じ区切り：1番人気／2〜5番人気／6〜9番人気／10番人気以下）
 * - 6番人気以下が3着以内に入った回数（人気薄が絡む頻度）
 * - 2回以上3着以内に入った馬（リピーター。これだけは対象外の年も含めて数える）。年齢の区分が1つだけのレース（2歳・3歳限定）は起こりえないので触れない
 */
export function buildTop3Summary(d: RaceData) {
  const eds = d.editions.filter((e) => e.included);
  if (eds.length < TOP3_SUMMARY_MIN) return null;
  const top3 = eds.flatMap((e) => e.results.filter((x) => x.fin >= 1 && x.fin <= 3).map((x) => ({ year: e.year, x })));
  const withPop = top3.filter((t) => t.x.pop != null);
  if (!withPop.length) return null;
  const cnt = (lo: number, hi: number) => withPop.filter((t) => (t.x.pop as number) >= lo && (t.x.pop as number) <= hi).length;
  const bands = [
    { label: '1番人気', n: cnt(1, 1) },
    { label: '2〜5番人気', n: cnt(2, 5) },
    { label: '6〜9番人気', n: cnt(6, 9) },
    { label: '10番人気以下', n: cnt(10, 99) },
  ];
  const upset = eds.filter((e) => e.results.some((x) => x.fin >= 1 && x.fin <= 3 && (x.pop ?? 0) >= 6)).length;
  // 対象外の年（代替開催など）があるレースは、下の表の行数と合わなくなるので「対象外の年を除く」と断る
  const hasExcluded = d.editions.some((e) => !e.included);
  const of = `${hasExcluded ? '対象外の年を除く' : ''}${eds.length}回`;
  const pop = `3着以内${withPop.length}頭の人気は、${bands.map((b) => `${b.label}${b.n}頭`).join('、')}です。6番人気以下が3着以内に入ったのは**${upset === eds.length ? `${of}すべて` : `${of}のうち${upset}回`}**です。`;

  // 2回以上3着以内に入った馬は、表に載っている全ての年（対象外の年を含む）で数える。馬の実績であり、表と食い違わせないため。対象外の年には印を付ける
  const byHorse = new Map<string, { year: number; fin: number; ex: boolean }[]>();
  for (const e of d.editions) {
    for (const x of e.results) {
      if (x.fin < 1 || x.fin > 3) continue;
      byHorse.set(x.horse, [...(byHorse.get(x.horse) ?? []), { year: e.year, fin: x.fin, ex: !e.included }]);
    }
  }
  const repeaters = [...byHorse.entries()]
    .filter(([, v]) => v.length >= 2)
    .map(([horse, v]) => ({ horse, runs: v.sort((a, b) => a.year - b.year) }))
    .sort((a, b) => b.runs.length - a.runs.length || b.runs[b.runs.length - 1].year - a.runs[a.runs.length - 1].year);
  const ageLimited = d.stats.age.filter((r) => r.races > 0).length <= 1;
  const years = d.editions.map((e) => e.year);
  const span = hasExcluded ? `${Math.min(...years)}〜${Math.max(...years)}年の${d.editions.length}回（対象外の年を含む）` : periodLabel(d);
  const repeat = repeaters.length
    ? `${span}で2回以上3着以内に入った馬は**${repeaters.length}頭**です。${repeaters.map((r) => `${r.horse}（${r.runs.map((v) => `${v.year}年${v.fin}着${v.ex ? '・対象外' : ''}`).join('、')}）`).join('、')}。`
    : ageLimited
      ? ''
      : `${span}で2回以上3着以内に入った馬はいません。`;
  return { pop, repeat, repeaters };
}

export function buildRaceSummary(d: RaceData) {
  const S = d.stats;
  const name = d.name;
  const n = d.period.count;
  const ws = winners(d);
  const fav1 = S.popularity.find((r) => r.label === '1番人気');
  const maxWinPop = Math.max(...ws.map((x) => x.w.pop ?? 99));
  const top3Total = S.popularity.reduce((a, r) => a + placed(r), 0);
  const top3Top5 = S.popularity.filter((r) => /^[1-5]番人気$/.test(r.label ?? '')).reduce((a, r) => a + placed(r), 0);
  const low = S.popularity.find((r) => r.label === '10番人気〜');

  // 年齢
  const ages = byWins(S.age);
  const ageTop = ages[0];
  const ageTies = ages.filter((r) => r.wins === ageTop?.wins);
  const ageZero = ageZeroLabel(S.age);

  // 前走
  const prevTop = byWins(S.prev_race.filter((r) => r.label !== 'その他'))[0];
  const prevG1 = S.prev_class.find((r) => r.label === 'G1');
  const prevWin = S.prev_finish.find((r) => r.label === '1着');

  // 枠
  const inner = sumRows(S.frame.filter((r) => (r.gate ?? 0) <= 4));
  const outer = sumRows(S.frame.filter((r) => (r.gate ?? 0) >= 5));
  const frameTop = byWins(S.frame)[0];
  const frameDiff = inner.place_rate - outer.place_rate;

  // 脚質
  const styles = S.style;
  const styleWins = styles.filter((r) => r.wins > 0).sort((a, b) => b.wins - a.wins);
  const styleZero = zeroRows(styles);

  // 上がり
  const l3 = S.last3f;
  const l3Top3Winners = ws.filter((x) => x.w.last3f_rank && x.w.last3f_rank <= 3).length;
  const l3Low = l3.find((r) => r.label === '6位以下');
  const pl3Top3 = sumRows(S.prev_last3f.filter((r) => ['1位', '2位', '3位'].includes(r.label ?? '')));
  const pl3Rest = sumRows(S.prev_last3f.filter((r) => !['1位', '2位', '3位'].includes(r.label ?? '')));

  // 配当
  const tri = trifectaByYear(d);
  const triMax = tri.reduce((a, b) => (b.yen > a.yen ? b : a), tri[0] ?? { year: 0, yen: 0 });
  const tri100k = tri.filter((t) => t.yen >= 100000).length;
  const triMed = median(tri.map((t) => t.yen));

  const winnerPop = maxWinPop <= 5 ? `勝ち馬${ws.length}頭はすべて${maxWinPop}番人気以内` : `勝ち馬の最低人気は${maxWinPop}番人気`;
  const lead = [
    `${name}（${courseLabel(d)}）の${periodLabel(d)}は、`,
    fav1 ? `1番人気が**${fav1.wins}勝・複勝率${pct(fav1.place_rate)}**。` : '',
    `${winnerPop}で、3着以内${top3Total}頭のうち${top3Top5}頭が5番人気以内です。`,
    ageZero ? `${ageZero}は3着以内がありません。` : '',
  ].join('');

  const points: Point[] = [];
  if (fav1) {
    points.push({
      key: 'popularity',
      title: `1番人気は${fav1.wins}勝・複勝率${pct(fav1.place_rate)}`,
      text: `1番人気は**${rec(fav1)}**。${winnerPop}です。${low && placed(low) === 0 && low.races >= 10 ? `10番人気以下は${rec(low)}で3着以内がありません。` : low ? `10番人気以下は${rec(low)}です。` : ''}`,
      note: `${winnerPop}です。`,
      tbl: [
        { label: '1番人気', r: fav1 },
        { label: '2〜5番人気', r: sumRows(S.popularity.filter((r) => /^[2-5]番人気$/.test(r.label ?? ''))) },
        ...S.popularity.filter((r) => r.label === '6〜9番人気' || r.label === '10番人気〜').map((r) => ({ label: r.label ?? '', r })),
      ].filter((x) => x.r.races > 0),
    });
  }
  if (ageTop && S.age.filter((r) => r.races > 0).length >= 2) {
    points.push({
      key: 'age',
      title: `${ageTies.map((r) => r.label).join('・')}が${ageTop.wins}勝で最多`,
      text: `${S.age.filter((r) => r.races > 0).map((r) => `${r.label}${rec(r)}`).join('、')}。${ageZero ? `**${ageZero}は3着以内なし**です。` : ''}`,
      note: ageZero ? `**${ageZero}は3着以内なし**です。` : undefined,
      tbl: S.age.filter((r) => r.races > 0).map((r) => ({ label: r.label ?? '', r })),
    });
  }
  if (prevTop) {
    // 最多勝の前走レースで3着以内だった馬（5頭以上いるときだけ。少ないと1頭で率が大きく動く）
    const pt3 = prevRaceTop3(d)[prevTop.label ?? ''];
    const prevTop3 = pt3 && pt3.races >= 5 ? pt3 : null;
    points.push({
      key: 'prev',
      title: `前走${prevTop.label}組が${prevTop.wins}勝`,
      text: `前走${prevTop.label}組は**${rec(prevTop)}**。${prevTop3 ? `このうち${prevTop.label}で3着以内だった馬は${rec(prevTop3)}（複勝率${pct(prevTop3.place_rate)}）です。` : ''}${prevG1 ? `前走G1組は${rec(prevG1)}（複勝率${pct(prevG1.place_rate)}）、` : ''}${prevWin ? `前走1着馬は${rec(prevWin)}（複勝率${pct(prevWin.place_rate)}）です。` : ''}`,
      note: prevTop3 ? `うち${prevTop.label}で3着以内だった馬は**${rec(prevTop3)}**（複勝率${pct(prevTop3.place_rate)}）です。` : undefined,
      tbl: [
        { label: `前走${prevTop.label}`, r: prevTop },
        ...(prevTop3 ? [{ label: 'うち前走3着以内', r: prevTop3 }] : []),
        ...(prevG1 && prevTop.label !== 'G1' ? [{ label: '前走G1', r: prevG1 }] : []),
        ...(prevWin ? [{ label: '前走1着', r: prevWin }] : []),
      ],
    });
  }
  if (inner.races && outer.races) {
    points.push({
      key: 'frame',
      title: frameDiff >= 8 ? '内枠（1〜4枠）が優勢' : frameDiff <= -8 ? '外枠（5〜8枠）が優勢' : '枠の有利不利は小さい',
      text: `1〜4枠の複勝率**${pct(inner.place_rate)}**に対し、5〜8枠は**${pct(outer.place_rate)}**。最も勝っているのは${frameTop.label}の${frameTop.wins}勝${rec(frameTop)}です。`,
      tbl: [
        { label: '1〜4枠', r: inner },
        { label: '5〜8枠', r: outer },
        ...(frameTop.wins ? [{ label: `${frameTop.label}（最多勝）`, r: frameTop }] : []),
      ],
    });
  }
  if (styleWins.length) {
    points.push({
      key: 'style',
      title: `勝ち馬は${styleWins.map((r) => `${r.label}${r.wins}頭`).join('・')}`,
      text: `${styles.map((r) => `${r.label}${rec(r)}`).join('、')}。${styleZero.length ? `**${styleZero.map((r) => r.label).join('・')}は3着以内なし**です。` : ''}`,
      note: styleZero.length ? `**${styleZero.map((r) => r.label).join('・')}は3着以内なし**です。` : undefined,
      tbl: styles.map((r) => ({ label: r.label ?? '', r })),
    });
  }
  if (l3.length) {
    points.push({
      key: 'last3f',
      title: `勝ち馬${ws.length}頭中${l3Top3Winners}頭が上がり3位以内`,
      text: `${l3.map((r) => `上がり${r.label}${rec(r)}`).join('、')}。${l3Low && l3Low.races >= 10 ? `上がり6位以下の複勝率は**${pct(l3Low.place_rate)}**です。` : ''}${pl3Top3.races && pl3Rest.races ? `前走で上がり3位以内だった馬は${rec(pl3Top3)}（複勝率${pct(pl3Top3.place_rate)}）、4位以下は${rec(pl3Rest)}（複勝率${pct(pl3Rest.place_rate)}）です。` : ''}`,
      tbl: [
        ...l3.map((r) => ({ label: `上がり${r.label}`, r })),
        ...(pl3Top3.races && pl3Rest.races ? [{ label: '前走上がり3位以内', r: pl3Top3 }, { label: '前走上がり4位以下', r: pl3Rest }] : []),
      ],
    });
  }
  if (tri.length) {
    points.push({
      key: 'payout',
      title: tri100k === 0 ? '3連単10万円超えはなし' : `3連単10万円超えは${tri100k}回`,
      text: `3連単の中央値は**${yen(triMed)}**、最高は${triMax.year}年の${yen(triMax.yen)}です。${n}回のうち10万円を超えたのは${tri100k}回です。`,
    });
  }

  return { lead, points, tri: { max: triMax, median: triMed, over100k: tri100k } };
}

/** 消去法（3着以内がない条件）と好走条件（複勝率が高い条件）。出走10以上 */
const COND_SOURCES: { key: StatKey; fmt: (l: string) => string }[] = [
  { key: 'popularity', fmt: (l) => l },
  { key: 'frame', fmt: (l) => l },
  { key: 'number', fmt: (l) => `馬番${l}` },
  { key: 'style', fmt: (l) => `脚質：${l}` },
  { key: 'age', fmt: (l) => l },
  { key: 'sex', fmt: (l) => l },
  { key: 'affil', fmt: (l) => (l === '外国' ? '外国馬' : l === '地方' ? '地方馬' : `${l}所属`) },
  { key: 'prev_class', fmt: (l) => (l === '海外' || l === '地方' ? `前走${l}` : `前走${l}`) },
  { key: 'prev_race', fmt: (l) => `前走${l}` },
  { key: 'prev_finish', fmt: (l) => `前走${l}` },
  { key: 'prev_pop', fmt: (l) => `前走${l}` },
  { key: 'prev_last3f', fmt: (l) => `前走上がり${l}` },
  { key: 'interval', fmt: (l) => `間隔${l}` },
  { key: 'jockey_change', fmt: (l) => l },
  { key: 'body_weight', fmt: (l) => `馬体重${l}kg` },
];

export function buildConditions(d: RaceData, min = 10) {
  const all = COND_SOURCES.flatMap(({ key, fmt }) =>
    d.stats[key].filter((r) => r.label && r.label !== 'その他').map((r) => ({ ...r, label: fmt(r.label as string), src: key })),
  );
  const zero = all.filter((r) => r.races >= min && placed(r) === 0).sort((a, b) => b.races - a.races);
  const good = all.filter((r) => r.races >= min && placed(r) > 0).sort((a, b) => b.place_rate - a.place_rate || b.races - a.races).slice(0, 8);
  return { zero, good };
}

export function buildRaceFaq(d: RaceData, summary: ReturnType<typeof buildRaceSummary>) {
  const name = d.name;
  const S = d.stats;
  const ws = winners(d);
  const conds = buildConditions(d);
  const items: { q: string; a: string }[] = [];
  items.push({
    q: `${name}の過去10年の勝ち馬は？`,
    a: `${periodLabel(d)}の勝ち馬は、${ws.map(({ e, w }) => `${e.year}年${w.horse}（${w.pop}番人気）`).join('、')}です。`,
  });
  const fav1 = S.popularity.find((r) => r.label === '1番人気');
  if (fav1) items.push({ q: `${name}の1番人気の成績は？`, a: `${periodLabel(d)}の1番人気は**${rec(fav1)}**で、勝率${pct(fav1.win_rate)}・複勝率${pct(fav1.place_rate)}です。` });
  const p = summary.points;
  const pt = (k: string) => p.find((x) => x.key === k);
  const top3 = buildTop3Summary(d);
  if (pt('payout')) items.push({ q: `${name}は荒れる？`, a: `${pt('payout')!.text}${top3 ? top3.pop : ''}` });
  if (pt('frame')) items.push({ q: `${name}で有利な枠は？`, a: `**${pt('frame')!.title}**です。${pt('frame')!.text}` });
  if (pt('style')) items.push({ q: `${name}で有利な脚質は？`, a: `${pt('style')!.text}` });
  if (pt('age')) items.push({ q: `${name}は何歳が強い？`, a: `**${pt('age')!.title}**です。${pt('age')!.text}` });
  if (pt('last3f')) items.push({ q: `${name}は上がりの速い馬が有利？`, a: `**${pt('last3f')!.title}**です。${pt('last3f')!.text}` });
  if (pt('prev')) items.push({ q: `${name}の前走（ステップレース）は？`, a: `${pt('prev')!.text}` });
  if (conds.zero.length) {
    items.push({
      q: `${name}の消去法データは？`,
      a: `${periodLabel(d)}で3着以内がない条件は、${conds.zero.slice(0, 6).map((r) => `${r.label}${rec(r)}`).join('、')}です。\n※出走10頭以上の条件が対象です。`,
    });
  }
  if (top3?.repeaters.length) items.push({ q: `${name}で2回以上好走した馬（リピーター）は？`, a: top3.repeat });
  const j = S.jockey.slice(0, 3);
  if (j.length) items.push({ q: `${name}で好成績の騎手は？`, a: `勝利数の多い騎手は${j.map((r) => `${r.name}${rec(r)}`).join('、')}です。` });
  const s = S.sire.slice(0, 3);
  if (s.length) items.push({ q: `${name}で好成績の血統（種牡馬）は？`, a: `勝利数の多い種牡馬は${s.map((r) => `${r.name}${rec(r)}`).join('、')}です。` });
  return items;
}
