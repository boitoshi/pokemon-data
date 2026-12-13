#!/usr/bin/env python3
"""PokeAPI の CSV を種として、もちものの英日対比表を生成する。

実行: uv run python scripts/fetch-item-names.py
同じ CSV・trainers 入力からは常に同じ JSON を生成する。
"""

import csv
import io
import json
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
CSV_BASE = "https://raw.githubusercontent.com/PokeAPI/pokeapi/8ad646541e6b13fd4a51734ea7444bfd4da224be/data/v2/csv/"
TRAINER_FILES = ("trainers/elite-four.json", "trainers/gym-leaders.json")
FALLBACK_NAMES = {"Crabominite", "Hawluchanite", "Chesnaughtite", "Lucarionite Z"}
# ダイマックスクリスタル（★And458 等。日英とも星の記号＋英数字で対比にならない）は収録しない（2026-12-13 オーナー判断）
EXCLUDED_PREFIXES = ("dynamax-crystal-",)
DESCRIPTION = (
    "もちものの英日対比表。PokeAPI の items.csv のうち英日両方の名前がそろう項目を収録する。"
    "ZA の新メガストーン4件は trainers データ側の既存の日本語表記を維持する。"
    "ダイマックスクリスタル（★And458 等）は対比にならないので収録しない。"
)
SOURCE = (
    "PokeAPI data v2 CSV（commit 8ad646541e6b13fd4a51734ea7444bfd4da224be の items.csv / item_names.csv、"
    "日本語 local_language_id=1、英語 local_language_id=9）。"
    "メガストーン4件の日本語名は trainers/elite-four.json・gym-leaders.json。"
)


def fetch_csv(filename: str) -> list[dict[str, str]]:
    with urlopen(CSV_BASE + filename, timeout=60) as response:
        return list(csv.DictReader(io.StringIO(response.read().decode("utf-8"))))


def trainer_fallbacks() -> dict[str, str]:
    fallbacks = {}
    for filename in TRAINER_FILES:
        data = json.loads((ROOT / filename).read_text(encoding="utf-8"))
        for trainer in data["trainers"]:
            for party in trainer["parties"]:
                for pokemon in party["team"]:
                    en = pokemon.get("item")
                    ja = pokemon.get("item_ja")
                    if en in FALLBACK_NAMES and ja:
                        if en in fallbacks and fallbacks[en] != ja:
                            raise ValueError(f"trainers の日本語名が競合: {en}")
                        fallbacks[en] = ja
    if fallbacks.keys() != FALLBACK_NAMES:
        raise ValueError(
            f"trainers の日本語名が不足: {sorted(FALLBACK_NAMES - fallbacks.keys())}"
        )
    return fallbacks


def main() -> None:
    items = fetch_csv("items.csv")
    names: dict[int, dict[str, str]] = {}
    for row in fetch_csv("item_names.csv"):
        language = row["local_language_id"]
        if language in {"1", "9"}:
            names.setdefault(int(row["item_id"]), {})[language] = row["name"]

    fallbacks = trainer_fallbacks()
    result: dict[str, str | dict[str, str | int]] = {
        "_description": DESCRIPTION,
        "_source": SOURCE,
    }
    missing_ja = []
    missing_en = []
    for item in sorted(items, key=lambda row: int(row["id"])):
        item_id = int(item["id"])
        identifier = item["identifier"]
        if identifier.startswith(EXCLUDED_PREFIXES):
            continue
        localized = names.get(item_id, {})
        en = localized.get("9", "")
        ja = localized.get("1", "")
        if not en:
            missing_en.append(item_id)
        if not ja:
            missing_ja.append(item_id)
        ja = fallbacks.get(en, ja)
        if not (en and ja):
            continue
        if identifier in result:
            raise ValueError(f"収録する識別子が重複: {identifier} (ID {item_id})")
        result[identifier] = {"en": en, "ja": ja, "id": item_id}

    path = ROOT / "mappings/items.json"
    path.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"{path.relative_to(ROOT)}: {len(result) - 2}件生成（CSV: {len(items)}件）")
    print(f"CSV 日本語名なし: {len(missing_ja)}件（ID: {missing_ja}）")
    print(f"CSV 英語名なし: {len(missing_en)}件（ID: {missing_en}）")


if __name__ == "__main__":
    main()
