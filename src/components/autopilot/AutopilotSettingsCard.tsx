"use client";

/** Tærskel for autoføring af dagsforslag (#1355). Standard: fra. */
import { Wand2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui";
import { toastError } from "@/lib/trpc/error-toast";
import { trpc } from "@/providers/trpc-provider";

export function AutopilotSettingsCard() {
  const t = useTranslations("autopilot.settings");
  const id = useId();
  const utils = trpc.useUtils();
  const { data } = trpc.autopilot.getSettings.useQuery();
  const update = trpc.autopilot.updateSettings.useMutation();
  const [enabled, setEnabled] = useState(false);
  const [threshold, setThreshold] = useState(90);

  useEffect(() => {
    if (!data) return;
    setEnabled(data.threshold != null);
    if (data.threshold != null) setThreshold(data.threshold);
  }, [data]);

  async function save() {
    try {
      await update.mutateAsync({ threshold: enabled ? threshold : null });
      await utils.autopilot.invalidate();
      toast.success(t("saved"));
    } catch (error) {
      toastError(error, t("saveFailed"));
    }
  }

  return (
    <section className="rounded-xl border border-gray-200/80 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
      <div className="mb-4 flex items-center gap-3">
        <div className="rounded-lg bg-gray-100 p-2 dark:bg-gray-800">
          <Wand2 className="h-5 w-5 text-gray-600 dark:text-gray-300" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
            {t("title")}
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t("subtitle")}
          </p>
        </div>
      </div>

      <label className="flex items-center gap-3 text-sm text-gray-900 dark:text-white">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        {t("enable")}
      </label>

      {enabled && (
        <div className="mt-4">
          <label
            htmlFor={`${id}-threshold`}
            className="block text-sm font-medium text-gray-900 dark:text-white"
          >
            {t("threshold", { value: threshold })}
          </label>
          <input
            id={`${id}-threshold`}
            type="range"
            min={50}
            max={100}
            step={5}
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
            className="mt-2 w-full"
          />
          <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
            {t("thresholdHelp")}
          </p>
        </div>
      )}

      <div className="mt-5 flex justify-end">
        <Button onClick={save} isLoading={update.isPending}>
          {t("save")}
        </Button>
      </div>
    </section>
  );
}
