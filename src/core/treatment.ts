/**
 * What an app gets to see of a value. The purpose decides it, never the request: an app that could choose would ask for
 * the first half today and the second half tomorrow. No treatment gives away how long the hidden part is.
 */
export const TREATMENTS = ['clear', 'last4', 'initials', 'email', 'year', 'alias'] as const;
export type Treatment = (typeof TREATMENTS)[number];

const DOTS = '••••';
const letters = (value: string): string[] => Array.from(value);

export function treat(value: string, treatment: Treatment, alias: string): string {
  switch (treatment) {
    case 'clear':
      return value;
    case 'last4': {
      const all = letters(value.replace(/[\s-]/g, ''));
      // Four of six characters is nearly all of it, so a short value isn't shown at all.
      return all.length >= 8 ? DOTS + all.slice(-4).join('') : DOTS;
    }
    case 'initials':
      return value
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 4)
        .map((word) => `${letters(word)[0]?.toLocaleUpperCase('es')}.`)
        .join(' ');
    case 'email': {
      const at = value.lastIndexOf('@');
      return at > 0 ? `${letters(value)[0]}${DOTS}${value.slice(at)}` : DOTS;
    }
    case 'year':
      return /^(\d{4})-\d{2}-\d{2}$/.exec(value)?.[1] ?? DOTS;
    case 'alias':
      return alias;
  }
}
