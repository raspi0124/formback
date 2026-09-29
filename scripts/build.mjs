import { build } from "esbuild";
import { mkdir, copyFile, writeFile, rm, readFile } from "node:fs/promises";
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const common = {
  manifest_version: 3,
  name: "Formback",
  version,
  description:
    "フォームの入力・選択状態を端末内に保存し、再読み込み後も復元します。",
  permissions: ["storage"],
  host_permissions: ["http://*/*", "https://*/*"],
  content_scripts: [
    {
      matches: ["http://*/*", "https://*/*"],
      js: ["content.js"],
      run_at: "document_idle",
      all_frames: false,
    },
  ],
  action: { default_title: "Formback", default_popup: "popup.html" },
  options_ui: { page: "options.html", open_in_tab: true },
  incognito: "not_allowed",
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'none'",
  },
};
for (const browser of ["chrome", "firefox"]) {
  const dir = `dist/${browser}`;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await build({
    entryPoints: ["src/background.ts", "src/content.ts", "src/ui.ts"],
    outdir: dir,
    bundle: true,
    format: "iife",
    target: ["chrome120", "firefox128"],
    sourcemap: false,
  });
  for (const page of ["popup", "options"])
    await copyFile("src/ui.html", `${dir}/${page}.html`);
  await copyFile("src/ui.css", `${dir}/ui.css`);
  const manifest =
    browser === "chrome"
      ? {
          ...common,
          minimum_chrome_version: "120",
          background: { service_worker: "background.js" },
        }
      : {
          ...common,
          background: { scripts: ["background.js"] },
          browser_specific_settings: {
            gecko_android: { strict_min_version: "142.0" },
            gecko: {
              id: "formback@local.invalid",
              strict_min_version: "142.0",
              data_collection_permissions: { required: ["none"] },
            },
          },
        };
  await writeFile(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));
}
await mkdir("artifacts", { recursive: true });
await build({
  entryPoints: ["tests/react-fixture.jsx"],
  outfile: "artifacts/react-fixture.js",
  bundle: true,
  format: "iife",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});
console.log("Built dist/chrome and dist/firefox");
