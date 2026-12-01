import { redirect } from "next/navigation";

// Kept for old links; the view lives as a tab.
export default function Page() {
  redirect("/admin/compliance?tab=security");
}
