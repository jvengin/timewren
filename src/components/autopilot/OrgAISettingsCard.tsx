"use client";

/**
 * AI for hele organisationen (#1355): samtykke, udbyder, model og egen nøgle.
 * Uden samtykke sender serveren ingen kundetekst til en model.
 */
import { Building2, Loader2, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui";
import { toastError } from "@/lib/trpc/error-toast";
import { trpc } from "@/providers/trpc-provider";

type Provider = "openai" | "anthropic" | "mistral" | "openai-compatible";

export function OrgAISettingsCard() {
  const t = useTranslations("autopilot.org");
  const id = useId();
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.autopilot.getOrgAISettings.useQuery();
  const update = trpc.autopilot.updateOrgAISettings.useMutation();
  const test = trpc.autopilot.testOrgAI.useMutation();

  const [consent, setConsent] = useState(false);
  const [provider, setProvider] = useState<Provider | "">("");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");

  useEffect(() => {
    if (!data) return;
    setConsent(data.dataConsent);
    setProvider((data.provider as Provider | null) ?? "");
    setModel(data.model ?? "");
    setBaseUrl(data.baseUrl ?? "");
  }, [data]);

  if (isLoading) {
    return (
      <div className="flex justify-center py-6">
        <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
      </div>
    );
  }
  if (!data?.orgId) return null;
  const disabled = !data.canEdit;

  async function save() {
    try {
      await update.mutateAsync({
        dataConsent: consent,
        provider: provider || null,
        model: model.trim() || null,
        baseUrl: baseUrl.trim() || null,
        // Ny udbyder eller adresse: den gemte nøgle følger ikke med. En
        // lokal server eller "Ingen udbyder" klarer sig uden (nøglen ryddes);
        // ellers afviser serveren ændringen, til en ny nøgle er indtastet.
        ...(apiKey.trim()
          ? { apiKey: apiKey.trim() }
          : targetChanged && (needsUrl || !provider)
            ? { apiKey: null }
            : {}),
      });
      setApiKey("");
      await utils.autopilot.invalidate();
      await utils.ai.invalidate();
      toast.success(t("saved"));
    } catch (error) {
      toastError(error, t("saveFailed"));
    }
  }

  async function runTest() {
    const res = await test.mutateAsync();
    if (res.success) {
      toast.success(t("testOk", { model: res.model, ms: res.latencyMs }));
    } else {
      toast.error(t("testFailed", { message: res.message ?? "" }));
    }
  }

  const needsUrl = provider === "openai-compatible";
  const targetChanged =
    data.hasApiKey &&
    ((data.provider ?? "") !== provider ||
      (data.baseUrl ?? "") !== baseUrl.trim());

  return (
    <section className="rounded-xl border border-gray-200/80 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
      <div className="mb-4 flex items-center gap-3">
        <div className="rounded-lg bg-gray-100 p-2 dark:bg-gray-800">
          <Building2 className="h-5 w-5 text-gray-600 dark:text-gray-300" />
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

      {disabled && (
        <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">
          {t("adminOnly")}
        </p>
      )}

      <label className="flex items-start gap-3 rounded-lg border border-gray-200 p-4 dark:border-gray-700">
        <input
          type="checkbox"
          className="mt-1"
          checked={consent}
          disabled={disabled}
          onChange={(e) => setConsent(e.target.checked)}
        />
        <span>
          <span className="flex items-center gap-2 text-sm font-medium text-gray-900 dark:text-white">
            <ShieldCheck className="h-4 w-4" />
            {t("consentLabel")}
          </span>
          <span className="mt-1 block text-sm text-gray-600 dark:text-gray-400">
            {t("consentHelp")}
          </span>
        </span>
      </label>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block text-sm" htmlFor={`${id}-provider`}>
          <span className="font-medium text-gray-900 dark:text-white">
            {t("provider")}
          </span>
          <select
            id={`${id}-provider`}
            value={provider}
            disabled={disabled}
            onChange={(e) => setProvider(e.target.value as Provider | "")}
            className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
          >
            <option value="">{t("providers.none")}</option>
            {data.providers.map((p) => (
              <option key={p} value={p}>
                {t(`providers.${p}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm" htmlFor={`${id}-model`}>
          <span className="font-medium text-gray-900 dark:text-white">
            {t("model")}
          </span>
          <input
            id={`${id}-model`}
            value={model}
            disabled={disabled || !provider}
            placeholder={provider ? data.defaultModels[provider] : ""}
            onChange={(e) => setModel(e.target.value)}
            className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
          />
        </label>
        {(needsUrl || provider === "mistral") && (
          <label className="block text-sm sm:col-span-2" htmlFor={`${id}-url`}>
            <span className="font-medium text-gray-900 dark:text-white">
              {t("baseUrl")}
            </span>
            <input
              id={`${id}-url`}
              type="url"
              value={baseUrl}
              disabled={disabled}
              placeholder={
                needsUrl
                  ? "http://ollama:11434/v1"
                  : "https://api.mistral.ai/v1"
              }
              onChange={(e) => setBaseUrl(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
            />
            {needsUrl && !data.privateUrlsAllowed && (
              <span className="mt-1 block text-xs text-gray-600 dark:text-gray-400">
                {t("privateUrlHint")}
              </span>
            )}
          </label>
        )}
        {provider && (
          <label className="block text-sm sm:col-span-2" htmlFor={`${id}-key`}>
            <span className="font-medium text-gray-900 dark:text-white">
              {t("apiKey")}
            </span>
            <input
              id={`${id}-key`}
              type="password"
              autoComplete="off"
              value={apiKey}
              disabled={disabled}
              placeholder={
                targetChanged
                  ? t("apiKeyNewTarget")
                  : data.hasApiKey
                    ? t("apiKeySaved")
                    : needsUrl
                      ? t("apiKeyOptional")
                      : ""
              }
              onChange={(e) => setApiKey(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
            />
          </label>
        )}
      </div>

      {data.systemOnly ? (
        <p className="mt-3 text-xs text-gray-600 dark:text-gray-400">
          {t("systemOnlyHelp", { model: data.serverModel ?? "" })}
        </p>
      ) : (
        !provider && (
          <p className="mt-3 text-xs text-gray-600 dark:text-gray-400">
            {t("noProviderHelp")}
          </p>
        )
      )}

      {!disabled && (
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {(data.provider || data.serverModel) && (
            <Button
              variant="outline"
              onClick={runTest}
              isLoading={test.isPending}
            >
              {t("test")}
            </Button>
          )}
          <Button onClick={save} isLoading={update.isPending}>
            {t("save")}
          </Button>
        </div>
      )}
    </section>
  );
}
