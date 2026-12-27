/** HTML that is safe to send. Only the `html` tag below makes it. */
export class Html {
  constructor(private readonly value: string) {}
  toString() {
    return this.value;
  }
  toJSON() {
    return this.value;
  }
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};

function render(value: string | number | Html | Html[]): string {
  if (Array.isArray(value)) return value.map(render).join("");
  if (value instanceof Html) return value.toString();
  return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/**
 * Writes the HTML of an email. Every value put into it is escaped, in text and in quoted
 * attributes, unless it was itself made with this tag. sendEmail takes nothing else.
 */
export function html(
  strings: TemplateStringsArray,
  ...values: (string | number | Html | Html[])[]
): Html {
  return new Html(
    strings.reduce((all, part, i) => all + render(values[i - 1]) + part)
  );
}

/** Characters that show nothing, or that turn the direction of the text after them. */
const INVISIBLE = /[\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g;

/** Puts text on one line, without line breaks, control or invisible characters. */
export function oneLine(text: string): string {
  return text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(INVISIBLE, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Use this for every name or title that a person typed. Anyone can sign up with someone
 * else's address, so the reader may be a stranger. Mail programs turn a plain "example.com"
 * into a link, so an invisible space goes where that would happen.
 */
export function typed(text: string): string {
  return oneLine(text)
    .replace(/[.\u3002\uff0e\uff61@](?=\S)/g, "$&\u200b")
    .replace(/:(?=\/)/g, ":\u200b");
}
