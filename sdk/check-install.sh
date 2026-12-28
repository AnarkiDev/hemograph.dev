#!/bin/sh
# Run after deployment. Use --archive before enabling the npm redirect.
set -eu
cd "$(dirname "$0")/.."
origin=https://hemograph.dev
version=$(node -p "require('./sdk/package.json').version")
archive="downloads/anarkidev-hemograph-$version.tgz"
work=$(mktemp -d)
echo "Test project: $work"
curl -fsS -A Mozilla/5.0 "$origin/" -o "$work/home"
grep -qi '<html' "$work/home"
curl -fsS -A Twitterbot/1.0 "$origin/" -o "$work/preview"
grep -q 'og:image' "$work/preview"
for path in "$archive" latest.tgz; do
  curl -fsS -A npm/11 "$origin/$path" -o "$work/archive"
  cmp "$archive" "$work/archive"
done
if [ "${1:-}" = --archive ]; then
  target="$origin/latest.tgz"
else
  target=$origin
  for header in 'User-Agent: npm/11' 'pacote-req-type: tarball'; do
    for option in --head --get; do
      result=$(curl -sS "$option" -H "$header" -o /dev/null -w '%{http_code} %{redirect_url}' "$origin/")
      echo "$option $header -> $result"
      test "$result" = "302 $origin/latest.tgz"
    done
  done
fi
cd "$work"
echo '{"name":"hemograph-smoke","private":true}' >package.json
export npm_config_userconfig="$work/empty.npmrc" npm_config_cache="$work/cache"
touch "$npm_config_userconfig"
npm install "$target" --ignore-scripts --no-audit --no-fund
npm ls "@anarkidev/hemograph@$version"
node -e 'const p = require("./node_modules/@anarkidev/hemograph/package.json")
if (p.name !== "@anarkidev/hemograph" || p.version !== process.argv[1]) process.exit(1)' "$version"
