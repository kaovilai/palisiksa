// Thai-script Pali (สนามหลวง convention, with พินทุ ฺ and นิคหิต ํ) → IAST roman.
// Content only needs to be written in Thai script; roman is derived.

const CONS = {
  'ก': 'k', 'ข': 'kh', 'ค': 'g', 'ฆ': 'gh', 'ง': 'ṅ',
  'จ': 'c', 'ฉ': 'ch', 'ช': 'j', 'ฌ': 'jh', 'ญ': 'ñ',
  'ฏ': 'ṭ', 'ฎ': 'ṭ', 'ฐ': 'ṭh', 'ฑ': 'ḍ', 'ฒ': 'ḍh', 'ณ': 'ṇ',
  'ต': 't', 'ถ': 'th', 'ท': 'd', 'ธ': 'dh', 'น': 'n',
  'ป': 'p', 'ผ': 'ph', 'พ': 'b', 'ภ': 'bh', 'ม': 'm',
  'ย': 'y', 'ร': 'r', 'ล': 'l', 'ว': 'v', 'ส': 's', 'ห': 'h', 'ฬ': 'ḷ',
  'อ': '', // vowel carrier
};
const POST = { 'า': 'ā', 'ิ': 'i', 'ี': 'ī', 'ุ': 'u', 'ู': 'ū', 'ึ': 'iṃ' };
const PRE = { 'เ': 'e', 'โ': 'o' };
const PINTHU = 'ฺ';
const NIKKHAHIT = 'ํ';

export function toRoman(text) {
  const s = [...text.normalize('NFC')];
  let out = '';
  let pendingPre = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (PRE[ch]) { pendingPre = PRE[ch]; continue; }
    if (ch in CONS) {
      out += CONS[ch];
      if (s[i + 1] === PINTHU) { i++; continue; } // cluster: vowel (if any) goes to next consonant
      let vowel;
      if (pendingPre) { vowel = pendingPre; pendingPre = null; }
      else if (POST[s[i + 1]]) { vowel = POST[s[++i]]; }
      else vowel = 'a';
      out += vowel;
      if (s[i + 1] === NIKKHAHIT) { out += 'ṃ'; i++; }
      continue;
    }
    if (ch === NIKKHAHIT) { out += 'ṃ'; continue; }
    if (ch === PINTHU) continue;
    if (pendingPre) { out += pendingPre; pendingPre = null; }
    out += ch;
  }
  return out;
}

// Small helper for TTS: Thai voices tend to read พินทุ poorly; strip it so at least
// syllables are voiced. This is only an approximation of correct Pali pronunciation.
export function forThaiTTS(text) {
  return text.replace(/ฺ/g, '');
}
