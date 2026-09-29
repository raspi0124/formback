import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
const { version } = JSON.parse(await readFile("package.json", "utf8"));
await mkdir("artifacts", { recursive: true });
for (const browser of ["chrome", "firefox"])
  execFileSync("python3", [
    "-c",
    `import zipfile,pathlib\np=pathlib.Path('dist/${browser}')\nwith zipfile.ZipFile('artifacts/formback-${browser}-${version}.${browser === "firefox" ? "xpi" : "zip"}','w',zipfile.ZIP_DEFLATED) as z:\n for f in sorted(p.rglob('*')):\n  if f.is_file(): z.write(f,f.relative_to(p))`,
  ]);
