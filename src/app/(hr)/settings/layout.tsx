import { TabNav } from "@/components/nav";
import { requireAdmin } from "@/lib/session";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireAdmin();
  const f = ctx.features;
  const tabs: { href: string; label: string }[] = [
    { href: "/settings", label: "Units and shifts" },
    { href: "/settings/holidays", label: "Holidays" },
    { href: "/settings/users", label: "HR users" },
    { href: "/settings/categories", label: "Categories" },
    ...(f.leave ? [{ href: "/settings/leave", label: "Leave types" }] : []),
    ...(f.documents ? [{ href: "/settings/documents", label: "Document types" }] : []),
    ...(f.devices ? [{ href: "/settings/devices", label: "Face devices" }] : []),
    { href: "/settings/rules", label: "Rules" },
    { href: "/settings/features", label: "Plan & features" },
  ];
  return (
    <>
      <TabNav items={tabs} exact={["/settings"]} />
      {children}
    </>
  );
}
