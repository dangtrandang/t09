import fs from 'node:fs';
import path from 'node:path';
const sampleRate = 44100, seconds = 20, frames = sampleRate * seconds;
const outDir = path.resolve('web/public/assets/audio');
fs.mkdirSync(outDir, { recursive: true });
const data = Buffer.alloc(frames * 2);
const notes = [110, 164.81, 220, 261.63, 329.63];
let seed = 0x09a31;
for (let i = 0; i < frames; i++) {
  const t = i / sampleRate;
  const fade = Math.min(1, t / 0.8, (seconds - t) / 0.8);
  const phase = t / seconds;
  let pad = 0;
  for (let n = 0; n < notes.length; n++) pad += Math.sin(2 * Math.PI * notes[n] * t + n * 0.7) * (0.10 / (n + 1));
  seed = (seed * 1664525 + 1013904223) >>> 0;
  const noise = (seed / 0xffffffff * 2 - 1);
  const rain = Math.sin(2 * Math.PI * (0.17 * t + 0.025 * Math.sin(2 * Math.PI * 0.03 * t))) * noise * 0.12;
  const radio = Math.sin(2 * Math.PI * 392 * t) * (0.025 + 0.018 * Math.sin(2 * Math.PI * 0.12 * t));
  // Match both endpoints to make looping transitions unobtrusive.
  const seam = Math.sin(Math.PI * phase) ** 2;
  const sample = Math.max(-0.92, Math.min(0.92, (pad + rain + radio) * fade * (0.58 + 0.42 * seam)));
  data.writeInt16LE(Math.round(sample * 32767), i * 2);
}
const header = Buffer.alloc(44);
header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
header.write('data', 36); header.writeUInt32LE(data.length, 40);
fs.writeFileSync(path.join(outDir, 'bunker_ambient.wav'), Buffer.concat([header, data]));
console.log(`Wrote ${frames} samples (${seconds}s) to ${path.join(outDir, 'bunker_ambient.wav')}`);
