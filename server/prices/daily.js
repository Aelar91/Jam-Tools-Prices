'use strict';
// Jam Tools Prices every 3 hours, on the server (server/prices/jam-tools-prices.sh runs it in a container with no network):
//   node server/prices/daily.js <readings, from read.js> <builds folder>
// It builds the addon from the readings and puts it in the builds folder only when every check passes; otherwise it says
// why and stops, and the build before stays the newest:
//   - the newest reading is under 3 hours old, and 120 of the week's 168 hours have one (so one bad day doesn't stop it)
//   - no more than 10% fewer items than the build before
//   - every price, read back out of the finished files, is the one that was read
// Beside each zip is its changelog (.md), which CurseForge wants of every file: what changed since the version before.
// latest.json names the newest: { file, changelog, version, from (the at of the version before), at, built, items, readings (the week's), days (before it), bytes, sha256 }. Only the newest build is kept,
// and not once two days have gone by without another: its oldest prices are then near 30 days (Blizzard's API terms).
// A version is its prices' day and hour (UTC): 2026.12.30.4, then 2026.12.30.7 (before 2026-12-30, .1 and .2 were the halves of the day).

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { make, decode } = require('../../tools/build-prices');
const { read, markets } = require('../../tools/server-prices');
const { zip } = require('../../tools/lib/zip');

const HOUR = 3600, DAY = 86400;
const KEEP = 1, OLDEST = 1.9 * DAY, FRESH = 3 * HOUR, HOURS = 120, FEWER = 0.9;
const NAME = /^JamTools_Prices-(\d{4})\.(\d\d)\.(\d\d)(?:\.(\d\d?))?\.(zip|md)$/;
const MOVED = 0.05;

// what is wrong with one market's readings, or nothing
function wrong(snaps, now, before) {
	const newest = snaps[snaps.length - 1];
	const age = now - newest.at;
	if (age > FRESH) return `the newest prices are ${(age / HOUR).toFixed(1)} hours old`;
	if (age < -HOUR) return 'the newest prices are from the future';
	const hours = new Set(snaps.filter((s) => !s.day && newest.at - s.at < 7 * DAY).map((s) => Math.floor(s.at / HOUR))).size;
	if (hours < HOURS) return `only ${hours} of the week's 168 hours have prices`;
	const n = Object.keys(newest.prices).length;
	if (before > 0 && n < before * FEWER) return `${n} items, where the build before had ${before}`;
	return null;
}

// every price read back out of the finished text, against the readings
function check(files, by) {
	for (const [name, snaps] of Object.entries(by)) {
		const part = (f) => { const t = files[f], i = t.indexOf(`["${name}"] = {`); if (i < 0) throw new Error(name + ' is not in ' + f); return t.slice(i); };
		const now = Object.fromEntries(part('JamTools_Prices/Prices.lua').match(/ s = "([^"]*)"/)[1].split(',').filter(Boolean).map((e) => e.split(':').slice(0, 2).map((x) => parseInt(x, 36))));
		const h = part('JamTools_PriceHistory/History.lua');
		const times = h.match(/times = \{ ([\d, ]+) \}/)[1].split(', ').map(Number);
		const lines = new Map(h.slice(h.indexOf('[==[') + 4, h.indexOf(']==]')).trim().split('\n').map((l) => { const i = l.indexOf(':'); return [parseInt(l.slice(0, i), 36), decode(l.slice(i + 1), times.length)]; }));
		const at = new Map(snaps.map((s) => [s.at, s.prices]));
		const newest = snaps[snaps.length - 1];
		if (times[times.length - 1] !== newest.at) throw new Error('the newest reading is not in the finished add-on');
		const bad = (id, t) => { throw new Error(`item ${id} at ${t} reads back wrong`); };
		times.forEach((t, i) => {
			const prices = at.get(t);
			if (!prices) throw new Error('a reading that was never made: ' + t);
			for (const id of Object.keys(prices)) if (!lines.has(Number(id))) bad(id, t);
			for (const [id, list] of lines) if (list[i] !== (prices[id] || 0)) bad(id, t);
		});
		for (const id of new Set([...Object.keys(now), ...Object.keys(newest.prices)])) if (now[id] !== newest.prices[id]) bad(id, 'now');
	}
}

// what is new since the version whose newest reading was at `from` (nothing said of it when there is none, or it is too old)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const day = (at) => { const d = new Date(at * 1000); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
const time = (at) => new Date(at * 1000).toISOString().slice(11, 16);
const num = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
function changelog(by, from) {
	const out = [];
	for (const [name, snaps] of Object.entries(by)) {
		const newest = snaps[snaps.length - 1], d = new Date(newest.at * 1000), now = newest.prices;
		const was = from && from < newest.at && snaps.find((s) => s.at === from && !s.day);
		const ids = Object.keys(now);
		out.push(`**${name.split('/').join(', ')}:** prices up to ${day(newest.at)} ${d.getUTCFullYear()}, ${time(newest.at)} UTC.`, '');
		if (was) {
			const old = was.prices, both = ids.filter((id) => old[id]);
			const up = both.filter((id) => now[id] >= old[id] * (1 + MOVED)).length, down = both.filter((id) => now[id] <= old[id] * (1 - MOVED)).length;
			out.push(`Since the last version (${day(was.at)}, ${time(was.at)} UTC):`, '',
				`- ${num(up)} items went up in price by 5% or more, and ${num(down)} went down.`,
				`- ${num(ids.length - both.length)} items came up for sale, and ${num(Object.keys(old).length - both.length)} are no longer for sale.`);
		}
		out.push(`- ${num(ids.length)} items are for sale in all.`, `- Charts now run from ${day(snaps[0].at)} to ${day(newest.at)}.`, '');
	}
	return out.join('\n') + "\nPrices: Blizzard Entertainment's API.\n";
}

function tidy(dir, now) {
	const all = fs.readdirSync(dir).filter((f) => NAME.test(f));
	// (newest first; a name with no hour is older than that day's others)
	const when = (f) => { const [, y, m, d, hour] = f.match(NAME); return Number(y + m + d + (hour || '').padStart(2, '0')); };
	const kept = [...new Set(all.sort((a, b) => when(b) - when(a)).map((f) => f.replace(/\w+$/, '')))];
	all.forEach((f) => {
		const [, y, m, d] = f.match(NAME);
		if (kept.indexOf(f.replace(/\w+$/, '')) >= KEEP || now - Date.UTC(y, m - 1, d) / 1000 > OLDEST) fs.unlinkSync(path.join(dir, f));
	});
}

function daily(text, dir, houses, now = Math.floor(Date.now() / 1000)) {
	tidy(dir, now);
	const snaps = read(text, houses);
	const by = {};
	for (const s of snaps) (by[s.market] = by[s.market] || []).push(s);
	for (const name of Object.values(houses)) if (!by[name]) throw new Error('no prices for ' + name);
	let old = {};
	try { old = JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error('latest.json: ' + e.message); }
	const before = old.items || {};
	for (const [name, list] of Object.entries(by)) {
		list.sort((a, b) => a.at - b.at);
		const why = wrong(list, now, before[name]);
		if (why) throw new Error(`${name}: ${why}`);
	}
	const { files, version, made } = make(by);
	check(files, by);
	const data = zip(Object.entries(files).map(([name, t]) => ({ name, data: Buffer.from(t) })));
	const latest = {
		file: `JamTools_Prices-${version}.zip`, changelog: `JamTools_Prices-${version}.md`, version,
		// (made again from the same hour's prices: the same version, so still against the one before it)
		from: (old.version === version ? old.from : old.at) || null, at: Math.max(...made.map(([, m]) => m.at)), built: now,
		items: Object.fromEntries(made.map(([k, m]) => [k, m.n])), readings: snaps.filter((s) => !s.day).length, days: snaps.filter((s) => s.day).length,
		bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'),
	};
	// each whole before it takes its name, and latest.json last
	for (const [f, d] of [[latest.file, data], [latest.changelog, changelog(by, latest.from)], ['latest.json', JSON.stringify(latest, null, '\t') + '\n']]) {
		fs.writeFileSync(path.join(dir, f + '.new'), d);
		fs.renameSync(path.join(dir, f + '.new'), path.join(dir, f));
	}
	tidy(dir, now);
	return latest;
}

if (require.main === module) {
	try {
		const [from, dir] = process.argv.slice(2);
		const text = require('node:zlib').gunzipSync(Buffer.from(fs.readFileSync(from, 'utf8'), 'base64')).toString();
		const l = daily(text, dir, markets());
		console.log(`${l.file}: ${Object.entries(l.items).map(([k, n]) => `${k} ${n} items`).join(', ')}, ${l.readings} readings and ${l.days} days, ${Math.round(l.bytes / 1024)} KB`);
	} catch (e) { console.log(e.message); process.exitCode = 1; }
}
module.exports = { daily, wrong, check, changelog, tidy };
