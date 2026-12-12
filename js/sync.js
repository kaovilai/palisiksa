// Serverless progress transfer.
// Payload = JSON → deflate → (optional) AES-256-GCM with PBKDF2-SHA256 key → base64url.
// Format: "PS1" + flag char ("p" plain | "e" encrypted) + base64url(bytes)
//   encrypted bytes = salt(16) | iv(12) | ciphertext

const ITER = 310000;
const te = new TextEncoder();
const td = new TextDecoder();

function b64u(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64u(str) {
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}
async function deriveKey(pass, salt) {
  const base = await crypto.subtle.importKey('raw', te.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encode(obj, passphrase = '') {
  const packed = await pipe(te.encode(JSON.stringify(obj)), new CompressionStream('deflate-raw'));
  if (!passphrase) return 'PS1p' + b64u(packed);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, packed));
  const all = new Uint8Array(28 + ct.length);
  all.set(salt, 0); all.set(iv, 16); all.set(ct, 28);
  return 'PS1e' + b64u(all);
}

export function isEncrypted(code) { return code.trim().startsWith('PS1e'); }

export async function decode(code, passphrase = '') {
  code = code.trim().replace(/^.*#import=/, '');
  if (!code.startsWith('PS1')) throw new Error('รหัสไม่ถูกต้อง');
  const flag = code[3];
  let bytes = unb64u(code.slice(4));
  if (flag === 'e') {
    if (!passphrase) throw new Error('ต้องใส่รหัสผ่าน');
    const key = await deriveKey(passphrase, bytes.subarray(0, 16));
    try {
      bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(16, 28) }, key, bytes.subarray(28)));
    } catch { throw new Error('รหัสผ่านไม่ถูกต้อง'); }
  } else if (flag !== 'p') throw new Error('รูปแบบไม่รองรับ');
  return JSON.parse(td.decode(await pipe(bytes, new DecompressionStream('deflate-raw'))));
}

// Conflict-safe merge: never loses progress from either side.
export function merge(a, b) {
  const out = structuredClone(a);
  out.lessons = { ...a.lessons };
  for (const [id, p] of Object.entries(b.lessons || {})) {
    const q = out.lessons[id];
    out.lessons[id] = !q ? p : {
      best: Math.max(q.best || 0, p.best || 0),
      done: !!(q.done || p.done),
      attempts: (q.attempts || 0) > (p.attempts || 0) ? q.attempts : p.attempts,
      at: Math.max(q.at || 0, p.at || 0),
    };
  }
  out.vocab = { ...a.vocab };
  for (const [k, v] of Object.entries(b.vocab || {})) {
    const u = out.vocab[k];
    out.vocab[k] = !u || (v.at || 0) > (u.at || 0) ? v : u;
  }
  out.days = [...new Set([...(a.days || []), ...(b.days || [])])].sort();
  out.updated = Math.max(a.updated || 0, b.updated || 0);
  return out;
}
