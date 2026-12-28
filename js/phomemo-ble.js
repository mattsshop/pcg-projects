// Print straight to a Phomemo label printer (M110 / M120 / M200 / M220 family) over Bluetooth,
// using Web Bluetooth — works in Chrome on Android, Windows, Mac and ChromeOS. Not on iPhone/iPad
// (Apple doesn't allow websites to use Bluetooth there).
//
// Protocol (from the open-source phomemo-tools / pyphomemo projects):
//   speed   1b 4e 0d <1..5>      density 1b 4e 04 <1..15>      media 1f 11 <0a = labels with gaps>
//   raster  1d 76 30 00 <bytesPerLine LE16> <lines LE16> <1-bit bitmap, MSB = left, 1 = black>
//   footer  1f f0 05 00 1f f0 03 00
// Sent to GATT service 0xff00 / characteristic 0xff02 in 128-byte chunks with short pauses.

// Full 128-bit UUID strings: some iPhone Bluetooth browsers reject the short 16-bit numbers.
const U16 = (h) => `0000${h}-0000-1000-8000-00805f9b34fb`;
// Browsers report UUIDs differently ("ff02", "FF02", "0000ff02", full) — compare them in full lowercase form.
const fullUuid = (u) => { u = String(u || '').toLowerCase(); if (/^[0-9a-f]{4}$/.test(u)) return U16(u); if (/^[0-9a-f]{8}$/.test(u)) return u + '-0000-1000-8000-00805f9b34fb'; return u; };
const isUuid = (c, h) => fullUuid(c && c.uuid) === U16(h);
const SERVICES = [U16('ff00'), U16('ffe0'), U16('ae30'), '49535343-fe7d-4ae5-8fa9-9fafd205e455'];
const IOS = typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
let showAll = IOS; // iPhone Bluetooth browsers: skip the filtered list
let CHUNK = 128;
let chunkDelay = 20;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Chrome (Android / PC) has navigator.bluetooth. On iPhone, Safari doesn't — but Bluetooth browsers such as
// Bluefy provide it, and the WebBLE Safari extension provides navigator.webble.
const BT = typeof navigator !== 'undefined' ? (navigator.bluetooth || navigator.webble || null) : null;
export const BLE_SUPPORTED = !!BT;

let device = null, ch = null, notify = null;
let lastMsg = 0, skipNotify = false;
let rx = []; // bytes received on the status channel
// Step log, shown in the app under the Print button to help troubleshoot.
export const log = [];
let onLog = () => {};
export function setLogListener(fn) { onLog = fn || (() => {}); }
function note(t) { const s = new Date().toLocaleTimeString() + '  ' + t; log.push(s); if (log.length > 60) log.shift(); onLog(s); }

export const isConnected = () => !!(device && device.gatt && device.gatt.connected && ch);
export const printerName = () => (device ? device.name || 'Phomemo printer' : '');

// After picking a printer for the first time Android may still be finishing the pairing —
// wait until the printer is heard (or 3 s) before connecting.
async function waitReady() {
  try {
    if (typeof device.watchAdvertisements !== 'function' || typeof device.addEventListener !== 'function') { note('Waiting 3 s for pairing…'); return wait(3000); }
    await new Promise((res) => {
      const ac = typeof AbortController === 'function' ? new AbortController() : null; let done = false;
      const fin = () => { if (!done) { done = true; try { if (ac) ac.abort(); } catch (e) { /* ignore */ } res(); } };
      setTimeout(fin, 4000);
      try { device.addEventListener('advertisementreceived', fin, { once: true }); } catch (e) { /* ignore */ }
      try { Promise.resolve(device.watchAdvertisements(ac ? { signal: ac.signal } : undefined)).catch(fin); } catch (e) { fin(); }
    });
  } catch (e) { note('Pairing wait skipped: ' + errText(e)); await wait(2000); }
}

export function errText(e) {
  if (!e) return 'unknown error';
  const t = [e.name && e.name !== 'Error' ? e.name : '', e.message || ''].filter(Boolean).join(': ');
  return t || String(e) || 'unknown error';
}

async function openGatt() {
  note('Connecting to ' + printerName() + '…');
  const server = await device.gatt.connect();
  await wait(300);
  let svc = null;
  for (const s of SERVICES) { try { svc = await server.getPrimaryService(s); note('Found printer service ' + String(s).slice(4, 8)); break; } catch (e) { /* try next */ } }
  if (!svc) throw new Error(device.gatt.connected ? 'No Phomemo printer service found' : 'Printer dropped the connection while connecting');
  let chars = [];
  try { chars = await svc.getCharacteristics(); } catch (e) { /* some iPhone Bluetooth browsers only support looking one up */ }
  note('Channels: ' + (chars.map((c) => fullUuid(c.uuid).slice(4, 8)).join(', ') || 'none listed'));
  // Ask for the print channel (ff02) by its exact ID first, then fall back to the list.
  ch = null;
  try { ch = await svc.getCharacteristic(U16('ff02')); } catch (e) { /* not by ID */ }
  if (!ch) ch = chars.find((c) => isUuid(c, 'ff02')) || null;
  if (!ch) { note('No ff02 print channel — trying the first writable one'); ch = chars.find((c) => c.properties && (c.properties.writeWithoutResponse || c.properties.write)) || null; }
  if (!ch) throw new Error('No writable printer channel found');
  let statusCh = chars.find((c) => isUuid(c, 'ff03')) || null;
  if (!statusCh) { try { statusCh = await svc.getCharacteristic(U16('ff03')); } catch (e) { /* none */ } }
  const pr = ch.properties || {};
  note(`Print channel ${fullUuid(ch.uuid).slice(4, 8)} — props: ${pr.writeWithoutResponse ? 'writeNoReply ' : ''}${pr.write ? 'write ' : ''}${pr.notify ? 'notify' : ''}; methods: ${typeof ch.writeValueWithoutResponse === 'function' ? 'writeValueWithoutResponse ' : ''}${typeof ch.writeValue === 'function' ? 'writeValue' : ''}`);
  notify = null;
  if (!skipNotify) {
    try {
      const n = statusCh;
      if (n) {
        await n.startNotifications();
        n.addEventListener('characteristicvaluechanged', (ev) => {
          lastMsg = Date.now();
          try { const v = ev.target.value; rx.push(...new Uint8Array(v.buffer, v.byteOffset || 0, v.byteLength)); if (rx.length > 128) rx = rx.slice(-128); } catch (e) { /* ignore */ }
        });
        notify = n; note('Status channel on');
      }
    } catch (e) { note('Status channel not available: ' + errText(e)); }
  }
  await wait(500);
  if (!device.gatt.connected) {
    if (notify || !skipNotify) { skipNotify = true; note('Link dropped after turning on the status channel — will reconnect without it'); }
    throw new Error('Printer dropped the connection');
  }
  note('Connected');
}

// Must be called from a tap/click (browser rule for Bluetooth pairing).
export async function connect() {
  if (!BLE_SUPPORTED) throw new Error('This browser can\'t use Bluetooth. Use Chrome on Android or a computer, or the Bluefy app on iPhone.');
  let fresh = false;
  if (!device) {
    note('Opening printer list… (' + (navigator.bluetooth ? 'Web Bluetooth' : 'WebBLE') + ', ' + (/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'computer') + ')');
    if (showAll) {
      note('Showing all nearby Bluetooth devices — pick the M110 (or the name starting with Q)');
      device = await BT.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
    } else {
      try {
        device = await BT.requestDevice({
          filters: [{ namePrefix: 'M1' }, { namePrefix: 'M2' }, { namePrefix: 'Q' }, { namePrefix: 'Phomemo' }, { services: [U16('ff00')] }],
          optionalServices: SERVICES
        });
      } catch (e) {
        if (e && e.name === 'NotFoundError' && !/filter/i.test(e.message || '')) throw e; // user cancelled
        // The browser only allows opening the list right after a tap, so ask for one more tap.
        showAll = true;
        note('Filtered list not supported (' + errText(e) + ')');
        throw new Error('This browser needs the full device list — tap Print again and pick the M110.');
      }
    }
    note('Picked: ' + printerName());
    try { device.addEventListener('gattserverdisconnected', () => { ch = null; notify = null; }); }
    catch (e) { try { device.ongattserverdisconnected = () => { ch = null; notify = null; }; } catch (x) { /* ignore */ } }
    fresh = true;
  }
  if (!device.gatt) { const n = printerName(); forget(); throw new Error('This browser gave no Bluetooth connection for "' + n + '"'); }
  if (device.gatt.connected && ch) return printerName();
  if (fresh) await waitReady();
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { await openGatt(); return printerName(); }
    catch (e) { lastErr = e; note('Connect attempt ' + (attempt + 1) + ' failed: ' + errText(e)); try { device.gatt.disconnect(); } catch (x) { /* ignore */ } await wait(800 * (attempt + 1)); }
  }
  throw lastErr;
}

export function forget() {
  try { if (device && device.gatt.connected) device.gatt.disconnect(); } catch (e) { /* ignore */ }
  device = null; ch = null; notify = null;
}

async function write(bytes) {
  if (!ch || !device || !device.gatt.connected) throw new Error('Printer not connected');
  const pr = ch.properties || {};
  if (typeof ch.writeValueWithoutResponse === 'function' && pr.writeWithoutResponse !== false) {
    try { await ch.writeValueWithoutResponse(bytes); return; } catch (e) { if (typeof ch.writeValue !== 'function') throw e; }
  }
  await ch.writeValue(bytes);
}
async function writeChunked(bytes) {
  for (let i = 0; i < bytes.length; i += CHUNK) {
    if (!device || !device.gatt.connected) throw new Error(`Printer disconnected while sending (${Math.round(i / bytes.length * 100)}% sent)`);
    await write(bytes.slice(i, i + CHUNK)); await wait(chunkDelay);
  }
}

// Turn a label canvas into the printer's 1-bit raster, fitted and centred across the print head.
export function toRaster(canvas, headDots = 384) {
  const scale = Math.min(1, headDots / canvas.width);
  const w = headDots, h = Math.round(canvas.height * scale);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
  x.imageSmoothingEnabled = scale !== 1;
  const dw = Math.round(canvas.width * scale);
  x.drawImage(canvas, Math.round((w - dw) / 2), 0, dw, h);
  const px = x.getImageData(0, 0, w, h).data, bpl = w / 8, out = new Uint8Array(bpl * h);
  for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) {
    const p = (y * w + i) * 4;
    if (px[p] * 0.3 + px[p + 1] * 0.59 + px[p + 2] * 0.11 < 128) out[y * bpl + (i >> 3)] |= 0x80 >> (i & 7);
  }
  return { bytes: out, bytesPerLine: bpl, lines: h };
}

// Print each canvas as its own label. opts: headDots, density (1–15), speed (1–5), onProgress(i, n), shouldStop()
// The M110 reports 1a 0f 0c on the status channel when a label has finished printing (1a 0b b8 = cancelled).
async function waitDone(timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    for (let k = 0; k + 2 < rx.length; k++) {
      if (rx[k] === 0x1a && rx[k + 1] === 0x0f && rx[k + 2] === 0x0c) { rx = []; return 'done'; }
      if (rx[k] === 0x1a && rx[k + 1] === 0x0b && rx[k + 2] === 0xb8) { rx = []; return 'cancelled'; }
    }
    await wait(60);
  }
  return 'timeout';
}

async function sendLabel(r, speed, density) {
  rx = [];
  await write(new Uint8Array([0x1b, 0x4e, 0x0d, speed])); await wait(30);
  await write(new Uint8Array([0x1b, 0x4e, 0x04, density])); await wait(30);
  await write(new Uint8Array([0x1f, 0x11, 0x0a])); await wait(30); // labels with gaps
  await write(new Uint8Array([0x1d, 0x76, 0x30, 0x00, r.bytesPerLine & 255, r.bytesPerLine >> 8, r.lines & 255, r.lines >> 8]));
  await writeChunked(r.bytes);
  await wait(300);
  await write(new Uint8Array([0x1f, 0xf0, 0x05, 0x00, 0x1f, 0xf0, 0x03, 0x00]));
}

// Print each canvas as its own label. opts: headDots, density (1–15), speed (1–5), onProgress(i, n), shouldStop()
export async function printLabels(canvases, opts = {}) {
  const { headDots = 384, density = 12, speed = 5, fast = false, fastest = false, onProgress = () => {}, shouldStop = () => false } = opts;
  chunkDelay = fastest ? 4 : fast ? 6 : 20;
  CHUNK = fastest ? 180 : 128;
  if (!isConnected()) await connect();
  for (let i = 0; i < canvases.length; i++) {
    if (shouldStop()) return i;
    onProgress(i, canvases.length);
    const r = toRaster(canvases[i], headDots);
    for (let tries = 0; ; tries++) {
      try {
        if (!isConnected()) { note('Reconnecting…'); await connect(); }
        note(`Sending label ${i + 1} (${r.bytesPerLine * 8}×${r.lines} dots)`);
        await sendLabel(r, speed, density);
        note(`Label ${i + 1} sent`);
        break;
      } catch (e) {
        note(`Label ${i + 1} failed: ${errText(e)}`);
        if (tries >= 2) throw e;
        ch = null; await wait(1500);
      }
    }
    // Let it finish printing and feed to the next gap before the next label; sending too soon makes
    // the M110 misread picture data as commands and feed blank labels.
    if (i < canvases.length - 1) {
      const safe = (fast || fastest) ? Math.max(1500, Math.ceil(r.lines / 220 * 1000) + 400) : Math.max(2500, Math.ceil(r.lines / 150 * 1000) + 1500) + 500;
      if (notify && device && device.gatt.connected) {
        // Start the next label as soon as the printer says it's done (with the safe time as a limit).
        const t0 = Date.now();
        const res = await waitDone(safe + 4000);
        note(`Printer ${res === 'done' ? 'finished' : res === 'cancelled' ? 'reported cancelled' : 'did not report'} label ${i + 1} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
        await wait(res === 'done' ? ((fast || fastest) ? 250 : 500) : 0);
      } else await wait(safe);
    }
  }
  onProgress(canvases.length, canvases.length);
  return canvases.length;
}
