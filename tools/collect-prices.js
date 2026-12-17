'use strict';
// Auction House prices from Blizzard's own API, every hour, for Jam Tools Prices (tools/build-prices.js makes the addon
// out of what this saves).
//
//   node tools/collect-prices.js --check          is the key good, and which Auction Houses are there?
//   node tools/collect-prices.js --find <file>    which of them is ours? <file>: a snapshot read in the game; the house
//                                                 whose prices agree with it is written to data/price-houses.json
//   node tools/collect-prices.js                  one reading of each house in data/price-houses.json
//   node tools/collect-prices.js --log         one reading, with what it says added to data/price-snaps/collect.log as well
//                                                 (for a scheduled task, every hour)
//   node tools/collect-prices.js --loop           the same, looking every 15 minutes, until stopped
//
// The key: BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET, from secrets/battlenet.env (git-ignored) or the environment.
// Saved: data/price-snaps/<market>-<at>.json, { market, at, prices: { item: lowest price for one, in copper } }, a file
// each time the API has something new (about once an hour).
//
// The Forever routes are not documented by Blizzard; they are as players found them (November 2026):
//   /data/wow/ruleset/index, /data/wow/ruleset/{r}/auctions/index, .../auctions/{house}, .../auctions/{house}/commodities
//   in the namespace dynamic-forever-{region}. A house is the same whichever ruleset it is asked for through.
// Blizzard's API terms (read 2026-12-16): no more than 36,000 calls an hour (this makes about 10); nothing kept over 30 days
// (KEEP below; the addon stops using prices that old too); the key stays secret; Blizzard is named as the source; no
// charging for it or using it for advertising.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const KEY_FILE = path.join(ROOT, 'secrets', 'battlenet.env');
const HOUSES = path.join(ROOT, 'data', 'price-houses.json');
const SNAPS = path.join(ROOT, 'data', 'price-snaps');
const KEEP = 8 * 86400;
const LOOK = 15 * 60 * 1000;
const REGIONS = ['eu', 'us'];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// the key, or words on what is missing (never the key itself)
function readKey(file = KEY_FILE, env = process.env) {
	const got = {};
	if (fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
		const m = line.match(/^\s*(BLIZZARD_CLIENT_ID|BLIZZARD_CLIENT_SECRET)\s*=\s*"?([^"\s]*)"?\s*$/);
		if (m) got[m[1]] = m[2];
	}
	const id = env.BLIZZARD_CLIENT_ID || got.BLIZZARD_CLIENT_ID, secret = env.BLIZZARD_CLIENT_SECRET || got.BLIZZARD_CLIENT_SECRET;
	if (!id || !secret) throw new Error('No key yet: put your Battle.net client ID and secret in ' + file);
	return { id, secret };
}

class Api {
	constructor(key, { fetch: f = fetch, pause = wait } = {}) { this.key = key; this.fetch = f; this.pause = pause; this.token = null; this.till = 0; }
	async login() {
		if (this.token && Date.now() < this.till) return this.token;
		const r = await this.fetch('https://oauth.battle.net/token', {
			method: 'POST', body: 'grant_type=client_credentials', signal: AbortSignal.timeout(30000),
			headers: { Authorization: 'Basic ' + Buffer.from(this.key.id + ':' + this.key.secret).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
		});
		if (r.status === 400 || r.status === 401) throw Object.assign(new Error('Battle.net did not accept the client ID and secret.'), { final: true });
		if (!r.ok) throw new Error('Battle.net sign-in answered ' + r.status);
		const j = await r.json();
		this.token = j.access_token; this.till = Date.now() + (j.expires_in - 300) * 1000;
		return this.token;
	}
	// { status, at (seconds, when the API last changed it), body }; body is null when nothing is new since `since`
	async get(region, route, since) {
		for (let n = 1; ; n++) {
			let why;
			try {
				const headers = { Authorization: 'Bearer ' + await this.login(), 'Battlenet-Namespace': 'dynamic-forever-' + region };
				if (since) headers['If-Modified-Since'] = new Date(since * 1000).toUTCString();
				// (the key goes to Blizzard's own address only: links in an answer are not followed)
				const r = await this.fetch(`https://${region}.api.blizzard.com${route}?locale=en_US`, { headers, redirect: 'error', signal: AbortSignal.timeout(120000) });
				if (r.status === 304) return { status: 304, at: since, body: null };
				if (r.ok) {
					const at = Math.floor(Date.parse(r.headers.get('last-modified') || '') / 1000);
					return { status: r.status, at: at || Math.floor(Date.now() / 1000), body: await r.json() };
				}
				if (r.status === 401) this.token = null;
				else if (r.status !== 429 && r.status < 500) throw Object.assign(new Error(`${route} answered ${r.status}`), { final: true, status: r.status });
				why = `${route} answered ${r.status}`;
			} catch (e) { if (e.final) throw e; why = e.message; }
			if (n >= 4) throw new Error(why + ' (tried 4 times)');
			await this.pause(2000 * 4 ** (n - 1));
		}
	}
}

// the lowest price for one of each item. A plain auction's buyout is for all of it; a commodity's price is for one.
function lowest(auctions, commodities) {
	const out = {};
	const put = (id, each) => { if (id > 0 && each > 0 && (!out[id] || each < out[id])) out[id] = each; };
	for (const a of auctions || []) if (a.item) put(a.item.id, Math.ceil((a.buyout || 0) / Math.max(1, a.quantity || 1)));
	for (const c of commodities || []) if (c.item) put(c.item.id, c.unit_price || 0);
	return out;
}

// one house now, or null when nothing is new. A commodities list that is not there is an empty one.
async function house(api, h, since) {
	const base = `/data/wow/ruleset/${h.ruleset}/auctions/${h.house}`;
	const a = await api.get(h.region, base, since);
	if (!a.body) return null;
	let c = { body: {} };
	try { c = await api.get(h.region, base + '/commodities'); } catch (e) { if (e.status !== 404) throw e; }
	return { at: a.at, listings: (a.body.auctions || []).length + ((c.body.auctions || []).length), prices: lowest(a.body.auctions, c.body.auctions) };
}

// every house of a region, once each
async function houses(api, region) {
	const index = (await api.get(region, '/data/wow/ruleset/index')).body;
	const out = new Map();
	for (const r of index.rulesets || []) {
		const id = r.id || Number((String(r.href || (r.key && r.key.href)).match(/ruleset\/(\d+)/) || [])[1]);
		if (!id) continue;
		let list;
		try { list = (await api.get(region, `/data/wow/ruleset/${id}/auctions/index`)).body; } catch (e) { if (e.status === 404) continue; throw e; }
		for (const h of list.auctions || list.auction_houses || []) if (h.id && !out.has(h.id)) out.set(h.id, { region, ruleset: id, house: h.id, name: typeof h.name === 'string' ? h.name : '' });
	}
	return [...out.values()];
}

// how much two readings agree: of the items in both, the share at the very same lowest price, and within a tenth
function agree(a, b) {
	let n = 0, same = 0, near = 0;
	for (const id in a) if (b[id]) { n++; if (a[id] === b[id]) same++; if (Math.abs(a[id] - b[id]) <= 0.1 * b[id]) near++; }
	return { n, same: n ? same / n : 0, near: n ? near / n : 0 };
}

// the house that is clearly the one a snapshot was read from, with all of them best first. (A snapshot 12 hours old had 15%
// of its prices unchanged in its own house and 3% in the next: 2026-12-16, house 114, proved by TSM's reading of the same second)
async function find(api, snap, region) {
	const rows = [];
	for (const h of await houses(api, region)) {
		const got = await house(api, h);
		rows.push({ ...h, at: got.at, items: Object.keys(got.prices).length, listings: got.listings, ...agree(snap.prices, got.prices) });
	}
	rows.sort((a, b) => b.same - a.same);
	const [one, two] = rows.filter((r) => r.n >= 100);
	return { rows, best: one && one.same >= 0.1 && (!two || one.same >= two.same * 3) ? one : null };
}

const slug = (market) => market.replace(/[^\w]+/g, '-');
// the snapshots kept of a market, oldest first: { file, at }
function kept(dir, market) {
	if (!fs.existsSync(dir)) return [];
	return fs.readdirSync(dir).map((f) => ({ f, m: f.match(/^(.*)-(\d{9,11})\.json$/) })).filter((x) => x.m && x.m[1] === slug(market))
		.map((x) => ({ file: path.join(dir, x.f), at: Number(x.m[2]) })).sort((a, b) => a.at - b.at);
}

// one reading of each house: saved when it is new, and the old ones taken away
async function round(api, list, dir = SNAPS, say = console.log) {
	let failed = 0;
	fs.mkdirSync(dir, { recursive: true });
	for (const [market, h] of Object.entries(list)) {
		try {
			const had = kept(dir, market), last = had[had.length - 1];
			const got = await house(api, h, last && last.at);
			const n = got ? Object.keys(got.prices).length : 0;
			if (!got || (last && got.at <= last.at)) say(`${market}: nothing new`);
			else {
				// (an answer cut short is not a reading: half as many items as the last one, unless that is old)
				const before = last && got.at - last.at < 6 * 3600 ? Object.keys(JSON.parse(fs.readFileSync(last.file, 'utf8')).prices).length : 0;
				if (n === 0 || n < before / 2) throw new Error(`only ${n} items, ${before} the time before: not saved`);
				const to = path.join(dir, `${slug(market)}-${got.at}.json`);
				fs.writeFileSync(to + '.part', JSON.stringify({ market, at: got.at, prices: got.prices }));
				fs.renameSync(to + '.part', to);
				say(`${market}: ${n} items of ${got.listings} auctions, as of ${new Date(got.at * 1000).toISOString().slice(0, 16)}Z`);
			}
		} catch (e) { failed++; say(`${market}: ${e.message}`); if (e.final && !e.status) throw e; }
		for (const s of kept(dir, market)) if (Date.now() / 1000 - s.at > KEEP) fs.unlinkSync(s.file);
	}
	return failed;
}

async function main(args) {
	const api = new Api(readKey());
	const region = args.includes('--us') ? 'us' : 'eu';
	if (args[0] === '--check') {
		await api.login();
		console.log('The key works.');
		for (const h of await houses(api, region)) console.log(`${region} house ${h.house} (ruleset ${h.ruleset}) ${h.name}`);
		return 0;
	}
	if (args[0] === '--find') {
		const snap = JSON.parse(fs.readFileSync(args[1], 'utf8'));
		const { rows, best } = await find(api, snap, snap.market.slice(0, 2).toLowerCase());
		for (const r of rows) console.log(`house ${r.house} ${r.name}: ${r.items} items, ${(r.same * 100).toFixed(0)}% at the same price, ${(r.near * 100).toFixed(0)}% within a tenth`);
		if (!best) { console.log('None of them is clearly it. Read the Auction House in the game and try again with that.'); return 1; }
		const list = fs.existsSync(HOUSES) ? JSON.parse(fs.readFileSync(HOUSES, 'utf8')) : {};
		list[snap.market] = { region: best.region, ruleset: best.ruleset, house: best.house, name: best.name };
		fs.writeFileSync(HOUSES, JSON.stringify(list, null, '\t') + '\n');
		console.log(`${snap.market} is house ${best.house}: written to data/price-houses.json`);
		return 0;
	}
	if (!fs.existsSync(HOUSES)) throw new Error('No Auction House picked yet: run it with --find first.');
	const list = JSON.parse(fs.readFileSync(HOUSES, 'utf8'));
	for (const h of Object.values(list)) if (!REGIONS.includes(h.region) || !Number.isInteger(h.house) || !Number.isInteger(h.ruleset)) throw new Error('data/price-houses.json is not right');
	const say = (s) => console.log(new Date().toISOString().slice(0, 16) + 'Z ' + s);
	if (!args.includes('--loop')) return (await round(api, list, SNAPS, say)) ? 1 : 0;
	for (;;) { await round(api, list, SNAPS, say); await wait(LOOK); }
}

if (require.main === module) {
	if (process.argv.includes('--log')) {
		fs.mkdirSync(SNAPS, { recursive: true });
		const file = path.join(SNAPS, 'collect.log');
		// (started again once it is long)
		if (fs.existsSync(file) && fs.statSync(file).size > 200000) fs.unlinkSync(file);
		for (const k of ['log', 'error']) { const out = console[k]; console[k] = (s) => { fs.appendFileSync(file, s + '\n'); out(s); }; }
	}
	main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
}
module.exports = { Api, readKey, lowest, house, houses, agree, find, round, kept, KEEP };
