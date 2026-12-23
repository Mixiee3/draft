// Plain .zip files without a library: what the backup archive needs, readable by every system's own tools.
import { promises as fs } from "node:fs";
import { promisify } from "node:util";
import zlib from "node:zlib";

const deflate = promisify(zlib.deflateRaw), inflate = promisify(zlib.inflateRaw);
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, END_SIZE = 22, LOCAL_SIZE = 30, CENTRAL_SIZE = 46;
const UTF8 = 0x0800, STORED = 0, DEFLATED = 8, VERSION = 20, MAX_FILES = 0xffff, MAX_BYTES = 0xffffffff, MAX_COMMENT = 0xffff;
const TOO_BIG = "This is too large for a .zip archive (4 GB or 65,535 files).";

function dosTime(ms) {
  const d = new Date(ms);
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
/** The fields a file's two headers share. */
function describe(b, at, e) {
  b.writeUInt16LE(VERSION, at); b.writeUInt16LE(UTF8, at + 2); b.writeUInt16LE(e.method, at + 4); b.writeUInt16LE(e.time, at + 6); b.writeUInt16LE(e.date, at + 8);
  b.writeUInt32LE(e.crc, at + 10); b.writeUInt32LE(e.packed, at + 14); b.writeUInt32LE(e.size, at + 18); b.writeUInt16LE(e.name.length, at + 22);
}
function localHeader(e) { const b = Buffer.alloc(LOCAL_SIZE); b.writeUInt32LE(LOCAL, 0); describe(b, 4, e); return Buffer.concat([b, e.name]); }
function centralHeader(e) { const b = Buffer.alloc(CENTRAL_SIZE); b.writeUInt32LE(CENTRAL, 0); b.writeUInt16LE(VERSION, 4); describe(b, 6, e); b.writeUInt32LE(e.offset, 42); return Buffer.concat([b, e.name]); }
function endRecord(count, size, offset) { const b = Buffer.alloc(END_SIZE); b.writeUInt32LE(END, 0); b.writeUInt16LE(count, 8); b.writeUInt16LE(count, 10); b.writeUInt32LE(size, 12); b.writeUInt32LE(offset, 16); return b; }

/** Writes a new zip. `entries` yields { name, data } one at a time, so only one file is in memory. */
export async function writeZip(file, entries, now = Date.now()) {
  const out = await fs.open(file, "wx"), list = [], stamp = dosTime(now);
  let offset = 0;
  const put = async (data) => { if (offset + data.length > MAX_BYTES) throw new Error(TOO_BIG); await out.writeFile(data); offset += data.length; };
  try {
    for await (const { name, data } of entries) {
      const small = await deflate(data), body = small.length < data.length ? small : data;
      const e = { ...stamp, name: Buffer.from(name), crc: zlib.crc32(data), size: data.length, packed: body.length, method: body === small ? DEFLATED : STORED, offset };
      if (list.push(e) > MAX_FILES) throw new Error(TOO_BIG);
      await put(localHeader(e)); await put(body);
    }
    const start = offset, index = Buffer.concat(list.map(centralHeader));
    await put(index); await put(endRecord(list.length, index.length, start));
    await out.sync();
  } finally { await out.close(); }
}

async function readAt(handle, position, length) {
  const b = Buffer.alloc(length), { bytesRead } = await handle.read(b, 0, length, position);
  if (bytesRead !== length) throw new Error("The .zip file is cut short.");
  return b;
}
async function readIndex(handle) {
  const { size } = await handle.stat(), tail = await readAt(handle, Math.max(0, size - END_SIZE - MAX_COMMENT), Math.min(size, END_SIZE + MAX_COMMENT));
  let at = tail.length - END_SIZE;
  while (at >= 0 && tail.readUInt32LE(at) !== END) at--;
  if (at < 0) throw new Error("This is not a .zip file.");
  const count = tail.readUInt16LE(at + 10), length = tail.readUInt32LE(at + 12), offset = tail.readUInt32LE(at + 16);
  if (count === MAX_FILES || offset === MAX_BYTES) throw new Error(TOO_BIG);
  return { count, index: await readAt(handle, offset, length) };
}

/** Opens a zip: its file names, and `read(name, limit)` for one file's contents of at most `limit` bytes. */
export async function openZip(file) {
  const handle = await fs.open(file, "r");
  try {
    const { count, index } = await readIndex(handle), entries = new Map();
    for (let i = 0, at = 0; i < count; i++) {
      if (at + CENTRAL_SIZE > index.length || index.readUInt32LE(at) !== CENTRAL) throw new Error("The .zip file is damaged.");
      const name = index.toString("utf8", at + CENTRAL_SIZE, at + CENTRAL_SIZE + index.readUInt16LE(at + 28));
      entries.set(name, { method: index.readUInt16LE(at + 10), crc: index.readUInt32LE(at + 16), packed: index.readUInt32LE(at + 20), size: index.readUInt32LE(at + 24), offset: index.readUInt32LE(at + 42) });
      at += CENTRAL_SIZE + index.readUInt16LE(at + 28) + index.readUInt16LE(at + 30) + index.readUInt16LE(at + 32);
    }
    const read = async (name, limit) => {
      const e = entries.get(name);
      if (!e || e.size > limit || ![STORED, DEFLATED].includes(e.method)) throw new Error(`${name} can't be read from the .zip file.`);
      const head = await readAt(handle, e.offset, LOCAL_SIZE), body = await readAt(handle, e.offset + LOCAL_SIZE + head.readUInt16LE(26) + head.readUInt16LE(28), e.packed);
      const data = e.method === STORED ? body : await inflate(body, { maxOutputLength: Math.max(1, e.size) });
      if (data.length !== e.size || zlib.crc32(data) !== e.crc) throw new Error(`${name} is damaged in the .zip file.`);
      return data;
    };
    return { names: [...entries.keys()], read, close: () => handle.close() };
  } catch (e) { await handle.close(); throw e; }
}
