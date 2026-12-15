// Prints encoded page sizes for synthetic pages. Real numbers come from the tablet harness.
import { encodePage } from "../src/core/ink";
import { syntheticPage } from "../src/core/synth";

const rows: [string, number, number][] = [
  ["light page", 300, 100],
  ["dense page (test case)", 1000, 150],
  ["very dense page", 2000, 200],
];
for (const [name, strokes, pts] of rows) {
  const page = syntheticPage(strokes, pts);
  const raw = strokes * pts;
  for (const tol of [0, 0.5, 1]) {
    const bytes = encodePage(page, { tolerance: tol })!;
    console.log(`${name.padEnd(24)} tol=${tol}  raw pts=${raw}  ${(bytes.length / 1024).toFixed(1)} KB`);
  }
}
