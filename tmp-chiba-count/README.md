# 千葉市中央区の向きだけの一方通行（2026-12-25）

- `patches/`: origin/main 3c835e17 の上に当てる 2 本（`git am`）。データと knowledge。
- `countOneway.ts`: 数える道具。リポジトリの根で
  `pnpm exec tsx countOneway.ts <data フォルダ> <16-x-y.pbf のフォルダ> <out.json> 140.07,35.53,140.19,35.64`
  - 前は当てる前の `public/data`、後は当てた後の `public/data` を渡す。
  - 3 × 3 がそろう z16 タイルだけを真ん中として数える。数える約束はファイルの頭に書いた。
- `count-before.json`・`count-after.json`: 手元の 86 タイル（`count-tiles.txt`）、真ん中 38 枚の結果。
- `ingame.mjs`: ゲームが自分で読んだ道の網を、開いた所の 1 タイル分だけ同じ約束で数える道具（ヘッドレスの Chrome）。
- `merge.py`: 新しい抽出から向きだけの行だけを足した道具（パッチに結果が入っているので、もう掛けなくてよい）。
- `ekimae-before.png`・`ekimae-after.png`: 千葉駅前大通り。`nitona-after.png`: 向きが変わった 35.6017,140.1497 を上から。
