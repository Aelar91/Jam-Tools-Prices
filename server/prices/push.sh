#!/bin/bash
# Puts the newest build on GitHub, as the branch `builds` of Aelar91/Jam-Tools-Prices:  push.sh <builds folder> [repository]
# The branch is always one commit with no parent, replaced whole, so old prices never gather in its history.
# It goes in with a deploy key for that one repository (/srv/jam-tools-prices/github-key, made on the server by deploy.js).
set -euo pipefail
BUILDS=$1
REPO=${2:-git@github.com:Aelar91/Jam-Tools-Prices.git}
KEY=/srv/jam-tools-prices/github-key
HERE=$(cd "$(dirname "$0")" && pwd)
name() { sed -n "s/^.*\"$1\": *\"\(JamTools_Prices-[0-9.]*\.[a-z]*\)\".*$/\1/p" "$BUILDS/latest.json"; }
ZIP=$(name file); LOG=$(name changelog)
[ -f "$BUILDS/$ZIP" ] && [ -f "$BUILDS/$LOG" ] || { echo "latest.json names no build"; exit 1; }
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cp "$BUILDS/latest.json" "$BUILDS/$ZIP" "$BUILDS/$LOG" "$WORK/"
cd "$WORK"
export GIT_TERMINAL_PROMPT=0
[ $# -gt 1 ] || export GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$HERE/github-known-hosts"
git init -q
git add -A
git -c user.name="Jam Tools Prices" -c user.email=jam-tools-prices@localhost -c commit.gpgsign=false commit -q -m "${ZIP%.zip}"
git push -q --force "$REPO" HEAD:refs/heads/builds
echo "${ZIP%.zip} is on GitHub"
