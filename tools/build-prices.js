'use strict';
// Jam Tools Prices (Brad, 2026-12-16: "daily update Jam Tools so everyone if they update daily will have 7 days of
// actual pricing and they can then scan themselves between the daily updates"): an addon of its own, so a day's prices
// go out without a new Jam Tools. Two folders in one zip:
//   JamTools_Prices        read at login, small: each item's newest price and its five day average (tooltips, plans)
//   JamTools_PriceHistory  loaded when the Prices page opens: every price of the last 7 days, and one a day for the rest of a month
//
//   node tools/build-prices.js [folder of snapshots] [--note "words shown on the Prices page"]
//
// The folder is data/price-snaps unless another is given (tools/collect-prices.js fills it from Blizzard's API).
//
// A snapshot is a JSON file, a reading of one market's Auction House: { market, at, prices: { item: copper each } }.
// market: 'EU/PvE/Horde', as Prices.lua names the player's own (P.MarketOf). at: seconds since 1970.
// With day: true it is a whole day's, its prices the middle ones of that day.
// Written to build/ only: the prices change every day, so they are not kept in git.

const fs = require('fs');
const path = require('path');
const { zip } = require('./lib/zip');

const DAY = 86400;
const SPAN = 7 * DAY, MONTH = 30 * DAY;
const AVERAGE = 5;
const b36 = (n) => n.toString(36);
// a count of snapshots in letters only, so it can stand against a price without a mark between: 1 = b, 26 = ba
const letters = (n) => { let s = ''; do { s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } while (n); return s; };

// An item's prices over the snapshots as text: only where the price changes, each as how many snapshots on from the
// last change (nothing for the next one), + or - and by how much, in base 36 capitals; ! where none is up.
//   [100, 100, 136, undefined, 136] -> '+2Sc+10!+3S' (the price starts again from 0 after a !)
function encode(list) {
	let out = '', last = -1, was = 0, up = false;
	list.forEach((p, i) => {
		const now = p > 0;
		if (now ? up && p === was : !up) return;
		const gap = i - last;
		out += gap === 1 ? '' : letters(gap);
		if (now) { out += (p >= was ? '+' : '-') + b36(Math.abs(p - was)).toUpperCase(); was = p; } else { out += '!'; was = 0; }
		up = now; last = i;
	});
	return out;
}

// the other way, as the addon reads it: the price at each of n snapshots, 0 where none is up
function decode(text, n) {
	const out = Array(n).fill(0);
	let i = -1, was = 0, shown = 0;
	const re = /([a-z]*)(?:([+-])([A-Z0-9]+)|!)/gy;
	let m, end = 0;
	while ((m = re.exec(text))) {
		const next = i + (m[1] ? [...m[1]].reduce((g, c) => g * 26 + c.charCodeAt(0) - 97, 0) : 1);
		for (let k = Math.max(i, 0); k < next && k < n; k++) out[k] = shown;
		i = next;
		was = m[2] ? was + (m[2] === '-' ? -1 : 1) * parseInt(m[3], 36) : 0;
		shown = was; end = re.lastIndex;
	}
	if (end !== text.length) throw new Error('not an item\'s prices: ' + text.slice(end, end + 20));
	for (let k = Math.max(i, 0); k < n; k++) out[k] = shown;
	return out;
}

// one market's snapshots, as the two texts
function market(snaps) {
	snaps = snaps.slice().sort((a, b) => a.at - b.at);
	const newest = snaps[snaps.length - 1];
	snaps = snaps.filter((s) => newest.at - s.at <= (s.day ? MONTH : SPAN));
	const ids = [...new Set(snaps.flatMap((s) => Object.keys(s.prices).map(Number)))].sort((a, b) => a - b);
	// the average of the days before the newest one, each day as much as another however often it was read
	const dayOf = (at) => Math.floor(at / DAY);
	const before = snaps.filter((s) => dayOf(s.at) !== dayOf(newest.at) && newest.at - s.at <= (AVERAGE + 0.6) * DAY);
	const days = before.length ? Math.max(1, Math.min(AVERAGE, Math.round((newest.at - before[0].at) / DAY))) : 0;
	let summary = '', history = '\n', n = 0;
	for (const id of ids) {
		const by = new Map();
		for (const s of before) if (s.prices[id] > 0) { const d = dayOf(s.at); if (!by.has(d)) by.set(d, []); by.get(d).push(s.prices[id]); }
		const means = [...by.values()].map((v) => v.reduce((a, b) => a + b, 0) / v.length);
		const avg = means.length ? Math.round(means.reduce((a, b) => a + b, 0) / means.length) : 0;
		const each = newest.prices[id];
		if (each > 0) { n++; summary += b36(id) + ':' + b36(each) + ':' + (avg ? b36(avg) : '') + ','; }
		history += b36(id) + ':' + encode(snaps.map((s) => s.prices[id])) + '\n';
	}
	return { at: newest.at, n, days, summary, times: snaps.map((s) => s.at), history };
}

// the addon's files from { market: [snapshots] }: { files: { name: text }, version, made: [[market, its texts]] }
function make(by, note) {
	// (the same Interface number as Jam Tools' own)
	const iface = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'addon.json'), 'utf8')).interface;
	const names = Object.keys(by).sort();
	const made = names.map((k) => [k, market(by[k])]);
	const at = Math.max(...made.map(([, m]) => m.at));
	const d = new Date(at * 1000);
	// (two a day: .1 from the morning's prices, .2 from the afternoon's. CurseForge and the players' apps need each to differ)
	const ver = [d.getUTCFullYear(), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'), d.getUTCHours() < 12 ? 1 : 2].join('.');
	// (Blizzard's API terms: it is named as the source)
	const words = String(note || "Prices: Blizzard Entertainment's API").replace(/[^\w .,:'()-]/g, '');
	const prices = `-- Auction House prices, made by tools/build-prices.js. For each item: its price and its average.\nJamToolsPrices = { format = 1, note = "${words}", markets = {\n${made.map(([k, m]) => `["${k}"] = { at = ${m.at}, n = ${m.n}, days = ${m.days}, s = "${m.summary}" },`).join('\n')}\n} }\n`;
	const history = `-- Auction House prices over a month, made by tools/build-prices.js.\nJamToolsPriceHistory = { format = 1, markets = {\n${made.map(([k, m]) => `["${k}"] = { times = { ${m.times.join(', ')} }, s = [==[${m.history}]==] },`).join('\n')}\n} }\n`;
	const toc = (title, notes, more, file) => `## Interface: ${iface}\n## Title: ${title}\n## Notes: ${notes}\n## Author: Raid Tools\n## Version: ${ver}\n## Dependencies: ${more}\n\n${file}\n`.replace(/\n/g, '\r\n');
	const files = {
		'JamTools_Prices/JamTools_Prices.toc': toc('Jam Tools Prices', 'Auction House prices for Jam Tools, up to ' + ver + '. ' + words + '.', 'JamTools', 'Prices.lua'),
		'JamTools_Prices/Prices.lua': prices,
		'JamTools_PriceHistory/JamTools_PriceHistory.toc': toc('Jam Tools Prices: history', 'The last month of Auction House prices, loaded when you open Prices in Jam Tools.', 'JamTools_Prices\n## LoadOnDemand: 1', 'History.lua'),
		'JamTools_PriceHistory/History.lua': history,
	};
	return { files, version: ver, made };
}

function build(dir, note) {
	const by = {};
	for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
		const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
		if (!/^[\w ]+\/[\w ]+\/\w+$/.test(s.market) || !(s.at > 1e9) || !s.prices) throw new Error(f + ' is not a snapshot');
		(by[s.market] = by[s.market] || []).push(s);
	}
	if (!Object.keys(by).length) throw new Error('no snapshots in ' + dir);
	const { files, version, made } = make(by, note);
	const OUT = path.join(__dirname, '..', 'build');
	for (const x of ['JamTools_Prices', 'JamTools_PriceHistory']) { fs.rmSync(path.join(OUT, x), { recursive: true, force: true }); fs.mkdirSync(path.join(OUT, x), { recursive: true }); }
	for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(OUT, f), text);
	const to = path.join(OUT, `JamTools_Prices-${version}.zip`);
	fs.writeFileSync(to, zip(Object.entries(files).map(([name, text]) => ({ name, data: Buffer.from(text) }))));
	for (const [k, m] of made) console.log('%s: %d items now, %d readings, %d KB at login, %d KB of history', k, m.n, m.times.length, Math.round(m.summary.length / 1024), Math.round(m.history.length / 1024));
	console.log('%s: %d KB zipped', to, Math.round(fs.statSync(to).size / 1024));
}

if (require.main === module) {
	const i = process.argv.indexOf('--note');
	const dir = process.argv[2] && i !== 2 ? process.argv[2] : path.join(__dirname, '..', 'data', 'price-snaps');
	build(dir, i > 0 ? process.argv[i + 1] : '');
}
module.exports = { encode, decode, make, market, letters };
