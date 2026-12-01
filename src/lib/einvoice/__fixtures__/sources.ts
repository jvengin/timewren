/**
 * Invoice sources covering the cases the e-invoice must get right (#1359):
 * time lines, a klippekort line, 25 % VAT, reverse charge, export, a seller
 * without VAT registration, a credit note and lines whose two-decimal
 * figures do not multiply exactly. Used by the unit tests and by the
 * schematron test that runs the official validators. All names, numbers
 * and addresses are invented.
 */

import type { EInvoiceSource } from "../model";

const seller: NonNullable<EInvoiceSource["seller"]> = {
  name: "Testfirma ApS",
  cvrNumber: "12345674",
  vatNumber: null,
  vatRegistered: true,
  email: "faktura@example.dk",
  phone: "+45 12 34 56 78",
  address: "Eksempelvej 1",
  postalCode: "8000",
  city: "Aarhus C",
  country: "Danmark",
  bankRegNr: "1234",
  bankAccountNr: "0001234567",
};

const danishClient: EInvoiceSource["client"] = {
  name: "Kontakt Person",
  company: "Kunde A/S",
  email: "bogholderi@example.com",
  address: "Kundegade 10",
  city: "København K",
  postalCode: "1000",
  country: "Danmark",
  cvrNumber: "87654321",
  gln: null,
  peppolId: null,
  buyerReference: null,
  vatTreatment: null,
};

const issueDate = new Date("2026-11-27T10:00:00Z");
const dueDate = new Date("2026-12-11T10:00:00Z");

export const FIXTURES: Record<string, EInvoiceSource> = {
  "dk-standard-klippekort": {
    currency: "DKK",
    vatRate: "25.00",
    seller,
    client: danishClient,
    invoice: {
      id: "10000000-0000-4000-8000-000000000001",
      invoiceNumber: "2026-0042",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "13497.50",
      notes: "Tak for samarbejdet",
      lines: [
        {
          description: "27.11.2026 – Webshop: Udvikling af kurv & betaling",
          quantity: "1.50",
          unitPrice: "850.00",
          amount: "1275.00",
          timeEntryId: "00000000-0000-0000-0000-000000000001",
        },
        {
          description: "26.11.2026 – Webshop: Møde <statusmøde>",
          quantity: "0.75",
          unitPrice: "850.00",
          amount: "637.50",
          timeEntryId: "00000000-0000-0000-0000-000000000002",
        },
        {
          description: 'Klippekort "Support 2026" — ny periode (10.0 timer)',
          quantity: "10",
          unitPrice: "1000.00",
          amount: "10000.00",
        },
        {
          description: "Hosting december",
          quantity: "1",
          unitPrice: "1585.00",
          amount: "1585.00",
        },
      ],
    },
  },
  "dk-public-gln": {
    currency: "DKK",
    vatRate: "25.00",
    seller: { ...seller, bankRegNr: null, bankAccountNr: null },
    client: {
      ...danishClient,
      company: "Eksempel Kommune",
      cvrNumber: "29189498",
      gln: "5798000000001",
      buyerReference: "ATT-4711",
    },
    invoice: {
      id: "10000000-0000-4000-8000-000000000002",
      invoiceNumber: "2026-0043",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "2400.00",
      notes: null,
      lines: [],
    },
  },
  "eu-reverse-charge": {
    currency: "EUR",
    vatRate: "25.00",
    seller,
    client: {
      name: "Max Mustermann",
      company: "Beispiel GmbH",
      email: "rechnung@example.de",
      address: "Musterstraße 5",
      city: "Berlin",
      postalCode: "10115",
      country: "Tyskland",
      cvrNumber: "DE 123 456 789",
      gln: null,
      peppolId: "9930:DE123456789",
      buyerReference: "PO-99",
      vatTreatment: "reverse_charge",
    },
    invoice: {
      id: "10000000-0000-4000-8000-000000000003",
      invoiceNumber: "2026-0044",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "3200.00",
      notes: null,
      lines: [
        {
          description: "Consulting, November",
          quantity: "32.00",
          unitPrice: "100.00",
          amount: "3200.00",
          timeEntryId: "00000000-0000-0000-0000-000000000003",
        },
      ],
    },
  },
  "export-outside-eu": {
    currency: "EUR",
    vatRate: "25.00",
    seller,
    client: {
      name: "Jane Doe",
      company: "Example Inc.",
      email: "ap@example.com",
      address: "1 Main Street",
      city: "Springfield",
      postalCode: "12345",
      country: "USA",
      cvrNumber: "12-3456789",
      gln: null,
      peppolId: "0060:123456789",
      buyerReference: null,
      vatTreatment: "export",
    },
    invoice: {
      id: "10000000-0000-4000-8000-000000000004",
      invoiceNumber: "2026-0045",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "500.00",
      notes: null,
      lines: [
        {
          description: "Design work",
          quantity: "5",
          unitPrice: "100.00",
          amount: "500.00",
        },
      ],
    },
  },
  "seller-not-vat-registered": {
    currency: "DKK",
    vatRate: "25.00",
    seller: { ...seller, vatRegistered: false },
    client: danishClient,
    invoice: {
      id: "10000000-0000-4000-8000-000000000005",
      invoiceNumber: "2026-0046",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "750.00",
      notes: null,
      lines: [
        {
          description: "Rådgivning",
          quantity: "1",
          unitPrice: "750.00",
          amount: "750.00",
        },
      ],
    },
  },
  "rounding-and-discount": {
    currency: "DKK",
    vatRate: "25.00",
    seller,
    client: danishClient,
    invoice: {
      id: "10000000-0000-4000-8000-000000000006",
      invoiceNumber: "2026-0047",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "164.00",
      notes: null,
      lines: [
        {
          description: "Kort opgave",
          quantity: "0.33",
          unitPrice: "799.99",
          amount: "264.00",
          timeEntryId: "00000000-0000-0000-0000-000000000004",
        },
        {
          description: "Rabat",
          quantity: "1",
          unitPrice: "-100.00",
          amount: "-100.00",
        },
      ],
    },
  },
  "credit-note": {
    currency: "DKK",
    vatRate: "25.00",
    seller,
    client: danishClient,
    invoice: {
      id: "10000000-0000-4000-8000-000000000007",
      invoiceNumber: "2026-0048",
      kind: "credit_note",
      relatedInvoiceNumber: "2026-0042",
      issueDate,
      dueDate: null,
      amount: "-1275.00",
      notes: "Kreditnota for faktura 2026-0042",
      lines: [
        {
          description: "27.11.2026 – Webshop: Udvikling af kurv & betaling",
          quantity: "1.50",
          unitPrice: "-850.00",
          amount: "-1275.00",
        },
      ],
    },
  },
  // A template with 0 % VAT for a VAT registered seller: zero rated (Z).
  "dk-zero-rate": {
    currency: "DKK",
    vatRate: "0.00",
    seller,
    client: danishClient,
    invoice: {
      id: "10000000-0000-4000-8000-000000000008",
      invoiceNumber: "2026-0049",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "1500.00",
      notes: null,
      lines: [
        {
          description: "Kursus (momsfritaget sats i skabelonen)",
          quantity: "1",
          unitPrice: "1500.00",
          amount: "1500.00",
        },
      ],
    },
  },
  // A stored line amount the stored price cannot reach: the price needs
  // four decimals (100 x 10.0049 = 1000.49), and 25 % of 0.18 is half an
  // øre, which the PDF and the XML must round the same way.
  "dk-precise-price-half-ore": {
    currency: "DKK",
    vatRate: "25.00",
    seller,
    client: danishClient,
    invoice: {
      id: "10000000-0000-4000-8000-000000000009",
      invoiceNumber: "2026-0050",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "1000.67",
      notes: null,
      lines: [
        {
          description: "Licenser",
          quantity: "100",
          unitPrice: "10.00",
          amount: "1000.49",
        },
        {
          description: "Gebyr",
          quantity: "1",
          unitPrice: "0.18",
          amount: "0.18",
        },
      ],
    },
  },
  "credit-note-half-ore": {
    currency: "DKK",
    vatRate: "25.00",
    seller,
    client: danishClient,
    invoice: {
      id: "10000000-0000-4000-8000-000000000010",
      invoiceNumber: "2026-0051",
      kind: "credit_note",
      relatedInvoiceNumber: "2026-0050",
      issueDate,
      dueDate: null,
      amount: "-0.18",
      notes: "Kreditnota for gebyr",
      lines: [
        {
          description: "Gebyr",
          quantity: "1",
          unitPrice: "-0.18",
          amount: "-0.18",
        },
      ],
    },
  },
  // A public buyer named only in the name field, with GLN and a reference
  // but no contact person, e-mail or phone: the reference must still be in
  // the OIOUBL file.
  "dk-public-reference-only": {
    currency: "DKK",
    vatRate: "25.00",
    seller,
    client: {
      ...danishClient,
      name: "Eksempel Kommune",
      company: null,
      email: null,
      cvrNumber: "29189498",
      gln: "5798000000001",
      buyerReference: "ATT-42",
    },
    invoice: {
      id: "10000000-0000-4000-8000-000000000011",
      invoiceNumber: "2026-0052",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "800.00",
      notes: null,
      lines: [
        {
          description: "Rådgivning",
          quantity: "1",
          unitPrice: "800.00",
          amount: "800.00",
        },
      ],
    },
  },
  // Check-digit schemes (PEPPOL-COMMON-R041, R049, R043): invented numbers
  // with valid check digits.
  "no-org-number-export": {
    currency: "NOK",
    vatRate: "25.00",
    seller,
    client: {
      ...danishClient,
      company: "Eksempel AS",
      city: "Oslo",
      postalCode: "0150",
      country: "Norge",
      cvrNumber: null,
      peppolId: "0192:123456785",
      vatTreatment: "export",
    },
    invoice: {
      id: "10000000-0000-4000-8000-000000000012",
      invoiceNumber: "2026-0053",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "1000.00",
      notes: null,
      lines: [
        {
          description: "Consulting",
          quantity: "1",
          unitPrice: "1000.00",
          amount: "1000.00",
        },
      ],
    },
  },
  "se-org-number-reverse-charge": {
    currency: "EUR",
    vatRate: "25.00",
    seller,
    client: {
      ...danishClient,
      company: "Exempel AB",
      city: "Stockholm",
      postalCode: "111 22",
      country: "Sverige",
      cvrNumber: "SE123456789701",
      peppolId: "0007:1234567897",
      vatTreatment: "reverse_charge",
    },
    invoice: {
      id: "10000000-0000-4000-8000-000000000013",
      invoiceNumber: "2026-0054",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "400.00",
      notes: null,
      lines: [
        {
          description: "Consulting",
          quantity: "4",
          unitPrice: "100.00",
          amount: "400.00",
        },
      ],
    },
  },
  "be-enterprise-number-reverse-charge": {
    currency: "EUR",
    vatRate: "25.00",
    seller,
    client: {
      ...danishClient,
      company: "Voorbeeld BV",
      city: "Brussel",
      postalCode: "1000",
      country: "Belgien",
      cvrNumber: "BE0123456749",
      peppolId: "0208:0123456749",
      vatTreatment: "reverse_charge",
    },
    invoice: {
      id: "10000000-0000-4000-8000-000000000014",
      invoiceNumber: "2026-0055",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "250.00",
      notes: null,
      lines: [
        {
          description: "Consulting",
          quantity: "2.5",
          unitPrice: "100.00",
          amount: "250.00",
        },
      ],
    },
  },
  // A self-hosted instance in Norway; the VAT number is entered without
  // MVA, which NO-R-001 requires (the generator adds it).
  "seller-norway": {
    currency: "NOK",
    vatRate: "25.00",
    seller: {
      ...seller,
      name: "Eksempel AS",
      cvrNumber: null,
      vatNumber: "NO 923 609 016",
      peppolId: "0192:923609016",
      city: "Oslo",
      postalCode: "0150",
      country: "Norge",
      bankRegNr: null,
      bankAccountNr: null,
    },
    client: {
      ...danishClient,
      country: "Norge",
      cvrNumber: null,
      peppolId: "0192:123456785",
    },
    invoice: {
      id: "10000000-0000-4000-8000-000000000015",
      invoiceNumber: "2026-0056",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "1000.00",
      notes: null,
      lines: [
        {
          description: "Rådgivning (1.0 timer)",
          quantity: "1",
          unitPrice: "1000.00",
          amount: "1000.00",
        },
      ],
    },
  },
  // A Swedish seller: SE + organisation number + 01 (SE-R-001/002).
  "seller-sweden": {
    currency: "SEK",
    vatRate: "25.00",
    seller: {
      ...seller,
      name: "Exempel AB",
      cvrNumber: null,
      vatNumber: "SE556036079301",
      peppolId: "0007:5560360793",
      city: "Stockholm",
      postalCode: "11122",
      country: "Sverige",
      bankRegNr: null,
      bankAccountNr: null,
    },
    client: {
      ...danishClient,
      country: "Sverige",
      cvrNumber: null,
      peppolId: "0007:1234567897",
    },
    invoice: {
      id: "10000000-0000-4000-8000-000000000016",
      invoiceNumber: "2026-0057",
      kind: "invoice",
      issueDate,
      dueDate,
      amount: "1000.00",
      notes: null,
      lines: [
        {
          description: "Konsulttimmar (1.0 timer)",
          quantity: "1",
          unitPrice: "1000.00",
          amount: "1000.00",
        },
      ],
    },
  },
};
