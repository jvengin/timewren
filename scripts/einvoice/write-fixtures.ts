/**
 * Writes every e-invoice fixture as Peppol BIS 3 and OIOUBL 2.1 XML into a
 * directory, for the validators (scripts/einvoice/validate.sh) and for
 * looking at the output by hand.
 *
 *   npx tsx scripts/einvoice/write-fixtures.ts <out-dir>
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES } from "../../src/lib/einvoice/__fixtures__/sources";
import { renderEInvoice } from "../../src/lib/einvoice/render";

const out = process.argv[2];
if (!out) {
  console.error("usage: write-fixtures.ts <out-dir>");
  process.exit(2);
}
for (const format of ["peppol", "oioubl"] as const) {
  mkdirSync(join(out, format), { recursive: true });
  for (const [name, source] of Object.entries(FIXTURES)) {
    const result = renderEInvoice(source, format);
    if (!result.ok) {
      console.error(`${format}/${name}: ${result.issues.join(", ")}`);
      process.exitCode = 1;
      continue;
    }
    writeFileSync(join(out, format, `${name}.xml`), result.xml);
  }
}
