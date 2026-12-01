"use client";

import { useTranslations } from "next-intl";
import type {
  FieldErrors,
  FieldValues,
  Path,
  UseFormRegister,
} from "react-hook-form";
import { z } from "zod";
import { Input } from "@/components/ui";
import { isValidGln, parsePeppolId } from "@/lib/einvoice/identifiers";
import { VAT_TREATMENTS, type VatTreatment } from "@/lib/einvoice/model";
import { isDenmark, isEuMemberState } from "@/lib/org/region";

/** The client form's e-invoice fields (#1359); "" means empty. */
export interface EInvoiceFormFields {
  gln?: string;
  peppolId?: string;
  buyerReference?: string;
  vatTreatment?: VatTreatment | "";
}

/** Zod fields for the client forms, merged into their object schemas. */
export function eInvoiceFormSchema(t: (key: string) => string) {
  return {
    gln: z
      .string()
      .trim()
      .refine((v) => v === "" || isValidGln(v), t("form.einvoice.glnInvalid"))
      .optional(),
    peppolId: z
      .string()
      .trim()
      .refine(
        (v) => v === "" || parsePeppolId(v) !== null,
        t("form.einvoice.peppolIdInvalid"),
      )
      .optional(),
    buyerReference: z.string().trim().max(100).optional(),
    vatTreatment: z.enum([...VAT_TREATMENTS, ""]).optional(),
  };
}

/** Form values from a stored client. */
export function eInvoiceFormDefaults(client: {
  gln?: string | null;
  peppolId?: string | null;
  buyerReference?: string | null;
  vatTreatment?: string | null;
}): Required<EInvoiceFormFields> {
  const treatment = (VAT_TREATMENTS as readonly string[]).includes(
    client.vatTreatment ?? "",
  )
    ? (client.vatTreatment as VatTreatment)
    : "standard";
  return {
    gln: client.gln ?? "",
    peppolId: client.peppolId ?? "",
    buyerReference: client.buyerReference ?? "",
    vatTreatment: treatment,
  };
}

/** Values for clients.create/update; "" clears a field. */
export function eInvoiceMutationValues(data: EInvoiceFormFields) {
  return {
    gln: data.gln?.trim() ?? "",
    peppolId: data.peppolId?.trim() ?? "",
    buyerReference: data.buyerReference?.trim() ?? "",
    vatTreatment: data.vatTreatment ? data.vatTreatment : null,
  };
}

const selectClass =
  "w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500/20";

export function EInvoiceFields<T extends FieldValues & EInvoiceFormFields>({
  register,
  errors,
  country,
}: {
  register: UseFormRegister<T>;
  errors: FieldErrors<T>;
  /** The client's country as typed, for the reverse-charge hint. */
  country?: string;
}) {
  const t = useTranslations("clients.form.einvoice");
  const euOutsideDenmark = isEuMemberState(country) && !isDenmark(country);
  const message = (key: keyof EInvoiceFormFields) => {
    const error = errors[key];
    return typeof error?.message === "string" ? error.message : undefined;
  };
  return (
    <fieldset className="rounded-lg border border-gray-200 dark:border-gray-800 p-4 space-y-4">
      <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-300">
        {t("title")}
      </legend>
      <p className="text-sm text-gray-600 dark:text-gray-400">{t("intro")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label={t("gln")}
          {...register("gln" as Path<T>)}
          inputMode="numeric"
          placeholder="5798000000001"
          maxLength={13}
          hint={t("glnHint")}
          error={message("gln")}
        />
        <Input
          label={t("peppolId")}
          {...register("peppolId" as Path<T>)}
          placeholder="0184:12345678"
          maxLength={64}
          hint={t("peppolIdHint")}
          error={message("peppolId")}
        />
      </div>
      <Input
        label={t("buyerReference")}
        {...register("buyerReference" as Path<T>)}
        maxLength={100}
        hint={t("buyerReferenceHint")}
        error={message("buyerReference")}
      />
      <div>
        <label
          htmlFor="vatTreatment"
          className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300"
        >
          {t("vatTreatment")}
        </label>
        <select
          id="vatTreatment"
          {...register("vatTreatment" as Path<T>)}
          className={selectClass}
          aria-describedby="vatTreatment-hint"
        >
          <option value="standard">{t("vatStandard")}</option>
          <option value="reverse_charge">{t("vatReverseCharge")}</option>
          <option value="export">{t("vatExport")}</option>
        </select>
        <p
          id="vatTreatment-hint"
          className="mt-1.5 text-sm text-gray-600 dark:text-gray-400"
        >
          {euOutsideDenmark ? t("vatHintEu") : t("vatHint")}
        </p>
      </div>
    </fieldset>
  );
}
