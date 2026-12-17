'use strict';
// Run inside the Raid Tools site's container, which has the price history. For each house named, a line a reading for the
// last 7 days, "<house> <at, seconds> <item>:<lowest>,...", and a line a day for the 22 days before, "<house> <at> day
// <item>:<the middle one of that day's>,..."; all gzipped, as base64. 29 days in all, as Blizzard's API terms let nothing be
// kept past 30. The database is opened read-only.
//   docker exec -i jam-routes node - 114 < read.js
const { DatabaseSync } = require('node:sqlite');
const DAY = 864e5, WEEK = 7 * DAY, MONTH = 29 * DAY;
const houses = process.argv.slice(2).map(Number);
const db = new DatabaseSync('/app/data/auctions/history.sqlite', { readOnly: true });
const points = db.prepare('SELECT item, min FROM points WHERE snap = ? AND min > 0 ORDER BY item');
const out = [];
for (const house of houses) {
	const last = db.prepare('SELECT MAX(at) AS at FROM snaps WHERE house = ?').get(house).at;
	const days = new Map(), week = [];
	for (const s of db.prepare('SELECT id, at FROM snaps WHERE house = ? AND at >= ? ORDER BY at').all(house, last - MONTH)) {
		if (last - s.at <= WEEK) { week.push(s); continue; }
		const d = Math.floor(s.at / DAY);
		if (!days.has(d)) days.set(d, []);
		days.get(d).push(s);
	}
	for (const list of days.values()) {
		const by = new Map();
		for (const s of list) for (const p of points.iterate(s.id)) { const l = by.get(p.item); if (l) l.push(p.min); else by.set(p.item, [p.min]); }
		const middle = [...by].sort((a, b) => a[0] - b[0]).map(([item, l]) => item + ':' + l.sort((a, b) => a - b)[l.length >> 1]);
		if (middle.length) out.push(house + ' ' + Math.floor(list[list.length >> 1].at / 1000) + ' day ' + middle.join(','));
	}
	for (const s of week) out.push(house + ' ' + Math.floor(s.at / 1000) + ' ' + points.all(s.id).map((p) => p.item + ':' + p.min).join(','));
}
process.stdout.write(require('node:zlib').gzipSync(out.join('\n')).toString('base64'));
