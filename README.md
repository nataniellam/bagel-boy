# Bagel Boy

A talking 3D bagel mascot for the browser. The bagel hole is his mouth and it lip-syncs to speech. He smokes every few seconds and turns to follow the cursor.

**Live:** https://nataniellam.github.io/bagel-boy/

## What's here

| Path | What it is |
| --- | --- |
| `index.html` | The viewer (three.js, no build step) |
| `bagel-boy-v3.2.glb` | The rigged mascot model (Bagel Boy) |
| `bagel-boy-2.glb` | Second model: camo bucket hat and bandana (Bagel Boy 2) |
| `bagel-boy-3.glb` | Third model: beanie, skateboard, bracelets and keychain (Bagel Boy 3) |
| `voice/lines.json` | The script: lines Bagel Boy can say, plus voice settings |
| `voice/lines/roger/` | Pre-generated ElevenLabs audio + per-letter timing for each line |
| `tools/voice.mjs` | Generates the lines with ElevenLabs |
| `tools/server.mjs` | Local server; lets "Say it" speak typed text in Roger's voice |

## Run it locally

```bash
node tools/server.mjs
```

Then open http://localhost:8765.

To use Roger's voice for typed text and to generate new lines, create a `.env` file in this folder containing `ELEVENLABS_API_KEY=your_key`. It's ignored by git, so it never gets uploaded. On the public site, "Say it" uses the browser's own voice, and "Play line" plays the pre-generated clips.

## Add or change lines

Edit `voice/lines.json`, then run:

```bash
node tools/voice.mjs lines
```

Commit the new files in `voice/lines/roger/`.
