import { NextResponse } from 'next/server';
import { getRaceEntries } from '@/lib/weekRides';

/**
 * レース別ページ（/races/<slug>）の今週の出走馬。ページ本体は静的なまま、出走馬の表だけブラウザからここを読む。
 * （ページの中で直接読むと、ページ全体が 10 分ごとに再生成の対象になり、本番の Workers では data/races を読めず 404 になる。2026-12-20 の事故）
 */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const entries = /^[a-z0-9-]+$/.test(slug) ? await getRaceEntries(slug) : [];
  return NextResponse.json({ entries }, { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } });
}
