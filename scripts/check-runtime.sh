#!/bin/sh
# Test the exported Workbench through the same HTTP server used by browsers.
set -eu
url=${1:-http://127.0.0.1}
root=${2:-/usr/share/nginx/html}
page=$(curl -fsS "$url/")
popout=$(curl -fsS "$url/runtime/popout.html")
curl -fsSI "$url/" | grep -i '^Cache-Control: no-cache'
for asset in "$root"/runtime/workbench-*.js "$root"/runtime/workbench-*.css "$root"/runtime/pdf.worker-*.js; do
  test -s "$asset"
  name=${asset##*/}
  headers=$(curl -fsSI "$url/runtime/$name")
  echo "$headers" | grep -i '^Cache-Control: .*immutable'
  case "$name" in
    workbench-*) echo "$page" | grep -Fq "$name" ;;
  esac
  case "$name" in
    *.js) echo "$headers" | grep -Ei '^Content-Type: (application|text)/javascript' ;;
    *.css)
      echo "$headers" | grep -i '^Content-Type: text/css'
      echo "$popout" | grep -Fq "$name"
      ;;
  esac
done
# An old asset URL must never cache an error or return the Workbench HTML as JS.
missing="$url/runtime/workbench-00000000.js"
test "$(curl -sS -o /dev/null -w '%{http_code}' "$missing")" = 404
curl -sSI "$missing" | grep -i '^Cache-Control: no-store'
