'use client';

import { useEffect, useState } from 'react';
import Link from '@/components/HardLink';
import { Wd } from '@/components/v6/common/Wd';
import TableScroll from '@/components/v6/course/TableScroll';
import type { Run } from '@/lib/weekRides';
import s from '@/components/v6/course/course.module.css';
import r from './race.module.css';

/** 枠の色（1〜8枠） */
const GATE = ['#FFFFFF', '#222222', '#C62927', '#2573CD', '#E4CA3C', '#58AF4A', '#FAA727', '#DC6179'];
const mdw = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${m}月${d}日（${'日月火水木金土'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`;
};

/**
 * 今週の出走馬（そのレースが今週あるときだけ。枠順・人気・着順は確定すると入る）。
 * ページ本体は静的なので、ブラウザから /api/race-entries/<slug> を読んで差し込む。無ければ何も出さない
 */
export default function RaceEntries({ slug, name }: { slug: string; name: string }) {
  const [entries, setEntries] = useState<Run[]>([]);
  useEffect(() => {
    let on = true;
    fetch(`/api/race-entries/${slug}`)
      .then((x) => (x.ok ? x.json() : { entries: [] }))
      .then((x: { entries?: Run[] }) => { if (on && Array.isArray(x.entries)) setEntries(x.entries); })
      .catch(() => {});
    return () => { on = false; };
  }, [slug]);
  const e0 = entries[0];
  if (!e0) return null;
  const done = entries.some((x) => x.fin);
  const cols = [
    { label: '馬名' }, { label: '枠', num: true }, { label: '馬番', num: true },
    ...(done ? [{ label: '着順', num: true }, { label: '人気', num: true }] : []),
    { label: '騎手' }, { label: '性齢' }, { label: '斤量', num: true }, { label: '調教師' }, { label: '父' },
  ] as { label: string; num?: boolean }[];
  const tag = (f: number, n: number) => (
    <span className={`${r.gn} ${r.gs} ${f === 1 ? r.gw : ''}`} style={{ background: GATE[f - 1], color: [1, 5, 7].includes(f) ? '#222222' : '#FFFFFF' }}>{n}</span>
  );
  const person = (nm: string | undefined, id: number | undefined, base: string) =>
    id ? <Link prefetch={false} href={`/${base}/${id}`}>{nm}</Link> : nm || '—';
  return (
    <section id="entries" className={`${s.sc} ${s.first}`} aria-label="出走馬">
      <div className={s.hd}>
        <h2>
          {name} {e0.d.slice(0, 4)}年の出走馬
          <small><Wd>{mdw(e0.d)}</Wd>　{e0.v}{e0.r}R{e0.pt ? `・${e0.pt}発走` : ''}</small>
        </h2>
      </div>
      <div className={`${s.cp} ${s.lt} ${s.ltt} ${r.et}`}>
        <TableScroll label={`${name}の出走馬`}>
          <table>
            <thead>
              <tr>{cols.map((c) => <th key={c.label} scope="col" className={c.num ? s.r : undefined}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {entries.map((x) => (
                <tr key={`${x.no ?? ''}-${x.h}`}>
                  <td className={s.k}>
{x.h}</td>
                  <td className={s.r}>{x.f ? tag(x.f, x.f) : '—'}</td>
                  <td className={s.r}>{x.f && x.no ? tag(x.f, x.no) : '—'}</td>
                  {done && (
                    <>
                      <td className={s.r}>{x.fin ? <span className={x.fin <= 3 ? `${r.pn} ${r[`p${x.fin}`]}` : undefined}>{x.fin}着</span> : x.st ?? '—'}</td>
                      <td className={s.r}>{x.pop ? `${x.pop}番人気` : '—'}</td>
                    </>
                  )}
                  <td>{person(x.j, x.jid, 'jockeys')}</td>
                  <td>{x.sa ?? '—'}</td>
                  <td className={s.r}>{x.w != null ? x.w.toFixed(1) : '—'}</td>
                  <td>{person(x.t, x.tid, 'trainers')}</td>
                  <td>{person(x.s, x.sid, 'sires')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </div>
    </section>
  );
}
