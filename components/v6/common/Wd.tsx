import type { ReactNode } from 'react';

/**
 * 曜日つきの日付の文字列（「12/19（土）」「11/28（土）・29（日）」など）の、土曜を青・日曜を赤にする。
 * サイト全体の決まり（2026-12-19 オーナー）：土曜＝水色、日曜＝赤。色は app/globals.css の --c-sat / --c-sun。
 */
export function Wd({ children }: { children: string }): ReactNode {
  return children.split(/(（[土日]）)/).map((p, i) =>
    p === '（土）' ? <span key={i} className="wd-sat">{p}</span> : p === '（日）' ? <span key={i} className="wd-sun">{p}</span> : p,
  );
}
