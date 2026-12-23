// 一時コピーに違反を注入し、検証・ビルドの実際の終了コードを確認する。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
fs.mkdirSync("/tmp/t068-u1", { recursive: true });
const temp = fs.mkdtempSync("/tmp/t068-u1/test-distributions-");
const read = (file) => JSON.parse(fs.readFileSync(path.join(temp, file), "utf8"));
const write = (file, value) => fs.writeFileSync(path.join(temp, file), JSON.stringify(value));
try {
  for (const dir of ["distributions", "pokemon", "games", "abilities", "mappings"]) {
    fs.cpSync(path.join(root, dir), path.join(temp, dir), { recursive: true });
  }
  const gen9 = read("distributions/gen9.json");
  const gen8 = read("distributions/gen8.json");
  const kinds = JSON.parse(fs.readFileSync(path.join(root, "distributions/schema.json"), "utf8"))
    .$defs.entry.properties.event.properties.kind.enum;
  function check(expected, pattern, scripts = ["validate-distributions.mjs", "build-distributions.mjs"]) {
    // 失敗ビルドが既存の生成物を上書きしないことも確認する。
    const before = fs.existsSync(path.join(temp, "build"))
      ? fs.readdirSync(path.join(temp, "build")).map((name) => [name, fs.readFileSync(path.join(temp, "build", name), "utf8")]) : [];
    for (const script of scripts) {
      const result = spawnSync(process.execPath, [path.join(root, "scripts", script)], { cwd: temp, encoding: "utf8" });
      assert.ifError(result.error);
      assert.notEqual(result.status, null, result.stderr);
      if (expected === 0) assert.equal(result.status, 0, result.stderr);
      else {
        assert.notEqual(result.status, 0, script);
        assert.match(result.stderr, pattern);
      }
    }
    if (expected !== 0) {
      for (const [name, content] of before) assert.equal(fs.readFileSync(path.join(temp, "build", name), "utf8"), content);
    }
  }
  check(0);
  const venueFixture = structuredClone(gen9);
  const [entry] = venueFixture.entries;
  const validator = ["validate-distributions.mjs"];
  entry.distributionLocation = "ポケモンセンター";
  write("distributions/gen9.json", venueFixture);
  check(1, /未知のフィールド "distributionLocation"/, validator);
  delete entry.distributionLocation;
  for (const venues of ["pokemon-center", [], [1], ["toString"], ["pokemon-center", "pokemon-center"]]) {
    entry.venues = venues;
    write("distributions/gen9.json", venueFixture);
    check(1, /venues/, validator);
  }
  entry.venues = ["unknown-venue"];
  write("distributions/gen9.json", venueFixture);
  check(1, /venues の "unknown-venue" が mappings\/venues\.json にありません/);
  entry.venues = ["pokemon-center", "game-shop", "pokemon-store"];
  for (const locationNote of [123, "", " \t　"]) {
    entry.locationNote = locationNote;
    write("distributions/gen9.json", venueFixture);
    check(1, /locationNote/, validator);
  }
  entry.locationNote = "一部店舗を除く";
  write("distributions/gen9.json", venueFixture);
  check(0);
  const venueBuilt = read("build/pokemon.json").find((e) => e.managementId === entry.id);
  assert.deepEqual(venueBuilt.venues, entry.venues);
  assert.deepEqual(venueBuilt.venueCategories, ["pokemon-center", "game-shop"]);
  assert.equal(venueBuilt.locationNote, entry.locationNote);
  const venuesMap = read("mappings/venues.json");
  write("mappings/venues.json", { ...venuesMap, "invalid-venue": { name: "配布場所", category: "unknown" } });
  check(1, /mappings\/venues\.json/, validator);
  write("mappings/venues.json", venuesMap);
  write("distributions/gen9.json", gen9);
  // entryClosed（新規入手の終了）: 必須項目・値集合・日付形式を検査し、build へそのまま渡す
  const closedFixture = structuredClone(gen9);
  const closedEntry = closedFixture.entries.find((e) => e.entryClosed === undefined && e.duplicateOf === undefined);
  const validClosed = { reason: "event-ended", checkedAt: "2026-12-23", note: "大会が終了しました。" };
  const checkClosed = (value, pattern) => {
    closedEntry.entryClosed = value;
    write("distributions/gen9.json", closedFixture);
    check(1, pattern, validator);
  };
  for (const value of [null, "event-ended", []]) checkClosed(value, /entryClosed はオブジェクト/);
  checkClosed({ ...validClosed, closedAt: "2026-12-23" }, /entryClosed に未知のフィールド "closedAt"/);
  for (const reason of ["unknown-reason", undefined, "toString"]) checkClosed({ ...validClosed, reason }, /entryClosed\.reason/);
  for (const checkedAt of [undefined, "", "2026/12/23", "2026-02-30", 20261223]) checkClosed({ ...validClosed, checkedAt }, /entryClosed\.checkedAt/);
  for (const closedOn of [null, "", "2026-10", "2026-02-30", "2026-12-24"]) checkClosed({ ...validClosed, closedOn }, /entryClosed\.closedOn/);
  // 未来日は checkedAt 単独でも、closedOn と両方でも拒否する
  checkClosed({ ...validClosed, checkedAt: "2099-01-01" }, /entryClosed\.checkedAt "2099-01-01" が今日（日本時間/);
  checkClosed({ ...validClosed, checkedAt: "2099-01-01", closedOn: "2099-01-01" }, /entryClosed\.checkedAt "2099-01-01" が今日（日本時間/);
  // 「今日」は日本時間で切り替わる（時計を固定し、実行環境のタイムゾーンを変えても同じ結果になる）
  closedEntry.entryClosed = { ...validClosed, checkedAt: "2026-12-24", closedOn: "2026-12-24" };
  write("distributions/gen9.json", closedFixture);
  for (const TZ of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
    for (const [now, ok] of [["2026-12-23T14:59:59Z", false], ["2026-12-23T15:00:00Z", true]]) {
      const clock = `data:text/javascript,Date.now=()=>${Date.parse(now)}`;
      const result = spawnSync(process.execPath, ["--import", clock, path.join(root, "scripts/validate-distributions.mjs")],
        { cwd: temp, encoding: "utf8", env: { ...process.env, TZ } });
      assert.equal(result.status === 0, ok, `${TZ} ${now}: ${result.stderr}`);
      if (!ok) assert.match(result.stderr, /entryClosed\.checkedAt "2026-12-24" が今日（日本時間 2026-12-23）/);
    }
  }
  for (const note of [undefined, "", " \t　", 1]) checkClosed({ ...validClosed, note }, /entryClosed\.note/);
  for (const references of [[], {}, [{ label: "出典" }], [{ url: "example.com" }], [{ url: "https://example.com", title: "出典" }], [{ url: "https://example.com", label: 1 }]]) {
    checkClosed({ ...validClosed, references }, /entryClosed\.references/);
  }
  for (const url of ["https://", "https:///", "https:///path", "https://?q=1", "https://exa mple.com", "https://example.com/a b", "https://example.com:99999", "https:example.com", "ftp://example.com", "javascript:alert(1)"]) {
    checkClosed({ ...validClosed, references: [{ url }] }, /entryClosed\.references/);
  }
  for (const reason of ["event-ended", "code-distribution-ended", "software-unavailable"]) {
    closedEntry.entryClosed = { ...validClosed, reason, closedOn: "2026-12-23", references: [{ url: "https://example.com", label: "出典" }] };
    write("distributions/gen9.json", closedFixture);
    check(0);
    const closedBuilt = read("build/pokemon.json").find((e) => e.managementId === closedEntry.id);
    assert.deepEqual(closedBuilt.entryClosed, closedEntry.entryClosed);
    assert.equal(closedBuilt.endDate, closedEntry.endDate);
  }
  // 任意項目なしでも通り、欄が無い配信には何も補完しない
  closedEntry.entryClosed = validClosed;
  write("distributions/gen9.json", closedFixture);
  check(0);
  write("distributions/gen9.json", gen9);
  check(0);
  assert.ok(!("entryClosed" in read("build/pokemon.json").find((e) => e.managementId === closedEntry.id)));
  const candidates = ["せいでんき", "ひらいしん"];
  for (const value of [null, "せいでんき", [], ["せいでんき"], ["せいでんき", "せいでんき"], ["せいでんき", "未知の特性"], ["せいでんき", "ランダム"], ["せいでんき", 1], ["せいでんき", " ひらいしん"]]) {
    const copy = structuredClone(gen9);
    delete copy.entries[0].ability;
    copy.entries[0].abilityCandidates = value;
    write("distributions/gen9.json", copy);
    check(1, /abilityCandidates/, ["validate-distributions.mjs"]);
  }
  const copy = structuredClone(gen9);
  copy.entries[0].ability = "せいでんき";
  copy.entries[0].abilityCandidates = candidates;
  write("distributions/gen9.json", copy);
  check(1, /ability.*abilityCandidates/, ["validate-distributions.mjs"]);
  delete copy.entries[0].ability;
  write("distributions/gen9.json", copy);
  check(0);
  const built = read("build/pokemon.json").find((entry) => entry.managementId === copy.entries[0].id);
  assert.equal(built.ability, "せいでんき / ひらいしん");
  assert.deepEqual(built.abilityCandidates, candidates);
  write("distributions/gen9.json", gen9);
  for (const kind of kinds) {
    const copy = structuredClone(gen9);
    copy.entries[0].event = { kind };
    write("distributions/gen9.json", copy);
    check(0);
  }
  // kind の無い event は schema が許すので通る
  for (const event of [{}, { year: 2027 }]) {
    const copy = structuredClone(gen9);
    copy.entries[0].event = event;
    write("distributions/gen9.json", copy);
    check(0);
  }
  // 開催地域は enum の値だけを通し、受け取れる地域（region）とは別に出力する
  {
    const copy = structuredClone(gen9);
    copy.entries[0].event = { kind: "regional", year: 2027, region: "韓国" };
    copy.entries[0].region = ["全世界"];
    write("distributions/gen9.json", copy);
    check(0);
    const built = read("build/pokemon.json").find((entry) => entry.managementId === copy.entries[0].id);
    assert.equal(built.tournamentRegion, "韓国");
    assert.equal(built.region, "全世界");
    for (const region of ["全世界", "", null, ["韓国"]]) {
      copy.entries[0].event.region = region;
      write("distributions/gen9.json", copy);
      check(1, /event\.region/);
    }
  }
  for (const event of [{ kind: "INVALID_KIND" }, null, "x"]) {
    const copy = structuredClone(gen9);
    copy.entries[0].event = event;
    write("distributions/gen9.json", copy);
    check(1, /event/);
  }
  write("distributions/gen9.json", gen9);
  const duplicate = structuredClone(gen8);
  duplicate.entries.push(structuredClone(gen9.entries[0]));
  write("distributions/gen8.json", duplicate);
  check(1, /重複|複数ファイル/);
  write("distributions/gen8.json", gen8);
  check(0);
  console.log("Distribution validator/build regression checks passed.");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
