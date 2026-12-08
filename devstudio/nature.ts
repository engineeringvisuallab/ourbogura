import { AmbientNature } from '../src/audio/AmbientNature';

// Dawn, noon, dusk, night (by a pond): 15 s each, as one mono 16-bit WAV (base64) for listening.
void (async () => {
  const parts: [number, boolean][] = [[6.0, false], [12.5, false], [18.4, false], [22.5, true]];
  const bufs = [];
  for (const [h, w] of parts) bufs.push(await AmbientNature.renderDemo(h, 15, { nearWater: w }));
  const n = bufs.reduce((a, b) => a + b.length, 0);
  const mono = new Float32Array(n);
  let o = 0, peak = 0;
  const rms: number[] = [];
  for (const b of bufs) {
    const L = b.getChannelData(0), R = b.getChannelData(1);
    let s = 0;
    for (let i = 0; i < b.length; i++) { const v = (L[i] + R[i]) / 2; mono[o + i] = v; peak = Math.max(peak, Math.abs(v)); s += v * v; }
    rms.push(+Math.sqrt(s / b.length).toFixed(4));
    o += b.length;
  }
  const k = 0.5 / Math.max(1e-6, peak); // keep it a soft background in the demo too
  const data = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (q: number, t: string): void => { for (let i = 0; i < t.length; i++) data.setUint8(q + i, t.charCodeAt(i)); };
  w(0, 'RIFF'); data.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true);
  data.setUint16(22, 1, true); data.setUint32(24, 44100, true); data.setUint32(28, 88200, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
  w(36, 'data'); data.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, mono[i] * k)) * 32767, true);
  const bytes = new Uint8Array(data.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  (window as unknown as Record<string, unknown>).__wav = btoa(bin);
  (window as unknown as Record<string, unknown>).__rms = rms;
  (window as unknown as Record<string, unknown>).__done = true;
})();
