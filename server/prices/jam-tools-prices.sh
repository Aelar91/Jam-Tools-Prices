#!/bin/bash
# /usr/local/sbin/jam-tools-prices on vps-public: Jam Tools Prices, every 3 hours (the repository Jam-Tools-Prices, server/prices/).
# Reads the last month of prices from the Raid Tools site's database (read-only, in its container), then builds and checks
# the addon in a container of its own with no network, and sends it to GitHub (push.sh),
# whose own runs, 23 minutes after each build is due, put it on CurseForge. Only /srv/jam-tools-prices is written:
#   app/     the code, as server/prices/deploy.js put it
#   builds/  the newest build and latest.json
#   github-key  the deploy key for that one repository
#   runs.log a line a run
# A run that fails leaves the build before in place, and says so in runs.log, in `systemctl --failed`, and in Discord when
# JR_OPS_DISCORD_WEBHOOK (/srv/jam-routes/secrets.env, a channel only the owner reads) is set. Never in another channel.
set -uo pipefail
BASE=/srv/jam-tools-prices
SITE=jam-routes
exec 9>"$BASE/.lock"
flock -n 9 || { echo "another run is going"; exit 1; }
WORK=$(mktemp -d "$BASE/work.XXXXXX") || exit 1
DONE=no
say() { echo "$1"; echo "$(date -u +%FT%TZ) $1" >>"$BASE/runs.log"; tail -n 400 "$BASE/runs.log" >"$WORK/log" && cat "$WORK/log" >"$BASE/runs.log"; }
notify() {
	local hook text
	hook=$(sed -n 's/^JR_OPS_DISCORD_WEBHOOK=//p' /srv/jam-routes/secrets.env 2>/dev/null | tail -1 | tr -d "\"'\r")
	[ -n "$hook" ] || return 0
	text=$(printf '%s' "$1" | tr -d '"\\' | tr '\n' ' ' | cut -c1-600)
	# (the address goes in on stdin, so it is never in the list of running programs)
	printf 'url = "%s"\n' "$hook" | curl -fsS -m 20 -K - -H 'content-type: application/json' -d "{\"content\":\"$text\",\"allowed_mentions\":{\"parse\":[]}}" >/dev/null 2>&1 || echo "(Discord did not answer)"
}
fail() { DONE=yes; say "failed: $1"; notify "Jam Tools Prices failed: $1."; exit 1; }
trap 'st=$?; [ "$DONE" = no ] && { say "failed: stopped early ($st)"; notify "Jam Tools Prices was not rebuilt: the script stopped early."; }; rm -rf "$WORK"' EXIT

HOUSES=$(grep -o '"house": *[0-9]\+' "$BASE/app/data/price-houses.json" | grep -o '[0-9]\+$' | tr '\n' ' ')
[ -n "$HOUSES" ] || fail "no Auction House is named"
# (the site may be restarting: three goes, a minute apart)
ok=no
for go in 1 2 3; do
	[ $go = 1 ] || sleep 60
	# shellcheck disable=SC2086
	if timeout 300 docker exec -i -e NODE_NO_WARNINGS=1 "$SITE" node - $HOUSES <"$BASE/app/server/prices/read.js" >"$WORK/readings" 2>"$WORK/error" && [ -s "$WORK/readings" ]; then ok=yes; break; fi
done
[ $ok = yes ] || fail "the prices could not be read ($(head -c 200 "$WORK/error" | tr '\n' ' '))"
chmod 755 "$WORK"; chmod 644 "$WORK/readings"
OUT=$(timeout 600 docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --memory 1500m --user 1000:1000 \
	-v "$BASE/app:/jam:ro" -v "$WORK:/work:ro" -v "$BASE/builds:/builds" --entrypoint node jam-routes:latest /jam/server/prices/daily.js /work/readings /builds 2>&1)
st=$?
[ $st = 0 ] || fail "$(printf '%s' "$OUT" | tail -n 1 | cut -c1-300)"
# (GitHub may be busy: three goes, a minute apart)
ok=no
for go in 1 2 3; do
	[ $go = 1 ] || sleep 60
	SENT=$(timeout 300 bash "$BASE/app/server/prices/push.sh" "$BASE/builds" 2>&1) && { ok=yes; break; }
done
[ $ok = yes ] || fail "built, but not sent to GitHub ($(printf '%s' "$SENT" | tail -n 1 | cut -c1-200))"
DONE=yes
say "built and sent $OUT"
