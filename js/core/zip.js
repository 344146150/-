(function (root, factory) {
  'use strict';
  const api = factory();
  root.HCF = root.HCF || {};
  root.HCF.zip = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SIG_LOCAL = 0x04034b50;
  const SIG_CENTRAL = 0x02014b50;
  const SIG_EOCD = 0x06054b50;
  const FLAG_UTF8 = 0x0800;
  const MAX_NAME_BYTES = 512;
  let crcTable = null;

  function getCrcTable() {
    if (crcTable) return crcTable;
    const table = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) {
        value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
      }
      table[index] = value >>> 0;
    }
    crcTable = table;
    return table;
  }

  function utf8Encode(text) {
    const value = String(text == null ? '' : text);
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value);
    const binary = unescape(encodeURIComponent(value));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  function utf8Decode(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    let binary = '';
    for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
    return decodeURIComponent(escape(binary));
  }

  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    if (typeof input === 'string') return utf8Encode(input);
    throw new TypeError('ZIP 数据必须是字符串、Uint8Array 或 ArrayBuffer');
  }

  function crc32(input) {
    const bytes = toBytes(input);
    const table = getCrcTable();
    let crc = 0xffffffff;
    for (let index = 0; index < bytes.length; index += 1) {
      crc = table[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function isSafeName(name) {
    if (typeof name !== 'string' || !name.length) return false;
    if (name.length > MAX_NAME_BYTES) return false;
    if (/[\u0000-\u001f\\]/.test(name)) return false;
    if (name.startsWith('/') || name.endsWith('/')) return false;
    const parts = name.split('/');
    return parts.every(function (part) { return part && part !== '.' && part !== '..'; });
  }

  function dosDateTime(date) {
    const value = date instanceof Date ? date : new Date();
    const year = Math.max(1980, Math.min(2107, value.getFullYear()));
    return {
      date: ((year - 1980) << 9) | ((value.getMonth() + 1) << 5) | value.getDate(),
      time: (value.getHours() << 11) | (value.getMinutes() << 5) | Math.floor(value.getSeconds() / 2)
    };
  }

  function dosToIso(modDate, modTime) {
    const year = 1980 + ((modDate >> 9) & 0x7f);
    const month = (modDate >> 5) & 0x0f;
    const day = modDate & 0x1f;
    const hours = (modTime >> 11) & 0x1f;
    const minutes = (modTime >> 5) & 0x3f;
    const seconds = (modTime & 0x1f) * 2;
    const value = new Date(year, Math.max(0, month - 1), Math.max(1, day), hours, minutes, seconds);
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  function fail(code, error) {
    return { ok: false, code: code, error: error };
  }

  function create(files) {
    if (!Array.isArray(files) || !files.length) throw new TypeError('ZIP 至少需要一个文件');
    const seen = new Set();
    const records = files.map(function (entry) {
      const name = String(entry && entry.name || '');
      if (!isSafeName(name)) throw new Error('ZIP 文件名不安全：' + name);
      if (seen.has(name)) throw new Error('ZIP 文件名重复：' + name);
      seen.add(name);
      const nameBytes = utf8Encode(name);
      const data = toBytes(entry && entry.data !== undefined ? entry.data : '');
      return { name: name, nameBytes: nameBytes, data: data, crc: crc32(data), offset: 0 };
    });

    const stamp = dosDateTime(new Date());
    let localSize = 0;
    let centralSize = 0;
    records.forEach(function (record) {
      localSize += 30 + record.nameBytes.length + record.data.length;
      centralSize += 46 + record.nameBytes.length;
    });
    const total = localSize + centralSize + 22;
    const output = new Uint8Array(total);
    const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
    let offset = 0;

    records.forEach(function (record) {
      record.offset = offset;
      view.setUint32(offset, SIG_LOCAL, true);
      view.setUint16(offset + 4, 20, true);
      view.setUint16(offset + 6, FLAG_UTF8, true);
      view.setUint16(offset + 8, 0, true);
      view.setUint16(offset + 10, stamp.time, true);
      view.setUint16(offset + 12, stamp.date, true);
      view.setUint32(offset + 14, record.crc, true);
      view.setUint32(offset + 18, record.data.length, true);
      view.setUint32(offset + 22, record.data.length, true);
      view.setUint16(offset + 26, record.nameBytes.length, true);
      view.setUint16(offset + 28, 0, true);
      output.set(record.nameBytes, offset + 30);
      output.set(record.data, offset + 30 + record.nameBytes.length);
      offset += 30 + record.nameBytes.length + record.data.length;
    });

    const centralOffset = offset;
    records.forEach(function (record) {
      view.setUint32(offset, SIG_CENTRAL, true);
      view.setUint16(offset + 4, 20, true);
      view.setUint16(offset + 6, 20, true);
      view.setUint16(offset + 8, FLAG_UTF8, true);
      view.setUint16(offset + 10, 0, true);
      view.setUint16(offset + 12, stamp.time, true);
      view.setUint16(offset + 14, stamp.date, true);
      view.setUint32(offset + 16, record.crc, true);
      view.setUint32(offset + 20, record.data.length, true);
      view.setUint32(offset + 24, record.data.length, true);
      view.setUint16(offset + 28, record.nameBytes.length, true);
      view.setUint16(offset + 30, 0, true);
      view.setUint16(offset + 32, 0, true);
      view.setUint16(offset + 34, 0, true);
      view.setUint16(offset + 36, 0, true);
      view.setUint32(offset + 38, 0, true);
      view.setUint32(offset + 42, record.offset, true);
      output.set(record.nameBytes, offset + 46);
      offset += 46 + record.nameBytes.length;
    });

    const actualCentralSize = offset - centralOffset;
    view.setUint32(offset, SIG_EOCD, true);
    view.setUint16(offset + 4, 0, true);
    view.setUint16(offset + 6, 0, true);
    view.setUint16(offset + 8, records.length, true);
    view.setUint16(offset + 10, records.length, true);
    view.setUint32(offset + 12, actualCentralSize, true);
    view.setUint32(offset + 16, centralOffset, true);
    view.setUint16(offset + 20, 0, true);
    offset += 22;
    if (offset !== total) throw new Error('ZIP 写入长度不一致');
    return output;
  }

  function parse(input) {
    let bytes;
    try {
      bytes = toBytes(input);
    } catch (error) {
      return fail('INVALID_INPUT', error.message || 'ZIP 输入无效');
    }
    if (bytes.length < 22) return fail('NOT_ZIP', '不是有效的 ZIP 文件（文件过短）');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    const earliest = Math.max(0, bytes.length - 22 - 65535);
    for (let position = bytes.length - 22; position >= earliest; position -= 1) {
      if (view.getUint32(position, true) === SIG_EOCD) {
        const commentLength = view.getUint16(position + 20, true);
        if (position + 22 + commentLength === bytes.length) {
          eocd = position;
          break;
        }
      }
    }
    if (eocd < 0) return fail('NOT_ZIP', '不是有效的 ZIP 文件');

    const diskNumber = view.getUint16(eocd + 4, true);
    const centralDisk = view.getUint16(eocd + 6, true);
    const diskEntries = view.getUint16(eocd + 8, true);
    const totalEntries = view.getUint16(eocd + 10, true);
    const centralSize = view.getUint32(eocd + 12, true);
    const centralOffset = view.getUint32(eocd + 16, true);
    if (diskNumber !== 0 || centralDisk !== 0 || diskEntries !== totalEntries) {
      return fail('ZIP_UNSUPPORTED', '不支持分卷 ZIP 文件');
    }
    if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
      return fail('ZIP_UNSUPPORTED', '不支持 ZIP64 文件');
    }
    if (!totalEntries) return fail('ZIP_STRUCTURE', 'ZIP 中没有文件');
    if (centralOffset + centralSize > eocd) return fail('ZIP_STRUCTURE', 'ZIP 中央目录越界');

    const entries = [];
    const seen = new Set();
    const ranges = [];
    let position = centralOffset;
    for (let index = 0; index < totalEntries; index += 1) {
      if (position + 46 > centralOffset + centralSize) return fail('ZIP_STRUCTURE', 'ZIP 中央目录损坏');
      if (view.getUint32(position, true) !== SIG_CENTRAL) return fail('ZIP_STRUCTURE', 'ZIP 中央目录签名无效');
      const flags = view.getUint16(position + 8, true);
      const method = view.getUint16(position + 10, true);
      const modTime = view.getUint16(position + 12, true);
      const modDate = view.getUint16(position + 14, true);
      const crc = view.getUint32(position + 16, true);
      const compressedSize = view.getUint32(position + 20, true);
      const uncompressedSize = view.getUint32(position + 24, true);
      const nameLength = view.getUint16(position + 28, true);
      const extraLength = view.getUint16(position + 30, true);
      const commentLength = view.getUint16(position + 32, true);
      const diskStart = view.getUint16(position + 34, true);
      const localOffset = view.getUint32(position + 42, true);

      if ((flags & 0x0001) !== 0) return fail('ZIP_UNSUPPORTED', '不支持加密 ZIP 文件');
      if ((flags & 0x0008) !== 0) return fail('ZIP_UNSUPPORTED', '不支持带数据描述符的 ZIP 文件');
      if (diskStart !== 0) return fail('ZIP_UNSUPPORTED', '不支持分卷 ZIP 文件');
      if (method !== 0) return fail('ZIP_UNSUPPORTED', '仅支持未压缩（stored）ZIP 文件');
      if (!nameLength) return fail('ZIP_STRUCTURE', 'ZIP 文件名为空');

      const nameStart = position + 46;
      const nextPosition = nameStart + nameLength + extraLength + commentLength;
      if (nextPosition > centralOffset + centralSize) return fail('ZIP_STRUCTURE', 'ZIP 中央目录条目越界');
      let name;
      try {
        name = utf8Decode(bytes.subarray(nameStart, nameStart + nameLength));
      } catch (_) {
        return fail('ZIP_STRUCTURE', 'ZIP 文件名编码无效');
      }
      if (!isSafeName(name)) return fail('ZIP_PATH', 'ZIP 包含不安全路径：' + name);
      if (seen.has(name)) return fail('ZIP_DUPLICATE', 'ZIP 包含重复文件：' + name);
      seen.add(name);
      if (compressedSize !== uncompressedSize) return fail('ZIP_STRUCTURE', 'ZIP 文件大小信息不一致：' + name);

      if (localOffset + 30 > centralOffset) return fail('ZIP_STRUCTURE', 'ZIP 本地文件头越界：' + name);
      if (view.getUint32(localOffset, true) !== SIG_LOCAL) return fail('ZIP_STRUCTURE', 'ZIP 本地文件头签名无效：' + name);
      const localFlags = view.getUint16(localOffset + 6, true);
      const localMethod = view.getUint16(localOffset + 8, true);
      const localCrc = view.getUint32(localOffset + 14, true);
      const localCompressed = view.getUint32(localOffset + 18, true);
      const localUncompressed = view.getUint32(localOffset + 22, true);
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      if (localFlags !== flags || localMethod !== method || localCrc !== crc ||
          localCompressed !== compressedSize || localUncompressed !== uncompressedSize) {
        return fail('ZIP_STRUCTURE', 'ZIP 本地文件头与中央目录不一致：' + name);
      }
      if (localNameLength !== nameLength) return fail('ZIP_STRUCTURE', 'ZIP 本地文件名长度不一致：' + name);
      const localNameStart = localOffset + 30;
      let localName;
      try {
        localName = utf8Decode(bytes.subarray(localNameStart, localNameStart + localNameLength));
      } catch (_) {
        return fail('ZIP_STRUCTURE', 'ZIP 本地文件名编码无效');
      }
      if (localName !== name) return fail('ZIP_STRUCTURE', 'ZIP 本地文件名不一致：' + name);
      const dataStart = localNameStart + localNameLength + localExtraLength;
      const dataEnd = dataStart + compressedSize;
      if (dataStart > centralOffset || dataEnd > centralOffset) return fail('ZIP_STRUCTURE', 'ZIP 文件数据越界：' + name);
      const data = bytes.slice(dataStart, dataEnd);
      const actualCrc = crc32(data);
      if (actualCrc !== crc) return fail('ZIP_CRC', 'ZIP 文件校验失败（CRC 不匹配）：' + name);

      entries.push({
        name: name,
        data: data,
        size: data.length,
        crc: crc,
        modifiedAt: dosToIso(modDate, modTime)
      });
      ranges.push([localOffset, dataEnd]);
      position = nextPosition;
    }
    if (position !== centralOffset + centralSize) return fail('ZIP_STRUCTURE', 'ZIP 中央目录长度不一致');
    ranges.sort(function (left, right) { return left[0] - right[0]; });
    for (let index = 1; index < ranges.length; index += 1) {
      if (ranges[index][0] < ranges[index - 1][1]) return fail('ZIP_STRUCTURE', 'ZIP 文件条目互相重叠');
    }
    const map = Object.create(null);
    entries.forEach(function (entry) { map[entry.name] = entry; });
    return { ok: true, entries: entries, map: map };
  }

  return Object.freeze({
    create: create,
    parse: parse,
    crc32: crc32,
    isSafeName: isSafeName
  });
});
