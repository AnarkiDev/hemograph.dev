#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist/hemograph
cp favicon.svg favicon.ico apple-touch-icon.png dist/
cp index.html hemograph-share.png archivo.woff2 archivo-license.txt forms.css ui.css ui.js dist/
cp hemograph/blood_charts.wasm hemograph/chart.js hemograph/live.js hemograph/product.css hemograph/product.js hemograph/results.json dist/hemograph/
mkdir -p dist/docs dist/downloads
cp docs/index.html docs/docs.css docs/docs.js dist/docs/
cp downloads/*.tgz dist/downloads/
