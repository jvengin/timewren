import { ilike, or, sql } from "drizzle-orm";
import { users } from "@/lib/db/schema";

export function adminUserSearchCondition(input: string) {
  const search = input.trim();
  if (!search) return undefined;

  const pattern = search.replace(/[\\%_]/g, "\\$&");
  return or(
    ilike(users.name, `%${pattern}%`),
    sql`lower(${users.id}) = lower(${search})`,
    sql`lower(${users.email}) = lower(${search})`,
  );
}
