// SPDX-FileCopyrightText: 2025-present Mahope
// SPDX-License-Identifier: AGPL-3.0-only
import { PREPAID_LOW_BALANCE_THRESHOLD } from "@/lib/config";
import {
  type PrepaidBalanceLevel,
  prepaidBalanceLevel,
} from "@/lib/prepaid/balance";
import { isPrepaidExpired, prepaidExpiryDateStr } from "@/lib/prepaid/expiry";

/** Et klippekort, som prepaid.list returnerer det (kun de felter vi læser). */
export interface KlippekortInput {
  id: string;
  name?: string | null;
  clientId?: string | null;
  client?: { name?: string | null } | null;
  totalHours: string | number | null;
  usedHours?: string | number | null;
  remainingHours?: string | number | null;
  expiryDate?: string | Date | null;
  isActive?: boolean | null;
}

export interface KlippekortCard {
  id: string;
  name: string;
  clientId: string | null;
  clientName: string | null;
  totalHours: number;
  usedHours: number;
  remainingHours: number;
  /** Resterende timer i procent af totalen, 0-100. */
  percentRemaining: number;
  /** Samme regel som resten af appen (src/lib/prepaid/balance.ts). */
  level: PrepaidBalanceLevel;
  expiryDate: string | null;
  isExpired: boolean;
  isActive: boolean;
}

export interface KlippekortStatus {
  cards: KlippekortCard[];
  lowThresholdPercent: number;
  attentionCount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
const SEVERITY: Record<PrepaidBalanceLevel, number> = {
  critical: 0,
  low: 1,
  ok: 2,
};

export function buildKlippekortStatus(
  packages: KlippekortInput[],
  now: Date = new Date(),
): KlippekortStatus {
  const cards = packages.map((p): KlippekortCard => {
    const total = num(p.totalHours);
    const remaining =
      p.remainingHours === undefined || p.remainingHours === null
        ? total - num(p.usedHours)
        : num(p.remainingHours);
    const expiryDate = prepaidExpiryDateStr(p.expiryDate);
    return {
      id: p.id,
      name: p.name ?? "",
      clientId: p.clientId ?? null,
      clientName: p.client?.name ?? null,
      totalHours: round2(total),
      usedHours: round2(num(p.usedHours)),
      remainingHours: round2(remaining),
      percentRemaining:
        total > 0
          ? Math.max(0, Math.min(100, Math.round((remaining / total) * 100)))
          : 0,
      level: prepaidBalanceLevel(remaining, total),
      expiryDate,
      isExpired: isPrepaidExpired(p.expiryDate, now),
      isActive: p.isActive !== false,
    };
  });
  // Mest presserende først: kritisk, lav, udløbet (selv med timer tilbage),
  // så resten.
  const rank = (c: KlippekortCard) =>
    c.level === "ok" ? (c.isExpired ? 2 : 3) : SEVERITY[c.level];
  cards.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      a.percentRemaining - b.percentRemaining ||
      a.name.localeCompare(b.name),
  );
  return {
    cards,
    lowThresholdPercent: Math.round(PREPAID_LOW_BALANCE_THRESHOLD * 100),
    attentionCount: cards.filter((c) => c.level !== "ok" || c.isExpired).length,
  };
}

/** Tekstresultatet til værter uden MCP Apps: én linje pr. klippekort. */
export function klippekortSummary(status: KlippekortStatus): string {
  if (status.cards.length === 0) return "No prepaid packages (klippekort).";
  const lines = status.cards.map(
    (c) =>
      `${c.clientName ?? "-"} / ${c.name}: ${c.remainingHours.toFixed(2)} of ${c.totalHours.toFixed(2)} h left (${c.percentRemaining}%, ${c.level}${c.isExpired ? ", expired" : c.expiryDate ? `, expires ${c.expiryDate}` : ""})`,
  );
  lines.unshift(
    `${status.cards.length} klippekort, ${status.attentionCount} need attention (low means at or below ${status.lowThresholdPercent}% left).`,
  );
  lines.push(
    "To bill a client's remaining hours, preview with invoice_from_time_entries (dryRun: true) and confirm with the user first.",
  );
  return lines.join("\n");
}
