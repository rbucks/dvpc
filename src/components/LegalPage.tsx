import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LEGAL_TENANT, legalPageMode } from "@/lib/legal-pages";
import { openMarks, readBlocks, type Inline } from "@/lib/domain/legal-text";
import { getTenantBySlug } from "@/lib/session";
import { themeToCssVars } from "@/components/TenantThemeStyle";

export async function LegalPage({
  text,
  searchParams,
}: {
  text: string;
  searchParams: Promise<{ draft?: string }>;
}) {
  const mode = await legalPageMode(searchParams);
  const tenant = mode && (await getTenantBySlug(LEGAL_TENANT));
  if (!tenant) notFound();
  const draft = mode === "draft";

  const show = (line: Inline[]) =>
    line.map((part, i) => {
      if (part.kind === "link") {
        const toOther = draft && /^\/(privacy|terms)$/.test(part.href);
        return (
          <Link key={i} href={toOther ? `${part.href}?draft=1` : part.href}>
            {part.text}
          </Link>
        );
      }
      if (part.kind === "bold") return <strong key={i}>{part.text}</strong>;
      if (part.kind === "mark") return <mark key={i}>{part.text}</mark>;
      return <Fragment key={i}>{part.text}</Fragment>;
    });

  return (
    <div className="legal-page" style={themeToCssVars(tenant.theme)}>
      <header>
        <Link href="/">
          <img src={tenant.theme.logoLightUrl} alt="" />
          <span>{tenant.name}</span>
        </Link>
      </header>
      <main>
        {draft && (
          <p className="legal-draft" role="note">
            Draft, only on this computer. Still open on this page:{" "}
            {openMarks(text).join(", ") || "nothing"}
          </p>
        )}
        {readBlocks(text).map((block, i) => {
          if (block.kind === "ul") {
            return (
              <ul key={i}>
                {block.lines.map((line, j) => (
                  <li key={j}>{show(line)}</li>
                ))}
              </ul>
            );
          }
          const Tag = block.kind;
          return (
            <Tag key={i}>
              {block.lines.map((line, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {show(line)}
                </Fragment>
              ))}
            </Tag>
          );
        })}
      </main>
    </div>
  );
}
