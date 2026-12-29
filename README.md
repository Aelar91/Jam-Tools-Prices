# Jam Tools Prices

A month of Auction House prices for the World of Warcraft: Forever add-on **Jam Tools**: EU, PvE, Horde. It is an add-on of its
own so that new prices every 3 hours don't mean a new Jam Tools each time. On its own it shows nothing.

One zip, two folders. Jam Tools reads them, so their format must not change without it:

- `JamTools_Prices`: read at login; each item's newest price and its five day average.
- `JamTools_PriceHistory`: loaded by Jam Tools' Prices page; every reading of 7 days, then one price a day to 29 days.

The prices are from Blizzard Entertainment's API.

## Every 3 hours (UTC, summer and winter)

1. **01:40, 04:40 and so on to 22:40, on the Raid Tools server** (`server/prices/`): reads Raid Tools' price history (read-only), builds and checks the
   add-on in a container with no network, and pushes it to the branch `builds` here (`push.sh`).
2. **23 minutes later (02:03, 05:03 ... 23:03), on GitHub** (`.github/workflows/daily.yml`): takes that build and checks it: sha256, both folders, made when it was due, no
   price over 30 days old. Then it uploads it to CurseForge with its changelog. It looks again an hour and a half after that, and uploads nothing twice:
   a ref `refs/curseforge/<version>` (not a tag) marks the one that is up. GitHub can start a run some minutes late.

Versions are the prices' day and hour, UTC: `2026.12.30.4`, then `2026.12.30.7`. The times are in three places, which must agree:
`server/prices/jam-tools-prices.timer`, `.github/workflows/daily.yml` and `tools/publish.js`.

Newest build: the `builds` branch (`latest.json`, the zip, the changelog `.md`).

**When it goes wrong**, the GitHub run fails and GitHub emails the owner: no build came, it is late, it fails a check, or
CurseForge refused it. On the server, see `/srv/jam-tools-prices/runs.log`. To try again: `systemctl start jam-tools-prices`
there, then Actions > Prices > Run workflow. The one thing that sends no email is GitHub not starting any of its runs.

## Settings on GitHub (Settings > Secrets and variables > Actions)

| | Name | What |
|---|---|---|
| Secret, in the environment `CURSEFORGE_TOKEN` (Settings > Environments) | `CURSEFORGE_TOKEN` | from authors.curseforge.com, API tokens |
| Variable | `CURSEFORGE_PROJECT_ID` | Jam Tools Prices' project number. **Until this is set, nothing is uploaded** |
| Variable | `JAM_TOOLS_SLUG` | the last part of Jam Tools' CurseForge address, so each file names it as required |

The repository is public, so it can be named as the source on CurseForge. **Don't add CurseForge's webhook** here: its packager would
release this code in place of the add-on.

To stop uploads, delete `CURSEFORGE_PROJECT_ID`. Deploy keys: one, `jam-tools-prices`, with write access; its private half is only
on the server. Whoever has it can change this repository, so can also reach the CurseForge token.

## Keeping nothing over 30 days

Blizzard's API terms let nothing from the API be kept for more than 30 days.

- No prices are ever on `main`. `builds` is always a single commit with no history, replaced whole each time.
- If builds stop coming, the GitHub run deletes `builds` before its oldest price passes 30 days.
- The server keeps only its newest build, and deletes it once two days have passed without another.

What this can't promise:

- **GitHub** may keep replaced commits for a while, out of sight. It says no date. GitHub Support can clear them when asked.
- **CurseForge** keeps every uploaded file, and its upload API has no way to delete one. Old files have to be archived or deleted by
  hand on the project's Files page: about 8 a day, 240 a month. Archiving only hides a file; CurseForge keeps it.
- **Players** keep what they installed until they update. Jam Tools stops showing prices over 30 days old.

## Working on it

Node, no packages to install. `npm test` runs the tests.

- `node tools/get-prices.js`: puts the server's newest build in the game (`--look`: only says which it is).
- `node tools/server-prices.js`, then `node tools/build-prices.js data/server-snaps`: a build here, in `build/`.
- `node server/prices/deploy.js`: puts the code in `server/prices/` and `tools/` on the server. Needed after any change to it, and
  after a game patch: set the new Interface number in `data/addon.json` first.
- `tools/collect-prices.js`: collects prices straight from Blizzard's API, without the server. Not used by the 3-hourly run; `--find`
  picked our Auction House (`data/price-houses.json`).

Git-ignored: `secrets/` (the server's address in `prices-server.txt`; a Battle.net key in `battlenet.env` for the collector only),
`data/server-snaps/`, `data/price-snaps/`, `build/`, `out/`. Never commit prices to `main`.

The CurseForge page's text and the steps to set it up are in `curseforge/`.
