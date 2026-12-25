/**
 * Shared cover-image helpers for the sample subject covers.
 * A subject's "code" (subjects.code) decides which sample SVG it gets.
 */
const COVER_BY_CODE = {
  odia: 'language.svg',
  'first-language': 'language.svg',
  language: 'language.svg',
  hindi: 'language.svg',
  sanskrit: 'language.svg',
  urdu: 'language.svg',
  english: 'english.svg',
  maths: 'maths.svg',
  mathematics: 'maths.svg',
  math: 'maths.svg',
  science: 'science.svg',
  evs: 'evs.svg',
  'environmental-studies': 'evs.svg',
  history: 'history.svg',
  geography: 'geography.svg',
  civics: 'civics.svg',
  'social-science': 'civics.svg',
  art: 'art.svg',
  'art-education': 'art.svg',
  health: 'health.svg',
  'health-physical-education': 'health.svg',
  'physical-education': 'health.svg',
  santali: 'santali.svg'
};
const DEFAULT_COVER = 'default.svg';

function coverFileForCode(code) {
  return COVER_BY_CODE[String(code || '').trim().toLowerCase()] || DEFAULT_COVER;
}

function placeholderForCode(code) {
  return '/img/covers/' + coverFileForCode(code);
}

module.exports = { COVER_BY_CODE, DEFAULT_COVER, coverFileForCode, placeholderForCode };
