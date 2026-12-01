"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { AdminCapabilities, AdminRole } from "@/lib/admin/nav";
import { trpc } from "@/providers/trpc-provider";

interface AdminContextValue {
  role: AdminRole;
  /** undefined until loaded; treat as "everything on" (see canAccess). */
  capabilities: AdminCapabilities | undefined;
}

const AdminContext = createContext<AdminContextValue>({
  role: "supporter",
  capabilities: undefined,
});

export function AdminProvider({
  role,
  children,
}: {
  role: AdminRole;
  children: ReactNode;
}) {
  const { data: capabilities } = trpc.admin.getCapabilities.useQuery(
    undefined,
    { staleTime: Number.POSITIVE_INFINITY },
  );
  return (
    <AdminContext.Provider value={{ role, capabilities }}>
      {children}
    </AdminContext.Provider>
  );
}

export function useAdminContext(): AdminContextValue {
  return useContext(AdminContext);
}
