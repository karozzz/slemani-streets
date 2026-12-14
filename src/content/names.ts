/**
 * Character-name moderation (shared by the creator UI and the `/api` server functions, so this file has no local
 * imports). The blocklist below holds slurs, sexual and obscene words and staff impersonation in English, Sorani
 * Kurdish and Arabic; it exists only to keep player names clean. Entries are matched inside the normalized name, so
 * they are whole words or long fragments: anything short enough to appear in an ordinary Kurdish, Arabic or English
 * name is deliberately left out.
 */

/** Length limits of a character name; mirrors `CharacterSchema.shape.name`. */
export const NAME_RULES = { min: 2, max: 20 } as const;

/** Moderation list. Written as plain text; compared after `normalizeName`. */
export const NAME_BLOCKLIST: readonly string[] = [
  // English: obscenities and sexual words
  'fuck',
  'motherfucker',
  'bullshit',
  'shithead',
  'shitface',
  'asshole',
  'arsehole',
  'bitch',
  'bastard',
  'whore',
  'slut',
  'cocksucker',
  'dickhead',
  'pussy',
  'penis',
  'vagina',
  'wanker',
  'jerkoff',
  'blowjob',
  'handjob',
  'dildo',
  'porn',
  'nudes',
  'sexy',
  'xxx',
  'rapist',
  'pedophile',
  'paedophile',
  'retard',
  // English: ethnic, racial and sectarian slurs
  'nigger',
  'nigga',
  'kike',
  'faggot',
  'chink',
  'wetback',
  'towelhead',
  'raghead',
  'sandnigger',
  // Hate and extremist names
  'hitler',
  'daesh',
  'binladen',
  // Staff impersonation
  'admin',
  'moderator',
  'gamemaster',
  // Sorani Kurdish (Arabic script)
  'قەحبە',
  'جندە',
  'کوسمک',
  'کوسەمک',
  'کێرم',
  'گوخۆر',
  'سەگباب',
  'کوڕی سەگ',
  'سیکس',
  'لاشە فرۆش',
  // Arabic
  'ابن الكلب',
  'ابن الشرموطة',
  'شرموطة',
  'عاهرة',
  'قحبة',
  'منيوك',
  'كس امك',
  'كسمك',
  'كس اختك',
  'ديوث',
  'خنيث',
  'رافضي',
  'روافض',
  'نواصب',
  'سكس',
];

/** Characters that split words: whitespace, invisible format characters and the punctuation names may contain. */
const SEPARATORS = /[\p{Cf}\s._'-]/u;
const MARKS = /[\p{M}ـ]/gu;

/** Leetspeak digits and symbols. `1` stands for both `i` and `l`, so both readings are checked. */
const LEET: Readonly<Record<string, string>> = {
  '0': 'o',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
  '@': 'a',
  $: 's',
};

/** Cyrillic and Greek letters that look like Latin ones (after lowercasing), plus Latin letters NFD does not split. */
const HOMOGLYPHS: Readonly<Record<string, string>> = {
  а: 'a',
  в: 'b',
  е: 'e',
  ё: 'e',
  к: 'k',
  м: 'm',
  н: 'h',
  о: 'o',
  р: 'p',
  с: 'c',
  т: 't',
  у: 'y',
  х: 'x',
  і: 'i',
  ї: 'i',
  ј: 'j',
  ѕ: 's',
  ԁ: 'd',
  ӏ: 'l',
  α: 'a',
  β: 'b',
  ε: 'e',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  χ: 'x',
  ı: 'i',
  ł: 'l',
  ø: 'o',
  ß: 'ss',
};

/**
 * Arabic-script letter variants merged to one form: Arabic and Kurdish yeh, kaf and heh, alef wasla, and the Sorani
 * letters with extra marks (ڕ ڵ ێ ۆ) that a player could swap for the plain letter to dodge the list.
 */
const SCRIPT_VARIANTS: Readonly<Record<string, string>> = {
  ي: 'ی',
  ى: 'ی',
  ێ: 'ی',
  ك: 'ک',
  ە: 'ه',
  ة: 'ه',
  ہ: 'ه',
  ھ: 'ه',
  ٱ: 'ا',
  ڕ: 'ر',
  ڵ: 'ل',
  ۆ: 'و',
};

function foldChar(ch: string, one: string): string {
  if (ch === '1') return one;
  return LEET[ch] ?? HOMOGLYPHS[ch] ?? SCRIPT_VARIANTS[ch] ?? ch;
}

function fold(s: string): string {
  return s.normalize('NFKC').toLowerCase().normalize('NFD').replace(MARKS, '').normalize('NFC');
}

/** The name as normalized words (`1` read as `one`). */
function wordsOf(s: string, one: string): string[] {
  const words: string[] = [];
  let word = '';
  for (const ch of fold(s)) {
    if (SEPARATORS.test(ch)) {
      if (word) words.push(word);
      word = '';
    } else {
      word += foldChar(ch, one);
    }
  }
  if (word) words.push(word);
  return words;
}

/**
 * Canonical comparison form of a name: NFKC, lowercase, no diacritics or tatweel, common leetspeak and look-alike
 * Cyrillic/Greek letters undone, Arabic-script letter variants merged and every separator or invisible character
 * removed.
 */
export function normalizeName(s: string): string {
  return wordsOf(s, 'i').join('');
}

/** Runs of one letter shortened to a single letter (`fuuuck` → `fuck`). */
function collapseRepeats(s: string): string {
  return s.replace(/(.)\1+/gu, '$1');
}

const NORMALIZED_BLOCKLIST: readonly string[] = NAME_BLOCKLIST.map(normalizeName);
/** Entries with no doubled letter can also be matched against a name whose repeated letters were collapsed. */
const REPEAT_SAFE_BLOCKLIST: readonly string[] = NORMALIZED_BLOCKLIST.filter((e) => collapseRepeats(e) === e);

/**
 * True when `entry` occurs in the joined words in a way that is not an accident of joining two innocent words: inside
 * one word, or starting at the beginning of a word, or ending at the end of one (`f u c k`, `fu ckoff`). A match that
 * starts and ends mid-word across a gap (`Ahmad Mina` → "admin", `Anas Lutfi` → "slut") is ignored.
 */
function containsEntry(words: readonly string[], entry: string): boolean {
  const joined = words.join('');
  const starts: number[] = [];
  const ends: number[] = [];
  let offset = 0;
  for (const word of words) {
    starts.push(offset);
    offset += word.length;
    ends.push(offset);
  }
  for (let at = joined.indexOf(entry); at >= 0; at = joined.indexOf(entry, at + 1)) {
    const end = at + entry.length;
    const first = ends.findIndex((e) => e > at);
    const last = ends.findIndex((e) => e >= end);
    if (first === last || starts[first] === at || ends[last] === end) return true;
  }
  return false;
}

function blocked(words: readonly string[]): boolean {
  if (NORMALIZED_BLOCKLIST.some((entry) => containsEntry(words, entry))) return true;
  const collapsed = words.map(collapseRepeats);
  return REPEAT_SAFE_BLOCKLIST.some((entry) => containsEntry(collapsed, entry));
}

/** Combining marks stacked on one letter; real Arabic/Kurdish/Latin text needs at most two or three. */
const STACKED_MARKS = /\p{M}{4,}/u;

/** False when the name contains a blocklisted word (or is "zalgo" text with marks piled on letters). */
export function isNameAllowed(name: string): boolean {
  if (STACKED_MARKS.test(name.normalize('NFD'))) return false;
  return !blocked(wordsOf(name, 'i')) && !blocked(wordsOf(name, 'l'));
}
