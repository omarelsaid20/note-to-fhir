/** Checks that what the AI returned is really written in the note. */

export interface Quote {
  text: string;
  start: number;
  end: number;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Finds the quote in the note. Only differences in spaces and line breaks are allowed. */
export function findQuote(note: string, quote: string): Quote | undefined {
  const words = quote.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return undefined;
  const match = new RegExp(words.map(escape).join('\\s+')).exec(note);
  return match ? { text: match[0], start: match.index, end: match.index + match[0].length } : undefined;
}

/** True if the quote contains this whole number: 14 is not in "140". */
export function hasNumber(quote: string, value: number): boolean {
  for (const match of quote.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+/g)) {
    const negative = value < 0 && /[-−]$/.test(quote.slice(0, match.index));
    if (Number(match[0].replaceAll(',', '')) * (negative ? -1 : 1) === value) return true;
  }
  return false;
}

/** True if the quote contains this text as whole words: "C" is not in "cough". */
export function hasText(quote: string, text: string): boolean {
  const pattern = text.trim().split(/\s+/).map(escape).join('\\s+');
  const before = /^\s*[a-z]/i.test(text) ? '(?<![a-z])' : '';
  const after = /[a-z]\s*$/i.test(text) ? '(?![a-z])' : '';
  return pattern !== '' && new RegExp(before + pattern + after, 'i').test(quote);
}
