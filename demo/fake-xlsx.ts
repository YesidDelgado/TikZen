/** Crea un Excel mínimo, solo para la demostración y las pruebas. Las fechas van como Date. */
import { crc32 } from "node:zlib";

type Value = string | number | Date | null;
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const column = (i: number): string => (i >= 26 ? column(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function zip(files: [string, string][]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name);
    const data = Buffer.from(text);
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x21, 8); // 1980-01-01
    head.writeUInt32LE(crc32(data), 10);
    head.writeUInt32LE(data.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(n.length, 22);
    local.push(Buffer.from("PK\x03\x04", "latin1"), head, n, data);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), head, tail, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

export function fakeXlsx(sheets: Record<string, Value[][]>): Buffer {
  const names = Object.keys(sheets);
  const cell = (v: Value, ref: string) =>
    v === null ? "" : v instanceof Date ? '<c r="' + ref + '" s="1"><v>' + (v.getTime() / 86_400_000 + 25_569) + "</v></c>" : typeof v === "number" ? '<c r="' + ref + '"><v>' + v + "</v></c>" : '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + escape(v) + "</t></is></c>";
  const xml = (body: string) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body;
  const rels = (list: string) => xml('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list + "</Relationships>");
  const main = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  return zip([
    ["[Content_Types].xml", xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="' + main + 'sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="' + main + 'styles+xml"/>' + names.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="' + main + 'worksheet+xml"/>').join("") + "</Types>")],
    ["_rels/.rels", rels('<Relationship Id="rId1" Type="' + REL + '/officeDocument" Target="xl/workbook.xml"/>')],
    ["xl/workbook.xml", xml("<workbook " + NS + ' xmlns:r="' + REL + '"><sheets>' + names.map((n, i) => '<sheet name="' + escape(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join("") + "</sheets></workbook>")],
    ["xl/_rels/workbook.xml.rels", rels(names.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + REL + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join("") + '<Relationship Id="rId99" Type="' + REL + '/styles" Target="styles.xml"/>')],
    ["xl/styles.xml", xml("<styleSheet " + NS + '><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>')],
    ...names.map((n, i): [string, string] => ["xl/worksheets/sheet" + (i + 1) + ".xml", xml("<worksheet " + NS + "><sheetData>" + sheets[n].map((row, y) => '<row r="' + (y + 1) + '">' + row.map((v, x) => cell(v, column(x) + (y + 1))).join("") + "</row>").join("") + "</sheetData></worksheet>")]),
  ]);
}

export const LOG_HEADER = ["Sprint", "Fecha gestión", "Fecha Inicio", "Fecha Fin", "Responsable", "Requerimiento", "AREA", "# Ticket", "Observación", "Estado"];
const day = (s: string) => new Date(s + "T00:00:00Z");
/** Una base de tickets inventada, con las mismas columnas y rarezas de una real. */
export const fakeLog = (): Value[][] => [
  LOG_HEADER,
  [22, day("2026-12-21"), day("2026-12-18"), day("2026-12-21"), "Persona Demo", "Reporte mensual no descarga", "DATOS", "90110", "Se revisaron los registros.\nFalta confirmar.", "EN CURSO"],
  [22, day("2026-12-22"), day("2026-12-18"), day("2026-12-22"), "Persona Demo", "Reporte mensual no descarga", "DATOS", "90110", "Se corrigió el corte de las 6 a. m.", "RESUELTO – POR NOTIFICAR"],
  [null, null, null, null, null, null, null, null, null, null],
  [22, day("2026-12-22"), day("2026-12-22"), day("2026-12-21"), "Persona Demo", "Carga masiva rechazada", "DATOS", 90088, "=revisar formato", "DEVUELTO – EN CURSO"],
  [22, day("2026-12-22"), null, null, "Persona Demo", "Sin número", "DATOS", null, "", "EN CURSO"],
];
