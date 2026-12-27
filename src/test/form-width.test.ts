import fs from "fs";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ApplicantDashboardClient } from "@/components/ApplicantDashboardClient";
import { ApplicationFormClient } from "@/components/ApplicationFormClient";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

/*
 * Nothing here can measure a page. A grid without columns of its own grows to fit its widest
 * item, which made the application form wider than a phone. So this checks that no such grid
 * is left in the form, or around the entries on the page that confirms a submission.
 */

const app = {
  id: "app_1", businessName: "Delta", summary: "", ideaDescription: "", rationale: "", college: "DVC",
  enrollmentType: "credit", initialDeckUrl: "/x.pdf", initialDeckFilename: "deck.pdf", initialDeckSlideCount: 3,
  isExistingBusiness: true, isRepeatEntrant: true, status: "submitted", cycleYear: 2027, cyclePhase: "applications_open",
  screenerFeedback: [], canEdit: true,
  members: [{ fullName: "A", email: "a@x.edu", college: "DVC", isLead: true }],
};
const common = {
  tenantId: "t", tenantSlug: "4cd", tenantName: "4CD", requirePhoneVerification: false, initialPhoneVerified: false, initialPhoneNumber: null,
};
const html = (part: unknown, props: object) =>
  renderToStaticMarkup(createElement(part as ComponentType<object>, { ...common, ...props }));

it.each([
  ["the application form", 5, () => html(ApplicationFormClient, {
    colleges: ["DVC"], deckTemplateUrl: "#", user: { name: "A", email: "a@x.edu" }, initialApp: app,
    cycle: { year: 2027, phase: "applications_open", maxSlides: 15, maxTeamSize: 5, existingBusinessCapUsd: 1, deadlineLabel: "" },
  })],
  ["the confirmation", 2, () => html(ApplicantDashboardClient, {
    userEmail: "a@x.edu", emailVerified: true, justSubmitted: true, submittedAppId: app.id, activeCycle: null, applications: [app],
  })],
])("%s has only grids that keep to the width of the page", (_name, count, render) => {
  const page = render();
  expect(page).toContain("Delta");
  const growing = (page.match(/<[^>]*display:grid[^>]*>/g) ?? []).filter((tag) => !/grid-template-columns|place-items/.test(tag));
  expect(growing).toEqual([]);
  expect(page.match(/class="[^"]*\bone-column\b/g)).toHaveLength(count);
});

it("the column of such a grid can be narrower than what is in it", () => {
  const css = fs.readFileSync("src/app/globals.css", "utf8");
  expect(css).toMatch(/\.one-column \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\);/);
});
