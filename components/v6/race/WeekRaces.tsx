import { Wd } from '@/components/v6/common/Wd';
import Link from '@/components/HardLink';
import { FrameIcon, FRAME_ICONS } from '@/components/layout/icons';
import { jaDateShort, weekRacesByDate, type WeekGrade, type WeekRace } from '@/lib/weekRaces';
import BannerScroller from './BannerScroller';
import { Gallop } from './Gallop';
import w from './week.module.css';

const SURF: Record<string, string> = { turf: '芝', dirt: 'ダート' };
const GRADE_CLASS: Record<WeekGrade, string> = { G1: w.g1, G2: w.g2, G3: w.g3, L: w.gl, OP: w.gop };

export function GradeBadge({ grade }: { grade: WeekGrade }) {
  return <i className={`${w.gr} ${GRADE_CLASS[grade]}`}>{grade}</i>;
}

const meta = (r: WeekRace) => `${jaDateShort(r.date)} ${r.venue}${r.raceNo}R・${SURF[r.surface]}${r.distance}m・${r.condition}・${r.weightType}`;

/** 今週の重賞のバナー（トップの一番上）。レース名と日時に、過去10年のデータ・コースデータの2つのボタン。右に馬と騎手の絵 */
export function WeekBanners({ races: weekRaces }: { races: WeekRace[] }) {
  const order: Record<string, number> = { G1: 0, G2: 1, G3: 2 };
  // 同じ格が同じ週に重なったときは、看板レースを先に（2026-12-20 オーナー：有馬記念がホープフルSより先）。それ以外は日付順
  const top = ['arima-kinen', 'japanese-derby', 'japan-cup'];
  const pri = (slug?: string) => { const i = top.indexOf(slug ?? ''); return i < 0 ? top.length : i; };
  const races = weekRaces.filter((r) => r.slug && r.grade in order).sort((a, b) => order[a.grade] - order[b.grade] || pri(a.slug) - pri(b.slug) || a.date.localeCompare(b.date));
  if (!races.length) return null;
  return (
    <BannerScroller>
      {races.map((r) => (
        <div key={r.slug} className={`${w['bn-i']} ${GRADE_CLASS[r.grade]}`}>
          <Gallop className={w['bn-art']} />
          <span className={w['bn-d']}>
            {/* 色つきの地に白文字なので、曜日の色は付けない（2026-12-19 オーナー） */}
            {jaDateShort(r.date)} {r.venue}
            {r.raceNo}R・{SURF[r.surface]}
            {r.distance}m
          </span>
          <Link prefetch={false} href={`/races/${r.slug}`} className={w['bn-n']}>
            <i className={w['bn-g']}>{r.grade}</i>
            <span className={w['bn-t']}>{r.name}</span>
          </Link>
          <div className={w['bn-b']}>
            <Link prefetch={false} href={`/races/${r.slug}`} className={w.p}>
              過去10年のデータ
            </Link>
            <Link prefetch={false} href={r.course} className={w.s}>
              コースデータ
            </Link>
          </div>
        </div>
      ))}
    </BannerScroller>
  );
}

/** 今週のオープン以上のレース（日付ごと。過去10年データがあればそちらへ、なければコースデータへ） */
export function WeekRaceList({ races: weekRaces }: { races: WeekRace[] }) {
  return (
    <div className={w.wl}>
      {weekRacesByDate(weekRaces).map(({ date, races }) => (
        <div key={date} className={w['wl-d']}>
          <h3><Wd>{jaDateShort(date)}</Wd></h3>
          <ul>
            {races.map((r) => (
              <li key={`${r.venue}${r.raceNo}`}>
                <div className={w['wl-n']}>
                  <GradeBadge grade={r.grade} />
                  {r.slug ? (
                    <Link prefetch={false} href={`/races/${r.slug}`}>{r.name}</Link>
                  ) : (
                    <span>{r.name}</span>
                  )}
                </div>
                <div className={w['wl-m']}>
                  {r.venue}
                  {r.raceNo}R・{SURF[r.surface]}
                  {r.distance}m<span className={w.cn}>・{r.condition}</span>
                </div>
                <div className={w['wl-a']}>
                  {r.slug && (
                    <Link prefetch={false} href={`/races/${r.slug}`}>
                      過去10年<span className={w.lg}>のデータを見る</span>
                    </Link>
                  )}
                  <Link prefetch={false} href={r.course}>
                    コース<span className={w.lg}>データを見る</span>
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
