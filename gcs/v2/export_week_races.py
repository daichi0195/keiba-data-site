#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
今週のオープン以上のレース（トップの「今週の重賞」バナーと「今週のピックアップレース」、/races の同じ節）を
JRA-VAN の出馬表段階のデータ（keibaai-v2 の ops.race）から作り、gs://umadata/site/week_races.json に置く。
サイトは AI 予測と同じく 60 秒ごとに読み直すので、置いた時点でトップが切り替わる（再ビルド不要）。

- 対象の週：実行日を含む「火曜〜月曜」。木曜夜の出走馬名表、土日月の朝の出馬表の取得のあとに実行する
  （keibaai_v2/ops/week_races.sh と ops/raceday.sh から呼ぶ）
- 対象：平地（芝・ダート）で最若年条件がオープン（999）、格付けが G1〜G3・L・OP。障害は出さない（従来どおり）
- 過去10年データのページ（data/races/index.json）があるレースは slug を付ける。名前の正規化は generate_races.py と同じ

使い方:
  python export_week_races.py              # 書き出してアップロード
  python export_week_races.py --dry-run    # 標準出力に出すだけ
  python export_week_races.py --date 2026-12-05   # 基準日を指定（試験用）
"""
import argparse
import datetime as dt
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, '/Users/kubotataichi/keibaai_v2/etl')   # 朝バッチと同じ認証・課金の見張り (bqq → bqload の REST)
from generate_races import GRADES, VENUES, WEIGHT_TYPE, course_path, display_name, norm  # noqa: E402

PROJECT = 'keibaai-v2'
HERE = Path(__file__).resolve().parent
INDEX = HERE.parent.parent / 'data' / 'races' / 'index.json'
DST = 'gs://umadata/site/week_races.json'
ACCOUNT = 'umadata.daichi@gmail.com'   # gs://umadata に書けるのはこのアカウントだけ
JST = dt.timezone(dt.timedelta(hours=9))

# 競走種別コード（平地）→ 条件の表示
RACE_TYPE = {'11': '2歳', '12': '3歳', '13': '3歳以上', '14': '4歳以上'}


def week_of(day: dt.date):
    """day を含む火曜〜月曜"""
    start = day - dt.timedelta(days=(day.weekday() - 1) % 7)   # weekday: 月=0, 火=1
    return start, start + dt.timedelta(days=6)


def fetch(start: dt.date, end: dt.date):
    from bqq import query
    cols, rows, _ = query(f"""
      SELECT race_date, venue_code, race_no, race_name, race_name_short, grade_code, race_type_code,
             weight_type_code, surface, distance, track_code
      FROM `{PROJECT}.ops.race`
      WHERE race_date BETWEEN '{start}' AND '{end}' AND NOT IFNULL(is_cancelled, FALSE)
        AND surface IN ('turf', 'dirt') AND cond_code_youngest = '999' AND grade_code IN ('A', 'B', 'C', 'L', 'E', 'D')
      ORDER BY race_date, venue_code, race_no
    """, max_gb=1)
    out = []
    for r in rows:
        x = dict(zip(cols, r))
        x['race_date'] = dt.date.fromisoformat(x['race_date'])
        x['distance'] = int(x['distance'])   # REST は文字列で返す（course_path の内外回り判定は int で引く）
        out.append(x)
    return out


def build(rows):
    index = json.loads(INDEX.read_text()) if INDEX.exists() else []
    by_name = {}
    for r in index:
        by_name.setdefault(norm(r['name']), []).append(r)
    out = []
    for x in rows:
        name = display_name(x['race_name'])
        venue = VENUES.get(x['venue_code'])
        if not venue:
            continue
        # 同じ名前で競馬場まで合うものを優先（代替開催などで競馬場が違っても名前が合えば採る）
        cands = by_name.get(norm(name)) or by_name.get(norm(display_name(x['race_name_short'] or ''))) or []
        hit = next((r for r in cands if r['venue'] == venue), cands[0] if cands else None)
        grade = GRADES.get(x['grade_code'], 'OP')
        if grade not in ('G1', 'G2', 'G3', 'L', 'OP'):
            grade = 'OP'   # D（格付けのない重賞）はまれ。バッジは OP にしておく
        out.append({
            'date': x['race_date'].isoformat(),
            'venue': venue,
            'venueId': course_path(x).split('/')[2],
            'raceNo': int(x['race_no']),
            'name': hit['name'] if hit else name,
            'grade': grade,
            'surface': x['surface'],
            'distance': int(x['distance']),
            'condition': RACE_TYPE.get(x['race_type_code'] or '', ''),
            'weightType': WEIGHT_TYPE.get(x['weight_type_code'] or '', ''),
            **({'slug': hit['slug']} if hit else {}),
            'course': course_path(x),
        })
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--date', help='基準日 YYYY-MM-DD（既定は今日・日本時間）')
    a = ap.parse_args()
    day = dt.date.fromisoformat(a.date) if a.date else dt.datetime.now(JST).date()
    start, end = week_of(day)
    races = build(fetch(start, end))
    doc = {'generated_at': dt.datetime.now(JST).isoformat(timespec='seconds'), 'week': [start.isoformat(), end.isoformat()], 'races': races}
    body = json.dumps(doc, ensure_ascii=False, indent=1)
    print(f'week {start}〜{end}: {len(races)} races (slug {sum(1 for r in races if "slug" in r)})', file=sys.stderr)
    if a.dry_run:
        print(body)
        return
    if not races:
        # 出馬表がまだ無い（取得の失敗を含む）。前の週の JSON を消さずに残す（サイトは終わった週を出さない）
        print('races が 0 件のためアップロードしない', file=sys.stderr)
        return
    with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8') as f:
        f.write(body)
    subprocess.run(['gcloud', 'storage', 'cp', f.name, DST, '--content-type=application/json',
                    '--cache-control=no-cache', f'--account={ACCOUNT}', '--quiet'], check=True)
    Path(f.name).unlink(missing_ok=True)
    print(f'uploaded {DST}', file=sys.stderr)


if __name__ == '__main__':
    main()
