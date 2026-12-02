import {
  Input, Output, Conversion, ALL_FORMATS, BlobSource, BufferTarget,
  Mp4OutputFormat, Quality, canEncodeVideo,
} from './vendor/mediabunny.min.mjs';

// ---------- Presets (starting points — tune them in Settings) ----------
const DEFAULTS = {
  wa: { name: 'WA Status', res: 1080, fps: 30, codec: 'avc', mbps: 6, split: 60 },
  ig: { name: 'IG Story', res: 1080, fps: 30, codec: 'avc', mbps: 10, split: 60 },
  tt: { name: 'TikTok', res: 1080, fps: 60, codec: 'avc', mbps: 16, split: 600 },
};
const AUDIO_BPS = 128_000;

const $ = (id) => document.getElementById(id);
const state = {
  target: localStorage.getItem('crisp.target') || 'wa',
  presets: loadPresets(),
  file: null, info: null,
  trim: { start: 0, end: 0 },
  crop: false, split: true, hdrToSdr: true,
  busy: null, cancelled: false,
  results: [],
};

function loadPresets() {
  try {
    const saved = JSON.parse(localStorage.getItem('crisp.presets') || '{}');
    const out = {};
    for (const k of Object.keys(DEFAULTS)) out[k] = { ...DEFAULTS[k], ...(saved[k] || {}) };
    return out;
  } catch { return structuredClone(DEFAULTS); }
}
const savePresets = () => localStorage.setItem('crisp.presets', JSON.stringify(state.presets));
const preset = () => state.presets[state.target];

// ---------- Helpers ----------
const fmtTime = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const fmtMB = (b) => b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.max(0.1, b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
function toast(msg, ms = 2600) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
function resLabel(w, h) {
  const s = Math.min(w, h);
  return s >= 2100 ? '4K' : s >= 1400 ? '1440p' : s >= 1000 ? '1080p' : s >= 700 ? '720p' : `${s}p`;
}

// Output dimensions in display orientation
function outputDims() {
  const p = preset(), info = state.info;
  if (!info) return { w: 1080, h: 1920 };
  const srcShort = Math.min(info.w, info.h);
  const short = Math.min(p.res, srcShort); // never upscale
  if (state.crop) return { w: even(short), h: even(short * 16 / 9) };
  const portrait = info.h >= info.w;
  const ratio = Math.max(info.w, info.h) / srcShort;
  return portrait ? { w: even(short), h: even(short * ratio) } : { w: even(short * ratio), h: even(short) };
}
function outputFps() {
  const p = preset(), src = state.info?.fps || 30;
  return p.fps === 0 ? Math.round(src) : Math.min(p.fps, Math.round(src) || p.fps);
}
function segments() {
  const dur = state.trim.end - state.trim.start;
  const len = preset().split;
  if (!state.split || dur <= len + 0.5) return [{ start: state.trim.start, end: state.trim.end }];
  const out = [];
  for (let s = state.trim.start; s < state.trim.end - 0.25; s += len) out.push({ start: s, end: Math.min(s + len, state.trim.end) });
  return out;
}

// ---------- UI rendering ----------
function render() {
  const p = preset();
  document.querySelectorAll('.chip').forEach((b) => b.classList.toggle('on', b.dataset.t === state.target));
  const { w, h } = outputDims();
  $('specRes').textContent = `${w}×${h}`;
  $('specFps').textContent = `${outputFps()} fps`;
  $('specCodec').textContent = `${p.codec === 'hevc' ? 'HEVC' : 'H.264'} · ${p.mbps} Mbps`;
  const dur = state.info ? state.trim.end - state.trim.start : 0;
  const segs = state.info ? segments() : [];
  $('specSize').textContent = state.info
    ? `≈ ${fmtMB(((p.mbps * 1e6 + AUDIO_BPS) * dur) / 8)}${segs.length > 1 ? ` · ${segs.length} parts` : ''}`
    : '–';
  $('splitLabel').textContent = `Split into ${p.split >= 60 && p.split % 60 === 0 ? p.split / 60 + ' min' : p.split + 's'} parts`;
  $('splitToggle').checked = state.split;
  const isHdr = !!state.info?.hdr;
  $('hdrRow').classList.toggle('disabled', !isHdr);
  $('hdrToggle').disabled = !isHdr;
  $('hdrToggle').checked = isHdr && state.hdrToSdr;
  $('cropBtn').setAttribute('aria-pressed', String(state.crop));
  const trimmed = state.info && (state.trim.start > 0.05 || state.trim.end < state.info.duration - 0.05);
  $('trimBtn').textContent = trimmed ? `Trim · ${fmtTime(dur)}` : 'Trim';
  $('trimBtn').setAttribute('aria-pressed', String(!!trimmed));
  $('goBtn').disabled = !state.info || !!state.busy;
}

// ---------- Load a video ----------
async function loadFile(file) {
  try {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const vt = await input.getPrimaryVideoTrack();
    if (!vt) throw new Error('No video track found in this file.');
    const [duration, stats, hdr] = await Promise.all([
      input.computeDuration(),
      vt.computePacketStats(120),
      vt.hasHighDynamicRange().catch(() => false),
    ]);
    input.dispose?.();
    state.file = file;
    state.info = { w: vt.displayWidth, h: vt.displayHeight, fps: stats.averagePacketRate, duration, hdr, codec: vt.codec };
    state.trim = { start: 0, end: duration };

    const v = $('video');
    if (v.src) URL.revokeObjectURL(v.src);
    v.src = URL.createObjectURL(file); v.hidden = false; v.play().catch(() => {});
    $('pickBtn').hidden = true; $('swapBtn').hidden = false;

    const badges = $('badges'); badges.innerHTML = ''; badges.hidden = false;
    const b1 = document.createElement('span'); b1.className = 'badge';
    b1.textContent = `${resLabel(vt.displayWidth, vt.displayHeight)} · ${Math.round(stats.averagePacketRate)}fps`;
    badges.append(b1);
    if (hdr) { const b2 = document.createElement('span'); b2.className = 'badge hdr'; b2.textContent = 'HDR'; badges.append(b2); }
    $('meta').hidden = false;
    $('metaName').textContent = file.name || 'video';
    $('metaInfo').textContent = `${fmtTime(duration)} · ${fmtMB(file.size)}`;
    render();
  } catch (e) {
    console.error(e);
    toast(`Couldn't read that video: ${e.message || e}`, 4000);
  }
}

// ---------- Convert ----------
async function convertSegment(seg, idx, total, onProgress) {
  const p = preset();
  const { w, h } = outputDims();
  const input = new Input({ source: new BlobSource(state.file), formats: ALL_FORMATS });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });

  // Pick ONE audio track: prefer AAC (iPhones may also carry spatial-audio tracks)
  const audioTracks = await input.getAudioTracks();
  let keepAudioId = null;
  for (const t of audioTracks) if (t.codec === 'aac' && await t.canDecode()) { keepAudioId = t.id; break; }
  if (keepAudioId === null) for (const t of audioTracks) if (await t.canDecode()) { keepAudioId = t.id; break; }

  const toneMap = state.info.hdr && state.hdrToSdr;
  let canvas = null, ctx = null;
  if (toneMap) {
    canvas = new OffscreenCanvas(w, h);
    ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  }

  const conversion = await Conversion.init({
    input, output,
    trim: { start: seg.start, end: seg.end },
    showWarnings: false,
    video: () => ({
      width: w, height: h, fit: 'cover',
      frameRate: outputFps(),
      codec: p.codec,
      quality: new Quality({ bitrate: Math.round(p.mbps * 1e6) }),
      keyFrameInterval: 2,
      allowTransformationMetadata: false,
      forceTranscode: true,
      ...(toneMap ? {
        // Drawing HDR frames onto an sRGB canvas lets the browser map them to SDR
        process: (sample) => { sample.draw(ctx, 0, 0, w, h); return canvas; },
        processedWidth: w, processedHeight: h,
      } : {}),
    }),
    audio: (track) => track.id === keepAudioId ? { codec: 'aac' } : { discard: true },
  });
  if (!conversion.isValid) {
    const why = conversion.discardedTracks.map((d) => d.reason).join(', ');
    throw new Error(`Can't convert this video here (${why || 'unsupported'}).`);
  }
  state.busy = conversion;
  conversion.onProgress = (pr) => onProgress((idx + pr) / total);
  await conversion.execute();
  input.dispose?.();
  return new Blob([output.target.buffer], { type: 'video/mp4' });
}

async function run() {
  if (!state.info || state.busy) return;
  const p = preset();
  if (p.codec === 'hevc' && !(await canEncodeVideo('hevc'))) {
    toast('HEVC encoding isn’t supported here — switch to H.264 in Settings.', 4000); return;
  }
  const segs = segments();
  const base = (state.file.name || 'video').replace(/\.[^.]+$/, '');
  state.cancelled = false; state.results = [];
  $('progress').hidden = false; $('progTitle').textContent = 'Optimising…';
  setProgress(0, segs.length);
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  const t0 = performance.now();
  try {
    for (let i = 0; i < segs.length; i++) {
      if (state.cancelled) break;
      $('progTitle').textContent = segs.length > 1 ? `Optimising part ${i + 1} of ${segs.length}` : 'Optimising…';
      const blob = await convertSegment(segs[i], i, segs.length, (f) => setProgress(f, segs.length, t0));
      if (state.cancelled) break;
      const suffix = segs.length > 1 ? `_part${i + 1}` : '';
      state.results.push({
        file: new File([blob], `${base}_${state.target}${suffix}.mp4`, { type: 'video/mp4' }),
        dur: segs[i].end - segs[i].start,
      });
    }
    if (!state.cancelled) showResults();
  } catch (e) {
    console.error(e);
    if (!state.cancelled) toast(`Export failed: ${e.message || e}`, 5000);
  } finally {
    state.busy = null; lock?.release?.();
    $('progress').hidden = true; render();
  }
}
function setProgress(f, total, t0) {
  const pct = Math.min(100, Math.round(f * 100));
  $('progBar').style.width = pct + '%';
  let eta = '';
  if (t0 && f > 0.03) { const el = (performance.now() - t0) / 1000; eta = ` · ~${fmtTime(el / f - el)} left`; }
  $('progSub').textContent = `${pct}%${eta}`;
}

// ---------- Results / sharing ----------
function showResults() {
  const list = $('resultList'); list.innerHTML = '';
  state.results.forEach((r, i) => {
    const row = document.createElement('div'); row.className = 'result';
    const info = document.createElement('div'); info.className = 'info';
    const a = document.createElement('div'); a.textContent = state.results.length > 1 ? `Part ${i + 1}` : r.file.name;
    const b = document.createElement('div'); b.textContent = `${fmtTime(r.dur)} · ${fmtMB(r.file.size)}`;
    info.append(a, b);
    const btn = document.createElement('button'); btn.textContent = 'Share';
    btn.onclick = () => shareFiles([r.file]);
    row.append(info, btn); list.append(row);
  });
  $('shareAllBtn').hidden = state.results.length < 2;
  $('results').hidden = false;
}
async function shareFiles(files) {
  try {
    if (navigator.canShare?.({ files })) { await navigator.share({ files }); return; }
  } catch (e) { if (e.name === 'AbortError') return; console.warn(e); }
  // Fallback: download
  for (const f of files) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  }
}

// ---------- Settings ----------
function openSettings() {
  const p = preset();
  $('setTitle').textContent = `${p.name} settings`;
  $('setRes').value = p.res; $('setFps').value = p.fps; $('setCodec').value = p.codec;
  $('setMbps').value = p.mbps; $('setMbpsLbl').textContent = `${p.mbps} Mbps`; $('setSplit').value = p.split;
  $('settingsSheet').hidden = false;
}
function bindSettings() {
  const upd = (k, v) => { preset()[k] = v; savePresets(); render(); };
  $('setRes').onchange = (e) => upd('res', +e.target.value);
  $('setFps').onchange = (e) => upd('fps', +e.target.value);
  $('setCodec').onchange = (e) => upd('codec', e.target.value);
  $('setMbps').oninput = (e) => { $('setMbpsLbl').textContent = `${e.target.value} Mbps`; upd('mbps', +e.target.value); };
  $('setSplit').onchange = (e) => upd('split', +e.target.value);
  $('setReset').onclick = () => { state.presets[state.target] = { ...DEFAULTS[state.target] }; savePresets(); openSettings(); render(); };
  $('settingsDone').onclick = () => ($('settingsSheet').hidden = true);
}

// ---------- Trim ----------
function openTrim() {
  if (!state.info) return;
  const d = state.info.duration;
  for (const id of ['trimStart', 'trimEnd']) $(id).max = d.toFixed(2);
  $('trimStart').value = state.trim.start; $('trimEnd').value = state.trim.end;
  updTrimLabels(); $('trimSheet').hidden = false;
}
function updTrimLabels() { $('trimStartLbl').textContent = fmtTime(state.trim.start); $('trimEndLbl').textContent = fmtTime(state.trim.end); }
function bindTrim() {
  const v = $('video');
  $('trimStart').oninput = (e) => {
    state.trim.start = Math.min(+e.target.value, state.trim.end - 0.5); e.target.value = state.trim.start;
    v.currentTime = state.trim.start; updTrimLabels(); render();
  };
  $('trimEnd').oninput = (e) => {
    state.trim.end = Math.max(+e.target.value, state.trim.start + 0.5); e.target.value = state.trim.end;
    v.currentTime = state.trim.end; updTrimLabels(); render();
  };
  $('trimReset').onclick = () => { state.trim = { start: 0, end: state.info.duration }; openTrim(); render(); };
  $('trimDone').onclick = () => { $('trimSheet').hidden = true; v.currentTime = state.trim.start; v.play().catch(() => {}); };
  v.addEventListener('timeupdate', () => {
    if (state.info && $('trimSheet').hidden && (v.currentTime > state.trim.end || v.currentTime < state.trim.start - 0.2)) v.currentTime = state.trim.start;
  });
}

// ---------- Wire up ----------
$('pickBtn').onclick = $('swapBtn').onclick = () => $('fileInput').click();
$('fileInput').onchange = (e) => { const f = e.target.files?.[0]; if (f) loadFile(f); e.target.value = ''; };
$('targets').onclick = (e) => {
  const b = e.target.closest('.chip'); if (!b) return;
  state.target = b.dataset.t; localStorage.setItem('crisp.target', state.target); render();
};
$('splitToggle').onchange = (e) => { state.split = e.target.checked; render(); };
$('hdrToggle').onchange = (e) => { state.hdrToSdr = e.target.checked; render(); };
$('cropBtn').onclick = () => { state.crop = !state.crop; render(); };
$('trimBtn').onclick = openTrim;
document.querySelectorAll('[data-soon]').forEach((b) => (b.onclick = () => toast(`${b.dataset.soon} is coming soon`)));
$('settingsBtn').onclick = openSettings;
$('goBtn').onclick = run;
$('cancelBtn').onclick = async () => { state.cancelled = true; try { await state.busy?.cancel(); } catch {} };
$('resultsClose').onclick = () => ($('results').hidden = true);
$('shareAllBtn').onclick = () => shareFiles(state.results.map((r) => r.file));
for (const id of ['results', 'trimSheet', 'settingsSheet']) {
  $(id).addEventListener('click', (e) => { if (e.target.id === id) { $(id).hidden = true; if (id === 'trimSheet') $('trimDone').click(); } });
}
bindSettings(); bindTrim(); render();

if (!('VideoEncoder' in window)) toast('This browser can’t encode video (WebCodecs missing). Update iOS / use Safari.', 6000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// test hook
window.__crisp = { state, loadFile, run };
