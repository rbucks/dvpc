import type { CycleTimelineItem } from "@/db/schema";
import type { TenantMarketingContent } from "@/lib/domain/tenant";

/*
 * Schools and competitions keep their own copy of the public texts, made when they were
 * created. Those copies can still say that a phone number must be confirmed with a code,
 * that the highest scores advance, or name only part of what may be used for promotion.
 * These functions show the current wording instead, only where the stored text is still
 * exactly what the app wrote. Anything an organizer has changed is left alone.
 */

const RETIRED: [RegExp, string][] = [
  [
    /^(You can enter with any kind of business idea if you’re taking a 4CD class, including a non-credit Community Education class\. Create an account), verify your phone, (and pitch your idea to the Diablo Valley\.)$/,
    "$1 $2",
  ],
  [
    /^(Welcome to .+\. Create an account), verify your mobile number, (and submit your pitch deck\.)$/,
    "$1 $2",
  ],
  [
    /^Create your account, verify your mobile number via SMS code, (and submit a short business description plus a PDF deck of up to 15 slides\.)$/,
    "Create your account $1",
  ],
  [
    /^(Two screeners review each application\. )The 10 teams with the highest scores advance and submit a final deck\. (They can also submit an optional one-minute public YouTube video\.)$/,
    "$1The organizers choose the 10 finalists with those scores in view. Finalists submit a final deck. $2",
  ],
];

const RETIRED_QUESTION = "Why do I need to verify my phone number?";
const RETIRED_ANSWERS = [
  "We confirm every applicant's mobile number with a quick one-time SMS code before you submit so organizers can reach you quickly about screening updates, finalist notifications, mentoring schedules, or event-day logistics.",
  "We confirm every applicant's mobile number with a quick SMS code so organizers can reach you about screening updates, finalist selection, and event-day logistics.",
];

export const PHONE_FAQ = {
  question: "Do I have to give a phone number?",
  answer:
    "No, it's optional. If you add one, organizers may call you about your application. You can add, change, or remove it on your account page.",
};

export const ENTRIES_ANSWER =
  "Yes, you can submit multiple applications. You can pitch only once at the final, on your own or with a team. If more than one of your entries is chosen for the final, choose one to present in your dashboard.";

/** The same list as in the application form (ApplicationFormClient). */
export const OWNERSHIP_ANSWER =
  "Yes. You retain 100% ownership of your venture, IP, and equity. The competition takes no equity, no fees, and no rights to your work. You grant us the right to use your team or business name, logo, summary, founders' names, college, and video link for promotional purposes only.";

/** Answers replaced since, each with the one shown now. The question stays the same. */
const REPLACED_ANSWERS = new Map([
  [
    "Yes, you can submit multiple applications. You can pitch only once at the final, on your own or with a team. If more than one of your entries makes the top 10, choose one to present in your dashboard.",
    ENTRIES_ANSWER,
  ],
  [
    "Yes. You retain 100% ownership of your venture, IP, and equity. The competition takes no equity, no fees, and no rights to your work. You grant us the right to use your name, logo, and pitch summary for promotional purposes only.",
    OWNERSHIP_ANSWER,
  ],
]);

function currentText(text: string): string {
  const match = RETIRED.find(([pattern]) => pattern.test(text));
  return match ? text.replace(match[0], match[1]) : text;
}

export function currentContent(content: TenantMarketingContent): TenantMarketingContent {
  return {
    ...content,
    heroLede: currentText(content.heroLede),
    faqs: content.faqs.map((faq) =>
      faq.question === RETIRED_QUESTION && RETIRED_ANSWERS.includes(faq.answer)
        ? { ...faq, ...PHONE_FAQ }
        : { ...faq, answer: REPLACED_ANSWERS.get(faq.answer) ?? faq.answer }
    ),
  };
}

export const currentTimeline = (timeline: CycleTimelineItem[]): CycleTimelineItem[] =>
  timeline.map((item) => ({ ...item, description: currentText(item.description) }));

export const withCurrentTimeline = <T extends { timeline: CycleTimelineItem[] }>(cycle: T): T => ({
  ...cycle,
  timeline: currentTimeline(cycle.timeline),
});
