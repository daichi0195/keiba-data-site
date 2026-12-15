import { Metadata } from 'next';
import AdSlot from '@/components/AdSlot';
import Link from '@/components/HardLink';
import { notFound } from 'next/navigation';
import { getCourseDataFromGCS } from '@/lib/getCourseDataFromGCS';
import { ALL_COURSES, getCourseUrl } from '@/lib/courses';
import { ALL_JOCKEYS } from '@/lib/jockeys';
import { ALL_SIRES } from '@/lib/sires';
import { ALL_TRAINERS } from '@/lib/trainers';
import DataSourceNote from '@/components/DataSourceNote';
import { hasEnoughRaces, THIN_PAGE_ROBOTS, MIN_RACES_FOR_TRENDS } from '@/lib/dataPageRules';
import { buildCourseSummaryBlocks } from '@/lib/dataPageText';
import { getDataUpdatedAt, formatJaDate, toIsoDate, buildWebPageJsonLd } from '@/lib/dataDate';
import { evaluateHighlights } from '@/lib/courseHighlights';
import { courseDescription } from '@/lib/metaDescriptions';
import {
  buildCourseOverview, buildCourseLeadText, buildCourseShapeAnswer, buildBadGateAnswer, buildClassTimeAnswer, buildCourseDistanceChangeAnswer,
  buildGradedWinnersAnswer, buildHorseWeightAnswer, buildRunningStyleWinText, buildTrackConditionAnswer, formatRaceTime, jaYmd, mergeGradedRaces,
  type ClassTime, type CourseProfile, type DistanceChangeRow, type FastestTime, type FinishStats, type GradedWinner, type TrackConditionRow,
} from '@/lib/courseOverview';
import { buildAimAnswer, pickAim, type AimRow } from '@/lib/entityExtras';
import s from '@/components/v6/course/course.module.css';
import CourseChips from '@/components/v6/course/CourseChips';
import { CourseMotion } from '@/components/v6/course/motion';
import { Cond, Faq, Head, ListTable, Meter, More, Nb, Ranking, RichText, type CondRow, type NameLink } from '@/components/v6/course/parts';

// ISR: 週1回（604800秒）再生成
export const revalidate = 604800;

// 定義済みコース以外のURLは404を返す（ソフト404の防止）
export const dynamicParams = false;

// generateStaticParams: 全137コース（芝・ダート・障害含む、内外回り含む）を事前生成
export async function generateStaticParams() {
  return ALL_COURSES.map(course => ({
    racecourse: course.racecourse,
    surface: course.surface,
    distance: course.variant
      ? `${course.distance}-${course.variant}`
      : String(course.distance)
  }));
}

// モックデータ
const mockData = {
  nakayama: {
    dirt: {
      '1800': {
        course_info: {
          racecourse: '中山競馬場',
          racecourse_en: 'nakayama',
          surface: 'ダート',
          surface_en: 'dirt',
          distance: 1800,
          total_races: 245,
          summary: '武豊騎手が勝率31.3%でトップ。キングカメハメハ産駒が勝率34.4%で好走。フェブラリーステークスの舞台。',
          characteristics: {
            running_style: 4,
            volatility: 2,
            gate_position: 4,
            trifecta_avg_payback_rank: 8,
            trifecta_median_payback: 3850,
            trifecta_all_median_payback: 3200,
            total_courses: 64
          },
          buying_points: {
            jockey: {
              strong: [
                { name: '武豊', record: '75-58-42', win_rate: '31.3%', place_rate: '61.2%', win_payback: '115%', place_payback: '108%' },
                { name: '岡部幸雄', record: '68-55-39', win_rate: '28.5%', place_rate: '59.8%', win_payback: '112%', place_payback: '106%' }
              ],
              upset: [
                { name: '川田将雅', record: '25-20-15', win_rate: '8.5%', place_rate: '9.8%', win_payback: '25%', place_payback: '28%' },
                { name: '池添謙一', record: '22-18-12', win_rate: '7.2%', place_rate: '8.6%', win_payback: '28%', place_payback: '29%' }
              ],
              weak: [
                { name: '横山典弘', record: '22-18-15', win_rate: '12.3%', place_rate: '35.5%', win_payback: '85%', place_payback: '92%' },
                { name: '藤岡佑介', record: '28-22-18', win_rate: '14.1%', place_rate: '38.2%', win_payback: '88%', place_payback: '95%' }
              ]
            },
            pedigree: {
              sire: {
                strong: [
                  { name: 'キングカメハメハ', record: '89-68-51', win_rate: '34.4%', place_rate: '62.3%', win_payback: '118%', place_payback: '110%' },
                  { name: 'ディープインパクト', record: '76-61-47', win_rate: '29.8%', place_rate: '58.9%', win_payback: '114%', place_payback: '107%' }
                ],
                weak: [
                  { name: 'サンデーサイレンス', record: '31-24-19', win_rate: '15.2%', place_rate: '40.1%', win_payback: '86%', place_payback: '93%' },
                  { name: 'ハーツクライ', record: '35-28-22', win_rate: '16.7%', place_rate: '42.5%', win_payback: '89%', place_payback: '94%' }
                ]
              },
              dam_sire: {
                strong: [],
                weak: []
              }
            },
            trainer: {
              strong: [
                { name: '国枝栄', record: '72-57-43', win_rate: '32.1%', place_rate: '60.5%', win_payback: '116%', place_payback: '109%' },
                { name: '音無秀孝', record: '68-54-41', win_rate: '29.5%', place_rate: '57.8%', win_payback: '113%', place_payback: '105%' }
              ],
              weak: [
                { name: '高橋亮', record: '20-16-12', win_rate: '11.8%', place_rate: '34.2%', win_payback: '84%', place_payback: '91%' },
                { name: '藤岡健一', record: '25-20-15', win_rate: '13.4%', place_rate: '37.1%', win_payback: '87%', place_payback: '93%' }
              ]
            }
          }
        },
        popularity_stats: {
          fav1:      { races: 240, wins: 86, places_2: 62, places_3: 38, win_rate: 35.8, quinella_rate: 61.7, place_rate: 77.5, win_payback: 82,  place_payback: 88 },
          fav2:      { races: 240, wins: 58, places_2: 60, places_3: 46, win_rate: 24.2, quinella_rate: 49.2, place_rate: 68.3, win_payback: 90,  place_payback: 92 },
          fav3:      { races: 240, wins: 37, places_2: 48, places_3: 52, win_rate: 15.4, quinella_rate: 35.8, place_rate: 57.5, win_payback: 94,  place_payback: 96 },
          fav4:      { races: 240, wins: 25, places_2: 36, places_3: 45, win_rate: 10.4, quinella_rate: 25.4, place_rate: 44.2, win_payback: 96,  place_payback: 98 },
          fav5:      { races: 240, wins: 18, places_2: 28, places_3: 36, win_rate: 7.5,  quinella_rate: 19.2, place_rate: 34.2, win_payback: 98,  place_payback: 100 },
          fav6to9:   { races: 480, wins: 28, places_2: 52, places_3: 74, win_rate: 5.8,  quinella_rate: 16.7, place_rate: 32.1, win_payback: 102, place_payback: 104 },
          fav10plus: { races: 360, wins: 12, places_2: 24, places_3: 42, win_rate: 3.3,  quinella_rate: 10.0, place_rate: 21.7, win_payback: 108, place_payback: 110 },
        },        
        gate_stats: [
          {
            gate: 1,
            color: '#FFFFFF',
            races: 245,
            wins: 28,
            places_2: 30,
            places_3: 32,
            win_rate: 11.4,
            place_rate: 32.2, quinella_rate: 23.7,
            win_payback: 85,
            place_payback: 92
          },
          {
            gate: 2,
            color: '#222222',
            races: 245,
            wins: 32,
            places_2: 28,
            places_3: 30,
            win_rate: 13.1,
            place_rate: 32.7, quinella_rate: 24.5,
            win_payback: 95,
            place_payback: 88
          },
          {
            gate: 3,
            color: '#C62927',
            races: 245,
            wins: 35,
            places_2: 31,
            places_3: 28,
            win_rate: 14.3,
            place_rate: 33.5, quinella_rate: 26.9,
            win_payback: 102,
            place_payback: 95
          },
          {
            gate: 4,
            color: '#2573CD',
            races: 245,
            wins: 30,
            places_2: 33,
            places_3: 29,
            win_rate: 12.2,
            place_rate: 32.7, quinella_rate: 25.7,
            win_payback: 88,
            place_payback: 90
          },
          {
            gate: 5,
            color: '#E4CA3C',
            races: 245,
            wins: 29,
            places_2: 32,
            places_3: 31,
            win_rate: 11.8,
            place_rate: 32.7, quinella_rate: 24.9,
            win_payback: 83,
            place_payback: 89
          },
          {
            gate: 6,
            color: '#58AF4A',
            races: 245,
            wins: 31,
            places_2: 29,
            places_3: 30,
            win_rate: 12.7,
            place_rate: 32.7, quinella_rate: 24.5,
            win_payback: 91,
            place_payback: 87
          },
          {
            gate: 7,
            color: '#FAA727',
            races: 245,
            wins: 33,
            places_2: 30,
            places_3: 28,
            win_rate: 13.5,
            place_rate: 32.2, quinella_rate: 25.7,
            win_payback: 98,
            place_payback: 93
          },
          {
            gate: 8,
            color: '#DC6179',
            races: 245,
            wins: 27,
            places_2: 32,
            places_3: 37,
            win_rate: 11.0,
            place_rate: 33.9, quinella_rate: 24.1,
            win_payback: 80,
            place_payback: 94
          },
        ],
        running_style_stats: [
          {
            style: 'escape',
            style_label: '逃げ',
            races: 180,
            wins: 38,
            places_2: 32,
            places_3: 28,
            win_rate: 21.1,
            place_rate: 54.4, quinella_rate: 38.9,
            win_payback: 95,
            place_payback: 88
          },
          {
            style: 'lead',
            style_label: '先行',
            races: 320,
            wins: 72,
            places_2: 65,
            places_3: 58,
            win_rate: 22.5,
            place_rate: 60.9, quinella_rate: 42.8,
            win_payback: 102,
            place_payback: 93
          },
          {
            style: 'pursue',
            style_label: '差し',
            races: 280,
            wins: 58,
            places_2: 62,
            places_3: 54,
            win_rate: 20.7,
            place_rate: 62.1, quinella_rate: 42.9,
            win_payback: 88,
            place_payback: 90
          },
          {
            style: 'close',
            style_label: '追込',
            races: 150,
            wins: 22,
            places_2: 26,
            places_3: 28,
            win_rate: 14.7,
            place_rate: 50.7, quinella_rate: 32.0,
            win_payback: 75,
            place_payback: 82
          },
        ],
        jockey_stats: [
          { rank: 1, name: '武豊', races: 48, wins: 15, places_2: 8, places_3: 6, win_rate: 31.3, place_rate: 60.4, quinella_rate: 47.9, win_payback: 95, place_payback: 88 },
          { rank: 2, name: '川田将雅', races: 42, wins: 13, places_2: 7, places_3: 5, win_rate: 31.0, place_rate: 59.5, quinella_rate: 47.6, win_payback: 92, place_payback: 85 },
          { rank: 3, name: 'ルメール', races: 35, wins: 12, places_2: 6, places_3: 4, win_rate: 34.3, place_rate: 62.9, quinella_rate: 51.4, win_payback: 105, place_payback: 95 },
          { rank: 4, name: '横山典弘', races: 52, wins: 11, places_2: 9, places_3: 7, win_rate: 21.2, place_rate: 51.9, quinella_rate: 38.5, win_payback: 78, place_payback: 82 },
          { rank: 5, name: '戸崎圭太', races: 45, wins: 10, places_2: 8, places_3: 6, win_rate: 22.2, place_rate: 53.3, quinella_rate: 40.0, win_payback: 85, place_payback: 86 },
          { rank: 6, name: '三浦皇成', races: 38, wins: 8, places_2: 6, places_3: 5, win_rate: 21.1, place_rate: 50.0, quinella_rate: 36.8, win_payback: 72, place_payback: 79 },
          { rank: 7, name: '福永祐一', races: 33, wins: 8, places_2: 5, places_3: 4, win_rate: 24.2, place_rate: 51.5, quinella_rate: 39.4, win_payback: 88, place_payback: 83 },
          { rank: 8, name: '田辺裕信', races: 41, wins: 7, places_2: 7, places_3: 6, win_rate: 17.1, place_rate: 48.8, quinella_rate: 34.1, win_payback: 65, place_payback: 75 },
          { rank: 9, name: '松山弘平', races: 29, wins: 7, places_2: 4, places_3: 3, win_rate: 24.1, place_rate: 48.3, quinella_rate: 37.9, win_payback: 82, place_payback: 78 },
          { rank: 10, name: '大野拓弥', races: 36, wins: 6, places_2: 5, places_3: 4, win_rate: 16.7, place_rate: 41.7, quinella_rate: 30.6, win_payback: 68, place_payback: 71 },
          { rank: 11, name: '岩田康誠', races: 34, wins: 6, places_2: 5, places_3: 3, win_rate: 17.6, place_rate: 41.2, quinella_rate: 32.4, win_payback: 70, place_payback: 73 },
          { rank: 12, name: '池添謙一', races: 31, wins: 5, places_2: 6, places_3: 4, win_rate: 16.1, place_rate: 48.4, quinella_rate: 35.5, win_payback: 75, place_payback: 80 },
          { rank: 13, name: '吉田隼人', races: 39, wins: 5, places_2: 5, places_3: 6, win_rate: 12.8, place_rate: 41.0, quinella_rate: 25.6, win_payback: 58, place_payback: 68 },
          { rank: 14, name: '丸山元気', races: 28, wins: 5, places_2: 4, places_3: 3, win_rate: 17.9, place_rate: 42.9, quinella_rate: 32.1, win_payback: 72, place_payback: 74 },
          { rank: 15, name: '石橋脩', races: 26, wins: 4, places_2: 5, places_3: 3, win_rate: 15.4, place_rate: 46.2, quinella_rate: 34.6, win_payback: 65, place_payback: 72 },
          { rank: 16, name: '丸田恭介', races: 32, wins: 4, places_2: 4, places_3: 5, win_rate: 12.5, place_rate: 40.6, quinella_rate: 25.0, win_payback: 55, place_payback: 66 },
          { rank: 17, name: '内田博幸', races: 35, wins: 4, places_2: 4, places_3: 4, win_rate: 11.4, place_rate: 34.3, quinella_rate: 22.9, win_payback: 52, place_payback: 63 },
          { rank: 18, name: '北村宏司', races: 24, wins: 4, places_2: 3, places_3: 3, win_rate: 16.7, place_rate: 41.7, quinella_rate: 29.2, win_payback: 68, place_payback: 70 },
          { rank: 19, name: '柴田善臣', races: 27, wins: 3, places_2: 5, places_3: 4, win_rate: 11.1, place_rate: 44.4, quinella_rate: 29.6, win_payback: 60, place_payback: 71 },
          { rank: 20, name: '津村明秀', races: 30, wins: 3, places_2: 4, places_3: 3, win_rate: 10.0, place_rate: 33.3, quinella_rate: 23.3, win_payback: 48, place_payback: 62 },
          { rank: 21, name: '柴田大知', races: 22, wins: 3, places_2: 3, places_3: 2, win_rate: 13.6, place_rate: 36.4, quinella_rate: 27.3, win_payback: 58, place_payback: 65 },
          { rank: 22, name: '蛯名正義', races: 25, wins: 3, places_2: 3, places_3: 3, win_rate: 12.0, place_rate: 36.0, quinella_rate: 24.0, win_payback: 55, place_payback: 64 },
          { rank: 23, name: '石川裕紀人', races: 28, wins: 3, places_2: 2, places_3: 4, win_rate: 10.7, place_rate: 32.1, quinella_rate: 17.9, win_payback: 50, place_payback: 60 },
          { rank: 24, name: '木幡巧也', races: 20, wins: 2, places_2: 4, places_3: 2, win_rate: 10.0, place_rate: 40.0, quinella_rate: 30.0, win_payback: 52, place_payback: 68 },
          { rank: 25, name: '野中悠太郎', races: 18, wins: 2, places_2: 3, places_3: 2, win_rate: 11.1, place_rate: 38.9, quinella_rate: 27.8, win_payback: 48, place_payback: 63 },
          { rank: 26, name: '武士沢友治', races: 23, wins: 2, places_2: 2, places_3: 3, win_rate: 8.7, place_rate: 30.4, quinella_rate: 17.4, win_payback: 42, place_payback: 58 },
        ],
        pedigree_stats: [
          { rank: 1, name: 'キングカメハメハ', races: 64, wins: 22, places_2: 12, places_3: 8, win_rate: 34.4, place_rate: 65.6, quinella_rate: 53.1, win_payback: 112, place_payback: 98 },
          { rank: 2, name: 'ディープインパクト', races: 58, wins: 18, places_2: 11, places_3: 7, win_rate: 31.0, place_rate: 62.1, quinella_rate: 50.0, win_payback: 105, place_payback: 95 },
          { rank: 3, name: 'ハーツクライ', races: 52, wins: 16, places_2: 10, places_3: 6, win_rate: 30.8, place_rate: 61.5, quinella_rate: 50.0, win_payback: 98, place_payback: 92 },
          { rank: 4, name: 'ステイゴールド', races: 48, wins: 14, places_2: 9, places_3: 7, win_rate: 29.2, place_rate: 62.5, quinella_rate: 47.9, win_payback: 95, place_payback: 88 },
          { rank: 5, name: 'オルフェーヴル', races: 45, wins: 13, places_2: 8, places_3: 6, win_rate: 28.9, place_rate: 60.0, quinella_rate: 46.7, win_payback: 92, place_payback: 86 },
          { rank: 6, name: 'ゴールドシップ', races: 42, wins: 11, places_2: 8, places_3: 6, win_rate: 26.2, place_rate: 59.5, quinella_rate: 45.2, win_payback: 88, place_payback: 84 },
          { rank: 7, name: 'ロードカナロア', races: 39, wins: 10, places_2: 7, places_3: 5, win_rate: 25.6, place_rate: 56.4, quinella_rate: 43.6, win_payback: 85, place_payback: 82 },
          { rank: 8, name: 'ダイワメジャー', races: 37, wins: 9, places_2: 7, places_3: 5, win_rate: 24.3, place_rate: 56.8, quinella_rate: 43.2, win_payback: 82, place_payback: 80 },
          { rank: 9, name: 'クロフネ', races: 35, wins: 8, places_2: 6, places_3: 5, win_rate: 22.9, place_rate: 54.3, quinella_rate: 40.0, win_payback: 78, place_payback: 76 },
          { rank: 10, name: 'マンハッタンカフェ', races: 33, wins: 7, places_2: 6, places_3: 4, win_rate: 21.2, place_rate: 51.5, quinella_rate: 39.4, win_payback: 75, place_payback: 74 },
          { rank: 11, name: 'スクリーンヒーロー', races: 31, wins: 6, places_2: 5, places_3: 4, win_rate: 19.4, place_rate: 48.4, quinella_rate: 35.5, win_payback: 72, place_payback: 71 },
          { rank: 12, name: 'ルーラーシップ', races: 29, wins: 6, places_2: 4, places_3: 4, win_rate: 20.7, place_rate: 48.3, quinella_rate: 34.5, win_payback: 70, place_payback: 69 },
          { rank: 13, name: 'エンパイアメーカー', races: 28, wins: 5, places_2: 5, places_3: 3, win_rate: 17.9, place_rate: 46.4, quinella_rate: 35.7, win_payback: 68, place_payback: 68 },
          { rank: 14, name: 'ネオユニヴァース', races: 26, wins: 5, places_2: 4, places_3: 3, win_rate: 19.2, place_rate: 46.2, quinella_rate: 34.6, win_payback: 65, place_payback: 66 },
          { rank: 15, name: 'ゼンノロブロイ', races: 25, wins: 4, places_2: 4, places_3: 3, win_rate: 16.0, place_rate: 44.0, quinella_rate: 32.0, win_payback: 62, place_payback: 64 },
        ],
        dam_sire_stats: [
          { rank: 1,  name: 'サンデーサイレンス', races: 62, wins: 18, places_2: 12, places_3: 9, win_rate: 29.0, quinella_rate: 48.4, place_rate: 62.9, win_payback: 102, place_payback: 95 },
          { rank: 2,  name: 'キングカメハメハ', races: 58, wins: 15, places_2: 10, places_3: 8, win_rate: 25.9, quinella_rate: 43.1, place_rate: 56.9, win_payback: 97, place_payback: 91 },
          { rank: 3,  name: 'クロフネ', races: 55, wins: 13, places_2: 9, places_3: 7, win_rate: 23.6, quinella_rate: 40.0, place_rate: 52.7, win_payback: 95, place_payback: 90 },
          { rank: 4,  name: 'マンハッタンカフェ', races: 50, wins: 12, places_2: 8, places_3: 6, win_rate: 24.0, quinella_rate: 40.0, place_rate: 52.0, win_payback: 94, place_payback: 88 },
          { rank: 5,  name: 'フレンチデピュティ', races: 49, wins: 11, places_2: 8, places_3: 5, win_rate: 22.4, quinella_rate: 38.8, place_rate: 49.0, win_payback: 92, place_payback: 86 },
          { rank: 6,  name: 'ダイワメジャー', races: 47, wins: 10, places_2: 8, places_3: 5, win_rate: 21.3, quinella_rate: 38.3, place_rate: 48.9, win_payback: 90, place_payback: 85 },
          { rank: 7,  name: 'ゼンノロブロイ', races: 45, wins: 10, places_2: 7, places_3: 5, win_rate: 22.2, quinella_rate: 37.8, place_rate: 48.9, win_payback: 93, place_payback: 87 },
          { rank: 8,  name: 'ネオユニヴァース', races: 43, wins: 9, places_2: 7, places_3: 5, win_rate: 20.9, quinella_rate: 37.2, place_rate: 48.8, win_payback: 91, place_payback: 86 },
          { rank: 9,  name: 'スペシャルウィーク', races: 41, wins: 9, places_2: 6, places_3: 4, win_rate: 22.0, quinella_rate: 36.6, place_rate: 46.3, win_payback: 90, place_payback: 84 },
          { rank: 10, name: 'ハーツクライ', races: 40, wins: 8, places_2: 6, places_3: 4, win_rate: 20.0, quinella_rate: 35.0, place_rate: 45.0, win_payback: 88, place_payback: 83 },
          { rank: 11, name: 'ブライアンズタイム', races: 39, wins: 8, places_2: 6, places_3: 4, win_rate: 20.5, quinella_rate: 35.9, place_rate: 46.1, win_payback: 86, place_payback: 82 },
          { rank: 12, name: 'シンボリクリスエス', races: 38, wins: 7, places_2: 5, places_3: 4, win_rate: 18.4, quinella_rate: 31.6, place_rate: 42.1, win_payback: 85, place_payback: 80 },
          { rank: 13, name: 'マーベラスサンデー', races: 36, wins: 7, places_2: 5, places_3: 4, win_rate: 19.4, quinella_rate: 33.3, place_rate: 44.4, win_payback: 84, place_payback: 80 },
          { rank: 14, name: 'アグネスタキオン', races: 35, wins: 6, places_2: 5, places_3: 3, win_rate: 17.1, quinella_rate: 31.4, place_rate: 40.0, win_payback: 82, place_payback: 78 },
          { rank: 15, name: 'タニノギムレット', races: 34, wins: 6, places_2: 5, places_3: 3, win_rate: 17.6, quinella_rate: 32.3, place_rate: 41.1, win_payback: 83, place_payback: 79 },
          { rank: 16, name: 'ステイゴールド', races: 33, wins: 6, places_2: 4, places_3: 3, win_rate: 18.2, quinella_rate: 30.3, place_rate: 39.4, win_payback: 81, place_payback: 77 },
          { rank: 17, name: 'マツリダゴッホ', races: 32, wins: 5, places_2: 4, places_3: 3, win_rate: 15.6, quinella_rate: 28.1, place_rate: 37.5, win_payback: 80, place_payback: 76 },
          { rank: 18, name: 'ゴールドアリュール', races: 31, wins: 5, places_2: 4, places_3: 3, win_rate: 16.1, quinella_rate: 29.0, place_rate: 38.7, win_payback: 79, place_payback: 75 },
          { rank: 19, name: 'フジキセキ', races: 30, wins: 5, places_2: 4, places_3: 2, win_rate: 16.7, quinella_rate: 30.0, place_rate: 36.7, win_payback: 78, place_payback: 74 },
          { rank: 20, name: 'エルコンドルパサー', races: 29, wins: 4, places_2: 3, places_3: 2, win_rate: 13.8, quinella_rate: 24.1, place_rate: 31.0, win_payback: 77, place_payback: 73 },
        ],
        trainer_stats: [
          { rank: 1,  name: '矢作芳人', races: 60, wins: 15, places_2: 10, places_3: 8, win_rate: 25.0, quinella_rate: 41.7, place_rate: 55.0, win_payback: 98, place_payback: 92 },
          { rank: 2,  name: '国枝栄', races: 58, wins: 14, places_2: 9, places_3: 7, win_rate: 24.1, quinella_rate: 39.7, place_rate: 51.7, win_payback: 96, place_payback: 90 },
          { rank: 3,  name: '友道康夫', races: 56, wins: 13, places_2: 9, places_3: 6, win_rate: 23.2, quinella_rate: 39.3, place_rate: 50.0, win_payback: 95, place_payback: 89 },
          { rank: 4,  name: '堀宣行', races: 54, wins: 13, places_2: 8, places_3: 6, win_rate: 24.1, quinella_rate: 38.9, place_rate: 50.0, win_payback: 93, place_payback: 88 },
          { rank: 5,  name: '中内田充正', races: 52, wins: 12, places_2: 8, places_3: 6, win_rate: 23.1, quinella_rate: 38.5, place_rate: 50.0, win_payback: 92, place_payback: 87 },
          { rank: 6,  name: '安田隆行', races: 50, wins: 11, places_2: 8, places_3: 5, win_rate: 22.0, quinella_rate: 38.0, place_rate: 48.0, win_payback: 90, place_payback: 85 },
          { rank: 7,  name: '池江泰寿', races: 49, wins: 10, places_2: 7, places_3: 5, win_rate: 20.4, quinella_rate: 34.7, place_rate: 44.9, win_payback: 89, place_payback: 84 },
          { rank: 8,  name: '藤原英昭', races: 48, wins: 10, places_2: 7, places_3: 4, win_rate: 20.8, quinella_rate: 35.4, place_rate: 43.8, win_payback: 88, place_payback: 83 },
          { rank: 9,  name: '木村哲也', races: 47, wins: 9, places_2: 7, places_3: 4, win_rate: 19.1, quinella_rate: 34.0, place_rate: 42.6, win_payback: 87, place_payback: 82 },
          { rank: 10, name: '高野友和', races: 46, wins: 9, places_2: 7, places_3: 4, win_rate: 19.6, quinella_rate: 34.8, place_rate: 43.5, win_payback: 86, place_payback: 81 },
          { rank: 11, name: '斎藤誠', races: 45, wins: 8, places_2: 7, places_3: 4, win_rate: 17.8, quinella_rate: 33.3, place_rate: 42.2, win_payback: 85, place_payback: 80 },
          { rank: 12, name: '手塚貴久', races: 44, wins: 8, places_2: 6, places_3: 4, win_rate: 18.2, quinella_rate: 31.8, place_rate: 40.9, win_payback: 84, place_payback: 79 },
          { rank: 13, name: '田中博康', races: 43, wins: 7, places_2: 6, places_3: 4, win_rate: 16.3, quinella_rate: 30.2, place_rate: 39.5, win_payback: 83, place_payback: 78 },
          { rank: 14, name: '西村真幸', races: 42, wins: 7, places_2: 6, places_3: 3, win_rate: 16.7, quinella_rate: 31.0, place_rate: 38.1, win_payback: 82, place_payback: 77 },
          { rank: 15, name: '鹿戸雄一', races: 41, wins: 7, places_2: 5, places_3: 3, win_rate: 17.1, quinella_rate: 29.3, place_rate: 36.6, win_payback: 81, place_payback: 76 },
          { rank: 16, name: '中竹和也', races: 40, wins: 6, places_2: 5, places_3: 3, win_rate: 15.0, quinella_rate: 27.5, place_rate: 35.0, win_payback: 80, place_payback: 75 },
          { rank: 17, name: '奥村豊', races: 39, wins: 6, places_2: 5, places_3: 3, win_rate: 15.4, quinella_rate: 28.2, place_rate: 35.9, win_payback: 79, place_payback: 74 },
          { rank: 18, name: '松永幹夫', races: 38, wins: 6, places_2: 4, places_3: 3, win_rate: 15.8, quinella_rate: 26.3, place_rate: 34.2, win_payback: 78, place_payback: 73 },
          { rank: 19, name: '加藤征弘', races: 37, wins: 5, places_2: 4, places_3: 3, win_rate: 13.5, quinella_rate: 24.3, place_rate: 32.4, win_payback: 77, place_payback: 72 },
          { rank: 20, name: '松田国英', races: 36, wins: 5, places_2: 4, places_3: 2, win_rate: 13.9, quinella_rate: 25.0, place_rate: 30.6, win_payback: 76, place_payback: 71 },
        ],
        gender_stats: [],
        horse_weight_stats: []
      },
    },
  },
};

type Props = {
  params: Promise<{
    racecourse: string;
    surface: string;
    distance: string;
  }>;
};

const racecourseNames: Record<string, string> = {
  nakayama: '中山',
  tokyo: '東京',
  hanshin: '阪神',
  kyoto: '京都',
  kokura: '小倉',
  fukushima: '福島',
  niigata: '新潟',
  hakodate: '函館',
  sapporo: '札幌',
  chukyo: '中京',
};

const surfaceNames: Record<string, string> = {
  turf: '芝',
  dirt: 'ダート',
  steeplechase: '障害',
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const resolvedParams = await params;
  const racecourse = racecourseNames[resolvedParams.racecourse] || resolvedParams.racecourse;
  const surface = surfaceNames[resolvedParams.surface] || resolvedParams.surface;

  // 内回り・外回りの表示
  const distanceStr = resolvedParams.distance;
  let distanceDisplay = distanceStr;
  let trackVariant = '';

  if (distanceStr.includes('-inner')) {
    distanceDisplay = distanceStr.replace('-inner', '');
    trackVariant = '（内回り）';
  } else if (distanceStr.includes('-outer')) {
    distanceDisplay = distanceStr.replace('-outer', '');
    trackVariant = '（外回り）';
  }

  const courseLabel = `${racecourse}${surface}${distanceDisplay}m${trackVariant}`;
  // 検索語（「東京芝1600m 傾向」「〜 血統」「〜 騎手」）に合わせ、省略されても意味が通るよう重要語を前半に置く
  // 「他の人はこちらも検索」に多い「有利な枠」「平均タイム」も入れる（docs/seo/course_serp_2026-11.md）
  const title = `${courseLabel}の傾向と特徴｜有利な枠・脚質・血統・騎手・平均タイム【毎週更新】`;
  const url = `https://www.keibadata.com/courses/${resolvedParams.racecourse}/${resolvedParams.surface}/${resolvedParams.distance}`;

  // 対象レース数が少ないコースは検索エンジンにインデックスさせない
  let thin = false;
  let totalRaces = 0;
  let periodYears = 3;
  let courseData: any = null;
  try {
    const distanceParam = resolvedParams.distance.includes('-inner') || resolvedParams.distance.includes('-outer')
      ? resolvedParams.distance
      : parseInt(resolvedParams.distance);
    const gcsData = await getCourseDataFromGCS(resolvedParams.racecourse, resolvedParams.surface, distanceParam);
    courseData = gcsData;
    totalRaces = gcsData?.total_races ?? gcsData?.course_info?.total_races ?? 0;
    periodYears = gcsData?.period_years ?? 3;
    thin = !hasEnoughRaces(totalRaces);
  } catch {
    thin = true;
  }

  // 検索結果で他コースと見分けられるよう、このコース固有の数値を入れる
  const description = courseDescription(courseLabel, periodYears, courseData);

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

export default async function CoursePage({ params }: Props) {
  const resolvedParams = await params;

  // 競馬場名と路面名の取得
  const racecourseJa = racecourseNames[resolvedParams.racecourse] || resolvedParams.racecourse;
  const surfaceJa = surfaceNames[resolvedParams.surface] || resolvedParams.surface;

  // 内回り・外回りの判定
  const distanceStr = resolvedParams.distance;
  const distanceNum = parseInt(distanceStr.replace('-inner', '').replace('-outer', ''));
  const distanceDisplay = distanceStr.replace('-inner', '').replace('-outer', '');
  let trackVariant = '';
  let trackVariantLabel = '';
  if (distanceStr.includes('-inner')) {
    trackVariant = '（内回り）';
    trackVariantLabel = '（内回り）';
  }
  if (distanceStr.includes('-outer')) {
    trackVariant = '（外回り）';
    trackVariantLabel = '（外回り）';
  }

  // デフォルトデータ構造（GCSから取得できない場合のフォールバック）
  let data: any = {
    course_info: {
      racecourse: racecourseJa + '競馬場',
      racecourse_en: resolvedParams.racecourse,
      surface: surfaceJa,
      surface_en: resolvedParams.surface,
      distance: distanceNum,
      total_races: 0,
      characteristics: {
        volatility: 3,
        gate_position: 3,
        running_style_trend_position: 3,
        trifecta_avg_payback_rank: 0,
        trifecta_median_payback: 0,
        trifecta_all_median_payback: 0,
        total_courses: 0
      }
    },
    gate_stats: [],
    popularity_stats: {},
    jockey_stats: [],
    trainer_stats: [],
    pedigree_stats: [],
    dam_sire_stats: [],
    running_style_stats: [],
    running_style_trends: [],
    gender_stats: [],
    horse_weight_stats: []
  };

  // ===== GCSから全データを取得 =====
  // 検索意図に合わせた追加項目（gcs/v2/generate_extras.py）
  let courseProfile: CourseProfile | null = null;
  let finishStats: FinishStats | null = null;
  let gateStatsByCondition: { good?: any[]; bad?: any[] } | null = null;
  let classTimes: ClassTime[] = [];
  let fastestTime: FastestTime | null = null;
  let fastestSince = '2019-01-01';
  let trackCondRows: TrackConditionRow[] = [];
  let distChange: DistanceChangeRow[] = [];
  let gradedWinners: GradedWinner[] = [];

  try {
    // distanceが "-inner" または "-outer" を含む場合は文字列のまま、そうでない場合は数値化
    const distanceParam = resolvedParams.distance.includes('-inner') || resolvedParams.distance.includes('-outer')
      ? resolvedParams.distance
      : parseInt(resolvedParams.distance);

    const gcsData = await getCourseDataFromGCS(
      resolvedParams.racecourse,
      resolvedParams.surface,
      distanceParam
    );

    // GCSデータで完全上書き
    data.gate_stats = gcsData.gate_stats || [];
    data.popularity_stats = gcsData.popularity_stats || {};
    data.jockey_stats = gcsData.jockey_stats || [];
    data.trainer_stats = gcsData.trainer_stats || [];
    data.pedigree_stats = gcsData.pedigree_stats || [];
    data.dam_sire_stats = gcsData.dam_sire_stats || [];
    data.running_style_stats = gcsData.running_style_stats || [];
    data.running_style_trends = gcsData.running_style_trends || [];
    data.gender_stats = gcsData.gender_stats || [];
    data.horse_weight_stats = gcsData.horse_weight_stats || [];
    courseProfile = gcsData.course_profile ?? null;
    finishStats = gcsData.finish_stats ?? null;
    gateStatsByCondition = gcsData.gate_stats_by_condition ?? null;
    classTimes = gcsData.class_time_stats ?? [];
    fastestTime = gcsData.fastest_time ?? null;
    fastestSince = gcsData.fastest_time_since ?? fastestSince;
    trackCondRows = gcsData.track_condition_stats ?? [];
    distChange = gcsData.distance_change_stats ?? [];
    gradedWinners = gcsData.graded_winners ?? [];
    if (gcsData.characteristics) {
      if (!data.course_info) {
        data.course_info = {};
      }
      data.course_info.characteristics = gcsData.characteristics;

      // characteristics から ranking フィールドを抽出して course_info.ranking をセット
      if (gcsData.characteristics.trifecta_median_payback !== undefined) {
        data.course_info.ranking = {
          trifecta_avg_payback_rank: gcsData.characteristics.trifecta_avg_payback_rank,
          trifecta_median_payback: gcsData.characteristics.trifecta_median_payback,
          trifecta_all_median_payback: gcsData.characteristics.trifecta_all_median_payback,
          total_courses: gcsData.characteristics.total_courses,
          // trifecta_avg_payback は元のモックデータから保持
          trifecta_avg_payback: data.course_info.ranking?.trifecta_avg_payback || 0,
        };
      }
    }

    // GCSから計算済みの傾向データを取得
    if (gcsData.characteristics) {
      if (!data.course_info) {
        data.course_info = {};
      }
      if (!data.course_info.characteristics) {
        data.course_info.characteristics = {};
      }
      // gate_position と running_style_trend_position をGCSから取得
      if (gcsData.characteristics.gate_position !== undefined) {
        data.course_info.characteristics.gate_position = gcsData.characteristics.gate_position;
      }
      if (gcsData.characteristics.running_style_trend_position !== undefined) {
        data.course_info.characteristics.running_style_trend_position = gcsData.characteristics.running_style_trend_position;
      }
    }
    // Handle both root-level total_races and course_info.total_races
    if (gcsData.total_races) {
      if (!data.course_info) {
        data.course_info = {};
      }
      data.course_info.total_races = gcsData.total_races;
    } else if (gcsData.course_info?.total_races) {
      if (!data.course_info) {
        data.course_info = {};
      }
      data.course_info.total_races = gcsData.course_info.total_races;
    }
    // 集計期間（年）。レース数が少ないコースは生成時に延長されている
    data.period_years = gcsData.period_years;

  } catch (error) {
    console.error('❌ Failed to load data from GCS:', error);
    // データが取得できないコースは404（エラー内容を公開ページに出さない）
    notFound();
  }
  // ===== ここまで =====

  // データ更新日（週次パイプラインの更新日時）を基準に集計期間と最終更新日を決める
  const updatedAt = getDataUpdatedAt() ?? new Date();

  // 集計期間: 更新日の前日〜N年前（通常3年。レース数が少ないコースは生成時に5年・7年へ延長される）
  const periodYears: number = data.period_years ?? 3;
  const yesterday = new Date(updatedAt.getTime() - 86400000);
  const periodStart = new Date(yesterday);
  periodStart.setFullYear(periodStart.getFullYear() - periodYears);

  // 開始日は年月まで（数年前の日付が日単位で並ぶと、検索結果に古い日付が出やすいため）
  const periodText = `${formatJaDate(periodStart).replace(/\d+日$/, '')}〜${formatJaDate(yesterday)}`;
  const dataPeriod = `直近${periodYears}年間分（${periodText}）`;
  const formattedDate = formatJaDate(updatedAt);
  const dateModifiedIso = toIsoDate(updatedAt);

  if (!data.course_info) {
    data.course_info = {};
  }
  data.course_info.data_period = dataPeriod;
  data.course_info.last_updated = formattedDate;

  const { course_info, gate_stats, running_style_stats, running_style_trends, popularity_stats, jockey_stats, pedigree_stats, dam_sire_stats, trainer_stats, gender_stats, horse_weight_stats } = data;

  // コース特性テキスト
  const volatilityLabels: Record<number, string> = { 1: '堅い', 2: 'やや堅い', 3: '標準', 4: 'やや荒れやすい', 5: '荒れやすい' };
  const gatePositionLabels: Record<number, string> = { 1: '内枠有利', 2: 'やや内枠有利', 3: '互角', 4: 'やや外枠有利', 5: '外枠有利' };
  const runningStyleLabels: Record<number, string> = { 1: '逃げ・先行有利', 2: 'やや逃げ・先行有利', 3: '互角', 4: 'やや差し・追込有利', 5: '差し・追込有利' };
  const volatilityText = volatilityLabels[course_info.characteristics.volatility] ?? '';
  const gatePositionText = gatePositionLabels[course_info.characteristics.gate_position] ?? '';
  const runningStyleText = course_info.characteristics.running_style_trend_position ? runningStyleLabels[course_info.characteristics.running_style_trend_position] ?? '' : '';

  // 対象レース数が十分か（不足時は傾向判定・注目ポイント・Q&Aを表示しない）
  const enoughRaces = hasEnoughRaces(course_info.total_races);

  // 脚質データを2つに統合（逃げ・先行、差し・追込）
  const mergedRunningStyleStats = (() => {
    const escape = running_style_stats.find(s => s.style === 'escape');
    const lead = running_style_stats.find(s => s.style === 'lead');
    const pursue = running_style_stats.find(s => s.style === 'pursue');
    const close = running_style_stats.find(s => s.style === 'close');

    const mergeTwoStyles = (style1: any, style2: any, label: string, styleKey: string) => {
      if (!style1 && !style2) return null;
      if (!style1) return { ...style2, style_label: label, style: styleKey };
      if (!style2) return { ...style1, style_label: label, style: styleKey };

      const totalRaces = style1.races + style2.races;
      const totalWins = style1.wins + style2.wins;
      const totalPlaces2 = style1.places_2 + style2.places_2;
      const totalPlaces3 = style1.places_3 + style2.places_3;

      return {
        style: styleKey,
        style_label: label,
        races: totalRaces,
        wins: totalWins,
        places_2: totalPlaces2,
        places_3: totalPlaces3,
        win_rate: totalRaces > 0 ? (totalWins / totalRaces) * 100 : 0,
        quinella_rate: totalRaces > 0 ? ((totalWins + totalPlaces2) / totalRaces) * 100 : 0,
        place_rate: totalRaces > 0 ? ((totalWins + totalPlaces2 + totalPlaces3) / totalRaces) * 100 : 0,
        win_payback: totalRaces > 0 ? ((style1.win_payback * style1.races) + (style2.win_payback * style2.races)) / totalRaces : 0,
        place_payback: totalRaces > 0 ? ((style1.place_payback * style1.races) + (style2.place_payback * style2.races)) / totalRaces : 0,
      };
    };

    const frontRunners = mergeTwoStyles(escape, lead, '逃・先', 'front');
    const closers = mergeTwoStyles(pursue, close, '差・追', 'closer');

    return [frontRunners, closers].filter(Boolean);
  })();

  // 枠順データを2つに統合（内枠、外枠）
  const mergedGateStats = (() => {
    const innerGates = gate_stats.filter(g => g.gate >= 1 && g.gate <= 4);
    const outerGates = gate_stats.filter(g => g.gate >= 5 && g.gate <= 8);

    const mergeGates = (gates: any[], label: string) => {
      if (gates.length === 0) return null;

      const totalRaces = gates.reduce((sum, g) => sum + g.races, 0);
      const totalWins = gates.reduce((sum, g) => sum + g.wins, 0);
      const totalPlaces2 = gates.reduce((sum, g) => sum + g.places_2, 0);
      const totalPlaces3 = gates.reduce((sum, g) => sum + g.places_3, 0);

      return {
        label,
        races: totalRaces,
        wins: totalWins,
        places_2: totalPlaces2,
        places_3: totalPlaces3,
        win_rate: totalRaces > 0 ? (totalWins / totalRaces) * 100 : 0,
        quinella_rate: totalRaces > 0 ? ((totalWins + totalPlaces2) / totalRaces) * 100 : 0,
        place_rate: totalRaces > 0 ? ((totalWins + totalPlaces2 + totalPlaces3) / totalRaces) * 100 : 0,
        win_payback: totalRaces > 0 ? gates.reduce((sum, g) => sum + (g.win_payback * g.races), 0) / totalRaces : 0,
        place_payback: totalRaces > 0 ? gates.reduce((sum, g) => sum + (g.place_payback * g.races), 0) / totalRaces : 0,
      };
    };

    const inner = mergeGates(innerGates, '内');
    const outer = mergeGates(outerGates, '外');

    return [inner, outer].filter(Boolean);
  })();

  // 騎手統計にリンクを追加（ページが存在する騎手のみ）
  const jockeyStatsWithLinks = jockey_stats.map(stat => {
    const jockey = ALL_JOCKEYS.find(j => j.name === stat.name);
    return {
      ...stat,
      link: jockey ? `/jockeys/${jockey.id}` : undefined
    };
  });

  // 種牡馬統計にリンクを追加（ページが存在する種牡馬のみ）
  const pedigreeStatsWithLinks = pedigree_stats.map(stat => {
    const sire = ALL_SIRES.find(s => s.name === stat.name);
    return {
      ...stat,
      link: sire ? `/sires/${sire.id}` : undefined
    };
  });

  // 調教師統計にリンクを追加（ページが存在する調教師のみ）
  const trainerStatsWithLinks = trainer_stats.map(stat => {
    const trainer = ALL_TRAINERS.find(t => t.name === stat.name);
    return {
      ...stat,
      link: trainer ? `/trainers/${trainer.id}` : undefined
    };
  });

  // 母父統計にリンクを追加（ページが存在する種牡馬のみ）
  const damSireStatsWithLinks = dam_sire_stats.map(stat => {
    const sire = ALL_SIRES.find(s => s.name === stat.name);
    return {
      ...stat,
      link: sire ? `/sires/${sire.id}` : undefined
    };
  });

  const top5Jockeys = jockey_stats.slice(0, 5);
  const top5Pedigrees = pedigree_stats.slice(0, 5);

  // 競馬場名の末尾「競馬場」を省いた短縮名（例：中山競馬場 -> 中山）
  const courseShort =
    (racecourseNames[resolvedParams.racecourse] ??
      String(course_info.racecourse || '').replace(/競馬場$/, ''));

  // 「中山芝1800m」のようなSEO用接頭辞
  const seoPrefix = `${courseShort}${course_info.surface}${distanceDisplay}m${trackVariantLabel}`;

  // FAQセクション用 荒れやすさ回答
  const { trifecta_avg_payback_rank: rankPos, trifecta_median_payback: medianPayback, trifecta_all_median_payback: allMedianPayback, total_courses: totalCourses } = course_info.characteristics;
  const hasRankingData = rankPos > 0 && totalCourses > 0;
  const volatilityConclusions: Record<number, string> = {
    1: `${seoPrefix}は堅く決着しやすいコースです。`,
    2: `${seoPrefix}はやや堅く決着しやすいコースです。`,
    3: `${seoPrefix}は標準的なコースです。`,
    4: `${seoPrefix}はやや荒れやすいコースです。`,
    5: `${seoPrefix}は荒れやすいコースです。`,
  };
  const rankText = hasRankingData ? `三連単中央値は全${totalCourses}コース中**${rankPos}位**（このコース：**¥${medianPayback.toLocaleString()}**、全コース中央値：¥${allMedianPayback.toLocaleString()}）。` : '';
  const volatilityAnswer = [
    volatilityConclusions[course_info.characteristics.volatility] ?? '',
    rankText,
  ].filter(Boolean).join('\n');

  // FAQ 枠順回答
  const gateConclusions: Record<number, string> = {
    1: `${seoPrefix}は内枠が有利なコースです。`,
    2: `${seoPrefix}はやや内枠が有利なコースです。`,
    3: `${seoPrefix}は内枠・外枠の差が小さいコースです。`,
    4: `${seoPrefix}はやや外枠が有利なコースです。`,
    5: `${seoPrefix}は外枠が有利なコースです。`,
  };
  const innerGate = mergedGateStats.find((g: any) => g.label === '内');
  const outerGate = mergedGateStats.find((g: any) => g.label === '外');
  const gateDataText = innerGate && outerGate
    ? `内枠（1〜4番）の複勝率**${innerGate.place_rate.toFixed(1)}%** に対し、外枠（5〜8番）は**${outerGate.place_rate.toFixed(1)}%** です。`
    : '';
  const gateAnswer = [
    gateConclusions[course_info.characteristics.gate_position] ?? '',
    gateDataText,
  ].filter(Boolean).join('\n');

  // FAQ 脚質回答
  const runningStyleConclusions: Record<number, string> = {
    1: `${seoPrefix}は逃げ・先行馬が有利なコースです。`,
    2: `${seoPrefix}はやや逃げ・先行馬が有利なコースです。`,
    3: `${seoPrefix}は脚質による差が小さいコースです。`,
    4: `${seoPrefix}はやや差し・追込馬が有利なコースです。`,
    5: `${seoPrefix}は差し・追込馬が有利なコースです。`,
  };
  const frontRunner = mergedRunningStyleStats.find((s: any) => s.style === 'front');
  const closer = mergedRunningStyleStats.find((s: any) => s.style === 'closer');
  const runningStyleDataText = frontRunner && closer
    ? `逃げ・先行の複勝率**${frontRunner.place_rate.toFixed(1)}%** に対し、差し・追込は**${closer.place_rate.toFixed(1)}%** です。`
    : '';
  const runningStyleAnswer = [
    runningStyleConclusions[course_info.characteristics.running_style_trend_position] ?? '',
    runningStyleDataText,
    buildRunningStyleWinText(running_style_stats),
  ].filter(Boolean).join('\n');

  // FAQ 騎手回答
  // FAQ 騎手回答
  const buildPersonAnswer = (stats: any[], withLinks: any[], label: string, nameSuffix: string = '') => {
    const qualified = stats.filter((s: any) => (s.races ?? 0) >= 20);
    const fmt = (s: any, rate: number) => `${s.name}${nameSuffix}（**${rate?.toFixed(1) ?? '-'}%**）`;
    const byWin = [...qualified].sort((a, b) => b.win_rate - a.win_rate).slice(0, 3).map((s: any) => fmt(s, s.win_rate)).join('、');
    const byPlace = [...qualified].sort((a, b) => b.place_rate - a.place_rate).slice(0, 3).map((s: any) => fmt(s, s.place_rate)).join('、');
    const links = withLinks
      .filter((s: any) => s.link)
      .map((s: any) => ({ text: s.name, href: s.link }));
    const answer = qualified.length === 0
      ? `対象となる${label}が存在しません。\n※直近${periodYears}年間で20走以上を対象としています。`
      : [
          byWin ? `勝率が高い${label}TOP3は${byWin}です。` : '',
          byPlace ? `複勝率が高い${label}TOP3は${byPlace}です。` : '',
          `※直近${periodYears}年間で20走以上を対象としています。`,
        ].filter(Boolean).join('\n');
    return { answer, links };
  };

  const { answer: jockeyAnswer, links: jockeyLinks } = buildPersonAnswer(jockey_stats, jockeyStatsWithLinks, '騎手', '騎手');
  const { answer: trainerAnswer, links: trainerLinks } = buildPersonAnswer(trainer_stats, trainerStatsWithLinks, '調教師', '調教師');
  const { answer: sireAnswer, links: sireLinks } = buildPersonAnswer(pedigree_stats, pedigreeStatsWithLinks, '種牡馬');


  // コース概要（形状・決め手）／道悪の枠順
  const overview = buildCourseOverview({ venue: resolvedParams.racecourse, surface: resolvedParams.surface, distance: distanceNum, profile: courseProfile, finish: finishStats });
  const hasOverview = Boolean(overview && overview.items.length > 0);
  const badGateRaces = (gateStatsByCondition?.bad ?? []).reduce((a: number, r: any) => a + (r.races ?? 0), 0);
  const showBadGate = enoughRaces && resolvedParams.surface !== 'steeplechase' && badGateRaces > 0;
  const shapeAnswer = buildCourseShapeAnswer(seoPrefix, overview);
  const fastestYear = Number(fastestSince.slice(0, 4));
  const classTimeAnswer = buildClassTimeAnswer(seoPrefix, classTimes, fastestTime, fastestYear);
  const trackCondAnswer = buildTrackConditionAnswer(seoPrefix, trackCondRows);
  const distChangeAnswer = buildCourseDistanceChangeAnswer(seoPrefix, distChange);
  const horseWeightAnswer = buildHorseWeightAnswer(seoPrefix, horse_weight_stats);
  const gradedWinnersAnswer = buildGradedWinnersAnswer(seoPrefix, gradedWinners, periodYears);
  const tcHasStyle = trackCondRows.some((r) => r.front_place_rate !== null);
  const badGateAnswer = buildBadGateAnswer(seoPrefix, gateStatsByCondition?.bad);

  // 構造化データ - FAQPage
  const stripBold = (text: string) => text.replace(/\*\*([^*]+)\*\*/g, '$1');
  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      ...(shapeAnswer ? [{ question: `${seoPrefix}はどんなコース？`, answer: shapeAnswer }] : []),
      ...(classTimeAnswer ? [{ question: `${seoPrefix}の平均タイム（標準タイム）は？`, answer: classTimeAnswer }] : []),
      { question: `${seoPrefix}は荒れやすい？`, answer: volatilityAnswer },
      { question: `${seoPrefix}で有利な枠順は？`, answer: gateAnswer },
      ...(badGateAnswer ? [{ question: `${seoPrefix}の道悪（重馬場）で有利な枠は？`, answer: badGateAnswer }] : []),
      { question: `${seoPrefix}で有利な脚質は？`, answer: runningStyleAnswer },
      ...(trackCondAnswer ? [{ question: `${seoPrefix}は道悪（重馬場）でどう変わる？`, answer: trackCondAnswer }] : []),
      ...(distChangeAnswer ? [{ question: `${seoPrefix}は距離短縮と延長どちらが有利？`, answer: distChangeAnswer }] : []),
      ...(horseWeightAnswer ? [{ question: `${seoPrefix}は馬体重の重い馬と軽い馬どちらが有利？`, answer: horseWeightAnswer }] : []),
      ...(gradedWinnersAnswer ? [{ question: `${seoPrefix}の重賞の勝ち馬は？`, answer: gradedWinnersAnswer }] : []),
      { question: `${seoPrefix}が得意な騎手は？`, answer: jockeyAnswer },
      { question: `${seoPrefix}が得意な調教師は？`, answer: trainerAnswer },
      { question: `${seoPrefix}が得意な種牡馬・血統は？`, answer: sireAnswer },
    ].map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: stripBold(answer),
      },
    })),
  };

  // 構造化データ - BreadcrumbList
  const baseUrl = 'https://www.keibadata.com';
  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'ホーム',
        item: baseUrl,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'コース一覧',
        item: `${baseUrl}/courses`,
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: `${racecourseJa}競馬場 ${surfaceJa}${distanceDisplay}m${trackVariantLabel}`,
        item: `${baseUrl}/courses/${resolvedParams.racecourse}/${resolvedParams.surface}/${resolvedParams.distance}`,
      },
    ],
  };

  // 構造化データ - WebPage（データ更新日を dateModified で明示）
  const webPageJsonLd = buildWebPageJsonLd({
    url: `${baseUrl}/courses/${resolvedParams.racecourse}/${resolvedParams.surface}/${resolvedParams.distance}`,
    name: `${seoPrefix}のコースデータ`,
    description: `${seoPrefix}の直近${periodYears}年間のレース結果から、人気・枠順・脚質・騎手・血統・調教師別の成績を集計したデータページ`,
    dateModified: dateModifiedIso,
  });

  // ===== 表示用データ（リデザイン v6。見本 docs/redesign/src/pages/course.mjs） =====
  const sfClass = s[resolvedParams.surface] ?? s.steeplechase;
  const variantText = trackVariantLabel.replace(/[（）]/g, '');

  const popularityBands: [string, string][] = [
    ['fav1', '1番人気'], ['fav2', '2番人気'], ['fav3', '3番人気'], ['fav4', '4番人気'],
    ['fav5', '5番人気'], ['fav6to9', '6〜9番人気'], ['fav10plus', '10番人気〜'],
  ];
  const popularityRows: CondRow[] = popularityBands
    .filter(([key]) => popularity_stats?.[key])
    .map(([key, label]) => ({ ...popularity_stats[key], label }));
  const gateRows: CondRow[] = gate_stats.map((g: any) => ({ ...g, label: `${g.gate}枠`, gate: g.gate }));
  const badGateRows: CondRow[] = (gateStatsByCondition?.bad ?? []).map((g: any) => ({ ...g, label: `${g.gate}枠`, gate: g.gate }));
  const styleRows: CondRow[] = running_style_stats.map((r: any) => ({ ...r, label: r.style_label }));
  const genderRows: CondRow[] = gender_stats.map((r: any) => ({ ...r, label: r.name }));
  const weightRows: CondRow[] = horse_weight_stats.map((r: any) => ({
    ...r,
    label: String(r.weight_category ?? r.name ?? '').replace(/kg/g, '').replace('-', '〜'),
    keep: true,
  }));

  // 距離短縮・延長、狙い目・消し条件（出走前に分かる条件から、複勝回収率が高い／低いもの）
  const distRows: CondRow[] = ['距離短縮', '同距離', '距離延長']
    .map((c) => distChange.find((r) => r.category === c))
    .filter(Boolean)
    .map((r: any) => ({ ...r, label: r.category, keep: true }));
  const aimCands: AimRow[] = [
    ...gateRows, ...popularityRows, ...genderRows, ...distRows,
    ...weightRows.map((r) => ({ ...r, label: `馬体重${r.label}kg` })),
    ...jockey_stats.map((r: any) => ({ ...r, label: `${r.name}騎手` })),
    ...trainer_stats.map((r: any) => ({ ...r, label: `${r.name}厩舎` })),
    ...pedigree_stats.map((r: any) => ({ ...r, label: `${r.name}産駒` })),
    ...dam_sire_stats.map((r: any) => ({ ...r, label: `母父${r.name}` })),
  ].filter((r: any) => r.races && typeof r.place_payback === 'number') as AimRow[];
  const AIM_MIN = 30;
  const aim = pickAim(aimCands, AIM_MIN);
  const aimAnswer = buildAimAnswer(seoPrefix, aim, AIM_MIN, '出走した条件（枠・人気・性別・馬体重・前走比・騎手・調教師・種牡馬・母父）');
  if (aimAnswer) {
    faqJsonLd.mainEntity.push({ '@type': 'Question', name: `${seoPrefix}の狙い目の条件は？`, acceptedAnswer: { '@type': 'Answer', text: stripBold(aimAnswer) } });
  }

  // データ概要（見出し付きのブロック、名前は詳細ページへリンク）
  const summaryBlocks = buildCourseSummaryBlocks({
    courseName: seoPrefix,
    totalRaces: course_info.total_races,
    periodText,
    popularity: popularity_stats,
    gateStats: gate_stats,
    runningStyleStats: running_style_stats,
    jockeyStats: jockey_stats,
    trainerStats: trainer_stats,
    sireStats: pedigree_stats,
    damSireStats: dam_sire_stats,
    characteristics: course_info.characteristics,
    labels: { volatility: volatilityText, gate: gatePositionText, runningStyle: runningStyleText },
  });
  // コース概要（形状・決め手）と、データ概要の先頭に置く結論文
  const leadText = enoughRaces
    ? buildCourseLeadText({ courseName: seoPrefix, periodYears, overview, labels: { volatility: volatilityText, gate: gatePositionText, runningStyle: running_style_trends?.length && course_info.characteristics.running_style_trend_position ? runningStyleText : undefined } })
    : null;
  if (leadText) summaryBlocks.unshift({ key: 'lead', text: leadText });
  const summaryBlocksShown = enoughRaces ? summaryBlocks : summaryBlocks.map((b) => ({ ...b, text: b.text.replace(/\*\*([^*]+)\*\*/g, '$1') }));
  const summaryTitles: Record<string, string | undefined> = {
    popularity: '人気', gate: '枠順', runningStyle: '脚質', people: '騎手・調教師', pedigree: '血統',
  };
  const toNameLinks = (rows: any[]): NameLink[] => rows.filter((r) => r.link).map((r) => ({ name: r.name, href: r.link }));
  const summaryLinks: Record<string, NameLink[]> = {
    people: [...toNameLinks(jockeyStatsWithLinks), ...toNameLinks(trainerStatsWithLinks)],
    pedigree: [...toNameLinks(pedigreeStatsWithLinks), ...toNameLinks(damSireStatsWithLinks)],
  };
  const summaryLead = summaryBlocksShown.filter((b) => b.key === 'lead');
  const summaryPlain = summaryBlocksShown.filter((b) => b.key !== 'lead' && !summaryTitles[b.key]);
  const summaryTopics = summaryBlocksShown.filter((b) => summaryTitles[b.key]);

  // 注目ポイント（得意＝濃い塗り／穴＝濃い枠／苦手＝灰の枠）
  type PickName = { name: string; link?: string };
  const toPick = (rows: any[]): PickName[] => rows.map((r) => ({ name: r.name, link: r.link }));
  const jockeyPicks = evaluateHighlights(jockeyStatsWithLinks);
  const sirePicks = evaluateHighlights(pedigreeStatsWithLinks);
  const damPicks = evaluateHighlights(damSireStatsWithLinks);
  const trainerPicks = evaluateHighlights(trainerStatsWithLinks);
  const pickCards: { title: string; groups: { kind: 'good' | 'hole' | 'bad'; tag: string; label: string; names: PickName[] }[] }[] = [
    { title: '騎手', label: '騎手', picks: jockeyPicks, withUpset: true },
    { title: '血統（種牡馬）', label: '種牡馬', picks: sirePicks, withUpset: false },
    { title: '血統（母父）', label: '母父', picks: damPicks, withUpset: false },
    { title: '調教師', label: '調教師', picks: trainerPicks, withUpset: false },
  ].map(({ title, label, picks, withUpset }) => ({
    title,
    groups: [
      { kind: 'good' as const, tag: '得意', label: `このコースが得意な${label}`, names: toPick(picks.strong) },
      ...(withUpset && picks.upset.length > 0 ? [{ kind: 'hole' as const, tag: '穴', label: `このコースでよく穴をあける${label}`, names: toPick(picks.upset) }] : []),
      { kind: 'bad' as const, tag: '苦手', label: `このコースが苦手な${label}`, names: toPick(picks.weak) },
    ],
  }));
  const hasUpset = pickCards.some((c) => c.groups.some((g) => g.kind === 'hole'));

  // 同じ競馬場の他コース
  const variantOrder: Record<string, number> = { inner: 1, outer: 2 };
  const otherCourseGroups = (['turf', 'dirt', 'steeplechase'] as const)
    .map((surface) => ({
      surface,
      label: surfaceNames[surface],
      courses: ALL_COURSES
        .filter((c) => c.racecourse === resolvedParams.racecourse && c.surface === surface)
        .sort((a, b) => a.distance - b.distance || (variantOrder[(a as { variant?: string }).variant ?? ''] ?? 0) - (variantOrder[(b as { variant?: string }).variant ?? ''] ?? 0)),
    }))
    .filter((g) => g.courses.length > 0);
  const currentCourseUrl = `/courses/${resolvedParams.racecourse}/${resolvedParams.surface}/${resolvedParams.distance}`;
  const distLabel = (c: { distance: number; variant?: string }) => `${c.distance}m${c.variant === 'inner' ? '内' : c.variant === 'outer' ? '外' : ''}`;

  const trend = course_info.characteristics;
  const hasRunningStyleTrend = Boolean(running_style_trends && running_style_trends.length > 0 && trend.running_style_trend_position);
  const gradedRaces = mergeGradedRaces(courseProfile?.graded_races ?? []); // 冠の有無だけが違う同じ重賞は1つに

  // ページ内の移動（チップ）。表示している節だけを、ページの並び順で
  const chipItems = [
    ...(enoughRaces ? [{ id: 'course-trend', label: '特徴' }] : []),
    ...(hasOverview ? [{ id: 'course-overview', label: 'コース' }] : []),
    ...(classTimes.length ? [{ id: 'course-time', label: 'タイム' }] : []),
    ...(gradedWinners.length ? [{ id: 'graded-winners', label: '重賞' }] : []),
    { id: 'summary', label: '概要' },
    ...(enoughRaces ? [{ id: 'highlights', label: '注目' }] : []),
    ...(enoughRaces && aim.hi.length ? [{ id: 'aim', label: '狙い目' }] : []),
    { id: 'popularity', label: '人気別' },
    { id: 'gate', label: '枠順別' },
    ...(showBadGate ? [{ id: 'gate-bad', label: '道悪の枠' }] : []),
    { id: 'running-style', label: '脚質別' },
    ...(trackCondRows.length ? [{ id: 'track-condition', label: '馬場状態' }] : []),
    { id: 'gender', label: '性別' },
    { id: 'horse-weight', label: '馬体重別' },
    ...(distRows.length ? [{ id: 'distance-change', label: '短縮・延長' }] : []),
    { id: 'jockey', label: '騎手' },
    { id: 'bloodline', label: '種牡馬' },
    { id: 'dam-sire', label: '母父' },
    { id: 'trainer', label: '調教師' },
    { id: 'other-courses', label: '他コース' },
    ...(enoughRaces ? [{ id: 'faq', label: 'Q&A' }] : []),
  ];

  const ad = (unit: 'dataTop' | 'dataMid' | 'dataBottom') => (
    <div className={s.ad}>
      <AdSlot unit={unit} />
    </div>
  );
  const NAME = seoPrefix;

  return (
    <>
      {/* 構造化データの埋め込み */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      {enoughRaces && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
        />
      )}
      <div key={currentCourseUrl} className={s.pg} data-course-page="">
        <CourseMotion />
        <CourseChips items={chipItems} />

        {/* 冒頭 */}
        <div className={s.hero}>
          <nav className={s.crumb} aria-label="パンくず">
            <Link prefetch={false} href="/">HOME</Link>
            <span aria-hidden="true">/</span>
            <Link prefetch={false} href="/courses">コース一覧</Link>
            <span aria-hidden="true">/</span>
            <span>{racecourseJa}競馬場 {surfaceJa}{distanceDisplay}m{trackVariantLabel}</span>
          </nav>
          <div className={s['hero-t']}>
            <span className={`${s.sf} ${sfClass}`}>{surfaceJa}</span>
            <span className={s['hero-v']}>{racecourseJa}競馬場{variantText && `・${variantText}`}</span>
          </div>
          <h1>{seoPrefix}の傾向と特徴</h1>
          <p className={s['hero-l']}>
            {course_info.racecourse} {course_info.surface}{distanceDisplay}m{trackVariantLabel}のコースデータをまとめたページです。独自のデータベースで直近{periodYears}年間・{course_info.total_races}レースのデータを集計し、毎週更新しています。
          </p>
          <dl className={s['hero-m']}>
            <div><dt>集計</dt><dd>{periodText}</dd></div>
            <div><dt>対象</dt><dd>{course_info.total_races}レース</dd></div>
            <div><dt>更新</dt><dd><time dateTime={dateModifiedIso}>{course_info.last_updated}</time></dd></div>
          </dl>
        </div>

        {/* 対象レース数が少ない場合の注意 */}
        {!enoughRaces && (
          <div className={`${s.cp} ${s.thin}`} role="note">
            <b>対象レース数が{Number(course_info.total_races ?? 0).toLocaleString('ja-JP')}レースと少ないページです。</b>
            統計的な傾向を判定するには{MIN_RACES_FOR_TRENDS}レース以上が必要なため、「コースの特徴」「注目ポイント」「データQ&A」は表示していません。表の数値は偶然の影響を強く受けるため、参考程度にご覧ください。
          </div>
        )}

        {/* コースの特徴（判定のメーター＋根拠の数字） */}
        {enoughRaces && (
          <section id="course-trend" className={`${s.sc} ${s.first} ${s.trend}`} aria-label="コースの特徴">
            <Head title={<Nb parts={[`${NAME}の`, '特徴']} />} sub="判定と、その根拠になった数字" />
            <div className={`${s.cp} ${s.mt}`}>
              <div className={s['mt-g']}>
                <Meter
                  i={0}
                  label="荒れやすさ"
                  result={volatilityText}
                  value={trend.volatility}
                  scale={['堅い', '標準', '荒れやすい']}
                  pair={hasRankingData ? [
                    { label: '三連単中央値', value: medianPayback, dec: 0, suf: '円' },
                    { label: '全コースの中央値', value: allMedianPayback, dec: 0, suf: '円', ref: true },
                  ] : undefined}
                />
                <Meter
                  i={1}
                  label="枠順傾向"
                  result={gatePositionText}
                  value={trend.gate_position}
                  scale={['内枠有利', '互角', '外枠有利']}
                  pair={innerGate && outerGate ? [
                    { label: '内枠（1〜4枠）複勝率', value: +innerGate.place_rate.toFixed(1), dec: 1, suf: '%' },
                    { label: '外枠（5〜8枠）複勝率', value: +outerGate.place_rate.toFixed(1), dec: 1, suf: '%' },
                  ] : undefined}
                />
                {hasRunningStyleTrend && (
                  <Meter
                    i={2}
                    label="脚質傾向"
                    result={runningStyleText}
                    value={trend.running_style_trend_position}
                    scale={['逃げ・先行有利', '互角', '差し・追込有利']}
                    pair={frontRunner && closer ? [
                      { label: '逃げ・先行 複勝率', value: +frontRunner.place_rate.toFixed(1), dec: 1, suf: '%' },
                      { label: '差し・追込 複勝率', value: +closer.place_rate.toFixed(1), dec: 1, suf: '%' },
                    ] : undefined}
                  />
                )}
              </div>
              <p className={s['cp-f']}>
                {hasRankingData && <span>三連単配当の中央値は<span className={s.nb}>全{totalCourses}コース中{rankPos}位</span>（配当の高い順）</span>}
                <More anchor="criteria" label="判定の基準を見る" />
              </p>
            </div>
          </section>
        )}

        {ad('dataTop')}

        {/* コース概要（形状は JRA 公式の記載値、決め手はレースデータ） */}
        {hasOverview && overview && (
          <section id="course-overview" className={s.sc} aria-label="コース概要">
            <Head title={<Nb parts={[`${NAME}の`, 'コース概要']} />} sub="コースの形状と、勝ち馬の決め手" />
            <div className={`${s.cp} ${s.ov}`}>
              <dl className={s['ov-g']} style={{ '--rows': Math.ceil(overview.items.length / 2) } as React.CSSProperties}>
                {overview.items.map((it, i) => (
                  <div key={it.label} className={[it.value.length > 12 ? s.w : '', i === Math.ceil(overview.items.length / 2) ? s.c2 : ''].filter(Boolean).join(' ') || undefined}>
                    <dt>{it.label}</dt>
                    <dd>
                      <b className={/^[\d,.:]+/.test(it.value) ? s.num : undefined}>{it.value}</b>
                      {it.sub && <small>{it.sub}</small>}
                    </dd>
                  </div>
                ))}
              </dl>
              {gradedRaces.length > 0 && (
                <div className={s['ov-r']}>
                  <h3>直近{periodYears}年間に行われた重賞</h3>
                  <ul>
                    {gradedRaces.map((g) => (
                      <li key={g.race_name}>
                        <i className={`${s.gr} ${s[g.grade.toLowerCase()] ?? s.gx}`}>{g.grade}</i>
                        {g.race_name}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className={s['cp-n']}>※形状は JRA 公式サイト「コース紹介」の記載値（芝はAコース使用時）。上がり3F・勝ちタイムは直近{periodYears}年間のレースから集計</p>
            </div>
          </section>
        )}

        {/* 標準タイム（クラス別・良馬場）と重賞の勝ち馬 */}
        {classTimes.length > 0 && (
          <section id="course-time" className={s.sc} aria-label="クラス別の標準タイム">
            <Head title={<Nb parts={[`${NAME}の`, '平均タイム（クラス別）']} />} sub={`良馬場の勝ち馬の平均タイム・最速タイム・上がり3F（直近${periodYears}年間）`} />
            <ListTable
              label={`${NAME}のクラス別の平均タイム`}
              cols={[{ label: 'クラス', key: true }, { label: '平均タイム', num: true }, { label: '最速', num: true }, { label: '上がり3F', num: true }, { label: 'レース数', num: true, ml: 'レース' }]}
              rows={classTimes.map((r) => [r.class_name, formatRaceTime(r.avg_time) ?? '—', formatRaceTime(r.best_time) ?? '—', r.avg_last3f ? `${r.avg_last3f.toFixed(1)}秒` : '—', `${r.races}`])}
              note={fastestTime ? <>{fastestYear}年以降の最速勝ちタイムは <b>{formatRaceTime(fastestTime.final_time)}</b>（{jaYmd(fastestTime.date)}・{fastestTime.race_name}・{fastestTime.horse_name}・{fastestTime.track_condition === '稍' ? '稍重' : fastestTime.track_condition === '不' ? '不良' : fastestTime.track_condition}）。当サイトのデータからの値で、JRA公式のコースレコードとは異なる場合があります</> : undefined}
            />
          </section>
        )}
        {gradedWinners.length > 0 && (
          <section id="graded-winners" className={s.sc} aria-label="重賞の勝ち馬">
            <Head title={<Nb parts={[`${NAME}の`, '重賞の勝ち馬']} />} sub={`直近${periodYears}年間・新しい順`} />
            <ListTable
              label={`${NAME}の重賞の勝ち馬`}
              cols={[{ label: 'レース', key: true }, { label: '日付', num: true }, { label: '勝ち馬' }, { label: '騎手' }, { label: '人気', num: true }, { label: 'タイム', num: true }]}
              rows={gradedWinners.map((w) => [
                <><i className={`${s.gr} ${s[w.grade.toLowerCase()] ?? s.gx}`}>{w.grade}</i>{w.race_name}</>,
                w.date.slice(0, 10).replace(/-/g, '/'),
                <b key="h">{w.horse_name}</b>,
                w.jockey_name,
                w.popularity ? `${w.popularity}` : '—',
                <>{formatRaceTime(w.final_time) ?? '—'}{w.track_condition !== '良' ? <span className={s['lt-s']}>{w.track_condition === '稍' ? '稍重' : w.track_condition === '不' ? '不良' : w.track_condition}</span> : null}</>,
              ])}
            />
          </section>
        )}

        {/* データ概要（固有解説文） */}
        <section id="summary" className={s.sc} aria-label="データ概要">
          <Head title={<Nb parts={[`${NAME}の`, 'データ概要']} />} />
          <div className={`${s.cp} ${s.sm}`}>
            {summaryLead.map((b) => (
              <p key={b.key} className={s['sm-l']}><RichText text={b.text} links={summaryLinks[b.key]} /></p>
            ))}
            {summaryPlain.map((b) => (
              <p key={b.key} className={s['sm-i']}><RichText text={b.text} links={summaryLinks[b.key]} /></p>
            ))}
            {summaryTopics.length > 0 && (
              <div className={s['sm-g']}>
                {summaryTopics.map((b) => (
                  <div key={b.key}>
                    <h3>{summaryTitles[b.key]}</h3>
                    <p><RichText text={b.text} links={summaryLinks[b.key]} /></p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* 注目ポイント */}
        {enoughRaces && (
          <section id="highlights" className={s.sc} aria-label="注目ポイント">
            <Head title={<Nb parts={[`${NAME}の`, '注目ポイント']} />} sub="このコースで成績が目立つ騎手・血統・厩舎。名前をタップすると詳細へ" />
            <div className={`${s.cp} ${s.pk}`}>
              <p className={s['pk-lg']}>
                <span><i className={`${s.tg} ${s.good}`}>得意</i>このコースが得意</span>
                {hasUpset && <span><i className={`${s.tg} ${s.hole}`}>穴</i>よく穴をあける</span>}
                <span><i className={`${s.tg} ${s.bad}`}>苦手</i>このコースが苦手</span>
              </p>
              <div className={s['pk-g']}>
                {pickCards.map((c) => (
                  <div key={c.title} className={s['pk-c']}>
                    <h3>{c.title}</h3>
                    {c.groups.map((g) => (
                      <div key={g.kind} className={s['pk-r']}>
                        <span className={`${s.tg} ${s[g.kind]}`} aria-label={g.label}>{g.tag}</span>
                        {g.names.length > 0 ? (
                          <div className={s['pk-n']}>
                            {g.names.map((n) => (n.link ? <Link prefetch={false} key={n.name} href={n.link}>{n.name}</Link> : <span key={n.name}>{n.name}</span>))}
                          </div>
                        ) : (
                          <span className={s['pk-0']}>該当なし</span>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <p className={s['cp-f']}>
                <More anchor="highlights" label="得意・苦手の基準を見る" />
              </p>
            </div>
          </section>
        )}

        {/* 狙い目・消し条件 */}
        {enoughRaces && aim.hi.length > 0 && (
          <section id="aim" className={s.sc} aria-label="狙い目・消し条件">
            <Head title={<Nb parts={[`${NAME}の`, '狙い目・消し条件']} />} sub={`${AIM_MIN}走以上の条件のうち、複勝回収率が高い条件・低い条件`} />
            <ListTable
              label={`${NAME}の狙い目・消し条件`}
              cols={[{ label: '条件', key: true }, { label: '複勝回収率', num: true }, { label: '単勝回収率', num: true, ml: '単回' }, { label: '複勝率', num: true }, { label: '出走数', num: true, ml: '出走' }]}
              rows={[...aim.hi.map((r) => ['狙い目', r] as const), ...aim.lo.map((r) => ['消し', r] as const)].map(([k, r]) => [
                <><i className={`${s['lt-tg']} ${k === '消し' ? s.x : ''}`}>{k}</i>{r.label}</>,
                `${r.place_payback.toFixed(0)}%`,
                `${r.win_payback.toFixed(0)}%`,
                `${r.place_rate.toFixed(1)}%`,
                `${r.races.toLocaleString('ja-JP')}`,
              ])}
              note="条件：枠・人気・性別・馬体重・前走比（距離短縮・延長）・騎手・調教師・種牡馬・母父"
            />
          </section>
        )}

        {/* 条件別 */}
        <section id="popularity" className={s.sc} aria-label="人気別データ">
          <Head title={<Nb parts={[NAME, '人気別データ']} sep=" " />} />
          <Cond rows={popularityRows} keyLabel="人気" />
        </section>
        <section id="gate" className={s.sc} aria-label="枠順別データ">
          <Head title={<Nb parts={[NAME, '枠順別データ']} sep=" " />} />
          <Cond rows={gateRows} keyLabel="枠番" />
        </section>
        {showBadGate && (
          <section id="gate-bad" className={s.sc} aria-label="道悪の枠順別データ">
            <Head
              title={<><Nb parts={[NAME, '道悪（重馬場）の']} sep=" " /><Nb parts={['枠順別データ']} /></>}
              sub={`稍重・重・不良の${badGateRaces.toLocaleString('ja-JP')}走`}
            />
            <Cond rows={badGateRows} keyLabel="枠番" />
          </section>
        )}
        <section id="running-style" className={s.sc} aria-label="脚質別データ">
          <Head title={<Nb parts={[NAME, '脚質別データ']} sep=" " />} />
          <Cond
            rows={styleRows}
            keyLabel="脚質"
            extra={
              <p className={s['cp-f']}>
                {/* 「特徴」の脚質傾向（2区分）と、この表（4区分）で最も高い脚質が食い違って見えるのを防ぐため、判定に使った2区分の数字を添える。判定を出さないページ（30レース未満）では出さない */}
                {enoughRaces && hasRunningStyleTrend && frontRunner && closer && (
                  <span>
                    逃げ・先行を合わせた複勝率は<span className={s.num}>{frontRunner.place_rate.toFixed(1)}%</span>、差し・追込は<span className={s.num}>{closer.place_rate.toFixed(1)}%</span>。「特徴」の脚質傾向はこの2つの比較で判定しています
                  </span>
                )}
                <More anchor="running-style" label="脚質の定義を見る" />
              </p>
            }
          />
        </section>

        {trackCondRows.length > 0 && (
          <section id="track-condition" className={s.sc} aria-label="馬場状態別の傾向">
            <Head title={<Nb parts={[`${NAME}の`, '馬場状態別の傾向']} />} sub={tcHasStyle ? '良・稍重・重・不良での勝ちタイムと脚質・1番人気の複勝率' : '良・稍重・重・不良での勝ちタイムと1番人気の複勝率'} />
            <ListTable
              label={`${NAME}の馬場状態別の傾向`}
              cols={[
                { label: '馬場', key: true }, { label: '平均勝ちタイム', num: true },
                // 直線コース（コーナーがない）は脚質を分けられないので列ごと出さない
                ...(tcHasStyle ? [{ label: '逃げ・先行', num: true }, { label: '差し・追込', num: true }] : []),
                { label: '1番人気', num: true }, { label: 'レース数', num: true, ml: 'レース' },
              ]}
              rows={trackCondRows.map((r) => [
                r.condition, formatRaceTime(r.avg_time) ?? '—',
                ...(tcHasStyle ? [
                  r.front_place_rate !== null ? `${r.front_place_rate.toFixed(1)}%` : '—',
                  r.back_place_rate !== null ? `${r.back_place_rate.toFixed(1)}%` : '—',
                ] : []),
                r.fav1_place_rate !== null ? `${r.fav1_place_rate.toFixed(1)}%` : '—',
                `${r.races}`,
              ])}
              note={tcHasStyle ? '逃げ・先行、差し・追込、1番人気は複勝率。脚質の分け方は脚質別データと同じ。レース数が少ない馬場は数値のぶれが大きくなります' : '1番人気は複勝率。レース数が少ない馬場は数値のぶれが大きくなります'}
            />
          </section>
        )}
        {ad('dataMid')}

        <section id="gender" className={s.sc} aria-label="性別データ">
          <Head title={<Nb parts={[NAME, '性別データ']} sep=" " />} />
          <Cond rows={genderRows} keyLabel="性別" />
        </section>
        <section id="horse-weight" className={s.sc} aria-label="馬体重別データ">
          <Head title={<Nb parts={[NAME, '馬体重別データ']} sep=" " />} sub="馬体重（kg）別" />
          <Cond rows={weightRows} keyLabel="馬体重" />
        </section>

        {distRows.length > 0 && (
          <section id="distance-change" className={s.sc} aria-label="距離短縮・延長データ">
            <Head title={<Nb parts={[NAME, '距離短縮・延長データ']} sep=" " />} sub="前走（平地）からの距離の変化" />
            <Cond rows={distRows} keyLabel="前走比" />
          </section>
        )}

        {/* 騎手・血統・調教師（現行仕様：10件＋さらに表示で最大50件） */}
        <section id="jockey" className={s.sc} aria-label="騎手別データ">
          <Head title={<Nb parts={[`${NAME}が`, '得意な騎手']} />} sub="騎手別データ・勝利数順" />
          <Ranking rows={jockeyStatsWithLinks} nameLabel="騎手" note="最大50件まで表示/引退騎手を除く" />
        </section>
        <section id="bloodline" className={s.sc} aria-label="血統別（種牡馬）データ">
          <Head title={<Nb parts={[`${NAME}が`, '得意な血統', '（種牡馬）']} />} sub="種牡馬別データ・勝利数順" />
          <Ranking rows={pedigreeStatsWithLinks} nameLabel="種牡馬" note="最大50件まで表示" />
        </section>
        <section id="dam-sire" className={s.sc} aria-label="血統別（母父）データ">
          <Head title={<Nb parts={[`${NAME}が`, '得意な血統', '（母父）']} />} sub="母父別データ・勝利数順" />
          <Ranking rows={damSireStatsWithLinks} nameLabel="母父" note="最大50件まで表示" />
        </section>
        <section id="trainer" className={s.sc} aria-label="調教師別データ">
          <Head title={<Nb parts={[`${NAME}が`, '得意な調教師']} />} sub="調教師別データ・勝利数順" />
          <Ranking rows={trainerStatsWithLinks} nameLabel="調教師" note="最大50件まで表示/引退調教師を除く" />
        </section>

        {/* 同じ競馬場の他コース */}
        <section id="other-courses" className={s.sc} aria-label="他のコースデータ一覧">
          <Head title={<Nb parts={[`${courseShort}競馬場の`, 'コースデータ一覧']} />} />
          <div className={`${s.cp} ${s.oc}`}>
            {otherCourseGroups.map((group) => (
              <div key={group.surface} className={s['oc-r']}>
                <span className={`${s.sf} ${s[group.surface]}`}>{group.label}</span>
                <div className={s['oc-c']}>
                  {group.courses.map((c) => {
                    const url = getCourseUrl(c);
                    const current = url === currentCourseUrl;
                    const label = distLabel(c as { distance: number; variant?: string });
                    return (
                      <Link prefetch={false}
                        key={url}
                        href={url}
                        className={current ? s.on : undefined}
                        aria-current={current ? 'page' : undefined}
                        aria-label={`${courseShort}${group.label}${label}`}
                      >
                        {label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>

        {ad('dataBottom')}

        {/* データQ&A */}
        {enoughRaces && (
          <section id="faq" className={s.sc} aria-label="データQ&A">
            <Head title="データQ&A" />
            <Faq items={[
              ...(shapeAnswer ? [{ question: `${seoPrefix}はどんなコース？`, answer: shapeAnswer }] : []),
              ...(classTimeAnswer ? [{ question: `${seoPrefix}の平均タイム（標準タイム）は？`, answer: classTimeAnswer }] : []),
              { question: `${seoPrefix}は荒れやすい？`, answer: volatilityAnswer, boldFirstLine: true },
              { question: `${seoPrefix}で有利な枠順は？`, answer: gateAnswer, boldFirstLine: true },
              ...(badGateAnswer ? [{ question: `${seoPrefix}の道悪（重馬場）で有利な枠は？`, answer: badGateAnswer, boldFirstLine: true }] : []),
              { question: `${seoPrefix}で有利な脚質は？`, answer: runningStyleAnswer, boldFirstLine: true },
              ...(trackCondAnswer ? [{ question: `${seoPrefix}は道悪（重馬場）でどう変わる？`, answer: trackCondAnswer, boldFirstLine: true }] : []),
              ...(distChangeAnswer ? [{ question: `${seoPrefix}は距離短縮と延長どちらが有利？`, answer: distChangeAnswer, boldFirstLine: true }] : []),
              ...(horseWeightAnswer ? [{ question: `${seoPrefix}は馬体重の重い馬と軽い馬どちらが有利？`, answer: horseWeightAnswer, boldFirstLine: true }] : []),
              ...(aimAnswer ? [{ question: `${seoPrefix}の狙い目の条件は？`, answer: aimAnswer }] : []),
              ...(gradedWinnersAnswer ? [{ question: `${seoPrefix}の重賞の勝ち馬は？`, answer: gradedWinnersAnswer }] : []),
              { question: `${seoPrefix}が得意な騎手は？`, answer: jockeyAnswer, links: jockeyLinks },
              { question: `${seoPrefix}が得意な調教師は？`, answer: trainerAnswer, links: trainerLinks },
              { question: `${seoPrefix}が得意な種牡馬・血統は？`, answer: sireAnswer, links: sireLinks },
            ]} />
          </section>
        )}

        {/* データの出典・集計方法 */}
        <DataSourceNote periodText={periodText} lastUpdated={course_info.last_updated} className={`${s.cp} ${s.src}`} />
      </div>
    </>
  );
}
