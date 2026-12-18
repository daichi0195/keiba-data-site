#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
騎手ページの「今週の騎乗馬」を作り、gs://umadata/site/week_rides.json に置く。
サイトは 10 分ごとに読み直すので、置いた時点で騎手ページに出る（再ビルド不要）。

- 今週：実行日を含む「火曜〜月曜」の出馬表（keibaai-v2 の ops.entry / ops.race）。
  木曜夜の出走馬名表（枠順なし）→ 金曜夜・当日朝の出馬表（枠順あり）→ レース後（人気・着順あり）の順に埋まる。
  ops.race を作り直すたびに export_week_races.py と一緒に呼ぶ
- コンビ・間隔・前走は core（中央のみ）から。地方・海外の出走は入っていない

使い方:
  python export_week_rides.py              # 書き出してアップロード
  python export_week_rides.py --dry-run    # 標準出力に出すだけ
  python export_week_rides.py --out x.json # ファイルに書くだけ（試験用）
  python export_week_rides.py --date 2026-12-12   # 基準日を指定（試験用）
"""
import argparse
import datetime as dt
import json
import subprocess
import sys
import tempfile
import unicodedata
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, '/Users/kubotataichi/keibaai_v2/etl')
from generate_races import GRADES, SEX, VENUES, course_path, display_name  # noqa: E402

PROJECT = 'keibaai-v2'
DST = 'gs://umadata/site/week_rides.json'
ACCOUNT = 'umadata.daichi@gmail.com'
JST = dt.timezone(dt.timedelta(hours=9))

AGE = {'11': '2歳', '12': '3歳', '13': '3歳以上', '14': '4歳以上', '18': '障害3歳以上', '19': '障害4歳以上'}
CLS = {'701': '新馬', '702': '未出走', '703': '未勝利', '005': '1勝クラス', '010': '2勝クラス', '016': '3勝クラス', '999': 'オープン'}
ABNORMAL = {'1': '取消', '2': '除外', '3': '除外', '4': '中止', '5': '失格'}

COLS = """e.race_id, e.race_date, e.horse_id, e.horse_name, e.frame_no, e.horse_no, e.sex_code, e.age, e.trainer_id,
  e.weight_carried_kg, e.jockey_id, e.abnormal_code, e.finish_pos, e.win_popularity_final,
  r.venue_code, r.race_no, r.race_name, r.race_name_short, r.grade_code, r.race_type_code, r.cond_code_youngest,
  r.surface, r.distance, r.track_code"""


def week_of(day: dt.date):
    start = day - dt.timedelta(days=(day.weekday() - 1) % 7)
    return start, start + dt.timedelta(days=6)


def q(sql, max_gb=2):
    from bqq import query
    cols, rows, _ = query(sql, max_gb=max_gb)
    return [dict(zip(cols, r)) for r in rows]


def num(v):
    try:
        n = int(float(v))
        return n if n > 0 else None
    except (TypeError, ValueError):
        return None


def race_name(x, short=False):
    """特別競走はレース名、それ以外は「2歳未勝利」の形"""
    nm = (x.get('race_name_short') if short else None) or x.get('race_name') or ''
    nm = unicodedata.normalize('NFKC', nm).strip()   # 全角英数（Ｌトレーナーカップ）を半角に
    if nm:
        return display_name(nm) if not short else nm
    return AGE.get(x.get('race_type_code') or '', '') + CLS.get(x.get('cond_code_youngest') or '', '')


def gap_of(days):
    if days is None:
        return '初出走'
    w = days // 7
    if days >= 180:
        return f'{round(days / 30.4)}か月'
    return '連闘' if w <= 1 else f'中{w - 1}週'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--out')
    ap.add_argument('--date')
    a = ap.parse_args()
    day = dt.date.fromisoformat(a.date) if a.date else dt.datetime.now(JST).date()
    start, end = week_of(day)

    where = "e.jockey_id IS NOT NULL AND e.jockey_id NOT IN ('', '00000') AND NOT IFNULL(r.is_cancelled, FALSE)"
    week = q(f"""SELECT {COLS} FROM `{PROJECT}.ops.entry` e JOIN `{PROJECT}.ops.race` r USING (race_id)
                 WHERE e.race_date BETWEEN '{start}' AND '{end}' AND {where}""")
    # 今週の結果：ops に着順が無ければ core の確定成績で埋める
    fin = {(x['race_id'], x['horse_id']): x for x in q(f"""SELECT e.race_id, e.horse_id, e.finish_pos, e.win_popularity_final, e.abnormal_code
               FROM `{PROJECT}.core.entry` e WHERE e.race_date BETWEEN '{start}' AND '{end}'""")}
    for x in week:
        c = fin.get((x['race_id'], x['horse_id']))
        if c and not num(x['finish_pos']):
            x.update(finish_pos=c['finish_pos'], win_popularity_final=c['win_popularity_final'], abnormal_code=c['abnormal_code'])

    # 過去走（コンビ・間隔・前走）
    hist = q(f"""SELECT e.horse_id, e.race_date, e.jockey_id, e.finish_pos, e.win_popularity_final, e.abnormal_code,
                   r.race_name, r.race_name_short, r.race_type_code, r.cond_code_youngest
                 FROM `{PROJECT}.core.entry` e JOIN `{PROJECT}.core.race` r USING (race_id)
                 WHERE e.race_date < '{end}' AND e.horse_id IN (
                   SELECT horse_id FROM `{PROJECT}.ops.entry` WHERE race_date BETWEEN '{start}' AND '{end}')""", max_gb=3)
    runs = defaultdict(list)
    for h in hist:
        if (h['abnormal_code'] or '0') in ('1', '2'):   # 取消・発走除外は走っていない
            continue
        runs[h['horse_id']].append(h)
    for v in runs.values():
        v.sort(key=lambda h: h['race_date'])
    trainers = {t['trainer_id']: t['name'] for t in q(f"SELECT trainer_id, name FROM `{PROJECT}.core.trainer`")}

    def ride(x):
        d = x['race_date']
        prev = [h for h in runs.get(x['horse_id'], []) if h['race_date'] < d]
        same = [h for h in prev if h['jockey_id'] == x['jockey_id']]
        p = prev[-1] if prev else None
        ab = ABNORMAL.get(x['abnormal_code'] or '')
        o = {
            'd': d, 'v': VENUES.get(x['venue_code'], ''), 'r': int(x['race_no']), 'n': race_name(x),
            'sf': x['surface'], 'dist': int(x['distance']), 'h': (x['horse_name'] or '').strip(),
            'sa': f"{SEX.get(x['sex_code'] or '', '')}{num(x['age']) or ''}",
            'w': float(x['weight_carried_kg']) if x['weight_carried_kg'] else None,
            't': (trainers.get(x['trainer_id']) or '').replace('\u3000', '').replace(' ', ''), 'tid': num(x['trainer_id']),
            'cb': [len(same), sum(1 for h in same if num(h['finish_pos']) == 1)],
            'gap': gap_of((dt.date.fromisoformat(d) - dt.date.fromisoformat(p['race_date'])).days if p else None),
        }
        g = GRADES.get(x['grade_code'] or '')
        if g in ('G1', 'G2', 'G3', 'L'):
            o['g'] = g
        if x['surface'] in ('turf', 'dirt') and x['venue_code'] in VENUES:
            o['c'] = course_path({**x, 'distance': int(x['distance'])})
        if num(x['frame_no']):
            o['f'], o['no'] = num(x['frame_no']), num(x['horse_no'])
        if p:
            o['pv'] = {'n': race_name(p, short=True), 'pop': num(p['win_popularity_final']), 'fin': num(p['finish_pos'])}
        if num(x['finish_pos']):
            o['fin'], o['pop'] = num(x['finish_pos']), num(x['win_popularity_final'])
        elif ab:
            o['st'] = ab
        return o

    out = defaultdict(lambda: {'week': []})
    for key, rows in (('week', week),):
        for x in sorted(rows, key=lambda x: (x['race_date'], x['venue_code'], int(x['race_no']))):
            jid = num(x['jockey_id'])
            if jid and x['venue_code'] in VENUES:
                out[str(jid)][key].append(ride(x))
    doc = {'generated_at': dt.datetime.now(JST).isoformat(timespec='seconds'),
           'week': [start.isoformat(), end.isoformat()], 'jockeys': out}
    body = json.dumps(doc, ensure_ascii=False, separators=(',', ':'))
    print(f'week {start}〜{end}: {len(week)} 騎乗 / {len(out)} 騎手 / {len(body.encode()) // 1024}KB', file=sys.stderr)
    if a.dry_run:
        print(body)
        return
    if a.out:
        Path(a.out).write_text(body, encoding='utf-8')
        return
    if not week:
        print('0 件のためアップロードしない', file=sys.stderr)
        return
    with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8') as f:
        f.write(body)
    subprocess.run(['gcloud', 'storage', 'cp', f.name, DST, '--content-type=application/json',
                    '--cache-control=no-cache', f'--account={ACCOUNT}', '--quiet'], check=True)
    Path(f.name).unlink(missing_ok=True)
    print(f'uploaded {DST}', file=sys.stderr)


if __name__ == '__main__':
    main()
