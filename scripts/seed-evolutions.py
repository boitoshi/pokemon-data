# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""進化関係（種族の「進化前 → 進化先」）の正本 pokemon/evolutions.json を種まきする。

外部データは種まきにだけ使う（content-hub .claude/rules/data-canonical-placement.md）。
evolutions.json を作ったあとの追加・修正は、正本を手で直す。このスクリプトは
「外部データと正本の差」を見るために残している（新作が出たときの棚卸し用）。

種（どちらも取得時点のコミットを固定する）
  - PokeAPI data v2 CSV: pokemon_species.csv の evolves_from_species_id（主系統）、
    pokemon_evolution.csv / pokemon.csv / pokemon_forms.csv（特定の姿を経由する進化の判定）
  - Pokémon Showdown data/pokedex.ts の prevo / evos（照合用の第2系統）

照合
  - 種族の進化関係が PokeAPI と Showdown で一致すること。PokeAPI にだけある関係は、
    一次ソースで確かめたものだけ ACCEPTED_POKEAPI_ONLY に書いて正本に入れる
  - 「特定の姿のときだけ成り立つ進化」が PokeAPI と Showdown で一致すること。
    forms/special-forms.json の regionalEvolution はすべてその中にあること
  - 世代・伝説・幻・英名が pokemon/all.json と PokeAPI で一致すること（英名は表記の正規化後）

使い方
  uv run scripts/seed-evolutions.py                  # 照合し、正本との差を表示（書き込まない）
  uv run scripts/seed-evolutions.py --write          # 正本が無いときだけ作る（あれば止まる）
  uv run scripts/seed-evolutions.py --seed-dir DIR   # 種をネットから取らず DIR の5ファイルを読む
      DIR に置くもの: pokemon_species.csv pokemon_evolution.csv pokemon.csv pokemon_forms.csv showdown-pokedex.ts
  --pokeapi-sha / --showdown-sha で取得するコミットを変えられる（既定は 2026-12-13 の種まき時点）
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import re
import sys
import unicodedata
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "pokemon" / "evolutions.json"
MAX_NO = 1025

POKEAPI_SHA = "8ad646541e6b13fd4a51734ea7444bfd4da224be"
SHOWDOWN_SHA = "24c80eefdadc02bbcac1d3a3e69c9f89dad244f7"
POKEAPI_CSV = "https://raw.githubusercontent.com/PokeAPI/pokeapi/{sha}/data/v2/csv/{name}"
SHOWDOWN_TS = "https://raw.githubusercontent.com/smogon/pokemon-showdown/{sha}/data/pokedex.ts"
CSV_NAMES = ("pokemon_species.csv", "pokemon_evolution.csv", "pokemon.csv", "pokemon_forms.csv")

# PokeAPI にだけある進化関係のうち、一次ソースで確かめて正本に入れると決めたもの。
ACCEPTED_POKEAPI_ONLY = {
    (808, 809): {
        "note": "本編では進化しない。『ポケモン GO』でのみ進化する",
        "references": ["https://www.pokemon.co.jp/ex/pika_vee/pokemongo/181024_01.html"],
        "checkedAt": "2026-12-13",
    },
}

DESCRIPTION = (
    "種族の進化関係（進化前 → 進化先）の正本。キーは進化先の全国図鑑番号で、from が進化前。"
    "メガシンカ・ゲンシカイキ・キョダイマックスは進化に含めない。viaForm は、進化前が特定の姿の"
    "ときだけ成り立つ進化（リージョンフォーム経由など）の、その姿の名前。"
    "その進化が有効になる世代は、進化前と進化先の登場世代（pokemon/all.json の gen）の新しいほうで、"
    "ここには持たない。name_ja / from_ja は目で読むためのもので、validate-data が all.json と一致を検査する。"
)


# ---------------------------------------------------------------- 種の読み込み

class Seeds:
    def __init__(self, seed_dir: Path | None, pokeapi_sha: str, showdown_sha: str):
        self.seed_dir, self.pokeapi_sha, self.showdown_sha = seed_dir, pokeapi_sha, showdown_sha

    def text(self, name: str) -> str:
        if self.seed_dir:
            return (self.seed_dir / name).read_text(encoding="utf-8")
        url = (SHOWDOWN_TS.format(sha=self.showdown_sha) if name == "showdown-pokedex.ts"
               else POKEAPI_CSV.format(sha=self.pokeapi_sha, name=name))
        with urlopen(url, timeout=60) as res:
            return res.read().decode("utf-8")

    def csv(self, name: str) -> list[dict[str, str]]:
        return list(csv.DictReader(io.StringIO(self.text(name))))


def load_mons():
    raw = json.loads((ROOT / "pokemon" / "all.json").read_text(encoding="utf-8"))
    return {int(v["no"]): {"ja": v["name_ja"], "en": v["name_en"], "gen": int(v["gen"]),
                           "legendary": bool(v.get("is_legendary")), "mythical": bool(v.get("is_mythical"))}
            for v in raw.values()}


def load_pokeapi(seeds: Seeds):
    species = {}
    for r in seeds.csv("pokemon_species.csv"):
        sid = int(r["id"])
        if sid > MAX_NO:
            continue
        species[sid] = {
            "identifier": r["identifier"],
            "gen": int(r["generation_id"]),
            "from": int(r["evolves_from_species_id"]) if r["evolves_from_species_id"] else None,
            "legendary": r["is_legendary"] == "1",
            "mythical": r["is_mythical"] == "1",
        }
    return species


def _ts_string(s: str) -> str:
    return json.loads('"' + s + '"')


def load_showdown(seeds: Seeds):
    text = seeds.text("showdown-pokedex.ts")
    entries = []
    for m in re.finditer(r"^\t([a-z0-9]+): \{\n(.*?)^\t\},", text, re.S | re.M):
        body = m.group(2)
        num = re.search(r"^\t\tnum: (-?\d+),", body, re.M)
        name = re.search(r'^\t\tname: "((?:[^"\\]|\\.)*)",', body, re.M)
        if not num or not name:
            continue
        prevo = re.search(r'^\t\tprevo: "((?:[^"\\]|\\.)*)",', body, re.M)
        evos = re.search(r"^\t\tevos: \[(.*?)\],", body, re.M)
        forme = re.search(r'^\t\tforme: "((?:[^"\\]|\\.)*)",', body, re.M)
        entries.append({
            "num": int(num.group(1)),
            "name": _ts_string(name.group(1)),
            "prevo": _ts_string(prevo.group(1)) if prevo else None,
            "evos": [_ts_string(x) for x in re.findall(r'"((?:[^"\\]|\\.)*)"', evos.group(1))] if evos else [],
            "forme": _ts_string(forme.group(1)) if forme else None,
        })
    return entries


# ---------------------------------------------------------------- 照合

def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s.replace("♀", "f").replace("♂", "m"))
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]", "", s.lower())


def cross_check_species(mons, species):
    problems = []
    if set(mons) != set(range(1, MAX_NO + 1)):
        problems.append(f"pokemon/all.json の図鑑Noが 1..{MAX_NO} と一致しない")
    if set(species) != set(range(1, MAX_NO + 1)):
        problems.append(f"PokeAPI の種族IDが 1..{MAX_NO} と一致しない")
    for no in sorted(set(mons) & set(species)):
        a, b = mons[no], species[no]
        if a["gen"] != b["gen"]:
            problems.append(f"世代不一致 No.{no} {a['ja']}: pokemon-data={a['gen']} PokeAPI={b['gen']}")
        if a["legendary"] != b["legendary"] or a["mythical"] != b["mythical"]:
            problems.append(f"伝説幻不一致 No.{no} {a['ja']}")
        if norm(a["en"]) != norm(b["identifier"]):
            problems.append(f"英名不一致（要目視） No.{no}: pokemon-data={a['en']} PokeAPI={b['identifier']}")
    return problems


def showdown_edges(entries, mons):
    by_name = {e["name"]: e for e in entries}
    edges, problems = set(), []
    for e in entries:
        if not (1 <= e["num"] <= MAX_NO):
            continue
        if e["forme"] is None and norm(e["name"]) != norm(mons[e["num"]]["en"]):
            problems.append(f"Showdown 英名不一致（要目視） No.{e['num']}: {e['name']} / {mons[e['num']]['en']}")
        links = ([(e["prevo"], e["name"])] if e["prevo"] else []) + [(e["name"], ev) for ev in e["evos"]]
        for a_name, b_name in links:
            a, b = by_name.get(a_name), by_name.get(b_name)
            if a is None or b is None:
                problems.append(f"Showdown の参照先が見つからない: {a_name} -> {b_name}")
                continue
            if 1 <= a["num"] <= MAX_NO and 1 <= b["num"] <= MAX_NO:
                edges.add((a["num"], b["num"]))
    return edges, problems


def pokeapi_form_only_pairs(seeds: Seeds, species):
    """進化元が「通常でない姿」のときにしか成り立たない種族ペア（PokeAPI 側）。

    pokemon_evolution の該当行がすべて required_pokemon_form_id を持ち、その要求フォルムが
    通常の姿でない（pokemon_forms.is_default=0 か、属する pokemon.is_default=0）ものを拾う。
    """
    pokemon_default = {int(r["id"]): r["is_default"] == "1" for r in seeds.csv("pokemon.csv")}
    form_nondefault = {int(r["id"]): not (r["is_default"] == "1" and pokemon_default[int(r["pokemon_id"])])
                       for r in seeds.csv("pokemon_forms.csv")}
    rows_by_child = {}
    for r in seeds.csv("pokemon_evolution.csv"):
        child = int(r["evolved_species_id"])
        if child <= MAX_NO:
            rows_by_child.setdefault(child, []).append(r)
    return {(species[c]["from"], c) for c, rows in rows_by_child.items()
            if all(r["required_pokemon_form_id"] and form_nondefault[int(r["required_pokemon_form_id"])]
                   for r in rows)}


def showdown_form_only_pairs(entries):
    """姿の名前つきのエントリを経由する結び付きしか無い種族ペア（Showdown 側）。{(前, 後): 姿名（英）}"""
    by_name = {e["name"]: e for e in entries}
    base_pairs, all_pairs = set(), {}
    for e in entries:
        if not (1 <= e["num"] <= MAX_NO):
            continue
        links = ([(e["prevo"], e["name"])] if e["prevo"] else []) + [(e["name"], ev) for ev in e["evos"]]
        for a_name, b_name in links:
            a, b = by_name.get(a_name), by_name.get(b_name)
            if a is None or b is None or not (1 <= a["num"] <= MAX_NO and 1 <= b["num"] <= MAX_NO):
                continue
            all_pairs.setdefault((a["num"], b["num"]), a["forme"] or "")
            if a["forme"] is None and b["forme"] is None:
                base_pairs.add((a["num"], b["num"]))
    return {k: v for k, v in all_pairs.items() if k not in base_pairs}


def special_forms_regional_evolutions(mons):
    """forms/special-forms.json の regionalEvolution。{(前, 後): 地方名つきの姿名}"""
    data = json.loads((ROOT / "forms" / "special-forms.json").read_text(encoding="utf-8"))
    ja_to_no = {m["ja"]: n for n, m in mons.items()}
    out = {}

    def walk(o):
        if isinstance(o, dict):
            if "dexNo" in o and "forms" in o:
                for f in o["forms"]:
                    if f.get("regionalEvolution"):
                        out[(int(o["dexNo"]), ja_to_no[f["regionalEvolution"]])] = f.get("regionName", "")
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)

    walk(data)
    return out


def form_label_ja(forme_en: str) -> str:
    """Showdown の姿名（英）を mappings/form-image-suffixes.json の逆引きで日本語の姿名に当てる。"""
    data = json.loads((ROOT / "mappings" / "form-image-suffixes.json").read_text(encoding="utf-8"))
    hits = [ja for ja, suf in data["suffixes"].items() if suf and norm(forme_en).startswith(norm(suf))]
    hits.sort(key=lambda ja: -len(norm(data["suffixes"][ja])))
    return hits[0] if hits else ""


# ---------------------------------------------------------------- 組み立て

def build(seeds: Seeds):
    mons = load_mons()
    species = load_pokeapi(seeds)
    sd_entries = load_showdown(seeds)

    problems = cross_check_species(mons, species)
    e_api = {(s["from"], sid) for sid, s in species.items() if s["from"]}
    e_sd, sd_problems = showdown_edges(sd_entries, mons)
    problems += sd_problems
    for a, b in sorted(e_api - e_sd):
        if (a, b) not in ACCEPTED_POKEAPI_ONLY:
            problems.append(f"進化関係が PokeAPI にだけある: {mons[a]['ja']}→{mons[b]['ja']}")
    for a, b in sorted(e_sd - e_api):
        problems.append(f"進化関係が Showdown にだけある: {mons[a]['ja']}→{mons[b]['ja']}")

    fo_api = pokeapi_form_only_pairs(seeds, species)
    fo_sd = showdown_form_only_pairs(sd_entries)
    fo_pd = special_forms_regional_evolutions(mons)
    for a, b in sorted(fo_api ^ set(fo_sd)):
        side = "PokeAPI" if (a, b) in fo_api else "Showdown"
        problems.append(f"姿を経由する進化が {side} にだけある: {mons[a]['ja']}→{mons[b]['ja']}")
    for a, b in sorted(set(fo_pd) - fo_api):
        problems.append(f"special-forms の regionalEvolution が PokeAPI の姿経由リストに無い: {mons[a]['ja']}→{mons[b]['ja']}")
    via = {}
    for pair in sorted(fo_api & set(fo_sd)):
        label = fo_pd.get(pair) or form_label_ja(fo_sd[pair])
        if not label:
            problems.append(f"姿の日本語名が引けない: {fo_sd[pair]}")
        via[pair] = label

    edges = (e_api & e_sd) | (e_api & set(ACCEPTED_POKEAPI_ONLY))
    tos = [b for _, b in edges]
    if len(tos) != len(set(tos)):
        problems.append("進化前が2種類以上ある進化先がある（キーを進化先にする前提が崩れている）")

    body = {}
    for a, b in sorted(edges, key=lambda e: e[1]):
        entry = {"no": b, "name_ja": mons[b]["ja"], "from": a, "from_ja": mons[a]["ja"]}
        if (a, b) in via:
            entry["viaForm"] = via[(a, b)]
        if (a, b) in ACCEPTED_POKEAPI_ONLY:
            entry.update(ACCEPTED_POKEAPI_ONLY[(a, b)])
        body[str(b)] = entry
    return body, problems


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--write", action="store_true", help="正本が無いときだけ作る")
    ap.add_argument("--seed-dir", type=Path)
    ap.add_argument("--pokeapi-sha", default=POKEAPI_SHA)
    ap.add_argument("--showdown-sha", default=SHOWDOWN_SHA)
    args = ap.parse_args()

    seeds = Seeds(args.seed_dir, args.pokeapi_sha, args.showdown_sha)
    body, problems = build(seeds)
    print(f"種から組み立てた進化関係: {len(body)}本（姿を経由する進化 {sum('viaForm' in e for e in body.values())}本）")
    print(f"照合の問題: {len(problems)}件")
    for p in problems:
        print("  - " + p)

    if args.write:
        if OUT.exists():
            sys.exit(f"{OUT.relative_to(ROOT)} は既にある。正本は手で直す（種まきで上書きしない）")
        if problems:
            sys.exit("照合の問題があるので書き込まない")
        doc = {
            "_description": DESCRIPTION,
            "_source": (f"PokeAPI data v2 CSV（commit {args.pokeapi_sha}）の evolves_from_species_id を種に、"
                        f"Pokémon Showdown data/pokedex.ts（commit {args.showdown_sha}）と照合して 2026-12-13 に種まき"
                        "（scripts/seed-evolutions.py）。差はメルタン→メルメタルの1本だけで、一次ソースで確かめて入れた。"),
            **body,
        }
        OUT.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"書き込み: {OUT.relative_to(ROOT)}")
        return

    if OUT.exists():
        canon = {k: v for k, v in json.loads(OUT.read_text(encoding="utf-8")).items() if not k.startswith("_")}
        key = lambda e: (e["from"], e["no"], e.get("viaForm"))
        seed_set = {key(e) for e in body.values()}
        canon_set = {key(e) for e in canon.values()}
        print(f"正本との差: 種にだけある {len(seed_set - canon_set)}本 / 正本にだけある {len(canon_set - seed_set)}本")
        for k in sorted(seed_set - canon_set):
            print(f"  + 種にだけある: {k}")
        for k in sorted(canon_set - seed_set):
            print(f"  - 正本にだけある: {k}")
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
