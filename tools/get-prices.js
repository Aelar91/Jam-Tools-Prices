'use strict';
// The newest Jam Tools Prices from the server (server/prices/), put in the game:
//   node tools/get-prices.js           fetch it and install it
//   node tools/get-prices.js --look    only say which it is
// The server's address is in secrets/prices-server.txt (git-ignored), the AddOns folder in WOW_ADDONS when it is not the
// usual one. Only the two folders of Jam Tools Prices are replaced. /reload in the game after.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { unzip } = require('./lib/zip');
const { address, ssh } = require('./server-prices');

const ADDONS = process.env.WOW_ADDONS || 'C:/Program Files (x86)/World of Warcraft/_forever_/Interface/AddOns';
const FILES = ['JamTools_Prices/JamTools_Prices.toc', 'JamTools_Prices/Prices.lua', 'JamTools_PriceHistory/JamTools_PriceHistory.toc', 'JamTools_PriceHistory/History.lua'];
const BUILDS = '/srv/jam-tools-prices/builds/';

// the zip's files, when it is the one latest.json names and holds what it should
function open(data, latest) {
	if (crypto.createHash('sha256').update(data).digest('hex') !== latest.sha256) throw new Error('the download is not the file the server built: try again');
	const files = unzip(data);
	if (files.map((f) => f.name).sort().join() !== FILES.slice().sort().join()) throw new Error('the download does not hold what it should');
	return files;
}
// each folder is written beside the old one first, so a stop halfway leaves the old one
function install(files, addons) {
	if (!fs.existsSync(path.join(addons, 'JamTools'))) throw new Error('Jam Tools is not in ' + addons);
	for (const d of ['JamTools_Prices', 'JamTools_PriceHistory']) {
		const to = path.join(addons, d), next = to + '.new';
		fs.rmSync(next, { recursive: true, force: true });
		fs.mkdirSync(next);
		for (const f of files) if (f.name.startsWith(d + '/')) fs.writeFileSync(path.join(next, f.name.slice(d.length + 1)), f.data);
		fs.rmSync(to, { recursive: true, force: true });
		fs.renameSync(next, to);
	}
}

if (require.main === module) {
	try {
		const server = address();
		const latest = JSON.parse(ssh(server, `cat ${BUILDS}latest.json`));
		if (!/^JamTools_Prices-\d{4}\.\d\d\.\d\d(\.\d\d?)?\.zip$/.test(latest.file)) throw new Error('latest.json names no build');
		const age = (Date.now() / 1000 - latest.at) / 3600;
		console.log(`${latest.version}: ${Object.entries(latest.items).map(([k, n]) => `${k} ${n} items`).join(', ')}, prices up to ${age.toFixed(1)} hours ago`);
		if (age > 36) console.log('This is an old build: the server has made none since. See /srv/jam-tools-prices/runs.log on the server.');
		if (!process.argv.includes('--look')) {
			install(open(Buffer.from(ssh(server, `base64 ${BUILDS}${latest.file}`), 'base64'), latest), ADDONS);
			console.log('Installed. /reload in the game.');
		}
	} catch (e) { console.error(e.message); process.exitCode = 1; }
}
module.exports = { open, install, FILES };
