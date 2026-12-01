import { DataSet, RegExpMatcher, englishDataset, englishRecommendedTransformers } from 'obscenity';
import { SLUR_LIST_B64 } from './slur-list.js';

/**
 * Names people choose for themselves in public (pool team names): no slurs,
 * no abuse. Uses `obscenity`'s English word list, which also catches the
 * usual disguises — look-alike characters, leetspeak, repeated letters.
 * Checked on the server, so nothing gets past it from a client.
 *
 * On top of that, every name is also checked in a few other shapes, because
 * a slur broken up ("fa ggot", "n.igger") or dressed up (accents, small
 * capitals, letters from another alphabet) must not slip through. And
 * slurs in the other languages town speaks come from our own list
 * (slur-list.ts).
 */

/**
 * Words the English list has that we don't screen: reclaimed by the people
 * they were aimed at ("dyke"), or an everyday word in another language town
 * speaks ("negro": black, in Spanish and Portuguese).
 */
const NOT_SCREENED = new Set(['dyke', 'negro']);

const matcher = new RegExpMatcher({
  ...new DataSet<{ originalWord: string }>()
    .addAll(englishDataset)
    .removePhrasesIf((p) => NOT_SCREENED.has(p.metadata?.originalWord ?? ''))
    .build(),
  ...englishRecommendedTransformers,
});

/**
 * Slurs — words aimed at who someone is. A name with every space and mark
 * squashed out is checked against these only: it reads across honest word
 * breaks, so the milder words would catch innocent names ("Bass Hit").
 */
const SLURS = new Set([
  'abo',
  'abeed',
  'africoon',
  'arabush',
  'boonga',
  'chingchong',
  'chink',
  'cunt',
  'fag',
  'kike',
  'nigger',
  'retard',
  'spastic',
  'tranny',
]);
const slurMatcher = new RegExpMatcher({
  ...new DataSet<{ originalWord: string }>()
    .addAll(englishDataset)
    .removePhrasesIf((p) => !SLURS.has(p.metadata?.originalWord ?? ''))
    .build(),
  ...englishRecommendedTransformers,
});

/**
 * Characters that don't belong in a name: control characters, invisible and
 * direction-changing marks (used to disguise or flip text), blank look-alikes
 * (braille blank, Hangul fillers), tag characters. Built from code points so
 * the source stays plain. The zero-width joiner and variation selectors are
 * handled apart — they build emoji (see LETTER_GLUE).
 */
const INVISIBLE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200c],
  [0x200e, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0x2800, 0x2800],
  [0x3164, 0x3164],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfff8],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff],
];
const hex = (n: number) => `\\u{${n.toString(16)}}`;
const INVISIBLE = new RegExp(
  `[${INVISIBLE_RANGES.map(([a, b]) => `${hex(a)}-${hex(b)}`).join('')}]`,
  'gu',
);

/** A joiner or variation selector beside a letter: hiding a word, not building an emoji. */
const GLUE = `(?:${hex(0x200d)}|[${hex(0xfe00)}-${hex(0xfe0f)}])`;
const LETTER_GLUE = new RegExp(`(?<=\\p{L}\\p{M}*)${GLUE}|${GLUE}(?=\\p{L})`, 'gu');

/** Accents and other marks allowed on one letter; more is "Zalgo" text. */
const MAX_MARKS = 2;

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Tidy a chosen name: no control characters, invisible marks or line
 * breaks, at most a couple of accents per letter, spaces collapsed,
 * trimmed, at most `max` characters — counted as people see them, so an
 * emoji (even one made of several) is never cut in half.
 */
export function tidyName(raw: string, max: number): string {
  const clean = raw.replace(INVISIBLE, '').replace(LETTER_GLUE, '').replace(/\s+/g, ' ').trim();
  return Array.from(GRAPHEMES.segment(clean), ({ segment }) => {
    if (!/\p{L}/u.test(segment)) return segment;
    let marks = 0;
    return segment.replace(/\p{M}/gu, (m) => (++marks <= MAX_MARKS ? m : ''));
  })
    .slice(0, max)
    .join('')
    .trim();
}

/** Small capitals, which look like letters but aren't (and NFKD leaves them be). */
const SMALL_CAPS: Record<string, string> = {
  ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ꜰ: 'f', ɢ: 'g', ʜ: 'h', ɪ: 'i', ᴊ: 'j',
  ᴋ: 'k', ʟ: 'l', ᴍ: 'm', ɴ: 'n', ᴏ: 'o', ᴘ: 'p', ǫ: 'q', ʀ: 'r', ꜱ: 's', ᴛ: 't',
  ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z',
}; // prettier-ignore

const SMALL_CAP = new RegExp(`[${Object.keys(SMALL_CAPS).join('')}]`, 'gu');

/** The name as plain letters: accents off, wide and styled letters made ordinary, small caps read. */
function fold(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(SMALL_CAP, (c) => SMALL_CAPS[c] ?? c)
    .toLowerCase();
}

/**
 * Letters spelled out one at a time ("f u c k", "f.u.c.k") joined back into
 * the word. Only runs of single letters are joined — squashing a whole name
 * together would read across honest word breaks ("Bass Hit").
 */
function joinSpelledOut(name: string): string {
  return name.replace(/(?:^|(?<=\s))(?:\p{L}[\s.\-_*]+){2,}\p{L}(?=\s|$)/gu, (run) =>
    run.replace(/[\s.\-_*]+/g, ''),
  );
}

/** Digits and symbols standing in for letters ("p1d0r"). */
const LEET: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
  '!': 'i',
};

/**
 * A name made plain for the word list: lower case, accents off Latin,
 * Cyrillic and Greek letters (other scripts' vowel signs are part of the
 * word, so they stay), stand-in digits read as letters, doubled letters
 * single ("pidorrr").
 */
function plain(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/(?<=[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}])\p{M}+/gu, '')
    .normalize('NFC')
    .replace(SMALL_CAP, (c) => SMALL_CAPS[c] ?? c)
    .toLowerCase()
    .replace(/[013457@$!]/g, (c) => LEET[c] ?? c)
    .replace(DOUBLED, '$1');
}

const DOUBLED = /(\p{L})\1+/gu;
const singleLetters = (text: string): string => text.replace(DOUBLED, '$1');

const squash = (text: string): string => text.replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

const LISTED = Buffer.from(SLUR_LIST_B64, 'base64')
  .toString('utf8')
  .split('\n')
  .map((w) => squash(plain(w)))
  .filter(Boolean);
/** Words from the list, matched as whole words (or neighbours run together). */
const LISTED_WORDS = new Set(LISTED);
/** Words from scripts written without spaces: matched anywhere in the name. */
const LISTED_UNSPACED = LISTED.filter((w) =>
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(w),
);

/**
 * Does the name hold a word from our list? Each word is checked, and so is
 * every run of neighbouring words joined up — "ma ricon", "pi dor" — since a
 * name is only a few words, and innocent words rarely join into a slur
 * exactly. Scripts without spaces are matched anywhere.
 */
function listed(name: string): boolean {
  const words = plain(name)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    let run = '';
    for (let j = i; j < words.length; j++) {
      run += words[j] ?? '';
      // Joining can double a letter again ("co" + "on"): single it.
      if (LISTED_WORDS.has(singleLetters(run))) return true;
    }
  }
  const all = words.join('');
  return LISTED_UNSPACED.some((w) => all.includes(w));
}

/** Which alphabet a letter is from, for the ones that share look-alikes. */
function script(c: string): 'latin' | 'cyrillic' | 'greek' | null {
  if (/\p{Script=Latin}/u.test(c)) return 'latin';
  if (/\p{Script=Cyrillic}/u.test(c)) return 'cyrillic';
  if (/\p{Script=Greek}/u.test(c)) return 'greek';
  return null;
}

/**
 * A word mixing Latin, Cyrillic and Greek letters ("нigger") is a disguise:
 * no real word in any of them is spelled that way.
 */
function mixesScripts(name: string): boolean {
  return name.split(/[^\p{L}\p{M}]+/u).some((word) => {
    const seen = new Set<string>();
    for (const c of word) {
      const s = script(c);
      if (s) seen.add(s);
    }
    return seen.size > 1;
  });
}

/** Is this name fit to show everyone (no slurs or abuse)? */
export function nameAllowed(name: string): boolean {
  if (mixesScripts(name) || listed(name)) return false;
  const folded = fold(name);
  for (const shape of [name, folded, joinSpelledOut(name), joinSpelledOut(folded)]) {
    if (matcher.hasMatch(shape)) return false;
  }
  // Every break squashed out: "fa ggot", "n.igger", "tran_ny".
  return !slurMatcher.hasMatch(folded.replace(/[^\p{L}]+/gu, ''));
}
