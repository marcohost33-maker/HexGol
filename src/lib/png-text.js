// =============================================================================
// GolHex — PNG-iTXt-Provenienz (pure, dep-frei, worker-/Node-tauglich)
//
// Warum: Ein geteiltes Snapshot-Bild war bisher nur ein Bild. Der GolHex-3D-Reaudit
// R2 (13.12.2026, Kap. 14) fand zwei HQST-Bilder (Gen 1591/1609) ohne Seed,
// Regelparameter und Messlog -- "kein reproduzierter Lauf" moeglich. Dieses Modul
// schreibt die Lauf-Konfiguration als iTXt-Chunk INS PNG und liest sie wieder aus,
// damit das Bild selbst zum Reproduktionsbeleg wird.
//
// Format (W3C PNG Third Edition, iTXt):
//   Chunk   = Laenge (uint32 BE, nur Daten) | Typ "iTXt" | Daten | CRC-32 (Typ+Daten)
//   Daten   = Keyword (1..79 Byte Latin-1) 0x00 | Kompr.-Flag 0x00 | Kompr.-Methode 0x00
//             | Sprach-Tag (leer) 0x00 | uebersetztes Keyword (leer) 0x00 | Text (UTF-8)
// Wir schreiben nur UNKOMPRIMIERTE iTXt (Flag 0) -- kein zlib im Bundle. Ein
// komprimierter Chunk mit unserem Keyword wird beim Lesen ehrlich abgelehnt
// (fail-closed), nicht still als "kein Eintrag" behandelt.
//
// iOS-Gesten-Fenster: spliceChunkBeforeIend() arbeitet mit Blob.slice() + new Blob()
// und ist damit SYNCHRON -- es entsteht kein zusaetzliches await zwischen Klick und
// navigator.share() (WebKit lehnt share() nach langen async-Ketten mit
// NotAllowedError ab; siehe snapshot.js, Audit #8).
// =============================================================================

export const PNG_SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Ein IEND-Chunk ist immer exakt diese 12 Byte (Laenge 0, Typ, CRC 0xAE426082). */
export const IEND_CHUNK = Object.freeze([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
/** Obergrenze fuer unseren Text (Bytes). Schuetzt Lese- und Schreibpfad vor Riesen-Chunks. */
export const MAX_ITXT_TEXT_BYTES = 256 * 1024;

// --- CRC-32 (ISO-HDLC, Polynom 0xEDB88320), wie in PNG Anhang D -------------------
let CRC_TABLE = null;
function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  CRC_TABLE = t;
  return t;
}

/**
 * CRC-32 ueber eine oder mehrere Byte-Folgen (aneinandergehaengt gedacht).
 * @param {...Uint8Array} parts
 * @returns {number} vorzeichenloser 32-Bit-Wert
 */
export function crc32(...parts) {
  const t = crcTable();
  let c = 0xffffffff;
  for (const p of parts) {
    for (let i = 0; i < p.length; i++) c = t[(c ^ p[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const TYPE_ITXT = new Uint8Array([0x69, 0x54, 0x58, 0x74]); // "iTXt"

function readU32(b, o) {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}
function writeU32(b, o, v) {
  b[o] = (v >>> 24) & 0xff; b[o + 1] = (v >>> 16) & 0xff; b[o + 2] = (v >>> 8) & 0xff; b[o + 3] = v & 0xff;
}

/**
 * PNG-Keyword-Regeln (Third Edition, tEXt/zTXt/iTXt): 1..79 Byte, nur druckbares
 * Latin-1 (32..126, 161..255), kein fuehrendes/abschliessendes Leerzeichen, keine
 * zwei Leerzeichen hintereinander.
 */
export function isValidPngKeyword(keyword) {
  if (typeof keyword !== "string" || keyword.length < 1 || keyword.length > 79) return false;
  if (keyword.startsWith(" ") || keyword.endsWith(" ") || keyword.includes("  ")) return false;
  for (let i = 0; i < keyword.length; i++) {
    const c = keyword.charCodeAt(i);
    if (!((c >= 32 && c <= 126) || (c >= 161 && c <= 255))) return false;
  }
  return true;
}

/** true, wenn die Bytes mit der PNG-Signatur beginnen. */
export function hasPngSignature(bytes) {
  if (!bytes || bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  return true;
}

/**
 * Zerlegt ein PNG in seine Chunks und prueft dabei Signatur, Laengen und CRCs.
 * Wirft bei jeder Unstimmigkeit (fail-closed): falsche Signatur, abgeschnittener
 * Chunk, CRC-Fehler, IHDR nicht zuerst, IEND fehlt oder ist nicht der letzte Chunk,
 * Bytes nach IEND.
 * @param {Uint8Array} bytes
 * @returns {{type:string, offset:number, length:number, dataOffset:number}[]}
 */
export function parsePngChunks(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("png: Uint8Array erwartet");
  if (!hasPngSignature(bytes)) throw new Error("png: keine PNG-Signatur");
  const chunks = [];
  let o = 8;
  while (o < bytes.length) {
    if (o + 12 > bytes.length) throw new Error(`png: abgeschnittener Chunk bei Byte ${o}`);
    const length = readU32(bytes, o);
    if (length > 0x7fffffff) throw new Error(`png: unzulaessige Chunk-Laenge ${length}`);
    const end = o + 12 + length;
    if (end > bytes.length) throw new Error(`png: Chunk bei Byte ${o} reicht ueber das Dateiende`);
    const typeBytes = bytes.subarray(o + 4, o + 8);
    const type = String.fromCharCode(...typeBytes);
    if (!/^[A-Za-z]{4}$/.test(type)) throw new Error(`png: ungueltiger Chunk-Typ bei Byte ${o}`);
    const data = bytes.subarray(o + 8, o + 8 + length);
    const want = readU32(bytes, o + 8 + length);
    const got = crc32(typeBytes, data);
    if (got !== want) throw new Error(`png: CRC-Fehler im ${type}-Chunk bei Byte ${o}`);
    chunks.push({ type, offset: o, length, dataOffset: o + 8 });
    o = end;
    if (type === "IEND") break;
  }
  if (!chunks.length || chunks[0].type !== "IHDR") throw new Error("png: IHDR ist nicht der erste Chunk");
  const last = chunks[chunks.length - 1];
  if (last.type !== "IEND") throw new Error("png: IEND fehlt");
  if (last.offset + 12 !== bytes.length) throw new Error("png: Daten nach IEND");
  return chunks;
}

/**
 * Baut einen vollstaendigen, unkomprimierten iTXt-Chunk (Laenge|Typ|Daten|CRC).
 * @param {string} keyword  PNG-Keyword (siehe isValidPngKeyword)
 * @param {string} text     beliebiger Unicode-Text, wird UTF-8-kodiert
 * @returns {Uint8Array}
 */
export function buildITXtChunk(keyword, text) {
  if (!isValidPngKeyword(keyword)) throw new Error(`png: ungueltiges Keyword ${JSON.stringify(keyword)}`);
  if (typeof text !== "string") throw new TypeError("png: text muss ein String sein");
  if (text.includes("\u0000")) throw new Error("png: iTXt-Text darf kein NUL enthalten");
  const kw = new Uint8Array(keyword.length);
  for (let i = 0; i < keyword.length; i++) kw[i] = keyword.charCodeAt(i);
  const txt = new TextEncoder().encode(text);
  if (txt.length > MAX_ITXT_TEXT_BYTES) throw new Error(`png: Text zu gross (${txt.length} Byte)`);
  // keyword 0 | flag 0 | method 0 | lang "" 0 | translated "" 0 | text
  const dataLen = kw.length + 5 + txt.length;
  const out = new Uint8Array(12 + dataLen);
  writeU32(out, 0, dataLen);
  out.set(TYPE_ITXT, 4);
  let p = 8;
  out.set(kw, p); p += kw.length;
  out[p++] = 0; out[p++] = 0; out[p++] = 0; out[p++] = 0; out[p++] = 0;
  out.set(txt, p);
  writeU32(out, 8 + dataLen, crc32(out.subarray(4, 8 + dataLen)));
  return out;
}

/** Zerlegt die Daten eines iTXt-Chunks. null, wenn die Struktur kaputt ist. */
function decodeITXtData(data) {
  const z1 = data.indexOf(0);
  // Keyword 1..79 Byte; danach muessen Flag + Methode noch im Chunk liegen.
  if (z1 < 1 || z1 > 79 || z1 + 3 > data.length) return null;
  let keyword = "";
  for (let i = 0; i < z1; i++) keyword += String.fromCharCode(data[i]);
  const flag = data[z1 + 1];
  const method = data[z1 + 2];
  const z2 = data.indexOf(0, z1 + 3);
  if (z2 < 0) return null;
  const z3 = data.indexOf(0, z2 + 1);
  if (z3 < 0) return null;
  return { keyword, flag, method, text: data.subarray(z3 + 1) };
}

/**
 * Liest den Text des (ersten) iTXt-Chunks mit diesem Keyword.
 * @param {Uint8Array} bytes  vollstaendiges PNG
 * @param {string} keyword
 * @returns {string|null}  null, wenn kein solcher Chunk existiert
 * @throws bei kaputtem PNG (parsePngChunks) oder einem KOMPRIMIERTEN Chunk mit
 *         diesem Keyword bzw. ungueltigem UTF-8 (fail-closed).
 */
export function readPngITXt(bytes, keyword) {
  const chunks = parsePngChunks(bytes);
  for (const c of chunks) {
    if (c.type !== "iTXt") continue;
    const d = decodeITXtData(bytes.subarray(c.dataOffset, c.dataOffset + c.length));
    if (!d || d.keyword !== keyword) continue;
    if (d.flag !== 0) throw new Error(`png: iTXt "${keyword}" ist komprimiert (nicht unterstuetzt)`);
    if (d.text.length > MAX_ITXT_TEXT_BYTES) throw new Error(`png: iTXt "${keyword}" zu gross`);
    return new TextDecoder("utf-8", { fatal: true }).decode(d.text);
  }
  return null;
}

/**
 * Byte-Variante: entfernt vorhandene iTXt-Chunks mit diesem Keyword und setzt
 * einen neuen direkt vor IEND. Das Ergebnis ist wieder ein gueltiges PNG
 * (parsePngChunks-geprueft). Eingabe wird nicht veraendert.
 * @param {Uint8Array} bytes
 * @param {string} keyword
 * @param {string} text
 * @returns {Uint8Array}
 */
export function insertPngITXt(bytes, keyword, text) {
  const chunks = parsePngChunks(bytes);
  const chunk = buildITXtChunk(keyword, text);
  const keep = [];
  let size = 8;
  for (const c of chunks) {
    if (c.type === "iTXt") {
      const d = decodeITXtData(bytes.subarray(c.dataOffset, c.dataOffset + c.length));
      if (d && d.keyword === keyword) continue;
    }
    keep.push(c);
    size += 12 + c.length;
  }
  size += chunk.length;
  const out = new Uint8Array(size);
  out.set(bytes.subarray(0, 8), 0);
  let p = 8;
  for (const c of keep) {
    if (c.type === "IEND") { out.set(chunk, p); p += chunk.length; }
    out.set(bytes.subarray(c.offset, c.offset + 12 + c.length), p);
    p += 12 + c.length;
  }
  return out;
}

/**
 * Blob-Variante fuer den Klickpfad (SYNCHRON, kein Lesen des Blobs): setzt einen
 * fertigen Chunk vor die letzten 12 Byte. Voraussetzung: das PNG endet exakt mit
 * IEND -- das tun die Canvas-Encoder von Chromium, WebKit und Gecko. Diese
 * Annahme ist durch den e2e-Test (Chromium) und readPngITXt() beim Laden
 * abgesichert: ein Bild, bei dem sie nicht hielt, faellt beim Laden durch die
 * CRC-/Strukturpruefung, statt still falsche Daten zu liefern.
 * @param {Blob} blob   PNG-Blob aus canvas.toBlob
 * @param {Uint8Array} chunk  z.B. aus buildITXtChunk()
 * @returns {Blob}
 */
export function spliceChunkBeforeIend(blob, chunk) {
  if (!blob || typeof blob.slice !== "function" || !(blob.size > 8 + 12)) {
    throw new Error("png: kein gueltiger PNG-Blob");
  }
  const cut = blob.size - IEND_CHUNK.length;
  return new Blob([blob.slice(0, cut), chunk, blob.slice(cut)], { type: blob.type || "image/png" });
}
