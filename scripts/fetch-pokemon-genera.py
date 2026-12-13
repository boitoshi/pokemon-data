#!/usr/bin/env python3
"""PokeAPI の CSV を種として、ポケモンの分類名の英日対比表を生成する。

実行: uv run python scripts/fetch-pokemon-genera.py
同じ CSV・pokemon_names.json 入力からは常に同じ JSON を生成する。
"""

import csv
import io
import json
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
CSV_URL = "https://raw.githubusercontent.com/PokeAPI/pokeapi/8ad646541e6b13fd4a51734ea7444bfd4da224be/data/v2/csv/pokemon_species_names.csv"
DESCRIPTION = "ポケモンの分類名の英日対比表。全国図鑑1〜1025の種族を対象とし、キーは pokemon_names.json と共通。"
SOURCE = (
    "PokeAPI data v2 CSV（commit 8ad646541e6b13fd4a51734ea7444bfd4da224be の pokemon_species_names.csv の genus 列、"
    "日本語 local_language_id=1、英語 local_language_id=9）。"
    "mappings/pokemon_names.json と全国図鑑番号で照合。"
)


def main() -> None:
    pokemon_names = json.loads(
        (ROOT / "mappings/pokemon_names.json").read_text(encoding="utf-8")
    )
    identifiers = {}
    expected = set(range(1, 1026))
    for identifier, entry in pokemon_names.items():
        dex_no = entry["dex_no"]
        if dex_no in expected:
            if dex_no in identifiers:
                raise ValueError(f"pokemon_names.json に図鑑番号の重複: {dex_no}")
            identifiers[dex_no] = identifier
    if missing := expected - identifiers.keys():
        raise ValueError(f"pokemon_names.json に図鑑番号の欠落: {sorted(missing)}")

    genera: dict[int, dict[str, str]] = {}
    with urlopen(CSV_URL, timeout=60) as response:
        rows = csv.DictReader(io.StringIO(response.read().decode("utf-8")))
        for row in rows:
            dex_no = int(row["pokemon_species_id"])
            language = row["local_language_id"]
            if dex_no in expected and language in {"1", "9"}:
                genera.setdefault(dex_no, {})[language] = row["genus"]

    result: dict[str, str | dict[str, str | int]] = {
        "_description": DESCRIPTION,
        "_source": SOURCE,
    }
    missing_ja = []
    missing_en = []
    for dex_no, identifier in sorted(identifiers.items()):
        localized = genera.get(dex_no, {})
        en = localized.get("9", "")
        ja = localized.get("1", "")
        if not ja:
            missing_ja.append(dex_no)
        if not en:
            missing_en.append(dex_no)
        if en and ja:
            result[identifier] = {"en": en, "ja": ja, "dex_no": dex_no}

    print(f"CSV 日本語分類名なし: {len(missing_ja)}件（図鑑番号: {missing_ja}）")
    print(f"CSV 英語分類名なし: {len(missing_en)}件（図鑑番号: {missing_en}）")
    if missing_ja or missing_en:
        raise ValueError("全国図鑑1〜1025の分類名に欠落があります")

    path = ROOT / "mappings/pokemon-genera.json"
    path.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"{path.relative_to(ROOT)}: {len(result) - 2}件生成")


if __name__ == "__main__":
    main()
