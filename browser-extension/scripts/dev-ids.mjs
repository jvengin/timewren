/**
 * Udviklings-id'et til "TimeTrack Ny fane" (companion-newtab/). Det er id'et,
 * som den offentlige udviklingsnøgle i `companion-newtab/manifest.json` giver
 * (`extensionIdFromKey`), så udvidelsen får samme id, når den indlæses uden for
 * butikken. Butikken giver udvidelsen sit eget id.
 *
 * Det må aldrig stå i det, der udgives: hverken i TimeTrack-udvidelsens
 * `manifest.json` (`web_accessible_resources`) eller andre steder i buildet.
 * `scripts/check-release-ids.mjs` (kørt af extension-publish.yml før upload) og
 * `npm run test:build` fejler, hvis det gør. Id'et står kun her.
 */
export const DEV_COMPANION_ID = "fgegkfcojcemgpbjonebejcjmnopagcf";
