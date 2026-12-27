import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { TERMS } from "@/content/terms";
import { legalPageMode } from "@/lib/legal-pages";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ draft?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  return (await legalPageMode(searchParams)) ? { title: "Terms · 4CD Pitch Competition" } : {};
}

export default async function TermsPage({ searchParams }: Props) {
  return LegalPage({ text: TERMS, searchParams });
}
