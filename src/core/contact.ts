// email and phone values: telling a usable one from a typo, and the link that opens the system's mail or call app
import type { PropType, PropValue } from './model';

// characters that break a mailto: link or a header of the mail written from it are left out of both halves
// the last part is letters, or the xn-- form of a name such as .рф
const EMAIL =
  /^[^\s@<>()[\]\\,;:"?#&%/]+@(?:[^\s@<>()[\]\\,;:"?#&%/.]+\.)+(?:[^\s@<>()[\]\\,;:"?#&%/.\d]{2,}|xn--[a-z\d-]+)$/iu;
const PHONE = /^\+?[\d\s().-]+$/;

export function validEmail(text: string): boolean {
  return EMAIL.test(text.trim());
}

// digits with the spaces, dots, dashes and brackets people write them with, and a + for the country.
// three digits is enough for an emergency number, twenty is past any real one
export function validPhone(text: string): boolean {
  const trimmed = text.trim();
  if (!PHONE.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '').length;
  return digits >= 3 && digits <= 20;
}

// whether a value of an email or phone property is one its app can open, empty counts as fine
export function validContact(type: PropType, value: PropValue): boolean {
  if (value === null || value === '') return true;
  if (typeof value !== 'string') return false;
  if (type === 'email') return validEmail(value);
  if (type === 'phone') return validPhone(value);
  return true;
}

// the mailto: or tel: link for a value, null when the value would not reach anyone
export function contactHref(type: PropType, value: PropValue): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (type === 'email') return validEmail(text) ? `mailto:${text}` : null;
  // the call app wants the number alone, the way it is dialled. a (0) after the country code is only dialled
  // from inside the country, so it is left out
  if (type === 'phone') {
    if (!validPhone(text)) return null;
    const number = text.startsWith('+') ? text.replace(/\(\s*0\s*\)/g, '') : text;
    return `tel:${number.replace(/[^\d+]/g, '')}`;
  }
  return null;
}

// a phone number in a column of values, strict enough that years, versions, addresses of computers and plain
// numbers stay what they are: a country code, an area code in brackets, or a whole national number
function looksLikePhone(text: string): boolean {
  if (!validPhone(text) || text.includes('.')) return false;
  const digits = text.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15 && (text.startsWith('+') || text.includes('(') || digits >= 10);
}

// email or phone when every value of a column is one, used when a column's type is picked from its values
export function contactType(texts: string[]): 'email' | 'phone' | null {
  if (texts.length === 0) return null;
  if (texts.every(validEmail)) return 'email';
  if (texts.every((text) => looksLikePhone(text.trim()))) return 'phone';
  return null;
}
