# Formback 0.2.0：Android版Firefox対応

## 対応内容

デスクトップ版と共通のFirefoxパッケージに `browser_specific_settings.gecko_android.strict_min_version: "142.0"` を追加した。拡張IDと保存データ形式は0.1.0から変更していない。通常の更新では既存データをそのまま使用する。

- 320〜390px幅に収まるポップアップ・設定画面。ボタンと選択リスト、チェック項目のタップ領域は高さ44px以上。
- サイト権限が不足する場合の「サイトへのアクセスを許可」ボタン。ユーザー操作から直接 `permissions.request` を呼ぶ。
- 設定画面へ元のタブIDを引き継ぐ。Androidの `tabs.query` が部分的な一覧を返す場合でも、一覧の先頭を復元先として選ばない。
- 元のタブがない設定画面では、手動復元・サイト除外・ページ削除を無効にする。全体設定と保存データ一覧は利用可能。
- テキスト、select、チェック状態の保存・復元、イベント設定、機密欄除外はデスクトップと共通。

## 検証範囲

**Androidの実機・エミュレーターでは未検証。** この環境にはADB、Android SDK、エミュレーターがなく、Android上のインストール、権限ダイアログ、ソフトウェアキーボード、OSによるプロセス終了、再起動後の復元は未確認。

関連E2Eは両ブラウザ各6件、計12件すべて成功。[テスト結果](android-e2e-results.json)に記録した。

実施した検証は次のとおり。

- TypeScript型チェック。
- 単体テスト19件。タブIDの検証と設定ページ送信元の検証を含む。
- Android対応情報を含むmanifestへの `web-ext lint`。エラー0、警告0。
- デスクトップFirefox Developer Edition 158.0、Chrome for Testing 154.0.8037.57上で、手動復元、イベントOFFの副作用防止、設定・削除UI、元タブなしでの誤復元防止、再起動の回帰確認。
- 両デスクトップブラウザ内のiframeで320/360/390pxの表示領域を作り、実際の拡張ポップアップ・設定画面に横はみ出しがないことと、操作ボタンの高さが44px以上あることを検査。この方法はAndroidブラウザやタッチ操作を再現したものではない。

0.1.0の全50件のE2E結果は [従来の検証記録](verification.md) に保持している。0.2.0で再実行した対象はこの変更に関連する回帰テストであり、Android実機の成功結果ではない。

## 端末が用意できたときの確認項目

1. [READMEのAndroid手順](../README.md#android版firefox)で導入し、権限許可・拒否時の表示を確認する。
2. 模擬ページで日本語IME、select・複数選択、チェック欄を操作し、再読み込みとタブ再作成で復元を確認する。
3. 自動／手動、イベントON／OFF、サイト除外、ページ削除を切り替える。
4. 模擬サーバーの受信記録で、イベントOFF時に意図しない送信がないことを確認する。イベントON・値監視モードは送信が起こることも確認する。
5. 署名済みの恒久インストール環境でFirefox再起動後の復元を確認する。一時インストールだけで再起動対応済みとは判断しない。
6. 画面回転・小さい画面・キーボード表示中の操作性を確認する。

## 参照した公式資料

- [Firefox for Androidの拡張開発](https://extensionworkshop.com/documentation/develop/developing-extensions-for-firefox-for-android/)
- [モバイル拡張のUIガイド](https://extensionworkshop.com/documentation/develop/user-experience-guidelines-for-mobile-extensions/)
- [MDNのtabs API互換性データ](https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/tabs.json)
- [MDNのpermissions API互換性データ](https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/permissions.json)

参照日：2026-09-29。特にAndroidでは `tabs.query` の一覧が一部に限られること、`permissions.request` が120以降で利用できることを確認し、実装に反映した。
