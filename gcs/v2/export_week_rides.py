#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
データページ（騎手・調教師・種牡馬・コース・レース）の「今週の出走」と「直近の成績（100件まで）」を作り、
gs://umadata/site/rides/<kind>/<key>.json に置く。サイトは 10 分ごとに読み直す（再ビルド不要）。

- 今週：実行日を含む「火曜〜月曜」の出馬表（keibaai-v2 の ops.entry / ops.race）。
  木曜夜の出走馬名表（枠順なし）→ 前日夜・当日朝の出馬表（枠順あり）→ レース後（人気・着順あり）の順に埋まる。
  ops を作り直すたびに呼ぶ（ops/raceday.sh など）
- 直近：確定成績（core.entry / core.race。火曜の週次取り込みで入る）。過去3年から新しい順に100件まで
- コンビ・間隔・前走は core（中央のみ）から。地方・海外の出走は入っていない
- kind: jockey / trainer / sire は 1行＝1出走、course は 1行＝1レース（勝ち馬つき）、race は /races/<slug> のレースの出走馬（今週あるときだけ）

使い方:
  python export_week_rides.py              # 書き出してアップロード
  python export_week_rides.py --out DIR    # DIR に書くだけ（試験用）
  python export_week_rides.py --date 2026-12-12   # 基準日を指定（試験用）
"""
import argparse
import datetime as dt
import json
import re
import subprocess
import sys
import tempfile
import unicodedata
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, '/Users/kubotataichi/keibaai_v2/etl')
from generate_races import GOING, GRADES, SEX, VENUES, course_path, display_name  # noqa: E402

PROJECT = 'keibaai-v2'
DST = 'gs://umadata/site/rides'
ACCOUNT = 'umadata.daichi@gmail.com'
JST = dt.timezone(dt.timedelta(hours=9))
LIB = HERE.parent.parent / 'lib'
RECENT = 100

AGE = {'11': '2歳', '12': '3歳', '13': '3歳以上', '14': '4歳以上', '18': '障害3歳以上', '19': '障害4歳以上'}
CLS = {'701': '新馬', '702': '未出走', '703': '未勝利', '005': '1勝クラス', '010': '2勝クラス', '016': '3勝クラス', '999': 'オープン'}
ABNORMAL = {'1': '取消', '2': '除外', '3': '除外', '4': '中止', '5': '失格'}

ECOLS = """e.race_id, e.race_date, e.horse_id, e.horse_name, e.frame_no, e.horse_no, e.sex_code, e.age, e.trainer_id,
  e.weight_carried_kg, e.jockey_id, e.abnormal_code, e.finish_pos, e.win_popularity_final, e.time_sec"""
RCOLS = """r.venue_code, r.race_no, r.race_name, r.race_name_short, r.grade_code, r.race_type_code, r.cond_code_youngest,
  r.surface, r.distance, r.track_code, r.n_runners, r.n_registered, r.turf_going_code, r.dirt_going_code"""


LIVE_PAY = {}   # (race_id, 馬番) → {'w': 単勝払戻, 'p': 複勝払戻}。live_results が埋める


def live_results(start: dt.date, end: dt.date):
    """gs://keibaai-v2-raw/jvdata_live/result/<YYYYMMDD>.txt（その日の確定済みレースの RA/SE/HR。Shift_JIS 固定長）から
    (race_id, horse_id) → 着順・人気・タイム・異常区分 を返す。ファイルが無い日は飛ばす。失敗しても書き出しは続ける。
    gcloud のアカウントは環境変数 CLOUDSDK_CORE_ACCOUNT（keibaai-v2 を読めるもの。呼び出し側のシェルが設定する）"""
    import subprocess
    import tempfile
    out = {}
    LIVE_PAY.clear()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(['gcloud', 'storage', 'cp', *[f'gs://keibaai-v2-raw/jvdata_live/result/{(start + dt.timedelta(days=i)):%Y%m%d}.txt' for i in range((end - start).days + 1)],
                            tmp + '/', '--project=keibaai-v2', '--quiet', '--continue-on-error'], capture_output=True, text=True, timeout=180)
            for f in sorted(Path(tmp).glob('*.txt')):
                for ln in f.read_bytes().split(b'\r\n'):
                    if ln[:2] == b'HR' and len(ln) >= 206:   # 払戻：単勝 3 件（102〜）・複勝 5 件（141〜）。各 13 バイト＝馬番 2＋払戻金 9＋人気 2
                        rid = ln[11:27].decode('ascii', 'replace')
                        for off, cnt, key in ((102, 3, 'w'), (141, 5, 'p')):
                            for i in range(cnt):
                                b = ln[off + i * 13: off + i * 13 + 13].decode('ascii', 'replace')
                                if b[:2].strip().isdigit() and int(b[:2]) > 0 and b[2:11].strip().isdigit() and int(b[2:11]) > 0:
                                    LIVE_PAY.setdefault((rid, int(b[:2])), {})[key] = int(b[2:11])
                        continue
                    if len(ln) < 400 or ln[:2] != b'SE':
                        continue
                    g = lambda o, n: ln[o:o + n].decode('ascii', 'replace').strip()  # noqa: E731
                    fin, ab, tm, pop = g(334, 2), g(331, 1), g(338, 4), g(363, 2)
                    if not (fin.isdigit() and int(fin) > 0) and ab in ('', '0'):
                        continue  # 着順がまだ無い行
                    sec = int(tm[0]) * 60 + int(tm[1:3]) + int(tm[3]) / 10 if tm.isdigit() and int(tm) > 0 else None
                    out[(g(11, 16), g(30, 10))] = {'finish_pos': int(fin) if fin.isdigit() and int(fin) > 0 else None,
                                                  'win_popularity_final': int(pop) if pop.isdigit() and int(pop) > 0 else None,
                                                  'abnormal_code': ab or '0', 'time_sec': sec}
    except Exception as e:  # noqa: BLE001
        print(f'WARN: 速報成績を読めなかった: {e}', flush=True)
    return out


def hhmm(v):
    """発走時刻を 'HH:MM' に（'1005' / '10:05:00' / 日時のどれでも）。分からなければ None"""
    import re as _re
    m = _re.search(r'(\d{1,2}):(\d{2})', str(v or '')) or _re.fullmatch(r'(\d{2})(\d{2})', str(v or '').strip())
    return f'{int(m.group(1)):02d}:{m.group(2)}' if m else None


def week_of(day: dt.date):
    start = day - dt.timedelta(days=(day.weekday() - 1) % 7)
    return start, start + dt.timedelta(days=6)


def q(sql, max_gb=3):
    """全ページを読む（bqq.query は最初のページしか返さない）"""
    import time
    import bqguard
    from bqload import LOCATION, api
    tag = sql.strip().splitlines()[0][:60]
    bqguard.check(tag)
    r = api('POST', '/queries', {'query': sql, 'useLegacySql': False, 'location': LOCATION,
                                 'maximumBytesBilled': str(int(max_gb * 1024 ** 3)), 'timeoutMs': 60000, 'maxResults': 20000})
    if 'error' in r:
        raise SystemExit('ERROR: ' + r['error']['message'])
    jid = r['jobReference']['jobId']
    while not r.get('jobComplete'):
        time.sleep(2)
        r = api('GET', f'/queries/{jid}?location={LOCATION}&timeoutMs=60000&maxResults=20000')
        if 'error' in r:
            raise SystemExit('ERROR: ' + r['error']['message'])
    bqguard.record(tag, r.get('totalBytesBilled', r.get('totalBytesProcessed', 0)))
    cols = [f['name'] for f in r['schema']['fields']]
    out = [dict(zip(cols, [c.get('v') for c in row['f']])) for row in r.get('rows', [])]
    while r.get('pageToken'):
        r = api('GET', f"/queries/{jid}?location={LOCATION}&maxResults=20000&pageToken={r['pageToken']}")
        if 'error' in r:
            raise SystemExit('ERROR: ' + r['error']['message'])
        out += [dict(zip(cols, [c.get('v') for c in row['f']])) for row in r.get('rows', [])]
    return out


def num(v):
    try:
        n = int(float(v))
        return n if n > 0 else None
    except (TypeError, ValueError):
        return None


def nfkc(s):
    return unicodedata.normalize('NFKC', s or '').strip()


def race_name(x, short=False):
    """特別競走はレース名、それ以外は「2歳未勝利」の形"""
    nm = nfkc((x.get('race_name_short') if short else None) or x.get('race_name'))
    if nm:
        return nm if short else display_name(nm)
    return AGE.get(x.get('race_type_code') or '', '') + CLS.get(x.get('cond_code_youngest') or '', '')


def gap_of(days):
    if days is None:
        return '初出走'
    if days >= 180:
        return f'{round(days / 30.4)}か月'
    w = days // 7
    return '連闘' if w <= 1 else f'中{w - 1}週'


def lib_list(kind):
    """lib/<kind>.ts の id と名前（ページがあるものだけ書き出す）"""
    src = (LIB / f'{kind}.ts').read_text(encoding='utf-8')
    return {int(m.group(1)): m.group(2) for m in re.finditer(r"\{\s*id:\s*(\d+),\s*name:\s*'([^']*)'", src)}


def course_key(x):
    if x['surface'] not in ('turf', 'dirt') or x['venue_code'] not in VENUES:
        return None
    return course_path({**x, 'distance': int(x['distance'])})


def time_str(sec):
    try:
        s = float(sec)
    except (TypeError, ValueError):
        return None
    if s <= 0:
        return None
    return f'{int(s // 60)}:{s % 60:04.1f}'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out')
    ap.add_argument('--date')
    a = ap.parse_args()
    day = dt.date.fromisoformat(a.date) if a.date else dt.datetime.now(JST).date()
    start, end = week_of(day)
    since = start - dt.timedelta(days=365 * 3)

    jockeys, trainers, sires = lib_list('jockeys'), lib_list('trainers'), lib_list('sires')
    sire_id = {nfkc(n): i for i, n in sires.items()}
    jname = {num(x['jockey_id']): nfkc(x['name']).replace(' ', '') for x in q(f"SELECT jockey_id, name FROM `{PROJECT}.core.jockey`")}
    tname = {num(x['trainer_id']): nfkc(x['name']).replace(' ', '') for x in q(f"SELECT trainer_id, name FROM `{PROJECT}.core.trainer`")}
    jname.update(jockeys)
    tname.update(trainers)

    where = "e.jockey_id IS NOT NULL AND e.jockey_id NOT IN ('', '00000') AND NOT IFNULL(r.is_cancelled, FALSE)"
    father = f"(SELECT father FROM `{PROJECT}.site.horse` h WHERE h.horse_id = SAFE_CAST(e.horse_id AS INT64)) AS father"
    week = q(f"""SELECT {ECOLS}, {RCOLS}, CAST(r.post_time AS STRING) AS post_time, {father} FROM `{PROJECT}.ops.entry` e JOIN `{PROJECT}.ops.race` r USING (race_id)
                 WHERE e.race_date BETWEEN '{start}' AND '{end}' AND {where}""")
    # 今週の結果：ops に着順が無ければ core の確定成績で埋める
    fin = {(x['race_id'], x['horse_id']): x for x in q(f"""SELECT e.race_id, e.horse_id, e.finish_pos, e.win_popularity_final, e.abnormal_code, e.time_sec
               FROM `{PROJECT}.core.entry` e WHERE e.race_date BETWEEN '{start}' AND '{end}'""")}
    for x in week:
        c = fin.get((x['race_id'], x['horse_id']))
        if c and not num(x['finish_pos']):
            x.update(finish_pos=c['finish_pos'], win_popularity_final=c['win_popularity_final'], abnormal_code=c['abnormal_code'], time_sec=c['time_sec'])

    # 開催中の速報成績（JV-Link 0B12。ops/results_hourly.sh が 1 時間ごとに GCS へ置く）を重ねる。core に入るのは火曜なので、それまではこれが結果
    live = live_results(start, end)
    for x in week:
        c = live.get((x['race_id'], x['horse_id']))
        if c and not num(x['finish_pos']):
            x.update(c)
    print(f'速報成績: {len(live)} 頭分', flush=True)

    # 過去走（コンビ・間隔・前走）：今週出走する馬だけ
    hist = q(f"""SELECT e.horse_id, e.race_date, e.jockey_id, e.finish_pos, e.win_popularity_final, e.abnormal_code,
                   r.race_name, r.race_name_short, r.race_type_code, r.cond_code_youngest
                 FROM `{PROJECT}.core.entry` e JOIN `{PROJECT}.core.race` r USING (race_id)
                 WHERE e.race_date < '{end}' AND e.horse_id IN (
                   SELECT horse_id FROM `{PROJECT}.ops.entry` WHERE race_date BETWEEN '{start}' AND '{end}')""")
    runs = defaultdict(list)
    for h in hist:
        if (h['abnormal_code'] or '0') in ('1', '2'):   # 取消・発走除外は走っていない
            continue
        runs[h['horse_id']].append(h)
    for v in runs.values():
        v.sort(key=lambda h: h['race_date'])

    # 払戻（単勝・複勝）：(race_id, 馬番) → 円。回収率の集計用。確定分は core.payout、開催中は速報の HR
    pay = {}
    for r in q(f"""SELECT race_id, bet_type, combination, payout_yen FROM `{PROJECT}.core.payout`
                    WHERE race_date >= '{since}' AND bet_type IN ('win', 'place') AND payout_yen > 0"""):
        if (r['combination'] or '').isdigit():
            pay.setdefault((r['race_id'], int(r['combination'])), {})['w' if r['bet_type'] == 'win' else 'p'] = int(r['payout_yen'])
    for k, v in LIVE_PAY.items():
        pay.setdefault(k, v)
    print(f'払戻: {len(pay)} 件（うち速報 {len(LIVE_PAY)}）', flush=True)

    def base(x):
        o = {'d': x['race_date'], 'v': VENUES.get(x['venue_code'], ''), 'r': int(x['race_no']), 'n': race_name(x),
             'sf': x['surface'], 'dist': int(x['distance'])}
        g = GRADES.get(x['grade_code'] or '')
        if g in ('G1', 'G2', 'G3', 'L'):
            o['g'] = g
        c = course_key(x)
        if c:
            o['c'] = c
        return o

    def runner(x):
        jid, tid = num(x['jockey_id']), num(x['trainer_id'])
        o = {'h': nfkc(x['horse_name']), 'j': jname.get(jid, ''), 't': tname.get(tid, '')}
        if jid in jockeys:
            o['jid'] = jid
        if tid in trainers:
            o['tid'] = tid
        sid = sire_id.get(nfkc(x.get('father')))
        if x.get('father'):
            o['s'] = nfkc(x['father'])
        if sid:
            o['sid'] = sid
        if num(x['frame_no']):
            o['f'], o['no'] = num(x['frame_no']), num(x['horse_no'])
        if num(x['finish_pos']):
            o['fin'], o['pop'] = num(x['finish_pos']), num(x['win_popularity_final'])
            py = pay.get((x['race_id'], num(x['horse_no']) or 0))
            if py and o['fin'] == 1 and py.get('w'):
                o['wp'] = py['w']
            if py and py.get('p'):
                o['pp'] = py['p']
        elif ABNORMAL.get(x['abnormal_code'] or ''):
            o['st'] = ABNORMAL[x['abnormal_code']]
        return o

    def ride(x):
        d = x['race_date']
        prev = [h for h in runs.get(x['horse_id'], []) if h['race_date'] < d]
        same = [h for h in prev if h['jockey_id'] == x['jockey_id']]
        p = prev[-1] if prev else None
        o = {**base(x), **runner(x),
             'pt': hhmm(x.get('post_time')),
             'sa': f"{SEX.get(x['sex_code'] or '', '')}{num(x['age']) or ''}",
             'w': float(x['weight_carried_kg']) if x['weight_carried_kg'] else None,
             'cb': [len(same), sum(1 for h in same if num(h['finish_pos']) == 1)],
             'gap': gap_of((dt.date.fromisoformat(d) - dt.date.fromisoformat(p['race_date'])).days if p else None)}
        if p:
            o['pv'] = {'n': race_name(p, short=True), 'pop': num(p['win_popularity_final']), 'fin': num(p['finish_pos'])}
        return o

    docs = {k: defaultdict(lambda: {'week': [], 'recent': []}) for k in ('jockey', 'trainer', 'sire', 'course', 'race')}
    # レース別ページ（/races/<slug>）：今週あるオープン以上のレースを data/races/index.json と名前で突き合わせる（export_week_races.py と同じ規則）
    import export_week_races as wr
    race_slug = {}
    seen = set()
    for x in week:
        if x['race_id'] in seen:
            continue
        seen.add(x['race_id'])
        if x['surface'] in ('turf', 'dirt') and x['cond_code_youngest'] == '999' and (x['grade_code'] or '') in ('A', 'B', 'C', 'L', 'E', 'D') and x['venue_code'] in VENUES:
            hit = wr.build([{**x, 'race_date': dt.date.fromisoformat(x['race_date']), 'distance': int(x['distance']), 'weight_type_code': None}])
            if hit and hit[0].get('slug'):
                race_slug[x['race_id']] = hit[0]['slug']
    all_slugs = [r['slug'] for r in json.loads(wr.INDEX.read_text())] if wr.INDEX.exists() else []
    order = lambda x: (x['race_date'], x['venue_code'], int(x['race_no']), num(x['horse_no']) or 99)
    # 今週の出走は発走の早い順（同じ日の中で競馬場をまたいで並べる。2026-12-19 オーナー）
    week_order = lambda x: (x['race_date'], hhmm(x.get('post_time')) or '99:99', x['venue_code'], int(x['race_no']), num(x['horse_no']) or 99)
    races = {}
    for x in sorted(week, key=week_order):
        if x['venue_code'] not in VENUES:
            continue
        o = ride(x)
        jid, tid, sid = o.get('jid'), o.get('tid'), o.get('sid')
        if jid:
            docs['jockey'][str(jid)]['week'].append(o)
        if tid:
            docs['trainer'][str(tid)]['week'].append(o)
        if sid:
            docs['sire'][str(sid)]['week'].append(o)
        if x['race_id'] in race_slug:
            docs['race'][race_slug[x['race_id']]]['week'].append(o)
        ck = course_key(x)
        if ck:
            rc = races.setdefault(x['race_id'], {**base(x), 'nr': 0, '_ck': ck})
            rc['nr'] += 1
            if num(x['finish_pos']) == 1:
                rc['win'] = {**runner(x), 'time': time_str(x['time_sec'])}
    for rc in races.values():
        ck = rc.pop('_ck')
        rc.pop('c', None)
        docs['course'][ck]['week'].append(rc)

    # 直近の成績：過去3年から新しい順に 100 件まで（kind ごと）
    def recent(kind, part, extra=''):
        return q(f"""SELECT {ECOLS}, {RCOLS}, {father} FROM `{PROJECT}.core.entry` e JOIN `{PROJECT}.core.race` r USING (race_id)
                     WHERE e.race_date >= '{since}' AND e.race_date < '{start}' AND {where} AND IFNULL(e.abnormal_code, '0') NOT IN ('1', '2') {extra}
                     QUALIFY ROW_NUMBER() OVER (PARTITION BY {part} ORDER BY e.race_date DESC, r.race_no DESC, e.horse_no) <= {RECENT}""", max_gb=5)

    def slim(x):
        o = {**base(x), **runner(x)}
        o.pop('s', None)
        return o

    for x in sorted(recent('jockey', 'e.jockey_id'), key=order, reverse=True):
        jid = num(x['jockey_id'])
        if jid in jockeys:
            docs['jockey'][str(jid)]['recent'].append(slim(x))
    for x in sorted(recent('trainer', 'e.trainer_id'), key=order, reverse=True):
        tid = num(x['trainer_id'])
        if tid in trainers:
            docs['trainer'][str(tid)]['recent'].append(slim(x))
    names = ', '.join("'" + n.replace("'", "\\'") + "'" for n in sires.values())
    sub = f"(SELECT father FROM `{PROJECT}.site.horse` h WHERE h.horse_id = SAFE_CAST(e.horse_id AS INT64))"
    for x in sorted(recent('sire', sub, f'AND {sub} IN ({names})'), key=order, reverse=True):
        sid = sire_id.get(nfkc(x.get('father')))
        if sid:
            docs['sire'][str(sid)]['recent'].append(slim(x))
    # コース：1行＝1レース（勝ち馬）
    wins = q(f"""SELECT {ECOLS}, {RCOLS}, CAST(NULL AS STRING) AS father FROM `{PROJECT}.core.entry` e JOIN `{PROJECT}.core.race` r USING (race_id)
                 WHERE e.race_date >= '{start - dt.timedelta(days=365 * 6)}' AND e.race_date < '{start}' AND e.finish_pos = 1 AND r.surface IN ('turf', 'dirt')
                 QUALIFY DENSE_RANK() OVER (PARTITION BY r.venue_code, r.surface, r.distance, r.track_code ORDER BY e.race_date DESC, r.race_no DESC) <= {RECENT}""", max_gb=5)
    for x in sorted(wins, key=order, reverse=True):
        ck = course_key(x)
        if not ck or len(docs['course'][ck]['recent']) >= RECENT:
            continue
        o = base(x)
        o.pop('c', None)
        going = GOING.get((x['turf_going_code'] if x['surface'] == 'turf' else x['dirt_going_code']) or '')
        docs['course'][ck]['recent'].append({**o, 'nr': num(x['n_runners']), **({'going': going} if going else {}),
                                             'win': {**runner(x), 'time': time_str(x['time_sec'])}})

    meta = {'generated_at': dt.datetime.now(JST).isoformat(timespec='seconds'), 'week': [start.isoformat(), end.isoformat()]}
    root = Path(a.out) if a.out else Path(tempfile.mkdtemp())
    n = 0
    for kind, d in docs.items():
        (root / kind).mkdir(parents=True, exist_ok=True)
        keys = set(d)
        if kind == 'race':     # 全レース分を書く（今週ないレースの古い出走馬を消すため）。馬番順
            keys |= set(all_slugs)
            for v in d.values():
                v['week'].sort(key=lambda o: o.get('no') or 99)
        elif kind != 'course':   # ページがある全員分を書く（今週の出走が無い人の古い「今週」を消すため）
            keys |= {str(i) for i in {'jockey': jockeys, 'trainer': trainers, 'sire': sires}[kind]}
        for key in keys:
            name = key.strip('/').replace('courses/', '').replace('/', '__') if kind == 'course' else key
            (root / kind / f'{name}.json').write_text(json.dumps({**meta, **d[key]}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            n += 1
    print(f'week {start}〜{end}: {len(week)} 出走 / ' + ' / '.join(f'{k} {len(v)}' for k, v in docs.items()) + f' / {n} files', file=sys.stderr)
    if a.out:
        return
    if not week and not wins:
        print('0 件のためアップロードしない', file=sys.stderr)
        return
    subprocess.run(['gcloud', 'storage', 'rsync', '-r', str(root), DST, '--content-type=application/json',
                    '--cache-control=no-cache', f'--account={ACCOUNT}', '--quiet'], check=True)
    print(f'uploaded {DST}', file=sys.stderr)


if __name__ == '__main__':
    main()
