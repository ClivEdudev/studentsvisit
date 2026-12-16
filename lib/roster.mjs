// Builds the institute's official rental-students roster as a real .xlsx file, with a
// QR code image in the last column (the student's location). Pure Web APIs only, so it
// runs unchanged in a Cloudflare Worker: a tiny PNG encoder (QR matrix -> grayscale PNG,
// deflated with CompressionStream) and a store-only ZIP writer assemble the workbook by
// hand — no third-party spreadsheet or image libraries.
import qrcode from "./qrcode.mjs";

const enc = new TextEncoder();

// ---------------------------------------------------------------- byte helpers
function concat(arrs) {
  let len = 0;
  for (const a of arrs) len += a.length;
  const out = new Uint8Array(len);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
const u16le = (n) => new Uint8Array([n & 255, (n >>> 8) & 255]);
const u32le = (n) => new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
const u32be = (n) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

// ---------------------------------------------------------------- CRC-32 (PNG + ZIP)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------- zlib deflate (for PNG IDAT)
async function zlibDeflate(bytes) {
  const cs = new CompressionStream("deflate"); // "deflate" = zlib-wrapped (what PNG needs)
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const chunks = [];
  const reader = cs.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return concat(chunks);
}

// ---------------------------------------------------------------- PNG from a QR matrix
function pngChunk(type, data) {
  const body = concat([enc.encode(type), data]);
  return concat([u32be(data.length), body, u32be(crc32(body))]);
}
async function qrPng(text, scale = 4, quiet = 4) {
  const qr = qrcode(0, "M"); // type 0 = auto-size, error-correction M
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const size = (n + quiet * 2) * scale;
  const stride = size + 1; // one filter byte per scanline
  const raw = new Uint8Array(stride * size);
  for (let y = 0; y < size; y++) {
    const o = y * stride;
    raw[o] = 0; // filter: none
    const my = Math.floor(y / scale) - quiet;
    for (let x = 0; x < size; x++) {
      const mx = Math.floor(x / scale) - quiet;
      const dark = mx >= 0 && mx < n && my >= 0 && my < n && qr.isDark(my, mx);
      raw[o + 1 + x] = dark ? 0 : 255; // 8-bit grayscale
    }
  }
  const idat = await zlibDeflate(raw);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = concat([u32be(size), u32be(size), new Uint8Array([8, 0, 0, 0, 0])]); // depth 8, grayscale
  return concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", new Uint8Array(0))]);
}

// ---------------------------------------------------------------- store-only ZIP
function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;
    const local = concat([
      u32le(0x04034b50), u16le(20), u16le(0), u16le(0), u16le(0), u16le(0),
      u32le(crc), u32le(size), u32le(size), u16le(name.length), u16le(0), name,
    ]);
    parts.push(local, f.data);
    central.push(concat([
      u32le(0x02014b50), u16le(20), u16le(20), u16le(0), u16le(0), u16le(0), u16le(0),
      u32le(crc), u32le(size), u32le(size), u16le(name.length), u16le(0), u16le(0),
      u16le(0), u16le(0), u32le(0), u32le(offset), name,
    ]));
    offset += local.length + f.data.length;
  }
  const cd = concat(central);
  const eocd = concat([
    u32le(0x06054b50), u16le(0), u16le(0), u16le(files.length), u16le(files.length),
    u32le(cd.length), u32le(offset), u16le(0),
  ]);
  return concat([...parts, cd, eocd]);
}

// ---------------------------------------------------------------- XML helpers
const xml = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const COLS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const colLetter = (i) => (i < 26 ? COLS[i] : COLS[Math.floor(i / 26) - 1] + COLS[i % 26]);

function cellStr(ref, style, text) {
  if (text === "" || text == null) return `<c r="${ref}" s="${style}"/>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`;
}
function cellNum(ref, style, n) { return `<c r="${ref}" s="${style}"><v>${n}</v></c>`; }

// ---------------------------------------------------------------- the roster workbook
// opts: { title, headers:[13], widths:[13], rows:[{num, text:[11 for B..L], qr:url}], footer:[{label,value}], sheetName }
export async function buildRosterXlsx(opts) {
  const headers = opts.headers;
  const ncol = headers.length; // 13
  const lastCol = colLetter(ncol - 1); // "M"
  const rows = opts.rows || [];
  const footer = opts.footer || [];

  // rows: 1 title, 2 header, 3..(2+N) data
  const dataStart = 3;
  const dataEnd = 2 + rows.length;
  const gap = dataEnd + 1;
  const footerStart = dataEnd + 2;

  // --- QR images ---
  const media = [];
  const drawings = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r.qr) continue;
    const k = media.length + 1;
    const png = await qrPng(r.qr);
    media.push({ name: `xl/media/image${k}.png`, data: png });
    const row0 = dataStart - 1 + i; // 0-based Excel row of this data row
    const sz = 1000125; // ~105px in EMU (px*9525)
    drawings.push(
      `<xdr:oneCellAnchor>` +
        `<xdr:from><xdr:col>${ncol - 1}</xdr:col><xdr:colOff>28575</xdr:colOff><xdr:row>${row0}</xdr:row><xdr:rowOff>28575</xdr:rowOff></xdr:from>` +
        `<xdr:ext cx="${sz}" cy="${sz}"/>` +
        `<xdr:pic>` +
          `<xdr:nvPicPr><xdr:cNvPr id="${k}" name="qr${k}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
          `<xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId${k}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
          `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${sz}" cy="${sz}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>` +
        `</xdr:pic>` +
        `<xdr:clientData/>` +
      `</xdr:oneCellAnchor>`
    );
  }
  const hasDrawing = media.length > 0;

  // --- sheet rows XML ---
  const out = [];
  // title row
  out.push(`<row r="1" ht="40" customHeight="1">${cellStr("A1", 1, opts.title)}` +
    Array.from({ length: ncol - 1 }, (_, i) => `<c r="${colLetter(i + 1)}1" s="1"/>`).join("") + `</row>`);
  // header row
  out.push(`<row r="2" ht="60" customHeight="1">` +
    headers.map((h, i) => cellStr(`${colLetter(i)}2`, 2, h)).join("") + `</row>`);
  // data rows
  rows.forEach((r, i) => {
    const R = dataStart + i;
    const cells = [cellNum(`A${R}`, 4, r.num)];
    for (let c = 0; c < ncol - 2; c++) cells.push(cellStr(`${colLetter(c + 1)}${R}`, 3, r.text[c] || "")); // B..L
    cells.push(cellStr(`${lastCol}${R}`, 3, "")); // M: bordered, image floats over it
    out.push(`<row r="${R}" ht="85" customHeight="1">${cells.join("")}</row>`);
  });
  // footer signatures
  footer.forEach((f, i) => {
    const R = footerStart + i * 2;
    out.push(`<row r="${R}" ht="30" customHeight="1">${cellStr(`B${R}`, 5, f.label)}${cellStr(`I${R}`, 5, f.value)}</row>`);
  });

  // merges: title across all columns, plus each footer label (B:D) and value (I:J)
  const merges = [`<mergeCell ref="A1:${lastCol}1"/>`];
  footer.forEach((f, i) => {
    const R = footerStart + i * 2;
    merges.push(`<mergeCell ref="B${R}:D${R}"/>`, `<mergeCell ref="I${R}:J${R}"/>`);
  });

  const cols = (opts.widths || []).map((w, i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");

  const sheet =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<dimension ref="A1:${lastCol}${Math.max(footerStart + footer.length * 2, dataEnd)}"/>` +
    `<sheetViews><sheetView workbookViewId="0" rightToLeft="0"><pane/></sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    (cols ? `<cols>${cols}</cols>` : "") +
    `<sheetData>${out.join("")}</sheetData>` +
    `<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>` +
    (hasDrawing ? `<drawing r:id="rId1"/>` : "") +
    `</worksheet>`;

  // --- fixed parts ---
  const R = "http://schemas.openxmlformats.org/package/2006/relationships";
  const DOC = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Default Extension="png" ContentType="image/png"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    (hasDrawing ? `<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>` : "") +
    `</Types>`;
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="${R}"><Relationship Id="rId1" Type="${DOC}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${DOC}">` +
    `<sheets><sheet name="${xml(opts.sheetName || "RO'YXAT")}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="${R}">` +
    `<Relationship Id="rId1" Type="${DOC}/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="${DOC}/styles" Target="styles.xml"/>` +
    `</Relationships>`;
  const styles =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="3">` +
      `<font><sz val="9"/><name val="Times New Roman"/></font>` +
      `<font><b/><sz val="9"/><name val="Times New Roman"/></font>` +
      `<font><b/><sz val="11"/><name val="Times New Roman"/></font>` +
    `</fonts>` +
    `<fills count="3">` +
      `<fill><patternFill patternType="none"/></fill>` +
      `<fill><patternFill patternType="gray125"/></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FFEFEFEF"/><bgColor indexed="64"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="2">` +
      `<border><left/><right/><top/><bottom/><diagonal/></border>` +
      `<border><left style="thin"><color indexed="64"/></left><right style="thin"><color indexed="64"/></right><top style="thin"><color indexed="64"/></top><bottom style="thin"><color indexed="64"/></bottom><diagonal/></border>` +
    `</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="6">` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
      `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
      `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
      `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>` +
    `</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`;

  const files = [
    { name: "[Content_Types].xml", data: enc.encode(contentTypes) },
    { name: "_rels/.rels", data: enc.encode(rootRels) },
    { name: "xl/workbook.xml", data: enc.encode(workbook) },
    { name: "xl/_rels/workbook.xml.rels", data: enc.encode(workbookRels) },
    { name: "xl/styles.xml", data: enc.encode(styles) },
    { name: "xl/worksheets/sheet1.xml", data: enc.encode(sheet) },
  ];
  if (hasDrawing) {
    const drawingXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
      drawings.join("") + `</xdr:wsDr>`;
    const sheetRels =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="${R}"><Relationship Id="rId1" Type="${DOC}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`;
    const drawingRels =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="${R}">` +
      media.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${DOC}/image" Target="../media/image${i + 1}.png"/>`).join("") +
      `</Relationships>`;
    files.push(
      { name: "xl/worksheets/_rels/sheet1.xml.rels", data: enc.encode(sheetRels) },
      { name: "xl/drawings/drawing1.xml", data: enc.encode(drawingXml) },
      { name: "xl/drawings/_rels/drawing1.xml.rels", data: enc.encode(drawingRels) },
      ...media,
    );
  }
  return zip(files);
}
