#!/bin/sh
# Drive the preview "render a template" feature. The server must already be ready.
set -eu
PORT="${PORT:-4317}"
base="http://127.0.0.1:${PORT}"
root=$(CDPATH= cd -- "$(dirname "$0")/../../../.." && pwd)
evidence="$root/.cursor/skills/verify-hono-email-preview/evidence"
mkdir -p "$evidence"
log="$evidence/drive.log"
: >"$log"

echo "GET ${base}/api/templates" | tee -a "$log"
status=$(curl --silent --show-error --output "$evidence/templates.json" --write-out '%{http_code}' "${base}/api/templates")
echo "status ${status}" | tee -a "$log"
test "$status" = "200"
grep -q '"name":"Welcome"' "$evidence/templates.json"

echo "POST ${base}/api/templates/Welcome/render" | tee -a "$log"
status=$(curl --silent --show-error --output "$evidence/render-welcome.json" --write-out '%{http_code}' \
  -H 'content-type: application/json' \
  -d '{"props":{"name":"Taro"}}' \
  "${base}/api/templates/Welcome/render")
echo "status ${status}" | tee -a "$log"
test "$status" = "200"
node -e '
const fs = require("node:fs")
const body = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
if (typeof body.html !== "string" || !body.html.includes("Welcome aboard, Taro")) {
  console.error("render html missing Welcome aboard, Taro")
  process.exit(1)
}
fs.writeFileSync(process.argv[2], body.html)
' "$evidence/render-welcome.json" "$evidence/render-welcome.html"
echo "html contains Welcome aboard, Taro" | tee -a "$log"
