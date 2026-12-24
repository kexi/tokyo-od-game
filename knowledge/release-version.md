---
type: Reference
title: バージョン番号とリリース日の表示
description: Web 版はタイトル画面の著作権表示の下と出典・クレジットの先頭に、Mac アプリはタイトル画面の右下と出典・ライセンスの 2 行目に「バージョン 1.1.0（9e4e935）・2026-12-19 リリース」を出す。バージョンは package.json、コミットとリリース日はビルド時に git から読み（scripts/releaseInfo.ts → __RELEASE__）、リリース日はコミットの committer date を日本時間の日付にしたもの。リリースノートは release-notes/<版>.ja.md・.en.md に 1 回だけ書き、タイトル画面の「更新内容」（Web・Mac）と GitHub Release（just release-notes）がそれを読む。
tags: [i18n, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-19T10:00:00+09:00 }
sources:
  - id: tests
    resource: tests/release.test.ts（日本時間の日付、git からの読み取り、git が無いとき、3 言語の文言）
    title: 純粋なロジックのテスト
    author: claude-opus-5-5
  - id: notes-tests
    resource: tests/releaseNotes.test.ts（release-notes/ の揃い、package.json の版のノート、書式、GitHub Release の本文、更新内容の印）と native/tests/Tests.cpp checkReleaseNotes
    title: リリースノートのテスト
    author: claude-opus-5-5
---

# 何をするか

利用者の依頼（2026-12-19）: 「バージョン番号、リリース日を表示」。

- タイトル画面の「© 2026 Kei Nakayama (kexi)」の下と、出典・クレジット（dialog#credits）の見出しの下に、`[data-release]` の行を 1 行出す。
  - 日本語「バージョン 1.1.0（9e4e935）・2026-12-19 リリース」、英語「Version 1.1.0 (9e4e935) · released 2026-12-19」、中国語「版本 1.1.0（9e4e935）· 2026-12-19 发布」。
  - 日付が取れないビルド（git の無い所）は日付を省く（`title.releaseNoDate`）。
- 言語を切り替えると追従する（`bindText`）。i18n/boot.ts から埋めるので、データ量のお知らせの前、ゲーム本体の読み込み前から出る。

# 値の出どころ

- バージョン: `package.json` の `version`。リリースの区切りで手で上げる（ログの `build` ラベルにも同じ値が入る）。
- コミット: `git rev-parse --short HEAD`。
- リリース日: `git log -1 --format=%cI HEAD`（committer date）を日本時間の暦日にしたもの（`src/release.ts` の `jstDay`）。
  - main への push のたびに deploy.yml で GitHub Pages に出すので、main のマージコミットの日付がその版を出した日になる。
  - Why not ビルドした時刻: 同じコミットを 2 回ビルドすると日付が食い違い、開発サーバーではいつも「今日」になる。
  - deploy.yml の checkout は深さ 1 だが、HEAD の日付と短い SHA はそれで読める。
- vite.config.ts の `releaseInfo()`（scripts/releaseInfo.ts）がビルドの開始時に 1 回読み、`__RELEASE__` として埋め込む。tsx などの define の無い所では `{ version: "0", commit: "nogit", date: "" }`。

# Mac アプリ（native/）

- 同じ行をタイトル画面の右下（「TOKYO / 23 WARDS」の上）と、出典・ライセンスの 2 行目に出す（日本語のみ）。
- バージョンは native/CMakeLists.txt が `project()` の前に `../package.json` の `version` を読む（Info.plist の CFBundleShortVersionString も同じ値）。Web 版と Mac アプリでバージョンが食い違わない。
- コミットとリリース日は package-mac の段で `native/ReleaseInfo.cmake` が `Resources/release.txt`（バージョン・コミット・日付の 3 行）に書き、`Catalog` が起動時に読んで `release` にする。日付は `TZ=Asia/Tokyo git log -1 --date=format-local:%Y-%m-%d --format=%cd`（committer date の日本時間の日付）。
  - Why not 構成時のヘッダー: cmake の構成は毎コミット走らないので、古いコミットが残る。package-mac は毎回走る。
  - release.txt が無ければ行を出さない。git の無い所ではコミットが `archive`、日付なし。

# リリースの手順

- 利用者の依頼（2026-12-19）: 「バージョンアップしてリリースしておいて」。1.1.0 は #349 で表示に出たがタグを打たなかったので、次の区切りを 1.2.0 にした。
- 手順:
  1. `package.json` の `version` を上げ、同じ PR で `release-notes/X.Y.Z.ja.md` と `X.Y.Z.en.md` を書く。main へマージする（Web 版は deploy.yml で Pages に出る。Mac アプリも同じ値を読む）。
     - ノートの無い版は `tests/releaseNotes.test.ts` が落とすので、ノートを書かずに版だけ上げることはできない。
  2. `just release-notes X.Y.Z > <リポジトリの外のファイル>` で GitHub Release の本文（日本語のノート・遊ぶリンク・前の版からの比較リンク・英語のノート）を作り、そのマージコミットに `vX.Y.Z` のタグを打って `gh release create vX.Y.Z --target <sha> --notes-file <そのファイル> --latest` で Release を作る（v1.0.0 はハッカソン提出版で、動画と写真を添付）。
- タグ: v1.0.0（2026-10-05、ハッカソン提出）、v1.2.0（2026-12-19）、v1.3.0・v1.3.1・v1.4.0（2026-12-21）。

# リリースノート（更新内容）

- 利用者の依頼（2026-12-21）: 「リリースノートつくようにしたいね」→ どこに付けるかを聞き、「ゲームの中で見せる」を選んだ。
- ノートの置き場所は `release-notes/<版>.<ja|en>.md` の 1 か所だけ。Web 版・Mac アプリ・GitHub Release が同じファイルを読む。
  - 書式は Markdown の小さな部分集合: 先頭に `date: YYYY-MM-DD` だけの front matter、段落、`###` 見出し、`- ` の箇条書き（字下げした行は前の項目の続き）、行の中の `**強調**`・`` `コード` ``・`[文字](https://…)`。それ以外は文字のまま出す。
  - Why not Markdown のライブラリ: Web・C++・GitHub の 3 か所で同じに読めるよう、書けることを絞った。https 以外のリンクは文字にする（`javascript:` などを開かない）。
  - ノートには遊ぶリンクと比較リンクを書かない。GitHub Release の本文にだけ要るので、`just release-notes`（scripts/releaseNotes.ts → `releaseBody`）が足す。
- Web: タイトル画面のバージョンの行の横に「更新内容」（`[data-release-notes]`、src/releaseNotesButton.ts）。押すと src/releaseNotesDialog.ts を読み込んで dialog#release-notes に全部の版を新しい順に出す（今の版に「今のバージョン」）。ノートは `import.meta.glob(..., { query: "?raw" })` でその chunk にだけ入り、タイトル画面の最初のスクリプトには入らない。
  - 中国語のノートは無いので、中国語では英語のノートを出し、その旨を 1 行出す（`releaseNotes.other`）。
  - まだ開いていない版のときはボタンに点を付ける（localStorage `tod.seenVersion`）。初めて来た人には付けない（全部が新しいと言わない）。
- Mac: package-mac が `release-notes/` を `Resources/release-notes/` に写し、Catalog が `.ja.md` だけを読む（native/src/ReleaseNotes.cpp、日本語のみ）。タイトル画面の右下、バージョンの行の上の「更新内容 ›」で画面 `notes`（API の screen・action も `notes`）を開く。出典と同じく ↑ ↓ とスクロールで送る。
  - CoreText の 1 行は幅を超えると横に縮むので、行を 62 em（全角 1、ASCII 0.55）で折り返してから出す。句読点・空白が最後の 16 em にあればそこで折る。
