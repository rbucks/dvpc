import Link from "next/link";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, cycles } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantUserRoles,
  isDeadlineOpenForCycle,
  type TenantRow,
} from "@/lib/session";
import { themeToCssVars } from "@/components/TenantThemeStyle";
import { GalleryLightbox } from "@/components/GalleryLightbox";
import { LEGAL_TENANT, legalPagesOpen } from "@/lib/legal-pages";
import { areFinalistsPublic } from "@/lib/domain/cycle";
import { currentContent, currentTimeline } from "@/lib/domain/retired-text";
import { getRubricMaxPoints } from "@/lib/domain/rubric";
import {
  buildLivePublishedEntries,
  formatFounderNames,
} from "@/lib/domain/results";

export async function MarketingSite({ tenant }: { tenant: TenantRow }) {
  const [activeCycle, allCycles, user] = await Promise.all([
    getActiveCycleForTenant(tenant.id),
    db
      .select()
      .from(cycles)
      .where(eq(cycles.tenantId, tenant.id))
      .orderBy(desc(cycles.year)),
    getCurrentUser(),
  ]);

  const roles = user
    ? await getTenantUserRoles(user, tenant.id, activeCycle?.id)
    : null;

  const content = currentContent(tenant.marketingContent);
  const showLegal = tenant.slug === LEGAL_TENANT && (await legalPagesOpen());
  const phase = activeCycle?.phase ?? "upcoming";
  const prefix = `/${tenant.slug}`;
  const applicationsOpen = activeCycle
    ? isDeadlineOpenForCycle(activeCycle)
    : false;

  // Helper to fetch member lists grouped by applicationId
  async function loadMembersByAppIds(appIds: string[]) {
    const map = new Map<string, { fullName: string; isLead: boolean }[]>();
    if (appIds.length === 0) return map;
    const rows = await db
      .select({
        applicationId: applicationMembers.applicationId,
        fullName: applicationMembers.fullName,
        isLead: applicationMembers.isLead,
      })
      .from(applicationMembers)
      .where(inArray(applicationMembers.applicationId, appIds));
    for (const r of rows) {
      const list = map.get(r.applicationId) ?? [];
      list.push({ fullName: r.fullName, isLead: r.isLead });
      map.set(r.applicationId, list);
    }
    return map;
  }

  // Current Finalists showcase during mentoring & final phases (before results are published)
  const showCurrentFinalists = Boolean(
    activeCycle &&
      !activeCycle.resultsPublished &&
      areFinalistsPublic(activeCycle)
  );

  let currentFinalists: {
    id: string;
    businessName: string;
    summary: string;
    college: string;
    founders: string;
    pitchOrder: number | null;
    youtubeVideoUrl: string | null;
  }[] = [];

  if (showCurrentFinalists && activeCycle) {
    const fRows = await db
      .select({
        id: applications.id,
        businessName: applications.businessName,
        summary: applications.summary,
        college: applications.college,
        pitchOrder: applications.pitchOrder,
        youtubeVideoUrl: applications.youtubeVideoUrl,
      })
      .from(applications)
      .where(
        and(
          eq(applications.cycleId, activeCycle.id),
          eq(applications.status, "finalist")
        )
      )
      .orderBy(asc(applications.pitchOrder), asc(applications.businessName));

    const fMemberMap = await loadMembersByAppIds(fRows.map((f) => f.id));
    currentFinalists = fRows.map((f) => ({
      id: f.id,
      businessName: f.businessName,
      summary: f.summary,
      college: f.college,
      founders: formatFounderNames(fMemberMap.get(f.id) ?? []),
      pitchOrder: f.pitchOrder,
      youtubeVideoUrl: f.youtubeVideoUrl,
    }));
  }

  // Build results archive from DB cycles (published live cycles + historical archived entries)
  const archiveBlocks = await Promise.all(
    allCycles
      .filter((c) => c.resultsPublished || c.archivedFinalists.length > 0)
      .map(async (c) => {
        if (c.archivedFinalists.length > 0) {
          return {
            year: c.year,
            label: c.title,
            meta: c.finalMetaLine || c.venue,
            entries: c.archivedFinalists,
          };
        }
        const liveRows = await db
          .select({
            id: applications.id,
            businessName: applications.businessName,
            summary: applications.summary,
            college: applications.college,
            awardRank: applications.awardRank,
            isPeoplesChoiceWinner: applications.isPeoplesChoiceWinner,
          })
          .from(applications)
          .where(
            and(
              eq(applications.cycleId, c.id),
              eq(applications.status, "finalist")
            )
          );
        const memberMap = await loadMembersByAppIds(liveRows.map((r) => r.id));
        return {
          year: c.year,
          label: c.title,
          meta: c.finalMetaLine || c.venue,
          entries: buildLivePublishedEntries(
            liveRows.map((r) => ({
              ...r,
              members: memberMap.get(r.id) ?? [],
            })),
            c.prizes
          ),
        };
      })
  );

  const primaryCta = activeCycle?.peoplesChoiceOpen
    ? { label: "Vote People's Choice →", href: `${prefix}/vote` }
    : applicationsOpen
    ? { label: "Apply Now →", href: `${prefix}/apply` }
    : currentFinalists.length > 0
    ? { label: "Meet the Finalists", href: "#current-finalists" }
    : { label: "Results & Archive", href: "#finalists" };

  const screeningMax = getRubricMaxPoints(activeCycle?.screeningRubric ?? []);
  const finalMax = getRubricMaxPoints(activeCycle?.finalRubric ?? []);

  return (
    <div className="marketing-root" style={themeToCssVars(tenant.theme)}>
      {/* DISTRICT BAR */}
      <div className="district-bar">
        <div className="district-inner">
          <span className="district-name">
            <span className="db-prefix">{content.districtBarPrefix}</span>
            {content.districtBarName} <strong>{content.districtBarShort}</strong>
          </span>
          <span className="district-colleges">
            {content.districtColleges.map((col) => (
              <span key={col}>{col}</span>
            ))}
          </span>
        </div>
      </div>

      {/* TOP BAR */}
      <header className="topbar">
        <div className="topbar-inner">
          <Link href={prefix} className="brand">
            <img src={tenant.theme.logoUrl} alt="" />
            <span>{tenant.name}</span>
          </Link>
          <nav className="nav">
            <a href="#about">About</a>
            <a href="#room">What to Pitch</a>
            <a href="#timeline">Timeline</a>
            <a href="#agenda">Agenda</a>
            <a href="#prizes">Prizes</a>
            <a href="#scoring">Scoring</a>
            <a href="#finalists">Results</a>
            {content.gallery.length > 0 && <a href="#gallery">Gallery</a>}
            <a href="#faq">FAQ</a>
          </nav>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {user ? (
              <Link
                href={
                  roles?.isAdmin
                    ? `${prefix}/admin`
                    : roles?.isJudge
                    ? `${prefix}/judge`
                    : roles?.isScreener
                    ? `${prefix}/screen`
                    : `${prefix}/dashboard`
                }
                className="cta-btn ghost sm"
              >
                Dashboard
              </Link>
            ) : (
              <Link
                href={`/login?next=${encodeURIComponent(`${prefix}/dashboard`)}&tenant=${encodeURIComponent(tenant.slug)}`}
                className="cta-btn ghost sm"
              >
                Sign in
              </Link>
            )}
            <Link href={primaryCta.href} className="cta-btn sm">
              {primaryCta.label}
            </Link>
          </div>
        </div>
      </header>

      {/* HERO */}
      <section className="hero" style={{ borderTop: "none" }}>
        <div className="hero-grid">
          <div className="hero-left">
            <div className="eyebrow">
              {content.heroEyebrowSuffix} · {activeCycle?.year ?? ""}
            </div>
            <h1>
              {content.heroTitleTop}
              <br />
              <span className="accent">{content.heroTitleAccent}</span>
            </h1>
            <p className="hero-lede">{content.heroLede}</p>
            <div className="hero-actions">
              {activeCycle?.peoplesChoiceOpen && (
                <Link href={`${prefix}/vote`} className="cta-btn lg">
                  Vote for People&apos;s Choice →
                </Link>
              )}
              {applicationsOpen ? (
                <Link href={`${prefix}/apply`} className="cta-btn lg">
                  Start Your Application →
                </Link>
              ) : currentFinalists.length > 0 ? (
                <a href="#current-finalists" className="cta-btn lg">
                  Meet the {activeCycle?.year} Finalists →
                </a>
              ) : (
                <a href="#finalists" className="cta-btn lg">
                  See the Winners
                </a>
              )}
              <a
                href={content.discordUrl}
                className="cta-btn ghost lg"
                target="_blank"
                rel="noopener noreferrer"
              >
                Join the Discord
              </a>
              <Link href={`${prefix}/dashboard`} className="cta-btn ghost lg">
                Applicant Portal
              </Link>
            </div>
            {content.deckTemplateUrl && (
              <p className="hero-start">
                <b>Start here</b> Never built a pitch deck?{" "}
                <a
                  href={content.deckTemplateUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open the 10-slide pitch deck template →
                </a>{" "}
                {content.deckTemplateNote}
              </p>
            )}
          </div>
          <aside className="hero-right">
            <div className="save-the-date">
              <div className="label">
                {activeCycle?.year ?? ""} Final · {phase.toUpperCase()}
              </div>
              <div className="day">
                {activeCycle?.finalDayShort || "TBD"}
                <small>{activeCycle?.finalDaySub || ""}</small>
              </div>
              <div className="where">
                <strong>{activeCycle?.venue || tenant.name}</strong>
                {activeCycle?.pitchFormatLabel}
                <br />
                Open to the public · Live People&apos;s Choice voting
              </div>
            </div>
          </aside>
        </div>
      </section>
      <div className="wave-bar" />

      {/* KEY DATES RAIL */}
      {activeCycle && (
        <section className="dates">
          <div className="dates-grid">
            <div className="date-cell">
              <div className="step">Application</div>
              <h3>Submit your idea</h3>
              <div className="when">
                {activeCycle.deadlineAt
                  ? `Due ${new Intl.DateTimeFormat("en-US", {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                      timeZone: "America/Los_Angeles",
                    }).format(activeCycle.deadlineAt)} PT`
                  : "Deadline TBA"}
              </div>
              <p>
                Short description + PDF pitch deck up to {activeCycle.maxSlides}{" "}
                slides.
              </p>
              <p className="cell-link">
                <Link href={`${prefix}/apply`}>
                  {phase === "open" ? "Open application →" : "View portal →"}
                </Link>
              </p>
            </div>
            <div className="date-cell">
              <div className="step">Screening</div>
              <h3>{activeCycle.maxFinalists} finalists</h3>
              <div className="when">
                {activeCycle.finalistsAnnouncedAt
                  ? `Announced ${new Intl.DateTimeFormat("en-US", {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      timeZone: "America/Los_Angeles",
                    }).format(activeCycle.finalistsAnnouncedAt)}`
                  : "TBA"}
              </div>
              <p>
                Two screeners score every application on a 50-point rubric,
                without seeing each other&apos;s scores. The organizers choose the
                finalists with those scores in view. Finalists get two weeks of
                mentoring.
              </p>
            </div>
            <div className="date-cell">
              <div className="step">Final</div>
              <h3>Pitch day</h3>
              <div className="when">
                {activeCycle.finalDateLabel || "Date TBA"}
              </div>
              <p>
                {activeCycle.pitchFormatLabel}. Audience votes live for
                People&apos;s Choice.
              </p>
              <p className="cell-link">
                <Link href={activeCycle.peoplesChoiceOpen ? `${prefix}/vote` : "#gallery"}>
                  {activeCycle.peoplesChoiceOpen
                    ? "Open live ballot →"
                    : "See past finals →"}
                </Link>
              </p>
            </div>
          </div>
        </section>
      )}

      {/* ABOUT */}
      <section id="about" className="m-section">
        <div className="wrap">
          <div className="section-head">
            <h2>{content.aboutHeading}</h2>
          </div>
          <div className="about-body">
            <div />
            <div className="about-prose">
              <p className="lead">{content.aboutLead}</p>
              {content.aboutParagraphs.map((para, i) => (
                <p key={i}>{para}</p>
              ))}
              <div className="cities">
                <div className="label">Eligible enrollment</div>
                <ul className="city-list">
                  {content.enrollmentChips.map((chip) => (
                    <li
                      key={chip.label}
                      className={chip.featured ? "dvc" : undefined}
                    >
                      {chip.label}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* THE ROOM */}
      <section id="room" className="m-section">
        <div className="wrap">
          <div className="section-head">
            <h2>{content.roomHeading}</h2>
          </div>
          <div className="valley-statement">
            <div>
              <div className="vs-big">{content.valleyBig}</div>
              <div className="vs-places">{content.valleyPlaces}</div>
            </div>
            <div className="vs-body">
              {content.valleyBody.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </div>
          <div className="kinds">
            <div className="kinds-head">
              <div className="mono-tag">Examples</div>
              <h3>{content.kindsHeading}</h3>
              <p>{content.kindsBody}</p>
            </div>
            <div className="kinds-cols">
              <div className="kind-col main">
                <div className="kind-label">{content.mainStreetLabel}</div>
                <ul>
                  {content.mainStreetItems.map((it) => (
                    <li key={it}>{it}</li>
                  ))}
                </ul>
              </div>
              <div className="kind-col tech">
                <div className="kind-label">{content.techLabel}</div>
                <ul>
                  {content.techItems.map((it) => (
                    <li key={it}>{it}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* TIMELINE */}
      {activeCycle && activeCycle.timeline.length > 0 && (
        <section id="timeline" className="m-section">
          <div className="wrap">
            <div className="section-head">
              <h2>Key dates</h2>
            </div>
            <div>
              {currentTimeline(activeCycle.timeline).map((row, idx) => (
                <div
                  key={idx}
                  className={`tl-row${row.highlight ? " highlight" : ""}`}
                >
                  <div className="tl-date">
                    {row.dateLabel}
                    <small>{row.subLabel}</small>
                  </div>
                  <div className="tl-body">
                    <h4>{row.title}</h4>
                    <p>{row.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* AGENDA */}
      {activeCycle && activeCycle.agenda.length > 0 && (
        <section id="agenda" className="m-section">
          <div className="wrap">
            <div className="section-head">
              <h2>Final day schedule</h2>
            </div>
            <div>
              <p className="agenda-meta">
                {activeCycle.finalMetaLine || activeCycle.venue}
              </p>
              {activeCycle.agenda.map((item, idx) => (
                <div key={idx} className="tl-row">
                  <div className="tl-date">{item.time}</div>
                  <div className="tl-body">
                    <h4>{item.title}</h4>
                    {item.detail && <p>{item.detail}</p>}
                    {item.title.toLowerCase().includes("keynote") &&
                      activeCycle.keynote && (
                        <div className="keynote">
                          {activeCycle.keynote.photoUrl && (
                            <img
                              src={activeCycle.keynote.photoUrl}
                              alt={activeCycle.keynote.name}
                            />
                          )}
                          <div>
                            <div className="k-label">Keynote</div>
                            <div className="k-name">
                              {activeCycle.keynote.name}
                            </div>
                            <div className="k-role">
                              {activeCycle.keynote.role}
                            </div>
                          </div>
                        </div>
                      )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* PRIZES */}
      {activeCycle && activeCycle.prizes.length > 0 && (
        <section id="prizes" className="m-section">
          <div className="wrap">
            <div className="section-head">
              <h2>Prizes</h2>
            </div>
            <div className="prizes-grid">
              {activeCycle.prizes.map((p) => (
                <div
                  key={p.rank}
                  className={`prize${p.featured ? " first" : ""}`}
                >
                  <div className="place">{p.placeLabel}</div>
                  <div className="amount">
                    <sup>$</sup>
                    {p.amount}
                  </div>
                  <div className="name">{p.title}</div>
                  <p>{p.description}</p>
                  {p.sponsorLogoUrl && (
                    <div className="sponsor">
                      <div className="sponsor-label">
                        Sponsored by {p.sponsorName}
                      </div>
                      <div className="sponsor-logo">
                        <img src={p.sponsorLogoUrl} alt={p.sponsorName ?? ""} />
                      </div>
                    </div>
                  )}
                  {p.sponsorWanted && (
                    <div className="sponsor">
                      <div className="sponsor-label">Sponsor wanted</div>
                      <a
                        className="sponsor-open"
                        href={`mailto:${content.contactEmail}?subject=Sponsoring%20the%20third-place%20prize`}
                      >
                        Sponsor this prize →
                      </a>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* JUDGES */}
      <section id="judges" className="m-section">
        <div className="wrap">
          <div className="section-head">
            <h2>Judges and scoring</h2>
          </div>
          <div className="two-col">
            <div>
              <div className="mono-tag" style={{ marginBottom: 20 }}>
                Past &amp; panel judges
              </div>
              <ul className="panel-list">
                {content.pastJudges.map((j) => (
                  <li key={j.name}>
                    <div className="who">{j.name}</div>
                    <div className="what">{j.role}</div>
                  </li>
                ))}
              </ul>
              <p
                style={{
                  marginTop: 18,
                  color: "var(--ink-3)",
                  fontSize: 13,
                  fontFamily: "var(--narrow)",
                }}
              >
                {content.pastJudgesNote}
              </p>
            </div>
            <div>
              <div className="mono-tag" style={{ marginBottom: 20 }}>
                How scoring works
              </div>
              <ul className="panel-list">
                <li>
                  <div className="who">Two scored rounds</div>
                  <div className="what">
                    Screening application, then the live final
                  </div>
                </li>
                <li>
                  <div className="who">{screeningMax} points each</div>
                  <div className="what">Five categories, 10 points apiece</div>
                </li>
                <li>
                  <div className="who">Screening</div>
                  <div className="what">
                    Two screeners per entry. They don&apos;t see each other&apos;s
                    scores
                  </div>
                </li>
                <li>
                  <div className="who">The final</div>
                  <div className="what">
                    {activeCycle?.maxFinalists ?? 10} finalists, scored live
                  </div>
                </li>
                <li>
                  <div className="who">Finalists and winners</div>
                  <div className="what">
                    The organizers choose the finalists with the screeners&apos;
                    scores in view, and make the final decision on all winners
                  </div>
                </li>
                <li>
                  <div className="who">Separate scores</div>
                  <div className="what">
                    Screening results do not carry into the final
                  </div>
                </li>
                <li>
                  <div className="who">People&apos;s Choice</div>
                  <div className="what">
                    Live audience vote, separate from the rubric
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* SCORING RUBRICS */}
      {activeCycle && (
        <section id="scoring" className="m-section">
          <div className="wrap">
            <div className="section-head">
              <h2>Scoring rubrics</h2>
            </div>
            <p className="rubric-lede">
              Screeners use the first rubric for every submitted application.
              Judges use the second rubric live on stage. Each round is worth{" "}
              {screeningMax} points.
            </p>
            <p className="rubric-lede" style={{ marginBottom: 36 }}>
              <strong>
                All {activeCycle.maxFinalists} finalists start the final at
                zero.
              </strong>{" "}
              The organizers choose the finalists with the screening scores in view.
              Those scores do not carry over.
            </p>

            <div className="rules-strip">
              <div className="mono-tag">Entry rules</div>
              <ul>
                <li>
                  <b>Enrollment</b> Current enrollment at any eligible college
                  or non-credit Community Education class.
                </li>
                <li>
                  <b>Phone number</b> Optional. If you add one, organizers may
                  call you about your application.
                </li>
                <li>
                  <b>What you submit</b> A short description plus a PDF deck of
                  no more than {activeCycle.maxSlides} slides.
                </li>
                <li>
                  <b>Team size</b> No more than {activeCycle.maxTeamSize} people
                  per team. Solo founders welcome.
                </li>
                <li>
                  <b>Existing businesses</b> Eligible under $
                  {activeCycle.existingBusinessCapUsd.toLocaleString()} in total
                  assets or annual revenue.
                </li>
                <li>
                  <b>Multiple entries</b> Allowed; finalists pitch only once on
                  stage.
                </li>
              </ul>
            </div>

            <div className="rubric">
              <div className="rubric-head">
                <div>
                  <div className="stage">Round one · Initial screening</div>
                  <h3>Elevator pitch</h3>
                </div>
                <div className="max">
                  {screeningMax}
                  <span>pts</span>
                </div>
              </div>
              <div className="rubric-who">
                <strong>All applicants</strong> Review of description and PDF deck
                (up to {activeCycle.maxSlides} slides). Screeners don&apos;t see each
                other&apos;s scores.
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>Description</th>
                    <th style={{ textAlign: "right" }}>Points</th>
                  </tr>
                </thead>
                <tbody>
                  {activeCycle.screeningRubric.map((c) => (
                    <tr key={c.key}>
                      <th>{c.label}</th>
                      <td className="desc">{c.description}</td>
                      <td className="pts">{c.maxPoints}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>Total points</th>
                    <td />
                    <td className="pts">{screeningMax}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="rubric final">
              <div className="rubric-head">
                <div>
                  <div className="stage">Round two · Live final</div>
                  <h3>Final presentations</h3>
                </div>
                <div className="max">
                  {finalMax}
                  <span>pts</span>
                </div>
              </div>
              <div className="rubric-who">
                <strong>Finalists only</strong> Scored live on stage by the
                judging panel.
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>Description</th>
                    <th style={{ textAlign: "right" }}>Points</th>
                  </tr>
                </thead>
                <tbody>
                  {activeCycle.finalRubric.map((c) => (
                    <tr key={c.key}>
                      <th>{c.label}</th>
                      <td className="desc">{c.description}</td>
                      <td className="pts">{c.maxPoints}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>Total points</th>
                    <td />
                    <td className="pts">{finalMax}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* CURRENT FINALISTS SHOWCASE (mentoring / final before results published) */}
      {showCurrentFinalists && activeCycle && currentFinalists.length > 0 && (
        <section id="current-finalists" className="m-section">
          <div className="wrap">
            <div className="section-head">
              <h2>
                {activeCycle.year}{" "}
                <span className="accent">Finalists</span>
              </h2>
            </div>
            <div className="year-block" style={{ marginBottom: 0 }}>
              <div className="year-head">
                <div className="y">{activeCycle.year}</div>
                <div className="label">
                  {activeCycle.phase === "final"
                    ? "Live Final Lineup"
                    : "Selected Finalists"}
                </div>
                <div className="meta">
                  {activeCycle.finalMetaLine || activeCycle.venue}
                </div>
              </div>
              <div className="finalist-grid">
                {currentFinalists.map((f) => (
                  <div key={f.id} className="finalist">
                    <div className="rank-badge">
                      {f.pitchOrder ? `Pitch #${f.pitchOrder}` : "Finalist"}
                    </div>
                    <h4>{f.businessName}</h4>
                    <p>{f.summary}</p>
                    {f.youtubeVideoUrl && (
                      <div style={{ marginTop: 8 }}>
                        <a
                          href={f.youtubeVideoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            color: "var(--green)",
                            fontFamily: "var(--narrow)",
                            fontWeight: 700,
                            fontSize: 13,
                            letterSpacing: "0.06em",
                            textTransform: "uppercase",
                          }}
                        >
                          Watch 1-min video →
                        </a>
                      </div>
                    )}
                    {(f.founders || f.college) && (
                      <div className="by">
                        {[f.founders, f.college].filter(Boolean).join(" · ")}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* FINALISTS ARCHIVE */}
      {archiveBlocks.length > 0 && (
        <section id="finalists" className="m-section">
          <div className="wrap">
            <div className="section-head">
              <h2>
                Winners <span className="accent">&amp; finalists</span>
              </h2>
            </div>
            {archiveBlocks.map((block) => (
              <div key={block.year} className="year-block">
                <div className="year-head">
                  <div className="y">{block.year}</div>
                  <div className="label">{block.label}</div>
                  <div className="meta">{block.meta}</div>
                </div>
                <div className="finalist-grid">
                  {block.entries.map((entry) => (
                    <div
                      key={`${block.year}-${entry.teamName}`}
                      className={`finalist ${entry.awardKind ?? "finalist"}`}
                    >
                      <div className="rank-badge">{entry.badge}</div>
                      {entry.secondBadge && <div className="rank-badge">{entry.secondBadge}</div>}
                      <h4>{entry.teamName}</h4>
                      <p>{entry.description}</p>
                      {(entry.founders || entry.collegeOrCity) && (
                        <div className="by">
                          {[entry.founders, entry.collegeOrCity]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* GALLERY */}
      {content.gallery.length > 0 && (
        <section id="gallery" className="m-section">
          <div className="wrap">
            <div className="section-head">
              <h2>Photos from the competition</h2>
            </div>
            <GalleryLightbox items={content.gallery} />
          </div>
        </section>
      )}

      {/* RESOURCES */}
      {content.resources.length > 0 && (
        <section id="resources" className="m-section">
          <div className="wrap">
            <div className="section-head">
              <h2>Pitch resources</h2>
            </div>
            <ul className="resources-list">
              {content.resources.map((r) => (
                <li key={r.title}>
                  <a href={r.url} target="_blank" rel="noopener noreferrer">
                    <span className="r-title">{r.title}</span>
                    <span className="r-desc">{r.description}</span>
                    <span className="r-go">{r.ctaLabel}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* FAQ */}
      {content.faqs.length > 0 && (
        <section id="faq" className="m-section">
          <div className="wrap">
            <div className="section-head">
              <h2>Frequently asked questions</h2>
            </div>
            <div className="faq" style={{ maxWidth: 920, marginLeft: "auto" }}>
              {content.faqs.map((faq) => (
                <details key={faq.question}>
                  <summary>{faq.question}</summary>
                  <p>{faq.answer}</p>
                  {faq.flyerLinks && tenant.slug === "4cd" && (
                    <ul className="flyer-links">
                      <li>
                        <a href="/flyers/4cd-pitch-flyer-full.jpg" download>
                          <b>Full-page flyer</b> 8.5×11in JPEG, 300 dpi
                        </a>{" "}
                        · <a href="/flyers/flyer-full.html">HTML version</a>
                      </li>
                      <li>
                        <a href="/flyers/4cd-pitch-flyer-quarter.jpg" download>
                          <b>Quarter-page handbills</b> four per sheet
                        </a>{" "}
                        · <a href="/flyers/flyer-quarter.html">HTML version</a>
                      </li>
                      <li>
                        <a href="/slides/" target="_blank" rel="noopener noreferrer">
                          <b>Slide deck</b> 11 slides, 16:9
                        </a>
                      </li>
                      <li>
                        <a href="/flyers/4cd-pitch-screen-slide.png" download>
                          <b>Screen slide</b> 3200×1800 PNG
                        </a>{" "}
                        · <a href="/flyers/screen-slide.html">HTML version</a>
                      </li>
                    </ul>
                  )}
                </details>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* COMMUNITY */}
      <section id="community" className="m-section community">
        <div className="wrap">
          <div className="community-inner">
            <div>
              <div className="mono-tag">Free to join</div>
              <h2>{content.communityHeading}</h2>
              <p>{content.communityBody}</p>
              <ul className="community-list">
                {content.communityBullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
              <div className="apply-actions">
                <a
                  href={content.discordUrl}
                  className="cta-btn lg"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Join the Discord →
                </a>
                {content.weeklyZoomUrl && (
                  <a
                    href={content.weeklyZoomUrl}
                    className="cta-btn ghost lg"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {content.weeklyZoomLabel}
                  </a>
                )}
              </div>
            </div>
            <div className="community-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
              </svg>
            </div>
          </div>
        </div>
      </section>

      {/* APPLY CTA */}
      <section className="apply-band">
        <div className="wrap">
          <div className="deadline">
            {activeCycle?.year} · {phase.toUpperCase()}
          </div>
          <h2>Ready to pitch your idea?</h2>
          <p>
            Create a persistent student account and submit your deck directly in
            the portal.
          </p>
          <div className="apply-actions">
            <Link href={`${prefix}/apply`} className="cta-btn lg">
              {phase === "open" ? "Apply Now →" : "Open Portal →"}
            </Link>
            <Link
              href={`/login?next=${encodeURIComponent(`${prefix}/dashboard`)}&tenant=${encodeURIComponent(tenant.slug)}`}
              className="cta-btn ghost lg"
            >
              Sign In
            </Link>
            {content.deckTemplateUrl && (
              <a
                href={content.deckTemplateUrl}
                className="cta-btn ghost lg"
                target="_blank"
                rel="noopener noreferrer"
              >
                Get Deck Template
              </a>
            )}
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="site-footer">
        <div className="wrap">
          <div className="foot-grid">
            <div>
              <div className="foot-brand">
                <img src={tenant.theme.logoLightUrl} alt="" />
                <span className="t">{tenant.name}</span>
              </div>
              <p
                style={{
                  maxWidth: "48ch",
                  margin: 0,
                  color: "var(--periwinkle-soft)",
                  fontSize: 13,
                  fontFamily: "var(--narrow)",
                }}
              >
                {content.footerNote}
              </p>
            </div>
            <div>
              <h5>Portals</h5>
              <ul>
                <li>
                  <Link href={`${prefix}/dashboard`}>Applicant Dashboard</Link>
                </li>
                <li>
                  <Link href={`${prefix}/apply`}>Apply</Link>
                </li>
                <li>
                  <Link href={`${prefix}/screen`}>Screener Portal</Link>
                </li>
                <li>
                  <Link href={`${prefix}/judge`}>Judge Scoring</Link>
                </li>
                <li>
                  <Link href={`${prefix}/vote`}>People&apos;s Choice</Link>
                </li>
                <li>
                  <Link href={`${prefix}/admin`}>Organizer Admin</Link>
                </li>
              </ul>
            </div>
            <div>
              <h5>Contact</h5>
              <ul>
                <li>{content.contactOrg}</li>
                {content.contactAddressLines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
                <li>
                  <a href={`mailto:${content.contactEmail}`}>
                    {content.contactEmail}
                  </a>
                </li>
                <li>
                  <a
                    href={content.discordUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Join the Discord →
                  </a>
                </li>
              </ul>
            </div>
          </div>
          <div className="foot-bottom">
            <div>© {new Date().getFullYear()} {tenant.name}</div>
            {showLegal && (
              <div>
                <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link>
              </div>
            )}
            <div>Multi-tenant handle: /{tenant.slug}</div>
          </div>
        </div>
      </footer>
    </div>
  );
}
