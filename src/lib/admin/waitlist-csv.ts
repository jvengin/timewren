import { escapeCsv } from "@/lib/utils/spreadsheet";

/**
 * The desktop waitlist as CSV. Every cell goes through the shared escaping,
 * so commas and quotes stay inside their cell and a value starting with
 * `=`, `+`, `-` or `@` cannot run as a spreadsheet formula (#1389, #1120).
 */
export function buildWaitlistCsv(
  entries: { email: string; createdAt: Date }[],
): string {
  const cell = (value: string) => escapeCsv(value, { delimiter: "," });
  const header = ["email", "tilmeldt"].map(cell).join(",");
  const rows = entries.map((e) =>
    [e.email, e.createdAt.toISOString().split("T")[0]].map(cell).join(","),
  );
  return [header, ...rows].join("\n");
}
