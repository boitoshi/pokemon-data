# pokemon-data 開発ノート


## このリポジトリの役割

関連リポジトリ群（distribution-scraper / ribbon-tracker / blog-manager / content-hub / pokebros-tools）が参照する**ポケモン関連データの正本データベース**。pokemon-distribution-app は 2026-10-13 にアーカイブ済み（読み取り専用。配信検索は pokebros-tools の summary-pages に一本化。content-hub ADR 0017・0020）で、もう参照しない。

---

## pokemon/all.json の構造

```json
{
  "6": {
    "no": 6,
    "name_ja": "リザードン",
    "name_en": "Charizard",
    "gen": 1,
    "is_legendary": false,
    "is_mythical": false,
    "types": ["ほのお", "ひこう"],
    "forms": [
      {
        "form_id": "mega-x",
        "form_name_ja": "メガリザードンX",
        "form_name_en": "Mega Charizard X",
        "types": ["ほのお", "ドラゴン"],
        "category": "mega",
        "ability": "かたいツメ",
        "required_item": "リザードナイトX",
        "available_in": ["XY", "ORAS", "SM", "USUM", "LPLE", "ZA", "M-dimension"]
      }
    ]
  }
}
```

### forms カテゴリ一覧

| category | 内容 |
|---|---|
| mega | ZA新規フォーム含む |
| regional | アローラ・ガラル・ヒスイ・パルデア |
| gigantamax | gmax_moveフィールド付き |
| primal | グラードン・カイオーガ |
| zmove | z_crystal・z_moveフィールド付き（SM/USUM専用Zワザ持ち） |
| bond | サトシゲッコウガ（きずなへんげ） |

総数・カテゴリ別件数: `jq '[.[] | .forms[]?] | {total:length,categories:(group_by(.category) | map({category:.[0].category,count:length}))}' pokemon/all.json`

ソース: `forms/special-forms.json`（この repo）
更新時: `uv run scripts/fetch-forms.py --force && uv run scripts/fetch-form-names-en.py`

---

## 作品への種族対応と進行度の解放条件

- `pokemon/game-compatibility.json` は「その作品に**少なくとも1つの姿**を置ける種族」の全国図鑑番号を持つ。野生で捕まえられるか、個体の姿・出身・覚えている技、プレイヤーの進行度は含めない。既存の `forms[].available_in` は姿の登場作品であり、この種族対応表の代わりにはしない。
- `legacyRules` は第3〜7世代の本編で**最終的に**受け入れられる種族の上限。ピカブイなど種族制限がある作品は `explicitGroups` に列挙する。作品ペアは `games/groups.json` の ID を参照する。
- `games/progression-gates.json` は、確認済みの交換・世代間転送・コンテスト施設の解放条件を方法別に持つ。**コンテストに参加できる進行度だけで、交換・転送が解放済みとは判定しない。** セーブ進行度を記録・確認できないときは条件を満たしたと断定しない。
- 出典と確認日はデータ内に記録する。`unverifiedGroups` と `unverified` は未調査の範囲で、非対応を意味しない。`outOfScopeGroups` は今回のリボン取得・転送判定から除く作品を明示する。第8世代以降はDLCや更新で対応種族が変わり得るため、更新時は二次資料の一覧と件数を再照合する。
- `npm run validate:game-compatibility` でグループID・全国図鑑番号・重複・出典・照合済み件数を検証する。リボントラッカーへの取り込みと個体判定への適用は別作業であり、このデータを置いた時点ではアプリの表示は変わらない。

今回の収集元は各レコードの `sources` を参照。剣盾・SV・Z-A は Serebii の非対応一覧から対応種族を求め、Bulbapedia の対応件数と突き合わせた。LA は Serebii のヒスイ図鑑、BDSP・ピカブイは Bulbapedia の対応種族一覧を参照した。

---

## games/titles.json の構造

```json
{
  "id": "sword",
  "name": "ポケットモンスター ソード",
  "name_en": "Pokémon Sword",
  "shortName": "ソード",
  "abbrev": "SW",
  "generation": 8,
  "releaseDate_jp": "2019-11-15",
  "releaseDate_us": "2019-11-15",
  "platform": "Switch",
  "category": "mainline",
  "paired_with": ["shield"],
  "region": "ガラル",
  "dlc": [
    { "id": "ioa", "name": "鎧の孤島", "name_en": "The Isle of Armor", "releaseDate_jp": "2020-06-17", "releaseDate_us": "2020-06-17" },
    { "id": "ct",  "name": "冠の雪原", "name_en": "The Crown Tundra",  "releaseDate_jp": "2020-10-22", "releaseDate_us": "2020-10-22" }
  ],
  "home": { "send": true, "receive": true }
}
```

### フィールド説明

| フィールド | 説明 |
|---|---|
| `group` | ペア単位グループID（`games/groups.json` の `id` と対応）。`available_in` で使う文字列の正本定義 |
| `dlc` | DLC配列。発売日 = そのDLCで解禁される新ポケモンの実装日として管理。DLCのないタイトルはフィールド自体省略 |
| `home.send` | ゲーム→HOMEへポケモンを転送できるか |
| `home.receive` | HOME→ゲームへポケモンを受け取れるか |
| `home.keepsRibbons` | HOME に送ったときリボンが残るか。`true` / `false` / `"unconfirmed"`（未確認）。今は移植版だけが持つ |
| `portOf` | 移植版（`category: "port"`）の移植元 title id（例: `switch_firered` → `firered`）。移植版を指してはいけない。リボン catalog の網羅検証に使う（下記） |

### HOME連携の注意点

- Gen1〜Gen7 3DSタイトル: 直接HOME接続なし（Pokémon Bank経由のみ）→ `send/receive: false`
- レジェンズアルセウス: HOMEとの間で預ける・引き出すの両方ができる → `send: true, receive: true`。剣盾・BDSP で捕まえた子も連れて行ける（ストレンジボールで表示）。出典: 公式 https://www.pokemon.co.jp/ex/pokemonhome/ja/titles/legends_arceus/ （2026-10-04 確認）
- Let's Go系以降のSwitchタイトル: 基本的に `send/receive: true`

---

## ribbons/catalog.json（リボン・あかしカタログ正本）

リボン・あかしの完全カタログ。1要素 = 1リボン（フラグとしての正体）で、`routes` に取得ルート
（ribbon-tracker の1エントリに対応）を持つ。要素キーは `key / name_ja / name_en / kind
("ribbon"|"mark") / introduced_gen / notes(任意) / routes`。

- **正本はこのカタログ**。`mappings/ribbons.json` は EN→JA 対訳（配布データ用）で catalog のサブセット
- `routes[].games` は `games/titles.json` の id のみ使用（tracker 合成id `oras`/`usum`/`lets_go` は消費側の生成時に変換する。
  Switch版FRLG は `switch_firered`/`switch_leafgreen` を catalog に明示して書く。下記「移植版」）
- 消費者: ribbon-tracker `scripts/generate-ribbons.mjs`（ribbons-gen3..9.ts / marks.ts を全自動生成）
- 検証: `npm run validate:ribbons`（key/route.id ユニーク・games 実在・mappings/ribbons.json との整合、
  下記の新項目・services/all.json・titles.json の `portOf` / `home.keepsRibbons`）。エラーは全件まとめて出る

### route の項目（2026-09-29 追加）

決定の経緯は [content-hub ADR 0018](../pokebros-content-hub/docs/adr/0018-ribbon-availability-services-and-ports.md)（2026-10-03 に tracker の ADR 0001 から移設）。

| 項目 | 必須 | 内容 |
|---|---|---|
| `timing` | 必須 | `"on_capture"`（捕獲時・受け取り時にしか付かない。配布リボンも含む）/ `"post_capture"`（後から付けられる） |
| `methods[]` | 任意 | ソフトによって条件や取得可否が違う route にだけ置く。無ければ「サービス依存なし・今も取れる」 |
| `methods[].games` | 必須 | route.games の部分集合。method 間で重複なし・和が route.games と一致 |
| `methods[].availability` | 必須 | `available` / `distribution`（配布・大会次第）/ `ended`（期間・大会の終了）/ `never`（配布実績なし）/ `unconfirmed` |
| `methods[].requiresServices` | 任意 | `services/all.json` の id の配列。**AND**（全部が稼働中のときだけ取れる）。NSO も暗黙にせず書く |
| `methods[].endDate` / `endTime` | 任意 | `availability: "ended"` のときだけ。分かる場合のみ（推測で埋めない）。サービスで終わるものには書かない（services 側で持つ） |
| `methods[].requirements` / `note` | 任意 | そのソフト群だけ条件が違うとき / 読者向けの補足 |
| `excludedPorts` | 任意 | この route には入れないと決めた移植版の title id |
| `references` / `checkedAt` / `verified` | 任意 | 下記の使い分け |

サービス依存・終了・未確認は `methods[]` にだけ書く（route 直下に `availability` などを書くと validate が止める）。

**出典と確認日の使い分け**（配信データの `verified` と意味を揃える）:

- `references`: `[{ url, label }]`。読者に示す出典
- `checkedAt`: `YYYY-MM-DD`。**資料を読んで確認した日**（期限表の `checkedAt` と同じ意味）
- `verified`: `{ method: "in-game" | "official-image", date }`。**実機（または公式画像）で確かめたときだけ**。資料を読んだだけの日に使わない

### 移植版（Switch版FRLG など）

- catalog には移植版の title id を**明示的に書く**。消費側の生成時に移植元から展開しない（元作品の誤りが移植版に広がり、移植版だけの違いが例外リストになるため）
- 移植版は titles.json の `portOf` で移植元を示す。validate は「移植元を含むのに、移植版を games に入れるか
  `excludedPorts` に書くか決めていない route」を全部一覧で出して止める。新しい移植が出たら titles.json に
  `portOf` 付きで足し、出てきた route を1件ずつ決める（件数が多いときは下書きスクリプトを使ってよいが、出力はコミットしてレビューする）

---

## services/all.json（通信サービスの終了日時・2026-09-29）

リボンの取得方法や転送ルートが依存するサービス（ニンテンドーWi-Fiコネクション、PGL、ポケモンバンク、
3DS のオンラインプレイ、NSO、ランクバトル等）の正本。手書き。catalog の `methods[].requiresServices` と
ribbon-tracker の転送ルートが同じ id を参照する。

- 項目: `id` / `name_ja` / `name_en` / `games?`（このサービスを使うソフト。表示・検証用で判定には使わない）/
  `endDate?`（YYYY-MM-DD）/ `endTime?`（HH:MM・JST）/ `note?` / `references?` / `checkedAt`
- **状態（稼働中・終了予定・終了）は持たない。** `endDate` が無い＝終了の告知なし、未来＝終了予定、過去＝終了、を消費側で求める
- `endDate` / `endTime` は期限表と同じく**公式表記をそのまま**入れ、推測で埋めない（時刻が分からなければ省略）。
  閉まる瞬間への変換（+1分）は消費側の仕事

---

## データ更新スクリプト

```bash
# ポケモンマスターデータ（Gen追加時）
uv run scripts/fetch-pokemon.py

# フォームデータ（special-forms.json更新後）
uv run scripts/fetch-forms.py --force

# フォーム英語名補完（fetch-forms.py実行後）
uv run scripts/fetch-form-names-en.py

# ゲームマッピング（titles.json更新後）
uv run scripts/generate-games-mapping.py
```

---

## 配信ポケモン正本と L3 ビルド（2026-07-23）

配信ポケモンデータの正本をこの repo に集約（旧: app→tools→app の循環同期）。3レイヤー構成:

```
L2 正本      distributions/gen3..gen9.json + champions.json（件数: `jq '.counts.total' build/meta.json`。内訳は同 counts が正）
             └ distributions/schema.json 準拠。マスター(pokemon/games/mappings)を参照
L1 マスター  pokemon/all.json, games/titles.json, mappings/* ほか
L3 成果物    build/pokemon.json（app-runtime schema・消費側共通・コミット方式）
```

### スクリプト

| コマンド | 内容 |
|---|---|
| `npm run build`（= `node scripts/build-distributions.mjs && node scripts/build-abbreviations.mjs`） | 前半: L2正本＋L1マスターを join し `build/pokemon.json` を前方向生成。migrate 3本の逆写像。REVERSE_GAME_MAP・ot単一JPN→素文字列/多言語→object・ivs・shiny・form再結合・generation注入。`build/meta.json` サイドカー＋件数単調増加ガード（減少は `ALLOW_BUILD_SHRINK=1` が必要）。後半: `build-abbreviations.mjs` が `build/abbreviations.json`（ゲーム名・配布方法の略称対照表）を生成 |
| `npm run validate` | マスター（`validate-data.mjs`）・配信正本・リボン・作品別種族対応/進行度ゲート・ジムリーダー・四天王の 6 本を順に実行（build 前段の健全性。個別は `validate:master` `validate:distributions` `validate:ribbons` `validate:game-compatibility` `validate:gym-leaders` `validate:elite-four`） |

### build/ をコミットする理由

- 成果物は `build/*` を `.gitignore` 除外（`!build/pokemon.json` `!build/meta.json` `!build/abbreviations.json`）＝**コミット方式**。
- 既存 CI が兄弟 repo を checkout しない前提のため、consumer は生成物をそのまま参照できる。

## 配布場所の正規化

設計の正本は [配布場所の正規化 確定案（v2）](../../fun-lab/draft-cleanup/enrich/venue-design-v1.md)（VM ローカルのファイル）。

- `mappings/venues.json` は凍結したスラッグをキーに、表示名 `name` と検索分類 `category` を持つ。分類は `pokemon-center`、`game-shop`、`theater`、`event-venue`、`tournament-venue`、`partner-store` の6種。L2 の `venues` には原文の登場順で重複なくスラッグを記録し、L3 の `venueCategories` は実体の分類を初出順で重複なく並べて生成する。
- 実体は検索したい単位（店舗網、汎用の受け取り場所、固有の店舗・会場・催し）で作る。固有名が分かる場合はその実体を使い、海外で別の店舗網を指す場合は国や地域ごとに実体を分ける。同じ建物でも催しによって分類が変わる場合は開催回を実体にする（例は幕張メッセの PJCS2019）。オンラインのみの受け取りや6分類に収まらない現地条件は、必要な情報を `locationNote` に保持し、分類検索の対象外とする。
- 新規配信では既存の実体を優先し、該当するものがなければマスターに追加してから参照する。`locationNote` には例外・条件、条件の係り先や選択関係、会場と日程・地域の対応、物理的な場所を伴わない配信の説明を書く。場所欄だけで正しく読めるようにし、理由や手順は `notes` に書く。「全店」など原文にある対象範囲は保持し、明記のない範囲は推測で補わない。出典で係り先を確定できない場合は原文の曖昧さを残す。
- 詳細ページの場所欄では実体の表示名を「・」でつなぎ、実体と補足が両方あれば半角空白で区切る。両方ともなければ場所欄を省く。一覧で補足を省く場合は詳細への直接リンクを置く。
- 取り込み時の場所文字列は標準出力の「配布場所・要レビュー」と `--report` の `locationReview` に、暫定行 ID・L2 ID・原文を出す。新規追加分・既存一致分・L2 ID 未確定分に分ける。レビュー後に `venues` と `locationNote` に反映する。
- pokebros-tools の詳細表示・一覧のキーワード検索・構造化データと、content-hub の記事生成は正規化済みの場所情報を参照する。PR4 で L2・L3 の旧欄と移行基準のスナップショットを廃止した。旧欄250件の原文・移行先・表示・判定理由は [移行台帳](audits/venue-migration/ledger.json) と [対照表](audits/venue-migration/report.md) に記録している。

| 初版で外した項目 | 理由と再検討する条件 |
|---|---|
| `scope` | 範囲と例外は文で正確に表せる。範囲による絞り込みが必要になったら再検討する。 |
| `qualifier` | 自由文字列の表記ゆれが残る。同種の条件がそろい、構造化に利点が出たら再検討する。 |
| `sessions`、参照ごとの `dates` / `region` | 二段のマスター管理や自動展開で対応関係を誤るおそれがある。会場と日程の組み合わせで検索する要件が出たら再検討する。 |
| `parent` | 階層による自動分類では催しの文脈を失う。店舗網の階層で検索する要件が出たら再検討する。 |
| `eligibility` | 実例が少なく、係り先も含めて補足文で表現できる。対象者の条件で検索する要件が出たら再検討する。 |
| `venueLabel`、歴史的な表示名の履歴 | 表示の上書きや履歴は差分管理が必要。生成表示で表せない例や、配布当時の名称を再現する要件が出たら再検討する。 |
| `venueType` | 初版の検索には6分類を使う。分類とは別に実体の種類で検索する要件が出たら再検討する。 |
| `distributionMethod` への経路の移行 | 取り込みの照合キーに影響するため、取り込み側の設計変更と合わせて再検討する。 |

## 新規入手の終了（`entryClosed`・2026-12-23）

基準は「まだ何も持っていない人が、いまから正規に入手して条件を満たせるか」。満たせないと確認した配信にだけ書く。

| 項目 | 必須 | 内容 |
|---|---|---|
| `reason` | 必須 | `event-ended`（参加が条件の大会・催しが終了）/ `code-distribution-ended`（コードの新規配布が終了）/ `software-unavailable`（必要なソフトを新しく入手できない） |
| `closedOn` | 任意 | 新規入手が終わった日。公式に分かるときだけ公式表記どおりに書き、推測で埋めない |
| `checkedAt` | 必須 | 資料を読んで終了を確認した日。日本時間の今日より後は validate が止める（`closedOn` は `checkedAt` 以前なので、こちらも未来日にできない） |
| `note` | 必須 | 読者向けの理由1文。コードやソフトを持っている人がまだ受け取れるなら、それも書く |
| `references` | 任意 | 終了の根拠になる出典 `[{ url, label }]`。`url` はホスト名のある http / https の URL だけ |

- **欄が無い＝未確認。**「いまも入手できる」という意味ではない。消費側は従来どおり扱い、build でも補完しない。
- **`endDate` とは独立。** `endDate` は受け取りの期限なので、コード配布が終わっても有効期限まで変えない（例: 09098 は配布が 2026-10-31 まで、受け取りが 2027-01-31 まで）。
- 別のサービスの期限を `closedOn` に入れない（例: 07153 の `closedOn` は体験版の新規ダウンロード終了日。ポケモンバンクの終了日は HOME へ送れる期限なので `notes` に書く）。
- L3 の `build/pokemon.json` には同じ形のまま出す。

## 移行スクリプト（一度きりの seed・逆写像の対）

`scripts/migrate-gen5-7.mjs` / `migrate-from-app.mjs` / `migrate-champions.mjs`。
`build-distributions.mjs` はこの3本の逆写像。
<!-- 2026-10-07: 移行時の受入テスト test-build-compat.mjs（build と distribution-app のコピーの照合）を引退。比較相手のアプリが ADR 0017 で summary-pages に一本化・アーカイブ待ちになり、main の時点で説明のつかない差分が37件残って FAIL し続けていたため。 -->
<!-- 2026-11-14 T-068 S1: 「現在の構成」節の削除で一緒に消えていたが、時点の状態ではなく再実行の事故を防ぐ記述なので、節として残す（migrate-from-app.mjs は gen8/9 を毎回フル再生成する作り） -->

---

## 期限表（イベント期限データ・2026-08-08）

「開催期間があるイベント」を手書きで持つ表。

| ファイル | 中身 | 配列キー |
|---|---|---|
| `poco-a-pokemon/events.json` | ぽこ あ ポケモンのイベント（ゆめしま・期間限定チャレンジ等） | `events` |
| `raids/tera-raids.json` | SV のテラレイド（最強レイド・イベントレイド） | `raids` |

`distributions/*.json` とは別物。あちらは**配信個体のカタログ**で、1エントリが公開URL
`/pokemon/{id}` を持ち、`build/pokemon.json` 経由で summary-pages に出る（distribution-app は 2026-10-13 アーカイブ）。
期限表が持つのは**開催枠**で、捕れる個体は固定されない（毎回 IV も性格も違い、固定なのは
テラタイプ・レベル・あかしだけ）。カタログに載せる「その個体」が無いので混ぜない。

⚠ レイドで捕る個体が `distributions/` に入っている例はある（`08006` セキタンザン /
`08007` ラプラス＝次世代ワールドホビーフェア '20 Winter のマックスレイド、`otFromPlayer: true`）。
あれは**現地イベントで配られた特定個体**として成立しているので正しい。境目は
「レイドかどうか」ではなく「**カタログに載る個体があるかどうか**」。

### 共通ルール: `checkedUntil` と `checkedAt` を必ず持つ

```json
{
  "$schema": "tera-raids-v1",
  "checkedUntil": "2026-09-30",
  "checkedAt": "2026-08-09",
  "raids": []
}
```

**2つは別のことを表す。混同しない。**

| キー | 意味 | 答える問い |
|---|---|---|
| `checkedUntil` | **この日まで予定を確認済み**（カバー範囲） | 「どこまで把握してる？」 |
| `checkedAt` | **最後に公式を見に行った日**（鮮度） | 「最後に見たのいつ？」 |

`checkedUntil` だけだと穴が開く。イベント0件が正常な状態でありうるため、これが無いと
「予定が無い」と「誰も更新していない」が区別できない（`null` は未確認＝初回記入待ち）。
だが**それだけでは「把握済みの窓の内側に新しい短期告知が落ちた」場合を拾えない** —
`checkedUntil` はまだ未来のままなので期限系の警告は鳴らず、その告知は表に載らないまま終わる。

morning-status の対応（すべて morning brief の `needs_attention` に出る）:

| 判定 | reason | 対象 |
|---|---|---|
| `checkedUntil` が過去日 or `null` | `event_table_expired` | テラレイドのみ |
| `checkedUntil` が7日以内に来る | `event_table_expiring_soon` | テラレイドのみ |
| `checkedAt` から間が空いた（テラレイド5日 / ぽこあ21日） | `event_table_stale_check` | 両方 |
| 表が読めない（404・改名） | `event_table_unreadable` | 両方 |

⚠ **ぽこあは `checkedUntil` 系の警告を切ってある**（2026-08-26。morning-status 側で
`expire_warn` を外した）。公式のイベント告知7件のうち **5件が開催当日の告知**で、
予告が出たのは2件だけ・それも5〜6日前どまり（ハネッコ 03/05→03/10、ヒンバス 08/07→08/13）。
`checkedUntil` は常に開催中イベントの終了日で止まるので、「予定が無い」と
「まだ告知されていない」を原理的に分離できず、**表が正しくても鳴り続ける**。
ぽこあの入口は `checkedAt`（21日）だけにした。テラレイドで `checkedUntil` が機能するのは、
予告が必ず7日前に出るため（実測: 07/10→07/17、07/31→08/07）。
- **`checkedUntil` は引き続き書く。** 「どこまで把握したか」の記録としては有効で、記事側からも読む
- **表が読めないとき（404・改名・PAT 権限喪失）は `expire_warn` に関係なく鳴る。**
  morning-status がこれを `expire_warn` でゲートしていたのを同日に外した（PR #11）。
  「期限切れを見るか」と「ファイルが読めるか」は別の問題

**公式を見に行ったら、新着が無くても `checkedAt` を今日の日付に進めること。**
進めないと「見ていない」と区別が付かず鳴り続ける。逆に言えば、この一手間が
「確認した」という記録そのものになる。`checkedAt` を書かない表は
ファイルの最終コミット日で代用されるが、「見たが新着なし」の日はコミットが立たないので
実際より古く出る（brief の文言に「最終更新から推定」と付く）。

テラレイドの間隔がぽこあより短いのは、SV が畳みに向かっていて告知が唐突な単発に
なりやすいうえ、取り逃すと `mightiest-mark`（さいきょうのあかし）が恒久的に埋まらないため。
ぽこあは復刻もあり本体の日付を戻せば拾えるので長め。**回収可能性で間隔を分けている。**

### エントリのフィールド（`raids/tera-raids.json`）

必須は `id` / `eventName` / `startDate` / `endDate` の4つだけ。残りは分かる範囲で埋める。
morning-status が brief に出すのは**太字の9つ**だけで、残りは記事を書くときの手控え。

| フィールド | 例 | 備考 |
|---|---|---|
| **`id`** | `"sv-2026-08-mewtwo"` | `<ソフト>-<年月>-<英名>`。重複しなければ形式は自由 |
| **`raidType`** | `"mightiest"` / `"event"` | 最強レイドか、通常のイベントレイドか |
| **`eventName`** | `"最強のミュウツー"` | 表示名 |
| **`pokemonName`** | `"ミュウツー"` | 日本語名（`mappings/pokemon_names.json` に合わせる） |
| `dexNo` | `150` | |
| `games` | `["scarlet", "violet"]` | `games/titles.json` のキー |
| `teraType` | `"かくとう"` | |
| **`startDate`** / **`endDate`** | `"2026-08-15"` | ISO日付。開催が分割されるなら期間ごとに1エントリ |
| **`startTime`** / **`endTime`** | `"09:00"` / `"08:59"` | 下記「開催時刻」を読むこと |
| `reward` | `"さいきょうのあかし"` | |
| **`sourceUrl`** | 公式告知URL | 出典。**推測で書かない** |

### エントリのフィールド（`poco-a-pokemon/events.json`）

必須はテラレイドと同じ4つ。時刻とURLの扱いも揃えてある。以下は**綴りが紛らわしいものだけ**。

| フィールド | 例 | 備考 |
|---|---|---|
| **`startTime`** / **`endTime`** | `"05:00"` / `"04:59"` | 下記「開催時刻」を読むこと |
| **`sourceUrl`** | `"https://www.pocoapokemon.jp/ja/news/150/"` | **公式告知**。出典。**推測で書かない** |
| `postUrl` | `"https://www.pokebros.net/pocopoke-event-list/#feebas2026"` | **自サイトの記事**。読者への導線であって出典ではない |

⚠ **`postUrl` を出典として使わない。** これは配信正本（`distributions/*.json`）から来ている
綴りで、あちらでも「個別記事URL」＝うちの記事を指す。一次ソースは `sourceUrl` のほう。

公式ニュースの引き方（JS レンダリングなので一覧は API を直接叩く）:

```bash
curl -sS "https://www.pocoapokemon.jp/api/ja/news/index/?limit=9999"   # 全件。term: 2 がイベント
curl -sS "https://www.pocoapokemon.jp/ja/news/<id>/"                    # 本文は静的HTMLで読める
```

### 開催時刻（`startTime` / `endTime`）

**公式告知の表記をそのまま入れる。** ぽこあは「5:00 〜 4:59」、テラレイドは「9:00 ～ 8:59」で、
どちらも**閉まる直前の1分**を書く流儀（実測: `pocoapokemon.jp/ja/news/150/` /
`sv-news.pokemon.co.jp/ja/page/470.html`）。`04:59` を `05:00` に直さない — 直すと
公式ページと突き合わせたときに見た目が合わなくなる。

排他境界（＝閉まる瞬間）への変換は**消費側の仕事**。morning-status は `endTime` に +1分して
「9:00に閉まる」として扱い、`now < ends_at` の一本で判定する。

⚠ **推測で埋めない。** 種別ごとの既定値（ぽこあ5:00・テラレイド9:00）を当てると、推測が
実測の顔をして出てくる。**省略した場合は「その日いっぱい（時刻未確認）」として扱われ**、
brief も「今日まで（終了時刻は未確認）」と出すので、空のままで正しく動く。

### 更新の入口

自動収集は無い（意図的）。年数件のイベントに対してスクレイパーを持つと、イベントより先に
スクレイパーが壊れるため。morning brief の `event_table_expired` 警告が更新の入口になる。

---

## 今後の実装予定
<!-- 2026-10-13: 「優先度中 / ribbon-tracker の ZA（legends_za）対応（実データ未確認・HOME連携待ち）」を削除。
     ribbons/catalog.json に legends_za のルートが入っている（数える: jq '[.[]|.routes[]|select(.games|index("legends_za"))]|length' ribbons/catalog.json）。
     ただし全ルートで verified は null（実機未確認。資料確認日は checkedAt）。 -->


### 優先度低（YAGNI: 複数リポジトリから需要が出たら対応）

#### 5. `moves.json` / `items.json` のリッチデータ化
- 現状: distribution-scraper が PokeAPI 由来のフラット lookup を使用
- 方針: 別リポジトリからも参照需要が出た時点で pokemon-data に取り込む

---

## 設計方針メモ（Opusレビュー 2026-03-19）

- `all.json` はオブジェクト形式 `{"1": {...}}` を維持（図鑑番号でO(1)参照のため）
- ベースフォームの `types` はそのまま（メガ等のタイプは `forms` を参照）
- `forms` フィールドのないポケモンは `forms` キー自体なし（空配列ではない）
- `form_id` はPokeAPI命名規則に準拠（将来的な英語ソースとの照合用）
- `gigantamax` はタイプ変化なしでも収録（`gmax_move` 情報が有用なため）
- DLCは親タイトルの `dlc[]` 配列で管理（独立エントリにしない）
- HOME連携は `home: {send, receive}` で非対称ケースに対応
- `availableIn` の粒度はタイトルペア単位を維持（DLC単位には細分化しない）

---

## 関連ファイルの場所

| データ | 場所 |
|---|---|
| フォームデータ正本（ソース） | `forms/special-forms.json`（この repo） |
| 配信ポケモンデータ正本 | `distributions/*.json`（この repo） |
| ゲームタイトル定義（参照先） | `../pokemon-ribbon-tracker/src/lib/data/games.ts`（`games/titles.json` + `groups.json` から自動生成。games.ts 冒頭に「直接編集禁止」の注記あり） |

---

## 配信データの出典の優先順位（2026-12-23 オーナー決定）

海外の大会・催しの配信は、次の順に資料を採る。上の資料で決まった項目は、下の資料と違っていても上を採る。

1. **開催国の公式**（例: Pokémon Korea）。サイトから消えたページは Wayback Machine の保存版を使う。Pokémon Korea の昔の画像は、ページが消えていても `https://pokemonkorea.co.kr/s3.php?key=home%2Fdata%2Fdata1_www%2F<年>%2F<月>%2F<ファイル名>` で開けることがある（元の URL は `data1.pokemonkorea.co.kr/<年>/<月>/<ファイル名>` など）
2. **開催国のコミュニティ**（現地語のブログ・ウィキ）。実際に受け取った人の記録があれば、まとめページより優先する
3. **Bulbapedia / Serebii**。どちらも開催国の外でまとめられた資料なので、1・2 が無い項目にだけ使う

- 日本でも受け取れる配信の日付は、従来どおり日本公式を正とする（`distributions/schema.json` の `startDate`）。
- 現地語で検索する。ポケモン名・大会名も現地の表記を使う（例: ライボルト＝썬더볼트、Korean League＝코리안리그）。
- 優先順位は項目ごとに当てはめる。公式の告知に親名・ID が無ければ、その2項目だけ次の順位の資料で決める。
- 食い違いを見つけたら、多数決や推測で決めない。上の順位の資料でも決まらない項目は値を変えず、「未確認」として理由を残す。

**記録する場所**

| 残すもの | 場所 |
|---|---|
| 採った出典（優先順位の高い順。何を確認できたかも書く） | `references` の `url` と `label` |
| 公式の告知画像・実機で確かめた項目と日付 | `verified`（`schema.json` の `verified.fields` にある項目だけ。日付・対象ソフト・受け取り方法は `references` の `label` に書く） |
| 資料どうしの食い違い・未確認の項目についての判定、根拠、確認日 | 下の「裏取りの記録」に1件1行 |

読者向けの `notes` には、確認日や判定の経緯を書かない。

### 裏取りの記録

| id | 項目 | 判定 | 根拠 | 確認日 |
|---|---|---|---|---|
| 06117〜06122 | 日付・対象ソフト | 正本のまま。07-05 はライボルト・バンギラス（X）とカイロス（Y）、07-06 はヘラクロス（X）とヘルガー・ボスゴドラ（Y）。Serebii の「6件とも 07-06・X」は誤り | 公式の特設ページ（保存版）の画像が、日付別・ソフト別に6匹を載せている | 2026-12-23 |
| 06117〜06122 | 親名・ID | 正本のまま（WCS14K、07-05 分は 07054・07-06 分は 07064）。Serebii の「WCSK14・6件とも 07064」は誤り | 公式には記載が無い。会場で6匹を受け取った参加者のブログ（2014-07-10）と포켓몬 위키が一致。ブログは 06121 の見出しだけ「마기라스」（バンギラス）と誤記しているが、特性・持ち物・技からヘルガーと分かる | 2026-12-23 |
| 06117 | 技 | 正本のまま（4つ目は「まもる」）。Serebii の Feint Attack（だましうち）は誤り | 公式の特設ページの画像と参加者のブログが一致 | 2026-12-23 |
| 06117〜06122 | 大会名 | 「포켓몬 월드챔피언십2014 대한민국 대표 선발전」（WCS2014 の韓国代表選抜戦）。`kind: regional` のまま | 公式ニュース（保存版） | 2026-12-23 |
| 07120 | 会場配布の期間 | 2018-03-31〜04-01 に修正（`notes`）。Serebii の「〜04-02」は誤り | 公式の告知画像 | 2026-12-23 |
| 07120 | コード配布の期間 | 正本のまま（2018-04-13〜04-30）。コード自体の有効期限は**未確認**で、`endDate` は配布期間の最終日 | 公式の告知画像。有効期限の記載は見つからなかった | 2026-12-23 |
| 07120 | 親名・ID | 正本のまま（울트라・180331） | 公式には記載が無い。会場で受け取った参加者のブログと포켓몬 위키が一致 | 2026-12-23 |
| 07170 | 大会名 | Korean League 2016-17 SPRING に修正（「Spring Pokémon League」は Serebii の呼び方） | 公式ニュース 2017-04-03（保存版）の「코리안리그 SPRING 2016-17」 | 2026-12-23 |
| 07170 | 期間・対象ソフト・親名・ボール | 正本のまま（2017-04-08〜09、サン・ムーン、멜레멜레、プレシャスボール） | 公式の告知画像 | 2026-12-23 |
| 07170 | 受け取り方法 | 赤外線通信に修正（以前はローカル通信） | 公式の告知画像の「선물 받는 방법: 적외선」 | 2026-12-23 |
| 07170 | ID・性格 | 正本のまま（170408・おくびょう）。**公式では未確認** | 公式の告知画像に記載が無い。포켓몬 위키が Serebii と一致（受け取った人の記録は見つからなかった） | 2026-12-23 |

## 大会情報の編集手順

`distributions/*.json` の `event`（`kind`/`year`/`region`/`schedule`/`location`/`winner`/`winnerX`。`schema.json` に定義済み）を直接編集する。スプレッドシート＋GAS は2026-07-29に引退済み。`champions.json` の `event` 入力済み件数は `jq '[.entries[] | select(.event != null)] | length' distributions/champions.json` で確認する。

### event と tournamentType の定義（2026-11-16 オーナー確定）

- `event` は「その配信が紐づく（開催記念の）大会」を指す。**個体の出自大会ではない**（誰がどの大会で使った個体かは `notes` の文章と親名 `ot` が持つ。`winner` はその大会の優勝者であって個体の持ち主ではない）。
- build が出す `tournamentType` は `event.kind` の表示ラベル写しであり、「イベント種別」であって「受け取り先のゲーム」ではない。ページの所属判定は `games`（build では `gameIds`）だけが正で、tournamentType を所属判定に使わない（例: PJCS2026 記念のリザードンは tournamentType=PJCS のまま、所属はポケモンチャンピオンズ）。
- `kind` の割り当て: `wcs` = 世界大会（World Championships）本体の記念のみ。`regional` = PJCS 以外の選手権サーキット（Regional / National / International Championships、各国の国内選手権・リーグ、韓国の Trainers Cup を含む）。`other` = サーキット外の特別大会（Players Cup 等）。選手権サーキットと無関係なオンライン大会（バトルコンペティション類）には付けない。
- `region`（2026-12-23 追加）= 大会の開催地域（韓国 / 北米 / 欧州 / 南米 / アジア / オセアニア）。build は `tournamentRegion` として出し、海外大会ページの分類に使う。**受け取れる地域の `entry.region` とは別物**で、互いに推測で埋めない。`kind: regional` には原則書く。
  - 未設定は 06139 パチリスの1件だけ。日程（2015-07-03〜05）は北米、親ID（05165）は欧州、`entry.region` は韓国で、[Serebii のイベントDB](https://www.serebii.net/events/dex/417.shtml)（北米: 7/3〜5・ID 05655、欧州: 5/16〜6/14・ID 05165。2026-12-23 確認）のどの行とも一致しない。どの大会の配布を記録したものか決められないため、値を直さず `region` も書いていない。
  - 韓国の9件を `kind: regional`・`region: 韓国` に含める（2026-12-23 オーナー決定）: 07120・07170（Korean League の SPRING 大会）、09053（Winter Festa の公式大会）、06117〜06122（WCS 予選）。世界大会（WCS）本体の記念ではないので、親名が WCS14K でも `wcs` にしない。
  - 06117〜06122・07120・07170 は韓国側の資料で裏取り済み（2026-12-23）。Serebii との食い違いと判定は「配信データの出典の優先順位」の記録を見る。
- 見せ方: 正本は pokebros-content-hub の `docs/data-sources.md`（データサイト行）と ADR 0010（ここに再掲して二重管理しない）。大会別では PJCS・WCS は WordPress のまとめ記事（＋個別記事）が正で Astro 側は転送のみ。Regional は Astro の自動生成ページが受け皿。Champions は Astro（所属は gameIds）。

## L2直接取り込みパイプライン

distribution-scraper の `--json` 出力を `scripts/scrape-to-l2.mjs`（provenance-aware upsert）で取り込み、`anchor.mjs` / `verify-anchor.mjs` で検証する。詳細な挙動はコードが正本。

## CI

`.github/workflows/ci.yml` は `validate` → `build` → `git diff --exit-code build/`（build 鮮度チェック）の順で実行する。**正本を直したら `npm run build` して `build/` もコミットする義務がある**。

## 既知のデータ品質課題

- `champions.json` の `distributionMethod` に `バトルパス Lv.25` と `バトルパス(無料) Lv.25` の2種類があるが、`notes` / `datasetNotes` を読む限りどちらも同じ仕組み（無料枠で Lv.25 到達時の報酬）を指しているように見える。表記ゆれの可能性が高い（2026-08-04 時点で未確認）。揃える場合は `mappings/method-glossary.json` の該当 note も一緒に整理すること
- `gen7.json` の `07100` の `distributionMethod` が `ALOLA` になっており、`validate-distributions.mjs` が warning を出し続けている。意味不明値のため `mappings/method-glossary.json` でも意図的に扱っていない
- `eventName` に日本語を含まない配信レコードが残っている（英語名のまま。Bulbapedia 側に日本語のふしぎなおくりものカード名が無いものは自動取得できず、手動補完が必要。経緯は distribution-scraper の TODO.md）。数える: `jq -s '[.[].entries[]|select(.eventName|test("[ぁ-んァ-ヶ一-龯]")|not)]|length' distributions/gen*.json distributions/champions.json`
  <!-- 2026-10-13: 「13件（07153〜07158 / 08097〜08103）が英語のまま」を削除。0dfdc68（2026-08-04）で日本語化済み（08097〜08099 はその後の重複削除で欠番） -->

## 下流の消費者

- pokemon-ribbon-tracker（`scripts/generate-ribbons.mjs` 等。https://ribbon.pokebros.net/ で公開中）
- pokebros-tools summary-pages（`sync-from-pokemon-data.mjs`）
- content-hub `scripts/generate_distribution_html.py`（配信個別記事HTML）
