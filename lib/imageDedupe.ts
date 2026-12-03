// Прибирає з галереї фото з папки Drive, яке є тим самим знімком, що й головне.
//
// Головне фото — студійний знімок, вбудований у прайс постачальника, а в папці
// товару на Drive зазвичай першим лежить цей самий знімок, але з іншими білими
// полями (товар на ньому менший), іншим розміром і стисненням — у галереї
// виходили два однакові фото поспіль. Тому порівнюємо не адреси і не картинки
// цілком, а сам товар: обрізаємо білі поля, зменшуємо вміст до 16×16 (колір)
// і рахуємо середню різницю пікселів (0–255). Будь-яка помилка/таймаут — нічого
// не прибираємо.

const WORK = 160; // робочий розмір для пошуку меж товару
const SIZE = 16; // розмір «відбитка»
const SAME_PHOTO_MAX_DIFF = 15;
const ASPECT_TOLERANCE = 0.2; // пропорції обрізаного товару мають майже збігатися

export interface Fingerprint {
  px: number[];
  aspect: number;
}

function loadImage(src: string, timeoutMs: number): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('load'));
    };
    img.src = src;
  });
}

function canvas2d(w: number, h: number): CanvasRenderingContext2D | null {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    ctx.fillStyle = '#fff'; // прозорі PNG — як на білому фоні
    ctx.fillRect(0, 0, w, h);
  }
  return ctx;
}

/** Межі товару без білих полів (у координатах картинки) або вся картинка. */
function contentBox(img: HTMLImageElement): { x: number; y: number; w: number; h: number } {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const full = { x: 0, y: 0, w: iw, h: ih };
  const scale = WORK / Math.max(iw, ih);
  const w = Math.max(1, Math.round(iw * scale));
  const h = Math.max(1, Math.round(ih * scale));
  const ctx = canvas2d(w, h);
  if (!ctx) return full;
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const cols = new Array<number>(w).fill(0);
  const rows = new Array<number>(h).fill(0);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (Math.min(data[i], data[i + 1], data[i + 2]) < 230) {
        cols[x]++;
        rows[y]++;
      }
    }
  // Рядок/стовпчик — «товар», якщо в ньому хоч кілька не-білих пікселів (не шум JPEG).
  const minCol = Math.max(2, Math.round(h * 0.02));
  const minRow = Math.max(2, Math.round(w * 0.02));
  const x0 = cols.findIndex((c) => c >= minCol);
  const y0 = rows.findIndex((c) => c >= minRow);
  if (x0 < 0 || y0 < 0) return full;
  const x1 = w - 1 - [...cols].reverse().findIndex((c) => c >= minCol);
  const y1 = h - 1 - [...rows].reverse().findIndex((c) => c >= minRow);
  if (x1 - x0 < w * 0.1 || y1 - y0 < h * 0.1) return full;
  return { x: x0 / scale, y: y0 / scale, w: (x1 - x0 + 1) / scale, h: (y1 - y0 + 1) / scale };
}

/** «Відбиток» товару на фото: вміст без білих полів, зменшений до 16×16 (RGB). */
export async function imageFingerprint(src: string, timeoutMs = 4000): Promise<Fingerprint | null> {
  try {
    const img = await loadImage(src, timeoutMs);
    if (!img.naturalWidth || !img.naturalHeight) return null;
    const box = contentBox(img);
    const ctx = canvas2d(SIZE, SIZE);
    if (!ctx) return null;
    ctx.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, SIZE, SIZE);
    const { data } = ctx.getImageData(0, 0, SIZE, SIZE); // кидає, якщо картинка з чужого домену
    const px: number[] = [];
    for (let i = 0; i < data.length; i += 4) px.push(data[i], data[i + 1], data[i + 2]);
    return { px, aspect: box.w / box.h };
  } catch {
    return null;
  }
}

/** Середня різниця пікселів 0–255; різні пропорції товару — Infinity. */
export function fingerprintDistance(a: Fingerprint, b: Fingerprint): number {
  if (Math.abs(a.aspect - b.aspect) / Math.max(a.aspect, b.aspect) > ASPECT_TOLERANCE) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.px.length; i++) sum += Math.abs(a.px[i] - b.px[i]);
  return sum / a.px.length;
}

/** Повертає `extra` без фото, що повторюють `main` (перевіряємо перші `checkFirst`). */
export async function withoutDuplicatesOf(main: string, extra: string[], checkFirst = 2): Promise<string[]> {
  const head = extra.slice(0, checkFirst);
  const [mainFp, ...headFps] = await Promise.all([main, ...head].map((u) => imageFingerprint(u)));
  if (!mainFp) return extra;
  const dup = new Set(
    head.filter((_, i) => {
      const fp = headFps[i];
      return !!fp && fingerprintDistance(mainFp, fp) <= SAME_PHOTO_MAX_DIFF;
    }),
  );
  return dup.size ? extra.filter((u) => !dup.has(u)) : extra;
}
