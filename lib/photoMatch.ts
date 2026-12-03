// Підбір головного фото товару з маніфесту збірки (public/photos/manifest.json).
//
// Фото прив'язані до НОМЕРА РЯДКА прайсу на момент збірки сайту, а каталог
// читається з живої таблиці. Сайт перезбирається раз на кілька годин; якщо
// постачальник за цей час вставив/видалив рядки — номери зсуваються, і товар
// отримував фото сусіднього. Тому збірка запам'ятовує ще й код + назву в кожному
// рядку ('#rows'), а тут ми їх звіряємо:
//  - код у рядку той самий → фото цього рядка (як і раніше);
//  - код інший (рядки зсунулись) → шукаємо рядок збірки з цим кодом (краще — і з
//    тією ж назвою; серед кількох — найближчий);
//  - не знайшли → без фото (заглушка), а не фото чужого товару.
// Старий маніфест без '#rows' — поводимося як раніше.

/** Номер рядка → [код, назва] на момент збірки. */
export type PhotoRowIndex = Record<string, [string, string]>;

const norm = (s: string | null | undefined) => (s || '').toLowerCase().replace(/\s+/g, '');

export function photoForRow(
  row: number,
  code: string,
  name: string,
  photos: Record<string, string> | undefined,
  rows: PhotoRowIndex | undefined,
): string | null {
  if (!photos) return null;
  const direct = photos[String(row)] ?? null;
  if (!rows) return direct;

  const built = rows[String(row)];
  if (norm(built?.[0]) === norm(code)) return direct; // рядок не зсунувся
  if (!norm(code)) return null;

  let best: string | null = null;
  let bestScore = Infinity;
  for (const [k, [c, n]] of Object.entries(rows)) {
    if (norm(c) !== norm(code) || !photos[k]) continue;
    // Збіг назви важливіший за відстань: той самий код буває в різних моделях.
    const score = Math.abs(Number(k) - row) + (norm(n) === norm(name) ? 0 : 1_000_000);
    if (score < bestScore) {
      bestScore = score;
      best = photos[k];
    }
  }
  return best;
}
