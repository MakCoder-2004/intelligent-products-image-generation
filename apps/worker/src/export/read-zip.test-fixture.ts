import { crc32 } from "node:zlib";

// The export uses uncompressed entries. Read the central directory so the test
// also validates sizes and CRCs when local headers use streaming descriptors.
export function readStoredZip(bytes: Buffer) {
  const end = bytes.length - 22;
  if (bytes.readUInt32LE(end) !== 0x06054b50) throw new Error("Missing ZIP directory footer");
  const count = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  const entries = new Map<string, Buffer>();
  for (let index = 0; index < count; index++) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50 || bytes.readUInt16LE(offset + 10) !== 0) {
      throw new Error("Expected a stored ZIP entry");
    }
    const size = bytes.readUInt32LE(offset + 24);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const name = bytes.toString("utf8", offset + 46, offset + 46 + nameLength);
    const local = bytes.readUInt32LE(offset + 42);
    if (bytes.readUInt32LE(local) !== 0x04034b50) throw new Error("Missing ZIP local header");
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const contents = bytes.subarray(start, start + size);
    if (entries.has(name) || crc32(contents) !== bytes.readUInt32LE(offset + 16)) {
      throw new Error(`Invalid ZIP entry: ${name}`);
    }
    entries.set(name, contents);
    offset += 46 + nameLength + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  if (offset !== end) throw new Error("Unexpected ZIP directory size");
  return entries;
}
