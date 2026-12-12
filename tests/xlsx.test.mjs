import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import "../site/xlsx.js";
const X = globalThis.XlsxLite;

// minimal zip writer (deflate) to build test workbooks
export function zip(files) {
  const parts = [], central = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const nb = Buffer.from(name), raw = Buffer.from(text), def = zlib.deflateRawSync(raw), crc = zlib.crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(def.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
    parts.push(lh, nb, def);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(def.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, nb);
    off += 30 + nb.length + def.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
export function sampleXlsx() {
  return zip({
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": '<workbook><sheets><sheet name="Attendees" sheetId="1" r:id="rId1"/><sheet name="Other" sheetId="2" r:id="rId2"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x/worksheet" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
    "xl/sharedStrings.xml": '<sst><si><t>Name</t></si><si><t>Mobile</t></si><si><t>Email ID</t></si><si><t>Raju &amp; Co</t></si><si><r><t>Lak</t></r><r><t>shmi</t></r></si><si><t>Raju@Shop.in</t></si><si><t>not-an-email</t></si><si><t>lakshmi@gmail.com</t></si></sst>',
    "xl/worksheets/sheet1.xml":
      '<worksheet><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>9876543210</v></c><c r="C2" t="s"><v>5</v></c></row>' +
      '<row r="3"><c r="A3" t="s"><v>4</v></c><c r="C3" t="s"><v>7</v></c></row>' +
      '<row r="4"><c r="A4" t="inlineStr"><is><t>Ravi</t></is></c><c r="C4" t="s"><v>6</v></c></row>' +
      '<row r="5"><c r="A5"/><c r="C5" t="s"><v>5</v></c></row>' +
      '</sheetData></worksheet>',
    "xl/worksheets/sheet2.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>x@y.in</t></is></c></row></sheetData></worksheet>',
  });
}

test("reads xlsx: sheets, shared strings, rich text, entities, sparse cells", async () => {
  const sheets = await X.readFile(new File([sampleXlsx()], "attendees.xlsx"));
  assert.deepEqual(sheets.map((s) => s.name), ["Attendees", "Other"]);
  const r = sheets[0].rows;
  assert.deepEqual(r[0], ["Name", "Mobile", "Email ID"]);
  assert.deepEqual(r[1], ["Raju & Co", "9876543210", "Raju@Shop.in"]);
  assert.equal(r[2][0], "Lakshmi");
  assert.equal(sheets[1].rows[0][0], "x@y.in");
});

test("detects email column and extracts unique valid emails", async () => {
  const rows = (await X.readFile(new File([sampleXlsx()], "a.xlsx")))[0].rows;
  assert.equal(X.detectEmailColumn(rows), 2);
  const out = X.extractEmails(rows, 2, true);
  assert.deepEqual(out.valid, ["raju@shop.in", "lakshmi@gmail.com"]);
  assert.equal(out.invalid, 1);
  assert.equal(out.duplicates, 1);
});

test("csv with quotes, semicolons and BOM", async () => {
  const csv = '﻿Name;Email\n"Rao, K";rao@x.in\nSita;sita@y.in\n';
  const rows = (await X.readFile(new File([csv], "l.csv")))[0].rows;
  assert.deepEqual(rows, [["Name", "Email"], ["Rao, K", "rao@x.in"], ["Sita", "sita@y.in"]]);
  assert.equal(X.detectEmailColumn(rows), 1);
});

test("rejects bad files", async () => {
  await assert.rejects(() => X.readFile(new File([Buffer.from("hello")], "a.xlsx")), /not_xlsx/);
  await assert.rejects(() => X.readFile(new File(["x"], "a.xls")), /xls/);
  await assert.rejects(() => X.readFile(new File(["x"], "a.pdf")), /unsupported/);
});
