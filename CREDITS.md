# クレジット

取得日: 2026-12-20

## 3Dモデル

3種とも Mint の CC0 モデルを使用しています。PBRテクスチャ（baseColor / metallicRoughness / normal）付きで、Web表示用にテクスチャを1024pxへ軽量化しています。静止メッシュのため、歩行・食事・睡眠・飛行の動きはアプリ側のプロシージャルモーションで表現しています。

- 柴犬: 「Shiba Inu Dog」by Mint
  出典: https://mint.gg/free-3d-models/shiba-inu-dog
  ライセンス: CC0 1.0（https://creativecommons.org/publicdomain/zero/1.0/）
  ファイル: `assets/models/shiba.glb`

- 三毛猫: 「Calico Cat」by Mint
  出典: https://mint.gg/free-3d-models/calico-cat
  ライセンス: CC0 1.0（https://creativecommons.org/publicdomain/zero/1.0/）
  ファイル: `assets/models/calico-cat.glb`

- セキセイインコ: 「Budgie Parakeet」by Mint
  出典: https://mint.gg/free-3d-models/budgie-parakeet
  ライセンス: CC0 1.0（https://creativecommons.org/publicdomain/zero/1.0/）
  ファイル: `assets/models/budgerigar.glb`

## ライブラリ

- Three.js: MIT License
  ファイル: `assets/js/vendor/three.min.js`

鳴き声はWeb Audioで合成しており、外部音声素材は使用していません。
部屋の認識（床・天井・障害物の推定）は端末内の画像解析で行い、映像・写真は送信しません。

## 空間認識（8th Wall）

カメラモードの6DoF空間固定（SLAM）には、8th Wall Distributed Engine Binary を使用しています。
エンジンはカメラ開始時に jsDelivr（`@8thwall/engine-binary`）から遅延読み込みされ、リポジトリには同梱していません。

- 公式配布元: https://8thwall.org/docs/engine/overview
- ライセンス案内: https://8thwall.org/docs/open-source/
- ライセンス本文: https://github.com/8thwall/engine/blob/main/LICENSE
- 条件: バイナリのみの制限付きライセンス。商用・非商用とも無償で、体験の一部として組み込む利用が認められています。エンジン自体の販売、改変、リバースエンジニアリングは不可。
- 著作権表示: 公開パッケージ内に表示が含まれます。加えて `index.html` の冒頭コメントとアプリ内クレジットにも明記しています。

This product includes the XR Engine software developed by Niantic Spatial, Inc.
Copyright © 2026 Niantic Spatial, Inc. All rights reserved.
License: https://github.com/8thwall/engine/blob/main/LICENSE
