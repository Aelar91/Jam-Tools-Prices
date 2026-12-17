'use strict';
// The last month of our Auction House (every reading for 7 days, one price a day before that) from Raid Tools' own record (its server has read Blizzard's API every hour since
// November 2026), as snapshots for tools/build-prices.js. It only reads: the database is opened read-only, inside the site's
// container, and only prices come back.
//
//   node tools/server-prices.js [user@server] [folder]      (the folder: data/server-snaps, emptied first; git-ignored)
// The address is in secrets/prices-server.txt (git-ignored) when none is given. The daily build on the server itself
// (server/prices/) shares this file.
//
// Its price is not quite the lowest one up: the cheapest 5% of an item's units are passed over (Raid Tools' summary.js), so one
// or two posted as bait don't count. On 2026-12-16 that was the same price as the lowest for 87% of items.
//
// Blizzard's market 114 is EU/PvE/Horde (data/price-houses.json, found by tools/collect-prices.js --find).

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

// 'user@server', from what was typed or the file
function address(given) {
	const file = path.join(ROOT, 'secrets', 'prices-server.txt');
	const s = (given || (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '')).trim();
	if (!/^\w[\w.-]*@\w[\w.-]*$/.test(s)) throw new Error('no server: put user@server in ' + file);
	return s;
}
// what a command on the server says, given input
function ssh(server, command, input) {
	const r = spawnSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', server, command], { input, maxBuffer: 1 << 28, encoding: 'utf8' });
	if (r.error || r.status !== 0) throw new Error('the server did not do it: ' + (r.error ? r.error.message : (r.stderr.trim() || r.stdout.trim()).slice(-300)));
	return r.stdout;
}

// our houses, as { the number Blizzard gives it: market }
const markets = () => Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'price-houses.json'), 'utf8'))).map(([k, h]) => [h.house, k]));

// the lines, as snapshots
function read(text, houses) {
	return text.split('\n').filter(Boolean).map((line) => {
		const m = line.match(/^(\d+) (\d{9,11}) (day )?((?:\d+:\d+,?)+)$/);
		if (!m || !houses[m[1]]) throw new Error('not a reading: ' + line.slice(0, 60));
		return { market: houses[m[1]], at: Number(m[2]), ...(m[3] && { day: true }), prices: Object.fromEntries(m[4].split(',').map((p) => p.split(':').map(Number))) };
	});
}

function main(server, dir = path.join(ROOT, 'data', 'server-snaps')) {
	const houses = markets();
	const out = ssh(address(server), 'docker exec -i -e NODE_NO_WARNINGS=1 jam-routes node - ' + Object.keys(houses).join(' '), fs.readFileSync(path.join(ROOT, 'server', 'prices', 'read.js'), 'utf8'));
	const snaps = read(require('node:zlib').gunzipSync(Buffer.from(out, 'base64')).toString(), houses);
	if (!snaps.length) throw new Error('the server has no readings');
	fs.mkdirSync(dir, { recursive: true });
	for (const f of fs.readdirSync(dir)) if (/-\d{9,11}\.json$/.test(f)) fs.unlinkSync(path.join(dir, f));
	for (const s of snaps) fs.writeFileSync(path.join(dir, `${s.market.replace(/\W+/g, '-')}-${s.at}.json`), JSON.stringify(s));
	console.log('%d readings, %s to %s', snaps.length, ...[snaps[0], snaps[snaps.length - 1]].map((s) => new Date(s.at * 1000).toISOString().slice(0, 16) + 'Z'));
}

if (require.main === module) { try { main(...process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; } }
module.exports = { address, ssh, markets, read };
