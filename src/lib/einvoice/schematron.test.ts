/**
 * Runs the generated XML through the official validators (#1359):
 * Peppol BIS Billing 3.0 (UBL 2.1 XSD, CEN EN16931 and PEPPOL-EN16931
 * schematrons) and OIOUBL 2.1 (UBL 2.1 XSD and Erhvervsstyrelsen's
 * schematron). Needs Java and network for the first download, so it only
 * runs with EINVOICE_VALIDATE=1 (the e-invoice CI job sets it):
 *
 *   EINVOICE_VALIDATE=1 npx vitest run src/lib/einvoice/schematron.test.ts
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { FIXTURES } from "./__fixtures__/sources";
import { type EInvoiceFormat, renderEInvoice } from "./render";

const enabled = process.env.EINVOICE_VALIDATE === "1";
const script = resolve(__dirname, "../../../scripts/einvoice/validate.sh");

interface Report {
  file: string;
  valid: boolean;
  errors: { rule: string; text: string }[];
  warnings: { rule: string; text: string }[];
}

function validate(format: EInvoiceFormat, files: string[]): Report[] {
  let out: string;
  try {
    out = execFileSync(script, [format, ...files], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (error) {
    // Exit 1 = some file has errors; the JSON is still on stdout.
    const e = error as { status?: number; stdout?: string; stderr?: string };
    if (e.status !== 1 || !e.stdout) {
      throw new Error(`validator failed: ${e.stderr ?? String(error)}`);
    }
    out = e.stdout;
  }
  return out
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Report);
}

describe.runIf(enabled)("official e-invoice validators", () => {
  const dir = mkdtempSync(join(tmpdir(), "einvoice-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function write(format: EInvoiceFormat): string[] {
    return Object.entries(FIXTURES).map(([name, source]) => {
      const result = renderEInvoice(source, format);
      if (!result.ok) throw new Error(`${name}: ${result.issues.join(", ")}`);
      const file = join(dir, `${format}-${name}.xml`);
      writeFileSync(file, result.xml);
      return file;
    });
  }

  for (const format of ["peppol", "oioubl"] as const) {
    it(`every fixture is valid ${format} without warnings`, () => {
      const reports = validate(format, write(format));
      expect(reports).toHaveLength(Object.keys(FIXTURES).length);
      for (const report of reports) {
        expect({ file: report.file, errors: report.errors }).toEqual({
          file: report.file,
          errors: [],
        });
        // NO-R-002 (warning) asks AS companies to state "Foretaksregisteret";
        // a sole trader must not, and the company details do not say which.
        const warnings = report.warnings.filter(
          (w) =>
            !(
              w.rule === "NO-R-002" && report.file.endsWith("seller-norway.xml")
            ),
        );
        expect(warnings).toEqual([]);
      }
    }, 180_000);

    it(`the ${format} validator rejects a wrong VAT amount`, () => {
      // Proves the gate can fail: the same document with 1.00 too much VAT.
      const result = renderEInvoice(FIXTURES["dk-standard-klippekort"], format);
      if (!result.ok) throw new Error(result.issues.join(", "));
      const tampered = result.xml.replaceAll(
        '<cbc:TaxAmount currencyID="DKK">3374.38</cbc:TaxAmount>',
        '<cbc:TaxAmount currencyID="DKK">3375.38</cbc:TaxAmount>',
      );
      expect(tampered).not.toBe(result.xml);
      const file = join(dir, `${format}-tampered.xml`);
      writeFileSync(file, tampered);
      const [report] = validate(format, [file]);
      expect(report.valid).toBe(false);
      expect(report.errors.length).toBeGreaterThan(0);
    }, 180_000);
  }
});
