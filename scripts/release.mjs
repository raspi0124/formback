import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const { version } = JSON.parse(await readFile("package.json", "utf8"));
assert.match(version, /^\d+\.\d+\.\d+$/, "Release version must be X.Y.Z");
const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
assert.equal(lock.version, version, "Lockfile version mismatch");
assert.equal(lock.packages[""].version, version);
if (process.env.GITHUB_REF?.startsWith("refs/tags/")) {
  assert.equal(
    process.env.GITHUB_REF,
    `refs/tags/v${version}`,
    "Tag must match package.json",
  );
}

const sums = [];
for (const [browser, extension] of [
  ["chrome", "zip"],
  ["firefox", "xpi"],
]) {
  const name = `formback-${browser}-${version}.${extension}`;
  execFileSync("python3", [
    "-c",
    `
import json,sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None
 assert set(z.namelist()) == {'manifest.json','background.js','content.js','ui.js','ui.css','popup.html','options.html'}
 m=json.loads(z.read('manifest.json'))
 assert m['version']==sys.argv[2]
 assert m['manifest_version']==3
 if sys.argv[3]=='chrome':
  assert m['background']['service_worker']=='background.js'
 else:
  assert m['background']['scripts']==['background.js']
  assert m['browser_specific_settings']['gecko_android']['strict_min_version']=='142.0'
`,
    `artifacts/${name}`,
    version,
    browser,
  ]);
  const hash = createHash("sha256")
    .update(await readFile(`artifacts/${name}`))
    .digest("hex");
  sums.push(`${hash}  ${name}`);
}
await writeFile("artifacts/SHA256SUMS", `${sums.join("\n")}\n`);
await writeFile(
  "artifacts/release-notes.md",
  `Formback ${version} — フォームの入力・選択状態を端末内に保存・復元する拡張です。

- Chrome: \`formback-chrome-${version}.zip\` を展開し、拡張機能の開発者モードから「パッケージ化されていない拡張機能を読み込む」で導入します。
- Firefox: \`formback-firefox-${version}.xpi\` は **未署名** です。通常版での恒久利用にはMozillaの署名が必要です。デスクトップでの一時読み込み・署名手順はREADMEを参照してください。
- Android版Firefox 142以降向けの設定・画面を含みます。**Android実機・エミュレーターでの動作は未検証** です。未署名XPIを通常版へそのまま恒久インストールすることはできません。
- 復元時のイベント発火は初期状態でOFFです。ONではサイト側の自動送信を誘発する場合があります。値を定期監視するサイトではOFFでも副作用を完全には防げません。
- 保存先は端末内の拡張専用領域です。外部送信・同期機能はありません。

このリリースのパッケージは、型チェック・単体テストと、Chrome / Firefoxに実際の拡張を読み込む模擬ページE2Eを通過してから公開されます。ブラウザバージョンを含む実行結果は、添付の \`e2e-results.json\` に収録しています。スクリーンショット等はActions実行の \`test-evidence\` artifactに保持します（14日）。Androidの実機検証を含むものではありません。

\`SHA256SUMS\` は配布ファイルのSHA-256チェックサムです。導入手順と制約はリポジトリのREADMEを確認してください。
`,
);
console.log(
  `Validated Formback ${version}; checksums and release notes generated.`,
);
