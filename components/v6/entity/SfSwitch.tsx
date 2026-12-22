'use client';
// 条件別の表を「全体・芝・ダート」で切り替えるボタン（種牡馬ページ。見出しの横に置く：2026-12-22 オーナー）。
// 表は3枚ともサーバーで HTML に描いておき（検索エンジンにも読める）、ボタンは節（section）に data-sf を付けるだけ。
// どの表を出すかは CSS（.sfp）が data-sf を見て決める
import { useState } from 'react';
import { cx } from './cx';
import { refresh } from './Box';

export type SfKey = 'all' | 'turf' | 'dirt';

export default function SfSwitch({ sectionId, items, label }: { sectionId: string; items: { key: SfKey; label: string }[]; label: string }) {
  const [on, setOn] = useState<SfKey>('all');
  const pick = (k: SfKey) => {
    setOn(k);
    document.getElementById(sectionId)?.setAttribute('data-sf', k);
    // 隠れていた表は幅0で測られているので、表示後に横スクロールの影などを測り直す
    requestAnimationFrame(refresh);
  };
  return (
    <div className={cx('sw')} role="group" aria-label={label}>
      {items.map((p) => (
        <button key={p.key} type="button" aria-pressed={on === p.key} className={cx('sw-b', p.key, on === p.key && 'on')} onClick={() => pick(p.key)}>
          {p.label}
        </button>
      ))}
    </div>
  );
}
