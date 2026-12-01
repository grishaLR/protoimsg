// Slurs in the languages town speaks that the English word list misses:
// aimed at who someone is (race, ethnicity, religion, caste, sexuality,
// gender identity, disability). Base64, so this file isn't a wall of
// slurs. To read or edit it:
//   node -e "console.log(Buffer.from(require('fs').readFileSync(0,'utf8'),'base64').toString())"
// (pipe the string in), change the words, and encode them back. Reclaimed
// words (like "dyke") are deliberately not here, and nor are words with an
// everyday innocent meaning in another language.

export const SLUR_LIST_B64 =
  'YmFtYm91bGEKYmVhbmVyCmJpY290CmJvaW9sYQpib3Vnbm91bGUKYsOqIMSRw6oKY2hpbmt5CmNodXRpeWEKY29vbgpkYWdv' +
  'CmVuY3Vsw6kKZ29sbGl3b2cKZ29vawpneXBwbwpnw7Z0dmVyZW4KaGVlYgppYm5lCmppZ2Fib28Kam90bwpqdWRlbnNhdQpr' +
  'YW5ha2UKa2F0dWEKa3lrZQprw7xtbWVsdMO8cmtlCm1hY2hvcnJhCm1hY3VtYmVpcm8KbWFyaWNvbgptb25nb2xpY28KbW9u' +
  'Z29sb2lkCm1vbmdvbG9pZGUKbXNlbmdlCm5lZ2VyCm5lZ3JhdGEKb3Jvc3B1CnBha2kKcGVkZQpwaWtleQpwb3JjaG1vbmtl' +
  'eQpyYWdoZWFkCnJldGFyZGFkbwpzYW1ibwpzYW5kbmlnZ2VyCnNjaHd1Y2h0ZWwKc2hlbWFsZQpzcGFzdApzcGljCnN1Ym5v' +
  'cm1hbApzdWRhY2EKdG93ZWxoZWFkCnRyYW5uaWUKdHJhbm55CnRyYXZlY28KdHJhdmVsbwp2aWFkbwp3ZXRiYWNrCndvcAp5' +
  'b3VwaW4KemlnZXVuZXIKemlwcGVyaGVhZArQttC40LQK0LrQsNGG0LDQvwrQv9C10LTQuNC6CtC/0LjQtNC+0YAK0L/QuNC0' +
  '0L7RgNCw0YEK0L/RltC00LDRgArQv9GW0LTQvtGACtGF0LDRhwrRhdC+0YXQvtC7CtGH0LXRgNC90L7QvNCw0LfRi9C5CtGH' +
  '0YPRgNC60LAK2K7ZiNmECtmE2YjYt9mKCuCkleCkn+ClgeCkhgrgpJrgpYLgpKTgpL/gpK/gpL4K4KSw4KSC4KSh4KWACuC4' +
  'leC4uOC5iuC4lArguK3guLXguJTguK3guIEK44Ks44Kk44K4CuS6uuWmlgrlgrvpgLwK5bC85ZOlCuaUr+mCowrpu5HprLwK' +
  '6buS44KT44G8Cuq5nOuRpeydtArrmKXqvKzstqkK67OR7IugCuynseq5qArsqr3rsJTrpqw=';
