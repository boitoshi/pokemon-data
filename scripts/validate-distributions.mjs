// 配信ポケモン正本の検証
//
// distributions/schema.json の意味的制約と distributions/*.json（gen5〜gen9, champions があれば含む）を
// マスターデータ（pokemon/all.json, games/titles.json, mappings/*.json, abilities/all.json）と突き合わせて検証する。
//
// ハード違反: throw して exit 1
// ドリフト系（値集合が古い等）: warning として集計・表示するのみ（失敗させない）
//
// 実行: node scripts/validate-distributions.mjs

import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));

const pokemon = readJson("pokemon/all.json");
const titles = readJson("games/titles.json");
const abilities = readJson("abilities/all.json");
const natures = readJson("mappings/natures.json");
const ribbonsMap = readJson("mappings/ribbons.json");
const regionsMap = readJson("mappings/regions.json");
const methodsMap = readJson("mappings/distribution-methods.json");
const ballsMap = readJson("mappings/balls.json");
const venuesMap = readJson("mappings/venues.json");
const venueCategories = new Set([
  "pokemon-center", "game-shop", "theater", "event-venue", "tournament-venue", "partner-store",
]);
if (venuesMap === null || typeof venuesMap !== "object" || Array.isArray(venuesMap)) {
  throw new Error("mappings/venues.json: オブジェクトである必要があります");
}
for (const [slug, venue] of Object.entries(venuesMap)) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error(`mappings/venues.json: スラッグ "${slug}" が不正です`);
  }
  if (venue === null || typeof venue !== "object" || Array.isArray(venue) ||
      Object.keys(venue).length !== 2 || !Object.hasOwn(venue, "name") || !Object.hasOwn(venue, "category") ||
      typeof venue.name !== "string" || venue.name.trim() === "" || !venueCategories.has(venue.category)) {
    throw new Error(`mappings/venues.json: "${slug}" は表示名 name と所定の分類 category のみを持つ必要があります`);
  }
}
const teraTypeNames = new Set(Object.values(readJson("mappings/types.json")));
// moveByTeraType を持つエントリの moves[slot] に置く目印
const TERA_MOVE_MARKER = "（テラスタイプで変わる）";
const schema = readJson("distributions/schema.json");
const eventKinds = new Set(schema.$defs.entry.properties.event.properties.kind.enum);
const entryClosedSchema = schema.$defs.entry.properties.entryClosed;
const entryClosedPropertyNames = new Set(Object.keys(entryClosedSchema.properties));
const entryClosedReasons = new Set(entryClosedSchema.properties.reason.enum);
const eventRegions = new Set(schema.$defs.entry.properties.event.properties.region.enum);
const eventPropertyNames = new Set(Object.keys(schema.$defs.entry.properties.event.properties));

// distributionMethod のうち、移行マスター（mappings/distribution-methods.json、
// 英→日の対訳）を通らず日本語で直接書かれた正本ネイティブの値。
// Champions データが日本語で新規に書かれたため生まれた集合で、対訳表に
// 日→日の同一写像を足すと build-abbreviations の逆引きが壊れるので、
// ここに明示して値集合照合の対象に含める。新しい方法を足すときは
// 対訳表かこちらのどちらに属すかを決めてから追加すること。
const METHOD_NATIVE_VALUES = new Set(["大会参加賞", "メールボックス", "プレイ特典"]);

// nature / ability の値集合照合における許容センチネル。
// "ランダム" ＝ 固定ネイチャー/特性無しと判明した場合の明示値（省略＝不明とは区別）。
const NATURE_SENTINEL_VALUES = new Set(["ランダム"]);
const ABILITY_SENTINEL_VALUES = new Set(["ランダム"]);

const entryPropertyNames = new Set(Object.keys(schema.$defs.entry.properties));
const IV_KEYS = new Set(["hp", "atk", "def", "spa", "spd", "spe"]);

// 実在日付か検証する（正規表現形式だけでなく、月日レンジ・閏年まで見る）
function isRealDate(dateStr) {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// 今日の日付（日本時間）。実行環境のタイムゾーン（CI は UTC）に左右されないよう、UTC+9 で求める
const todayJst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

// 出典として開ける形の URL か（http / https のみ。ホスト名が無いもの・空白入り・構文エラーは不可）
function isHttpUrl(value) {
  return typeof value === "string" && /^https?:\/\/[^\s/]\S*$/.test(value) && URL.canParse(value);
}

const titleIds = new Set(titles.map((t) => t.id));
const abilityNames = new Set(abilities.map((a) => a.name_ja));
const natureNames = new Set(natures.map((n) => n.name_ja));
const ribbonValues = new Set([
  ...Object.values(ribbonsMap.ribbons ?? ribbonsMap),
  ...Object.values(ribbonsMap.marks ?? {}),
]);
const regionValues = new Set(Object.values(regionsMap));
const methodValues = new Set(Object.values(methodsMap));
const ballValues = new Set(Object.values(ballsMap));

const distributionsDir = path.join(root, "distributions");
const files = fs
  .readdirSync(distributionsDir)
  .filter((f) => f.endsWith(".json") && f !== "schema.json")
  .sort();

if (files.length === 0) {
  throw new Error("distributions/ に検証対象の *.json が見つかりません");
}

const GEN_PREFIX = {
  gen1: "01",
  gen2: "02",
  gen3: "03",
  gen4: "04",
  gen5: "05",
  gen6: "06",
  gen7: "07",
  gen8: "08",
  gen9: "09",
  champions: "CH",
};

const warnings = [];
function warn(type, detail) {
  warnings.push({ type, detail });
}

const fileSummaries = [];
const idToFiles = new Map(); // id -> [fileName,...] （ファイル間重複検出用）
const allEntries = []; // 備考の（id: …）参照の検査用 { entry, where }

// 備考の中の「（id: 05108）」のような他配信への参照
const NOTE_ID_REF = /[（(]id:\s*([0-9A-Z][0-9A-Z-]*)[）)]/g;
const VERIFIED_FIELDS = new Set(schema.$defs.entry.properties.verified.properties.fields.items.enum);
const VERIFIED_METHODS = new Set(schema.$defs.entry.properties.verified.properties.method.enum);

for (const fileName of files) {
  const filePath = path.join(distributionsDir, fileName);
  const payload = JSON.parse(fs.readFileSync(filePath, "utf8"));

  // ---- 封筒 ----
  if (payload.schemaVersion !== 1) {
    throw new Error(`${fileName}: schemaVersion は 1 である必要があります (got: ${payload.schemaVersion})`);
  }
  if (typeof payload.dataset !== "string" || !/^(gen[1-9]|champions)$/.test(payload.dataset)) {
    throw new Error(`${fileName}: dataset が不正です (got: ${payload.dataset})`);
  }
  if (!Array.isArray(payload.entries)) {
    throw new Error(`${fileName}: entries は配列である必要があります`);
  }

  const dataset = payload.dataset;

  // ---- 封筒整合: dataset genN ならファイル名 genN.json と一致し、generation===N ----
  const fileGenMatch = fileName.match(/^gen(\d+)\.json$/);
  if (fileGenMatch) {
    const fileGen = Number(fileGenMatch[1]);
    if (dataset !== `gen${fileGen}`) {
      throw new Error(`${fileName}: dataset "${dataset}" がファイル名 (gen${fileGen} 想定) と一致しません`);
    }
    if (payload.generation !== fileGen) {
      throw new Error(
        `${fileName}: generation (got: ${payload.generation}) が dataset "${dataset}" / ファイル名から期待される ${fileGen} と一致しません`
      );
    }
  } else if (dataset === "champions") {
    // ---- 封筒整合: dataset champions は generation===null 固定（genNチェックの対象外） ----
    if (payload.generation !== null) {
      throw new Error(`${fileName}: dataset "champions" の generation は null である必要があります (got: ${payload.generation})`);
    }
  }

  const idsInFile = new Set();

  for (const [index, entry] of payload.entries.entries()) {
    const where = `${fileName}#${index} (id=${entry.id ?? "?"})`;

    // ---- 未知キー検査（手編集正本の防御。schema.json の entry プロパティ集合に無いキーは拒否） ----
    for (const key of Object.keys(entry)) {
      if (!entryPropertyNames.has(key)) {
        throw new Error(`${where}: 未知のフィールド "${key}" があります（distributions/schema.json の entry.properties に未定義）`);
      }
    }

    if ("venues" in entry) {
      if (!Array.isArray(entry.venues) || entry.venues.some((slug) => typeof slug !== "string")) {
        throw new Error(`${where}: venues は文字列の配列である必要があります`);
      }
      if (entry.venues.length === 0) {
        throw new Error(`${where}: venues は1件以上必要です`);
      }
      if (new Set(entry.venues).size !== entry.venues.length) {
        throw new Error(`${where}: venues に重複があります`);
      }
      for (const slug of entry.venues) {
        if (!Object.hasOwn(venuesMap, slug)) {
          throw new Error(`${where}: venues の "${slug}" が mappings/venues.json にありません`);
        }
      }
    }
    if ("locationNote" in entry && (typeof entry.locationNote !== "string" || entry.locationNote.trim() === "")) {
      throw new Error(`${where}: locationNote には空白以外の文字を含む文字列が必要です`);
    }

    // schema の event は type: object で、kind は必須ではない。kind があるときだけ enum で検証する。
    // additionalProperties: false と各プロパティの型（year: integer、他は string）も schema 通りに検証する
    if ("event" in entry) {
      const ev = entry.event;
      if (ev === null || typeof ev !== "object" || Array.isArray(ev)) {
        throw new Error(`${where}: event はオブジェクトでなければなりません（distributions/schema.json）`);
      }
      for (const key of Object.keys(ev)) {
        if (!eventPropertyNames.has(key)) {
          throw new Error(`${where}: event に未知のフィールド "${key}" があります（distributions/schema.json の event.properties に未定義）`);
        }
      }
      if ("kind" in ev && !eventKinds.has(ev.kind)) {
        throw new Error(`${where}: event.kind "${ev.kind}" が distributions/schema.json の enum にありません`);
      }
      if ("region" in ev && !eventRegions.has(ev.region)) {
        throw new Error(`${where}: event.region "${ev.region}" が distributions/schema.json の enum にありません（受け取れる地域は entry.region に書く）`);
      }
      if ("year" in ev && !Number.isInteger(ev.year)) {
        throw new Error(`${where}: event.year は整数である必要があります (got: ${JSON.stringify(ev.year)})`);
      }
      for (const key of ["schedule", "location", "winner", "winnerX"]) {
        if (key in ev && typeof ev[key] !== "string") {
          throw new Error(`${where}: event.${key} は文字列である必要があります (got: ${typeof ev[key]})`);
        }
      }
    }

    // ---- entryClosed（新規入手の終了。endDate とは独立なので前後関係は見ない） ----
    if ("entryClosed" in entry) {
      const ec = entry.entryClosed;
      if (ec === null || typeof ec !== "object" || Array.isArray(ec)) {
        throw new Error(`${where}: entryClosed はオブジェクトである必要があります`);
      }
      for (const key of Object.keys(ec)) {
        if (!entryClosedPropertyNames.has(key)) {
          throw new Error(`${where}: entryClosed に未知のフィールド "${key}" があります`);
        }
      }
      if (!entryClosedReasons.has(ec.reason)) {
        throw new Error(`${where}: entryClosed.reason "${ec.reason}" は ${[...entryClosedReasons].join(" / ")} のいずれか`);
      }
      if (typeof ec.checkedAt !== "string" || !isRealDate(ec.checkedAt)) {
        throw new Error(`${where}: entryClosed.checkedAt は実在する日付（YYYY-MM-DD）で必須です (got: ${JSON.stringify(ec.checkedAt)})`);
      }
      if (ec.checkedAt > todayJst) {
        throw new Error(`${where}: entryClosed.checkedAt "${ec.checkedAt}" が今日（日本時間 ${todayJst}）より後です`);
      }
      if ("closedOn" in ec && (typeof ec.closedOn !== "string" || !isRealDate(ec.closedOn))) {
        throw new Error(`${where}: entryClosed.closedOn は実在する日付（YYYY-MM-DD）である必要があります (got: ${JSON.stringify(ec.closedOn)})`);
      }
      if ("closedOn" in ec && ec.closedOn > ec.checkedAt) {
        throw new Error(`${where}: entryClosed.closedOn "${ec.closedOn}" が checkedAt "${ec.checkedAt}" より後です（終了を確認してから記録する）`);
      }
      if (typeof ec.note !== "string" || ec.note.trim() === "") {
        throw new Error(`${where}: entryClosed.note には空白以外の文字を含む文字列が必要です`);
      }
      if ("references" in ec && (!Array.isArray(ec.references) || ec.references.length === 0
        || ec.references.some((r) => !isHttpUrl(r?.url)
          || Object.keys(r).some((k) => k !== "url" && k !== "label")
          || ("label" in r && typeof r.label !== "string")))) {
        throw new Error(`${where}: entryClosed.references は { url: "https://…", label } の配列（1件以上）`);
      }
    }

    allEntries.push({ entry, where });

    // ---- verified / references（読者に見せる「確認済み」と出典） ----
    if ("verified" in entry) {
      const v = entry.verified;
      if (!VERIFIED_METHODS.has(v?.method)) {
        throw new Error(`${where}: verified.method "${v?.method}" は ${[...VERIFIED_METHODS].join(" / ")} のいずれか`);
      }
      if (!Array.isArray(v.fields) || v.fields.length === 0 || v.fields.some((f) => !VERIFIED_FIELDS.has(f))) {
        throw new Error(`${where}: verified.fields は ${[...VERIFIED_FIELDS].join(" / ")} から1つ以上`);
      }
      if ("date" in v && !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) {
        throw new Error(`${where}: verified.date は YYYY-MM-DD`);
      }
    }
    if ("references" in entry) {
      if (!Array.isArray(entry.references) || entry.references.length === 0
        || entry.references.some((r) => typeof r?.url !== "string" || !/^https?:\/\//.test(r.url))) {
        throw new Error(`${where}: references は { url: "https://…" } の配列（1件以上）`);
      }
    }
    // 確認日や出典URLを備考に書かない（verified / references へ。作業メモは git 履歴へ）
    if (typeof entry.notes === "string" && /で確認（\d{4}-\d{2}-\d{2}）|出典: ?https?:\/\/|重複エントリ .*を統合/.test(entry.notes)) {
      throw new Error(`${where}: notes に確認日・出典URL・統合メモが入っています（verified / references / git 履歴へ移す）`);
    }

    // ---- 必須フィールド ----
    for (const key of ["id", "dexNo", "pokemonName", "games", "eventName", "distributionMethod", "startDate"]) {
      if (!(key in entry)) {
        throw new Error(`${where}: 必須フィールド "${key}" がありません`);
      }
    }
    if (!Array.isArray(entry.games) || entry.games.length < 1) {
      throw new Error(`${where}: games は長さ1以上の配列である必要があります`);
    }

    // ---- 配列であるべきフィールド（存在するなら配列。文字列等ならthrow） ----
    for (const key of ["region", "ribbons", "moves", "specialMoves"]) {
      if (key in entry && !Array.isArray(entry[key])) {
        throw new Error(`${where}: "${key}" は配列である必要があります（実際の型: ${typeof entry[key]}）`);
      }
    }

    // ---- moveByTeraType: moves[slot] が目印で、map のキーがテラスタイプ名 ----
    if ("moveByTeraType" in entry) {
      const mbt = entry.moveByTeraType;
      if (mbt === null || typeof mbt !== "object" || Array.isArray(mbt)) {
        throw new Error(`${where}: moveByTeraType は { slot, map } のオブジェクトである必要があります`);
      }
      const extra = Object.keys(mbt).filter((k) => k !== "slot" && k !== "map");
      if (extra.length > 0) {
        throw new Error(`${where}: moveByTeraType に未知のキーがあります: ${extra.join(", ")}`);
      }
      const { slot, map } = mbt;
      if (!Number.isInteger(slot) || slot < 0 || slot > 3) {
        throw new Error(`${where}: moveByTeraType.slot は 0〜3 の整数である必要があります (got: ${JSON.stringify(slot)})`);
      }
      if (map === null || typeof map !== "object" || Array.isArray(map) || Object.keys(map).length === 0) {
        throw new Error(`${where}: moveByTeraType.map は1件以上のオブジェクトである必要があります`);
      }
      for (const [t, m] of Object.entries(map)) {
        if (typeof m !== "string" || m.trim() === "" || m === TERA_MOVE_MARKER) {
          throw new Error(`${where}: moveByTeraType.map["${t}"] の技名が不正です (got: ${JSON.stringify(m)})`);
        }
      }
      if (!Array.isArray(entry.moves) || entry.moves[slot] !== TERA_MOVE_MARKER) {
        throw new Error(`${where}: moveByTeraType があるときは moves[${slot}] を "${TERA_MOVE_MARKER}" にしてください`);
      }
      for (const t of Object.keys(map ?? {})) {
        if (!teraTypeNames.has(t)) {
          throw new Error(`${where}: moveByTeraType.map のキー "${t}" が mappings/types.json の日本語名にありません`);
        }
      }
    } else if (Array.isArray(entry.moves) && entry.moves.includes(TERA_MOVE_MARKER)) {
      throw new Error(`${where}: moves に "${TERA_MOVE_MARKER}" があるのに moveByTeraType がありません`);
    }

    // ---- ot / otFromPlayer 排他 ----
    if ("ot" in entry && "otFromPlayer" in entry) {
      throw new Error(`${where}: ot と otFromPlayer は同時に存在できません`);
    }

    // ---- otFromPlayer は厳密 true ----
    if ("otFromPlayer" in entry && entry.otFromPlayer !== true) {
      throw new Error(`${where}: otFromPlayer は true 以外許可されません (got: ${entry.otFromPlayer})`);
    }

    // ---- trainerId は文字列 ----
    if ("trainerId" in entry && typeof entry.trainerId !== "string") {
      throw new Error(`${where}: trainerId は文字列である必要があります (got: ${typeof entry.trainerId})`);
    }

    // ---- level は 1..100 の整数 ----
    if ("level" in entry && !(Number.isInteger(entry.level) && entry.level >= 1 && entry.level <= 100)) {
      throw new Error(`${where}: level は1..100の整数である必要があります (got: ${entry.level})`);
    }

    // ---- ivs はキーが {hp,atk,def,spa,spd,spe} のみ・各0..31 ----
    if ("ivs" in entry) {
      if (typeof entry.ivs !== "object" || entry.ivs === null || Array.isArray(entry.ivs)) {
        throw new Error(`${where}: ivs はオブジェクトである必要があります`);
      }
      for (const [k, v] of Object.entries(entry.ivs)) {
        if (!IV_KEYS.has(k)) {
          throw new Error(`${where}: ivs に未知のキー "${k}" があります（許可: hp/atk/def/spa/spd/spe）`);
        }
        if (!(Number.isInteger(v) && v >= 0 && v <= 31)) {
          throw new Error(`${where}: ivs.${k} は0..31の整数である必要があります (got: ${v})`);
        }
      }
    }

    // ---- ivsGuaranteed は0..6整数 ----
    if (
      "ivsGuaranteed" in entry &&
      !(Number.isInteger(entry.ivsGuaranteed) && entry.ivsGuaranteed >= 0 && entry.ivsGuaranteed <= 6)
    ) {
      throw new Error(`${where}: ivsGuaranteed は0..6の整数である必要があります (got: ${entry.ivsGuaranteed})`);
    }

    // ---- id 一意性（ファイル内） ----
    if (idsInFile.has(entry.id)) {
      throw new Error(`${where}: id "${entry.id}" がファイル内で重複しています`);
    }
    idsInFile.add(entry.id);

    // ---- id 重複（ファイル間） ----
    if (!idToFiles.has(entry.id)) idToFiles.set(entry.id, []);
    idToFiles.get(entry.id).push(fileName);

    // ---- dexNo / pokemonName ----
    const master = pokemon[String(entry.dexNo)];
    if (!master) {
      throw new Error(`${where}: dexNo ${entry.dexNo} が pokemon/all.json に存在しません`);
    }
    if (entry.pokemonName !== master.name_ja) {
      throw new Error(
        `${where}: pokemonName "${entry.pokemonName}" が pokemon/all.json の name_ja "${master.name_ja}" と一致しません`
      );
    }

    // ---- games ----
    for (const gameId of entry.games) {
      if (!titleIds.has(gameId)) {
        throw new Error(`${where}: games の "${gameId}" が games/titles.json の id に存在しません`);
      }
    }

    // ---- 日付（形式 + 実在日付の両方を検証。2015-13-40 のような値を弾く） ----
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRe.test(entry.startDate)) {
      throw new Error(`${where}: startDate "${entry.startDate}" が YYYY-MM-DD 形式ではありません`);
    }
    if (!isRealDate(entry.startDate)) {
      throw new Error(`${where}: startDate "${entry.startDate}" は実在しない日付です`);
    }
    if ("endDate" in entry) {
      if (!dateRe.test(entry.endDate)) {
        throw new Error(`${where}: endDate "${entry.endDate}" が YYYY-MM-DD 形式ではありません`);
      }
      if (!isRealDate(entry.endDate)) {
        throw new Error(`${where}: endDate "${entry.endDate}" は実在しない日付です`);
      }
      if (entry.startDate > entry.endDate) {
        throw new Error(`${where}: startDate "${entry.startDate}" が endDate "${entry.endDate}" より後です`);
      }
    }

    // ---- shiny ----
    if ("shiny" in entry && entry.shiny !== "fixed" && entry.shiny !== "conditional") {
      throw new Error(`${where}: shiny "${entry.shiny}" は fixed|conditional のいずれかである必要があります`);
    }

    // ---- ivs / ivsGuaranteed 排他 ----
    if ("ivs" in entry && "ivsGuaranteed" in entry) {
      throw new Error(`${where}: ivs と ivsGuaranteed は同時に存在できません`);
    }

    // ==== ここから warning（集計のみ） ====

    // id プレフィックスがファイル世代と不一致
    const expectedPrefix = GEN_PREFIX[dataset];
    if (expectedPrefix && !String(entry.id).startsWith(expectedPrefix)) {
      warn("id-prefix-mismatch", `${where}: id "${entry.id}" は "${expectedPrefix}" で始まる想定`);
    }

    // region
    if (Array.isArray(entry.region)) {
      for (const r of entry.region) {
        if (!regionValues.has(r)) {
          warn("region-not-in-master", `${where}: region "${r}" が mappings/regions.json の値集合にありません`);
        }
      }
    }

    // distributionMethod（対訳マスターの値集合と、正本ネイティブ値のどちらにも無ければ warning）
    if (
      "distributionMethod" in entry &&
      !methodValues.has(entry.distributionMethod) &&
      !METHOD_NATIVE_VALUES.has(entry.distributionMethod)
    ) {
      warn(
        "distributionMethod-not-in-master",
        `${where}: distributionMethod "${entry.distributionMethod}" が mappings/distribution-methods.json の値集合にも正本ネイティブ値にもありません`
      );
    }

    // ball
    if ("ball" in entry && !ballValues.has(entry.ball)) {
      warn("ball-not-in-master", `${where}: ball "${entry.ball}" が mappings/balls.json の値集合にありません`);
    }

    // nature（"ランダム" は固定ネイチャー無しと判明した場合の許容センチネルなので対象外）
    if ("nature" in entry && !NATURE_SENTINEL_VALUES.has(entry.nature) && !natureNames.has(entry.nature)) {
      warn("nature-not-in-master", `${where}: nature "${entry.nature}" が mappings/natures.json の name_ja にありません`);
    }

    // ribbons
    if (Array.isArray(entry.ribbons)) {
      for (const r of entry.ribbons) {
        if (!ribbonValues.has(r)) {
          warn("ribbon-not-in-master", `${where}: ribbon "${r}" が mappings/ribbons.json の値集合にありません`);
        }
      }
    }

    // ability（"ランダム" は特性未確定と判明した場合の許容センチネルなので対象外）
    // 新規フィールドの違反は既存 ability の警告と分け、最初からエラーにする。
    if ("abilityCandidates" in entry) {
      if ("ability" in entry) throw new Error(`${where}: ability と abilityCandidates は同時に存在できません`);
      const candidates = entry.abilityCandidates;
      if (!Array.isArray(candidates) || candidates.length < 2) {
        throw new Error(`${where}: abilityCandidates は2件以上の配列が必要です`);
      }
      if (new Set(candidates).size !== candidates.length) {
        throw new Error(`${where}: abilityCandidates に重複があります`);
      }
      for (const candidate of candidates) {
        if (typeof candidate !== "string" || !abilityNames.has(candidate)) {
          throw new Error(`${where}: abilityCandidates の値 "${candidate}" が abilities/all.json の name_ja にありません`);
        }
      }
    }

    // 区切り表記（"A/B" 等）は候補の列挙と区別できないため、最初からエラーにする。
    // 候補は abilityCandidates に分ける（T-068 U3 で 07150 を配列化し、再発防止として追加）。
    if ("ability" in entry && typeof entry.ability === "string" && (entry.ability.includes("/") || entry.ability.includes("／"))) {
      throw new Error(`${where}: ability "${entry.ability}" に区切り文字（/・／）が含まれています。候補は abilityCandidates に分けてください`);
    }

    if ("ability" in entry && !ABILITY_SENTINEL_VALUES.has(entry.ability) && !abilityNames.has(entry.ability)) {
      warn("ability-not-in-master", `${where}: ability "${entry.ability}" が abilities/all.json の name_ja にありません`);
    }
  }

  fileSummaries.push({ fileName, dataset, count: payload.entries.length });
}

// ---- id 重複（ファイル間） ----
for (const [id, fileNames] of idToFiles.entries()) {
  if (fileNames.length > 1) {
    throw new Error(`id "${id}" が複数ファイルに存在します: ${fileNames.join(", ")}`);
  }
}

// ---- 備考の（id: …）参照: 参照先が存在し、同じポケモン（図鑑番号）であること ----
// 統合・削除した配信の id を別の配信に使い回すと、ここで参照先のポケモンが食い違って落ちる
// （2026-09-28: 統合で空いた 09114 が WCS2026 のゲッコウガに再利用され、ワッカネズミの備考が別のポケモンを指していた）
const entryById = new Map(allEntries.map(({ entry }) => [entry.id, entry]));
for (const { entry, where } of allEntries) {
  if (typeof entry.notes !== "string") continue;
  for (const match of entry.notes.matchAll(NOTE_ID_REF)) {
    const refId = match[1];
    const target = entryById.get(refId);
    if (!target) {
      throw new Error(`${where}: 備考が参照する id "${refId}" が存在しません（統合・削除済みなら参照を外す）`);
    }
    if (target.dexNo !== entry.dexNo) {
      throw new Error(`${where}: 備考が参照する id "${refId}" は別のポケモン（${target.pokemonName}）です。id を使い回していないか確認`);
    }
  }
}

// ---- duplicateOf: 参照先が存在し、同じポケモンで、参照先自身は重複でないこと ----
for (const { entry, where } of allEntries) {
  if (entry.duplicateOf === undefined) continue;
  const target = entryById.get(entry.duplicateOf);
  if (entry.duplicateOf === entry.id) {
    throw new Error(`${where}: duplicateOf が自分自身を指しています`);
  }
  if (!target) {
    throw new Error(`${where}: duplicateOf "${entry.duplicateOf}" が存在しません`);
  }
  if (target.dexNo !== entry.dexNo) {
    throw new Error(`${where}: duplicateOf "${entry.duplicateOf}" は別のポケモン（${target.pokemonName}）です`);
  }
  if (target.duplicateOf !== undefined) {
    throw new Error(`${where}: duplicateOf "${entry.duplicateOf}" 自身も重複です。本来のエントリを直接指してください`);
  }
}

// ---- 結果表示 ----
console.log("=== ファイル別件数 ===");
let total = 0;
for (const s of fileSummaries) {
  console.log(`  ${s.fileName} (${s.dataset}): ${s.count}件`);
  total += s.count;
}
console.log(`  合計: ${total}件`);

console.log("\n=== warning集計 ===");
if (warnings.length === 0) {
  console.log("  warningなし");
} else {
  const byType = new Map();
  for (const w of warnings) {
    if (!byType.has(w.type)) byType.set(w.type, []);
    byType.get(w.type).push(w.detail);
  }
  for (const [type, details] of byType.entries()) {
    console.log(`  ${type}: ${details.length}件`);
  }
  console.log("\n=== warning詳細 ===");
  for (const [type, details] of byType.entries()) {
    console.log(`\n[${type}] (${details.length}件)`);
    for (const d of details) {
      console.log(`  - ${d}`);
    }
  }
}

console.log("\ndistributions validation passed.");
