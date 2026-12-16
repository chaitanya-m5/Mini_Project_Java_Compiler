/* zip.js - minimal store-only ZIP writer (for "download all artifacts") */
(function () {
  'use strict';
  var JC = window.JC;
  var table = (function () {
    var t = [], c, n, k;
    for (n = 0; n < 256; n++) { c = n; for (k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) { var c = 0xFFFFFFFF; for (var i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function u16(v) { return [v & 255, (v >>> 8) & 255]; }
  function u32(v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; }

  /* files: [{name, data: string | Uint8Array}] -> Blob */
  JC.makeZip = function (files) {
    var enc = new TextEncoder(), parts = [], central = [], offset = 0;
    var d = new Date();
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    files.forEach(function (f) {
      var name = enc.encode(f.name);
      var data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      var crc = crc32(data);
      var local = [0x50, 0x4b, 3, 4].concat(u16(20), u16(0x0800), u16(0), u16(time), u16(date), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0));
      parts.push(new Uint8Array(local), name, data);
      central.push({ name: name, crc: crc, size: data.length, offset: offset });
      offset += local.length + name.length + data.length;
    });
    var cdStart = offset, cdSize = 0;
    central.forEach(function (c) {
      var rec = [0x50, 0x4b, 1, 2].concat(u16(20), u16(20), u16(0x0800), u16(0), u16(time), u16(date), u32(c.crc), u32(c.size), u32(c.size),
        u16(c.name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(c.offset));
      parts.push(new Uint8Array(rec), c.name);
      cdSize += rec.length + c.name.length;
    });
    parts.push(new Uint8Array([0x50, 0x4b, 5, 6].concat(u16(0), u16(0), u16(central.length), u16(central.length), u32(cdSize), u32(cdStart), u16(0))));
    return new Blob(parts, { type: 'application/zip' });
  };

  function b64bytes(b64) { var s = atob(b64), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  JC.b64bytes = b64bytes;

  /* All artifacts of one result as downloadable file entries */
  JC.artifactFiles = function (result) {
    var base = result.outDir || result.className || 'program', p = result.phases || {}, files = [];
    [['tokens', '.tokens'], ['bnf', '.bnf'], ['ast', '.ast'], ['astSvg', '.ast.svg'], ['sem', '.sem'], ['ir', '.ir'], ['optIr', '.opt.ir'],
     ['optReport', '.opt_report.txt'], ['tir', '.opt.tir'], ['output', '.output'], ['combined', '.combined.txt']].forEach(function (x) {
      if (p[x[0]] && p[x[0]].trim()) files.push({ name: base + x[1], data: p[x[0]] });
    });
    (result.classes || []).forEach(function (c) {
      files.push({ name: c.file, data: b64bytes(c.base64) });
      if (c.bytecode) files.push({ name: c.name + '.bytecode', data: c.bytecode });
      if (c.javap) files.push({ name: c.name + '.javap', data: c.javap });
    });
    if (result.source) files.push({ name: (result.sourceName || base + '.java'), data: result.source });
    return files;
  };
  JC.downloadArtifacts = function (result) {
    var files = JC.artifactFiles(result);
    if (!files.length) { JC.toast('No artifacts to download', 'err'); return; }
    JC.downloadBlob((result.outDir || 'artifacts') + '-artifacts.zip', JC.makeZip(files));
  };
})();
