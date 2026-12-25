/**
 * Generates expressive ElevenLabs studio voiceover MP3s for all tutorial chapters.
 * Voice: Chris (iP95p4xoKVk53GoZ742B) — crisp, energetic fintech explainer.
 * Usage: npx tsx scripts/generate_tutorial_audio.mjs [--force] [--model=eleven_multilingual_v2]
 */
import fs from 'node:fs';
import path from 'node:path';
import { TUTORIAL_VIDEO_COURSES } from '../src/data/sectionTutorials.ts';

const VOICE_ID = process.env.ELEVENLABS_VOICE_ID || 'iP95p4xoKVk53GoZ742B'; // Chris
const force = process.argv.includes('--force');
const modelArg = process.argv.find((a) => a.startsWith('--model='));
const MODEL_ID = modelArg ? modelArg.slice('--model='.length) : 'eleven_multilingual_v2';

function readEnvKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY.trim();
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return '';
  const line = fs
    .readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.trim().startsWith('ELEVENLABS_API_KEY='));
  return line ? line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '') : '';
}

const apiKey = readEnvKey();
if (!apiKey) {
  console.error('ELEVENLABS_API_KEY not found in .env or environment.');
  process.exit(1);
}

const outDir = path.resolve(process.cwd(), 'public', 'tutorials', 'audio');
fs.mkdirSync(outDir, { recursive: true });

let totalChars = 0;
let generated = 0;
let skipped = 0;
const manifest = {};

for (const course of TUTORIAL_VIDEO_COURSES) {
  for (let i = 0; i < course.chapters.length; i++) {
    const ch = course.chapters[i];
    const fileName = `${course.id}_ch${i}.mp3`;
    const filePath = path.join(outDir, fileName);
    const text = (ch.narration || ch.caption || '').trim();
    if (!text) continue;
    totalChars += text.length;

    if (!force && fs.existsSync(filePath) && fs.statSync(filePath).size > 2000) {
      const sz = fs.statSync(filePath).size;
      manifest[fileName] = { bytes: sz, durationSec: Number(((sz * 8) / 128_000).toFixed(2)) };
      skipped++;
      continue;
    }

    const resp = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(VOICE_ID)}?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text,
          model_id: MODEL_ID,
          voice_settings: {
            stability: 0.36,
            similarity_boost: 0.78,
            style: 0.36,
            use_speaker_boost: true,
          },
        }),
      }
    );

    if (!resp.ok) {
      const errText = (await resp.text()).slice(0, 300);
      console.error(`FAIL ${fileName} HTTP ${resp.status}: ${errText}`);
      process.exit(1);
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    fs.writeFileSync(filePath, buf);
    const dur = Number(((buf.length * 8) / 128_000).toFixed(2));
    manifest[fileName] = { bytes: buf.length, durationSec: dur };
    generated++;
    console.log(`OK ${fileName} | ${text.length} chars | ${dur}s | ${(buf.length / 1024).toFixed(1)} KB`);

    // Gentle pacing between calls
    await new Promise((r) => setTimeout(r, 150));
  }
}

fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`\nDONE: model=${MODEL_ID} generated=${generated} skipped=${skipped} totalChars=${totalChars}`);
