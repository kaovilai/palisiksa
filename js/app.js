import { LEVELS as BUILTIN } from './curriculum.js';
import { toRoman, forThaiTTS } from './translit.js';
import { encode, decode, isEncrypted, merge } from './sync.js';

// ---------- storage (on device only) ----------
const K_STATE = 'palisiksa.state.v1', K_PREFS = 'palisiksa.prefs.v1', K_PACKS = 'palisiksa.packs.v1';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let state = load(K_STATE, { lessons: {}, vocab: {}, days: [], updated: 0 });
let prefs = load(K_PREFS, { roman: true, rate: 1, theme: 'auto', apiKey: '', model: 'gemini-flash-latest', tutorLevel: 'base' });
const saveState = () => { state.updated = Date.now(); localStorage.setItem(K_STATE, JSON.stringify(state)); };
const savePrefs = () => localStorage.setItem(K_PREFS, JSON.stringify(prefs));
navigator.storage?.persist?.();

function levels() {
  const packs = load(K_PACKS, []);
  const out = structuredClone(BUILTIN);
  for (const p of packs) {
    const lv = out.find(l => l.id === p.id);
    if (lv) { const ids = new Set(lv.lessons.map(x => x.id)); lv.lessons.push(...p.lessons.filter(x => !ids.has(x.id))); }
    else out.push(p);
  }
  return out;
}
const allLessons = () => levels().flatMap(l => l.lessons.map(x => ({ ...x, level: l })));
const findLesson = id => allLessons().find(l => l.id === id);

const today = () => new Date().toLocaleDateString('sv-SE');
function touchDay() { if (!state.days.includes(today())) { state.days.push(today()); saveState(); } }
function streak() {
  const set = new Set(state.days); let n = 0; const d = new Date();
  if (!set.has(today())) d.setDate(d.getDate() - 1);
  while (set.has(d.toLocaleDateString('sv-SE'))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

// ---------- tiny DOM helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const main = () => $('#main');
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2600); }
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const paliHTML = (p, cls = '') => `<div class="pali ${cls}">${esc(p)}</div>${prefs.roman ? `<div class="roman">${esc(toRoman(p))}</div>` : ''}`;

// ---------- speech ----------
let thVoice = null;
function pickVoice() { thVoice = window.speechSynthesis?.getVoices().find(v => v.lang?.toLowerCase().startsWith('th')) || null; }
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(text, rate = prefs.rate) {
  if (!('speechSynthesis' in window)) return toast('เบราว์เซอร์นี้ไม่รองรับเสียงอ่าน');
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(forThaiTTS(text));
  u.lang = 'th-TH'; u.rate = rate; if (thVoice) u.voice = thVoice;
  speechSynthesis.speak(u);
  if (!thVoice && !speak.warned) { speak.warned = true; toast('ไม่พบเสียงภาษาไทยในเครื่อง — ติดตั้งเสียง Thai ในการตั้งค่าระบบ'); }
}
const sayOf = line => line.say || line.pali;

// ---------- Gemini (optional, bring-your-own key, browser → Google directly) ----------
async function gemini(contents, { system, json, schema, onChunk } = {}) {
  if (!prefs.apiKey) throw new Error('ยังไม่ได้ใส่ Gemini API key (หน้า ตั้งค่า)');
  const body = { contents };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  if (json) body.generationConfig = { responseMimeType: 'application/json', responseSchema: schema };
  const base = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(prefs.model)}`;
  const url = onChunk ? `${base}:streamGenerateContent?alt=sse` : `${base}:generateContent`;
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': prefs.apiKey }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const textOf = d => d.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  if (!onChunk) return textOf(await res.json());
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '', full = '';
  for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    buf += value; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line.startsWith('data:')) { try { full += textOf(JSON.parse(line.slice(5))); onChunk(full); } catch { } }
    }
  }
  return full;
}

// ---------- Free on-device AI (no key, no server): WebLLM runs an open model via WebGPU ----------
const WEBLLM_URL = 'https://esm.run/@mlc-ai/web-llm@0.2.89';
export const LOCAL_MODELS = [
  ['Qwen3-1.7B-q4f16_1-MLC', 'Qwen3 1.7B — เล็ก เร็ว (ดาวน์โหลดประมาณ 1 GB)'],
  ['Qwen3-4B-q4f16_1-MLC', 'Qwen3 4B — ตอบดีกว่า (ประมาณ 2.3 GB, ต้องมีหน่วยความจำมาก)'],
  ['Qwen3-0.6B-q4f16_1-MLC', 'Qwen3 0.6B — เล็กที่สุด (ประมาณ 0.4 GB, คุณภาพต่ำ)'],
];
const engineOf = () => prefs.engine || (prefs.apiKey ? 'gemini' : 'local');
let localEngine = null, localModelLoaded = null, localLoading = null;
async function getLocalEngine(onProgress) {
  if (!navigator.gpu) throw new Error('เบราว์เซอร์นี้ไม่รองรับ WebGPU — ใช้ Chrome/Edge เวอร์ชันใหม่ หรือ Safari บน iPadOS/macOS 26 ขึ้นไป หรือใช้ Gemini API key แทน');
  let model = prefs.localModel || LOCAL_MODELS[0][0];
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('ไม่พบ GPU ที่ใช้ WebGPU ได้ในเครื่องนี้');
  if (!adapter.features.has('shader-f16')) model = model.replace('q4f16_1', 'q4f32_1'); // GPUs without fp16 shaders
  if (localEngine && localModelLoaded === model) return localEngine;
  if (localLoading) return localLoading;
  localLoading = (async () => {
    const webllm = await import(WEBLLM_URL);
    const cb = r => onProgress?.(r.text);
    if (localEngine) { await localEngine.reload(model); }
    else localEngine = await webllm.CreateMLCEngine(model, { initProgressCallback: cb });
    localModelLoaded = model; return localEngine;
  })();
  try { return await localLoading; } finally { localLoading = null; }
}
async function localChat(messages, system, onChunk, onProgress) {
  const eng = await getLocalEngine(onProgress);
  onChunk('กำลังคิด…');
  const stream = await eng.chat.completions.create({
    messages: [{ role: 'system', content: system }, ...messages.slice(-8)],
    stream: true, temperature: 0.4, extra_body: { enable_thinking: false },
  });
  let full = '';
  for await (const ch of stream) { full += ch.choices[0]?.delta?.content || ''; onChunk(full.replace(/<think>[\s\S]*?<\/think>\s*/g, '')); }
  return full.replace(/<think>[\s\S]*?<\/think>\s*/g, '');
}

// Record → decode → 16 kHz mono WAV (works for Safari mp4 and Chrome webm alike)
async function toWavBase64(blob) {
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  const buf = await ac.decodeAudioData(await blob.arrayBuffer()); ac.close?.();
  const rate = 16000, len = Math.ceil(buf.duration * rate);
  const off = new OfflineAudioContext(1, len, rate); const src = off.createBufferSource();
  src.buffer = buf; src.connect(off.destination); src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  const dv = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const w = (o, s) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
  pcm.forEach((v, i) => dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
  const bytes = new Uint8Array(dv.buffer); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ---------- views ----------
function viewLearn() {
  const lv = levels();
  const done = Object.values(state.lessons).filter(x => x.done).length;
  const total = lv.reduce((n, l) => n + l.lessons.length, 0);
  const next = allLessons().find(l => !state.lessons[l.id]?.done);
  main().innerHTML = `
    <section class="hero">
      <div><h1>บาลีศึกษา</h1><p class="muted">ปูพื้นฐาน → ป.ธ. ๙ · ข้อมูลอยู่ในเครื่องนี้เท่านั้น</p></div>
      <div class="stats"><div><b>${streak()}</b><span>วันติดกัน</span></div><div><b>${done}/${total}</b><span>บทเรียน</span></div><div><b>${Object.keys(state.vocab).length}</b><span>คำศัพท์</span></div></div>
    </section>
    ${next ? `<a class="card continue" href="#/lesson/${next.id}"><span class="muted">เรียนต่อ</span><b>${esc(next.title)}</b><span class="muted">${esc(next.level.title)}</span></a>` : ''}
    ${lv.map(l => {
      const d = l.lessons.filter(x => state.lessons[x.id]?.done).length;
      return `<section class="level card">
        <header><h2>${esc(l.title)}</h2><span class="muted">${d}/${l.lessons.length}</span></header>
        <p class="muted small">${esc(l.sub || '')}</p>
        ${l.lessons.length ? `<div class="bar"><i style="width:${l.lessons.length ? d / l.lessons.length * 100 : 0}%"></i></div>
        <ol class="lessons">${l.lessons.map(x => { const p = state.lessons[x.id]; return `<li><a href="#/lesson/${x.id}">${p?.done ? '✓ ' : ''}${esc(x.title)}</a>${p?.best != null ? `<span class="muted small">${p.best}%</span>` : ''}</li>`; }).join('')}</ol>`
        : `<p class="small empty">ยังไม่มีบทเรียนในระดับนี้</p>`}
      </section>`;
    }).join('')}`;
}

function viewLesson(id, tab = 'read') {
  const L = findLesson(id);
  if (!L) { main().innerHTML = '<p>ไม่พบบทเรียน</p>'; return; }
  const tabs = [['read', 'อ่าน & แยกบท'], ['listen', 'ฝึกฟัง'], ['speak', 'ฝึกพูด'], ['quiz', 'แบบทดสอบ']];
  main().innerHTML = `
    <a href="#/learn" class="back">← ${esc(L.level.title)}</a>
    <h1>${esc(L.title)}</h1>
    <p class="intro">${esc(L.intro || '')}</p>
    <nav class="tabs">${tabs.map(([k, t]) => `<a href="#/lesson/${id}/${k}" class="${k === tab ? 'on' : ''}">${t}</a>`).join('')}</nav>
    <div id="pane"></div>`;
  ({ read: paneRead, listen: paneListen, speak: paneSpeak, quiz: paneQuiz }[tab] || paneRead)(L);
}

function paneRead(L) {
  const paliBlock = ln => `<div class="pali big">${ln.pali.split(/\s+/).map(w => `<button class="tok" data-w="${esc(w)}">${esc(w)}</button>`).join(' ')}</div>
      ${prefs.roman ? `<div class="roman">${esc(toRoman(ln.pali))}</div>` : ''}`;
  $('#pane').innerHTML = L.lines.map((ln, i) => `
    <div class="card line">
      ${L.compose
        ? `<div class="th big">${esc(ln.th)}</div><details class="reveal"><summary>ดูเฉลยภาษามคธ</summary>${paliBlock(ln)}</details>`
        : `${paliBlock(ln)}<div class="th">${esc(ln.th)}</div>`}
      <div class="row"><button class="btn" data-say="${i}">🔊 ฟัง</button><button class="btn ghost" data-ask="${i}">ถามอาจารย์ AI</button></div>
    </div>`).join('') + `<div id="sheet" class="sheet" hidden></div>`;
  $('#pane').onclick = e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.say) speak(sayOf(L.lines[+t.dataset.say]));
    if (t.dataset.ask) { sessionStorage.setItem('tutor.seed', `ช่วยแยกบท วิเคราะห์วิภัตติ/ปัจจัย และสัมพันธ์ประโยคนี้: ${L.lines[+t.dataset.ask].pali}`); location.hash = '#/tutor'; }
    if (t.dataset.w) {
      const w = t.dataset.w, m = L.words?.[w] || '—';
      const saved = !!state.vocab[w];
      const sh = $('#sheet'); sh.hidden = false;
      sh.innerHTML = `${paliHTML(w, 'big')}<p>${esc(m)}</p><div class="row">
        <button class="btn" id="sw">🔊</button>
        <button class="btn" id="sv">${saved ? '★ บันทึกแล้ว' : '☆ บันทึกคำศัพท์'}</button>
        <button class="btn ghost" id="sx">ปิด</button></div>`;
      $('#sw').onclick = () => speak(w);
      $('#sx').onclick = () => sh.hidden = true;
      $('#sv').onclick = () => {
        if (state.vocab[w]) delete state.vocab[w]; else state.vocab[w] = { th: m, box: 0, at: Date.now(), due: 0, src: L.id };
        saveState(); $('#sv').textContent = state.vocab[w] ? '★ บันทึกแล้ว' : '☆ บันทึกคำศัพท์';
      };
    }
  };
  touchDay();
}

function rateButtons() {
  return `<div class="row rates">${[0.7, 1, 1.2].map(r => `<button class="btn ${prefs.rate === r ? 'on' : 'ghost'}" data-rate="${r}">${r}x</button>`).join('')}</div>`;
}
function bindRates(rerender) {
  $('#pane').querySelectorAll('[data-rate]').forEach(b => b.onclick = () => { prefs.rate = +b.dataset.rate; savePrefs(); rerender(); });
}

function paneListen(L) {
  const q = L.lines.length > 1 ? shuffle(L.lines)[0] : L.lines[0];
  const opts = shuffle(L.lines.length >= 2 ? L.lines : [q, ...shuffle(allLessons().flatMap(x => x.lines)).slice(0, 3)]).slice(0, 4);
  if (!opts.includes(q)) opts[0] = q;
  $('#pane').innerHTML = `${rateButtons()}
    <div class="card center"><button class="btn big" id="play">🔊 ฟังเสียง</button><p class="muted small">เลือกบทที่ได้ยิน</p></div>
    <div class="choices">${shuffle(opts).map(o => `<button class="choice" data-p="${esc(o.pali)}">${paliHTML(o.pali)}</button>`).join('')}</div>
    <div id="fb"></div>`;
  bindRates(() => paneListen(L));
  $('#play').onclick = () => speak(sayOf(q));
  $('#pane').querySelectorAll('.choice').forEach(b => b.onclick = () => {
    const ok = b.dataset.p === q.pali;
    b.classList.add(ok ? 'right' : 'wrong');
    $('#fb').innerHTML = `<div class="card ${ok ? 'ok' : 'bad'}">${ok ? 'ถูกต้อง!' : 'ยังไม่ถูก'} — ${esc(q.th)}<div class="row"><button class="btn" id="again">ข้อต่อไป</button></div></div>`;
    $('#again').onclick = () => paneListen(L);
  });
  speak(sayOf(q));
}

let rec = null;
function paneSpeak(L, idx = 0) {
  const ln = L.lines[idx];
  $('#pane').innerHTML = `
    <div class="card">
      ${paliHTML(ln.pali, 'big')}<div class="th">${esc(ln.th)}</div>
      <div class="row"><button class="btn" id="model">🔊 ฟังต้นแบบ</button>
      <button class="btn primary" id="rec">🎙️ อัดเสียง</button>
      <button class="btn ghost" id="next">บรรทัดถัดไป →</button></div>
      <audio id="mine" controls hidden></audio>
      <div id="score"></div>
    </div>
    <p class="muted small">เสียงอัดอยู่ในเครื่องนี้เท่านั้น ${prefs.apiKey ? '— กด "ให้ AI ตรวจ" เพื่อส่งเสียงไปยัง Gemini ด้วย API key ของคุณเอง' : '— ใส่ Gemini API key ในหน้าตั้งค่าเพื่อให้ AI ตรวจการออกเสียง (ไม่บังคับ) หรือฟังเปรียบเทียบแล้วประเมินตนเอง'}</p>`;
  $('#model').onclick = () => speak(sayOf(ln));
  $('#next').onclick = () => paneSpeak(L, (idx + 1) % L.lines.length);
  let blob = null;
  $('#rec').onclick = async () => {
    if (rec?.state === 'recording') { rec.stop(); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { return toast('ไม่ได้รับสิทธิ์ใช้ไมโครโฟน'); }
    const chunks = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = e => chunks.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      blob = new Blob(chunks, { type: rec.mimeType });
      const a = $('#mine'); a.src = URL.createObjectURL(blob); a.hidden = false;
      $('#rec').textContent = '🎙️ อัดใหม่';
      $('#score').innerHTML = `<div class="row">${[1, 2, 3, 4, 5].map(n => `<button class="btn ghost" data-self="${n}">${'★'.repeat(n)}</button>`).join('')}</div>
        ${prefs.apiKey ? '<button class="btn primary" id="ai">ให้ AI ตรวจการออกเสียง</button>' : ''}`;
      $('#score').querySelectorAll('[data-self]').forEach(b => b.onclick = () => { record(L, +b.dataset.self * 20); toast('บันทึกการประเมินตนเองแล้ว'); });
      $('#ai') && ($('#ai').onclick = () => aiScore(L, ln, blob));
    };
    rec.start(); $('#rec').textContent = '⏹️ หยุด';
  };
}

async function aiScore(L, ln, blob) {
  const box = $('#score'); box.innerHTML = '<p class="muted">กำลังตรวจ…</p>';
  try {
    const data = await toWavBase64(blob);
    const schema = { type: 'OBJECT', properties: { score: { type: 'INTEGER' }, summary: { type: 'STRING' }, words: { type: 'ARRAY', items: { type: 'OBJECT', properties: { word: { type: 'STRING' }, ok: { type: 'BOOLEAN' }, tip: { type: 'STRING' } } } } }, required: ['score', 'summary'] };
    const txt = await gemini([{ role: 'user', parts: [
      { text: `ผู้เรียนอ่านภาษาบาลี (อักษรไทย) ประโยคนี้: "${ln.pali}" (IAST: ${toRoman(ln.pali)}) ตรวจการออกเสียงตามแบบไทย-บาลีสนามหลวง: ความสั้น-ยาวของสระ ตัวสะกดพินทุ นิคหิต เสียงธนิต/สิถิล และจังหวะ ให้คะแนน 0-100 สรุปสั้น ๆ เป็นภาษาไทย และคำแนะนำรายคำ ถ้าไม่ได้ยินเสียงพูดให้ score = 0` },
      { inlineData: { mimeType: 'audio/wav', data } }] }], { json: true, schema });
    const r = JSON.parse(txt);
    record(L, r.score);
    box.innerHTML = `<div class="card ok"><b class="scorebig">${r.score}</b>/100<p>${esc(r.summary)}</p>
      <ul>${(r.words || []).map(w => `<li>${w.ok ? '✓' : '✗'} <b>${esc(w.word)}</b> ${esc(w.tip || '')}</li>`).join('')}</ul></div>`;
  } catch (e) { box.innerHTML = `<div class="card bad">${esc(e.message)}</div>`; }
}

function record(L, score) {
  const p = state.lessons[L.id] || { best: 0, attempts: 0 };
  state.lessons[L.id] = { ...p, best: Math.max(p.best || 0, score), attempts: (p.attempts || 0) + 1, done: p.done || score >= 70, at: Date.now() };
  touchDay(); saveState();
}

function buildQuiz(L) {
  const words = Object.entries(L.words || {});
  const pool = allLessons().flatMap(x => Object.entries(x.words || {}));
  const qs = [];
  for (const [w, m] of shuffle(words).slice(0, 5)) {
    const wrong = shuffle(pool.filter(([x, y]) => x !== w && y !== m)).slice(0, 3);
    if (Math.random() < 0.5) qs.push({ kind: 'meaning', prompt: w, answer: m, opts: shuffle([m, ...wrong.map(x => x[1])]) });
    else { const r = toRoman(w); qs.push({ kind: 'roman', prompt: w, answer: r, opts: shuffle([...new Set([r, ...wrong.map(x => toRoman(x[0]))])]) }); }
  }
  for (const ln of shuffle(L.lines).slice(0, 2)) {
    const others = shuffle(allLessons().flatMap(x => x.lines).filter(x => x.th !== ln.th)).slice(0, 3);
    qs.push({ kind: 'listen', prompt: ln, answer: ln.th, opts: shuffle([ln.th, ...others.map(x => x.th)]) });
  }
  return shuffle(qs);
}

function paneQuiz(L) {
  const qs = buildQuiz(L); let i = 0, right = 0;
  const step = () => {
    if (i >= qs.length) {
      const pct = Math.round(right / qs.length * 100); record(L, pct);
      $('#pane').innerHTML = `<div class="card center"><b class="scorebig">${pct}%</b><p>${right}/${qs.length} ข้อ ${pct >= 70 ? '— ผ่านบทนี้แล้ว' : '— ต้องได้ 70% ขึ้นไปจึงผ่าน'}</p><button class="btn primary" id="re">ทำอีกครั้ง</button></div>`;
      $('#re').onclick = () => paneQuiz(L); return;
    }
    const q = qs[i];
    const head = q.kind === 'listen' ? `<button class="btn big" id="pl">🔊 ฟังแล้วเลือกคำแปล</button>`
      : q.kind === 'roman' ? `${paliHTML(q.prompt, 'big').replace(/<div class="roman">.*<\/div>/, '')}<p class="muted">อักษรโรมัน (IAST) ข้อใดถูก</p>`
        : `${paliHTML(q.prompt, 'big')}<p class="muted">แปลว่าอะไร</p>`;
    $('#pane').innerHTML = `<p class="muted small">ข้อ ${i + 1}/${qs.length}</p><div class="card center">${head}</div>
      <div class="choices">${q.opts.map(o => `<button class="choice" data-o="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
    if (q.kind === 'listen') { const go = () => speak(sayOf(q.prompt)); $('#pl').onclick = go; go(); }
    $('#pane').querySelectorAll('.choice').forEach(b => b.onclick = () => {
      const ok = b.dataset.o === q.answer; if (ok) right++;
      b.classList.add(ok ? 'right' : 'wrong');
      if (!ok) $('#pane').querySelector(`.choice[data-o="${CSS.escape(q.answer)}"]`)?.classList.add('right');
      $('#pane').querySelectorAll('.choice').forEach(c => c.disabled = true);
      setTimeout(() => { i++; step(); }, ok ? 700 : 1600);
    });
  };
  step();
}

// Leitner review: box n → next due after INTERVAL[n] days
const INTERVAL = [0, 1, 3, 7, 14, 30];
function viewReview() {
  const due = Object.entries(state.vocab).filter(([, v]) => (v.due || 0) <= Date.now());
  const total = Object.keys(state.vocab).length;
  if (!total) { main().innerHTML = `<h1>ทบทวนคำศัพท์</h1><div class="card"><p>ยังไม่มีคำศัพท์ที่บันทึก — แตะคำในหน้า "อ่าน & แยกบท" แล้วกด ☆</p></div>`; return; }
  if (!due.length) { main().innerHTML = `<h1>ทบทวนคำศัพท์</h1><div class="card center"><p>ทบทวนครบแล้ววันนี้ 🎉</p><p class="muted">${total} คำในคลัง</p></div>${vocabList()}`; return; }
  const [w, v] = due[0];
  main().innerHTML = `<h1>ทบทวนคำศัพท์</h1><p class="muted">ค้างทบทวน ${due.length} คำ</p>
    <div class="flash card" id="fc"><div class="face">${paliHTML(w, 'big')}<p class="muted small">แตะเพื่อดูคำแปล</p></div></div>
    <div class="row center" id="grade" hidden><button class="btn" data-g="0">จำไม่ได้</button><button class="btn" data-g="1">พอจำได้</button><button class="btn primary" data-g="2">จำได้แม่น</button></div>
    ${vocabList()}`;
  speak(w);
  $('#fc').onclick = () => { $('#fc').classList.add('flipped'); $('#fc .face').innerHTML = `${paliHTML(w, 'big')}<p class="th">${esc(v.th)}</p>`; $('#grade').hidden = false; };
  $('#grade').onclick = e => {
    const g = e.target.dataset.g; if (g == null) return;
    const box = g === '0' ? 0 : Math.min(5, (v.box || 0) + (g === '2' ? 2 : 1));
    state.vocab[w] = { ...v, box, at: Date.now(), due: Date.now() + INTERVAL[box] * 864e5 };
    touchDay(); saveState(); viewReview();
  };
}
function vocabList() {
  return `<details class="card"><summary>คลังคำศัพท์ทั้งหมด</summary><ul class="vocab">${Object.entries(state.vocab).map(([w, v]) => `<li><b class="pali">${esc(w)}</b> <span class="roman">${esc(toRoman(w))}</span> — ${esc(v.th)} <span class="muted small">กล่อง ${v.box || 0}</span></li>`).join('')}</ul></details>`;
}

function viewTutor() {
  const hist = JSON.parse(sessionStorage.getItem('tutor.hist') || '[]');
  const seed = sessionStorage.getItem('tutor.seed') || ''; sessionStorage.removeItem('tutor.seed');
  const lvOpts = levels().map(l => `<option value="${l.id}" ${prefs.tutorLevel === l.id ? 'selected' : ''}>${esc(l.title)}</option>`).join('');
  main().innerHTML = `<h1>อาจารย์บาลี AI</h1>
    <p class="small muted">${engineOf() === 'local'
      ? `ใช้ AI ฟรีในเครื่อง (${esc((LOCAL_MODELS.find(m => m[0] === (prefs.localModel || LOCAL_MODELS[0][0])) || [, ''])[1])}) — ไม่ต้องใช้คีย์ ข้อความไม่ออกจากเครื่อง ครั้งแรกต้องดาวน์โหลดโมเดล · โมเดลเล็กอาจตอบผิดเรื่องบาลี ควรตรวจกับตำรา · <a href="#/sync">เปลี่ยน</a>`
      : `ใช้ Gemini ด้วยคีย์ของคุณ · <a href="#/sync">เปลี่ยน</a>`}</p>
    <div class="row"><label>ระดับ <select id="lv">${lvOpts}</select></label><button class="btn ghost" id="clr">ล้างแชท</button></div>
    <div class="row chips">${['แยกบทและสัมพันธ์ประโยค: ', 'สร้างโจทย์ติว ๕ ข้อสำหรับชั้นนี้ พร้อมเฉลย', 'ตรวจคำแปลของฉัน: ', 'อธิบายกฎสนธิเบื้องต้นพร้อมตัวอย่าง'].map(c => `<button class="chip" data-c="${esc(c)}">${esc(c.replace(/: $/, ''))}</button>`).join('')}</div>
    <div id="chat">${hist.map(m => `<div class="msg ${m.role}">${fmt(m.text)}</div>`).join('')}</div>
    <form id="ask" class="ask"><textarea id="q" rows="2" placeholder="พิมพ์คำถาม…">${esc(seed)}</textarea><button class="btn primary">ส่ง</button></form>`;
  $('#lv').onchange = e => { prefs.tutorLevel = e.target.value; savePrefs(); };
  $('#clr').onclick = () => { sessionStorage.removeItem('tutor.hist'); viewTutor(); };
  document.querySelectorAll('.chip').forEach(c => c.onclick = () => { $('#q').value = c.dataset.c; $('#q').focus(); });
  $('#ask').onsubmit = async e => {
    e.preventDefault(); const q = $('#q').value.trim(); if (!q) return;
    hist.push({ role: 'user', text: q }); $('#q').value = '';
    const chat = $('#chat'); chat.insertAdjacentHTML('beforeend', `<div class="msg user">${fmt(q)}</div><div class="msg model">…</div>`);
    const out = chat.lastElementChild;
    const lv = levels().find(l => l.id === prefs.tutorLevel);
    try {
      const system = `คุณคืออาจารย์สอนภาษาบาลีแบบไทย (หลักสูตรแผนกบาลีสนามหลวง) ผู้เรียนอยู่ระดับ ${lv?.title} (${lv?.sub}). ตอบเป็นภาษาไทย เขียนบาลีด้วยอักษรไทยมีพินทุ/นิคหิตแบบสนามหลวง และวงเล็บ IAST เมื่อช่วยได้ อธิบายวิภัตติ ปัจจัย สัมพันธ์ ตามตำราบาลีไวยากรณ์ ถ้าไม่แน่ใจให้บอกตรง ๆ อย่าแต่งอ้างอิงคัมภีร์ขึ้นเอง`;
      const onChunk = t => { out.innerHTML = fmt(t); out.scrollIntoView({ block: 'end' }); };
      const text = engineOf() === 'local'
        ? await localChat(hist.map(m => ({ role: m.role === 'model' ? 'assistant' : 'user', content: m.text })), system, onChunk,
            p => { out.innerHTML = `<span class="muted small">กำลังโหลดโมเดลในเครื่อง… ${esc(p)}</span>`; })
        : await gemini(hist.map(m => ({ role: m.role, parts: [{ text: m.text }] })), { system, onChunk });
      hist.push({ role: 'model', text }); sessionStorage.setItem('tutor.hist', JSON.stringify(hist));
    } catch (err) { out.innerHTML = `<span class="bad">${esc(err.message)}</span>`; hist.pop(); }
  };
}
const fmt = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

// ---------- sync & settings ----------
function linkFor(code) { return `${location.origin}${location.pathname}#import=${code}`; }
function download(name, text) {
  const blob = new Blob([text], { type: 'application/octet-stream' });
  const file = new File([blob], name, { type: 'application/octet-stream' });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: 'บาลีศึกษา progress' }).catch(() => { });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
}

function viewSync() {
  main().innerHTML = `<h1>ย้ายความคืบหน้า & ตั้งค่า</h1>
    <section class="card">
      <h2>ส่งไปอุปกรณ์อื่น</h2>
      <p class="small muted">ไม่มีเซิร์ฟเวอร์ ไม่มีบัญชี — ข้อมูลถูกบีบอัดและเข้ารหัส AES-256-GCM ในเครื่องนี้ แล้วส่งผ่าน QR, ลิงก์ หรือไฟล์ อีกเครื่องใส่รหัสผ่านเดียวกันเพื่อเปิด</p>
      <label>รหัสผ่านสำหรับเข้ารหัส (แนะนำ) <input id="pass" type="password" autocomplete="new-password" placeholder="ว่างไว้ = ไม่เข้ารหัส"></label>
      <div class="row"><button class="btn primary" id="mk">สร้าง QR / ลิงก์</button><button class="btn" id="file">บันทึกเป็นไฟล์ .palisync</button></div>
      <div id="out"></div>
    </section>
    <section class="card">
      <h2>รับจากอุปกรณ์อื่น</h2>
      <p class="small muted">สแกน QR ด้วยกล้อง (เปิดลิงก์อัตโนมัติ) หรือวางรหัส / เลือกไฟล์ — ข้อมูลจะถูกรวมกับของเดิม (เก็บคะแนนสูงสุด ไม่ลบอะไร)</p>
      <textarea id="code" rows="3" placeholder="วางลิงก์หรือรหัส PS1…"></textarea>
      <div class="row"><button class="btn primary" id="imp">นำเข้า</button><label class="btn">เลือกไฟล์<input type="file" id="pick" accept=".palisync,.txt,application/octet-stream" hidden></label></div>
    </section>
    <section class="card">
      <h2>การแสดงผล</h2>
      <label class="switch"><input type="checkbox" id="roman" ${prefs.roman ? 'checked' : ''}> แสดงอักษรโรมัน (IAST)</label>
      <label>ธีม <select id="theme">${[['auto', 'ตามระบบ'], ['light', 'ใบลานกลางวัน'], ['dark', 'ใบลานกลางคืน']].map(([v, t]) => `<option value="${v}" ${prefs.theme === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    </section>
    <section class="card">
      <h2>AI</h2>
      <label>ระบบ AI <select id="engine">
        <option value="local" ${engineOf() === 'local' ? 'selected' : ''}>ฟรีในเครื่อง — ไม่ต้องใช้คีย์ (WebLLM)</option>
        <option value="gemini" ${engineOf() === 'gemini' ? 'selected' : ''}>Gemini — ใช้คีย์ของคุณ (ตรวจการออกเสียงได้)</option>
      </select></label>
      <div id="localbox" ${engineOf() === 'local' ? '' : 'hidden'}>
        <p class="small muted">รันโมเดลโอเพนซอร์สในเบราว์เซอร์ด้วย WebGPU: ไม่มีคีย์ ไม่มีค่าใช้จ่าย ข้อความไม่ออกจากเครื่อง ดาวน์โหลดโมเดลครั้งเดียวแล้วเก็บไว้ในเครื่อง (ใช้ Wi-Fi) · ใช้ได้กับอาจารย์ AI (ข้อความ) เท่านั้น การตรวจเสียงพูดต้องใช้ Gemini · ${navigator.gpu ? '✓ เครื่องนี้รองรับ WebGPU' : '✗ เบราว์เซอร์นี้ไม่รองรับ WebGPU'}</p>
        <label>โมเดล <select id="lmodel">${LOCAL_MODELS.map(([id, t]) => `<option value="${id}" ${(prefs.localModel || LOCAL_MODELS[0][0]) === id ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        <div class="row"><button class="btn" id="preload">ดาวน์โหลดโมเดลล่วงหน้า</button></div>
        <p class="small muted" id="lprog"></p>
      </div>
      <div id="geminibox" ${engineOf() === 'gemini' ? '' : 'hidden'}>
      <p class="small muted">ใช้ Gemini API key ของคุณเอง (สร้างฟรีที่ Google AI Studio) คีย์เก็บใน localStorage ของเครื่องนี้เท่านั้น ไม่รวมอยู่ในข้อมูลที่ส่งไปเครื่องอื่น และเบราว์เซอร์เรียก Google โดยตรง</p>
      <label>API key <input id="key" type="password" value="${esc(prefs.apiKey)}" autocomplete="off"></label>
      <label>Model <input id="model" value="${esc(prefs.model)}"></label>
      <button class="btn" id="savekey">บันทึก</button>
      </div>
    </section>
    <section class="card">
      <h2>ชุดเนื้อหาเพิ่มเติม</h2>
      <p class="small muted">นำเข้าไฟล์ JSON รูปแบบเดียวกับ curriculum (ดู README) เพื่อเพิ่มบทเรียน ป.ธ. ๓–๙</p>
      <label class="btn">นำเข้าชุดเนื้อหา<input type="file" id="pack" accept=".json" hidden></label>
      <button class="btn ghost" id="clrpack">ลบชุดเนื้อหาที่นำเข้า</button>
    </section>
    <section class="card">
      <h2>ข้อมูลในเครื่อง</h2>
      <p class="small muted">บน iPhone/iPad ให้ "เพิ่มไปยังหน้าจอโฮม" เพื่อไม่ให้ Safari ลบข้อมูลเมื่อไม่ได้เปิดนาน ๆ และส่งสำรองไว้เป็นไฟล์เป็นระยะ</p>
      <button class="btn ghost danger" id="reset">ล้างความคืบหน้าทั้งหมด</button>
    </section>`;

  const payload = () => ({ v: 1, lessons: state.lessons, vocab: state.vocab, days: state.days, updated: state.updated });
  $('#mk').onclick = async () => {
    const code = await encode(payload(), $('#pass').value);
    const link = linkFor(code);
    let qr = '';
    if (link.length <= 2300 && window.qrcode) {
      const q = qrcode(0, 'L'); q.addData(link, 'Byte'); q.make();
      qr = `<div class="qr">${q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}</div>`;
    } else qr = '<p class="small">ข้อมูลใหญ่เกินกว่าจะใส่ใน QR — ใช้ลิงก์หรือไฟล์แทน</p>';
    $('#out').innerHTML = `${qr}<textarea readonly rows="3">${esc(link)}</textarea>
      <div class="row"><button class="btn" id="cp">คัดลอกลิงก์</button>${navigator.share ? '<button class="btn" id="sh">แชร์…</button>' : ''}</div>
      <p class="small muted">${$('#pass').value ? 'ลิงก์นี้เข้ารหัสแล้ว อีกเครื่องต้องใส่รหัสผ่านเดียวกัน' : '⚠️ ไม่ได้เข้ารหัส — ใครได้ลิงก์ก็อ่านความคืบหน้าได้'} · ส่วนหลัง # ไม่ถูกส่งไปที่เซิร์ฟเวอร์ GitHub</p>`;
    $('#cp').onclick = () => navigator.clipboard.writeText(link).then(() => toast('คัดลอกแล้ว'));
    $('#sh') && ($('#sh').onclick = () => navigator.share({ url: link, title: 'บาลีศึกษา' }).catch(() => { }));
  };
  $('#file').onclick = async () => download(`palisiksa-${today()}.palisync`, await encode(payload(), $('#pass').value));
  $('#imp').onclick = () => importCode($('#code').value);
  $('#pick').onchange = async e => { const f = e.target.files[0]; if (f) importCode(await f.text()); };
  $('#roman').onchange = e => { prefs.roman = e.target.checked; savePrefs(); };
  $('#theme').onchange = e => { prefs.theme = e.target.value; savePrefs(); applyTheme(); };
  $('#engine').onchange = e => { prefs.engine = e.target.value; savePrefs(); $('#localbox').hidden = prefs.engine !== 'local'; $('#geminibox').hidden = prefs.engine !== 'gemini'; };
  $('#lmodel').onchange = e => { prefs.localModel = e.target.value; savePrefs(); };
  $('#preload').onclick = async () => {
    try { await getLocalEngine(t => $('#lprog') && ($('#lprog').textContent = t)); $('#lprog').textContent = '✓ โหลดโมเดลเรียบร้อย ใช้งานแบบออฟไลน์ได้'; }
    catch (err) { $('#lprog').textContent = err.message; }
  };
  $('#savekey').onclick = () => { prefs.apiKey = $('#key').value.trim(); prefs.model = $('#model').value.trim() || 'gemini-flash-latest'; savePrefs(); toast('บันทึกแล้ว'); };
  $('#pack').onchange = async e => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      const arr = Array.isArray(data) ? data : [data];
      if (!arr.every(l => l.id && Array.isArray(l.lessons))) throw new Error();
      localStorage.setItem(K_PACKS, JSON.stringify([...load(K_PACKS, []), ...arr]));
      toast(`นำเข้า ${arr.reduce((n, l) => n + l.lessons.length, 0)} บทเรียน`);
    } catch { toast('ไฟล์ชุดเนื้อหาไม่ถูกต้อง'); }
  };
  $('#clrpack').onclick = () => { localStorage.removeItem(K_PACKS); toast('ลบแล้ว'); };
  $('#reset').onclick = () => { if (confirm('ล้างความคืบหน้าทั้งหมดในเครื่องนี้?')) { state = { lessons: {}, vocab: {}, days: [], updated: 0 }; saveState(); toast('ล้างแล้ว'); } };
}

async function importCode(code) {
  code = code.trim(); if (!code) return;
  let pass = '';
  if (isEncrypted(code.replace(/^.*#import=/, ''))) { pass = prompt('ใส่รหัสผ่านที่ใช้ตอนส่ง'); if (pass == null) return; }
  try {
    const incoming = await decode(code, pass);
    state = merge(state, incoming); saveState();
    toast(`รวมข้อมูลแล้ว: ${Object.keys(incoming.lessons || {}).length} บทเรียน, ${Object.keys(incoming.vocab || {}).length} คำศัพท์`);
    if (location.hash === '#/learn') route(); else location.hash = '#/learn';
  } catch (e) { toast(e.message || 'นำเข้าไม่สำเร็จ'); }
}

// ---------- shell ----------
function applyTheme() { document.documentElement.dataset.theme = prefs.theme; }
function route() {
  const h = location.hash;
  if (h.startsWith('#import=')) { const code = h.slice(8); history.replaceState(null, '', location.pathname + '#/learn'); importCode(code); }
  const [, page, a, b] = (location.hash || '#/learn').split('/');
  document.querySelectorAll('.nav a').forEach(x => x.classList.toggle('on', x.getAttribute('href') === `#/${page === 'lesson' ? 'learn' : page}`));
  window.speechSynthesis?.cancel();
  ({ learn: viewLearn, lesson: () => viewLesson(a, b), review: viewReview, tutor: viewTutor, sync: viewSync }[page] || viewLearn)();
  window.scrollTo(0, 0);
}
applyTheme();
window.addEventListener('hashchange', route);
route();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
