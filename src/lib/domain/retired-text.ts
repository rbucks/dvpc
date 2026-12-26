import type { CycleTimelineItem } from "@/db/schema";
import type { TenantMarketingContent } from "@/lib/domain/tenant";

/*
 * Schools and competitions keep their own copy of the public texts, made when they were
 * created. Those copies can still say that a phone number must be confirmed with a code.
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
        : faq
    ),
  };
}

export const currentTimeline = (timeline: CycleTimelineItem[]): CycleTimelineItem[] =>
  timeline.map((item) => ({ ...item, description: currentText(item.description) }));

export const withCurrentTimeline = <T extends { timeline: CycleTimelineItem[] }>(cycle: T): T => ({
  ...cycle,
  timeline: currentTimeline(cycle.timeline),
});
