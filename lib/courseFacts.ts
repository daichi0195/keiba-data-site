/**
 * 競馬場のコース形状（JRA 公式サイト「コース紹介」 https://www.jra.go.jp/facilities/race/ の記載値）
 *
 * - 芝の1周距離・直線は A コース使用時の値
 * - 高低差・坂は公式に記載のあるものだけ入れる（記載がないものは undefined のまま表示しない）
 * - 回り（右・左）と内回り・外回りの別は、レースデータ（course_profile）を正とする
 */

export interface TrackFacts {
  /** 1周距離（m） */
  lap?: number;
  /** 最後の直線の長さ（m） */
  straight?: number;
  /** コース全体の高低差（m） */
  elevation?: number;
  /** ゴール前の坂の説明（短文） */
  slope?: string;
}

interface VenueFacts {
  turf?: TrackFacts;
  turfInner?: TrackFacts;
  turfOuter?: TrackFacts;
  dirt?: TrackFacts;
  /** ダートで芝スタートになる距離 */
  dirtTurfStart?: number[];
}

const FACTS: Record<string, VenueFacts> = {
  sapporo: {
    turf: { lap: 1640.9, straight: 266.1, slope: 'ほぼ平坦' },
    dirt: { lap: 1487, straight: 264.3, slope: 'ほぼ平坦' },
  },
  hakodate: {
    turf: { lap: 1626.6, straight: 262.1, elevation: 3.5, slope: '4コーナーから直線へなだらかな下り' },
    dirt: { lap: 1475.8, straight: 260.3, elevation: 3.5 },
  },
  fukushima: {
    turf: { lap: 1600, straight: 292, elevation: 1.9, slope: 'ゴール前に上り（高低差1.2m）' },
    dirt: { lap: 1444.6, straight: 295.7, elevation: 2.1 },
    dirtTurfStart: [1150],
  },
  niigata: {
    turfInner: { lap: 1623, straight: 358.7 },
    turfOuter: { lap: 2223, straight: 658.7, slope: '3〜4コーナーに緩やかな下り' },
    dirt: { straight: 353.9 },
    dirtTurfStart: [1200],
  },
  tokyo: {
    turf: { lap: 2083.1, straight: 525.9, slope: '直線の残り460〜300mに上り（高低差約2m）' },
    dirt: { lap: 1899, straight: 501.6, slope: '直線に上り（高低差2.4m）' },
    dirtTurfStart: [1600],
  },
  nakayama: {
    turfInner: { lap: 1667.1, straight: 310, elevation: 5.3, slope: 'ゴール前に急坂（高低差2.2m・勾配2.24%）' },
    turfOuter: { lap: 1839.7, straight: 310, elevation: 5.3, slope: 'ゴール前に急坂（高低差2.2m・勾配2.24%）' },
    dirt: { lap: 1493, straight: 308, elevation: 4.5, slope: 'ゴール前に急坂' },
    dirtTurfStart: [1200],
  },
  chukyo: {
    turf: { lap: 1705.9, straight: 412.5, elevation: 3.5, slope: '直線入口に上り（高低差約2m・勾配約2%）' },
    dirt: { lap: 1530, straight: 410.7, elevation: 3.4, slope: '直線入口に上り' },
    dirtTurfStart: [1400],
  },
  kyoto: {
    turfInner: { lap: 1782.8, straight: 328.4, elevation: 3.1, slope: '3コーナーに上り下りの坂' },
    turfOuter: { lap: 1894.3, straight: 403.7, elevation: 4.3, slope: '3コーナーに上り下りの坂' },
    dirt: { lap: 1607.6, straight: 329.1 },
    dirtTurfStart: [1400],
  },
  hanshin: {
    turfInner: { lap: 1689, straight: 356.5, slope: 'ゴール前に急坂（高低差1.8m・勾配1.5%）' },
    turfOuter: { lap: 2089, straight: 473.6, slope: 'ゴール前に急坂（高低差1.8m・勾配1.5%）' },
    dirt: { lap: 1517.6, straight: 352.7, slope: 'ゴール前に上り（高低差1.6m）' },
    dirtTurfStart: [1400, 2000],
  },
  kokura: {
    turf: { lap: 1615.1, straight: 293, elevation: 3, slope: '直線は平坦' },
    dirt: { lap: 1445.4, straight: 291.3, elevation: 2.9, slope: '直線に緩やかな上り（高低差0.6m）' },
  },
};

/** 内回り・外回りの区別がある競馬場（芝） */
export function hasTurfVariants(venue: string): boolean {
  return Boolean(FACTS[venue]?.turfInner);
}

/**
 * コースの形状を返す。variant はレースデータ上の内外（'内' | '外'）
 * 新潟の芝1000mは直線コースなので専用の値を返す
 */
export function getTrackFacts(venue: string, surface: string, distance: number, variant?: string | null): TrackFacts | undefined {
  const v = FACTS[venue];
  if (!v) return undefined;
  if (surface === 'dirt') return v.dirt;
  if (surface !== 'turf') return undefined;
  if (venue === 'niigata' && distance === 1000) return { straight: 1000, slope: '直線のみのコース' };
  if (v.turfInner) return variant === '外' ? v.turfOuter : v.turfInner;
  return v.turf;
}

export function isDirtTurfStart(venue: string, surface: string, distance: number): boolean {
  return surface === 'dirt' && Boolean(FACTS[venue]?.dirtTurfStart?.includes(distance));
}

/** 直線の長さの目安（JRA 10場の芝・ダートの直線 約260〜660m を3段階に） */
export function straightLabel(m: number | undefined): string | null {
  if (!m) return null;
  if (m >= 400) return '直線が長い';
  if (m >= 320) return '直線は標準的';
  return '直線が短い';
}

/**
 * ダートの直線の長さが JRA 全10場のうち何番目か（長い順。1＝最も長い）
 * ダートは各場1コースで、10場すべてに公式の記載値があるため順位を出せる。
 * 芝は内回り・外回りで直線が異なる場があるため、turfStraightRank で別に扱う。
 */
export function dirtStraightRank(venue: string): { rank: number; total: number } | null {
  const own = FACTS[venue]?.dirt?.straight;
  const all = Object.values(FACTS).map((v) => v.dirt?.straight);
  if (!own || all.some((m) => !m)) return null;
  return { rank: all.filter((m) => (m as number) > own).length + 1, total: all.length };
}

const VENUE_JA: Record<string, string> = {
  sapporo: '札幌', hakodate: '函館', fukushima: '福島', niigata: '新潟', tokyo: '東京',
  nakayama: '中山', chukyo: '中京', kyoto: '京都', hanshin: '阪神', kokura: '小倉',
};

export interface TurfStraightRank {
  /** 'long'＝長い側、'short'＝短い側 */
  side: 'long' | 'short';
  /** 自分より長い（短い）直線。空なら最も長い（短い）。長い側は長い順、短い側は短い順 */
  beyond: { name: string; straight: number }[];
}

/**
 * 芝の直線の長さが JRA の芝の中でどの位置か（JRA 公式の記載値・Aコース使用時どうしの比較）
 * - 内回りと外回りで直線が違う場（新潟・京都・阪神）は別々に数え、同じ場（中山）は1つに数える（全13通り）
 * - 言い切れるものだけ返す：長い側・短い側それぞれ4番目まで。それより中ほどは null（「◯番目」と書くと数え方の説明が要るため）
 * - 隣の順位との差が 2m 未満のときも null（福島292m と小倉293m。B・Cコースでは入れ替わりうる）
 * - 新潟の直線1000mは対象外（呼び出し側で除く）
 */
export function turfStraightRank(venue: string, variant?: string | null): TurfStraightRank | null {
  const list: { key: string; name: string; straight: number }[] = [];
  for (const [v, f] of Object.entries(FACTS)) {
    const ja = VENUE_JA[v];
    if (f.turfInner?.straight && f.turfOuter?.straight) {
      if (f.turfInner.straight === f.turfOuter.straight) {
        list.push({ key: `${v}:内`, name: ja, straight: f.turfInner.straight });
      } else {
        list.push({ key: `${v}:内`, name: `${ja}内回り`, straight: f.turfInner.straight });
        list.push({ key: `${v}:外`, name: `${ja}外回り`, straight: f.turfOuter.straight });
      }
    } else if (f.turf?.straight) {
      list.push({ key: `${v}:`, name: ja, straight: f.turf.straight });
    }
  }
  list.sort((a, b) => b.straight - a.straight);
  const f = FACTS[venue];
  if (!f) return null;
  const key = f.turfInner
    ? `${venue}:${variant === '外' && f.turfInner.straight !== f.turfOuter?.straight ? '外' : '内'}`
    : `${venue}:`;
  const i = list.findIndex((e) => e.key === key);
  if (i < 0) return null;
  const MIN_GAP = 2;
  const near = [list[i - 1], list[i + 1]].some((e) => e && Math.abs(e.straight - list[i].straight) < MIN_GAP);
  if (near) return null;
  const pick = (xs: typeof list) => xs.map((e) => ({ name: e.name, straight: e.straight }));
  const TOP = 4;
  if (i < TOP) return { side: 'long', beyond: pick(list.slice(0, i)) };
  if (i >= list.length - TOP) return { side: 'short', beyond: pick(list.slice(i + 1).reverse()) };
  return null;
}
