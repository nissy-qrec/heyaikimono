# 部屋に住む生き物

柴犬・三毛猫・セキセイインコが部屋で生活する、無料の3D育成Webアプリです。課金要素はありません。

公開URL: https://heyaikimono.vercel.app

## できること

- 本物に近い3Dモデル3種を、無料でいつでも呼び替え
- 生き物の自律行動（歩く・止まる・見回す・眠る・寄ってくる、インコは飛行）
- 餌をあげる・呼ぶ・遊ぶ・なでる
- 部屋写真の登録と、寝床・ごはん・止まり木の位置指定
- カメラ映像への重ね表示（映像は端末内表示のみ）
- 名前付け、やさしい／本気モード
- 空腹・元気・なつき・体調、生活日記、端末内保存
- Web Audioで合成した鳴き声
- iPhoneのホーム画面へ追加可能

部屋をタップして生き物を移動させる操作や、吹き出しでしゃべる表現はありません。

## 構成

ビルド不要の静的サイトです。Vercelへそのままデプロイできます。

```text
index.html
manifest.webmanifest
assets/
  css/app.css
  js/app.js       画面と操作
  js/scene.js     Three.js表示と自律行動
  js/state.js     状態・時間経過・保存
  js/audio.js     鳴き声合成
  js/vendor/      Three.js
  models/         GLBモデル
  images/         アイコン
CREDITS.md
```

## ローカル確認

```bash
python3 -m http.server 8000
```

ブラウザで `http://localhost:8000` を開きます。ES ModulesとGLB読み込みのため、ファイル直接表示ではなくHTTPサーバー経由で確認してください。

素材の出典とライセンスは [CREDITS.md](CREDITS.md) を参照してください。
