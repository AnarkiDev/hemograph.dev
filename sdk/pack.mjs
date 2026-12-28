// Run node sdk/pack.mjs after building the site engine and bumping the SDK version.
import { readFileSync, writeFileSync, mkdtempSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "hemograph-"));
const source = path => new URL(path, import.meta.url);
for (const name of ["package.json", "index.js", "index.d.ts", "README.md"])
  copyFileSync(source(name), join(dir, name));

// Embed the binary so that bundlers need no WASM loader or public path.
const wasm = readFileSync(source("../hemograph/blood_charts.wasm")).toString("base64");
let engine = readFileSync(source("../hemograph/chart.js"), "utf8");
for (const [from, to] of [
  ['new URL("./blood_charts.wasm",import.meta.url)', JSON.stringify(wasm)],
  ["WebAssembly.instantiateStreaming(fetch(blood_charts_default))",
   "WebAssembly.instantiate(Uint8Array.from(atob(blood_charts_default), c => c.charCodeAt(0)))"],
]) {
  if (!engine.includes(from)) throw Error("Unexpected engine build. Missing " + from);
  engine = engine.replace(from, to);
}
writeFileSync(join(dir, "engine.js"), engine);
execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination",
  fileURLToPath(source("../downloads/"))], {cwd: dir, stdio: "inherit"});
