/**
 * A minimal XML writer for the e-invoice documents (#1359). Elements are
 * plain objects, so the generators read like the documents they produce;
 * `null`, `undefined` and `false` children are dropped, so optional
 * elements can be written inline (`cond && el(...)`).
 *
 * Text and attribute values are always escaped. Characters XML 1.0 forbids
 * (control characters other than tab, newline and carriage return) are
 * removed, because a single one makes the whole invoice unreadable.
 */

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: (XmlElement | string)[];
}

type Child = XmlElement | string | number | null | undefined | false;

export function el(
  name: string,
  attrs?: Record<string, string | null | undefined> | null,
  ...children: Child[]
): XmlElement {
  const cleanAttrs: Record<string, string> = {};
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value !== null && value !== undefined) cleanAttrs[key] = value;
  }
  const cleanChildren: (XmlElement | string)[] = [];
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    cleanChildren.push(typeof child === "number" ? String(child) : child);
  }
  return { name, attrs: cleanAttrs, children: cleanChildren };
}

/** An element with text content, or nothing when the value is empty. */
export function text(
  name: string,
  value: string | number | null | undefined,
  attrs?: Record<string, string | null | undefined>,
): XmlElement | null {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  if (str === "") return null;
  return el(name, attrs, str);
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export function escapeXml(value: string): string {
  return value
    .replace(FORBIDDEN, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function write(node: XmlElement, depth: number, out: string[]): void {
  const pad = "  ".repeat(depth);
  const attrs = Object.entries(node.attrs)
    .map(([k, v]) => ` ${k}="${escapeXml(v)}"`)
    .join("");
  if (node.children.length === 0) {
    out.push(`${pad}<${node.name}${attrs}/>`);
    return;
  }
  if (node.children.every((c) => typeof c === "string")) {
    const body = (node.children as string[]).map(escapeXml).join("");
    out.push(`${pad}<${node.name}${attrs}>${body}</${node.name}>`);
    return;
  }
  out.push(`${pad}<${node.name}${attrs}>`);
  for (const child of node.children) {
    if (typeof child === "string") out.push(`${pad}  ${escapeXml(child)}`);
    else write(child, depth + 1, out);
  }
  out.push(`${pad}</${node.name}>`);
}

export function serializeXml(root: XmlElement): string {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>'];
  write(root, 0, out);
  return `${out.join("\n")}\n`;
}
