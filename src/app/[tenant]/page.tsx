import { notFound } from "next/navigation";
import { getTenantBySlug } from "@/lib/session";
import { MarketingSite } from "@/components/MarketingSite";

export const dynamic = "force-dynamic";

export default async function TenantHomePage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: slug } = await params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();
  return <MarketingSite tenant={tenant} />;
}
