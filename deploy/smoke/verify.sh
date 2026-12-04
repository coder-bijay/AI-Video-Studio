#!/usr/bin/env bash
# Checks a running self-hosted stack from outside, the way a browser and an attacker see it.
#   deploy/smoke/verify.sh <env-file>        (run from the repo root, stack already up)
# Exposure, private networks, TLS + headers, Secure cookies, signed media URLs, private bucket,
# and per-client rate limits behind Caddy + Next. Exits non-zero if any check fails.
#
# The login rate limit is per API process and in memory: restart the api service before running
# this twice in a row, or the owner login is (correctly) refused.
set -uo pipefail
ENV_FILE=${1:?usage: verify.sh <env-file>}
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
P=${COMPOSE_PROJECT_NAME:-avs-prod}
DC=(docker compose -p "$P" -f deploy/compose.prod.yml --env-file "$ENV_FILE")
PORT=${HTTPS_PORT:-443}
APP=https://$APP_DOMAIN${PUBLIC_PORT_SUFFIX:-}
FILES=https://$FILES_DOMAIN${PUBLIC_PORT_SUFFIX:-}
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
pass=0
fail=0
ck() { if [ "$2" = "$3" ]; then echo "  ok   $1"; pass=$((pass + 1)); else echo "  FAIL $1 (got '$2', want '$3')"; fail=$((fail + 1)); fi; }
sha() { if command -v sha256sum >/dev/null; then sha256sum | cut -d' ' -f1; else shasum -a 256 | cut -d' ' -f1; fi; }
json() { python3 -c "import sys,json;print(json.load(sys.stdin)$1)" 2>/dev/null; }

"${DC[@]}" cp caddy:/data/caddy/pki/authorities/local/root.crt "$T/root.crt" >/dev/null 2>&1
# Resolve both hosts to this machine without touching /etc/hosts.
C=(curl -s --cacert "$T/root.crt" --resolve "$APP_DOMAIN:$PORT:127.0.0.1" --resolve "$FILES_DOMAIN:$PORT:127.0.0.1")
J=$T/cookies.txt
H=(-H 'x-requested-with: avs' -H 'content-type: application/json' -H "origin: $APP")

echo "== containers"
ck "migrate finished" "$("${DC[@]}" ps -a migrate --format '{{.State}} {{.ExitCode}}')" "exited 0"
for s in api web content-worker verification-worker video-worker publishing-worker postgres redis minio; do
  ck "$s healthy" "$("${DC[@]}" ps "$s" --format '{{.Health}}')" "healthy"
done

echo "== exposure"
published=$(for c in $("${DC[@]}" ps -q); do
  docker inspect "$c" --format '{{index .Config.Labels "com.docker.compose.service"}} {{range $p,$b := .NetworkSettings.Ports}}{{if $b}}x{{end}}{{end}}'
done | awk '$2!=""{print $1}' | sort -u | tr '\n' ' ')
ck "only caddy publishes ports" "$published" "caddy "
for n in data app; do ck "network $n is internal (no internet)" "$(docker network inspect "${P}_$n" --format '{{.Internal}}')" "true"; done
ck "postgres only on data network" "$(docker inspect "$("${DC[@]}" ps -q postgres)" --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}')" "${P}_data "

echo "== TLS + headers"
ck "app over TLS (verified with Caddy's CA)" "$("${C[@]}" -o /dev/null -w '%{http_code}' "$APP/login")" "200"
ck "http redirects to https" "$(curl -s -o /dev/null -w '%{http_code}' --resolve "$APP_DOMAIN:${HTTP_PORT:-80}:127.0.0.1" "http://$APP_DOMAIN:${HTTP_PORT:-80}/login")" "308"
hdr=$("${C[@]}" -D - -o /dev/null "$APP/login")
ck "HSTS" "$(echo "$hdr" | grep -ci '^strict-transport-security: max-age=31536000')" "1"
ck "nosniff" "$(echo "$hdr" | grep -ci '^x-content-type-options: nosniff')" "1"
ck "frame deny, sent once" "$(echo "$hdr" | grep -ci '^x-frame-options:')$(echo "$hdr" | grep -ci '^x-frame-options: deny')" "11"
ck "no Server/X-Powered-By" "$(echo "$hdr" | grep -ciE '^(server|x-powered-by):')" "0"
ck "API ready through the proxy" "$("${C[@]}" -o /dev/null -w '%{http_code}' "$APP/api/v1/ready")" "200"
ck "metrics not public" "$("${C[@]}" -o /dev/null -w '%{http_code}' -H "authorization: Bearer $METRICS_TOKEN" "$APP/api/v1/ops/metrics")" "404"
ck "metrics reachable inside" "$("${DC[@]}" exec -T api node -e "fetch('http://127.0.0.1:4000/api/v1/ops/metrics',{headers:{authorization:'Bearer '+process.env.METRICS_TOKEN}}).then(r=>console.log(r.status))")" "200"

echo "== login (seeded owner) + secure cookies"
LB=$(python3 -c 'import json,os;print(json.dumps({"email":os.environ["ADMIN_EMAIL"],"password":os.environ["ADMIN_PASSWORD"]}))')
lh=$("${C[@]}" -D - -o /dev/null -c "$J" "${H[@]}" "$APP/api/v1/auth/login" -d "$LB")
ck "login" "$(echo "$lh" | head -1 | awk '{print $2}')" "200"
ck "cookies Secure+HttpOnly" "$(echo "$lh" | grep -i '^set-cookie' | grep -viE 'secure.*httponly|httponly.*secure' | grep -c .)" "0"

echo "== media through signed public URLs"
PID=$("${C[@]}" -b "$J" "${H[@]}" "$APP/api/v1/projects" -d '{"name":"Smoke check"}' | json "['id']")
# A 1×1 PNG: the API only signs uploads for allowed image/video/audio types.
python3 -c "import base64,sys;sys.stdout.buffer.write(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='))" >"$T/px.png"
SIZE=$(wc -c <"$T/px.png" | tr -d ' ')
SUM=$(sha <"$T/px.png")
U=$("${C[@]}" -b "$J" "${H[@]}" "$APP/api/v1/assets/upload-url" -d '{"projectId":"'"$PID"'","mimeType":"image/png","size":'"$SIZE"'}')
UP=$(echo "$U" | json "['uploadUrl']")
AID=$(echo "$U" | json "['assetId']")
ck "upload URL on the files domain" "$(python3 -c "from urllib.parse import urlsplit;import sys;u=urlsplit(sys.argv[1]);print(u.scheme+'://'+u.netloc)" "$UP")" "$FILES"
ck "CORS preflight allows the app origin" "$("${C[@]}" -D - -o /dev/null -X OPTIONS -H "origin: $APP" -H 'access-control-request-method: PUT' -H 'access-control-request-headers: content-type' "$UP" | grep -i '^access-control-allow-origin' | tr -d '\r' | awk '{print $2}')" "$APP"
ck "CORS refuses another origin" "$("${C[@]}" -D - -o /dev/null -X OPTIONS -H 'origin: https://evil.example' -H 'access-control-request-method: PUT' "$UP" | grep -ci '^access-control-allow-origin: https://evil')" "0"
ck "browser PUT through Caddy" "$("${C[@]}" -o /dev/null -w '%{http_code}' -X PUT -H 'content-type: image/png' -H "origin: $APP" --data-binary @"$T/px.png" "$UP")" "200"
ck "tampered signature refused" "$("${C[@]}" -o /dev/null -w '%{http_code}' -X PUT -H 'content-type: image/png' --data-binary @"$T/px.png" "${UP/X-Amz-Signature=/X-Amz-Signature=0}")" "403"
ck "confirm with checksum" "$("${C[@]}" -o /dev/null -w '%{http_code}' -b "$J" "${H[@]}" "$APP/api/v1/assets/confirm" -d '{"assetId":"'"$AID"'","checksum":"'"$SUM"'"}')" "201"
DL=$("${C[@]}" -b "$J" "${H[@]}" "$APP/api/v1/assets/$AID/url" | json "['url']")
ck "download via signed public URL, same bytes" "$("${C[@]}" "$DL" | sha)" "$SUM"
ck "bucket not public" "$("${C[@]}" -o /dev/null -w '%{http_code}' "${DL%%\?*}")" "403"

echo "== client IP behind two proxies"
BAD='{"email":"nobody@example.test","password":"wrong"}'
for _ in $(seq 1 10); do "${C[@]}" -o /dev/null "${H[@]}" -H 'x-forwarded-for: 1.2.3.4' "$APP/api/v1/auth/login" -d "$BAD"; done
ck "11th bad login from this client is limited (spoofed XFF ignored)" "$("${C[@]}" -o /dev/null -w '%{http_code}' "${H[@]}" -H "x-forwarded-for: 9.9.9.$RANDOM" "$APP/api/v1/auth/login" -d "$BAD")" "429"
# A second client: a throwaway container on the edge network, so Caddy sees another address.
CADDY_IP=$(docker inspect "$("${DC[@]}" ps -q caddy)" --format '{{(index .NetworkSettings.Networks "'"${P}_edge"'").IPAddress}}')
other=$(docker run --rm --network "${P}_edge" --add-host "$APP_DOMAIN:$CADDY_IP" -e NODE_TLS_REJECT_UNAUTHORIZED=0 -e "U=https://$APP_DOMAIN/api/v1/auth/login" "$P-web" node -e "
fetch(process.env.U,{method:'POST',headers:{'x-requested-with':'avs','content-type':'application/json'},body:'$BAD'}).then(r=>console.log(r.status))" 2>/dev/null)
ck "a different client is not limited (own bucket)" "$other" "401"

echo "== result: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
