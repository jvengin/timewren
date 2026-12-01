/**
 * Queries, hvis input kan blive for stort til en URL, og som klienten derfor
 * sender som POST (httpLink med methodOverride; serveren tillader det med
 * allowMethodOverride). Node afviser request-linjer over 16 kB med 431, og
 * en batch-GET lægger hele inputtet i query-strengen.
 *
 * - autopilot.suggestDay: aktivitetsblokke fra en importeret browserhistorik
 *   (op til 500 blokke, #1355).
 */
export const POST_QUERY_PATHS: ReadonlySet<string> = new Set([
  "autopilot.suggestDay",
]);

export function sendsQueryAsPost(op: { type: string; path: string }): boolean {
  return op.type === "query" && POST_QUERY_PATHS.has(op.path);
}
