import { requireHrFeature } from "@/lib/session";

/** Leave balances. Phone requests (leave and the rest) are in the Requests inbox (/requests). */
export default async function LeaveLayout({ children }: { children: React.ReactNode }) {
  await requireHrFeature("leave");
  return <>{children}</>;
}
