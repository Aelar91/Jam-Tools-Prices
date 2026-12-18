'use strict';
// What the GitHub run does, twice a day (.github/workflows/daily.yml), on a folder that holds the branch `builds`:
//   node tools/publish.js check <folder>     is the newest due build there, whole, and no price in it over 30 days old?
//   node tools/publish.js upload <folder>    the same, then put it on CurseForge
// For upload: CURSEFORGE_TOKEN (a GitHub secret), CURSEFORGE_PROJECT_ID and JAM_TOOLS_SLUG (GitHub variables).
// CurseForge's upload API: support.curseforge.com, article 9000197321 (read 2026-12-17).
// When a build is late and its prices are about to pass 30 days, check says so to the workflow (purge=true), which then
// deletes the branch: Blizzard's API terms let nothing be kept past that.

const fs = require('node:fs');
const path = require('node:path');
const { open } = require('./get-prices');

const DAY = 86400, MONTH = 30 * DAY;
const DUE = [4, 16].map((h) => h * 3600 + 2400), GRACE = 1200;		// the server builds at 04:40 and 16:40 UK time (jam-tools-prices.timer), and has 20 minutes for it
const SITE = 'https://wow.curseforge.com';
const FOREVER = 88568;		// CurseForge's number for WoW: Forever's versions (BigWigsMods/packager release.sh)

// when the newest build that should be here by now was due. UK time is UTC, or an hour ahead of it in summer.
const UK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' });
function lastDue(now) {
	const today = Math.floor(now / DAY) * DAY, all = [];
	for (const d of [-2, -1, 0, 1]) for (const due of DUE) for (const ahead of [0, 3600]) {
		const t = today + d * DAY + due - ahead;
		if (Number(UK.format(t * 1000)) === Math.floor(due / 3600) && t <= now - GRACE) all.push(t);
	}
	return Math.max(...all);
}

// the build in the folder, or an error that says what is wrong with it
function check(dir, now = Math.floor(Date.now() / 1000)) {
	const file = path.join(dir, 'latest.json');
	if (!fs.existsSync(file)) throw new Error('there is no build on GitHub: the server has sent none');
	const latest = JSON.parse(fs.readFileSync(file, 'utf8'));
	const v = latest.version;
	if (!/^\d{4}\.\d\d\.\d\d(\.[12])?$/.test(v) || latest.file !== `JamTools_Prices-${v}.zip` || latest.changelog !== `JamTools_Prices-${v}.md`) throw new Error('latest.json is not right');
	const zip = fs.readFileSync(path.join(dir, latest.file));
	const files = Object.fromEntries(open(zip, latest).map((f) => [f.name, f.data.toString('utf8')]));
	const toc = (d) => files[`${d}/${d}.toc`];
	for (const d of ['JamTools_Prices', 'JamTools_PriceHistory']) if (!toc(d).includes(`## Version: ${v}\r\n`)) throw new Error(`${d} is not version ${v}`);
	const iface = (toc('JamTools_Prices').match(/^## Interface: (\d{5,6})\r$/m) || [])[1];
	if (!iface) throw new Error('the add-on has no Interface number');
	const times = [...files['JamTools_PriceHistory/History.lua'].matchAll(/times = \{ ([\d, ]+) \}/g)].flatMap((m) => m[1].split(', ').map(Number));
	const ats = [...files['JamTools_Prices/Prices.lua'].matchAll(/^\["[^"]+"\] = \{ at = (\d+),/gm)].map((m) => Number(m[1]));
	if (!times.length || !ats.length) throw new Error('the add-on holds no prices');
	const oldest = Math.min(...times, ...ats), newest = Math.max(...times);
	if (newest !== latest.at || Math.max(...ats) !== latest.at) throw new Error('the newest prices are not the ones latest.json names');
	const changelog = fs.readFileSync(path.join(dir, latest.changelog), 'utf8').trim();
	if (!/Blizzard/.test(changelog)) throw new Error('the changelog does not name Blizzard as the source');
	const late = latest.built < lastDue(now);
	const old = now - oldest;
	// (late, and over 30 days before the run after next, in case the next one isn't started: not to be kept)
	const purge = old > MONTH || (late && old > MONTH - DAY);
	const fail = (why) => { throw Object.assign(new Error(why), { purge }); };
	if (old > MONTH) fail(`the oldest price is ${(old / DAY).toFixed(1)} days old`);
	if (late) fail(`the newest build due has not come from the server. The newest is ${v}, made ${new Date(latest.built * 1000).toISOString().slice(0, 16)}Z`);
	if (now - latest.at > 1.5 * DAY) fail('the newest prices are over 36 hours old');
	return { latest, zip, iface, changelog, oldest };
}

// the CurseForge number of the game version an Interface number is: 16001 is 1.60.1. Else the newest of WoW: Forever.
function gameVersion(list, iface) {
	const n = Number(iface), name = [Math.floor(n / 10000), Math.floor(n / 100) % 100, n % 100].join('.');
	const parts = (x) => x.name.split('.').map(Number);
	const all = list.filter((x) => x.gameVersionTypeID === FOREVER).sort((a, b) => { const p = parts(a), q = parts(b); return q[0] - p[0] || q[1] - p[1] || q[2] - p[2]; });
	const got = all.find((x) => x.name === name) || all[0];
	if (!got) throw new Error('CurseForge lists no version of WoW: Forever');
	return got;
}

async function upload(build, env = process.env, f = fetch) {
	const token = env.CURSEFORGE_TOKEN, project = env.CURSEFORGE_PROJECT_ID, slug = env.JAM_TOOLS_SLUG;
	if (!token) throw new Error('the secret CURSEFORGE_TOKEN is not set');
	if (!/^\d+$/.test(project || '')) throw new Error('the variable CURSEFORGE_PROJECT_ID is not a number');
	if (!/^[a-z0-9-]+$/.test(slug || '')) throw new Error('the variable JAM_TOOLS_SLUG is not set (the last part of Jam Tools\' CurseForge address)');
	// (the token goes to CurseForge only: a redirect is refused)
	const ask = async (route, opts = {}) => {
		const r = await f(SITE + route, { ...opts, headers: { 'X-Api-Token': token }, redirect: 'error', signal: AbortSignal.timeout(180000) });
		const text = await r.text();
		if (!r.ok) throw new Error(`CurseForge answered ${r.status}: ${text.split(token).join('***').slice(0, 300)}`);
		return JSON.parse(text);
	};
	const version = gameVersion(await ask('/api/game/versions'), build.iface);
	const body = new FormData();
	body.set('metadata', JSON.stringify({
		changelog: build.changelog, changelogType: 'markdown', displayName: 'Jam Tools Prices ' + build.latest.version,
		gameVersions: [version.id], releaseType: 'release', relations: { projects: [{ slug, type: 'requiredDependency' }] },
	}));
	body.set('file', new Blob([build.zip], { type: 'application/zip' }), build.latest.file);
	const { id } = await ask(`/api/projects/${project}/upload-file`, { method: 'POST', body });
	if (!id) throw new Error('CurseForge gave the file no number');
	return { id, version: version.name };
}

async function main([what, dir]) {
	const out = (s) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, s + '\n'); };
	if (!['check', 'upload'].includes(what) || !dir) throw new Error('node tools/publish.js check|upload <folder>');
	let b;
	try { b = check(dir); } catch (e) { if (e.purge) out('purge=true'); throw e; }
	console.log(`${b.latest.file}: ${Object.entries(b.latest.items).map(([k, n]) => `${k} ${n} items`).join(', ')}, sha256 ${b.latest.sha256}, both folders, oldest price ${((Date.now() / 1000 - b.oldest) / DAY).toFixed(1)} days old`);
	out('version=' + b.latest.version);
	if (what === 'upload') { const r = await upload(b); console.log(`On CurseForge: file ${r.id}, for ${r.version}`); }
}
if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error((process.env.GITHUB_ACTIONS ? '::error::' : '') + e.message); process.exitCode = 1; });
module.exports = { check, upload, gameVersion, lastDue };
