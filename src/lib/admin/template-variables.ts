import { TRPCError } from "@trpc/server";
import { tr } from "@/i18n/server-text";

// Only `{name}` with a name matching [A-Za-z_][\w.]* is a variable; any other
// braced text (JSON, code, `{first name}`) is ordinary text and passes through.
const placeholder = /\{([A-Za-z_][\w.]*)\}/g;

export async function compileAdminTemplates<Key extends string>(
  templates: readonly string[],
  allowedKeys: readonly Key[],
) {
  const allowed = new Set<string>(allowedKeys);
  const unknown = new Set<string>();
  for (const template of templates) {
    for (const [token, key] of template.matchAll(placeholder)) {
      if (!allowed.has(key)) unknown.add(token);
    }
  }

  if (unknown.size > 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: await tr("adminUsers", "bulkEmail.unknownVariables", {
        variables: [...unknown].join(", "),
      }),
    });
  }

  return (
    template: string,
    variables: Record<Key, string>,
    encodeValue: (value: string) => string = (value) => value,
  ) =>
    template.replace(placeholder, (_, key: Key) => encodeValue(variables[key]));
}

export async function renderAdminTemplate(
  template: string,
  variables: Record<string, string>,
  encodeValue?: (value: string) => string,
) {
  const render = await compileAdminTemplates(
    [template],
    Object.keys(variables),
  );
  return render(template, variables, encodeValue);
}
