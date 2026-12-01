// GENERERET af scripts/i18n/build-loader.mjs. Ret ikke i hånden: kør `npm run i18n:build`.
import da from "../messages/da/mcpApps.json";
import en from "../messages/en/mcpApps.json";
import de from "../messages/de/mcpApps.json";
import es from "../messages/es/mcpApps.json";

import type { Locale } from "../config";

const catalogs: Partial<Record<Locale, Record<string, unknown>>> = {
  "da": da,
  "en": en,
  "de": de,
  "es": es,
};

export default catalogs;
