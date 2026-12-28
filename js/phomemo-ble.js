// Print straight to a Phomemo label printer (M110 / M120 / M200 / M220 family) over Bluetooth,
// using Web Bluetooth — works in Chrome on Android, Windows, Mac and ChromeOS. Not on iPhone/iPad
// (Apple doesn't allow websites to use Bluetooth there).
//
// Protocol (from the open-source phomemo-tools / pyphomemo projects):
//   speed   1b 4e 0d <1..5>      density 1b 4e 04 <1..15>      media 1f 11 <0a = labels with gaps>
//   raster  1d 76 30 00 <bytesPerLine LE16> <lines LE16> <1-bit bitmap, MSB = left, 1 = black>
//   footer  1f f0 05 00 1f f0 03 00
// Sent to GATT service 0xff00 / characteristic 0xff02 in 128-byte chunks with short pauses.

const SERVICES = [0xff00, 0xffe0, 0xae30, '49535343-fe7d-4ae5-8fa9-9fafd205e455'];
const CHUNK = 128;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const BLE_SUPPORTED = typeof navigator !== 'undefined' && !!navigator.bluetooth;

let device = null, ch = null;

export const isConnected = () => !!(device && device.gatt && device.gatt.connected && ch);
export const printerName = () => (device ? device.name || 'Phomemo printer' : '');

// Must be called from a tap/click (browser rule for Bluetooth pairing).
export async function connect() {
  if (!BLE_SUPPORTED) throw new Error('This browser can\'t use Bluetooth. Use Chrome on Android or a computer.');
  if (!device) {
    device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
    device.addEventListener('gattserverdisconnected', () => { ch = null; });
  }
  const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
  ch = null;
  for (const s of SERVICES) {
    let svc;
    try { svc = await server.getPrimaryService(s); } catch (e) { continue; }
    const chars = await svc.getCharacteristics();
    ch = chars.find((c) => c.uuid.startsWith('0000ff02')) || chars.find((c) => c.properties.writeWithoutResponse || c.properties.write);
    if (ch) break;
  }
  if (!ch) { const n = printerName(); forget(); throw new Error(`Connected to "${n}" but it doesn't look like a Phomemo label printer. Pick the printer (name usually starts with M110, M120, M220 or Q…).`); }
  return printerName();
}

export function forget() {
  try { if (device && device.gatt.connected) device.gatt.disconnect(); } catch (e) { /* ignore */ }
  device = null; ch = null;
}

async function write(bytes) {
  if (!ch) throw new Error('Printer not connected');
  if (ch.properties.writeWithoutResponse && ch.writeValueWithoutResponse) await ch.writeValueWithoutResponse(bytes);
  else await ch.writeValue(bytes);
}
async function writeChunked(bytes) {
  for (let i = 0; i < bytes.length; i += CHUNK) { await write(bytes.slice(i, i + CHUNK)); await wait(20); }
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
export async function printLabels(canvases, opts = {}) {
  const { headDots = 384, density = 12, speed = 3, onProgress = () => {}, shouldStop = () => false } = opts;
  if (!isConnected()) await connect();
  for (let i = 0; i < canvases.length; i++) {
    if (shouldStop()) return i;
    onProgress(i, canvases.length);
    const r = toRaster(canvases[i], headDots);
    await write(new Uint8Array([0x1b, 0x4e, 0x0d, speed])); await wait(30);
    await write(new Uint8Array([0x1b, 0x4e, 0x04, density])); await wait(30);
    await write(new Uint8Array([0x1f, 0x11, 0x0a])); await wait(30); // labels with gaps
    await write(new Uint8Array([0x1d, 0x76, 0x30, 0x00, r.bytesPerLine & 255, r.bytesPerLine >> 8, r.lines & 255, r.lines >> 8]));
    await writeChunked(r.bytes);
    await wait(300);
    await write(new Uint8Array([0x1f, 0xf0, 0x05, 0x00, 0x1f, 0xf0, 0x03, 0x00]));
    await wait(900); // let it feed to the next label before sending more
  }
  onProgress(canvases.length, canvases.length);
  return canvases.length;
}
