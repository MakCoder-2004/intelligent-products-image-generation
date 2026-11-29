const sfntFlavors = ["\x00\x01\x00\x00", "true", "OTTO"];

export function isSfnt(bytes: Buffer, flavors: readonly string[]) {
  if (bytes.length < 12 || !flavors.includes(bytes.toString("latin1", 0, 4))) return false;
  const tableCount = bytes.readUInt16BE(4);
  const directoryEnd = 12 + tableCount * 16;
  if (!tableCount || directoryEnd > bytes.length) return false;

  for (let entry = 12; entry < directoryEnd; entry += 16) {
    const offset = bytes.readUInt32BE(entry + 8);
    const length = bytes.readUInt32BE(entry + 12);
    if (offset < directoryEnd || offset + length > bytes.length) return false;
  }
  return true;
}

function hasWoffHeader(bytes: Buffer, magic: string, headerSize: number) {
  return (
    bytes.length >= headerSize &&
    bytes.toString("latin1", 0, 4) === magic &&
    sfntFlavors.includes(bytes.toString("latin1", 4, 8)) &&
    bytes.readUInt32BE(8) === bytes.length &&
    bytes.readUInt16BE(12) > 0 &&
    bytes.readUInt16BE(14) === 0 &&
    bytes.readUInt32BE(16) >= 12 + bytes.readUInt16BE(12) * 16
  );
}

export function isWoff(bytes: Buffer) {
  const headerSize = 44;
  if (!hasWoffHeader(bytes, "wOFF", headerSize)) return false;
  const directoryEnd = headerSize + bytes.readUInt16BE(12) * 20;
  if (directoryEnd > bytes.length) return false;

  for (let entry = headerSize; entry < directoryEnd; entry += 20) {
    const offset = bytes.readUInt32BE(entry + 4);
    const length = bytes.readUInt32BE(entry + 8);
    const originalLength = bytes.readUInt32BE(entry + 12);
    if (offset < directoryEnd || offset + length > bytes.length || length > originalLength)
      return false;
  }
  return true;
}

export function isWoff2(bytes: Buffer) {
  const headerSize = 48;
  if (!hasWoffHeader(bytes, "wOF2", headerSize)) return false;
  const tableCount = bytes.readUInt16BE(12);
  const compressedSize = bytes.readUInt32BE(20);
  const dataEnd = Math.min(
    bytes.length,
    bytes.readUInt32BE(28) || bytes.length,
    bytes.readUInt32BE(40) || bytes.length,
  );
  const directoryLimit = dataEnd - compressedSize;
  if (!compressedSize || directoryLimit < headerSize + tableCount * 2) return false;

  let cursor = headerSize;
  // WOFF2 stores table lengths as variable-width UIntBase128 values.
  function readLength() {
    const first = bytes[cursor];
    if (first === 0x80) return false;
    for (let count = 0; count < 5 && cursor < directoryLimit; count++) {
      const byte = bytes[cursor++];
      if (count === 4 && first > 0x8f) return false;
      if (byte < 0x80) return true;
    }
    return false;
  }

  for (let table = 0; table < tableCount; table++) {
    if (cursor >= directoryLimit) return false;
    const flags = bytes[cursor++];
    const index = flags & 0x3f;
    const version = flags >>> 6;
    let glyphTable = index === 10 || index === 11;
    if (index === 63) {
      if (cursor + 4 > directoryLimit) return false;
      const tag = bytes.toString("latin1", cursor, cursor + 4);
      glyphTable = tag === "glyf" || tag === "loca";
      cursor += 4;
    }
    const transformed = glyphTable ? version !== 3 : version !== 0;
    if (!readLength() || (transformed && !readLength())) return false;
  }
  return true;
}
