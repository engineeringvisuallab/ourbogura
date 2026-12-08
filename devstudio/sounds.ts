import { AnimalSounds, type Call } from '../src/audio/AnimalSounds';

// Renders every animal / bird call offline (5 m away) and exposes a mono 16-bit WAV as base64 + per-call loudness.
const CALLS: Call[] = ['cow', 'buffalo', 'goat', 'sheep', 'dog', 'cat', 'chicken', 'rooster', 'duck', 'horse', 'crow', 'chirp', 'raptor', 'parrot'];
const GAP = 2.6;
void (async () => {
  const buf = await new AnimalSounds().renderDemo(CALLS, GAP);
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  const n = L.length;
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i] + R[i]) / 2);
  const k = peak > 0 ? 0.9 / peak : 1;
  const rms = CALLS.map((c, j) => {
    let s = 0, m = 0;
    for (let i = Math.floor(j * GAP * 44100); i < Math.min(n, Math.floor((j + 1) * GAP * 44100)); i++) { const v = (L[i] + R[i]) / 2; s += v * v; m++; }
    return [c, +Math.sqrt(s / Math.max(1, m)).toFixed(4)];
  });
  const data = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o: number, t: string): void => { for (let i = 0; i < t.length; i++) data.setUint8(o + i, t.charCodeAt(i)); };
  w(0, 'RIFF'); data.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true);
  data.setUint16(22, 1, true); data.setUint32(24, 44100, true); data.setUint32(28, 88200, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
  w(36, 'data'); data.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, ((L[i] + R[i]) / 2) * k)) * 32767, true);
  const bytes = new Uint8Array(data.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  (window as unknown as Record<string, unknown>).__wav = btoa(bin);
  (window as unknown as Record<string, unknown>).__rms = rms;
  (window as unknown as Record<string, unknown>).__done = true;
})();
