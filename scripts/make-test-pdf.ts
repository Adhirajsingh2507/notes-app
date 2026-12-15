// Writes a small valid PDF with N pages: tsx scripts/make-test-pdf.ts out.pdf 15
import { writeFileSync } from "node:fs";

const [out = "test.pdf", n = "15"] = process.argv.slice(2);
const pages = Number(n);
const objs: string[] = [];
objs.push("<< /Type /Catalog /Pages 2 0 R >>");
objs.push(`<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages} >>`);
objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
for (let i = 0; i < pages; i++) {
  const text = `BT /F1 48 Tf 60 400 Td (Slide ${i + 1}) Tj ET`;
  objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
  objs.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
}
let pdf = "%PDF-1.4\n";
const offsets: number[] = [];
objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
const xref = pdf.length;
pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
writeFileSync(out, pdf, "latin1");
console.log(`${out}: ${pages} pages, ${pdf.length} bytes`);
