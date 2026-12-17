#!/usr/bin/env node
// Bagel Boy voice tools (ElevenLabs). No dependencies; needs Node 18+.
//
// Your API key is read from the ELEVENLABS_API_KEY environment variable, or from a file named
// `.env` in the bagel-mascot-3d folder containing a line:  ELEVENLABS_API_KEY=your_key_here
// The key stays on your computer: it is only sent to api.elevenlabs.io.
//
//   node tools/voice.mjs design            Make 3 voice previews from voice/voice-brief.json
//   node tools/voice.mjs save <1|2|3>      Keep one preview as Bagel Boy's voice (saved to your account)
//   node tools/voice.mjs lines [--force] [--voice=roger]
//                                         Generate every line in voice/lines.json for each voice in
//                                         voice/voices.json (audio + per-letter timing)
//
// Output: voice/previews/*.mp3, voice/voice.json, voice/lines/<voice>/<id>.mp3 + <id>.json, voice/lines/index.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VOICE = path.join(ROOT, 'voice');
const API = 'https://api.elevenlabs.io';

function apiKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY.trim();
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const m = fs.readFileSync(envFile, 'utf8').match(/^\s*ELEVENLABS_API_KEY\s*=\s*["']?([^"'\s]+)/m);
    if (m) return m[1];
  }
  fail(`No API key found. Create ${path.relative(process.cwd(), envFile)} with a line:\n  ELEVENLABS_API_KEY=your_key_here`);
}
function fail(msg) { console.error('\n✖ ' + msg + '\n'); process.exit(1); }
const readJSON = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const writeJSON = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n'); };

async function call(method, route, body, query = '') {
  const res = await fetch(API + route + query, {
    method,
    headers: { 'xi-api-key': apiKey(), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try { const j = JSON.parse(text); detail = j.detail?.message || j.detail?.[0]?.msg || JSON.stringify(j.detail || j); } catch {}
    const e = new Error(`ElevenLabs said ${res.status}: ${detail}`); e.status = res.status; throw e;
  }
  return JSON.parse(text);
}

// ---------- design: previews from a description ----------
async function design() {
  const brief = readJSON(path.join(VOICE, 'voice-brief.json'));
  if (!brief.description) fail('voice/voice-brief.json needs a "description".');
  const sample = brief.sample_text;
  if (sample && (sample.length < 100 || sample.length > 1000)) fail(`sample_text must be 100–1000 characters (it is ${sample.length}).`);
  console.log('Designing voices from:\n  "' + brief.description + '"\n');
  const out = await call('POST', '/v1/text-to-voice/design', {
    voice_description: brief.description,
    model_id: brief.design_model || 'eleven_ttv_v4',
    ...(sample ? { text: sample } : { auto_generate_text: true }),
  }, '?output_format=mp3_44100_128');
  const dir = path.join(VOICE, 'previews');
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const list = out.previews.map((p, i) => {
    const file = `preview-${i + 1}.mp3`;
    fs.writeFileSync(path.join(dir, file), Buffer.from(p.audio_base_64, 'base64'));
    return { n: i + 1, file, generated_voice_id: p.generated_voice_id, seconds: p.duration_secs };
  });
  writeJSON(path.join(dir, 'previews.json'), { description: brief.description, text: out.text, previews: list });
  console.log(`Saved ${list.length} previews to voice/previews/ (they also play in the viewer).`);
  console.log('Listen, then keep one with:  node tools/voice.mjs save <number>');
}

// ---------- save: keep a preview as a permanent voice ----------
async function save(n) {
  const meta = readJSON(path.join(VOICE, 'previews', 'previews.json'));
  const pick = meta.previews.find(p => p.n === Number(n));
  if (!pick) fail(`No preview ${n}. Choose ${meta.previews.map(p => p.n).join(', ')}.`);
  const brief = readJSON(path.join(VOICE, 'voice-brief.json'));
  const v = await call('POST', '/v1/text-to-voice', {
    voice_name: brief.name || 'Bagel Boy',
    voice_description: brief.description,
    generated_voice_id: pick.generated_voice_id,
    played_not_selected_voice_ids: meta.previews.filter(p => p !== pick).map(p => p.generated_voice_id),
  });
  writeJSON(path.join(VOICE, 'voice.json'), { voice_id: v.voice_id, name: v.name || brief.name, from_preview: pick.n });
  console.log(`Saved voice "${v.name || brief.name}" (${v.voice_id}) to your ElevenLabs account.`);
  console.log('Now generate the lines with:  node tools/voice.mjs lines');
}

// ---------- lines: text -> audio + character timing, for every voice ----------
// Voices come from voice/voices.json (falls back to voice/voice.json). Each voice gets its own folder
// voice/lines/<key>/. A voice the account can't use (e.g. a Voice Library voice on the free plan) is
// skipped with a note instead of stopping the run.
async function lines(force, only) {
  const cfg = readJSON(path.join(VOICE, 'lines.json'));
  let voices;
  if (fs.existsSync(path.join(VOICE, 'voices.json'))) voices = readJSON(path.join(VOICE, 'voices.json')).voices;
  else if (fs.existsSync(path.join(VOICE, 'voice.json'))) { const v = readJSON(path.join(VOICE, 'voice.json')); voices = [{ key: 'main', name: v.name || 'Bagel Boy', voice_id: v.voice_id }]; }
  else fail('No voices listed. Add voice/voices.json, or run "design" then "save".');
  if (only) voices = voices.filter(v => v.key === only);
  for (const line of cfg.lines) if (!/^[a-z0-9-]+$/.test(line.id)) fail(`Line id "${line.id}" must be lowercase letters, numbers and dashes.`);
  const idxFile = path.join(VOICE, 'lines', 'index.json');
  const prev = fs.existsSync(idxFile) ? readJSON(idxFile) : { voices: [] };
  const ready = new Map(prev.voices?.map(v => [v.key, v]) || []);
  let chars = 0;
  for (const v of voices) {
    console.log(`\n${v.name} (${v.key})`);
    const dir = path.join(VOICE, 'lines', v.key);
    fs.mkdirSync(dir, { recursive: true });
    let ok = true;
    for (const line of cfg.lines) {
      const mp3 = path.join(dir, line.id + '.mp3'), js = path.join(dir, line.id + '.json');
      const same = fs.existsSync(js) && readJSON(js).text === line.text && readJSON(js).voice_id === v.voice_id;
      if (same && fs.existsSync(mp3) && !force) { console.log('  = ' + line.id + ' (unchanged)'); continue; }
      process.stdout.write('  + ' + line.id + ' … ');
      try {
        const out = await call('POST', `/v1/text-to-speech/${encodeURIComponent(v.voice_id)}/with-timestamps`, {
          text: line.text, model_id: cfg.model || 'eleven_multilingual_v2', voice_settings: cfg.voice_settings || undefined,
        }, '?output_format=mp3_44100_128');
        const a = out.alignment || out.normalized_alignment;
        if (!a) throw new Error('no timing came back');
        fs.writeFileSync(mp3, Buffer.from(out.audio_base64, 'base64'));
        writeJSON(js, { text: line.text, voice_id: v.voice_id, characters: a.characters, start: a.character_start_times_seconds, end: a.character_end_times_seconds });
        chars += line.text.length;
        console.log('done (' + a.character_end_times_seconds.at(-1).toFixed(1) + ' s)');
      } catch (e) {
        console.log('skipped\n    ' + e.message);
        ok = false;
        if (e.status === 401 || e.status === 402 || e.status === 404) break;   // the rest would fail the same way
      }
    }
    if (ok) ready.set(v.key, { key: v.key, name: v.name, note: v.note || '' });
    else { ready.delete(v.key); fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const order = (readJSON(path.join(VOICE, 'voices.json')).voices || []).map(v => v.key);
  const list = [...ready.values()].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  writeJSON(idxFile, { voices: list, lines: cfg.lines.map(({ id, text }) => ({ id, text })) });
  console.log(`\n${list.length} voice(s) ready: ${list.map(v => v.name).join(', ') || 'none'}. ~${chars} characters used this run.`);
}

process.on('unhandledRejection', (e) => fail(e.message));
const [cmd, arg] = process.argv.slice(2);
if (cmd === 'design') await design();
else if (cmd === 'save') await save(arg);
else if (cmd === 'lines') await lines(process.argv.includes('--force'), (process.argv.find(a => a.startsWith('--voice=')) || '').slice(8) || null);
else console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 15).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
