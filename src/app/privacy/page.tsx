import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { PRIVACY } from "@/content/privacy";
import { legalPageMode } from "@/lib/legal-pages";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ draft?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  return (await legalPageMode(searchParams)) ? { title: "Privacy · 4CD Pitch Competition" } : {};
}

export default async function PrivacyPage({ searchParams }: Props) {
  return LegalPage({ text: PRIVACY, searchParams });
}
