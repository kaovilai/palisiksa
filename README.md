# บาลีศึกษา (PaliSiksa)

Learn Pali in Thai script, from the basics up to ป.ธ. ๙. This is a **static PWA**: plain HTML, CSS and ES modules, with no build step, no backend and no accounts.

- **Hosting:** GitHub Pages (free). No server code, database, auth provider or API keys of yours are deployed.
- **Progress:** saved in `localStorage` on each device. Works offline once loaded, via the service worker.
- **Moving progress to another device:** no hosted credential store. Your progress is compressed and optionally encrypted on the device (PBKDF2-SHA256, 310k iterations, then AES-256-GCM), then carried by:
  - **QR code / link:** the data sits in the URL `#fragment`, which browsers never send to the server. Scan the QR with the iPad or phone camera, enter the passphrase, and it merges.
  - **`.palisync` file:** through the share sheet, AirDrop, Drive or email.
  - Importing **merges** with what is already there (best score kept, vocab united, streak days united), so you can go back and forth between devices.
- **Free AI tutor with no key:** by default the tutor runs an open model (Qwen3, via [WebLLM](https://github.com/mlc-ai/web-llm)) **inside the browser** using WebGPU. No key, no cost, and messages never leave the device. The model downloads once (about 1 GB for 1.7B, 2.3 GB for 4B; WebLLM is loaded from the jsDelivr CDN and the weights from Hugging Face) and is then cached for offline use. GPUs without fp16 shaders fall back to the q4f32 build automatically. Needs WebGPU: recent Chrome/Edge on desktop and Android, or Safari on iPadOS/macOS 26+. Small models make mistakes with Pali, so check answers against a textbook.
- **Gemini (optional, better quality, pronunciation check):** bring your own Gemini API key (free tier from Google AI Studio). The key stays in that device's `localStorage`, is never included in transfers, and the browser calls Google directly.
- **Without AI:** on-device Thai TTS (0.7x / 1x / 1.2x), recording with playback, self-rating, quizzes and Leitner flashcards.

## Deploy on GitHub Pages

```sh
git remote add origin git@github.com:<you>/palisiksa.git
git push -u origin main
```
Then go to repo **Settings → Pages → Deploy from a branch → `main` / root**. The site appears at `https://<you>.github.io/palisiksa/`.

When you change files, bump `VERSION` in `sw.js` so installed copies pick up the update.

## Run locally / test

```sh
python3 -m http.server 8000   # open http://localhost:8000
node tests/test.mjs           # transliteration, crypto round-trip, merge, curriculum sanity
```

## Content

Write Pali **only in Thai script** (สนามหลวง convention, with พินทุ ฺ and นิคหิต ํ). IAST is generated automatically by `js/translit.js`.

Built in: the foundation level (vowels, consonants, marks, นโม, ไตรสรณคมน์, อิติปิ โส), ประโยค ๑–๒ (ปุริส declension, วัตตมานา, basic sentences, Dhammapada verses 1, 2, 5, 183), and representative lessons for every level from ป.ธ. ๓ to ๙ (Dhammapada, มงคลสูตร, Vinaya terms and the เวรัญชกัณฑ์, the opening verse of the Visuddhimagga, ครุ/ลหุ, the opening of the Abhidhammatthasaṅgaha) plus Thai→มคธ composition drills. These are samples of each level, not the full exam syllabus. Add more by editing `js/curriculum.js`, or import a **content pack** (Settings → นำเข้าชุดเนื้อหา):

```json
{ "id": "pt3", "title": "ป.ธ. ๓", "lessons": [
  { "id": "pt3-x", "title": "…", "intro": "…", "compose": false,
    "lines": [ { "pali": "…", "th": "คำแปล", "say": "optional Thai reading for TTS" } ],
    "words": { "token": "meaning" } } ] }
```
Set `"compose": true` for a Thai→มคธ drill: the Thai is shown first and the Pali stays hidden until revealed. Every space-separated token in `lines[].pali` should have an entry in `words`. `tests/test.mjs` checks this for the built-in curriculum.

## Known limits
- Speech uses the OS's Thai voice. It reads Thai-script Pali approximately, so use `say` to give a correct reading.
- Safari may clear site data after about 7 days without use **unless the app is added to the Home Screen**. Export a `.palisync` backup now and then.
- A transfer link can only fit in a QR code while progress is small (about 2 KB). Beyond that, use the link or the file.

Fonts: Noto Serif Thai and Sarabun (SIL OFL), bundled. QR code: qrcode-generator (MIT).
