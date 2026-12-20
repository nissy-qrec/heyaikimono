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

## 空間固定

ARモードは自前の全画面カメラ表示＋スマホの向き（DeviceOrientation）で
動いており、外部のARエンジンは使用していません。
以前試した8th Wall連携コード（`assets/js/xr8.js`）は実験用に残していますが、
デフォルトでは読み込まれず、エンジン本体も同梱・取得しません。
