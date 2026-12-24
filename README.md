# Formback

Firefox（デスクトップ・Android）・Chrome（デスクトップ）向けのフォーム保存・復元拡張です。入力内容をブラウザの拡張専用ストレージに保存し、ページの再読み込みやブラウザ再起動後に復元します。外部送信、クラウド同期、アクセス解析はありません。

## 主な機能

- テキスト系input、textarea、単一・複数select、checkbox・radioに対応。種類ごとに保存・復元を切り替えられます。
- 保存は自動。復元は自動／手動を切り替えられます。
- 復元時の `input` / `change` 発火は初期状態でOFF。全体設定とサイト別上書きを用意しています。
- サイト単位の除外、全体の一時停止、ページ単位・全件削除ができます。
- 保存期限はありません。保存上限は全体で8 MiB、1サイト（オリジン）で6 MiB、1項目で1 MiBです。超過時は既存データを残し、書き込み失敗を表示します。上限に達していても設定の変更と削除はできます。

## 導入

Node.js 24、npm、Python 3を使用します。

```bash
npm ci
npm run package
```

生成物は `dist/chrome/`、`dist/firefox/`、`artifacts/formback-chrome-0.2.0.zip`、`artifacts/formback-firefox-0.2.0.xpi` です。XPIは未署名です。

### Chrome

1. `chrome://extensions` を開き、デベロッパーモードをONにします。
2. 「パッケージ化されていない拡張機能を読み込む」で `dist/chrome` を選びます。ZIPを使う場合は先に展開します。
3. 通常のWebページを再読み込みし、Formbackのポップアップを開きます。

更新時は同じフォルダにビルドして拡張を再読み込みしてください。フォルダを移すと拡張IDが変わり、以前の保存内容が引き継がれない場合があります。

### Firefox：一時的な動作確認

1. `about:debugging#/runtime/this-firefox` を開きます。
2. 「一時的なアドオンを読み込む」で `dist/firefox/manifest.json` を選びます。
3. 必要に応じて拡張のWebサイトへのアクセスを許可し、対象ページを再読み込みします。

一時アドオンはFirefox終了時に解除されます。この方法だけでは再起動後の恒久利用はできません。

### Firefox：再起動後も使う

通常版Firefoxで恒久利用するにはMozillaによる署名が必要です。AMOの開発者画面から自己配布用（非掲載）の署名を申請し、署名済みXPIをインストールします。ストア公開・署名申請はこのリポジトリのビルドには含まれません。

開発用には、通常のプロファイルと分けたFirefox Developer Editionで `xpinstall.signatures.required=false` を設定し、未署名XPIをインストールできます。自動テストもこの方式を使い、終了・再起動後に拡張とデータが残ることを確認します。

公式手順：[Firefoxの一時インストール](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)、[署名と配布](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/)、[Chromeの拡張読み込み](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)。

### Android版Firefox

Firefox 142以降を対象として、デスクトップ版と共通の `formback-firefox-0.2.0.xpi` にAndroid対応情報を含めています。**Android実機・エミュレーターでの動作は未検証です。** API互換性検査とデスクトップブラウザ上での狭幅UIテストを実施しています。検証範囲は [Android対応の記録](docs/android-support.md) を参照してください。

通常利用には署名・配布が必要です。AMOのAndroid対応拡張として公開した後は、Android版Firefoxの拡張機能メニューまたはAMOからインストールできます。このリポジトリのXPIは未署名で、AMOへの公開・署名申請は行っていません。未署名XPIを通常版Firefoxに直接読み込んで恒久利用できるという意味ではありません。

導入後は対象のWebページを開き、Firefoxの拡張機能メニューからFormbackを選択します。サイト権限が不足している場合は「サイトへのアクセスを許可」を押してから対象ページを再読み込みしてください。アクセス権限を要求するだけで、ページの自動再読み込みや送信は行いません。

Formback内の「設定を開く」は操作元のタブを引き継ぎます。ブラウザの拡張管理画面から設定だけを直接開いた場合、ページ別操作は無効になります。別のタブを推測して復元・削除することはありません。全体設定と保存データ一覧は操作できます。

開発用の端末がある場合は、ADBとFirefoxのUSBリモートデバッグを有効にして、次のコマンドで一時的に読み込めます（例はFirefox Nightly）。

```bash
adb devices
npx --yes web-ext run --source-dir dist/firefox --target firefox-android --adb-device DEVICE_ID --firefox-apk org.mozilla.fenix
```

通常版のパッケージ名は `org.mozilla.firefox`、Betaは `org.mozilla.firefox_beta` です。Androidでは端末側のメインプロファイルに読み込まれます。一時読み込みだけでは端末・ブラウザ再起動後のインストール維持を検証できません。

模擬ページへ到達できるネットワークでは `http://100.96.0.22:4173` を使用してください。USB接続のみで確認する場合は `adb reverse tcp:4173 tcp:4173` を設定し、ホスト側も `HOST=127.0.0.1 PORT=4173 npm run fixture` で起動して、端末内の `http://127.0.0.1:4173` を開けます。このループバック利用はUSB経由の内部検証専用です。

公式資料：[Android拡張の開発・読み込み](https://extensionworkshop.com/documentation/develop/developing-extensions-for-firefox-for-android/)、[Android版Firefoxへのインストール](https://support.mozilla.org/en-US/kb/find-and-install-add-ons-firefox-android)。

## 保存・復元のルール

- 保存先はオリジン（プロトコル・ホスト・ポート）とパスで区別します。クエリ・ハッシュ・ログインアカウントは区別しません。同じパスで別のレコードを編集するサイトでは、必要に応じてサイトを除外してください。
- 入力変更後300msで保存し、連続入力中も最大1秒間隔で保存します。バックグラウンドタブではブラウザによるタイマー制限を受けます。IME変換中は確定まで保存を待ちます。ページを開いてから一度もクリック・キー操作・IME入力をしていない間の変更は保留し、操作後に次の変更があったときや、ページを離れるときなどに保存します。
- **空文字は以前の保存値を消しません。** 文章を消して再読み込みすると以前の文章が復元されます。完全に消すには、拡張の「このページのデータを削除」を使ってください。
- selectの空値・選択解除、チェック解除は保存します。
- テキストは空欄だけ、select・チェック欄は未操作の初期状態だけ復元します。自動・手動とも編集中の欄は上書きしません。
- ID・nameのない項目、照合が曖昧な項目、フォーム構造が変わった項目は復元しません。無理に位置で合わせることはしません。
- 対象種類をOFFにしても保存済みデータは残ります。再びONにしてページを再読み込みすると復元対象になります。
- 送信による自動削除はありません。一般の拡張から送信成功を確実には判別できないためです。

## 安全性と対応範囲

復元イベントは初期状態でOFFです。ONでは、変化した項目に `input`、`change` を各1回発火します。拡張自身がクリック、フォーカス移動、キー操作、`submit()`、`requestSubmit()`を呼ぶことはありません。ただし、サイト側のイベント処理が自動送信・画面遷移を行うことがあります。

値を定期監視するサイトは、イベントOFFでも復元を検知できます。任意のサイトで副作用ゼロを保証するものではありません。React等では表示値と内部状態が一致しない場合もあります。対象サイトの仕様に応じて手動復元・イベント設定・除外を選んでください。

パスワード、hidden、file、操作ボタン、無効・読み取り専用の欄、`autocomplete=off` の欄・フォームは対象外です。「パスワードを表示」で文字が見える状態になった欄も、パスワードとして扱います。

次の内容を表す欄も対象外です。`id`、`name`、`placeholder`、`aria-label`、`label`、`autocomplete` の英語・日本語の語で判定します。`otp_code`、`pinCode`、`cvv2` のように、記号・大文字・数字で区切った名前も認識します。

- パスワード、パスコード、暗証番号・PIN、秘密情報（secret）、トークン、APIキー、秘密鍵
- 認証コード、確認コード、検証コード、ワンタイムコード、二要素認証（OTP・2FA・MFA）、復旧用・予備のコード
- カード番号、カードの有効期限、セキュリティコード（CVV・CVCなど）。英語では `credit card`・`debit card` を含む名前の欄も対象外です

これらの語を手がかりにするため、会員カード番号や、地図の位置を示す `pin` という名前の欄なども対象外になります。反対に、手がかりのない名前だけの欄は認識できません。「クレジットカード」「有効期限」「確認番号」だけの欄は、別の用途にも使われるため保存します。textareaの `placeholder` は注意書きに使われることが多いため、判定に使いません。

「パスワードを表示」を押したときに別の入力欄へ差し替えるサイトでは、差し替え後の欄に手がかりがないと、パスワードと認識できずに保存することがあります。そのようなサイトは除外してください。

以前の版で保存した対象外の値は、更新後の起動時に `id` と `name` で判定して削除します。`label` などでしか判定できない値は、保存したときと同じ構成のフォームを再び開いたときに、該当する欄の値だけを削除します。再び開かないページ、一時停止中や除外中のサイト、構成の変わったフォームの値は自動では消えません。設定画面から、ページごと、またはすべてまとめて削除できます。

自由記述の本文に書かれた機密情報を自動的に見分ける機能はありません。保存データは拡張の領域に隔離しますが、追加のパスフレーズ暗号化は行いません。復元した値は閲覧ページから読み取れます。

対応するinputの型は `text/email/tel/url/search/number/date/datetime-local/month/week/time/checkbox/radio` です。iframe、Shadow DOM、contenteditable、独自入力ウィジェット、sandboxでオリジンが隔離されたページ、プライベートブラウジング、ブラウザの内部ページは対象外です。保存完了前の強制終了による未保存分は保証対象外です。

## 開発・検証

```bash
npm run typecheck
npm test
npm run setup:browsers
npm run package
npm run test:e2e
```

ブラウザセットアップはLinux用です。公式Chrome for Testingと同じ版のChromeDriver、公式Firefox Developer Edition、GeckoDriverを `/tmp/formback-browsers` に取得し、パスを `artifacts/browser-paths.json` に記録します。`FORMBACK_BROWSER_CACHE` で保存先を変更できます。

既存のブラウザを使う場合は `CHROME_BINARY`、`CHROMEDRIVER`、`FIREFOX_BINARY`、`GECKODRIVER` で指定できます。Firefoxの完全再起動テストには未署名拡張の恒久インストールに対応する開発版が必要です。

E2Eは専用プロファイルを `.test-profiles/` に作成します。普段使用するプロファイルは変更しません。模擬サイトは既定で `100.96.0.22:4173` と、オリジン分離テスト用の `100.96.0.22:4174` を使用します。`FIXTURE_ORIGIN` で変更できます。`BROWSERS=firefox` または `BROWSERS=chrome` で片方だけ、`TEST_FILTER` でテスト名を絞れます。

結果・通信記録・スクリーンショットは `artifacts/` に出力します。保存失敗と競合はバックグラウンド実装を実行する単体テストでも検証します。IMEはブラウザの自動操作機能で変換中の状態を作って保存抑制を検証し、OSの日本語IMEそのものは自動操作しません。

模擬ページだけを起動する場合：

```bash
npm run build
npm run fixture
```

ブラウザで `http://100.96.0.22:4173` を開きます。入力内容はテスト用の架空データにしてください。イベント送信・値監視モードでは入力値を模擬サーバーに送信し、メモリ内に記録します。

### Dockerによる代替検証

```bash
docker build -f tests/docker/Dockerfile -t formback-e2e .
docker run --rm --shm-size=1g formback-e2e
```

Docker内のE2Eは内部利用専用のため、模擬ページをコンテナ内の `127.0.0.1` にバインドします。利用者向けプレビューを公開する設定ではありません。特権モードやホストのbinfmt変更は不要です。

## GitHub Actionsとリリース

`main` へのpush・Pull Request・手動実行で、フォーマット、型チェック、単体テスト、両ブラウザの実拡張E2Eを実行します。CI内の模擬ページは内部検証専用のため `127.0.0.1` にバインドします。成功した実行の `release-packages` artifactからChrome ZIP・Firefox XPI・チェックサムを取得できます（保持30日）。パッケージの作成とブラウザを使う試験は別のジョブで、公開には作成ジョブのファイルだけを使います。

`package.json` と `package-lock.json` のバージョンに一致する `vX.Y.Z` タグをpushすると、同じ検証を通過したファイルをGitHub Releasesに公開します。例えば次の更新では：

```bash
npm version 0.2.1
git push origin main
git push origin v0.2.1
```

`npm version` は作業ツリーがクリーンな状態で実行してください。バージョン更新コミットとタグを作成します。タグとパッケージのバージョンが不一致の場合は公開しません。公開済みReleaseは上書きしません。アップロード中に失敗して下書きが残った場合は、失敗理由を解消し、その下書きをGitHub上で削除してからActionsを再実行してください。

ReleaseにはChrome ZIP、**未署名**のFirefox XPI、`SHA256SUMS` を添付します。ブラウザバージョンを含む試験結果は、Actionsの `test-evidence` artifactから取得できます（保持14日）。Firefoxの署名・ストア申請は自動化していません。Android実機の検証もCIには含みません。Linux・Node.js 24でビルドし、依存関係はlockfile、使用する公式ActionsはコミットSHAで固定しています。ブラウザは検証時点のChrome for Testing stableとFirefox Developer Editionを取得します。

## ソース構成

- `src/background.ts`：保存要求の直列化、容量制限、対象外になった保存値の削除、削除・設定の世代管理、送信元検証。
- `src/content.ts` / `src/fields.ts`：入力監視、フォーム照合、編集保護、復元。
- `src/ui.ts` / `src/ui.html` / `src/ui.css`：日本語のポップアップ・設定画面。
- `tests/`：模擬ページ、単体テスト、両ブラウザの実拡張E2E。
- `docs/verification.md`：実際に実行した検証結果と制約。
