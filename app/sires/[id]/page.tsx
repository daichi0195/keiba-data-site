import { Metadata } from 'next';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { getSireDataFromGCS } from '@/lib/getSireDataFromGCS';
import { ALL_SIRES } from '@/lib/sires';
import { resolveCourseUrl, courseLabel } from '@/lib/courseLinks';
import { buildSireSummaryKeyed } from '@/lib/dataPageText';
import { MIN_RACES_FOR_TRENDS, hasEnoughRaces, THIN_PAGE_ROBOTS } from '@/lib/dataPageRules';
import { jaDateToIso, periodFromDataPeriod, buildWebPageJsonLd } from '@/lib/dataDate';
import { buildSireSummaryBlocks } from '@/lib/sireSummaryBlocks';
import { sireDescription } from '@/lib/metaDescriptions';
import { bestBand, buildSireLead, formatTitles, buildSireBandAnswer, buildSireGrowthAnswer, buildProgenyAnswer, buildSireFemaleAnswer, buildDistanceChangeAnswer, buildCropAnswer, buildDamSireAnswer, buildSireConditionAnswer, sireConditionTrend, cropTotals, sireLineText, poolCourseStats, poolTurns, YOSHIBA_VENUES_EN, gradedTotals, thisYearOf, type NotableHorse, type SireProfile, type GrowthRate, type GrowthTrend, type GenderTrend, type CropStat } from '@/lib/entityExtras';
import {
  About, Ad, Cnt, CourseAcc, DefLink, EntityRoot, GTag, Head, Hero, HorseList, InfoTable, MaybeLink,
  PageNav, Pn, RecentRuns, RideDays, Sec, SfTag, Stats, ThinNote, Titles, TrendRows, gateRows as toGateRows, sfKey,
  type CourseRow, type MeterItem, type NameLink, type TrendItem,
} from '@/components/v6/entity/parts';
import { Butterfly, CondBars, FigRow, LineChart, YearCharts, type BfSide } from '@/components/v6/entity/charts';
import { R, ZERO, fill, int, pct, type Row } from '@/components/v6/entity/format';
import type { StatsProps } from '@/components/v6/entity/Stats';
import { cx } from '@/components/v6/entity/cx';
import SfSwitch from '@/components/v6/entity/SfSwitch';
import { getRides, byDay } from '@/lib/weekRides';

// 旧部品の行の型（集計の途中で使う）
type ConditionRow = any;

// ISR: 週1回（604800秒）再生成
export const revalidate = 604800;

// generateStaticParams: 全種牡馬ページを事前生成
export async function generateStaticParams() {
  return ALL_SIRES.map((sire) => ({
    id: String(sire.id),
  }));
}

// 定義済みID以外のURLは404を返す（ソフト404の防止）
export const dynamicParams = false;

// generateMetadata: 動的メタデータ生成
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const sireInfo = ALL_SIRES.find(s => s.id === parseInt(id));
  const sireName = sireInfo?.name || '種牡馬';

  // 狙う検索語は「〇〇産駒 特徴／傾向」。関連して多く検索される「重馬場」「早熟・晩成」もタイトルに入れる（docs/seo/sire_serp_2026-11.md）
  const title = `${sireName}産駒の特徴・傾向｜得意距離・コース・重馬場・早熟/晩成【毎週更新】`;
  const url = `https://www.keibadata.com/sires/${id}`;

  // 対象レース数が少ないページは傾向判定を出さず、インデックスもさせない（コースページと同じ方針）
  let thin = false;
  let sireData: any = null;
  try {
    sireData = await getSireDataFromGCS(id);
    thin = !hasEnoughRaces(sireData?.total_races);
  } catch {
    thin = false;
  }
  // 検索結果で他の種牡馬と見分けられるよう、得意条件・重馬場の数値を入れる
  const description = sireDescription(sireName, sireData);

  return {
    title,
    description,
    ...(thin ? { robots: THIN_PAGE_ROBOTS } : {}),
    alternates: {
      canonical: url,
    },
    openGraph: {
      title,
      description,
      url,
      siteName: '競馬データ.com',
      locale: 'ja_JP',
      type: 'website',
    },
    twitter: {
      card: 'summary',
      title,
      description,
    },
  };
}

export default async function SirePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  // GCSから種牡馬データを取得
  let sire;
  try {
    sire = await getSireDataFromGCS(id);

    // 必須フィールドの存在チェック
    if (!sire ||
        !Array.isArray(sire.yearly_stats) ||
        !Array.isArray(sire.distance_stats) ||
        !Array.isArray(sire.surface_stats) ||
        !Array.isArray(sire.track_condition_stats) ||
        !Array.isArray(sire.class_stats) ||
        !Array.isArray(sire.running_style_stats) ||
        !Array.isArray(sire.age_stats) ||
        !Array.isArray(sire.gender_stats) ||
        !Array.isArray(sire.dam_sire_stats) ||
        !Array.isArray(sire.course_stats) ||
        !Array.isArray(sire.racecourse_stats)) {
      console.error(`Incomplete data for sire ${id}`);
      notFound();
    }
  } catch (error) {
    console.error(`Failed to load sire data for ${id}:`, error);
    notFound();
  }

  // 現在の年度を取得
  const currentYear = new Date().getFullYear();

  // 年度別データを直近3年分に絞り込み、データがない年も必ず含める
  const yearlyStatsData = (() => {
    const years = [currentYear, currentYear - 1, currentYear - 2];
    return years.map(year => {
      const existingData = sire.yearly_stats.find(stat => stat.year === year);
      return existingData || {
        year,
        races: 0,
        wins: 0,
        places_2: 0,
        places_3: 0,
        win_rate: 0,
        place_rate: 0,
        quinella_rate: 0,
        win_payback: 0,
        place_payback: 0,
      };
    });
  })();

  // 距離別データをテーブル形式に変換（GCSから取得したデータをそのまま使用）
  const allDistanceCategories = ['短距離', 'マイル', '中距離', '長距離'];
  const distanceStatsData = allDistanceCategories.map(category => {
    const existingData = sire.distance_stats.find(stat => stat.category === category);
    if (existingData) {
      return {
        category: existingData.category,
        races: existingData.races,
        wins: existingData.wins,
        places_2: existingData.places_2,
        places_3: existingData.places_3,
        win_rate: existingData.win_rate,
        quinella_rate: existingData.quinella_rate,
        place_rate: existingData.place_rate,
        win_payback: existingData.win_payback,
        place_payback: existingData.place_payback,
        avg_popularity: existingData.avg_popularity,
        avg_rank: existingData.avg_rank,
        median_popularity: existingData.median_popularity,
        median_rank: existingData.median_rank,
      };
    } else {
      return {
        category: category,
        races: 0,
        wins: 0,
        places_2: 0,
        places_3: 0,
        win_rate: 0,
        quinella_rate: 0,
        place_rate: 0,
        win_payback: 0,
        place_payback: 0,
        avg_popularity: undefined,
        avg_rank: undefined,
        median_popularity: undefined,
        median_rank: undefined,
      };
    }
  });

  // 距離別データを2グループに統合（特徴セクション用: 短〜マ と 中〜長）
  const mergedDistanceStats = (() => {
    const short = sire.distance_stats.find(s => s.category === '短距離');
    const mile = sire.distance_stats.find(s => s.category === 'マイル');
    const middle = sire.distance_stats.find(s => s.category === '中距離');
    const long = sire.distance_stats.find(s => s.category === '長距離');
    const merge = (d1: any, d2: any, label: string) => {
      if (!d1 && !d2) return null;
      if (!d1) return { ...d2, category: label, name: label };
      if (!d2) return { ...d1, category: label, name: label };
      const r = d1.races + d2.races;
      return {
        category: label, name: label,
        races: r, wins: d1.wins + d2.wins,
        places_2: d1.places_2 + d2.places_2, places_3: d1.places_3 + d2.places_3,
        win_rate: r > 0 ? ((d1.wins + d2.wins) / r) * 100 : 0,
        quinella_rate: r > 0 ? ((d1.wins + d2.wins + d1.places_2 + d2.places_2) / r) * 100 : 0,
        place_rate: r > 0 ? ((d1.wins + d2.wins + d1.places_2 + d2.places_2 + d1.places_3 + d2.places_3) / r) * 100 : 0,
        win_payback: r > 0 ? (d1.win_payback * d1.races + d2.win_payback * d2.races) / r : 0,
        place_payback: r > 0 ? (d1.place_payback * d1.races + d2.place_payback * d2.races) / r : 0,
      };
    };
    return [merge(short, mile, '短〜マ'), merge(middle, long, '中〜長')].filter(Boolean);
  })();

  // 母父統計にリンクを追加（ページが存在する種牡馬のみ）
  const damSireStatsWithLinks = sire.dam_sire_stats.map(stat => {
    const sireData = ALL_SIRES.find(s => s.name === stat.name);
    return {
      ...stat,
      link: sireData ? `/sires/${sireData.id}` : undefined
    };
  });

  // 芝・ダート別データをテーブル形式に変換（全カテゴリを表示）
  const allSurfaces = ['芝', 'ダート', '障害'];
  const surfaceStatsData = allSurfaces.map(surface => {
    const existingData = sire.surface_stats.find(stat => stat.surface === surface);
    return existingData ? {
      name: existingData.surface,
      races: existingData.races,
      wins: existingData.wins,
      places_2: existingData.places_2,
      places_3: existingData.places_3,
      win_rate: existingData.win_rate,
      quinella_rate: existingData.quinella_rate,
      place_rate: existingData.place_rate,
      win_payback: existingData.win_payback,
      place_payback: existingData.place_payback,
      avg_popularity: existingData.avg_popularity,
      avg_rank: existingData.avg_rank,
      median_popularity: existingData.median_popularity,
      median_rank: existingData.median_rank,
    } : {
      name: surface,
      races: 0,
      wins: 0,
      places_2: 0,
      places_3: 0,
      win_rate: 0,
      quinella_rate: 0,
      place_rate: 0,
      win_payback: 0,
      place_payback: 0,
      avg_popularity: undefined,
      avg_rank: undefined,
      median_popularity: undefined,
      median_rank: undefined,
    };
  });

  // 芝・ダート変わりデータ（GCSから取得、存在しない場合は空配列）
  const surfaceChangeStatsData = sire.surface_change_stats ? [
    {
      name: '芝→ダ',
      description: '芝デビュー後、初ダート時の成績',
      total_horses: sire.surface_change_stats.turf_to_dirt?.total_horses || 0,
      races: sire.surface_change_stats.turf_to_dirt?.races || 0,
      wins: sire.surface_change_stats.turf_to_dirt?.wins || 0,
      places_2: sire.surface_change_stats.turf_to_dirt?.places_2 || 0,
      places_3: sire.surface_change_stats.turf_to_dirt?.places_3 || 0,
      win_rate: sire.surface_change_stats.turf_to_dirt?.win_rate || 0,
      quinella_rate: sire.surface_change_stats.turf_to_dirt?.quinella_rate || 0,
      place_rate: sire.surface_change_stats.turf_to_dirt?.place_rate || 0,
      win_payback: sire.surface_change_stats.turf_to_dirt?.win_payback || 0,
      place_payback: sire.surface_change_stats.turf_to_dirt?.place_payback || 0,
      avg_popularity: sire.surface_change_stats.turf_to_dirt?.avg_popularity,
      avg_rank: sire.surface_change_stats.turf_to_dirt?.avg_rank,
      median_popularity: sire.surface_change_stats.turf_to_dirt?.median_popularity,
      median_rank: sire.surface_change_stats.turf_to_dirt?.median_rank,
    },
    {
      name: 'ダ→芝',
      description: 'ダートデビュー後、初芝時の成績',
      total_horses: sire.surface_change_stats.dirt_to_turf?.total_horses || 0,
      races: sire.surface_change_stats.dirt_to_turf?.races || 0,
      wins: sire.surface_change_stats.dirt_to_turf?.wins || 0,
      places_2: sire.surface_change_stats.dirt_to_turf?.places_2 || 0,
      places_3: sire.surface_change_stats.dirt_to_turf?.places_3 || 0,
      win_rate: sire.surface_change_stats.dirt_to_turf?.win_rate || 0,
      quinella_rate: sire.surface_change_stats.dirt_to_turf?.quinella_rate || 0,
      place_rate: sire.surface_change_stats.dirt_to_turf?.place_rate || 0,
      win_payback: sire.surface_change_stats.dirt_to_turf?.win_payback || 0,
      place_payback: sire.surface_change_stats.dirt_to_turf?.place_payback || 0,
      avg_popularity: sire.surface_change_stats.dirt_to_turf?.avg_popularity,
      avg_rank: sire.surface_change_stats.dirt_to_turf?.avg_rank,
      median_popularity: sire.surface_change_stats.dirt_to_turf?.median_popularity,
      median_rank: sire.surface_change_stats.dirt_to_turf?.median_rank,
    },
  ] : [];

  // 馬場状態別データ（全カテゴリを表示）
  const allTrackConditions = [
    { condition: 'good', condition_label: '良' },
    { condition: 'yielding', condition_label: '稍重' },
    { condition: 'soft', condition_label: '重' },
    { condition: 'heavy', condition_label: '不良' }
  ];

  const turfConditionStatsData = allTrackConditions.map(({ condition, condition_label }) => {
    const existingData = sire.track_condition_stats.find(
      s => s.surface === '芝' && s.condition === condition
    );
    return existingData || {
      surface: '芝',
      condition,
      condition_label,
      races: 0,
      wins: 0,
      places_2: 0,
      places_3: 0,
      win_rate: 0,
      place_rate: 0,
      quinella_rate: 0,
      win_payback: 0,
      place_payback: 0,
      avg_popularity: undefined,
      avg_rank: undefined,
      median_popularity: undefined,
      median_rank: undefined,
    };
  });

  const dirtConditionStatsData = allTrackConditions.map(({ condition, condition_label }) => {
    const existingData = sire.track_condition_stats.find(
      s => s.surface === 'ダート' && s.condition === condition
    );
    return existingData || {
      surface: 'ダート',
      condition,
      condition_label,
      races: 0,
      wins: 0,
      places_2: 0,
      places_3: 0,
      win_rate: 0,
      place_rate: 0,
      quinella_rate: 0,
      win_payback: 0,
      place_payback: 0,
      avg_popularity: undefined,
      avg_rank: undefined,
      median_popularity: undefined,
      median_rank: undefined,
    };
  });

  // 芝の馬場状態データを2グループに統合（良、稍〜不）
  const mergedTurfConditionStats = (() => {
    const good = turfConditionStatsData.find(s => s.condition === 'good');
    const yielding = turfConditionStatsData.find(s => s.condition === 'yielding');
    const soft = turfConditionStatsData.find(s => s.condition === 'soft');
    const heavy = turfConditionStatsData.find(s => s.condition === 'heavy');

    const mergeConditions = (items: any[], label: string) => {
      const conditions = items.filter(Boolean);
      if (conditions.length === 0) return null;
      const totalRaces = conditions.reduce((sum, c) => sum + c.races, 0);
      const totalWins = conditions.reduce((sum, c) => sum + c.wins, 0);
      const totalPlaces2 = conditions.reduce((sum, c) => sum + c.places_2, 0);
      const totalPlaces3 = conditions.reduce((sum, c) => sum + c.places_3, 0);
      return {
        condition_label: label,
        races: totalRaces, wins: totalWins, places_2: totalPlaces2, places_3: totalPlaces3,
        win_rate: totalRaces > 0 ? (totalWins / totalRaces) * 100 : 0,
        quinella_rate: totalRaces > 0 ? ((totalWins + totalPlaces2) / totalRaces) * 100 : 0,
        place_rate: totalRaces > 0 ? ((totalWins + totalPlaces2 + totalPlaces3) / totalRaces) * 100 : 0,
        win_payback: totalRaces > 0 ? conditions.reduce((sum, c) => sum + (c.win_payback * c.races), 0) / totalRaces : 0,
        place_payback: totalRaces > 0 ? conditions.reduce((sum, c) => sum + (c.place_payback * c.races), 0) / totalRaces : 0,
      };
    };

    const goodCondition = good ? { ...good, condition_label: '良' } : null;
    const badConditions = mergeConditions([yielding, soft, heavy], '稍〜不');

    return [goodCondition, badConditions].filter(Boolean);
  })();

  // ダートの馬場状態データを2グループに統合（良、稍〜不）
  const mergedDirtConditionStats = (() => {
    const good = dirtConditionStatsData.find(s => s.condition === 'good');
    const yielding = dirtConditionStatsData.find(s => s.condition === 'yielding');
    const soft = dirtConditionStatsData.find(s => s.condition === 'soft');
    const heavy = dirtConditionStatsData.find(s => s.condition === 'heavy');

    const mergeConditions = (items: any[], label: string) => {
      const conditions = items.filter(Boolean);
      if (conditions.length === 0) return null;
      const totalRaces = conditions.reduce((sum, c) => sum + c.races, 0);
      const totalWins = conditions.reduce((sum, c) => sum + c.wins, 0);
      const totalPlaces2 = conditions.reduce((sum, c) => sum + c.places_2, 0);
      const totalPlaces3 = conditions.reduce((sum, c) => sum + c.places_3, 0);
      return {
        condition_label: label,
        races: totalRaces, wins: totalWins, places_2: totalPlaces2, places_3: totalPlaces3,
        win_rate: totalRaces > 0 ? (totalWins / totalRaces) * 100 : 0,
        quinella_rate: totalRaces > 0 ? ((totalWins + totalPlaces2) / totalRaces) * 100 : 0,
        place_rate: totalRaces > 0 ? ((totalWins + totalPlaces2 + totalPlaces3) / totalRaces) * 100 : 0,
        win_payback: totalRaces > 0 ? conditions.reduce((sum, c) => sum + (c.win_payback * c.races), 0) / totalRaces : 0,
        place_payback: totalRaces > 0 ? conditions.reduce((sum, c) => sum + (c.place_payback * c.races), 0) / totalRaces : 0,
      };
    };

    const goodCondition = good ? { ...good, condition_label: '良' } : null;
    const badConditions = mergeConditions([yielding, soft, heavy], '稍〜不');

    return [goodCondition, badConditions].filter(Boolean);
  })();

  // GCSから計算済みの傾向データを取得
  const surfaceTrendPosition = sire.characteristics?.surface_trend_position ?? 3;
  const runningStyleTrendPosition = sire.characteristics?.running_style_trend_position ?? 3;
  const distanceTrendPosition = sire.characteristics?.distance_trend_position ?? 3;

  // 馬場傾向（芝・ダート別）。特徴・データ概要・Q&A で同じ判定を使う（lib/entityExtras.ts sireConditionTrend）
  const turfConditionTrend = sireConditionTrend(sire.track_condition_stats as any, '芝');
  const dirtConditionTrend = sireConditionTrend(sire.track_condition_stats as any, 'ダート');
  const turfConditionTrendPosition = turfConditionTrend?.pos ?? 3;
  const dirtConditionTrendPosition = dirtConditionTrend?.pos ?? 3;

  // 馬場状態別データをテーブル形式に変換（全ての馬場状態を表示）
  const trackConditionSurfaces = ['芝', 'ダート', '障害'];
  const trackConditions = [
    { condition: 'good', condition_label: '良', short_label: '良' },
    { condition: 'yielding', condition_label: '稍重', short_label: '稍' },
    { condition: 'soft', condition_label: '重', short_label: '重' },
    { condition: 'heavy', condition_label: '不良', short_label: '不' }
  ];

  const trackConditionStatsData = trackConditionSurfaces.flatMap(surface => {
    return trackConditions.map(({ condition, condition_label, short_label }) => {
      const existingData = sire.track_condition_stats.find(
        stat => stat.surface === surface && stat.condition === condition
      );

      const shortSurface = surface === 'ダート' ? 'ダ' : surface === '障害' ? '障' : surface;

      if (existingData) {
        return {
          name: `${shortSurface}・${short_label}`,
          surface: shortSurface,
          condition: existingData.condition,
          condition_label: short_label,
          races: existingData.races,
          wins: existingData.wins,
          places_2: existingData.places_2,
          places_3: existingData.places_3,
          win_rate: existingData.win_rate,
          quinella_rate: existingData.quinella_rate,
          place_rate: existingData.place_rate,
          win_payback: existingData.win_payback,
          place_payback: existingData.place_payback,
          avg_popularity: existingData.avg_popularity,
          avg_rank: existingData.avg_rank,
          median_popularity: existingData.median_popularity,
          median_rank: existingData.median_rank,
        };
      } else {
        return {
          name: `${shortSurface}・${short_label}`,
          surface: shortSurface,
          condition: condition,
          condition_label: short_label,
          races: 0,
          wins: 0,
          places_2: 0,
          places_3: 0,
          win_rate: 0,
          quinella_rate: 0,
          place_rate: 0,
          win_payback: 0,
          place_payback: 0,
          avg_popularity: undefined,
          avg_rank: undefined,
          median_popularity: undefined,
          median_rank: undefined,
        };
      }
    });
  });

  // クラス別データをテーブル形式に変換（順位なし）
  // クラス別データ（全クラスを表示）
  const allClasses = ['新馬', '未勝利', '1勝', '2勝', '3勝', 'オープン', 'G3', 'G2', 'G1'];
  const classStatsData = allClasses.map((className, index) => {
    const existingData = sire.class_stats.find(stat => stat.class_name === className);
    return existingData ? {
      rank: existingData.rank || index + 1,
      class_name: existingData.class_name,
      races: existingData.races,
      wins: existingData.wins,
      places_2: existingData.places_2,
      places_3: existingData.places_3,
      win_rate: existingData.win_rate,
      quinella_rate: existingData.quinella_rate,
      place_rate: existingData.place_rate,
      win_payback: existingData.win_payback,
      place_payback: existingData.place_payback,
      avg_popularity: existingData.avg_popularity,
      avg_rank: existingData.avg_rank,
      median_popularity: existingData.median_popularity,
      median_rank: existingData.median_rank,
    } : {
      rank: index + 1,
      class_name: className,
      races: 0,
      wins: 0,
      places_2: 0,
      places_3: 0,
      win_rate: 0,
      quinella_rate: 0,
      place_rate: 0,
      win_payback: 0,
      place_payback: 0,
      avg_popularity: undefined,
      avg_rank: undefined,
      median_popularity: undefined,
      median_rank: undefined,
    };
  });

  // 枠順別データ（GateTableコンポーネント側で全枠表示）

  // 脚質別データ（全脚質を表示）
  const allRunningStyles = [
    { style: 'escape', style_label: '逃げ' },
    { style: 'lead', style_label: '先行' },
    { style: 'pursue', style_label: '差し' },
    { style: 'close', style_label: '追込' }
  ];
  const runningStyleStatsData = allRunningStyles.map(({ style, style_label }) => {
    const existingData = sire.running_style_stats.find(stat => stat.style === style);
    return existingData || {
      style,
      style_label,
      races: 0,
      wins: 0,
      places_2: 0,
      places_3: 0,
      win_rate: 0,
      place_rate: 0,
      quinella_rate: 0,
      win_payback: 0,
      place_payback: 0,
      avg_popularity: undefined,
      avg_rank: undefined,
      median_popularity: undefined,
      median_rank: undefined,
    };
  });

  // 馬齢別データ（全馬齢を表示）
  const allAges = ['2歳', '3歳', '4歳', '5歳', '6歳-'];
  const ageStatsData = allAges.map(age => {
    const existingData = sire.age_stats.find(stat => stat.age === age);
    return existingData || {
      age,
      races: 0,
      wins: 0,
      places_2: 0,
      places_3: 0,
      win_rate: 0,
      place_rate: 0,
      quinella_rate: 0,
      win_payback: 0,
      place_payback: 0,
      avg_popularity: undefined,
      avg_rank: undefined,
      median_popularity: undefined,
      median_rank: undefined,
    };
  });

  // 馬体重別データ（全カテゴリを表示）
  const allWeightCategories = [
    '400kg以下',
    '401-420kg',
    '421-440kg',
    '441-460kg',
    '461-480kg',
    '481-500kg',
    '501-520kg',
    '521-540kg',
    '541kg以上'
  ];
  const horseWeightStatsData = allWeightCategories.map(category => {
    const existingData = sire.horse_weight_stats?.find(stat => stat.weight_category === category);
    return existingData || {
      weight_category: category,
      races: 0,
      wins: 0,
      places_2: 0,
      places_3: 0,
      win_rate: 0,
      place_rate: 0,
      quinella_rate: 0,
      win_payback: 0,
      place_payback: 0,
      avg_popularity: undefined,
      avg_rank: undefined,
      median_popularity: undefined,
      median_rank: undefined,
    };
  });

  // 性別データ（全性別を表示）
  const allGenders = ['牡馬', '牝馬', 'セン馬'];
  const genderStatsData = allGenders.map(gender => {
    const existingData = sire.gender_stats.find(stat => stat.name === gender);
    if (existingData) {
      return {
        name: existingData.name,
        races: existingData.races,
        wins: existingData.wins,
        places_2: existingData.places_2,
        places_3: existingData.places_3,
        win_rate: existingData.win_rate,
        place_rate: existingData.place_rate,
        quinella_rate: existingData.quinella_rate,
        win_payback: existingData.win_payback,
        place_payback: existingData.place_payback,
        avg_popularity: existingData.avg_popularity,
        avg_rank: existingData.avg_rank,
        median_popularity: existingData.median_popularity,
        median_rank: existingData.median_rank,
      };
    }
    return {
      name: gender,
      races: 0,
      wins: 0,
      places_2: 0,
      places_3: 0,
      win_rate: 0,
      place_rate: 0,
      quinella_rate: 0,
      win_payback: 0,
      place_payback: 0,
      avg_popularity: undefined,
      avg_rank: undefined,
      median_popularity: undefined,
      median_rank: undefined,
    };
  });

  // コース別成績：実在するコースページだけにリンクする（内回り・外回りはコース名の「内」「外」から解決）
  const courseTableData = sire.course_stats
    .map((stat: any) => ({
      ...stat,
      link: resolveCourseUrl(stat),
    }));

  // 競馬場別にグループ化（HeaderMenuの順序に合わせる）
  const racecourseOrder = [
    { ja: '札幌競馬場', en: 'sapporo' },
    { ja: '函館競馬場', en: 'hakodate' },
    { ja: '福島競馬場', en: 'fukushima' },
    { ja: '新潟競馬場', en: 'niigata' },
    { ja: '東京競馬場', en: 'tokyo' },
    { ja: '中山競馬場', en: 'nakayama' },
    { ja: '中京競馬場', en: 'chukyo' },
    { ja: '京都競馬場', en: 'kyoto' },
    { ja: '阪神競馬場', en: 'hanshin' },
    { ja: '小倉競馬場', en: 'kokura' },
  ];

  const coursesByRacecourse = racecourseOrder.map(racecourse => {
    const courses = courseTableData
      .filter(c => c.racecourse_en === racecourse.en)
      .sort((a, b) => {
        // 芝を先に、ダートを後に
        if (a.surface_en !== b.surface_en) {
          return a.surface_en === 'turf' ? -1 : 1;
        }
        // 同じ芝質内では距離順
        return a.distance - b.distance;
      });

    return {
      racecourse_ja: racecourse.ja,
      racecourse_en: racecourse.en,
      courses: courses,
    };
  }).filter(group => group.courses.length > 0); // コースがある競馬場のみ

  // 競馬場別サマリーデータをracecourse_statsから取得（全競馬場を表示）
  // GCSから右回り・左回り・中央・ローカルの集計行も取得
  const rightTurnData = sire.racecourse_stats.find(r => r.racecourse_en === 'right_turn');
  const leftTurnData = sire.racecourse_stats.find(r => r.racecourse_en === 'left_turn');
  const centralData = sire.racecourse_stats.find(r => r.racecourse_en === 'central');
  const localData = sire.racecourse_stats.find(r => r.racecourse_en === 'local');

  const racecourseSummaryData = racecourseOrder
    .map(racecourseItem => {
      const racecourse = sire.racecourse_stats.find(r => r.racecourse_en === racecourseItem.en);
      // 競馬場名から「競馬場」をカット
      const displayName = racecourseItem.ja.replace('競馬場', '');

      if (!racecourse) {
        // データがない場合は0で埋める
        return {
          name: displayName,
          racecourse_ja: racecourseItem.ja,
          racecourse_en: racecourseItem.en,
          races: 0,
          wins: 0,
          places_2: 0,
          places_3: 0,
          win_rate: 0,
          quinella_rate: 0,
          place_rate: 0,
          win_payback: 0,
          place_payback: 0,
          avg_popularity: undefined,
          avg_rank: undefined,
          median_popularity: undefined,
          median_rank: undefined,
        };
      }
      return {
        name: displayName,
        racecourse_ja: racecourse.racecourse_ja,
        racecourse_en: racecourse.racecourse_en,
        races: racecourse.races,
        wins: racecourse.wins,
        places_2: racecourse.places_2,
        places_3: racecourse.places_3,
        win_rate: racecourse.win_rate,
        quinella_rate: racecourse.quinella_rate,
        place_rate: racecourse.place_rate,
        win_payback: racecourse.win_payback,
        place_payback: racecourse.place_payback,
        avg_popularity: racecourse.avg_popularity,
        avg_rank: racecourse.avg_rank,
        median_popularity: racecourse.median_popularity,
        median_rank: racecourse.median_rank,
      };
    });

  // 競馬場データの最後に右回り・左回り・中央・ローカルを追加（GCSから取得）
  const racecourseSummaryDataWithTotals = [
    ...racecourseSummaryData,
    ...(rightTurnData ? [rightTurnData] : []),
    ...(leftTurnData ? [leftTurnData] : []),
    ...(centralData ? [centralData] : []),
    ...(localData ? [localData] : [])
  ];

  // ===== データQ&A 回答生成 =====
  const formatSireCourseName = (c: { racecourse: string; surface_en: string; distance: number; variant?: string }) => {
    const rc = c.racecourse.replace('競馬場', '');
    const surf = c.surface_en === 'turf' ? '芝' : c.surface_en === 'dirt' ? 'ダート' : '障害';
    const variant = c.variant === 'inner' || c.variant === '内' ? '内回り' : c.variant === 'outer' || c.variant === '外' ? '外回り' : '';
    return `${rc}${surf}${c.distance}m${variant}`;
  };
  const stripBoldSire = (text: string) => text.replace(/\*\*([^*]+)\*\*/g, '$1');

  // 得意な競馬場 / 苦手な競馬場
  const sireRacecourseQualified = (sire.racecourse_stats ?? [])
    .filter((r: any) => r.name !== '中央' && r.name !== 'ローカル' && r.races >= 20);
  const sireGoodRacecourseAnswer = (() => {
    if (sireRacecourseQualified.length === 0) return '対象となる競馬場が存在しません。\n※直近3年間で20走以上を対象としています。';
    const rcName = (r: any) => r.name.endsWith('競馬場') ? r.name : `${r.name}競馬場`;
    const byWin = [...sireRacecourseQualified].sort((a: any, b: any) => b.win_rate - a.win_rate).slice(0, 3)
      .map((r: any) => `${rcName(r)}（**${r.win_rate.toFixed(1)}%**）`).join('、');
    const byPlace = [...sireRacecourseQualified].sort((a: any, b: any) => b.place_rate - a.place_rate).slice(0, 3)
      .map((r: any) => `${rcName(r)}（**${r.place_rate.toFixed(1)}%**）`).join('、');
    return [
      byWin ? `勝率が高い競馬場TOP3は${byWin}です。` : '',
      byPlace ? `複勝率が高い競馬場TOP3は${byPlace}です。` : '',
      '※直近3年間で20走以上を対象としています。',
    ].filter(Boolean).join('\n');
  })();
  const sireBadRacecourseAnswer = (() => {
    if (sireRacecourseQualified.length === 0) return '対象となる競馬場が存在しません。\n※直近3年間で20走以上を対象としています。';
    const rcName = (r: any) => r.name.endsWith('競馬場') ? r.name : `${r.name}競馬場`;
    const byWin = [...sireRacecourseQualified].sort((a: any, b: any) => a.win_rate - b.win_rate).slice(0, 3)
      .map((r: any) => `${rcName(r)}（**${r.win_rate.toFixed(1)}%**）`).join('、');
    const byPlace = [...sireRacecourseQualified].sort((a: any, b: any) => a.place_rate - b.place_rate).slice(0, 3)
      .map((r: any) => `${rcName(r)}（**${r.place_rate.toFixed(1)}%**）`).join('、');
    return [
      byWin ? `勝率が低い競馬場TOP3は${byWin}です。` : '',
      byPlace ? `複勝率が低い競馬場TOP3は${byPlace}です。` : '',
      '※直近3年間で20走以上を対象としています。',
    ].filter(Boolean).join('\n');
  })();

  // 得意なコース / 苦手なコース
  const sireCourseQualified = (sire.course_stats ?? []).filter((c: any) => c.races >= 10 && c.surface_en !== 'obstacle');
  const sireGoodCourseAnswer = (() => {
    if (sireCourseQualified.length === 0) return '対象となるコースが存在しません。\n※直近3年間で10走以上を対象としています。';
    const byWin = [...sireCourseQualified].sort((a: any, b: any) => b.win_rate - a.win_rate).slice(0, 3)
      .map((c: any) => `${formatSireCourseName(c)}（**${c.win_rate.toFixed(1)}%**）`).join('、');
    const byPlace = [...sireCourseQualified].sort((a: any, b: any) => b.place_rate - a.place_rate).slice(0, 3)
      .map((c: any) => `${formatSireCourseName(c)}（**${c.place_rate.toFixed(1)}%**）`).join('、');
    return [
      byWin ? `勝率が高いコースTOP3は${byWin}です。` : '',
      byPlace ? `複勝率が高いコースTOP3は${byPlace}です。` : '',
      '※直近3年間で10走以上を対象としています。',
    ].filter(Boolean).join('\n');
  })();
  const sireBadCourseAnswer = (() => {
    if (sireCourseQualified.length === 0) return '対象となるコースが存在しません。\n※直近3年間で10走以上を対象としています。';
    const byWin = [...sireCourseQualified].sort((a: any, b: any) => a.win_rate - b.win_rate).slice(0, 3)
      .map((c: any) => `${formatSireCourseName(c)}（**${c.win_rate.toFixed(1)}%**）`).join('、');
    const byPlace = [...sireCourseQualified].sort((a: any, b: any) => a.place_rate - b.place_rate).slice(0, 3)
      .map((c: any) => `${formatSireCourseName(c)}（**${c.place_rate.toFixed(1)}%**）`).join('、');
    return [
      byWin ? `勝率が低いコースTOP3は${byWin}です。` : '',
      byPlace ? `複勝率が低いコースTOP3は${byPlace}です。` : '',
      '※直近3年間で10走以上を対象としています。',
    ].filter(Boolean).join('\n');
  })();

  // 芝とダートどちらが得意？
  const sireTurfStat = sire.surface_stats.find((s: any) => s.surface === '芝');
  const sireDirtStat = sire.surface_stats.find((s: any) => s.surface === 'ダート');
  const sireSurfaceFaqAnswer = (() => {
    if (!sireTurfStat && !sireDirtStat) return '対象となるデータが存在しません。';
    if (!sireTurfStat) return `ダートの成績のみあります。ダートの複勝率は**${sireDirtStat!.place_rate.toFixed(1)}%**です。`;
    if (!sireDirtStat) return `芝の成績のみあります。芝の複勝率は**${sireTurfStat.place_rate.toFixed(1)}%**です。`;
    const detail = `芝の複勝率は**${sireTurfStat.place_rate.toFixed(1)}%**、ダートは**${sireDirtStat.place_rate.toFixed(1)}%**です。`;
    // 結論は「特徴」の判定（characteristics の位置。複勝率の差が5ポイント以上＝得意、2ポイント以上＝やや得意）に揃える
    const conclusion = [
      '芝の方が得意な傾向があります。',
      'やや芝の方が得意な傾向があります。',
      '芝とダートで差はありません。',
      'ややダートの方が得意な傾向があります。',
      'ダートの方が得意な傾向があります。',
    ][Math.min(5, Math.max(1, Math.round(surfaceTrendPosition) || 3)) - 1];
    return `${conclusion}\n${detail}`;
  })();

  // 得意な距離は？
  const sireDistanceCategoryFullName = (cat: string) =>
    cat === '短〜マ' ? '短距離〜マイル' : cat === '中〜長' ? '中距離〜長距離' : cat;
  const sireDistanceFaqAnswer = (() => {
    const groups = mergedDistanceStats as any[];
    if (groups.length === 0) return '対象となるデータが存在しません。';
    const detail = groups.map(g => `${sireDistanceCategoryFullName(g.category)}の複勝率は**${g.place_rate.toFixed(1)}%**`).join('、');
    // 結論は「特徴」の判定（5ポイント以上＝得意、2ポイント以上＝やや得意）に揃える。片方の距離帯しか無いときは結論を出さない
    const conclusion = groups.length < 2 ? '' : [
      '短距離〜マイルが得意な傾向があります。',
      'やや短距離〜マイルが得意な傾向があります。',
      '距離帯で差はありません。',
      'やや中距離〜長距離が得意な傾向があります。',
      '中距離〜長距離が得意な傾向があります。',
    ][Math.min(5, Math.max(1, Math.round(distanceTrendPosition) || 3)) - 1];
    return [conclusion, `${detail}です。`].filter(Boolean).join('\n');
  })();

  // 馬場適性（芝・ダート両方）
  const sireTrackConditionFaqAnswer = buildSireConditionAnswer(turfConditionTrend, dirtConditionTrend);

  // 検索意図に合わせた追加項目（gcs/v2/generate_extras.py）：基本情報・代表産駒・芝ダート別の距離帯・馬齢別
  const sireProfile: SireProfile | null = (sire as any).profile ?? null;
  const notableProgeny: NotableHorse[] = (sire as any).notable_progeny ?? [];
  const distanceSurface: { turf?: any[]; dirt?: any[] } = (sire as any).distance_surface_stats ?? {};
  const growthRates: GrowthRate[] = (sire as any).growth_rates ?? [];
  const growthTrend: GrowthTrend | null = (sire as any).growth_trend ?? null;
  const genderTrend: GenderTrend | null = (sire as any).gender_trend ?? null;
  const sexBands: { male?: { turf?: any[]; dirt?: any[] }; female?: { turf?: any[]; dirt?: any[] } } | undefined = (sire as any).distance_surface_sex_stats;
  const distanceChange: any[] = (sire as any).distance_change_stats ?? [];
  const crops: CropStat[] = (sire as any).crop_stats ?? [];
  const cropTotal = cropTotals(crops);
  const sireGraded = gradedTotals(sire.class_stats as any);
  const sireThisYear = thisYearOf(sire.yearly_leading as any);
  const sireBandAnswer = buildSireBandAnswer(sire.name, distanceSurface.turf, distanceSurface.dirt);
  const sireGrowthAnswer = buildSireGrowthAnswer(sire.name, growthRates, growthTrend);
  const sireFemaleAnswer = buildSireFemaleAnswer(sire.name, sexBands, genderTrend);
  const sireChangeAnswer = buildDistanceChangeAnswer(sire.name, distanceChange);
  const sireCropAnswer = buildCropAnswer(sire.name, crops);
  const sireProgenyAnswer = buildProgenyAnswer(sire.name, notableProgeny);
  const sireDamSireAnswer = buildDamSireAnswer(sire.name, sire.dam_sire_stats as any, sire.total_stats?.place_rate);
  const turfBandRows: ConditionRow[] = (distanceSurface.turf ?? []).map((r: any) => ({ ...r, label: r.category }));
  const dirtBandRows: ConditionRow[] = (distanceSurface.dirt ?? []).map((r: any) => ({ ...r, label: r.category }));
  const hasBandRows = turfBandRows.length > 0 || dirtBandRows.length > 0;

  // FAQ構造化データ
  const faqSireJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      { question: `${sire.name}産駒の得意な競馬場は？`, answer: sireGoodRacecourseAnswer },
      { question: `${sire.name}産駒の得意なコースは？`, answer: sireGoodCourseAnswer },
      { question: `${sire.name}産駒は芝とダートどちらが得意？`, answer: sireSurfaceFaqAnswer },
      { question: `${sire.name}産駒の得意な距離は？`, answer: sireDistanceFaqAnswer },
      ...(sireBandAnswer ? [{ question: `${sire.name}産駒の芝・ダートそれぞれの得意距離は？`, answer: sireBandAnswer }] : []),
      { question: `${sire.name}産駒の馬場適性は？`, answer: sireTrackConditionFaqAnswer },
      ...(sireGrowthAnswer ? [{ question: `${sire.name}産駒は早熟？晩成？`, answer: sireGrowthAnswer }] : []),
      ...(sireFemaleAnswer ? [{ question: `${sire.name}産駒の牝馬の特徴は？`, answer: sireFemaleAnswer }] : []),
      ...(sireChangeAnswer ? [{ question: `${sire.name}産駒は距離短縮と延長どちらが得意？`, answer: sireChangeAnswer }] : []),
      ...(sireCropAnswer ? [{ question: `${sire.name}産駒の勝ち上がり率は？`, answer: sireCropAnswer }] : []),
      ...(sireDamSireAnswer ? [{ question: `${sire.name}産駒と相性の良い母父は？`, answer: sireDamSireAnswer }] : []),
      ...(sireProgenyAnswer ? [{ question: `${sire.name}の代表産駒は？`, answer: sireProgenyAnswer }] : []),
      { question: `${sire.name}産駒の苦手な競馬場は？`, answer: sireBadRacecourseAnswer },
      { question: `${sire.name}産駒の苦手なコースは？`, answer: sireBadCourseAnswer },
    ].map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: stripBoldSire(answer) },
    })),
  };

  // ナビゲーションアイテム
  const navigationItems = [
    { id: 'profile-section', label: '基本情報' },
    { id: 'summary-section', label: 'データ概要' },
    { id: 'leading', label: '年度別' },
    { id: 'progeny-section', label: '代表産駒' },
    { id: 'characteristics', label: '特徴' },
    { id: 'highlights-section', label: '注目ポイント' },
    { id: 'class-stats', label: 'クラス別' },
    { id: 'running-style-stats', label: '脚質別' },
    { id: 'gate-stats', label: '枠順別' },
    { id: 'distance-stats', label: '距離別' },
    { id: 'distance-surface-stats', label: '芝・ダート別の距離' },
    { id: 'gender-stats', label: '性別' },
    { id: 'age-stats', label: '馬齢別' },
    { id: 'horse-weight-stats', label: '馬体重別' },
    { id: 'surface-stats', label: '芝・ダート別' },
    { id: 'surface-change-stats', label: '芝・ダート変わり' },
    { id: 'track-condition-stats', label: '重馬場・馬場状態別' },
    { id: 'racecourse-stats', label: '競馬場別' },
    { id: 'course-stats', label: 'コース別' },
    { id: 'dam-sire-stats', label: '母父別' },
    { id: 'faq-section', label: 'データQ&A' },
  ];

  // 構造化データ - WebPage（データ更新日を dateModified で明示）
  const webPageJsonLd = buildWebPageJsonLd({
    url: `https://www.keibadata.com/sires/${id}`,
    name: `${sire.name}産駒の成績データ`,
    description: `${sire.name}産駒の直近3年間の成績を、コース・距離・馬場状態・馬齢・母父別などで集計したデータページ`,
    dateModified: jaDateToIso(sire.last_updated),
  });

  // 構造化データ - BreadcrumbList
  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'ホーム', item: 'https://www.keibadata.com' },
      { '@type': 'ListItem', position: 2, name: '種牡馬一覧', item: 'https://www.keibadata.com/sires' },
      { '@type': 'ListItem', position: 3, name: sire.name, item: `https://www.keibadata.com/sires/${id}` },
    ],
  };

  // ===== 表示（リデザイン v6。見本 docs/redesign/src/pages/sire.mjs と同じ並び・同じ整形） =====
  const periodText = periodFromDataPeriod(sire.data_period) ?? '直近3年間分';
  const dateIso = jaDateToIso(sire.last_updated);
  const n: string = sire.name;
  const W = `${n}産駒`;
  // 対象レース数が少ないページは傾向判定・特徴・注目ポイント・データQ&Aを出さない（現行どおり）
  const enoughRaces = hasEnoughRaces(sire.total_races);

  // 判定（1〜5）と表示名
  const clampPos = (v: number) => Math.min(5, Math.max(1, Math.round(v) || 3));
  const surfacePos = clampPos(surfaceTrendPosition);
  const distancePos = clampPos(distanceTrendPosition);
  const turfPos = clampPos(turfConditionTrendPosition);
  const dirtPos = clampPos(dirtConditionTrendPosition);
  const surfaceTrendText = ['芝が得意', 'やや芝が得意', '差分なし', 'ややダートが得意', 'ダートが得意'][surfacePos - 1];
  const distanceTrendText = ['短距離が得意', 'やや短距離が得意', '差分なし', 'やや長距離が得意', '長距離が得意'][distancePos - 1];
  const CT = ['良馬場が得意', 'やや良馬場が得意', '差分なし', 'やや重馬場が得意', '重馬場が得意'];
  // 良・道悪のどちらかが20戦未満（片方しか出走が無い場合を含む）のときは判定しない（目盛りは中央のまま。理由はデータ概要と Q&A に書く）。
  // ページ上部の傾向一覧と「特徴」で同じ表示名を使う
  const condText = (t: typeof turfConditionTrend) => (!t || t.unjudged ? '判定なし' : CT[t.pos - 1]);
  const turfCondText = condText(turfConditionTrend);
  const dirtCondText = condText(dirtConditionTrend);
  // 判定なしのときは目盛りをどこも点灯させない（0＝該当なし）
  const condSeg = (t: typeof turfConditionTrend) => (!t || t.unjudged ? 0 : t.pos);
  const turfSeg = condSeg(turfConditionTrend);
  const dirtSeg = condSeg(dirtConditionTrend);

  // 良馬場と道悪（稍重〜不良）
  const condOf = (merged: any[]) => {
    const good = merged.find((d) => d.condition_label === '良') ?? ZERO;
    const bad = merged.find((d) => d.condition_label === '稍〜不') ?? ZERO;
    return { good, bad };
  };
  const turfCond = condOf(mergedTurfConditionStats as any[]);
  const dirtCond = condOf(mergedDirtConditionStats as any[]);
  const md = (c: string) => (mergedDistanceStats as any[]).find((x) => x.category === c);
  const turf = sire.surface_stats.find((r: any) => r.surface === '芝');
  const dirt = sire.surface_stats.find((r: any) => r.surface === 'ダート');
  const ev = (pairs: [string, any][]): [string, number][] => pairs.filter(([, r]) => r && r.races > 0).map(([l, r]) => [`${l} 複勝率`, r.place_rate]);

  // データ概要（先頭に結論の1文。コース名・母父名は詳細ページへリンク）
  const summaryBlocks = buildSireSummaryBlocks(buildSireSummaryKeyed(sire as any));
  if (enoughRaces) {
    summaryBlocks.unshift({
      key: 'lead',
      text: buildSireLead({
        name: n,
        profile: sireProfile,
        surfaceTrendText,
        distanceTrendText,
        bestTurf: bestBand(distanceSurface.turf),
        bestDirt: bestBand(distanceSurface.dirt),
        progeny: notableProgeny,
        growth: growthTrend,
      }),
    });
  }
  const allCourses = sire.course_stats as CourseRow[];
  const summaryLinks: Partial<Record<string, NameLink[]>> = {
    racecourse: allCourses.map((c) => ({ name: c.name, href: resolveCourseUrl(c) ?? '' })).filter((l) => l.href),
    damSire: damSireStatsWithLinks.filter((d: any) => d.link).map((d: any) => ({ name: d.name, href: d.link })),
  };

  // 基本情報（父・母父は JRA-VAN の繁殖馬データ）
  const p: SireProfile = sireProfile ?? {};
  const hasProfileTiles = Boolean(p.father || p.damsire);
  const lineName = p.sire_line?.name ?? '';
  const tiles: [string, ReactNode, ReactNode?][] = [
    ['系統', lineName, ''],
    ['父', p.father ?? '', ''],
    ['母父', p.damsire ?? '', ''],
    ['生年', p.birth_year ? `${p.birth_year}年` : '', ''],
    ['生産地', p.birthplace ? `${p.birthplace}${p.imported ? '（輸入）' : ''}` : '', ''],
    ...(sireThisYear ? [[`${sireThisYear.year}年の勝利数`, <><Cnt v={sireThisYear.wins} />勝</>, sireThisYear.ranking > 0 ? `リーディング${sireThisYear.ranking}位` : ''] as [string, ReactNode, ReactNode]] : []),
    ['産駒の重賞勝ち', <><Cnt v={sireGraded.wins} />勝</>, `集計期間・G1 ${sireGraded.g1}勝`],
    ...(cropTotal ? [['勝ち上がり率', <><Cnt v={cropTotal.rate} dp={1} />%</>, cropTotal.allRate !== null ? `全出走馬 ${cropTotal.allRate.toFixed(1)}%` : ''] as [string, ReactNode, ReactNode]] : []),
  ];

  // 年度別（図は古い順、表は新しい順）
  const YEAR = dateIso ? Number(dateIso.slice(0, 4)) : currentYear;
  const years = [YEAR - 2, YEAR - 1, YEAR];
  const ystat = years.map((y) => ({ ...ZERO, ...(sire.yearly_stats.find((r: any) => r.year === y) ?? {}), year: y }));
  const leadYears = years.map((y) => sire.yearly_leading.find((r: any) => r.year === y) ?? { year: y, wins: 0, ranking: 0 });

  // 条件別の行（並び・件数は現行どおり）
  const classRows = ['G1', 'G2', 'G3', 'オープン', '3勝', '2勝', '1勝', '未勝利', '新馬'].map((c) =>
    R(sire.class_stats.find((x: any) => x.class_name === c), /^G\d$/.test(c) ? <GTag g={c} /> : c, c));
  const styleRows = fill(['escape', 'lead', 'pursue', 'close'], sire.running_style_stats, (r: any) => r.style, (k) => ({ escape: '逃げ', lead: '先行', pursue: '差し', close: '追込' } as Record<string, string>)[k]);
  const gRows = toGateRows(sire.gate_stats);
  const distRows = fill(['短距離', 'マイル', '中距離', '長距離'], sire.distance_stats, (r: any) => r.category);
  const band = (rows: any[] | undefined): Row[] => (rows ?? []).map((r) => R(r, <span className={cx('num')}>{r.category}</span>, r.category));
  const turfBand = band(distanceSurface.turf);
  const dirtBand = band(distanceSurface.dirt);
  const genderRows = fill(['牡馬', '牝馬', 'セン馬'], sire.gender_stats, (r: any) => r.name);
  const ageRows = fill(['2歳', '3歳', '4歳', '5歳', '6歳-'], sire.age_stats, (r: any) => r.age);
  const weightRows = fill(['400kg以下', '401-420kg', '421-440kg', '441-460kg', '461-480kg', '481-500kg', '501-520kg', '521-540kg', '541kg以上'], sire.horse_weight_stats ?? [], (r: any) => r.weight_category, (k) => k.replace(/kg/g, ''));
  // 条件別の「全体・芝・ダート」（generate_extras.py の split_stats）。全体は既存の行をそのまま使う
  type Split = { turf: Row[]; dirt: Row[] };
  const split = (sire as any).split_stats as Record<'all' | 'turf' | 'dirt', Record<string, any[]>> | undefined;
  const sfRows = (dim: string, order: string[], labelOf: (k: string) => ReactNode = (k) => k): Split | undefined => {
    if (!split) return undefined;
    const mk = (sf: 'turf' | 'dirt') => order.map((k) => R((split[sf]?.[dim] ?? []).find((r: any) => String(r.key) === k), labelOf(k), k));
    return { turf: mk('turf'), dirt: mk('dirt') };
  };
  const CLASS_ORDER = ['G1', 'G2', 'G3', 'オープン', '3勝', '2勝', '1勝', '未勝利', '新馬'];
  const classSplit = sfRows('class', CLASS_ORDER, (c) => (/^G\d$/.test(c) ? <GTag g={c} /> : c));
  const styleSplit = sfRows('running_style', ['escape', 'lead', 'pursue', 'close'], (k) => ({ escape: '逃げ', lead: '先行', pursue: '差し', close: '追込' } as Record<string, string>)[k]);
  const gateSplit: Split | undefined = split ? {
    turf: toGateRows((split.turf?.gate ?? []).map((r: any) => ({ ...r, gate: r.key }))),
    dirt: toGateRows((split.dirt?.gate ?? []).map((r: any) => ({ ...r, gate: r.key }))),
  } : undefined;
  const POP_ORDER = ['1番人気', '2番人気', '3番人気', '4番人気', '5番人気', '6〜9番人気', '10番人気以下'];
  const popRows = split ? fill(POP_ORDER, split.all?.popularity ?? [], (r: any) => r.key) : [];
  const popSplit = sfRows('popularity', POP_ORDER);
  const INT_ORDER = ['連闘・中1週', '中2〜3週', '中4〜8週', '中9週〜半年', '半年以上'];
  const intRows = split ? fill(INT_ORDER, split.all?.interval ?? [], (r: any) => r.key) : [];
  const intSplit = sfRows('interval', INT_ORDER);
  const genderSplit = sfRows('gender', ['牡馬', '牝馬', 'セン馬']);
  const ageSplit = sfRows('age', ['2歳', '3歳', '4歳', '5歳', '6歳-']);
  const WEIGHT_ORDER = ['400kg以下', '401-420kg', '421-440kg', '441-460kg', '461-480kg', '481-500kg', '501-520kg', '521-540kg', '541kg以上'];
  const weightSplit = sfRows('horse_weight', WEIGHT_ORDER, (k) => k.replace(/kg/g, ''));
  const changeSplit = sfRows('distance_change', ['距離短縮', '同距離', '距離延長']);
  const BAND_ORDER = ['〜1200m', '1300〜1400m', '1500〜1600m', '1700〜1800m', '1900〜2000m', '2100〜2400m', '2500m〜'];
  // 距離帯：出走のない距離帯は出さない（全体で出走のある距離帯だけを、芝・ダートでも同じ並びで出す）
  const bandKeys = split ? BAND_ORDER.filter((k) => (split.all?.distance_band ?? []).some((r: any) => r.key === k)) : [];
  const bandAll = split ? fill(bandKeys, split.all?.distance_band ?? [], (r: any) => r.key) : [];
  const bandSplit = sfRows('distance_band', bandKeys);
  const TRACK_ORDER = ['良', '稍重', '重', '不良'];
  const trackAll = split ? fill(TRACK_ORDER, split.all?.track_condition ?? [], (r: any) => r.key) : [];
  const trackSplit = sfRows('track_condition', TRACK_ORDER);
  const SF3: [string, string][] = [['芝', 'turf'], ['ダート', 'dirt'], ['障害', 'steeplechase']];
  const surfRows = SF3.map(([ja, en]) => R(sire.surface_stats.find((x: any) => x.surface === ja), <SfTag sf={sfKey(en)} />, ja));
  const sc = sire.surface_change_stats;
  const changeRows = sc ? [R(sc.turf_to_dirt, '芝→ダ'), R(sc.dirt_to_turf, 'ダ→芝')] : [];
  const COND: [string, string][] = [['good', '良'], ['yielding', '稍'], ['soft', '重'], ['heavy', '不']];
  const trackRows = SF3.flatMap(([ja, en]) =>
    COND.map(([c, cl]) =>
      R(sire.track_condition_stats.find((r: any) => r.surface === ja && r.condition === c), <><SfTag sf={sfKey(en)} /><span className={cx('tc')}>{cl}</span></>, `${ja === 'ダート' ? 'ダ' : ja === '障害' ? '障' : ja}・${cl}`)));
  const RCS: [string, string][] = [['sapporo', '札幌'], ['hakodate', '函館'], ['fukushima', '福島'], ['niigata', '新潟'], ['tokyo', '東京'], ['nakayama', '中山'], ['chukyo', '中京'], ['kyoto', '京都'], ['hanshin', '阪神'], ['kokura', '小倉']];
  const rcRows = RCS.map(([en, ja]) => R(sire.racecourse_stats.find((r: any) => r.racecourse_en === en), ja));
  // 右回り・左回りは JSON の集計行（right_turn・left_turn）を使わない：競馬場の区分が逆なので、コース別成績（平地）を足し直す（lib/entityExtras.ts の poolTurns）
  const turns = poolTurns(sire.course_stats as any);
  const rcSum = [
    ...([['右回り', turns.right], ['左回り', turns.left]] as [string, any][]).filter(([, r]) => r.races > 0).map(([name, r]) => R(r, <b>{name}</b>, name)),
    ...['central', 'local']
      .map((en) => sire.racecourse_stats.find((r: any) => r.racecourse_en === en))
      .filter(Boolean)
      .map((r: any) => R(r, <b>{r.name}</b>, r.name)),
  ];
  // 芝・ダート別の競馬場（コース別成績を競馬場ごとに足す。集計は変えない）。芝は洋芝（札幌・函館）とそれ以外の合計も出す
  const sfCourses = (sf: string, ens?: string[], not = false) =>
    (sire.course_stats as any[]).filter((c) => c.surface_en === sf && (!ens || ens.includes(c.racecourse_en) !== not));
  // 出走0の競馬場は率・回収率を「-」にする（走っていない競馬場を「複勝率0.0%」と読ませない）
  const NA = { win_rate: undefined, quinella_rate: undefined, place_rate: undefined, win_payback: undefined, place_payback: undefined } as any;
  const rcSurfRows = (sf: string) => RCS.map(([en, ja]) => {
    const st = poolCourseStats(sfCourses(sf, [en]));
    return R(st.races > 0 ? st : { ...st, ...NA }, ja);
  });
  const rcTurfRows = rcSurfRows('turf');
  const rcDirtRows = rcSurfRows('dirt');
  // 馬場ごとに、出走10回以上の競馬場が2つ以上あるときだけ表を出す（数戦だけの競馬場が並ぶ表を作らない。10回は牡馬・牝馬別の距離の図と同じ下限）
  const rcOk = (rows: Row[]) => rows.filter((r) => r.races >= 10).length >= 2;
  const hasRcTurf = rcOk(rcTurfRows);
  const hasRcDirt = rcOk(rcDirtRows);
  const anyRaces = (rows: Row[]) => rows.some((r) => r.races > 0);
  // 節を出さない場合：対象レース数が少ないページ（特徴を出さないページ）、どちらの馬場も上の条件に届かない種牡馬、
  // 片方の馬場にしか出走が無い種牡馬（すぐ上の「競馬場別」とほぼ同じ数字になるため）
  const showRcSurf = enoughRaces && (hasRcTurf || hasRcDirt) && anyRaces(rcTurfRows) && anyRaces(rcDirtRows);
  // 芝・ダートを比べる図は、両方の表を出すときだけ（片方が「-」だけの図にしない）。図が無いときは表の横棒で見せる
  const showRcFig = hasRcTurf && hasRcDirt;
  const rcExtra = showRcFig ? 'es-nol' : '';
  // 札幌・函館の芝は洋芝のみ。ほかの8場は野芝が基本（冬は洋芝を重ねる場もある）ので「洋芝以外」とは呼ばず「その他8場」とする
  const rcTurfSum = hasRcTurf
    ? [R(poolCourseStats(sfCourses('turf', YOSHIBA_VENUES_EN)), <b>洋芝</b>, '洋芝'), R(poolCourseStats(sfCourses('turf', YOSHIBA_VENUES_EN, true)), <b>その他8場</b>, 'その他8場')]
    : [];
  const rcSurfSub = showRcFig
    ? '芝とダートそれぞれの競馬場別。芝の表の最後に洋芝（札幌・函館）とその他8場の集計'
    : hasRcTurf
      ? '芝の競馬場別（ダートは出走が少ないため省略）。表の最後に洋芝（札幌・函館）とその他8場の集計'
      : 'ダートの競馬場別（芝は出走が少ないため省略）';
  const rcPoolHint = '※競馬場ごとにコース別成績を足した値。人気・着順の中央値は集計なし';
  // 母父別：勝利数の多い順（同数は出走数の多い順）に並べ直し、順位は1から振り直す（オーナー指示。元データは出走数順）
  const damRows: Row[] = [...damSireStatsWithLinks]
    .sort((x: any, y: any) => y.wins - x.wins || y.races - x.races)
    .map((r: any, i: number) => ({ ...R(r, <MaybeLink href={r.link}>{r.name}</MaybeLink>, r.name), rowKey: `${r.name}-${i}` }));
  const flat = (rows: Row[]) => rows.filter((r) => !/^障/.test(r.text)); // 「最も高い」の対象から障害を外す

  // 図（同じ JSON の数字だけを使う）
  const ds = distanceSurface;
  const bOf = (rows: any[] | undefined, c: string) => (rows ?? []).find((r) => r.category === c);
  const bands = [...new Set([...(ds.turf ?? []), ...(ds.dirt ?? [])].map((r: any) => r.category as string))];
  const figBands = (
    <Butterfly
      title="芝とダートの距離帯別 複勝率"
      label={`${W}の距離帯別の複勝率：${bands.map((c) => `${c} 芝${bOf(ds.turf, c) ? pct(bOf(ds.turf, c).place_rate) : 'なし'}・ダート${bOf(ds.dirt, c) ? pct(bOf(ds.dirt, c).place_rate) : 'なし'}`).join('、')}`}
      rows={bands.map((c) => ({ label: c, l: bOf(ds.turf, c)?.place_rate, ln: bOf(ds.turf, c)?.races, r: bOf(ds.dirt, c)?.place_rate, rn: bOf(ds.dirt, c)?.races }))}
      foot="棒が長いほど複勝率が高い距離帯。太字は芝とダートで高い方です"
    />
  );
  const cg = (c: { good: any; bad: any }) => [{ label: '良', v: c.good.place_rate, n: c.good.races }, { label: '稍重〜不良', v: c.bad.place_rate, n: c.bad.races }];
  const figTrack = (
    <CondBars
      title="良馬場と道悪（稍重〜不良）の複勝率"
      label={`${W}の複勝率：芝 良${pct(turfCond.good.place_rate)}・稍重〜不良${pct(turfCond.bad.place_rate)}、ダート 良${pct(dirtCond.good.place_rate)}・稍重〜不良${pct(dirtCond.bad.place_rate)}`}
      groups={[{ sf: 'turf', cls: 'tf', rows: cg(turfCond) }, { sf: 'dirt', cls: 'dt', rows: cg(dirtCond) }]}
    />
  );
  // 芝とダートの競馬場別（出走10回未満の競馬場は棒を出さない。牡馬・牝馬別の距離の図と同じ下限）
  const rc10 = (r: Row) => (r.races >= 10 ? r : undefined);
  const figRcSurf = (
    <Butterfly
      title="芝とダートの競馬場別 複勝率"
      mid="競馬場"
      label={`${W}の競馬場別の複勝率：${RCS.map(([, ja], i) => `${ja} 芝${rc10(rcTurfRows[i]) ? pct(rcTurfRows[i].place_rate) : 'なし'}・ダート${rc10(rcDirtRows[i]) ? pct(rcDirtRows[i].place_rate) : 'なし'}`).join('、')}`}
      rows={RCS.map(([, ja], i) => ({ label: ja, l: rc10(rcTurfRows[i])?.place_rate, ln: rc10(rcTurfRows[i])?.races, r: rc10(rcDirtRows[i])?.place_rate, rn: rc10(rcDirtRows[i])?.races }))}
      foot={[...rcTurfRows, ...rcDirtRows].some((r) => r.races < 10) ? '出走10回未満の競馬場は「-」。太字は芝とダートで高い方です' : '太字は芝とダートで高い方です'}
    />
  );
  const gr = growthRates;
  const figGrowth = gr.length >= 2 ? (
    <LineChart
      title="成長曲線（馬齢別の複勝率）"
      x={gr.map((r) => [r.age, `${int(r.races)}戦`] as [string, string])}
      label={`${W}の馬齢別の複勝率（全出走馬との比較）：${gr.map((r) => `${r.age} ${pct(r.place_rate)}（全出走馬${pct(r.all_place_rate)}）`).join('、')}`}
      series={[{ name: W, cls: 'g', values: gr.map((r) => r.place_rate) }, { name: '全出走馬', cls: 's', values: gr.map((r) => r.all_place_rate) }]}
    />
  ) : null;

  // 牡馬・牝馬別の距離帯（出走10回未満の距離帯は棒を出さない）
  const sexOk = (r: any) => (r && r.races >= 10 ? r : undefined);
  const sexFig = (label: string, g?: { turf?: any[]; dirt?: any[] }) => {
    const cats = [...new Set([...(g?.turf ?? []), ...(g?.dirt ?? [])].map((r: any) => r.category as string))];
    if (cats.length === 0) return null;
    const t = (c: string) => sexOk(bOf(g?.turf, c));
    const d = (c: string) => sexOk(bOf(g?.dirt, c));
    return (
      <Butterfly
        title={`${label}の距離帯別 複勝率`}
        label={`${W}（${label}）の距離帯別の複勝率：${cats.map((c) => `${c} 芝${t(c) ? pct(t(c).place_rate) : 'なし'}・ダート${d(c) ? pct(d(c).place_rate) : 'なし'}`).join('、')}`}
        rows={cats.map((c) => ({ label: c, l: t(c)?.place_rate, ln: t(c)?.races, r: d(c)?.place_rate, rn: d(c)?.races }))}
        foot="出走10回未満の距離帯は「-」"
      />
    );
  };
  const sexLine = (label: string, g?: { turf?: any[]; dirt?: any[] }) => {
    const parts = [bestBand(g?.turf, 30), bestBand(g?.dirt, 30)]
      .map((b, i) => (b ? `${i === 0 ? '芝' : 'ダート'}は**${b.category}**（複勝率${b.place_rate.toFixed(1)}%）` : null))
      .filter(Boolean);
    return parts.length ? [`${label}の成績が最も良い距離帯は、${parts.join('、')}です。`, '※距離帯ごとに出走30回以上が対象'] : [];
  };
  const sexFigs = ([['male', '牡馬', sexBands?.male], ['female', '牝馬', sexBands?.female]] as [string, string, any][])
    .map(([key, label, g]) => [key, sexFig(label, g), sexLine(label, g)] as [string, ReactNode, string[]])
    .filter(([, fig]) => fig);
  const hasSexBands = sexFigs.length > 0;
  // 牡馬・牝馬別の距離：全体・芝・ダートで切り替え、牡馬（左）と牝馬（右）を比べる図（出走10回未満の距離帯は「-」）
  const SEX_SIDES: [BfSide, BfSide] = [{ label: '牡馬', short: '牡', cls: 'ml' }, { label: '牝馬', short: '牝', cls: 'fm' }];
  const sexFigOf = (sf: 'all' | 'turf' | 'dirt') => {
    const m = split?.[sf]?.distance_band_male ?? [], f = split?.[sf]?.distance_band_female ?? [];
    const k = (rows: any[], c: string) => sexOk(rows.find((r: any) => r.key === c));
    const cats = BAND_ORDER.filter((c) => k(m, c) || k(f, c));
    if (cats.length === 0) return null;
    const sfName = sf === 'all' ? '' : sf === 'turf' ? '芝・' : 'ダート・';
    return (
      <Butterfly
        title={`${sfName}牡馬と牝馬の距離帯別 複勝率`}
        sides={SEX_SIDES}
        label={`${W}の${sfName}距離帯別の複勝率：${cats.map((c) => `${c} 牡馬${k(m, c) ? pct(k(m, c).place_rate) : 'なし'}・牝馬${k(f, c) ? pct(k(f, c).place_rate) : 'なし'}`).join('、')}`}
        rows={cats.map((c) => ({ label: c, l: k(m, c)?.place_rate, ln: k(m, c)?.races, r: k(f, c)?.place_rate, rn: k(f, c)?.races }))}
        foot="出走10回未満の距離帯は「-」。太字は牡馬と牝馬で高い方です"
      />
    );
  };
  const sexPanels = ([['all', '全体'], ['turf', '芝'], ['dirt', 'ダート']] as ['all' | 'turf' | 'dirt', string][])
    .map(([key, label]) => ({ key, label, node: sexFigOf(key) }))
    .filter((p) => p.node) as SwPanel[];
  // 前走からの距離変更
  const changeRows2 = fill(['距離短縮', '同距離', '距離延長'], distanceChange, (r: any) => r.category);

  // データQ&A
  const faqItems = [
    { q: `${n}産駒の得意な競馬場は？`, a: sireGoodRacecourseAnswer },
    { q: `${n}産駒の得意なコースは？`, a: sireGoodCourseAnswer },
    { q: `${n}産駒は芝とダートどちらが得意？`, a: sireSurfaceFaqAnswer, lead: true },
    { q: `${n}産駒の得意な距離は？`, a: sireDistanceFaqAnswer, lead: true },
    ...(sireBandAnswer ? [{ q: `${n}産駒の芝・ダートそれぞれの得意距離は？`, a: sireBandAnswer }] : []),
    { q: `${n}産駒の馬場適性は？`, a: sireTrackConditionFaqAnswer, lead: true },
    ...(sireGrowthAnswer ? [{ q: `${n}産駒は早熟？晩成？`, a: sireGrowthAnswer, lead: true }] : []),
    ...(sireFemaleAnswer ? [{ q: `${n}産駒の牝馬の特徴は？`, a: sireFemaleAnswer }] : []),
    ...(sireChangeAnswer ? [{ q: `${n}産駒は距離短縮と延長どちらが得意？`, a: sireChangeAnswer }] : []),
    ...(sireCropAnswer ? [{ q: `${n}産駒の勝ち上がり率は？`, a: sireCropAnswer }] : []),
    ...(sireDamSireAnswer ? [{ q: `${n}産駒と相性の良い母父は？`, a: sireDamSireAnswer, links: summaryLinks.damSire }] : []),
    ...(sireProgenyAnswer ? [{ q: `${n}の代表産駒は？`, a: sireProgenyAnswer }] : []),
    { q: `${n}産駒の苦手な競馬場は？`, a: sireBadRacecourseAnswer },
    { q: `${n}産駒の苦手なコースは？`, a: sireBadCourseAnswer },
  ];
  const lines = (text: string | null) => (text ?? '').split('\n');

  // 節：見出しの横に「全体・芝・ダート」の切り替え、板の中に3枚（選んでいないものは CSS で隠す）
  type SwPanel = { key: 'all' | 'turf' | 'dirt'; label: string; node: ReactNode };
  const hasRaces = (rs: Row[]) => rs.some((r) => (r.races ?? 0) > 0);
  // 競馬場別が切り替えになり、芝の表に洋芝の集計行が付くか（補足文をこれに合わせる）
  const rcTurfSwitch = enoughRaces && hasRaces(rcTurfRows) && hasRaces(rcDirtRows) && rcTurfSum.length > 0;
  const swSec = (id: string, title: string, sub: string, panels: SwPanel[], before: ReactNode = null) => (
    <Sec id={id} head={<Head title={title} sub={sub || undefined} aside={<SfSwitch sectionId={id} items={panels.map(({ key, label }) => ({ key, label }))} label={`${title}の馬場`} />} />}>
      <Pn>
        {before}
        {panels.map((p) => <div key={p.key} className={cx('sfp', p.key)}>{p.node}</div>)}
      </Pn>
    </Sec>
  );
  // 節：条件別（補足文「出走30以上で…」は板の外、見出しの下）
  const cond = (
    id: string, title: string, rows: Row[], opt: Partial<StatsProps> & { keyLabel: string },
    { sub = '', note = true, markRows = null, before = null, own = false, sf, sfOpt }: { sub?: string; note?: boolean; markRows?: Row[] | null; before?: ReactNode; own?: boolean; sf?: Split; sfOpt?: { turf?: Partial<StatsProps>; dirt?: Partial<StatsProps> } } = {},
  ) => {
    // 芝・ダートの切り替え：その馬場の出走が無い札は出さない
    const panels = sf ? [
      { key: 'all' as const, label: '全体', node: <Stats rows={rows} {...opt} /> },
      ...(hasRaces(sf.turf) ? [{ key: 'turf' as const, label: '芝', node: <Stats rows={sf.turf} {...opt} {...sfOpt?.turf} /> }] : []),
      ...(hasRaces(sf.dirt) ? [{ key: 'dirt' as const, label: 'ダート', node: <Stats rows={sf.dirt} {...opt} {...sfOpt?.dirt} /> }] : []),
    ] : [];
    // 芝・ダートの両方に出走があるときだけ切り替えにする（片方だけなら「全体」とほぼ同じ表になるため）
    return panels.length === 3 ? swSec(id, title, sub, panels, before) : (
      <Sec id={id} head={<Head title={title} sub={sub || undefined} />}>
        <Pn>{before}<Stats rows={rows} {...opt} /></Pn>
      </Sec>
    );
  };

  // ページ内の移動（データがない節・対象レース数が少ないページで出さない節は外す）
  const highlightPool = allCourses.filter((c) => c.races >= 10);
  const hasHighlights = highlightPool.length > 0;
  const hasBands = turfBand.length > 0 || dirtBand.length > 0;
  const thinHidden = new Set(['characteristics', 'highlights-section', 'faq-section']);
  // 今週の出走馬・直近の成績（10分ごとに読み直す）
  const rides = await getRides('sire', Number(id));
  const weekDays = byDay(rides.week);
  const navItems = [
    ...(weekDays.length ? [['week-rides', '今週の出走']] : []), ...(rides.recent.length ? [['recent-rides', '直近の成績']] : []), ['leading', '年度別'],
    ['characteristics', '特徴'], ['class-stats', 'クラス別'], ...(popRows.length ? [['popularity-stats', '人気別']] : []), ['running-style-stats', '脚質別'], ['gate-stats', '枠順別'],
    ['distance-stats', '距離別'], ...(sexPanels.length > 0 ? [['distance-sex-stats', '牡牝距離']] : []),
    ...(distanceChange.length ? [['distance-change-stats', '短縮・延長']] : []), ...(intRows.length ? [['interval-stats', '出走間隔']] : []), ['gender-stats', '性別'], ['age-stats', '馬齢別'], ['horse-weight-stats', '馬体重別'],
    ['surface-stats', '芝・ダート'], ...(changeRows.length ? [['surface-change-stats', '芝ダ変わり']] : []), ['track-condition-stats', '馬場状態'], ['racecourse-stats', '競馬場別'],
    ['course-stats', 'コース別'], ['dam-sire-stats', '母父別'], ...(crops.length ? [['crop-section', '勝ち上がり']] : []), ...(notableProgeny.length ? [['progeny-section', '代表産駒']] : []),
  ].filter(([id]) => enoughRaces || !thinHidden.has(id)).map(([id, label]) => ({ id, label }));

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageJsonLd) }} />
      <EntityRoot>
        <PageNav items={navItems} className="es-n11" />
        <Hero
          crumb={{ label: '種牡馬一覧', href: '/sires' }}
          name={n}
          h1={W}
          h1s="の特徴・傾向"
          lead={null}
          kpi={[]}
          races={sire.total_races}
          period={periodText}
          updated={sire.last_updated}
          iso={dateIso}
          kpiTable
          verdictTitle={`${W}の傾向`}
          verdict={null}
        />
        {!enoughRaces && <ThinNote totalRaces={sire.total_races} minRaces={MIN_RACES_FOR_TRENDS} hiddenItems="「特徴」" />}
        {weekDays.length > 0 && (
          <Sec id="week-rides" head={<Head title="今週の出走馬" sub="今週出走する産駒。枠順・人気・着順は確定すると入ります" />}>
            <RideDays days={weekDays} label="今週の出走馬" who="sire" />
          </Sec>
        )}
        <Ad unit="dataTop" />
        {rides.recent.length > 0 && (
          <Sec id="recent-rides" head={<Head title="直近の成績" sub={`産駒の出走を新しい順に${rides.recent.length}件`} />}>
            <RecentRuns runs={rides.recent} label="直近の成績" who="sire" />
          </Sec>
        )}

        <Sec id="leading" head={<Head title="年度別" />}>
          <YearCharts lead={leadYears} ystat={ystat} />
        </Sec>
        {enoughRaces && (
          <Sec id="characteristics" head={<Head title="特徴" sub="数値は複勝率" />}>
            <TrendRows
              note={growthTrend && genderTrend ? '※成長曲線は、2歳戦の偏り（成績上位の種牡馬ほど2歳の数値が高く出る）を補正し、全体の成績水準が近い種牡馬と比べて判定' : undefined}
              items={([
                { label: '得意なコース傾向', pos: surfacePos, result: surfaceTrendText, scale: ['芝が得意', '差分なし', 'ダートが得意'], ev: ev([['芝', turf], ['ダート', dirt]]) },
                { label: '得意な距離傾向', pos: distancePos, result: distanceTrendText, scale: ['短距離が得意', '差分なし', '長距離が得意'], ev: ev([['短距離〜マイル', md('短〜マ')], ['中距離〜長距離', md('中〜長')]]) },
                { label: '得意な馬場傾向 - 芝', pos: turfSeg, result: turfCondText, scale: ['良馬場が得意', '差分なし', '重馬場が得意'], ev: ev([['良', turfCond.good], ['稍重〜不良', turfCond.bad]]) },
                { label: '得意な馬場傾向 - ダート', pos: dirtSeg, result: dirtCondText, scale: ['良馬場が得意', '差分なし', '重馬場が得意'], ev: ev([['良', dirtCond.good], ['稍重〜不良', dirtCond.bad]]) },
                // 2列で並ぶので、成長と性別は両方そろうときだけ出す（片方だけだと段がずれる）
                ...(growthTrend && genderTrend ? [
                  {
                    label: '成長曲線', pos: growthTrend.pos, result: growthTrend.label, scale: ['早熟', '標準', '晩成'] as [string, string, string],
                    ev: [['2歳 複勝率', growthTrend.place_rate_2], ['4歳以上 複勝率', growthTrend.place_rate_4]] as [string, number][],
                    facts: (
                      <p className={cx('fx')}>
                        <span>全出走馬の2歳 <b className={cx('num')}>{pct(growthTrend.all_place_rate_2)}</b></span>
                        <span>4歳以上 <b className={cx('num')}>{pct(growthTrend.all_place_rate_4)}</b></span>
                      </p>
                    ),
                  },
                  {
                    label: '牡馬・牝馬の傾向', pos: genderTrend.pos, result: genderTrend.label, scale: ['牡馬が優勢', '差分なし', '牝馬が優勢'] as [string, string, string],
                    ev: [['牡馬 複勝率', genderTrend.male_place_rate], ['牝馬 複勝率', genderTrend.female_place_rate]] as [string, number][],
                    facts: (
                      <p className={cx('fx')}>
                        <span>全出走馬の牡馬 <b className={cx('num')}>{pct(genderTrend.all_male_place_rate)}</b></span>
                        <span>牝馬 <b className={cx('num')}>{pct(genderTrend.all_female_place_rate)}</b></span>
                      </p>
                    ),
                  },
                ] : []),
              ] as MeterItem[]).map((m): TrendItem => ({ label: m.label.replace(/^得意な/, '').replace(/傾向/, '').replace(/の$/, ''), result: m.result, pos: m.pos, ev: m.ev.map(([l, v, r]) => [l.replace(/ 複勝率$/, ''), v, r] as [string, number | undefined, boolean?]) }))}
            />
          </Sec>
        )}
        {cond('class-stats', 'クラス別', classRows, { keyLabel: 'クラス' }, { sf: classSplit })}
        {popRows.length > 0 && cond('popularity-stats', '人気別', popRows, { keyLabel: '人気' }, { sf: popSplit })}
        {cond('running-style-stats', '脚質別', styleRows, { keyLabel: '脚質', hint: <DefLink anchor="running-style" /> }, { sf: styleSplit })}
        {cond('gate-stats', '枠順別', gRows, { keyLabel: '枠番' }, { sf: gateSplit })}
        {bandAll.length > 0
          ? cond('distance-stats', '距離別', bandAll, { keyLabel: '距離' }, { sub: '全体は平地（芝・ダート）', sf: bandSplit })
          : cond('distance-stats', '距離別', distRows, { keyLabel: '距離', hint: <DefLink anchor="distance" /> })}
        {sexPanels.length === 3
          ? swSec('distance-sex-stats', '牡馬・牝馬別の距離', '牡馬はセン馬を含む', sexPanels)
          : sexPanels.length > 0 && (
              <Sec id="distance-sex-stats" head={<Head title="牡馬・牝馬別の距離" sub="牡馬はセン馬を含む" />}>
                <Pn>{(sexPanels.find((p) => p.key === 'all') ?? sexPanels[0]).node}</Pn>
              </Sec>
            )}
        {changeRows2.length > 0 && cond('distance-change-stats', '距離短縮・延長別', changeRows2, { keyLabel: '前走比' }, { sub: '前走（平地）からの距離の変化', sf: changeSplit })}
        {intRows.length > 0 && cond('interval-stats', '出走間隔別', intRows, { keyLabel: '間隔' }, { sub: '前走からの間隔', sf: intSplit })}
        <Ad unit="dataMid" />
        {cond('gender-stats', '性別', genderRows, { keyLabel: '性別' }, { sf: genderSplit })}
        {cond('age-stats', '馬齢別', ageRows, { keyLabel: '馬齢' }, { before: figGrowth, sf: ageSplit })}
        {cond('horse-weight-stats', '馬体重別', weightRows, { keyLabel: '馬体重' }, { sf: weightSplit })}
        {cond('surface-stats', '芝・ダート・障害別', surfRows, { keyLabel: '馬場' }, { markRows: flat(surfRows) })}
        {changeRows.length > 0 && cond('surface-change-stats', '芝・ダート変わり', changeRows, { keyLabel: '区分', hint: <>※芝→ダ：芝デビュー後、初めてダートに挑戦した際の成績<br />※ダ→芝：ダートデビュー後、初めて芝に挑戦した際の成績</> }, { note: false })}
        {trackAll.length > 0
          ? cond('track-condition-stats', '馬場状態別', trackAll, { keyLabel: '馬場状態' }, { sf: trackSplit })
          : cond('track-condition-stats', '馬場状態別', trackRows, { keyLabel: '馬場状態' }, { own: true, markRows: flat(trackRows), before: figTrack })}
        {cond('racecourse-stats', '競馬場別', rcRows, { keyLabel: '競馬場', summaryRows: rcSum, hint: '※右回り・左回りは平地のみ（新潟の直線芝1000mを除く）。人気・着順の中央値は集計なし' }, {
          sub: rcTurfSwitch ? '表の最後に、全体は右回り・左回り・中央・ローカル、芝は洋芝（札幌・函館）とその他8場の集計' : '表の最後に、右回り・左回り・中央・ローカルの集計',
          sf: enoughRaces ? { turf: rcTurfRows, dirt: rcDirtRows } : undefined,
          sfOpt: { turf: { summaryRows: rcTurfSum, hint: rcPoolHint }, dirt: { summaryRows: [], hint: rcPoolHint } },
        })}
        <Sec id="course-stats" head={<Head title="コース別" sub="競馬場をタップすると、コースごとの13項目を表示" />}>
          <CourseAcc courses={allCourses} urlOf={(c) => resolveCourseUrl(c)} labelOf={(c) => courseLabel(c)} />
        </Sec>
        <Sec id="dam-sire-stats" head={<Head title="母父別" sub="勝利数順" />}>
          <Pn><Stats rows={damRows} keyLabel="母父" rank initial={10} bar="wins" barLabel="勝利数" hint="最大50件まで表示" shrink /></Pn>
        </Sec>
        {crops.length > 0 && (
          <Sec id="crop-section" head={<Head title="世代別の勝ち上がり率" sub="JRAで出走した産駒のうち、JRAで1勝以上した割合" />}>
            <HorseList
              label={`${W}の世代別の勝ち上がり率`}
              className="es-cr tbx"
              initial={crops.length}
              note="途中＝3歳の年が終わっていない世代"
              cols={[{ label: '世代', m: 'm1' }, { label: '勝ち上がり率', m: 'm2', num: true }, { label: '全出走馬', m: 'm4', ml: '全体', num: true }, { label: '出走', m: 'm4', ml: '出走', num: true }, { label: '勝ち上がり', m: 'm4', ml: '勝ち上がり', num: true }, { label: '重賞勝ち馬', m: 'm4', ml: '重賞馬', num: true }]}
              rows={crops.map((c) => [
                <b key="c">{c.crop}年生{c.complete ? '' : <small className={cx('es-cp')}>途中</small>}</b>,
                pct(c.rate),
                c.all_rate === null ? '—' : pct(c.all_rate),
                `${int(c.starters)}頭`,
                `${int(c.winners)}頭`,
                `${int(c.graded_winners)}頭`,
              ])}
            />
          </Sec>
        )}
        {notableProgeny.length > 0 && (
          <Sec id="progeny-section" head={<Head title="代表産駒" sub="2019年以降に勝った産駒（G1・重賞の勝利数が多い順）" />}>
            <HorseList
              label={`${n}の代表産駒`}
              className="tbx"
              initial={10}
              note="成績は2019年以降のJRAのレース"
              cols={[{ label: '馬名', m: 'm1' }, { label: '性・生年', m: 'm1b' }, { label: '成績', m: 'm2', num: true }, { label: '主な勝ち鞍', m: 'm3' }, { label: '母父', m: 'm4', ml: '母父' }]}
              rows={notableProgeny.map((h: NotableHorse) => [<b key="n">{h.horse_name}</b>, `${h.sex}・${h.birth_year ? `${h.birth_year}年生` : ''}`, `${h.races}戦${h.wins}勝`, <Titles key="t" list={formatTitles(h.titles)} />, h.damsire ?? '—'])}
            />
          </Sec>
        )}
        <Ad unit="dataBottom" />
        <About period={periodFromDataPeriod(sire.data_period)} updated={sire.last_updated} />
      </EntityRoot>
    </>
  );
}
