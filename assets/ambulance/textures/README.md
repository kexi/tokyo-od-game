# 救急車用テクスチャ

`scripts/textures/ambulance_textures.py` が手続き生成する（`uv run scripts/textures/ambulance_textures.py`）。モデルは `scripts/blender/ambulance.py`。外部画像・AI 画像生成は使っていない。

| ファイル                 | 寸法      | 用途                                                               |
| :----------------------- | :-------- | :----------------------------------------------------------------- |
| `ambulance_lightbar.png` | 256 × 64  | 赤色の散光式警光灯のレンズ（LED 8 個と反射板）。発光マップを兼ねる |
| `ambulance_plate.png`    | 512 × 256 | 8 ナンバー（特種用途自動車）「品川 830 さ 24-68」。番号は架空      |

- 赤帯・「救急」「AMBULANCE」・ボンネットの鏡文字と汚れは、車体の画像（`scripts/textures/heavy_wear.py`、`assets/heavy/textures/ambulance_skin.jpg`）に描いてある。鏡文字は、前を走る車の鏡で正しく読める向き。
- 赤十字の標章と似た記章、実在の自治体・消防本部の名前や紋章は描いていない（「赤十字の標章及び名称等の使用の制限に関する法律」）。
- 文字は Noto Sans JP（SIL OFL 1.1）のみ（`car_textures.py` の `get_noto_font()`）。
