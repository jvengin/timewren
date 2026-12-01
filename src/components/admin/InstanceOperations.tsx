"use client";

import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { toIntlLocale } from "@/i18n/format-locale";
import { trpc } from "@/providers/trpc-provider";

const buttonClass =
  "rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-50";

export function InstanceOperations() {
  const t = useTranslations("adminSettings.instance.operations");
  const locale = useLocale();
  const utils = trpc.useUtils();
  const { data, isError } = trpc.admin.getInstanceOperations.useQuery();
  const setCheck = trpc.admin.setInstanceUpdateCheck.useMutation({
    onSuccess: () => utils.admin.getInstanceOperations.invalidate(),
    onError: () => toast.error(t("updateSaveFailed")),
  });
  const sendMail = trpc.admin.sendInstanceTestMail.useMutation({
    onSuccess: () => toast.success(t("mailSent")),
    onError: (error) =>
      toast.error(
        t(
          error.data?.code === "TOO_MANY_REQUESTS"
            ? "mailRateLimited"
            : "mailFailed",
        ),
      ),
  });

  if (!data || isError) {
    return (
      <p
        role="status"
        className="border-t border-gray-100 px-6 py-4 text-sm text-gray-600"
      >
        {t(isError ? "unavailable" : "loading")}
      </p>
    );
  }

  const { update, configured, lastBackupAt, testMailAvailable } = data;
  return (
    <div className="space-y-4 border-t border-gray-100 px-6 py-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-medium text-gray-900">{t("mailTitle")}</h3>
          <p className="text-gray-600">
            {t(testMailAvailable ? "mailHint" : "mailUnavailable")}
          </p>
        </div>
        <button
          type="button"
          className={buttonClass}
          disabled={!testMailAvailable || sendMail.isPending}
          onClick={() => sendMail.mutate()}
        >
          {t(sendMail.isPending ? "sending" : "sendMail")}
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-medium text-gray-900">{t("updateTitle")}</h3>
          <p className="text-gray-600">
            {!update.applies
              ? t("updateNotApplicable")
              : update.locked
                ? t("updateLocked")
                : update.enabled
                  ? update.latest && update.status
                    ? t(`release.${update.status}`, { version: update.latest })
                    : t("releaseUnavailable")
                  : t("updateOff")}
          </p>
        </div>
        {update.applies && !update.locked && (
          <button
            type="button"
            className={buttonClass}
            disabled={setCheck.isPending}
            onClick={() => setCheck.mutate({ enabled: !update.enabled })}
          >
            {t(update.enabled ? "disable" : "enable")}
          </button>
        )}
      </div>
      <div>
        <h3 className="font-medium text-gray-900">{t("backupTitle")}</h3>
        <p className="text-gray-600">
          {lastBackupAt ? (
            <time dateTime={lastBackupAt.toISOString()}>
              {lastBackupAt.toLocaleString(toIntlLocale(locale), {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </time>
          ) : (
            t(configured ? "backupUnavailable" : "backupOff")
          )}
        </p>
      </div>
    </div>
  );
}
