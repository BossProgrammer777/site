// Прибирає з галереї фото з папки Drive, яке є тим самим знімком, що й головне.
//
// Головне фото — студійний знімок, вбудований у прайс постачальника, а в папці
// товару на Drive зазвичай першим лежить цей самий знімок (інший адрес, інший
// розмір/стиснення) — у галереї виходили два однакові фото поспіль. Порівнюємо
// не адреси, а самі картинки: зменшені до 16×16 кольорові копії, середня різниця
// пікселів (0–255). Перевірено на фото з сайту: той самий знімок після стиснення/
// зміни розміру — 0–6, інший ракурс / живе фото / інша модель в тій самій позі — від 33.
// Будь-яка помилка/таймаут — нічого не прибираємо.

const SIZE = 16;
const SAME_PHOTO_MAX_DIFF = 15;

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

/** Зменшена кольорова копія картинки (RGB 16×16) або null, якщо не вдалося. */
export async function imageFingerprint(src: string, timeoutMs = 4000): Promise<number[] | null> {
  try {
    const img = await loadImage(src, timeoutMs);
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.fillStyle = '#fff'; // прозорі PNG — як на білому фоні
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.drawImage(img, 0, 0, SIZE, SIZE);
    const { data } = ctx.getImageData(0, 0, SIZE, SIZE); // кидає, якщо картинка з чужого домену
    const out: number[] = [];
    for (let i = 0; i < data.length; i += 4) out.push(data[i], data[i + 1], data[i + 2]);
    return out;
  } catch {
    return null;
  }
}

/** Середня різниця пікселів 0–255. */
export function fingerprintDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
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
