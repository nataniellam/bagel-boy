#!/usr/bin/env node
// Local server for the Bagel Boy viewer.
//  - Serves the folder (never hidden files like .env).
//  - POST /api/say {"text": "..."} -> Roger's voice from ElevenLabs, with per-letter timing.
//    Your API key is read from .env here on your computer and never sent to the browser.
//    Results are cached in voice/cache/, so saying the same thing again costs no credits.
//
//   node tools/server.mjs            (PORT env var to change the port; default 8765)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 8765;
const MAX_CHARS = 300;               // longest line "Say it" will send (keeps credit use in check)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg' };

const readJSON = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
function apiKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY.trim();
  try { return fs.readFileSync(path.join(ROOT, '.env'), 'utf8').match(/^\s*ELEVENLABS_API_KEY\s*=\s*["']?([^"'\s]+)/m)?.[1]; } catch { return null; }
}

async function say(text) {
  const voice = readJSON('voice/voices.json').voices[0];
  const cfg = readJSON('voice/lines.json');
  const model = cfg.model || 'eleven_multilingual_v2';
  const settings = cfg.voice_settings || null;
  const hash = crypto.createHash('sha1').update(JSON.stringify([voice.voice_id, model, settings, text])).digest('hex').slice(0, 16);
  const cacheFile = path.join(ROOT, 'voice', 'cache', hash + '.json');
  if (fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  const key = apiKey();
  if (!key) throw Object.assign(new Error('No ElevenLabs API key in .env'), { status: 503 });
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice.voice_id)}/with-timestamps?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ text, model_id: model, voice_settings: settings || undefined }),
  });
  const body = await res.text();
  if (!res.ok) {
    let msg = body; try { const j = JSON.parse(body); msg = j.detail?.message || JSON.stringify(j.detail || j); } catch {}
    throw Object.assign(new Error('ElevenLabs: ' + msg), { status: res.status });
  }
  const out = JSON.parse(body), a = out.alignment || out.normalized_alignment;
  const result = { text, voice: voice.name, audio_base64: out.audio_base64,
    characters: a.characters, start: a.character_start_times_seconds, end: a.character_end_times_seconds };
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify(result));
  console.log(`said (${text.length} chars, new): ${text}`);
  return result;
}

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

http.createServer(async (req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  // Only answer requests coming from this page (not from other sites open in the browser).
  if (url === '/api/say') {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return send(res, 403, { error: 'forbidden' });
    let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 10000) return send(res, 413, { error: 'too long' }); }
    try {
      const text = String(JSON.parse(raw).text || '').replace(/\s+/g, ' ').trim();
      if (!text) return send(res, 400, { error: 'Nothing to say' });
      if (text.length > MAX_CHARS) return send(res, 400, { error: `Keep it under ${MAX_CHARS} characters` });
      return send(res, 200, await say(text));
    } catch (e) { console.error(e.message); return send(res, e.status || 500, { error: e.message }); }
  }
  if (url.split('/').some(seg => seg.startsWith('.'))) return send(res, 403, 'Forbidden', 'text/plain');
  let file = path.join(ROOT, path.normalize(url.endsWith('/') ? url + 'index.html' : url));
  if (!file.startsWith(ROOT)) return send(res, 403, 'Forbidden', 'text/plain');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found', 'text/plain');
    send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Bagel Boy viewer on http://localhost:${PORT}`));
