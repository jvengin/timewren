/**
 * Fakturaens momsbehandling er fastfrosset (#1359): kladder følger kundens
 * momsbehandling, men en udstedt faktura og dens kreditnota beholder den,
 * de blev udstedt med, så PDF, e-faktura og kreditering aldrig skifter
 * beløb, når kunden senere ændres.
 */

import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  clients,
  companyProfiles,
  invoiceLines,
  invoices,
  invoiceTemplates,
} from "@/lib/db/schema";
import { buildInvoicePdfProps } from "@/lib/invoice-pdf";
import { invoicePdfTotals } from "@/lib/invoices/pdf-totals";
import { type Account, seedAccount, webCaller } from "../ext/__tests__/fixture";

const enabled = process.env.TT_DB_TESTS === "1";

async function seedInvoice(
  acc: Account,
  clientId: string,
  status: "draft" | "sent",
  vatTreatment: string | null = null,
) {
  const [invoice] = await db
    .insert(invoices)
    .values({
      invoiceNumber: `V-${Math.random().toString(36).slice(2, 10)}`,
      clientId,
      userId: acc.userId,
      organizationId: acc.orgId,
      amount: "1000",
      status,
      vatTreatment,
      issueDate: new Date("2026-11-01"),
      dueDate: new Date("2026-11-15"),
    } as never)
    .returning();
  await db.insert(invoiceLines).values({
    invoiceId: invoice.id,
    description: "Rådgivning",
    quantity: "1",
    unitPrice: "1000",
    amount: "1000",
    sortOrder: 0,
  } as never);
  return invoice;
}

async function seedProfile(acc: Account) {
  await db.insert(companyProfiles).values({
    userId: acc.userId,
    organizationId: acc.orgId,
    name: "Momsfirma ApS",
    email: "faktura@momsfirma.test",
    vatRegistered: true,
  } as never);
}

async function totalOf(acc: Account, invoiceId: string) {
  const data = await buildInvoicePdfProps({
    invoiceId,
    userId: acc.userId,
    orgId: acc.orgId,
  });
  if (!data) throw new Error("faktura ikke fundet");
  return invoicePdfTotals(data.pdfProps).total;
}

describe.skipIf(!enabled)("fakturaens fastfrosne momsbehandling", () => {
  it("kunden skifter til omvendt betalingspligt: kladden følger, den udstedte faktura og kreditnotaen gør ikke", async () => {
    const acc = await seedAccount();
    await seedProfile(acc);
    const [client] = await db
      .insert(clients)
      .values({
        userId: acc.userId,
        organizationId: acc.orgId,
        name: "Skiftekunde GmbH",
      } as never)
      .returning();
    const issued = await seedInvoice(acc, client.id, "sent");
    const draft = await seedInvoice(acc, client.id, "draft");
    expect(await totalOf(acc, issued.id)).toBe(1250);

    const caller = webCaller(acc);
    await caller.clients.update({
      id: client.id,
      data: { name: "Skiftekunde GmbH", vatTreatment: "reverse_charge" },
    });

    const rows = await db
      .select({ id: invoices.id, vatTreatment: invoices.vatTreatment })
      .from(invoices)
      .where(eq(invoices.clientId, client.id));
    const byId = new Map(rows.map((r) => [r.id, r.vatTreatment]));
    expect(byId.get(draft.id)).toBe("reverse_charge");
    expect(byId.get(issued.id)).toBeNull();
    // Den udstedte faktura viser stadig 1.250 kr., kladden 1.000 kr.
    expect(await totalOf(acc, issued.id)).toBe(1250);
    expect(await totalOf(acc, draft.id)).toBe(1000);

    // Kreditnotaen krediterer originalens 1.250 kr., ikke kundens nye 0 %.
    const credit = await caller.invoices.createCreditNote({
      invoiceId: issued.id,
    });
    const cn = await db.query.invoices.findFirst({
      where: eq(invoices.id, credit.id),
    });
    expect(cn?.vatTreatment).toBeNull();
    expect(await totalOf(acc, credit.id)).toBe(-1250);
  });

  it("en ny faktura får kundens momsbehandling med fra start", async () => {
    const acc = await seedAccount();
    await seedProfile(acc);
    const [client] = await db
      .insert(clients)
      .values({
        userId: acc.userId,
        organizationId: acc.orgId,
        name: "Eksportkunde Inc.",
        vatTreatment: "export",
      } as never)
      .returning();
    const created = await webCaller(acc).invoices.create({
      clientId: client.id,
      amount: "500",
      issueDate: "2026-11-02",
    } as never);
    const row = await db.query.invoices.findFirst({
      where: eq(invoices.id, (created as { id: string }).id),
    });
    expect(row?.vatTreatment).toBe("export");
  });

  it("kladden følger kunden, også når kundens forrige værdi blev læst forældet", async () => {
    // Det, et samtidigt kald efterlod før rettelsen: kunden står med
    // standardmoms, kladden med omvendt betalingspligt. Et nyt kald med
    // standardmoms skal rette kladden, ikke springe den over, fordi kunden
    // "allerede" havde standardmoms.
    const acc = await seedAccount();
    await seedProfile(acc);
    const [client] = await db
      .insert(clients)
      .values({
        userId: acc.userId,
        organizationId: acc.orgId,
        name: "Kapløbskunde ApS",
      } as never)
      .returning();
    const draft = await seedInvoice(acc, client.id, "draft", "reverse_charge");

    await webCaller(acc).clients.update({
      id: client.id,
      data: { name: "Kapløbskunde ApS", vatTreatment: "standard" },
    });

    const row = await db.query.invoices.findFirst({
      where: eq(invoices.id, draft.id),
    });
    expect(row?.vatTreatment).toBeNull();
    expect(await totalOf(acc, draft.id)).toBe(1250);
  });

  it("samtidige kundeopdateringer efterlader kladden med kundens endelige behandling", async () => {
    const acc = await seedAccount();
    await seedProfile(acc);
    const [client] = await db
      .insert(clients)
      .values({
        userId: acc.userId,
        organizationId: acc.orgId,
        name: "Samtidig GmbH",
      } as never)
      .returning();
    const draft = await seedInvoice(acc, client.id, "draft");
    const caller = webCaller(acc);
    const update = (vatTreatment: "standard" | "reverse_charge") =>
      caller.clients.update({
        id: client.id,
        data: { name: "Samtidig GmbH", vatTreatment },
      });

    for (let round = 0; round < 10; round++) {
      await Promise.all([
        update("reverse_charge"),
        update("standard"),
        update("reverse_charge"),
      ]);
      const [c, d] = await Promise.all([
        db.query.clients.findFirst({ where: eq(clients.id, client.id) }),
        db.query.invoices.findFirst({ where: eq(invoices.id, draft.id) }),
      ]);
      expect(d?.vatTreatment ?? null).toBe(c?.vatTreatment ?? null);
    }
  });

  it("kreditnotaen arver fakturaens skabelon og dermed dens momssats", async () => {
    const acc = await seedAccount();
    await seedProfile(acc);
    // Standardskabelonen har 25 %, fakturaen bruger en 0 %-skabelon.
    await db.insert(invoiceTemplates).values({
      userId: acc.userId,
      organizationId: acc.orgId,
      name: "Standard",
      vatRate: "25.00",
      isDefault: true,
    } as never);
    const [zero] = await db
      .insert(invoiceTemplates)
      .values({
        userId: acc.userId,
        organizationId: acc.orgId,
        name: "Momsfri",
        vatRate: "0.00",
        isDefault: false,
      } as never)
      .returning();
    const [client] = await db
      .insert(clients)
      .values({
        userId: acc.userId,
        organizationId: acc.orgId,
        name: "Skabelonkunde ApS",
      } as never)
      .returning();
    const issued = await seedInvoice(acc, client.id, "sent");
    await db
      .update(invoices)
      .set({ templateId: zero.id })
      .where(eq(invoices.id, issued.id));
    expect(await totalOf(acc, issued.id)).toBe(1000);

    const credit = await webCaller(acc).invoices.createCreditNote({
      invoiceId: issued.id,
    });
    const cn = await db.query.invoices.findFirst({
      where: eq(invoices.id, credit.id),
    });
    expect(cn?.templateId).toBe(zero.id);
    expect(await totalOf(acc, credit.id)).toBe(-1000);
  });

  it("en importeret faktura får kundens momsbehandling som en oprettet", async () => {
    const acc = await seedAccount();
    await seedProfile(acc);
    const [client] = await db
      .insert(clients)
      .values({
        userId: acc.userId,
        organizationId: acc.orgId,
        name: "Importkunde GmbH",
        vatTreatment: "reverse_charge",
      } as never)
      .returning();
    const result = await webCaller(acc).dataExport.bulkImportInvoices({
      entries: [
        {
          invoiceNumber: "IMP-1",
          clientName: "Importkunde GmbH",
          amount: "1000",
          issueDate: "2026-11-03",
        },
      ],
      skipDuplicates: true,
    });
    expect(result).toMatchObject({ imported: 1, errors: [] });
    const row = await db.query.invoices.findFirst({
      where: eq(invoices.clientId, client.id),
    });
    expect(row?.vatTreatment).toBe("reverse_charge");
    // 1.000 kr. uden moms, ikke 1.250 kr. med skabelonens 25 %.
    expect(await totalOf(acc, row?.id as string)).toBe(1000);
  });
});
