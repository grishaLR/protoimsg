import { describe, it, expect } from 'vitest';
import { nameAllowed, tidyName } from './names.js';
import { SLUR_LIST_B64 } from './slur-list.js';

describe('chosen names', () => {
  it('tidies a name: trims, collapses spaces, drops control characters, caps the length', () => {
    expect(tidyName('  Corner   Pocket  ', 20)).toBe('Corner Pocket');
    expect(tidyName('Cue\u0000Ball\n', 20)).toBe('CueBall');
    expect(tidyName('Sharks of the Square', 10)).toBe('Sharks of');
    // An emoji counts as one character and is never cut in half — even one built of several.
    expect(tidyName('🎱🎱🎱 Eights', 5)).toBe('🎱🎱🎱 E');
    expect(tidyName('👩\u200d👩\u200d👧 Fam', 2)).toBe('👩\u200d👩\u200d👧');
    // A joiner slipped between letters (to hide a word) is dropped.
    expect(tidyName('f\u200duck', 10)).toBe('fuck');
    // Soft hyphens, tag characters, braille blanks and Hangul fillers are invisible: gone.
    expect(tidyName('a\u00adb\u{e0041}c\u2800d\u3164e', 10)).toBe('abcde');
    // A couple of accents on a letter is fine; a pile of them ("Zalgo") is cut back.
    expect(tidyName('Zoë', 10)).toBe('Zoë');
    expect(tidyName('a' + '\u0301'.repeat(40), 10)).toBe('a\u0301\u0301');
  });

  it('allows ordinary team names', () => {
    for (const name of [
      'Cue Crew',
      'Bank Shot',
      'Stripes 4 Life',
      'The Scratchers',
      'Pocket Rockets',
      'Bass Hit',
      'A B Team',
      'Zoë & Ana',
      'Équipe Été',
      'Команда',
      'Raccoons',
      'Scunthorpe',
      '8 Ball 🎱',
    ]) {
      expect(nameAllowed(name), name).toBe(true);
    }
  });

  it('turns away abuse, including disguised spellings', () => {
    for (const name of ['fuck off', 'f u c k', 'f.u.c.k crew', 'fuuuck', 'sh1t team', 'b1tches']) {
      expect(nameAllowed(name), name).toBe(false);
    }
  });

  it('turns away slurs broken up, dressed up, or hidden', () => {
    for (const raw of [
      'fa ggot',
      'f a ggot',
      'fa gg ot',
      'fa.ggot',
      'fa_ggot',
      'n igger',
      'ni gga',
      'nig-ger',
      'tran ny',
      'cu nt',
      'fággot',
      'fa\u00adggot',
      'fa\ufe0fggot',
      'ꜰᴀɢɢᴏᴛ',
      'нigger',
    ]) {
      expect(nameAllowed(tidyName(raw, 10)), raw).toBe(false);
    }
  });

  it('turns away slurs in the other languages town speaks — however they’re written', () => {
    const list = Buffer.from(SLUR_LIST_B64, 'base64').toString('utf8').split('\n');
    expect(list.length).toBeGreaterThan(50);
    for (const word of list) {
      const half = Math.ceil(word.length / 2);
      const unspaced =
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(
          word,
        );
      const shapes = [
        word,
        word.toUpperCase(),
        `${word} crew`,
        word.replace(/o/g, '0').replace(/i/g, '1'),
      ];
      // Split in two ("ma ricon") — not for scripts written without spaces.
      if (!unspaced && word.length >= 4) shapes.push(`${word.slice(0, half)} ${word.slice(half)}`);
      for (const shape of shapes) {
        // Not printed: the test names the entry by its place in the list.
        expect(nameAllowed(shape), `list entry ${String(list.indexOf(word))}`).toBe(false);
      }
    }
  });

  it('allows names that only look like a listed word, and reclaimed words', () => {
    for (const name of [
      'Gato Negro',
      'Chamarra',
      'Marica',
      'Pancho',
      'Randi',
      'Mongo DB',
      'Dyke Squad',
      'Dykes',
      '本土人',
      'Raccoons',
      'Scunthorpe',
      'Équipe Été',
      'Команда',
      'Takım 1',
      '팀 이름',
    ]) {
      expect(nameAllowed(tidyName(name, 10)), name).toBe(true);
    }
  });
});
