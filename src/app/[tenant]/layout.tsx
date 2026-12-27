import { notFound } from "next/navigation";
import { getTenantBySlug } from "@/lib/session";
import { themeToCssVars } from "@/components/TenantThemeStyle";

export const dynamic = "force-dynamic";

export default async function TenantLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: slug } = await params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) {
    notFound();
  }

  return (
    <div style={{ minHeight: "100vh", ...themeToCssVars(tenant.theme) }}>
      {children}
    </div>
  );
}
