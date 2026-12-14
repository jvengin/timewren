export type RoundingMethod = "up" | "nearest" | "down";

export interface RoundingConfig {
  enabled: boolean;
  minutes: number;
  method: RoundingMethod;
}

export interface RoundingFields {
  roundingEnabled: boolean | null;
  roundingMinutes: number | null;
  roundingMethod: string | null;
}

/**
 * Resolve rounding config from the hierarchy: project → client → user.
 * Returns null if no level has rounding configured.
 */
export function resolveRoundingConfig(
  user: RoundingFields,
  client: RoundingFields,
  project: RoundingFields,
): RoundingConfig | null {
  // Project overrides all
  if (project.roundingEnabled != null) {
    return {
      enabled: project.roundingEnabled,
      minutes: project.roundingMinutes ?? 15,
      method: (project.roundingMethod as RoundingMethod) ?? "up",
    };
  }

  // Client overrides user
  if (client.roundingEnabled != null) {
    return {
      enabled: client.roundingEnabled,
      minutes: client.roundingMinutes ?? 15,
      method: (client.roundingMethod as RoundingMethod) ?? "up",
    };
  }

  // User global
  if (user.roundingEnabled != null) {
    return {
      enabled: user.roundingEnabled,
      minutes: user.roundingMinutes ?? 15,
      method: (user.roundingMethod as RoundingMethod) ?? "up",
    };
  }

  return null;
}

/**
 * Round hours according to config.
 * Returns original value if config is null or disabled.
 */
export function roundHours(
  hours: number,
  config: RoundingConfig | null,
): number {
  if (!config?.enabled) return hours;

  const totalMinutes = hours * 60;
  const interval = config.minutes;

  switch (config.method) {
    case "up":
      return (Math.ceil(totalMinutes / interval) * interval) / 60;
    case "down":
      return (Math.floor(totalMinutes / interval) * interval) / 60;
    case "nearest":
      return (Math.round(totalMinutes / interval) * interval) / 60;
    default:
      return hours;
  }
}

/** The columns rounding reads, for a Drizzle `columns` selection. */
export const ROUNDING_COLUMNS = {
  roundingEnabled: true,
  roundingMinutes: true,
  roundingMethod: true,
} as const;

type MaybeRounding = Partial<RoundingFields> | null | undefined;

function roundingFields(row: MaybeRounding): RoundingFields {
  return {
    roundingEnabled: row?.roundingEnabled ?? null,
    roundingMinutes: row?.roundingMinutes ?? null,
    roundingMethod: row?.roundingMethod ?? null,
  };
}

/**
 * Billable hours of one time entry: `hours` rounded by the project → client →
 * user hierarchy, the way `time.list` computes `roundedHours`. Pass the
 * entry's own client, or its project's client when it has none. Invoices,
 * their previews and the REST/MCP dry runs all bill this figure.
 */
export function roundEntryHours(
  hours: number,
  user: MaybeRounding,
  client: MaybeRounding,
  project: MaybeRounding,
): number {
  return roundHours(
    hours,
    resolveRoundingConfig(
      roundingFields(user),
      roundingFields(client),
      roundingFields(project),
    ),
  );
}
