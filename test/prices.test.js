'use strict';
// The tests (npm test): building the add-on, collecting prices, the daily build on the server, and sending it on.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jt-tools-'));

// Jam Tools Prices (tools/build-prices.js) ---------------------------------------------------------------------------
test('prices: an item as its changes, and the average of the days before', () => {
	const { encode, market, letters } = require('../tools/build-prices');
	// (test/smoke.lua reads this same text back in the addon)
	assert.strictEqual(encode([100, 100, 136, undefined, 136, 130]), '+2Sc+10!+3S-6');
	assert.strictEqual(encode(Array(5).fill(undefined).concat(10)), 'f+A'.replace('f', letters(6)));
	assert.strictEqual(letters(26), 'ba');
	const D = 86400, T = 20000 * D + 100;
	const m = market([{ at: T - 9 * D, prices: { 5: 1 } }, { at: T - 2 * D, prices: { 5: 100 } }, { at: T - D, prices: { 5: 200, 7: 3 } }, { at: T - D + 60, prices: { 5: 400 } }, { at: T, prices: { 5: 50 } }]);
	// the day read twice counts once (300), the one nine days old not at all, and 7 is not up now
	assert.strictEqual(m.summary, '5:1e:' + (200).toString(36) + ',');
	assert.strictEqual(m.n, 1); assert.strictEqual(m.days, 2); assert.strictEqual(m.times.length, 4);
});

// the collector (tools/collect-prices.js), against a stand-in for Blizzard's API ------------------------------------------
const collect = require('../tools/collect-prices');
// answers: { path: body | status | [answers in turn] }; asked: each request as it was made
function standIn(answers, modified = {}) {
	const asked = [];
	const reply = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: new Headers(headers), json: async () => body });
	const fake = async (url, o) => {
		const u = new URL(url);
		asked.push({ host: u.host, path: u.pathname, headers: o.headers });
		if (u.host === 'oauth.battle.net') return answers.token === 401 ? reply(401, {}) : reply(200, { access_token: 'tok' + asked.length, expires_in: 86399 });
		let a = answers[u.pathname];
		if (Array.isArray(a)) a = a.length > 1 ? a.shift() : a[0];
		const at = modified[u.pathname];
		if (at && o.headers['If-Modified-Since'] && Date.parse(o.headers['If-Modified-Since']) / 1000 >= at) return reply(304);
		if (a === undefined) return reply(404, {});
		return typeof a === 'number' ? reply(a, {}) : reply(200, a, at ? { 'last-modified': new Date(at * 1000).toUTCString() } : {});
	};
	return { api: new collect.Api({ id: 'an-id', secret: 'a-secret' }, { fetch: fake, pause: async () => {} }), asked };
}
const A = '/data/wow/ruleset/2/auctions/';
const many = (f) => Array.from({ length: 200 }, (_, i) => ({ item: { id: i + 1 }, quantity: 1, buyout: f(i) }));

test('collector: the lowest price for one of each item', () => {
	assert.deepEqual(collect.lowest(
		[{ item: { id: 5 }, quantity: 20, buyout: 2010 }, { item: { id: 5 }, quantity: 1, buyout: 150 }, { item: { id: 6 }, bid: 9 }, {}],
		[{ item: { id: 7 }, quantity: 40, unit_price: 30 }, { item: { id: 7 }, quantity: 1, unit_price: 31 }, { item: { id: 5 }, unit_price: 100 }]), { 5: 100, 7: 30 });
	assert.deepEqual(collect.lowest(undefined, undefined), {});
});
test('collector: the key from the file or the environment, and neither said out loud', () => {
	const f = path.join(tmp(), 'k.env');
	assert.throws(() => collect.readKey(f, {}), /No key yet/);
	fs.writeFileSync(f, '# x\r\nBLIZZARD_CLIENT_ID=abc\r\nBLIZZARD_CLIENT_SECRET = "def"\r\n');
	assert.deepEqual(collect.readKey(f, {}), { id: 'abc', secret: 'def' });
	assert.deepEqual(collect.readKey(f, { BLIZZARD_CLIENT_ID: 'e', BLIZZARD_CLIENT_SECRET: 's' }), { id: 'e', secret: 's' });
});
test('collector: the token only to Blizzard, the namespace, tried again when busy, not when refused', async () => {
	const s = standIn({ '/data/wow/ruleset/index': [503, 429, 401, { rulesets: [] }] });
	assert.deepEqual((await s.api.get('eu', '/data/wow/ruleset/index')).body, { rulesets: [] });
	for (const q of s.asked) assert.ok(q.host === 'oauth.battle.net' || (q.host === 'eu.api.blizzard.com' && q.headers['Battlenet-Namespace'] === 'dynamic-forever-eu'));
	assert.equal(s.asked.filter((q) => q.host === 'oauth.battle.net').length, 2, 'a token refused is asked for again');
	await assert.rejects(standIn({ token: 401 }).api.login(), /did not accept/);
	const gone = standIn({});
	await assert.rejects(gone.api.get('eu', '/nowhere'), /answered 404/);
	assert.equal(gone.asked.length, 2);
	await assert.rejects(standIn({ '/x': 500 }).api.get('eu', '/x'), /tried 4 times/);
});
test('collector: our Auction House is the one whose prices agree', async () => {
	const answers = { '/data/wow/ruleset/index': { rulesets: [{ id: 1 }, { key: { href: 'https://eu.api.blizzard.com/data/wow/ruleset/2?x' } }] },
		'/data/wow/ruleset/1/auctions/index': { auctions: [{ id: 110, name: 'Alliance Auction House' }, { id: 113, name: 'Horde Auction House' }] },
		'/data/wow/ruleset/2/auctions/index': { auctions: [{ id: 113, name: 'Horde Auction House' }] },
		'/data/wow/ruleset/1/auctions/110': { auctions: many((i) => 5000 + i * 7) }, '/data/wow/ruleset/1/auctions/113': { auctions: many((i) => (i % 3 ? 100 + i : 90 + i)) } };
	const snap = { market: 'EU/PvE/Horde', prices: Object.fromEntries(many((i) => 100 + i).map((a) => [a.item.id, a.buyout])) };
	const got = await collect.find(standIn(answers).api, snap, 'eu');
	assert.equal(got.rows.length, 2); assert.equal(got.best.house, 113); assert.equal(got.best.ruleset, 1);
	// two that agree as well as each other: neither
	answers['/data/wow/ruleset/1/auctions/110'] = answers['/data/wow/ruleset/1/auctions/113'];
	assert.equal((await collect.find(standIn(answers).api, snap, 'eu')).best, null);
});
test('collector: a reading saved once, not when nothing is new or the answer is short, and old ones taken away', async () => {
	const dir = tmp(), now = Math.floor(Date.now() / 1000), list = { 'EU/PvE/Horde': { region: 'eu', ruleset: 2, house: 113 } };
	const answers = { [A + '113']: { auctions: many((i) => 10 + i) }, [A + '113/commodities']: { auctions: [{ item: { id: 900 }, quantity: 5, unit_price: 7 }] } }, mod = { [A + '113']: now - 3600 };
	const s = standIn(answers, mod), said = [];
	fs.writeFileSync(path.join(dir, 'EU-PvE-Horde-' + (now - collect.KEEP - 60) + '.json'), '{"prices":{}}');
	assert.equal(await collect.round(s.api, list, dir, (x) => said.push(x)), 0);
	let files = collect.kept(dir, 'EU/PvE/Horde');
	assert.equal(files.length, 1); assert.equal(files[0].at, now - 3600);
	const j = JSON.parse(fs.readFileSync(files[0].file, 'utf8'));
	assert.equal(j.market, 'EU/PvE/Horde'); assert.equal(j.prices[900], 7); assert.equal(Object.keys(j.prices).length, 201);
	await collect.round(s.api, list, dir, (x) => said.push(x));
	assert.match(said.at(-1), /nothing new/); assert.equal(collect.kept(dir, 'EU/PvE/Horde').length, 1);
	mod[A + '113'] = now; answers[A + '113'] = { auctions: many((i) => 10 + i).slice(0, 20) };
	assert.equal(await collect.round(s.api, list, dir, (x) => said.push(x)), 1);
	assert.match(said.at(-1), /not saved/); assert.equal(collect.kept(dir, 'EU/PvE/Horde').length, 1);
	// what it saves is what build-prices reads
	const { market } = require('../tools/build-prices');
	assert.equal(market([j]).n, 201);
});

test('prices from the server: each line a reading, anything else refused', () => {
	const { read } = require('../tools/server-prices');
	assert.deepEqual(read('114 1797436969 5:10,7:3\n', { 114: 'EU/PvE/Horde' }), [{ market: 'EU/PvE/Horde', at: 1797436969, prices: { 5: 10, 7: 3 } }]);
	assert.deepEqual(read('114 1797436969 day 5:10', { 114: 'x' }), [{ market: 'x', at: 1797436969, day: true, prices: { 5: 10 } }]);
	assert.throws(() => read('Error: no such file', { 114: 'x' }), /not a reading/);
	assert.throws(() => read('113 1797436969 5:10', { 114: 'x' }), /not a reading/);
});

// the daily build on the server (server/prices/) ------------------------------------------------------------------------
test('daily prices: text back to prices, and a zip back to its files', () => {
	const { encode, decode } = require('../tools/build-prices');
	for (const list of [[100, 100, 136, 0, 136, 130], [0, 0, 0, 0, 0, 10], [5, 0, 0, 5, 5], [0, 0], Array.from({ length: 168 }, (_, i) => (i % 31 < 28 ? 1000 + ((i >> 4) * 977) % 5000 : 0))]) {
		assert.deepEqual(decode(encode(list.map((p) => p || undefined)), list.length), list);
	}
	assert.throws(() => decode('+2S?', 3), /not an item/);
	const { zip, unzip } = require('../tools/lib/zip');
	const z = zip([{ name: 'a/b.txt', data: Buffer.from('one') }, { name: 'c', data: Buffer.from('') }]);
	assert.deepEqual(unzip(z).map((x) => [x.name, x.data.toString()]), [['a/b.txt', 'one'], ['c', '']]);
	z[38]++;
	assert.throws(() => unzip(z), /damaged/);
});
test('daily prices: built when every check passes, the build before kept when one does not', () => {
	const { daily, check } = require('../server/prices/daily');
	const { make } = require('../tools/build-prices');
	const dir = tmp(), H = { 114: 'EU/PvE/Horde' }, now = 1797436969 + 600, read0 = (x) => require('../tools/server-prices').read(x, { 114: 'm' });
	const text = ({ skip = () => false, items = 100, at = now - 600 } = {}) => Array.from({ length: 169 }, (_, i) => 168 - i).filter((h) => !skip(h))
		.map((h) => '114 ' + (at - h * 3600) + ' ' + Array.from({ length: items }, (_, k) => (k + 1) + ':' + (100 + ((h * 7 + k) % 13))).join(',')).join('\n');
	const l = daily(text(), dir, H, now);
	assert.equal(l.file, 'JamTools_Prices-2026.12.16.16.zip'); assert.deepEqual(l.items, { 'EU/PvE/Horde': 100 }); assert.equal(l.readings, 169);
	const said = () => fs.readFileSync(path.join(dir, 'latest.json'), 'utf8'), was = said();
	assert.throws(() => daily(text({ at: now - 4 * 3600 }), dir, H, now), /4\.0 hours old/);
	assert.throws(() => daily(text({ skip: (h) => h > 20 && h < 80 }), dir, H, now), /only 109 of the week's 168/);
	assert.equal(daily(text({ skip: (h) => h > 20 && h < 60 }), tmp(), H, now).readings, 130, 'a bad day does not stop it');
	assert.throws(() => daily(text({ items: 80 }), dir, H, now), /80 items, where the build before had 100/);
	assert.throws(() => daily('', dir, H, now), /no prices for EU/);
	assert.throws(() => daily('oops', dir, H, now), /not a reading/);
	assert.equal(said(), was); assert.deepEqual(fs.readdirSync(dir).sort(), [l.changelog, l.file, 'latest.json']);
	assert.doesNotMatch(fs.readFileSync(path.join(dir, l.changelog), 'utf8'), /Since the last/, 'nothing to compare the first with');
	// the changelog: against the version before, also when a day's is made again
	const { changelog } = require('../server/prices/daily');
	assert.equal(changelog({ 'EU/PvE/Horde': [{ at: now - 2e6, day: true, prices: { 1: 5 } }, { at: now - 86400, prices: { 1: 100, 2: 100, 3: 100, 4: 100, 5: 7 } }, { at: now, prices: { 1: 105, 2: 95, 3: 104, 4: 200, 6: 1, 7: 1 } }] }, now - 86400), [
		'**EU, PvE, Horde:** prices up to 16 December 2026, 16:12 UTC.', '', 'Since the last version (15 December, 16:12 UTC):', '', '- 2 items went up in price by 5% or more, and 1 went down.',
		'- 2 items came up for sale, and 1 are no longer for sale.', '- 6 items are for sale in all.', '- Charts now run from 23 November to 16 December.', '', "Prices: Blizzard Entertainment's API.", ''].join('\n'));
	const two = tmp(), later = now + 86400;
	daily(text(), two, H, now);
	for (const again of [0, 1]) {
		const n = daily(text({ at: later - 600, items: 101 }), two, H, later);
		assert.equal(n.from, l.at); assert.equal(n.version, '2026.12.17.16');
		assert.match(fs.readFileSync(path.join(two, n.changelog), 'utf8'), /Since the last version \(16 December, \d\d:\d\d UTC\)[^]* 101 items are for sale/, 'run ' + again);
	}
	// each hour's prices are a version, the newer kept (.16 over .5), also over one named before there were several a day
	const half = tmp(), am = now - 11 * 3600;
	fs.writeFileSync(path.join(half, 'JamTools_Prices-2026.12.16.zip'), '');
	assert.equal(daily(text({ at: am - 600 }), half, H, am).version, '2026.12.16.5');
	const pm = daily(text(), half, H, now);
	assert.equal(pm.version, '2026.12.16.16'); assert.equal(pm.from, am - 600);
	assert.deepEqual(fs.readdirSync(half).sort(), [pm.changelog, pm.file, 'latest.json']);
	// a month: the days before the week are in it, not counted as hours, and none over 30 days
	const days = [40, 29, 20, 8].map((d) => '114 ' + (now - 600 - d * 86400) + ' day 5:777').join('\n') + '\n';
	const mo = daily(days + text(), dir, H, now), files0 = make({ m: read0(days + text()) }).made[0][1];
	assert.equal(mo.days, 4); assert.equal(mo.readings, 169); assert.equal(files0.times.length, 172);
	assert.throws(() => daily(days + text({ skip: (h) => h > 20 && h < 80 }), dir, H, now), /only 109/);
	// a price changed on the way is found
	const { read } = require('../tools/server-prices');
	const by = { 'EU/PvE/Horde': read(text(), H) }, files = make(by).files;
	check(files, by);
	const hist = 'JamTools_PriceHistory/History.lua', now1 = 'JamTools_Prices/Prices.lua';
	assert.throws(() => check({ ...files, [hist]: files[hist].replace(/\n5:\+(\w)/, '\n5:+9') }, by), /item 5 at \d+ reads back wrong/);
	assert.throws(() => check({ ...files, [now1]: files[now1].replace(/,5:\w+:/, ',5:1:') }, by), /item 5 at now/);
	// only the newest kept, and not for long without another
	for (const d of ['2026.11.01', '2026.12.08', '2026.12.09', '2026.12.10', '2026.12.11', '2026.12.12', '2026.12.13', '2026.12.14', '2026.12.15']) fs.writeFileSync(path.join(dir, 'JamTools_Prices-' + d + '.zip'), '');
	fs.writeFileSync(path.join(dir, 'other.zip'), '');
	daily(text(), dir, H, now);
	const left = fs.readdirSync(dir).filter((f) => /^JamTools_Prices.*zip$/.test(f));
	assert.deepEqual(left, [l.file]); assert.ok(fs.existsSync(path.join(dir, 'other.zip')));
	assert.throws(() => daily(text(), dir, H, now + 86400), /hours old/);
	assert.ok(fs.existsSync(path.join(dir, l.file)), 'one failed day leaves the build before');
	assert.throws(() => daily(text(), dir, H, now + 2 * 86400), /hours old/);
	assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('JamTools_Prices')).length, 0, 'none kept past the 30 days, even when no build can be made');
});
test('daily prices: fetched and put in the game, only its own folders, and not when it is the wrong file', () => {
	const { open, install } = require('../tools/get-prices');
	const { zip } = require('../tools/lib/zip');
	const { make } = require('../tools/build-prices');
	const { files } = make({ 'EU/PvE/Horde': [{ market: 'EU/PvE/Horde', at: 1797436969, prices: { 5: 10 } }] });
	const z = zip(Object.entries(files).map(([name, x]) => ({ name, data: Buffer.from(x) }))), sha256 = require('node:crypto').createHash('sha256').update(z).digest('hex');
	assert.throws(() => open(z, { sha256: 'x' }), /not the file/);
	const bad = zip([{ name: '../x', data: Buffer.from('') }]);
	assert.throws(() => open(bad, { sha256: require('node:crypto').createHash('sha256').update(bad).digest('hex') }), /does not hold/);
	const dir = tmp();
	assert.throws(() => install(open(z, { sha256 }), dir), /Jam Tools is not in/);
	for (const d of ['JamTools', 'JamTools_Prices', 'Other']) { fs.mkdirSync(path.join(dir, d)); fs.writeFileSync(path.join(dir, d, 'old'), ''); }
	install(open(z, { sha256 }), dir);
	assert.deepEqual(fs.readdirSync(dir).sort(), ['JamTools', 'JamTools_PriceHistory', 'JamTools_Prices', 'Other']);
	assert.deepEqual(fs.readdirSync(path.join(dir, 'JamTools_Prices')).sort(), ['JamTools_Prices.toc', 'Prices.lua']);
	assert.ok(fs.existsSync(path.join(dir, 'Other', 'old')) && fs.existsSync(path.join(dir, 'JamTools', 'old')));
});
test('daily prices: what goes to the server is only its own code, and no secret', () => {
	const { script, APP } = require('../server/prices/deploy');
	assert.ok(APP.every((f) => !/secret|snaps/.test(f)));
	for (const m of script.matchAll(/mv -f "[^"]+" "([^"]+)"/g)) assert.match(m[1], /^(\/srv\/jam-tools-prices\/app\/|\/usr\/local\/sbin\/jam-tools-prices$|\/etc\/systemd\/system\/jam-tools-prices\.(service|timer)$)/);
	// the code it needs is all there
	for (const f of APP.filter((x) => x.endsWith('.js'))) for (const m of fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/require\('(\.[^']+)'\)/g)) {
		const to = path.relative(ROOT, require.resolve(path.join(ROOT, path.dirname(f), m[1]))).replace(/\\/g, '/');
		assert.ok(APP.includes(to), f + ' needs ' + to);
	}
});

// the daily run on GitHub (tools/publish.js, server/prices/push.sh) -----------------------------------------------------
const D = 86400, DUE = 1797482400;		// 2026-12-17 04:40 UTC
const madeAt = (dir, { built = DUE + 33, span = 28.6 } = {}) => {
	const { make } = require('../tools/build-prices');
	const { zip } = require('../tools/lib/zip');
	const at = built - 1800;
	const { files, version } = make({ 'EU/PvE/Horde': [{ at: Math.round(at - span * D), day: true, prices: { 5: 9 } }, { at: at - D, prices: { 5: 10 } }, { at, prices: { 5: 11 } }] });
	const data = zip(Object.entries(files).map(([name, t]) => ({ name, data: Buffer.from(t) })));
	const l = { file: `JamTools_Prices-${version}.zip`, changelog: `JamTools_Prices-${version}.md`, version, at, built, items: { 'EU/PvE/Horde': 1 }, sha256: require('node:crypto').createHash('sha256').update(data).digest('hex') };
	fs.writeFileSync(path.join(dir, l.file), data);
	fs.writeFileSync(path.join(dir, l.changelog), "One.\n\nPrices: Blizzard Entertainment's API.\n");
	fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(l, null, '\t') + '\n');
	return l;
};
test('publish: a good build passes; a missing, late, old or changed one does not', () => {
	const { check, lastDue } = require('../tools/publish');
	const H3 = 3 * 3600;
	assert.equal(lastDue(DUE + 1380), DUE, 'at 05:03'); assert.equal(lastDue(DUE + 60), DUE - H3); assert.equal(lastDue(DUE + 6780), DUE, 'at 06:33');
	assert.equal(lastDue(DUE + H3 + 1380), DUE + H3); assert.equal(lastDue(DUE + 21 * 3600 + 1380), DUE + 7 * H3, 'over midnight');
	// the server's timer, GitHub's runs and the check name the same times
	const at = fs.readFileSync(path.join(ROOT, 'server/prices/jam-tools-prices.timer'), 'utf8').match(/^OnCalendar=\*-\*-\* (\d\d)\/3:(\d\d):00 UTC$/m);
	assert.equal(at[1] * 3600 + at[2] * 60, DUE % H3);
	const crons = [...fs.readFileSync(path.join(ROOT, '.github/workflows/daily.yml'), 'utf8').matchAll(/cron: '(\d+) (?:(\d)-23|\*)\/3 \* \* \*'/g)].map((m) => (m[2] || 0) * 3600 + m[1] * 60);
	assert.equal(crons.length, 2);
	for (const c of crons) for (let h = 0; h < 8; h++) { const t = DUE - DUE % D + c + h * H3, since = t - lastDue(t); assert.ok(since >= 1200 && since < H3 - 1800, 'a run just after a build, not just before the next'); }
	const dir = tmp();
	assert.throws(() => check(dir, DUE), /no build on GitHub/);
	const l = madeAt(dir);
	const b = check(dir, DUE + 2800);
	assert.equal(b.iface, '16001'); assert.equal(b.latest.version, '2026.12.17.4');
	check(dir, DUE + H3 + 1100);
	assert.throws(() => check(dir, DUE + H3 + 1380), (e) => /has not come/.test(e.message) && !e.purge, 'the next one is missed: late, but kept for now');
	// the next day with no new one: late, and deleted as its oldest prices would pass 30 days before the day after
	assert.throws(() => check(dir, DUE + D + 2800), (e) => /has not come from the server/.test(e.message) && e.purge);
	const young = tmp(); madeAt(young, { span: 10 });
	assert.throws(() => check(young, DUE + D + 2800), (e) => /has not come/.test(e.message) && !e.purge);
	const old = tmp(); madeAt(old, { span: 29.9 });
	assert.throws(() => check(old, DUE + 22 * 3600), (e) => /oldest price is 30\.\d days/.test(e.message) && e.purge);
	const z = fs.readFileSync(path.join(dir, l.file)); z[z.length >> 1] ^= 1; fs.writeFileSync(path.join(dir, l.file), z);
	assert.throws(() => check(dir, DUE + 2800), /not the file the server built/);
});
test('publish: what CurseForge is sent, and the token never in an error', async () => {
	const { check, upload, gameVersion } = require('../tools/publish');
	const v = (id, name, t = 88568) => ({ id, name, gameVersionTypeID: t });
	assert.equal(gameVersion([v(1, '1.60.0'), v(2, '1.60.1'), v(3, '1.60.1', 517), v(4, '1.60.2')], '16001').id, 2);
	assert.equal(gameVersion([v(1, '1.60.9'), v(2, '1.60.10')], '16011').id, 2);
	assert.throws(() => gameVersion([v(3, '12.1.0', 517)], '16001'), /no version of WoW: Forever/);
	const dir = tmp(); madeAt(dir);
	const b = check(dir, DUE + 2800), env = { CURSEFORGE_TOKEN: 'tok-123', CURSEFORGE_PROJECT_ID: '42', JAM_TOOLS_SLUG: 'jam-tools' };
	const asked = [];
	const f = async (url, o) => { asked.push([url, o]); return new Response(url.endsWith('versions') ? JSON.stringify([v(2, '1.60.1')]) : '{"id":77}'); };
	assert.deepEqual(await upload(b, env, f), { id: 77, version: '1.60.1' });
	assert.deepEqual(asked.map((a) => a[0]), ['https://wow.curseforge.com/api/game/versions', 'https://wow.curseforge.com/api/projects/42/upload-file']);
	assert.ok(asked.every((a) => a[1].headers['X-Api-Token'] === 'tok-123' && a[1].redirect === 'error'));
	const m = JSON.parse(asked[1][1].body.get('metadata'));
	assert.deepEqual([m.gameVersions, m.releaseType, m.changelogType, m.relations.projects], [[2], 'release', 'markdown', [{ slug: 'jam-tools', type: 'requiredDependency' }]]);
	const sent = asked[1][1].body.get('file');
	assert.equal(sent.name, b.latest.file); assert.deepEqual(Buffer.from(await sent.arrayBuffer()), b.zip);
	await assert.rejects(upload(b, env, async () => new Response('no tok-123', { status: 403 })), (e) => /403: no \*\*\*/.test(e.message) && !e.message.includes('tok-123'));
	for (const k of Object.keys(env)) await assert.rejects(upload(b, { ...env, [k]: '' }, f), new RegExp(k));
});
// (GitHub's own machine runs this one; on Windows, `bash` can be another system's)
test('push: the branch is one commit with no parent, however often it is sent', { skip: process.platform === 'win32' && !process.env.TEST_BASH }, () => {
	const { execFileSync } = require('node:child_process');
	const repo = tmp(), dir = tmp(), git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
	git('init', '-q', '--bare');
	const posix = (p) => p.replace(/\\/g, '/');
	const push = () => execFileSync(process.env.TEST_BASH || 'bash', [posix(path.join(ROOT, 'server/prices/push.sh')), posix(dir), posix(repo)], { encoding: 'utf8' });
	madeAt(dir, { built: DUE - D }); push();
	const l = madeAt(dir); assert.match(push(), /2026\.12\.17\.4 is on GitHub/);
	assert.equal(git('rev-list', '--count', 'builds'), '1');
	assert.deepEqual(git('ls-tree', '--name-only', 'builds').split('\n').sort(), [l.changelog, l.file, 'latest.json'].sort());
});
