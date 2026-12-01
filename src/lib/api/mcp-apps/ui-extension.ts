// SPDX-FileCopyrightText: 2025-present Mahope
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * MCP Apps (SEP-1865, `io.modelcontextprotocol/ui`, #1357): et værktøj peger
 * på en `ui://`-ressource med HTML, som værten (Claude, ChatGPT, VS Code,
 * Goose) viser i en sandkasse. Værter uden udvidelsen ignorerer `_meta.ui` og
 * viser værktøjets tekstresultat, som derfor altid er med.
 */
export const UI_EXTENSION_ID = "io.modelcontextprotocol/ui";
export const UI_MIME_TYPE = "text/html;profile=mcp-app";

/** Nøglen i 2026-07-28-envelopen (`params._meta`) med klientens capabilities. */
const CLIENT_CAPABILITIES_META_KEY =
  "io.modelcontextprotocol/clientCapabilities";

/** Det serveren annoncerer i `initialize` under `capabilities.extensions`. */
export const UI_SERVER_CAPABILITY = { mimeTypes: [UI_MIME_TYPE] };

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function supportFromCapabilities(caps: unknown): boolean | undefined {
  if (!isObject(caps)) return undefined;
  const ext = isObject(caps.extensions)
    ? caps.extensions[UI_EXTENSION_ID]
    : undefined;
  if (!isObject(ext)) return false;
  // mimeTypes er påkrævet (SEP-1865, "Extension settings"): uden en liste,
  // der nævner vores MIME-type, får klienten ikke HTML-ressourcen.
  const mimes = ext.mimeTypes;
  return Array.isArray(mimes) && mimes.includes(UI_MIME_TYPE);
}

/** Om beskeden (eller en batch) indeholder `initialize`. */
export function isInitializeMessage(message: unknown): boolean {
  const messages = Array.isArray(message) ? message : [message];
  return messages.some((m) => isObject(m) && m.method === "initialize");
}

/**
 * Om klienten bag en JSON-RPC-besked understøtter UI-udvidelsen: `true`/`false`
 * når beskeden siger det (`initialize` eller 2026-07-28-envelopen), ellers
 * `undefined`. Stateless 2025-kald (`tools/list` uden envelope) bærer ingen
 * capabilities; dér er svaret ukendt, og UI-metadata sendes med, fordi værter
 * uden udvidelsen blot ignorerer dem.
 */
export function clientUiSupport(message: unknown): boolean | undefined {
  const messages = Array.isArray(message) ? message : [message];
  for (const m of messages) {
    if (!isObject(m) || !isObject(m.params)) continue;
    const params = m.params;
    if (m.method === "initialize") {
      const support = supportFromCapabilities(params.capabilities);
      if (support !== undefined) return support;
    }
    const meta = isObject(params._meta) ? params._meta : undefined;
    const support = supportFromCapabilities(
      meta?.[CLIENT_CAPABILITIES_META_KEY],
    );
    if (support !== undefined) return support;
  }
  return undefined;
}

/**
 * `_meta` for et værktøj med en app-visning. `ui.resourceUri` er SEP-1865's
 * form; den flade `ui/resourceUri` læses af værter, der fulgte det tidlige
 * udkast.
 */
export function toolUiMeta(resourceUri: string): Record<string, unknown> {
  return {
    ui: { resourceUri, visibility: ["model", "app"] },
    "ui/resourceUri": resourceUri,
  };
}
