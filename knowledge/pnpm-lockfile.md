---
type: Reference
title: pnpm 12 のバージョン固定とロックファイル
description: pnpm 本体のバージョンと配布物の整合性情報がロックファイルにどう記録されるかを、12.26.0 で確認した。
status: stable
generated: { by: codex, at: 2026-12-06T18:11:29Z }
verified:
  - { by: process:pnpm-frozen-install, at: 2026-12-06T18:11:29Z }
sources:
  - id: release
    resource: https://github.com/pnpm/pnpm/releases/tag/v12.26.0
    title: pnpm 12.26 リリースノート
  - id: action
    resource: https://github.com/pnpm/action-setup/blob/ea17c68df8912ef543352723c149a84f56e3d413/README.md
    title: CI の pnpm セットアップ
---

`package.json` の `packageManager` で pnpm のバージョンを固定する。CI と Pages のワークフローはこの指定を読む。[^action]

pnpm 12.26.0 で 11 系が生成したロックファイルを使って初回インストールすると、`--frozen-lockfile` でも pnpm 本体と各プラットフォーム用バイナリの整合性情報が先頭に別の YAML ドキュメントとして追加された。2 番目のドキュメントにあるアプリの依存関係はバイト単位で一致した。

macOS arm64 の一時ディレクトリで `pnpm install --frozen-lockfile` を実行し、キャッシュ済みの Nix 開発シェルに含まれる pnpm 12.3.4 からも 12.26.0 に切り替わることを確認した。[^release]

[^release]: pnpm 12.26 の pnpm バージョン切り替えに関する変更。

[^action]: `packageManager` を指定した場合のセットアップ。
