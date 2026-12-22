#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
generate_*.py が書き出した out/ の JSON に、検索意図に合わせた追加項目を書き足す（docs/seo/gap_analysis.md）。

- 種牡馬: profile（父・母父・生年・生産地）、notable_progeny（代表産駒）、distance_surface_stats（芝・ダート別の距離帯成績）
- 騎手: profile（生年月日・免許取得日）、graded_wins（重賞勝ち一覧）、sire_stats（種牡馬別成績）
- 調教師: profile、graded_wins、age_stats（馬齢別）、active_horses（現役の主な管理馬）
- コース: course_profile（回り・内外回り・重賞）、finish_stats（上がり3F・勝ちタイム）、gate_stats_by_condition（良／道悪の枠順）

集計はすべてローカルの DuckDB。BigQuery を使うのは --fetch の種牡馬血統（core.breeding_horse、約15MB）だけ。

使い方:
  python generate_extras.py --fetch   # 種牡馬の父・母父を data/sire_pedigree.parquet に取得（weekly.sh では localdb fetch の後）
  python generate_extras.py           # out/ の JSON に追記
"""
import datetime as dt
import json
import sys
import unicodedata
from pathlib import Path

import duckdb

from localdb import DATA_DIR, OUT_DIR, as_of_date

YEARS = 3
GRADE_ORDER = {'G1': 1, 'G2': 2, 'G3': 3}
SEX_LABEL = {1: '牡', 2: '牝', 3: 'セ'}

# generate_*.py と同じ13項目（サイトの ConditionCard / RankingTable がそのまま使える形）
STAT_COLS = """
  COUNT(*) AS races,
  SUM(CASE WHEN rr.finish_position = 1 THEN 1 ELSE 0 END) AS wins,
  SUM(CASE WHEN rr.finish_position = 2 THEN 1 ELSE 0 END) AS places_2,
  SUM(CASE WHEN rr.finish_position = 3 THEN 1 ELSE 0 END) AS places_3,
  ROUND(AVG(CASE WHEN rr.finish_position = 1 THEN 1 ELSE 0 END) * 100, 1) AS win_rate,
  ROUND(AVG(CASE WHEN rr.finish_position <= 2 THEN 1 ELSE 0 END) * 100, 1) AS quinella_rate,
  ROUND(AVG(CASE WHEN rr.finish_position <= 3 THEN 1 ELSE 0 END) * 100, 1) AS place_rate,
  ROUND(SUM(CASE WHEN rr.finish_position = 1 THEN rr.win ELSE 0 END) / (COUNT(*) * 100) * 100, 1) AS win_payback,
  ROUND(SUM(CASE WHEN rr.finish_position <= 3 THEN rr.place ELSE 0 END) / (COUNT(*) * 100) * 100, 1) AS place_payback,
  ROUND(AVG(rr.popularity), 1) AS avg_popularity,
  ROUND(AVG(rr.finish_position), 1) AS avg_rank,
  quantile_disc(rr.popularity, 0.5) AS median_popularity,
  quantile_disc(rr.finish_position, 0.5) AS median_rank
"""

# 種牡馬の芝・ダート別距離帯（サイトの「得意距離」カード）
DISTANCE_BANDS = [
    ('〜1200m', 0, 1200),
    ('1300〜1400m', 1201, 1400),
    ('1500〜1600m', 1401, 1600),
    ('1700〜1800m', 1601, 1800),
    ('1900〜2000m', 1801, 2000),
    ('2100〜2400m', 2001, 2400),
    ('2500m〜', 2401, 9999),
]


def fetch_sire_pedigree():
    """種牡馬の父・母父・生産地を BigQuery から取得（約15MB の読み取り）"""
    from google.cloud import bigquery
    import pyarrow.parquet as pq
    client = bigquery.Client(project='keibaai-v2')
    # p2〜p6 は父系（父の父、その父…）。系統の判定（sire_line_of）に使う
    sql = """
    SELECT s.name, b.birth_year, b.birthplace, b.import_kubun, f.name AS father, mf.name AS damsire,
           f2.name AS p2, f3.name AS p3, f4.name AS p4, f5.name AS p5, f6.name AS p6
    FROM `keibaai-v2.site.sire` s
    JOIN `keibaai-v2.core.breeding_horse` b USING (breeding_id)
    LEFT JOIN `keibaai-v2.core.breeding_horse` f ON f.breeding_id = b.sire_id
    LEFT JOIN `keibaai-v2.core.breeding_horse` d ON d.breeding_id = b.dam_id
    LEFT JOIN `keibaai-v2.core.breeding_horse` mf ON mf.breeding_id = d.sire_id
    LEFT JOIN `keibaai-v2.core.breeding_horse` f2 ON f2.breeding_id = f.sire_id
    LEFT JOIN `keibaai-v2.core.breeding_horse` f3 ON f3.breeding_id = f2.sire_id
    LEFT JOIN `keibaai-v2.core.breeding_horse` f4 ON f4.breeding_id = f3.sire_id
    LEFT JOIN `keibaai-v2.core.breeding_horse` f5 ON f5.breeding_id = f4.sire_id
    LEFT JOIN `keibaai-v2.core.breeding_horse` f6 ON f6.breeding_id = f5.sire_id
    """
    job = client.query(sql, job_config=bigquery.QueryJobConfig(maximum_bytes_billed=2 * 10**9))
    table = job.result().to_arrow()
    pq.write_table(table, DATA_DIR / 'sire_pedigree.parquet')
    print(f'  sire_pedigree {table.num_rows} rows ({(job.total_bytes_billed or 0) / 1e6:.0f} MB billed)')


def years_ago(d, n):
    """n 年前の同じ日（2月29日は2月28日に寄せる）"""
    try:
        return d.replace(year=d.year - n)
    except ValueError:
        return d.replace(year=d.year - n, day=28)


def connect():
    con = duckdb.connect()
    for t in ['race_master', 'race_result', 'jockey', 'trainer']:
        con.execute(f"CREATE VIEW {t} AS SELECT * FROM '{DATA_DIR / (t + '.parquet')}'")
    # 種牡馬名の別名（localdb.py と同じ。JRA-VAN のカナ表記 → サイトの表記）。
    # これが無いと American Pharoah などの extras が 0 件になる
    aliases = {k: v for k, v in json.loads((Path(__file__).parent / 'sire_aliases.json').read_text(encoding='utf-8')).items() if not k.startswith('_')}
    q = lambda x: x.replace("'", "''")
    case = ' '.join(f"WHEN '{q(k)}' THEN '{q(v)}'" for k, v in aliases.items())
    if case:
        con.execute(f"CREATE VIEW horse AS SELECT * REPLACE (CASE father {case} ELSE father END AS father, "
                    f"CASE mf {case} ELSE mf END AS mf) FROM '{DATA_DIR / 'horse.parquet'}'")
    else:
        con.execute(f"CREATE VIEW horse AS SELECT * FROM '{DATA_DIR / 'horse.parquet'}'")
    ped = DATA_DIR / 'sire_pedigree.parquet'
    if ped.exists():
        con.execute(f"CREATE VIEW sire_pedigree AS SELECT * FROM '{ped}'")
    else:
        con.execute("CREATE VIEW sire_pedigree AS SELECT NULL::VARCHAR AS name, NULL::BIGINT AS birth_year, NULL::VARCHAR AS birthplace, NULL::VARCHAR AS import_kubun, NULL::VARCHAR AS father, NULL::VARCHAR AS damsire, NULL::VARCHAR AS p2, NULL::VARCHAR AS p3, NULL::VARCHAR AS p4, NULL::VARCHAR AS p5, NULL::VARCHAR AS p6 WHERE false")
    return con


def rows(con, sql, params=None):
    cur = con.execute(sql, params or [])
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def jsonable(v):
    if isinstance(v, (dt.date, dt.datetime)):
        return v.isoformat()[:10]
    if isinstance(v, float) and v != v:  # NaN
        return None
    return v


def clean(obj):
    if isinstance(obj, dict):
        # レース名は全角英数（ＮＨＫ など）を半角に揃える
        return {k: (unicodedata.normalize('NFKC', v) if k == 'race_name' and isinstance(v, str)
                    else [unicodedata.normalize('NFKC', t) for t in v] if k == 'titles' and isinstance(v, list)
                    else clean(v)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [clean(v) for v in obj]
    return jsonable(obj)


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def save(path, data):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(clean(data), f, ensure_ascii=False, indent=2)


# ---------------------------------------------------------------------------
# 重賞勝ち一覧（騎手・調教師）
# ---------------------------------------------------------------------------
def graded_wins(con, col, entity_id, since, limit=30):
    return rows(con, f"""
      SELECT rm.race_date AS date, rm.race_name, rm.grade, rm.venue_name AS venue, rm.surface, rm.distance,
             rr.horse_id, rr.horse_name, rr.jockey_name, rr.trainer_name, rr.popularity
      FROM race_master rm JOIN race_result rr USING (race_id)
      WHERE rr.{col} = ? AND rr.finish_position = 1 AND rm.grade IN ('G1','G2','G3') AND rm.race_date >= ?
      ORDER BY rm.race_date DESC
      LIMIT {limit}
    """, [entity_id, since])


def profile_of(con, table, id_col, entity_id):
    r = rows(con, f"SELECT birth_date, license_date, region FROM {table} WHERE {id_col} = ?", [entity_id])
    return r[0] if r else {}


# ---------------------------------------------------------------------------
# 種牡馬
# ---------------------------------------------------------------------------
_AGE_BASELINE = {}


def age_baseline(con, since):
    """全出走馬（平地）の馬齢別の複勝率。種牡馬ページの「早熟？晩成？」で産駒の数値と並べる基準。
    2歳戦は新馬・未勝利が中心で素質馬ほど好走しやすく、上位の種牡馬はほぼ全て「2歳が高い」形になるため、
    早熟・晩成の判定はせず数値の比較だけを出す"""
    if since not in _AGE_BASELINE:
        r = rows(con, """
          SELECT AVG(CASE WHEN rr.age = 2 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) * 100 AS a2,
                 AVG(CASE WHEN rr.age = 3 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) * 100 AS a3,
                 AVG(CASE WHEN rr.age >= 4 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) * 100 AS a4
          FROM race_master rm JOIN race_result rr USING (race_id)
          WHERE rm.race_date >= ? AND rm.surface IN ('芝', 'ダート')
        """, [since])[0]
        _AGE_BASELINE[since] = {'2歳': round(r['a2'], 1), '3歳': round(r['a3'], 1), '4歳以上': round(r['a4'], 1)}
    return _AGE_BASELINE[since]


def growth_rates(con, name, since):
    """産駒の馬齢別（2歳／3歳／4歳以上・平地）の複勝率と、全出走馬の同じ値"""
    r = rows(con, """
      SELECT CASE WHEN rr.age = 2 THEN '2歳' WHEN rr.age = 3 THEN '3歳' ELSE '4歳以上' END AS age,
             COUNT(*) AS races,
             ROUND(AVG((rr.finish_position BETWEEN 1 AND 3)::INT) * 100, 1) AS place_rate
      FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
      WHERE h.father = ? AND rm.race_date >= ? AND rm.surface IN ('芝', 'ダート')
      GROUP BY 1 ORDER BY 1
    """, [name, since])
    base = age_baseline(con, since)
    return [{**x, 'all_place_rate': base.get(x['age'])} for x in r]


# 父系の系統（近い祖先から順に照合し、最初に当たったもの）。名前は JRA-VAN の繁殖馬名（国内登録はカナ、海外は英字）
SIRE_LINES = [
    (('サンデーサイレンス', 'Sunday Silence'), 'サンデーサイレンス系'),
    (('キングマンボ', 'Kingmambo'), 'キングマンボ系'),
    (('ロベルト', 'Roberto'), 'ロベルト系'),
    (('ストームキャット', 'Storm Cat'), 'ストームキャット系'),
    (('エーピーインディ', 'A.P. Indy'), 'エーピーインディ系'),
    (('デピュティミニスター', 'Deputy Minister'), 'デピュティミニスター系'),
    (('ダンジグ', 'Danzig'), 'ダンジグ系'),
    (('サドラーズウェルズ', "Sadler's Wells"), 'サドラーズウェルズ系'),
    (('ヌレイエフ', 'Nureyev'), 'ヌレイエフ系'),
    (('リファール', 'Lyphard'), 'リファール系'),
    (('ヴァイスリージェント', 'Vice Regent'), 'ヴァイスリージェント系'),
    (('ミスタープロスペクター', 'Mr. Prospector'), 'ミスタープロスペクター系'),
    (('ヘイロー', 'Halo'), 'ヘイロー系'),
    (('ノーザンダンサー', 'Northern Dancer'), 'ノーザンダンサー系'),
    (('ボールドルーラー', 'Bold Ruler'), 'ボールドルーラー系'),
    (('ヘイルトゥリーズン', 'Hail to Reason'), 'ヘイルトゥリーズン系'),
    (('グレイソヴリン', 'Grey Sovereign'), 'グレイソヴリン系'),
    (('ニアークティック', 'Nearctic'), 'ニアークティック系'),
    (('ナスルーラ', 'Nasrullah'), 'ナスルーラ系'),
]
_LINE_OF = {n: label for names, label in SIRE_LINES for n in names}
_KANA = __import__('re').compile(r'^[゠-ヿ・ー]+$')


def sire_line_of(p):
    """{'name': 'ロベルト系', 'via': 'スクリーンヒーロー'}。父が系統の祖そのもの、または父が英字名のときは via なし"""
    chain = [p.get(k) for k in ('father', 'p2', 'p3', 'p4', 'p5', 'p6')]
    for i, a in enumerate(chain):
        if a and a in _LINE_OF:
            via = chain[0] if i > 0 and chain[0] and _KANA.match(chain[0]) else None
            return {'name': _LINE_OF[a], 'via': via}
    return None


# 早熟・晩成：2歳と4歳以上の複勝率（全出走馬を1とした指数）の比。上位の種牡馬ほど2歳が高く出る（素質馬の多い新馬・未勝利が中心）ので、
# 全体の成績水準が近い種牡馬と比べる：log(4歳以上の指数/2歳の指数) を log(全体の指数) で回帰し、その残差で判定する
GROWTH_MIN = 30          # 2歳・4歳以上それぞれの出走数の下限
GROWTH_CUTS = (-0.35, -0.15, 0.15, 0.35)
GROWTH_LABELS = ['早熟', 'やや早熟', '標準', 'やや晩成', '晩成']
GENDER_MIN = 100         # 牡馬・牝馬それぞれの出走数の下限（50だと少数の偏りで「優勢」が出すぎる）
GENDER_CUTS = (-0.25, -0.10, 0.10, 0.25)
GENDER_LABELS = ['牡馬が優勢', 'やや牡馬が優勢', '差分なし', 'やや牝馬が優勢', '牝馬が優勢']
_MODELS = {}


def pos_of(x, cuts):
    return 1 + sum(1 for c in cuts if x > c)


def sire_models(con, since):
    """全種牡馬の馬齢別・性別の複勝率と、成長の回帰式（週1回の集計で毎回作り直す）"""
    if since in _MODELS:
        return _MODELS[since]
    import math
    base = rows(con, """
      SELECT AVG((rr.finish_position BETWEEN 1 AND 3)::INT) AS b,
             AVG(CASE WHEN rr.age = 2 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) AS b2,
             AVG(CASE WHEN rr.age >= 4 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) AS b4,
             AVG(CASE WHEN rr.sex = 2 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) AS bf,
             AVG(CASE WHEN rr.sex <> 2 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) AS bm
      FROM race_master rm JOIN race_result rr USING (race_id)
      WHERE rm.race_date >= ? AND rm.surface IN ('芝', 'ダート')
    """, [since])[0]
    per = rows(con, """
      SELECT h.father, COUNT(*) AS n,
             SUM((rr.age = 2)::INT) AS n2, SUM((rr.age >= 4)::INT) AS n4,
             SUM((rr.sex = 2)::INT) AS nf, SUM((rr.sex <> 2)::INT) AS nm,
             AVG((rr.finish_position BETWEEN 1 AND 3)::INT) AS a,
             AVG(CASE WHEN rr.age = 2 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) AS a2,
             AVG(CASE WHEN rr.age >= 4 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) AS a4,
             AVG(CASE WHEN rr.sex = 2 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) AS af,
             AVG(CASE WHEN rr.sex <> 2 THEN (rr.finish_position BETWEEN 1 AND 3)::INT END) AS am
      FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
      WHERE rm.race_date >= ? AND rm.surface IN ('芝', 'ダート') AND h.father IS NOT NULL
      GROUP BY h.father
    """, [since])
    per = {r['father']: r for r in per}
    pts = [(math.log(r['a'] / base['b']), math.log((r['a4'] / base['b4']) / (r['a2'] / base['b2'])), min(r['n'], 3000))
           for r in per.values() if r['n2'] >= GROWTH_MIN and r['n4'] >= GROWTH_MIN and r['a2'] and r['a4'] and r['a']]
    sw = sum(w for _, _, w in pts)
    mx = sum(w * x for x, _, w in pts) / sw
    my = sum(w * y for _, y, w in pts) / sw
    slope = sum(w * (x - mx) * (y - my) for x, y, w in pts) / sum(w * (x - mx) ** 2 for x, _, w in pts)
    _MODELS[since] = {'base': base, 'per': per, 'a': my - slope * mx, 'b': slope}
    return _MODELS[since]


def growth_trend(con, name, since):
    import math
    m = sire_models(con, since)
    r, base = m['per'].get(name), m['base']
    if not r or r['n2'] < GROWTH_MIN or r['n4'] < GROWTH_MIN or not r['a2'] or not r['a4']:
        return None
    score = math.log((r['a4'] / base['b4']) / (r['a2'] / base['b2'])) - (m['a'] + m['b'] * math.log(r['a'] / base['b']))
    pos = pos_of(score, GROWTH_CUTS)
    return {'pos': pos, 'label': GROWTH_LABELS[pos - 1], 'score': round(score, 2),
            'place_rate_2': round(r['a2'] * 100, 1), 'place_rate_4': round(r['a4'] * 100, 1),
            'all_place_rate_2': round(base['b2'] * 100, 1), 'all_place_rate_4': round(base['b4'] * 100, 1)}


def gender_trend(con, name, since):
    """牡馬（セン馬を含む）と牝馬の複勝率を、全出走馬の牡馬・牝馬それぞれと比べた指数の比で判定"""
    import math
    m = sire_models(con, since)
    r, base = m['per'].get(name), m['base']
    if not r or r['nf'] < GENDER_MIN or r['nm'] < GENDER_MIN or not r['af'] or not r['am']:
        return None
    score = math.log((r['af'] / base['bf']) / (r['am'] / base['bm']))
    pos = pos_of(score, GENDER_CUTS)
    return {'pos': pos, 'label': GENDER_LABELS[pos - 1], 'score': round(score, 2),
            'male_races': r['nm'], 'female_races': r['nf'],
            'male_place_rate': round(r['am'] * 100, 1), 'female_place_rate': round(r['af'] * 100, 1),
            'all_male_place_rate': round(base['bm'] * 100, 1), 'all_female_place_rate': round(base['bf'] * 100, 1)}


PROGENY_SINCE = dt.date(2019, 1, 1)  # ローカル DB の最初のレース日。代表産駒はこの日以降の成績で選ぶ
PROGENY_LIMIT = 20
_CROP_BASE = {}


def crop_stats(con, name, as_of):
    """世代（生年）別の勝ち上がり率：JRA で出走した産駒のうち、JRA で1勝以上した割合。全出走馬の同じ値と並べる。
    2017年生まれ（2019年デビュー）から。3歳の年が終わっていない世代は途中の値（complete=False）"""
    if as_of not in _CROP_BASE:
        first, last = PROGENY_SINCE.year - 2, as_of.year - 2
        per = rows(con, """
          WITH h AS (
            SELECT rr.horse_id, any_value(h.father) AS father, year(any_value(h.birth_date)) AS crop,
                   MAX((rr.finish_position = 1)::INT) AS won,
                   MAX((rr.finish_position = 1 AND rm.grade IN ('G1','G2','G3'))::INT) AS graded
            FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
            GROUP BY rr.horse_id
          )
          SELECT father, crop, COUNT(*) AS starters, SUM(won) AS winners, SUM(graded) AS graded_winners
          FROM h WHERE crop BETWEEN ? AND ? AND father IS NOT NULL GROUP BY ROLLUP (crop, father)
        """, [first, last])
        base = {r['crop']: r for r in per if r['father'] is None and r['crop'] is not None}
        by = {}
        for r in per:
            if r['father'] is not None:
                b = base[r['crop']]
                by.setdefault(r['father'], []).append({
                    'crop': r['crop'], 'starters': r['starters'], 'winners': r['winners'], 'graded_winners': r['graded_winners'],
                    'rate': round(r['winners'] / r['starters'] * 100, 1),
                    'all_rate': round(b['winners'] / b['starters'] * 100, 1),
                    'complete': r['crop'] + 3 < as_of.year,
                })
        _CROP_BASE[as_of] = by
    return sorted(_CROP_BASE[as_of].get(name, []), key=lambda r: -r['crop'])


def distance_change_stats(con, name, since):
    """前走からの距離変更（短縮・同距離・延長）。前走・今走とも平地（芝・ダート）"""
    return rows(con, f"""
      WITH r AS (
        SELECT rr.*, rm.race_date, rm.surface, rm.distance,
               LAG(rm.distance) OVER (PARTITION BY rr.horse_id ORDER BY rm.race_date, rm.race_id) AS prev_distance,
               LAG(rm.surface) OVER (PARTITION BY rr.horse_id ORDER BY rm.race_date, rm.race_id) AS prev_surface
        FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
        WHERE h.father = ?
      )
      SELECT CASE WHEN rr.distance < rr.prev_distance THEN '距離短縮' WHEN rr.distance = rr.prev_distance THEN '同距離' ELSE '距離延長' END AS category,
             {STAT_COLS}
      FROM r rr
      WHERE rr.race_date >= ? AND rr.surface IN ('芝', 'ダート') AND rr.prev_surface IN ('芝', 'ダート')
      GROUP BY 1
      ORDER BY CASE category WHEN '距離短縮' THEN 1 WHEN '同距離' THEN 2 ELSE 3 END
    """, [name, since])


# 種牡馬の条件別を「全体・芝・ダート」で出す（2026-12-22、上位サイトは条件別をほぼ全て芝・ダートに分けている）。
# 区切りは generate_sires.py の各集計（クラス・脚質・枠・馬体重・性別・馬齢）、距離変更は distance_change_stats と同じ。
# 人気はコースページ（generate_courses.py）と同じ7区分。出走間隔は前走（障害を含む全レース）からの週数（中n週）
SPLIT_DIMS = {
    'class': ['G1', 'G2', 'G3', 'オープン', '3勝', '2勝', '1勝', '未勝利', '新馬'],
    'running_style': ['escape', 'lead', 'pursue', 'close'],
    'gate': [1, 2, 3, 4, 5, 6, 7, 8],
    'popularity': ['1番人気', '2番人気', '3番人気', '4番人気', '5番人気', '6〜9番人気', '10番人気以下'],
    'interval': ['連闘・中1週', '中2〜3週', '中4〜8週', '中9週〜半年', '半年以上'],
    'horse_weight': ['400kg以下', '401-420kg', '421-440kg', '441-460kg', '461-480kg', '481-500kg', '501-520kg', '521-540kg', '541kg以上'],
    'gender': ['牡馬', '牝馬', 'セン馬'],
    'age': ['2歳', '3歳', '4歳', '5歳', '6歳-'],
    'distance_change': ['距離短縮', '同距離', '距離延長'],
    'track_condition': ['良', '稍重', '重', '不良'],
    # 距離帯（芝・ダートの距離帯別と同じ区切り）。全体は平地（芝・ダート）だけ。牡馬はセン馬を含む
    'distance_band': [b[0] for b in DISTANCE_BANDS],
    'distance_band_male': [b[0] for b in DISTANCE_BANDS],
    'distance_band_female': [b[0] for b in DISTANCE_BANDS],
}
_SPLIT_READY = set()


def prepare_sire_runs(con, since):
    """全種牡馬の出走（集計期間内）に、条件の区分を付けた一時テーブル sire_runs を1回だけ作る"""
    if since in _SPLIT_READY:
        return
    con.execute("DROP TABLE IF EXISTS sire_runs")
    band = ("CASE WHEN surface IN ('芝', 'ダート') THEN CASE "
            + ' '.join(f"WHEN distance BETWEEN {lo} AND {hi} THEN '{label}'" for label, lo, hi in DISTANCE_BANDS) + ' END END')
    con.execute(f"""
      CREATE TEMP TABLE sire_runs AS
      WITH allr AS (
        SELECT rr.*, rm.race_date, rm.surface, rm.distance, rm.grade, rm.race_class, rm.entry_count, rm.track_condition,
               h.father,
               LAG(rm.race_date) OVER w AS prev_date,
               LAG(rm.distance) OVER w AS prev_distance,
               LAG(rm.surface) OVER w AS prev_surface,
               RANK() OVER (PARTITION BY rr.race_id ORDER BY rr.last_3f_time ASC NULLS FIRST) AS last_3f_rank  -- generate_sires（BigQuery 互換で NULL が先）と同じ順位にする
        FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
        WINDOW w AS (PARTITION BY rr.horse_id ORDER BY rm.race_date, rm.race_id)
      ),
      c AS (
        SELECT *, string_split(corner_positions, '-') AS ca FROM allr
        WHERE race_date >= ? AND father IS NOT NULL
      )
      SELECT race_id, father, surface, finish_position, popularity, win, place,
        CASE WHEN grade IN ('G1','G2','G3') THEN grade
             WHEN race_class = 'オープン' AND grade IS NULL THEN 'オープン'
             WHEN race_class = '３勝クラス' THEN '3勝' WHEN race_class = '２勝クラス' THEN '2勝' WHEN race_class = '１勝クラス' THEN '1勝'
             WHEN race_class IN ('未勝利', '新馬') THEN race_class END AS d_class,
        CASE WHEN corner_positions IS NULL OR corner_positions = '' THEN NULL
             WHEN TRY_CAST(ca[1] AS INT) = 1 OR TRY_CAST(ca[2] AS INT) = 1 OR TRY_CAST(ca[3] AS INT) = 1 THEN 'escape'
             WHEN COALESCE(TRY_CAST(ca[len(ca)] AS INT), 999) <= CEIL(entry_count / 3.0) THEN 'lead'
             WHEN COALESCE(TRY_CAST(ca[len(ca)] AS INT), 999) <= CEIL(2 * entry_count / 3.0) AND last_3f_rank <= 3 THEN 'pursue'
             WHEN COALESCE(TRY_CAST(ca[len(ca)] AS INT), 999) > CEIL(2 * entry_count / 3.0) AND last_3f_rank <= 3 THEN 'close' END AS d_running_style,
        CASE WHEN bracket_number BETWEEN 1 AND 8 THEN bracket_number END AS d_gate,
        CASE WHEN popularity BETWEEN 1 AND 5 THEN popularity || '番人気' WHEN popularity BETWEEN 6 AND 9 THEN '6〜9番人気'
             WHEN popularity >= 10 THEN '10番人気以下' END AS d_popularity,
        CASE WHEN prev_date IS NULL THEN NULL
             WHEN (date_diff('day', prev_date, race_date) // 7) - 1 <= 1 THEN '連闘・中1週'
             WHEN (date_diff('day', prev_date, race_date) // 7) - 1 <= 3 THEN '中2〜3週'
             WHEN (date_diff('day', prev_date, race_date) // 7) - 1 <= 8 THEN '中4〜8週'
             WHEN (date_diff('day', prev_date, race_date) // 7) - 1 <= 25 THEN '中9週〜半年'
             ELSE '半年以上' END AS d_interval,
        CASE WHEN horse_weight IS NULL THEN NULL WHEN horse_weight <= 400 THEN '400kg以下'
             WHEN horse_weight <= 420 THEN '401-420kg' WHEN horse_weight <= 440 THEN '421-440kg' WHEN horse_weight <= 460 THEN '441-460kg'
             WHEN horse_weight <= 480 THEN '461-480kg' WHEN horse_weight <= 500 THEN '481-500kg' WHEN horse_weight <= 520 THEN '501-520kg'
             WHEN horse_weight <= 540 THEN '521-540kg' ELSE '541kg以上' END AS d_horse_weight,
        CASE sex WHEN 1 THEN '牡馬' WHEN 2 THEN '牝馬' WHEN 3 THEN 'セン馬' END AS d_gender,
        CASE WHEN age BETWEEN 2 AND 5 THEN age || '歳' WHEN age >= 6 THEN '6歳-' END AS d_age,
        CASE WHEN surface NOT IN ('芝', 'ダート') OR prev_surface NOT IN ('芝', 'ダート') OR prev_distance IS NULL THEN NULL
             WHEN distance < prev_distance THEN '距離短縮' WHEN distance = prev_distance THEN '同距離' ELSE '距離延長' END AS d_distance_change,
        CASE track_condition WHEN '良' THEN '良' WHEN '稍' THEN '稍重' WHEN '重' THEN '重' WHEN '不' THEN '不良' END AS d_track_condition,
        {band} AS d_distance_band,
        CASE WHEN sex <> 2 THEN {band} END AS d_distance_band_male,
        CASE WHEN sex = 2 THEN {band} END AS d_distance_band_female
      FROM c
    """, [since])
    _SPLIT_READY.add(since)


def sire_split_stats(con, name, since):
    """条件別の「全体・芝・ダート」。{'all': {dim: [...]}, 'turf': {...}, 'dirt': {...}}。行は key ＋13項目"""
    prepare_sire_runs(con, since)
    out = {'all': {}, 'turf': {}, 'dirt': {}}
    for dim, order in SPLIT_DIMS.items():
        got = rows(con, f"""
          SELECT CASE WHEN GROUPING(surface) = 1 THEN 'all' WHEN surface = '芝' THEN 'turf' ELSE 'dirt' END AS sf,
                 d_{dim} AS key, {STAT_COLS}
          FROM sire_runs rr
          WHERE father = ? AND d_{dim} IS NOT NULL
          GROUP BY GROUPING SETS ((d_{dim}), (surface, d_{dim}))
          HAVING GROUPING(surface) = 1 OR surface IN ('芝', 'ダート')
        """, [name])
        for sf in out:
            by = {r['key']: r for r in got if r['sf'] == sf}
            out[sf][dim] = [{k: v for k, v in by[o].items() if k != 'sf'} for o in order if o in by]
    return out


def sire_extras(con, data, since, as_of):
    name = data['name']
    data['growth_rates'] = growth_rates(con, name, since)
    data['growth_trend'] = growth_trend(con, name, since)
    data['gender_trend'] = gender_trend(con, name, since)
    ped = rows(con, "SELECT * FROM sire_pedigree WHERE name = ?", [name])
    if ped:
        p = ped[0]
        data['profile'] = {
            'father': p['father'], 'damsire': p['damsire'], 'birth_year': p['birth_year'],
            'birthplace': p['birthplace'], 'imported': str(p['import_kubun'] or '0') != '0',
            'sire_line': sire_line_of(p),
        }
        if p['birth_year']:
            data['birth_year'] = p['birth_year']  # 生成側は仮の値（2002）が入っている

    # 代表産駒：2019年以降の G1 勝利数 → 重賞勝利数 → 勝利数の順（オーナー指示 2026-11-20）
    progeny = rows(con, f"""
      WITH r AS (
        SELECT rr.horse_id, rr.horse_name, h.sex, h.birth_date, h.mf, rr.finish_position, rm.grade, rm.race_name, rm.race_date
        FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
        WHERE h.father = ? AND rm.race_date >= ?
      )
      SELECT horse_id, any_value(horse_name) AS horse_name, any_value(sex) AS sex, any_value(birth_date) AS birth_date,
             any_value(mf) AS damsire,
             COUNT(*) AS races,
             SUM(CASE WHEN finish_position = 1 THEN 1 ELSE 0 END) AS wins,
             SUM(CASE WHEN finish_position = 1 AND grade = 'G1' THEN 1 ELSE 0 END) AS g1_wins,
             SUM(CASE WHEN finish_position = 1 AND grade IN ('G1','G2','G3') THEN 1 ELSE 0 END) AS graded_wins,
             list(CASE WHEN finish_position = 1 AND grade IN ('G1','G2','G3') THEN grade || ' ' || race_name END ORDER BY grade, race_date DESC) AS titles,
             MAX(race_date) AS last_date
      FROM r GROUP BY horse_id
      HAVING SUM(CASE WHEN finish_position = 1 THEN 1 ELSE 0 END) > 0
      ORDER BY g1_wins DESC, graded_wins DESC, wins DESC, races ASC, horse_id  -- horse_id：同順位の並びを毎回同じにする
      LIMIT {PROGENY_LIMIT}
    """, [name, PROGENY_SINCE])
    for p in progeny:
        p['titles'] = [t for t in (p['titles'] or []) if t][:3]
        p['sex'] = SEX_LABEL.get(p['sex'], '')
        p['birth_year'] = p['birth_date'].year if p['birth_date'] else None
        p['age'] = as_of.year - p['birth_date'].year if p['birth_date'] else None
        del p['birth_date']
    data['notable_progeny'] = progeny
    data['notable_progeny_since'] = PROGENY_SINCE

    # 芝・ダート別の距離帯（全体／牡馬（セン馬を含む）／牝馬）
    band_case = 'CASE ' + ' '.join(f"WHEN rm.distance BETWEEN {lo} AND {hi} THEN '{label}'" for label, lo, hi in DISTANCE_BANDS) + ' END'
    order_case = 'CASE ' + ' '.join(f"WHEN rm.distance BETWEEN {lo} AND {hi} THEN {i}" for i, (_, lo, hi) in enumerate(DISTANCE_BANDS)) + ' END'

    def bands(surface, sex_cond=''):
        return rows(con, f"""
          SELECT {band_case} AS category, {STAT_COLS}
          FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
          WHERE h.father = ? AND rm.surface = ? AND rm.race_date >= ? {sex_cond}
          GROUP BY category, {order_case} ORDER BY {order_case}
        """, [name, surface, since])

    data['distance_surface_stats'] = {'turf': bands('芝'), 'dirt': bands('ダート')}
    data['distance_surface_sex_stats'] = {
        'male': {'turf': bands('芝', 'AND rr.sex <> 2'), 'dirt': bands('ダート', 'AND rr.sex <> 2')},
        'female': {'turf': bands('芝', 'AND rr.sex = 2'), 'dirt': bands('ダート', 'AND rr.sex = 2')},
    }
    data['distance_change_stats'] = distance_change_stats(con, name, since)
    data['crop_stats'] = crop_stats(con, name, as_of)
    # 条件別の全体・芝・ダート（2026-12-22）。最後に回し、失敗してもほかの追加項目は残す
    try:
        data['split_stats'] = sire_split_stats(con, name, since)
    except Exception as e:
        print(f'  ⚠️  split_stats {name}: {e}', file=sys.stderr)


# ---------------------------------------------------------------------------
# 騎手
# ---------------------------------------------------------------------------
CENTRAL_VENUES = ('東京', '中山', '阪神', '京都')
OTEUMA_LIMIT = 20
G1_SINCE = dt.date(2019, 1, 1)

# 騎手の追加判定（道悪・人気薄・ローカル・乗り替わり）。
# 騎手の成績は「どんな馬に乗ったか」で大きく変わる（道悪の日に有力馬の騎乗が多い、ローカルでは人気馬が集まる等）。
# そこで条件ごとに「単勝オッズから見込まれる複勝数」に対する実際の複勝数（実績÷見込み）を出し、条件どうしで比べる。
# 指数は log(実績÷見込み) の比。cuts で5段階。件数が少ないと偶然の差が大きいので最低騎乗数を高めに置く
JOCKEY_TRENDS = {
    # key: (ラベル5段階, cuts, 最低騎乗数)
    'wet': (['道悪が苦手', 'やや道悪が苦手', '標準', 'やや道悪が得意', '道悪が得意'], (-0.20, -0.10, 0.10, 0.20), 150),
    'longshot': (['人気薄は走らない', '人気薄はやや走らない', '標準', '人気薄でもやや走る', '人気薄でも走る'], (-0.20, -0.10, 0.10, 0.20), 200),
    'local': (['中央4場が得意', 'やや中央4場が得意', '差分なし', 'ややローカルが得意', 'ローカルが得意'], (-0.20, -0.10, 0.10, 0.20), 150),
    'change': (['継続騎乗が得意', 'やや継続騎乗が得意', '差分なし', 'やや乗り替わりが得意', '乗り替わりが得意'], (-0.20, -0.10, 0.10, 0.20), 150),
}
_JOCKEY_MODEL = {}


def jockey_runs_sql(since_param=True):
    """平地の騎乗（前走の騎手つき）。prev_jockey は同じ馬の前走（障害も含む全レース）の騎手、
    rode_before はその騎手が以前にこの馬に乗ったことがあるか"""
    return """
      WITH allr AS (
        SELECT rr.*, rm.race_date, rm.surface, rm.venue_name, rm.track_condition, rm.race_class,
               LAG(rr.jockey_id) OVER (PARTITION BY rr.horse_id ORDER BY rm.race_date, rm.race_id) AS prev_jockey,
               COUNT(*) OVER (PARTITION BY rr.horse_id, rr.jockey_id ORDER BY rm.race_date, rm.race_id
                              ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS rode_before
        FROM race_master rm JOIN race_result rr USING (race_id)
      )
      SELECT *, CASE WHEN prev_jockey IS NULL THEN '初出走'
                     WHEN prev_jockey = jockey_id THEN '継続騎乗'
                     WHEN rode_before > 0 THEN '乗り替わり（再騎乗）'
                     ELSE '乗り替わり（初騎乗）' END AS ride_kind
      FROM allr
      WHERE race_date >= ? AND surface IN ('芝', 'ダート') AND finish_position > 0
    """


def jockey_model(con, since):
    """全騎手の 実績÷見込み を条件別に集計（1回だけ計算してキャッシュ）"""
    if since in _JOCKEY_MODEL:
        return _JOCKEY_MODEL[since]
    con.execute(f"CREATE OR REPLACE TEMP TABLE jk_runs AS {jockey_runs_sql()}", [since])
    con.execute("""
      CREATE OR REPLACE TEMP TABLE jk_runs_e AS
      WITH b AS (SELECT *, LEAST(ROUND(LN(odds) * 8), 60) AS ob FROM jk_runs WHERE odds > 0),
           e AS (SELECT ob, AVG(CASE WHEN finish_position <= 3 THEN 1 ELSE 0 END) AS ep FROM b GROUP BY ob)
      SELECT b.*, e.ep, CASE WHEN finish_position <= 3 THEN 1 ELSE 0 END AS p FROM b JOIN e USING (ob)
    """)
    cv = "('" + "','".join(CENTRAL_VENUES) + "')"
    r = rows(con, f"""
      SELECT jockey_id,
        SUM(CASE WHEN track_condition <> '良' THEN 1 ELSE 0 END) AS n_wet,
        SUM(CASE WHEN track_condition = '良' THEN 1 ELSE 0 END) AS n_good,
        SUM(CASE WHEN track_condition <> '良' THEN p END) / SUM(CASE WHEN track_condition <> '良' THEN ep END) AS ae_wet,
        SUM(CASE WHEN track_condition = '良' THEN p END) / SUM(CASE WHEN track_condition = '良' THEN ep END) AS ae_good,
        SUM(CASE WHEN popularity >= 6 THEN 1 ELSE 0 END) AS n_longshot,
        SUM(CASE WHEN popularity >= 6 THEN p END) / SUM(CASE WHEN popularity >= 6 THEN ep END) AS ae_longshot,
        SUM(CASE WHEN venue_name NOT IN {cv} THEN 1 ELSE 0 END) AS n_local,
        SUM(CASE WHEN venue_name IN {cv} THEN 1 ELSE 0 END) AS n_central,
        SUM(CASE WHEN venue_name NOT IN {cv} THEN p END) / SUM(CASE WHEN venue_name NOT IN {cv} THEN ep END) AS ae_local,
        SUM(CASE WHEN venue_name IN {cv} THEN p END) / SUM(CASE WHEN venue_name IN {cv} THEN ep END) AS ae_central,
        SUM(CASE WHEN ride_kind LIKE '乗り替わり%' THEN 1 ELSE 0 END) AS n_change,
        SUM(CASE WHEN ride_kind = '継続騎乗' THEN 1 ELSE 0 END) AS n_keep,
        SUM(CASE WHEN ride_kind LIKE '乗り替わり%' THEN p END) / SUM(CASE WHEN ride_kind LIKE '乗り替わり%' THEN ep END) AS ae_change,
        SUM(CASE WHEN ride_kind = '継続騎乗' THEN p END) / SUM(CASE WHEN ride_kind = '継続騎乗' THEN ep END) AS ae_keep
      FROM jk_runs_e GROUP BY jockey_id
    """)
    base = rows(con, f"""
      SELECT ROUND(AVG(CASE WHEN track_condition <> '良' THEN p END) * 100, 1) AS wet,
             ROUND(AVG(CASE WHEN track_condition = '良' THEN p END) * 100, 1) AS good,
             ROUND(AVG(CASE WHEN popularity >= 6 THEN p END) * 100, 1) AS longshot,
             ROUND(AVG(CASE WHEN venue_name NOT IN {cv} THEN p END) * 100, 1) AS local,
             ROUND(AVG(CASE WHEN venue_name IN {cv} THEN p END) * 100, 1) AS central,
             ROUND(AVG(CASE WHEN ride_kind LIKE '乗り替わり%' THEN p END) * 100, 1) AS change,
             ROUND(AVG(CASE WHEN ride_kind = '継続騎乗' THEN p END) * 100, 1) AS keep
      FROM jk_runs_e
    """)[0]
    _JOCKEY_MODEL[since] = ({x['jockey_id']: x for x in r}, base)
    return _JOCKEY_MODEL[since]


def jockey_trends(con, jid, since):
    """道悪・人気薄・ローカル・乗り替わりの判定。各条件の複勝率と、実績÷見込みの比（ratio）を返す"""
    import math
    by, base = jockey_model(con, since)
    m = by.get(jid)
    if not m:
        return {}
    rates = rows(con, f"""
      SELECT ROUND(AVG(CASE WHEN track_condition <> '良' THEN p END) * 100, 1) AS wet,
             ROUND(AVG(CASE WHEN track_condition = '良' THEN p END) * 100, 1) AS good,
             ROUND(AVG(CASE WHEN popularity >= 6 THEN p END) * 100, 1) AS longshot,
             ROUND(SUM(CASE WHEN popularity >= 6 AND finish_position <= 3 THEN place ELSE 0 END) / NULLIF(SUM(CASE WHEN popularity >= 6 THEN 1 ELSE 0 END), 0), 1) AS longshot_payback,
             ROUND(AVG(CASE WHEN venue_name NOT IN ('{"','".join(CENTRAL_VENUES)}') THEN p END) * 100, 1) AS local,
             ROUND(AVG(CASE WHEN venue_name IN ('{"','".join(CENTRAL_VENUES)}') THEN p END) * 100, 1) AS central,
             ROUND(AVG(CASE WHEN ride_kind LIKE '乗り替わり%' THEN p END) * 100, 1) AS change,
             ROUND(AVG(CASE WHEN ride_kind = '継続騎乗' THEN p END) * 100, 1) AS keep,
             -- 乗った馬の単勝オッズから見込まれる複勝率（判定の基準）
             ROUND(AVG(CASE WHEN track_condition <> '良' THEN ep END) * 100, 1) AS exp_wet,
             ROUND(AVG(CASE WHEN track_condition = '良' THEN ep END) * 100, 1) AS exp_good,
             ROUND(AVG(CASE WHEN popularity >= 6 THEN ep END) * 100, 1) AS exp_longshot,
             ROUND(AVG(CASE WHEN venue_name NOT IN ('{"','".join(CENTRAL_VENUES)}') THEN ep END) * 100, 1) AS exp_local,
             ROUND(AVG(CASE WHEN venue_name IN ('{"','".join(CENTRAL_VENUES)}') THEN ep END) * 100, 1) AS exp_central,
             ROUND(AVG(CASE WHEN ride_kind LIKE '乗り替わり%' THEN ep END) * 100, 1) AS exp_change,
             ROUND(AVG(CASE WHEN ride_kind = '継続騎乗' THEN ep END) * 100, 1) AS exp_keep
      FROM jk_runs_e WHERE jockey_id = ?
    """, [jid])[0]
    spec = {
        # key: (ae_a, ae_b(None=1), n_a, n_b, 表示の rate_a, rate_b)
        'wet': ('ae_wet', 'ae_good', 'n_wet', 'n_good', 'wet', 'good'),
        'longshot': ('ae_longshot', None, 'n_longshot', None, 'longshot', None),
        'local': ('ae_local', 'ae_central', 'n_local', 'n_central', 'local', 'central'),
        'change': ('ae_change', 'ae_keep', 'n_change', 'n_keep', 'change', 'keep'),
    }
    out = {}
    for k, (a, b, na, nb, ra, rb) in spec.items():
        labels, cuts, min_n = JOCKEY_TRENDS[k]
        if (m[na] or 0) < min_n or (nb and (m[nb] or 0) < min_n) or not m[a] or (b and not m[b]):
            continue
        idx = math.log(m[a] / (m[b] if b else 1.0))
        pos = pos_of(idx, cuts)
        out[k] = {
            'pos': pos, 'label': labels[pos - 1], 'index': round(idx, 3),
            'ratio': round(m[a] / (m[b] if b else 1.0) * 100, 1),
            'races_a': m[na], 'races_b': m[nb] if nb else None,
            'rate_a': rates[ra], 'rate_b': rates[rb] if rb else None,
            'exp_a': rates['exp_' + ra], 'exp_b': rates['exp_' + rb] if rb else None,
            'all_rate_a': base[ra], 'all_rate_b': base[rb] if rb else None,
        }
        if k == 'longshot':
            out[k]['payback'] = rates['longshot_payback']
    return out


def ride_change_stats(con, jid, since):
    jockey_model(con, since)
    return rows(con, f"""
      SELECT ride_kind AS category, {STAT_COLS}
      FROM jk_runs rr WHERE jockey_id = ?
      GROUP BY 1
      ORDER BY CASE category WHEN '継続騎乗' THEN 1 WHEN '乗り替わり（初騎乗）' THEN 2 WHEN '乗り替わり（再騎乗）' THEN 3 ELSE 4 END
    """, [jid])


def jockey_extras(con, data, since, as_of):
    jid = int(data['id'])
    data['profile'] = profile_of(con, 'jockey', 'jockey_id', jid)
    data['graded_wins'] = graded_wins(con, 'jockey_id', jid, since)
    data['sire_stats'] = rows(con, f"""
      SELECT h.father AS name, {STAT_COLS}
      FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
      WHERE rr.jockey_id = ? AND rm.race_date >= ? AND h.father IS NOT NULL
      GROUP BY h.father
      ORDER BY wins DESC, place_rate DESC, races DESC
      LIMIT 50
    """, [jid, since])
    for i, r in enumerate(data['sire_stats'], 1):
        r['rank'] = i
    data['jockey_trends'] = jockey_trends(con, jid, since)
    data['ride_change_stats'] = ride_change_stats(con, jid, since)

    # お手馬：直近3年間にこの騎手で勝った馬。G1 → 重賞 → 勝利数 → 騎乗数の順
    horses = rows(con, f"""
      WITH r AS (
        SELECT rr.horse_id, rr.horse_name, h.sex, h.birth_date, h.father, rr.trainer_name, rr.finish_position, rm.grade, rm.race_name, rm.race_date
        FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
        WHERE rr.jockey_id = ? AND rm.race_date >= ?
      )
      SELECT horse_id, any_value(horse_name) AS horse_name, any_value(sex) AS sex, any_value(birth_date) AS birth_date,
             any_value(father) AS father, arg_max(trainer_name, race_date) AS trainer,
             COUNT(*) AS races,
             SUM(CASE WHEN finish_position = 1 THEN 1 ELSE 0 END) AS wins,
             SUM(CASE WHEN finish_position = 1 AND grade = 'G1' THEN 1 ELSE 0 END) AS g1_wins,
             SUM(CASE WHEN finish_position = 1 AND grade IN ('G1','G2','G3') THEN 1 ELSE 0 END) AS graded_wins,
             list(CASE WHEN finish_position = 1 AND grade IN ('G1','G2','G3') THEN grade || ' ' || race_name END ORDER BY grade, race_date DESC) AS titles,
             MAX(race_date) AS last_date
      FROM r GROUP BY horse_id
      HAVING SUM(CASE WHEN finish_position = 1 THEN 1 ELSE 0 END) > 0
      ORDER BY g1_wins DESC, graded_wins DESC, wins DESC, races DESC
      LIMIT {OTEUMA_LIMIT}
    """, [jid, since])
    for h in horses:
        h['titles'] = [t for t in (h['titles'] or []) if t][:3]
        h['sex'] = SEX_LABEL.get(h['sex'], '')
        h['birth_year'] = h['birth_date'].year if h['birth_date'] else None
        del h['birth_date']
    data['notable_horses'] = horses

    # 2019年以降の G1 勝ち（新しい順）
    data['g1_wins'] = rows(con, """
      SELECT rm.race_date AS date, rm.race_name, rm.venue_name AS venue, rm.surface, rm.distance, rr.horse_id, rr.horse_name, rr.popularity
      FROM race_master rm JOIN race_result rr USING (race_id)
      WHERE rr.jockey_id = ? AND rr.finish_position = 1 AND rm.grade = 'G1' AND rm.race_date >= ?
      ORDER BY rm.race_date DESC
    """, [jid, G1_SINCE])
    data['g1_wins_since'] = G1_SINCE


# ---------------------------------------------------------------------------
# 調教師
# ---------------------------------------------------------------------------
EAST_VENUES = ('東京', '中山', '福島', '新潟')
WEST_VENUES = ('京都', '阪神', '中京', '小倉')
# 調教師の追加判定。騎手と同じく「単勝オッズから見込まれる複勝数」に対する実績の比で比べ、管理馬の人気の偏りを補正する
TRAINER_TRENDS = {
    'early': (['2歳戦は割引', '2歳戦はやや割引', '標準', '2歳戦からやや走る', '2歳戦から走る'], (-0.24, -0.12, 0.12, 0.24), 100),
    'away': (['遠征は割引', '遠征はやや割引', '差分なし', '遠征でもやや走る', '遠征でも走る'], (-0.20, -0.10, 0.10, 0.20), 100),
    'change': (['継続騎乗で走る', '継続騎乗でやや走る', '差分なし', '乗り替わりでやや走る', '乗り替わりで走る'], (-0.20, -0.10, 0.10, 0.20), 150),
    'longshot': (['人気薄は走らない', '人気薄はやや走らない', '標準', '人気薄でもやや走る', '人気薄でも走る'], (-0.20, -0.10, 0.10, 0.20), 200),
}
_TRAINER_MODEL = {}


def trainer_trends(con, tid, since):
    """2歳戦（仕上がりの早さ）・遠征・乗り替わり・人気薄の判定（管理馬の 実績÷見込み を条件どうしで比べる）"""
    import math
    jockey_model(con, since)
    if since not in _TRAINER_MODEL:
        east = "('" + "','".join(EAST_VENUES) + "')"
        west = "('" + "','".join(WEST_VENUES) + "')"
        con.execute(f"""
          CREATE OR REPLACE TEMP TABLE tr_runs AS
          SELECT *,
            CASE WHEN (stable_region = '美浦' AND venue_name IN {west}) OR (stable_region = '栗東' AND venue_name IN {east}) THEN 'away'
                 WHEN (stable_region = '美浦' AND venue_name IN {east}) OR (stable_region = '栗東' AND venue_name IN {west}) THEN 'home' END AS trip
          FROM jk_runs_e
        """)
        conds = {
            'early': ("age = 2", "age >= 3"),
            'away': ("trip = 'away'", "trip = 'home'"),
            'change': ("ride_kind LIKE '乗り替わり%'", "ride_kind = '継続騎乗'"),
            'longshot': ("popularity >= 6", None),
        }
        cols = []
        for k, (ca, cb) in conds.items():
            for side, c in (('a', ca), ('b', cb)):
                if not c:
                    continue
                cols += [f"SUM(CASE WHEN {c} THEN 1 ELSE 0 END) AS n_{k}_{side}",
                         f"SUM(CASE WHEN {c} THEN p END) AS p_{k}_{side}",
                         f"SUM(CASE WHEN {c} THEN ep END) AS e_{k}_{side}",
                         f"SUM(CASE WHEN {c} AND finish_position <= 3 THEN place ELSE 0 END) AS pay_{k}_{side}"]
        r = rows(con, f"SELECT trainer_id, {', '.join(cols)} FROM tr_runs GROUP BY trainer_id")
        allr = rows(con, f"SELECT {', '.join(cols)} FROM tr_runs")[0]
        _TRAINER_MODEL[since] = ({x['trainer_id']: x for x in r}, allr, conds)
    by, allr, conds = _TRAINER_MODEL[since]
    m = by.get(tid)
    if not m:
        return {}
    out = {}
    pct = lambda num, den: round(num / den * 100, 1) if den else None
    for k, (ca, cb) in conds.items():
        labels, cuts, min_n = TRAINER_TRENDS[k]
        na, nb = m[f'n_{k}_a'], (m[f'n_{k}_b'] if cb else None)
        if (na or 0) < min_n or (cb and (nb or 0) < min_n) or not m[f'e_{k}_a'] or not m[f'p_{k}_a']:
            continue
        ae_a = m[f'p_{k}_a'] / m[f'e_{k}_a']
        ae_b = (m[f'p_{k}_b'] / m[f'e_{k}_b']) if cb else 1.0
        if not ae_b:
            continue
        # 全厩舎でも同じ向きの差がある（2歳戦はオッズより走りやすい等）ので、全体の比を差し引いて判定する
        all_a = allr[f'p_{k}_a'] / allr[f'e_{k}_a']
        all_b = (allr[f'p_{k}_b'] / allr[f'e_{k}_b']) if cb else 1.0
        idx = math.log(ae_a / ae_b) - math.log(all_a / all_b)
        pos = pos_of(idx, cuts)
        out[k] = {
            'pos': pos, 'label': labels[pos - 1], 'index': round(idx, 3), 'ratio': round(ae_a / ae_b * 100, 1),
            'races_a': na, 'races_b': nb,
            'rate_a': pct(m[f'p_{k}_a'], na), 'rate_b': pct(m[f'p_{k}_b'], nb) if cb else None,
            'exp_a': pct(m[f'e_{k}_a'], na), 'exp_b': pct(m[f'e_{k}_b'], nb) if cb else None,
            'all_rate_a': pct(allr[f'p_{k}_a'], allr[f'n_{k}_a']), 'all_rate_b': pct(allr[f'p_{k}_b'], allr[f'n_{k}_b']) if cb else None,
            'payback': pct(m[f'pay_{k}_a'] / 100, na),
        }
    return out


def trainer_ride_change_stats(con, tid, since):
    jockey_model(con, since)
    return rows(con, f"""
      SELECT ride_kind AS category, {STAT_COLS}
      FROM jk_runs rr WHERE trainer_id = ?
      GROUP BY 1
      ORDER BY CASE category WHEN '継続騎乗' THEN 1 WHEN '乗り替わり（初騎乗）' THEN 2 WHEN '乗り替わり（再騎乗）' THEN 3 ELSE 4 END
    """, [tid])


_TRAINER_CROP = {}


def trainer_crop_stats(con, tid, as_of):
    """世代別の勝ち上がり率（デビュー時の厩舎で集計）。JRA で出走した馬のうち JRA で1勝以上した割合"""
    if as_of not in _TRAINER_CROP:
        first, last = PROGENY_SINCE.year - 2, as_of.year - 2
        per = rows(con, """
          WITH h AS (
            SELECT rr.horse_id, arg_min(rr.trainer_id, rm.race_date) AS trainer_id, year(any_value(h.birth_date)) AS crop,
                   MAX((rr.finish_position = 1)::INT) AS won,
                   MAX((rr.finish_position = 1 AND rm.grade IN ('G1','G2','G3'))::INT) AS graded
            FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
            GROUP BY rr.horse_id
          )
          SELECT trainer_id, crop, COUNT(*) AS starters, SUM(won) AS winners, SUM(graded) AS graded_winners
          FROM h WHERE crop BETWEEN ? AND ? GROUP BY ROLLUP (crop, trainer_id)
        """, [first, last])
        base = {r['crop']: r for r in per if r['trainer_id'] is None and r['crop'] is not None}
        by = {}
        for r in per:
            if r['trainer_id'] is not None and r['crop'] is not None:
                b = base[r['crop']]
                by.setdefault(r['trainer_id'], []).append({
                    'crop': r['crop'], 'starters': r['starters'], 'winners': r['winners'], 'graded_winners': r['graded_winners'],
                    'rate': round(r['winners'] / r['starters'] * 100, 1),
                    'all_rate': round(b['winners'] / b['starters'] * 100, 1),
                    'complete': r['crop'] + 3 < as_of.year,
                })
        _TRAINER_CROP[as_of] = by
    return sorted(_TRAINER_CROP[as_of].get(tid, []), key=lambda r: -r['crop'])


def trainer_extras(con, data, since, as_of):
    tid = int(data['id'])
    data['profile'] = profile_of(con, 'trainer', 'trainer_id', tid)
    data['graded_wins'] = graded_wins(con, 'trainer_id', tid, since)
    data['age_stats'] = rows(con, f"""
      SELECT CASE WHEN rr.age = 2 THEN '2歳' WHEN rr.age = 3 THEN '3歳' ELSE '4歳以上' END AS age, {STAT_COLS}
      FROM race_master rm JOIN race_result rr USING (race_id)
      WHERE rr.trainer_id = ? AND rm.race_date >= ?
      GROUP BY 1 ORDER BY min(rr.age)
    """, [tid, since])
    # 現役の主な管理馬：直近半年に出走した馬（最終出走時の調教師がこの厩舎）を、集計期間の重賞勝ち→勝利数→3着内の順に
    recent = as_of - dt.timedelta(days=183)
    horses = rows(con, """
      WITH last AS (
        SELECT rr.horse_id, arg_max(rr.trainer_id, rm.race_date) AS last_trainer, max(rm.race_date) AS last_date
        FROM race_master rm JOIN race_result rr USING (race_id)
        GROUP BY rr.horse_id
      ),
      r AS (
        SELECT rr.horse_id, rr.horse_name, rr.finish_position, rm.grade, rm.race_name, rm.race_date
        FROM race_master rm JOIN race_result rr USING (race_id)
        WHERE rm.race_date >= ? AND rr.trainer_id = ?
      )
      SELECT r.horse_id, any_value(r.horse_name) AS horse_name, any_value(h.sex) AS sex, any_value(h.birth_date) AS birth_date,
             any_value(h.father) AS father, any_value(last.last_date) AS last_date,
             COUNT(*) AS races,
             SUM(CASE WHEN finish_position = 1 THEN 1 ELSE 0 END) AS wins,
             SUM(CASE WHEN finish_position = 2 THEN 1 ELSE 0 END) AS places_2,
             SUM(CASE WHEN finish_position = 3 THEN 1 ELSE 0 END) AS places_3,
             SUM(CASE WHEN finish_position = 1 AND grade IN ('G1','G2','G3') THEN 1 ELSE 0 END) AS graded_wins,
             SUM(CASE WHEN finish_position = 1 AND grade = 'G1' THEN 1 ELSE 0 END) AS g1_wins,
             list(CASE WHEN finish_position = 1 AND grade IN ('G1','G2','G3') THEN grade || ' ' || race_name END ORDER BY grade, race_date DESC) AS titles
      FROM r JOIN last USING (horse_id) JOIN horse h ON h.horse_id = r.horse_id
      WHERE last.last_trainer = ? AND last.last_date >= ?
      GROUP BY r.horse_id
      ORDER BY g1_wins DESC, graded_wins DESC, wins DESC, (places_2 + places_3) DESC
      LIMIT 10
    """, [since, tid, tid, recent])
    for h in horses:
        h['titles'] = [t for t in (h['titles'] or []) if t][:3]
        h['sex'] = SEX_LABEL.get(h['sex'], '')
        h['age'] = as_of.year - h['birth_date'].year if h['birth_date'] else None
        del h['birth_date']
    data['active_horses'] = horses

    data['trainer_trends'] = trainer_trends(con, tid, since)
    data['ride_change_stats'] = trainer_ride_change_stats(con, tid, since)
    data['crop_stats'] = trainer_crop_stats(con, tid, as_of)

    # 主な管理馬：2019年以降にこの厩舎で勝った馬。G1 → 重賞 → 勝利数の順
    notable = rows(con, f"""
      WITH r AS (
        SELECT rr.horse_id, rr.horse_name, h.sex, h.birth_date, h.father, rr.jockey_name, rr.finish_position, rm.grade, rm.race_name, rm.race_date
        FROM race_master rm JOIN race_result rr USING (race_id) JOIN horse h ON h.horse_id = rr.horse_id
        WHERE rr.trainer_id = ? AND rm.race_date >= ?
      )
      SELECT horse_id, any_value(horse_name) AS horse_name, any_value(sex) AS sex, any_value(birth_date) AS birth_date,
             any_value(father) AS father,
             COUNT(*) AS races,
             SUM(CASE WHEN finish_position = 1 THEN 1 ELSE 0 END) AS wins,
             SUM(CASE WHEN finish_position = 1 AND grade = 'G1' THEN 1 ELSE 0 END) AS g1_wins,
             SUM(CASE WHEN finish_position = 1 AND grade IN ('G1','G2','G3') THEN 1 ELSE 0 END) AS graded_wins,
             list(CASE WHEN finish_position = 1 AND grade IN ('G1','G2','G3') THEN grade || ' ' || race_name END ORDER BY grade, race_date DESC) AS titles,
             MAX(race_date) AS last_date
      FROM r GROUP BY horse_id
      HAVING SUM(CASE WHEN finish_position = 1 THEN 1 ELSE 0 END) > 0
      ORDER BY g1_wins DESC, graded_wins DESC, wins DESC, races ASC
      LIMIT {OTEUMA_LIMIT}
    """, [tid, G1_SINCE])
    for h in notable:
        h['titles'] = [t for t in (h['titles'] or []) if t][:3]
        h['sex'] = SEX_LABEL.get(h['sex'], '')
        h['birth_year'] = h['birth_date'].year if h['birth_date'] else None
        del h['birth_date']
    data['notable_horses'] = notable
    data['notable_horses_since'] = G1_SINCE
    data['g1_wins'] = rows(con, """
      SELECT rm.race_date AS date, rm.race_name, rm.venue_name AS venue, rm.surface, rm.distance, rr.horse_id, rr.horse_name, rr.jockey_name, rr.popularity
      FROM race_master rm JOIN race_result rr USING (race_id)
      WHERE rr.trainer_id = ? AND rr.finish_position = 1 AND rm.grade = 'G1' AND rm.race_date >= ?
      ORDER BY rm.race_date DESC
    """, [tid, G1_SINCE])
    data['g1_wins_since'] = G1_SINCE


# ---------------------------------------------------------------------------
# コース
# ---------------------------------------------------------------------------
VENUE_JA = {'sapporo': '札幌', 'hakodate': '函館', 'fukushima': '福島', 'niigata': '新潟', 'tokyo': '東京',
            'nakayama': '中山', 'chukyo': '中京', 'kyoto': '京都', 'hanshin': '阪神', 'kokura': '小倉'}
SURFACE_JA = {'turf': '芝', 'dirt': 'ダート', 'steeplechase': '障害'}
# generate_courses.py と同じく、この3コースだけ内回り・外回りを分けて集計する
COURSES_WITH_VARIANT = {('京都', '芝', 1400), ('京都', '芝', 1600), ('新潟', '芝', 2000)}


def course_extras(con, data, venue_en, surface_en, dist_key, as_of):
    venue, surface = VENUE_JA[venue_en], SURFACE_JA[surface_en]
    distance = int(dist_key.split('-')[0])
    variant = dist_key.split('-')[1] if '-' in dist_key else None
    years = data.get('period_years') or YEARS
    since = years_ago(as_of, years)
    cond = "rm.venue_name = ? AND rm.surface = ? AND rm.distance = ? AND rm.race_date >= ?"
    params = [venue, surface, distance, since]
    if (venue, surface, distance) in COURSES_WITH_VARIANT:
        cond += " AND rm.track_variant IS NULL" if variant == 'inner' else " AND rm.track_variant = '外'"

    meta = rows(con, f"""
      SELECT mode(rm.direction) AS direction,
             SUM(CASE WHEN rm.track_variant = '外' THEN 1 ELSE 0 END) AS outer_races,
             COUNT(*) AS n
      FROM race_master rm WHERE {cond}
    """, params)[0]
    graded = rows(con, f"""
      SELECT rm.race_name, arg_max(rm.grade, rm.race_date) AS grade, max(rm.race_date) AS last_date
      FROM race_master rm WHERE {cond} AND rm.grade IN ('G1','G2','G3')
      GROUP BY rm.race_name
      ORDER BY arg_max(rm.grade, rm.race_date), last_date DESC
    """, params)
    data['course_profile'] = {
        'direction': meta['direction'],
        'track_variant': ('外' if meta['n'] and meta['outer_races'] * 2 > meta['n'] else '内') if surface == '芝' else None,
        'graded_races': graded,
    }

    if surface == '障害':
        return
    # 決め手：上がり3F最速馬（同タイムは全頭）の成績、勝ち馬の平均上がり、良馬場の平均勝ちタイム
    fin = rows(con, f"""
      WITH r AS (
        SELECT rm.race_id, rm.track_condition, rr.finish_position, rr.last_3f_time, rr.final_time, rr.corner_positions,
               rr.last_3f_time = min(rr.last_3f_time) OVER (PARTITION BY rm.race_id) AS fastest
        FROM race_master rm JOIN race_result rr USING (race_id)
        WHERE {cond} AND rr.finish_position > 0 AND rr.last_3f_time > 0
      )
      SELECT
        COUNT(DISTINCT race_id) AS races,
        SUM(CASE WHEN fastest THEN 1 ELSE 0 END) AS fastest_runs,
        ROUND(AVG(CASE WHEN fastest THEN (finish_position = 1)::INT END) * 100, 1) AS fastest_win_rate,
        ROUND(AVG(CASE WHEN fastest THEN (finish_position <= 3)::INT END) * 100, 1) AS fastest_place_rate,
        ROUND(AVG(CASE WHEN finish_position = 1 THEN last_3f_time END), 1) AS winner_avg_last3f,
        ROUND(AVG(CASE WHEN finish_position = 1 AND track_condition = '良' THEN final_time END), 1) AS avg_winning_time_good,
        SUM(CASE WHEN finish_position = 1 AND track_condition = '良' THEN 1 ELSE 0 END) AS good_races
      FROM r
    """, params)[0]
    data['finish_stats'] = fin

    gates = {}
    for key, conds in [('good', "('良')"), ('bad', "('稍','重','不')")]:
        gates[key] = rows(con, f"""
          SELECT rr.bracket_number AS gate, {STAT_COLS}
          FROM race_master rm JOIN race_result rr USING (race_id)
          WHERE {cond} AND rm.track_condition IN {conds}
          GROUP BY rr.bracket_number ORDER BY rr.bracket_number
        """, params)
    data['gate_stats_by_condition'] = gates

    # --- 2026-11 追加（docs/seo/course_serp_2026-11.md）---
    # クラス別の標準タイム（良馬場の勝ち馬）
    data['class_time_stats'] = rows(con, f"""
      WITH w AS (
        SELECT CASE WHEN rm.grade IN ('G1','G2','G3') THEN '重賞'
                    WHEN rm.race_class = 'オープン' THEN 'オープン'
                    WHEN rm.race_class = '３勝クラス' THEN '3勝クラス'
                    WHEN rm.race_class = '２勝クラス' THEN '2勝クラス'
                    WHEN rm.race_class = '１勝クラス' THEN '1勝クラス'
                    ELSE rm.race_class END AS class_name,
               rr.final_time, rr.last_3f_time
        FROM race_master rm JOIN race_result rr USING (race_id)
        WHERE {cond} AND rm.track_condition = '良' AND rr.finish_position = 1 AND rr.final_time > 0
      )
      SELECT class_name, COUNT(*) AS races, ROUND(AVG(final_time), 1) AS avg_time, ROUND(MIN(final_time), 1) AS best_time,
             ROUND(AVG(last_3f_time), 1) AS avg_last3f
      FROM w GROUP BY class_name
      ORDER BY CASE class_name WHEN '新馬' THEN 1 WHEN '未勝利' THEN 2 WHEN '1勝クラス' THEN 3 WHEN '2勝クラス' THEN 4
                               WHEN '3勝クラス' THEN 5 WHEN 'オープン' THEN 6 ELSE 7 END
    """, params)
    # 2019年以降の最速勝ちタイム（公式レコードではない）
    best = rows(con, f"""
      SELECT rm.race_date AS date, rm.race_name, rm.track_condition, rr.horse_name, rr.jockey_name, rr.final_time
      FROM race_master rm JOIN race_result rr USING (race_id)
      WHERE {cond} AND rr.finish_position = 1 AND rr.final_time > 0
      ORDER BY rr.final_time, rm.race_date LIMIT 1
    """, [venue, surface, distance, PROGENY_SINCE])
    data['fastest_time'] = best[0] if best else None
    data['fastest_time_since'] = PROGENY_SINCE

    # 馬場状態別：平均勝ちタイム・逃げ先行／差し追込の複勝率・1番人気の複勝率。
    # 脚質の分け方は generate_courses.py と同じ（逃げ＝1〜3番目のコーナーを先頭、先行＝最終コーナーが頭数の1/3以内、
    # 差し・追込＝それより後ろで上がり5位以内。どれにも当たらない馬は数えない）
    data['track_condition_stats'] = rows(con, f"""
      WITH r AS (
        SELECT rm.race_id, rm.track_condition, rm.entry_count, rr.finish_position, rr.popularity, rr.final_time,
               string_split(rr.corner_positions, '-') AS cs,
               RANK() OVER (PARTITION BY rm.race_id ORDER BY rr.last_3f_time ASC) AS l3r
        FROM race_master rm JOIN race_result rr USING (race_id)
        WHERE {cond} AND rr.finish_position > 0
      ), s AS (
        SELECT *,
          CASE WHEN cs IS NULL OR len(cs) = 0 OR cs[1] = '' THEN NULL
               WHEN list_contains(list_transform(cs[1:least(3, len(cs))], x -> TRY_CAST(x AS INT)), 1) THEN 'front'
               WHEN TRY_CAST(cs[len(cs)] AS INT) <= CEIL(entry_count / 3.0) THEN 'front'
               WHEN l3r <= 5 THEN 'back' END AS style
        FROM r
      )
      SELECT CASE track_condition WHEN '良' THEN '良' WHEN '稍' THEN '稍重' WHEN '重' THEN '重' ELSE '不良' END AS condition,
             COUNT(DISTINCT race_id) AS races,
             ROUND(AVG(CASE WHEN finish_position = 1 THEN final_time END), 1) AS avg_time,
             ROUND(AVG(CASE WHEN style = 'front' THEN (finish_position <= 3)::INT END) * 100, 1) AS front_place_rate,
             ROUND(AVG(CASE WHEN style = 'back' THEN (finish_position <= 3)::INT END) * 100, 1) AS back_place_rate,
             ROUND(AVG(CASE WHEN popularity = 1 THEN (finish_position <= 3)::INT END) * 100, 1) AS fav1_place_rate,
             ROUND(AVG(CASE WHEN popularity = 1 THEN (finish_position = 1)::INT END) * 100, 1) AS fav1_win_rate
      FROM s GROUP BY 1
      ORDER BY CASE condition WHEN '良' THEN 1 WHEN '稍重' THEN 2 WHEN '重' THEN 3 ELSE 4 END
    """, params)

    # 前走からの距離変更（前走・今走とも平地）
    data['distance_change_stats'] = rows(con, f"""
      WITH h AS (
        SELECT rr.*, rm.race_id AS rid, rm.race_date, rm.surface AS sf, rm.distance AS dist, rm.venue_name, rm.track_variant,
               LAG(rm.distance) OVER (PARTITION BY rr.horse_id ORDER BY rm.race_date, rm.race_id) AS prev_distance,
               LAG(rm.surface) OVER (PARTITION BY rr.horse_id ORDER BY rm.race_date, rm.race_id) AS prev_surface
        FROM race_master rm JOIN race_result rr USING (race_id)
      )
      SELECT CASE WHEN rr.dist < rr.prev_distance THEN '距離短縮' WHEN rr.dist = rr.prev_distance THEN '同距離' ELSE '距離延長' END AS category,
             {STAT_COLS}
      FROM h rr JOIN race_master rm ON rm.race_id = rr.rid
      WHERE {cond} AND rr.finish_position > 0 AND rr.prev_surface IN ('芝', 'ダート')
      GROUP BY 1
      ORDER BY CASE category WHEN '距離短縮' THEN 1 WHEN '同距離' THEN 2 ELSE 3 END
    """, params)

    # 重賞の勝ち馬（集計期間・新しい順）
    data['graded_winners'] = rows(con, f"""
      SELECT rm.race_date AS date, rm.race_name, rm.grade, rm.track_condition, rr.horse_id, rr.horse_name, rr.jockey_name, rr.trainer_name,
             rr.popularity, rr.final_time
      FROM race_master rm JOIN race_result rr USING (race_id)
      WHERE {cond} AND rm.grade IN ('G1','G2','G3') AND rr.finish_position = 1
      ORDER BY rm.race_date DESC
    """, params)


def main():
    if '--fetch' in sys.argv:
        fetch_sire_pedigree()
        return
    as_of = as_of_date()
    since = years_ago(as_of, YEARS)
    con = connect()
    n = 0
    for kind, fn in [('sires', sire_extras), ('jockey', jockey_extras), ('trainer', trainer_extras)]:
        for path in sorted((OUT_DIR / kind).glob('*.json')):
            data = load(path)
            try:
                fn(con, data, since, as_of)
            except Exception as e:  # 1件の失敗で全体を止めない（追加項目なのでサイトは無くても表示できる）
                print(f'  ❌ {path}: {e}', file=sys.stderr)
                continue
            save(path, data)
            n += 1
    for path in sorted((OUT_DIR / 'course').glob('*/*/*.json')):
        data = load(path)
        try:
            course_extras(con, data, path.parent.parent.name, path.parent.name, path.stem, as_of)
        except Exception as e:
            print(f'  ❌ {path}: {e}', file=sys.stderr)
            continue
        save(path, data)
        n += 1
    print(f'  ✅ extras added to {n} files')


if __name__ == '__main__':
    main()
