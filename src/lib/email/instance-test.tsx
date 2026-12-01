import { Text } from "@react-email/components";
import { z } from "zod";
import {
  EmailButton,
  EmailShell,
  emailText,
} from "@/components/email/EmailShell";
import { activeLocale, textBrandFromHeaders, tr } from "@/i18n/server-text";
import { brand } from "@/lib/brand";
import { appUrl } from "@/lib/config";
import { isDemoMode } from "@/lib/demo/demo-mode";
import { recipientMailBrand } from "@/lib/email/mail-brand";
import { renderEmail } from "@/lib/email/render-email";
import { isMailTransportConfigured } from "@/lib/email/transport";
import { isUndeliverableAddress } from "@/lib/email/undeliverable";
import { DEFAULT_FROM_EMAIL, resend } from "@/lib/resend";

const email = z.email();

export function canSendInstanceTestEmail(address: string) {
  return (
    isMailTransportConfigured() &&
    !isDemoMode() &&
    email.safeParse(address).success &&
    !isUndeliverableAddress(address)
  );
}

export async function sendInstanceTestEmail(
  address: string,
  headers: Headers | null,
) {
  const mailBrand = recipientMailBrand(textBrandFromHeaders(headers));
  const subject = await tr("adminSettings", "instance.operations.mailSubject", {
    brand: mailBrand?.brand.name ?? brand.name,
  });
  const body = await tr("adminSettings", "instance.operations.mailBody");
  const action = await tr("adminSettings", "instance.operations.openSettings");
  const { html, text } = await renderEmail(
    <EmailShell
      heading={subject}
      preview={body}
      locale={activeLocale()}
      mailBrand={mailBrand}
    >
      <Text style={emailText}>{body}</Text>
      <EmailButton
        href={
          mailBrand
            ? `${mailBrand.appUrl}/admin/settings`
            : appUrl("/admin/settings")
        }
      >
        {action}
      </EmailButton>
    </EmailShell>,
  );

  const { data, error } = await resend.emails.send({
    from:
      process.env.RESEND_FROM_EMAIL || mailBrand?.from || DEFAULT_FROM_EMAIL,
    to: address,
    subject,
    html,
    text,
  });
  return data !== null && error === null;
}
