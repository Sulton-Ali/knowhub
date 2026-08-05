import { createHash } from 'node:crypto';

/**
 * Characters dropped outright (not replaced with a hyphen) while slugifying.
 *
 * The two Uzbek Latin "tutuq belgisi" (okina) codepoints — U+02BB and U+02BC —
 * are modifier letters used inside the digraphs `oʻ`/`gʻ`, not apostrophes.
 * Real Uzbek titles mix both codepoints for the same sound depending on the
 * keyboard used, so both must fold to the same result. Common apostrophe
 * look-alikes (curly and straight) are dropped the same way so an English
 * contraction like "teacher's" becomes "teachers", not "teacher-s".
 */
const DROPPED_CHARACTERS = new Set([
  'ʻ', // MODIFIER LETTER TURNED COMMA (Uzbek okina, e.g. "oʻ")
  'ʼ', // MODIFIER LETTER APOSTROPHE (Uzbek okina, e.g. "oʼ")
  '‘', // LEFT SINGLE QUOTATION MARK
  '’', // RIGHT SINGLE QUOTATION MARK
  "'", // APOSTROPHE
]);

/**
 * Practical Russian Cyrillic → Latin transliteration (the common web
 * convention, e.g. GOST 7.79 System B). Applied before ASCII folding so a
 * Cyrillic title does not collapse to nothing — stripping non-ASCII
 * characters instead of transliterating them would turn "Привет" into an
 * empty string, which is wrong.
 */
const CYRILLIC_TRANSLITERATION: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'yo',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'c',
  ч: 'ch',
  ш: 'sh',
  щ: 'sch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
};

/**
 * Deterministic fallback for a title with no sluggable characters left after
 * transliteration (e.g. punctuation-only, or emoji-only). Hashing the
 * original title — never a random suffix or timestamp — keeps the function
 * pure: the same untransliterable title always yields the same slug, and a
 * later task's `UNIQUE (locale, slug)` collision on a *resubmitted* title
 * still means something (409 SLUG_TAKEN), while two different meaningless
 * titles do not needlessly collide with each other.
 */
function fallbackSlug(title: string): string {
  const hash = createHash('sha256').update(title, 'utf8').digest('hex').slice(0, 8);
  return `untitled-${hash}`;
}

/**
 * Turns a content title into a URL-safe, deterministic slug
 * (docs/04-DATA-MODEL.md § 4 `content_translations.slug`, `UNIQUE (locale,
 * slug)`). The same title always produces the same slug — no randomness, no
 * timestamps — because a later task turns a Postgres uniqueness violation
 * into `409 SLUG_TAKEN`, which is only meaningful if resubmitting the same
 * title reliably produces the same slug. Two different titles that reduce to
 * the same words (e.g. differing only in punctuation) are expected to
 * collide; that collision is handled downstream, not here.
 *
 * The transliteration rules (Cyrillic, Uzbek okina) apply uniformly
 * regardless of locale — the two scripts do not overlap, so there is no
 * per-locale branching to do. `locale` still scopes *where* the resulting
 * slug must be unique (the database constraint is per locale), so callers
 * generate one slug per `content_translations` row.
 */
export function generateSlug(title: string): string {
  const normalized = title.normalize('NFC').toLowerCase();

  const transliterated = Array.from(normalized)
    .map((char) => {
      if (DROPPED_CHARACTERS.has(char)) {
        return '';
      }
      return CYRILLIC_TRANSLITERATION[char] ?? char;
    })
    .join('');

  const slug = transliterated.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  return slug.length > 0 ? slug : fallbackSlug(title);
}
