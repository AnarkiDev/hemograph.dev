#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist/hemograph dist/identity
cp identity/*.png identity/manifest.json dist/identity/
cp templates.css site.css agent.css agent.js dist/
cp favicon.svg favicon.ico apple-touch-icon.png dist/
cp index.html hemograph-share.png archivo.woff2 archivo-license.txt forms.css ui.css ui.js dist/
cp hemograph/blood_charts.wasm hemograph/chart.js hemograph/live.js hemograph/product.css hemograph/product.js hemograph/results.json dist/hemograph/
mkdir -p dist/docs dist/downloads
cp docs/index.html docs/docs.css docs/docs.js dist/docs/
cp downloads/*.tgz dist/downloads/
version=$(node -e '
  const {name, version} = require("./sdk/package.json");
  if (name !== "@anarkidev/hemograph" || !/^\d+\.\d+\.\d+$/.test(version))
    throw Error("Expected a stable Hemograph SDK release");
  process.stdout.write(version);
')
archive="downloads/anarkidev-hemograph-$version.tgz"
tar -xOzf "$archive" package/package.json | node -e '
  const packed = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  const sdk = require("./sdk/package.json");
  if (packed.name !== sdk.name || packed.version !== sdk.version)
    throw Error("Archive does not match sdk/package.json");
'
cp "dist/$archive" dist/latest.tgz
