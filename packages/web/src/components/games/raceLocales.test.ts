import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The arcade games' words (the race machines — skee-ball, basketball, and what
// they share — and darts) must exist in every language, with the same
// {{placeholders}} as the English: a missing one falls back to English
// mid-game, a wrong one shows "{{n}}". So must the dartboard's name in town.

type Tree = { [key: string]: string | Tree };

const ROOT = join(__dirname, '..', '..', '..');
const SECTIONS = ['race', 'skeeBall', 'basketball', 'darts'] as const;

function load(path: string): Tree {
  return JSON.parse(readFileSync(path, 'utf8')) as Tree;
}

function section(tree: Tree, name: string): Record<string, string> {
  const town = tree.town;
  const s = typeof town === 'object' ? town[name] : undefined;
  if (typeof s !== 'object') throw new Error(`no town.${name}`);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(s)) if (typeof v === 'string') out[k] = v;
  return out;
}

const placeholders = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort();

const english = load(join(ROOT, 'src', 'locales', 'en', 'common.json'));
// `public/locales/en` holds other namespaces; English common.json is bundled from src.
const languages = readdirSync(join(ROOT, 'public', 'locales')).filter((l) => l !== 'en');

describe('race machine and darts strings', () => {
  it('covers every language', () => {
    expect(languages.length).toBeGreaterThanOrEqual(17);
  });

  for (const lng of languages) {
    it(`has every key, with the same placeholders, in ${lng}`, () => {
      const tree = load(join(ROOT, 'public', 'locales', lng, 'common.json'));
      for (const name of SECTIONS) {
        const en = section(english, name);
        const theirs = section(tree, name);
        expect(Object.keys(theirs).sort()).toEqual(Object.keys(en).sort());
        for (const [key, text] of Object.entries(en)) {
          const t = theirs[key] ?? '';
          expect(placeholders(t), `${lng} town.${name}.${key}`).toEqual(placeholders(text));
          expect(t.trim().length).toBeGreaterThan(0);
        }
      }
    });

    it(`names the dartboard in the town in ${lng}`, () => {
      const town = load(join(ROOT, 'public', 'locales', lng, 'common.json')).town as Tree;
      const stations = (town.arcade as Tree).stations as Tree;
      expect(stations.darts).toEqual(expect.stringMatching(/\S/));
    });
  }
});
