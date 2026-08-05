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
 * Practical Cyrillic → Latin transliteration (the common web convention,
 * e.g. GOST 7.79 System B) covering both the Russian alphabet and the four
 * Uzbek-specific letters (Ў, Қ, Ғ, Ҳ) that extend it. Applied before ASCII
 * folding so a Cyrillic title does not collapse to nothing — stripping
 * non-ASCII characters instead of transliterating them would turn "Привет"
 * into an empty string, which is wrong.
 *
 * The Uzbek entries (ў, қ, ғ, ҳ) are chosen to agree with how the Uzbek
 * Latin path already folds the same sounds: `DROPPED_CHARACTERS` drops the
 * okina in `oʻ`/`gʻ` and keeps the base letter, so `ў` (the single-character
 * Cyrillic equivalent of the `oʻ` digraph) folds to `o`, and `ғ` (equivalent
 * of `gʻ`) folds to `g`. `қ` folds to `q` (distinct from `к` → `k`, matching
 * Uzbek Latin's Q/K distinction) and `ҳ` folds to `h`. Only the lowercase
 * forms are listed — `generateSlug` lowercases the title first, and standard
 * Unicode case-folding maps the uppercase forms (Ў, Қ, Ғ, Ҳ) to these.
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
  // Uzbek-specific letters (not in the Russian alphabet):
  ў: 'o',
  қ: 'q',
  ғ: 'g',
  ҳ: 'h',
};

/**
 * Deterministic fallback for a title with no sluggable characters left after
 * transliteration (e.g. punctuation-only, or emoji-only). Hashing the
 * original title — never a random suffix or timestamp — keeps the function
 * pure: the same untransliterable title always yields the same slug, and a
 * later task's `UNIQUE (locale, slug)` collision on a *resubmitted* title
 * still means something (409 SLUG_TAKEN), while two different meaningless
 * titles do not needlessly collide with each other.
 *
 * 8 hex chars is 32 bits of the hash. At the content volumes this platform
 * expects, an accidental collision between two different untransliterable
 * titles is negligible; a real collision on the *same* title is the
 * intended, meaningful case handled by `409 SLUG_TAKEN` above.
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
 * regardless of locale — one shared table already covers both the Russian
 * and Uzbek Cyrillic alphabets (Uzbek Cyrillic is the Russian alphabet plus
 * four extra letters, not a disjoint script), so a `locale` parameter would
 * only add branching without changing the result. `locale_code`
 * (docs/04-DATA-MODEL.md) has a single `uz` with no script variant, so a
 * Cyrillic- or Latin-script Uzbek title both need to work through the same
 * function. `locale` still scopes *where* the resulting slug must be
 * unique (the database constraint is per locale), so callers generate one
 * slug per `content_translations` row.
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
