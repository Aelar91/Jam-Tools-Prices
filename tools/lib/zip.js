'use strict';
// A stored zip (no compression) and the zip's CRC-32, copied from Jam Tools (tools/lib/zip.js).

const CRC = new Int32Array(256).map((_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c;
});
const crc32 = (buf) => {
	let c = -1;
	for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ -1) >>> 0;
};
function zip(files) {
	const parts = [], central = [];
	let off = 0;
	for (const f of files) {
		const name = Buffer.from(f.name);
		const crc = crc32(f.data);
		const head = Buffer.alloc(30);
		head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(0, 8);
		head.writeUInt32LE(0, 10); head.writeUInt32LE(crc, 14); head.writeUInt32LE(f.data.length, 18); head.writeUInt32LE(f.data.length, 22);
		head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
		parts.push(head, name, f.data);
		const cd = Buffer.alloc(46);
		cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(0, 10);
		cd.writeUInt32LE(0, 12); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(f.data.length, 20); cd.writeUInt32LE(f.data.length, 24);
		cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(off, 42);
		central.push(cd, name);
		off += 30 + name.length + f.data.length;
	}
	const cdBuf = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16);
	return Buffer.concat([...parts, cdBuf, end]);
}

// the files of a zip made by zip() above (stored only)
function unzip(buf) {
	const out = [];
	let i = 0;
	while (i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
		const size = buf.readUInt32LE(i + 18), n = buf.readUInt16LE(i + 26), from = i + 30 + n + buf.readUInt16LE(i + 28);
		const name = buf.toString('utf8', i + 30, i + 30 + n), data = buf.subarray(from, from + size);
		if (buf.readUInt16LE(i + 8) !== 0 || data.length !== size || crc32(data) !== buf.readUInt32LE(i + 14)) throw new Error('the zip is damaged: ' + name);
		out.push({ name, data });
		i = from + size;
	}
	return out;
}

module.exports = { zip, unzip, crc32 };
