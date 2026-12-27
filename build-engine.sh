#!/bin/sh
set -eu
cd "$(dirname "$0")"
esbuild live=engine/live.ts chart=engine/chart/index.ts --bundle --format=esm --loader:.wasm=file --asset-names='[name]' --outdir=hemograph --entry-names='[name]'
# The entry modules live one directory below the HTML document.
node --input-type=module -e '
import {readFileSync,writeFileSync} from "node:fs"
for(const file of ["hemograph/chart.js","hemograph/live.js"]) {
 const js=readFileSync(file,"utf8")
 const url=JSON.stringify("./blood_charts.wasm")
 if(!js.includes(url)) throw Error("Unexpected WASM asset path")
 writeFileSync(file,js.replace(url,"new URL("+url+",import.meta.url)"))
}'
