'use strict';
// Puts the daily Jam Tools Prices on the server, or its newest code:  node server/prices/deploy.js [user@server]
// (the address is in secrets/prices-server.txt when none is given). It writes /srv/jam-tools-prices/app, the script and its
// timer, and starts the timer. The first time it also makes the key that sends builds to GitHub, and prints its public half:
// add that to the GitHub repository as a deploy key with write access (README.md). The other half never leaves the server. Raid Tools is not touched. To take it all away:
//   systemctl disable --now jam-tools-prices.timer; rm /etc/systemd/system/jam-tools-prices.* /usr/local/sbin/jam-tools-prices;
//   systemctl daemon-reload; rm -r /srv/jam-tools-prices

const fs = require('node:fs');
const path = require('node:path');
const { address, ssh } = require('../../tools/server-prices');

const ROOT = path.join(__dirname, '..', '..');
const APP = ['server/prices/read.js', 'server/prices/daily.js', 'server/prices/push.sh', 'server/prices/github-known-hosts', 'tools/build-prices.js', 'tools/server-prices.js', 'tools/lib/zip.js', 'data/price-houses.json', 'data/addon.json'];
const here = 'server/prices/';

// a file as shell lines that write it (line ends as Linux has them)
const put = (file, to, mode) => {
	const text = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
	return `install -D -m ${mode} /dev/null "${to}.new" && base64 -d > "${to}.new" <<'EOF'\n${Buffer.from(text).toString('base64').replace(/(.{76})/g, '$1\n')}\nEOF\nmv -f "${to}.new" "${to}"\n`;
};
const script = 'set -eu\numask 022\nB=/srv/jam-tools-prices\nmkdir -p $B/builds\nchown 1000:1000 $B/builds\n'
	+ APP.map((f) => put(f, '/srv/jam-tools-prices/app/' + f, 644)).join('')
	+ put(here + 'jam-tools-prices.sh', '/usr/local/sbin/jam-tools-prices', 755)
	+ ['service', 'timer'].map((x) => put(here + 'jam-tools-prices.' + x, '/etc/systemd/system/jam-tools-prices.' + x, 644)).join('')
	+ 'rm -rf $B/app/addon\n'		// (from before this repository)
	+ '[ -f $B/github-key ] || ssh-keygen -q -t ed25519 -N "" -C jam-tools-prices -f $B/github-key\nchmod 600 $B/github-key\n'
	+ 'bash -n /usr/local/sbin/jam-tools-prices\nsystemctl daemon-reload\nsystemctl enable --now jam-tools-prices.timer 2>&1\nsystemctl list-timers --no-pager jam-tools-prices.timer | head -2\necho "The key for GitHub:"; cat $B/github-key.pub\n';

if (require.main === module) {
	if (process.argv.includes('--print')) process.stdout.write(script);
	else process.stdout.write(ssh(address(process.argv[2]), 'bash -s', script));
}
module.exports = { script, APP };
