import {
  Browser,
  detectBrowserPlatform,
  install,
  resolveBuildId,
} from "@puppeteer/browsers";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
if (process.platform !== "linux")
  throw Error(
    "このセットアップはLinux用です。他のOSではブラウザとDriverのパスを環境変数で指定してください。",
  );
const cache = resolve(
  process.env.FORMBACK_BROWSER_CACHE || "/tmp/formback-browsers",
);
await mkdir(cache, { recursive: true });
await mkdir("artifacts", { recursive: true });
const platform = detectBrowserPlatform();
const chromeVersion = await resolveBuildId(Browser.CHROME, platform, "stable");
const chrome = await install({
  browser: Browser.CHROME,
  buildId: chromeVersion,
  cacheDir: cache,
  platform,
});
const driver = await install({
  browser: Browser.CHROMEDRIVER,
  buildId: chromeVersion,
  cacheDir: cache,
  platform,
});
async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw Error(`${r.status}: ${url}`);
  return r.json();
}
async function download(url, path) {
  const r = await fetch(url);
  if (!r.ok) throw Error(`${r.status}: ${url}`);
  await writeFile(path, Buffer.from(await r.arrayBuffer()));
}
const versions = await json(
  "https://product-details.mozilla.org/1.0/firefox_versions.json",
);
const version = versions.FIREFOX_DEVEDITION;
if (!/^[0-9]+\.[0-9]+(?:b[0-9]+)?$/.test(version))
  throw Error("Firefoxの版番号を確認してください");
const arch = process.arch === "arm64" ? "linux-aarch64" : "linux-x86_64";
const ffDir = resolve(cache, `firefox-dev-${version}`);
await mkdir(ffDir, { recursive: true });
const archive = resolve(ffDir, "firefox.tar.xz");
await download(
  `https://archive.mozilla.org/pub/devedition/releases/${version}/${arch}/en-US/firefox-${version}.tar.xz`,
  archive,
);
execFileSync("tar", ["-xf", archive, "-C", ffDir]);
const release = await json(
  "https://api.github.com/repos/mozilla/geckodriver/releases/latest",
);
const suffix =
  process.arch === "arm64" ? "linux-aarch64.tar.gz" : "linux64.tar.gz";
const asset = release.assets.find((x) => x.name.endsWith(suffix));
if (!asset) throw Error("対応するGeckoDriverがありません");
const geckoArchive = resolve(cache, "geckodriver.tar.gz");
await download(asset.browser_download_url, geckoArchive);
execFileSync("tar", ["-xf", geckoArchive, "-C", cache]);
const paths = {
  chrome: chrome.executablePath,
  chromedriver: driver.executablePath,
  firefox: resolve(ffDir, "firefox/firefox"),
  geckodriver: resolve(cache, "geckodriver"),
};
await writeFile("artifacts/browser-paths.json", JSON.stringify(paths, null, 2));
console.log(paths);
