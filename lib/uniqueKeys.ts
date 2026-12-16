// Уникальные адрес (slug) и id товара по всему каталогу.
//
// У постачальника в одному листі буває однаковий код у різних товарів (напр.
// дорослі й дитячі термо-кофти 1401). id товару = «<лист>-<код>», тож такі товари
// отримували ОДИН id: замовлення брало ціну/назву чужого товару (дорослу кофту
// оформлювали як дитячу), а в кошику вони зливались. Перший товар зберігає свій
// id/адресу, наступні отримують суфікс -2, -3… (як і раніше для адрес).
import type { Product } from './types';

export function ensureUniqueKeys(products: Iterable<Product>): void {
  const seenSlugs = new Set<string>();
  const seenIds = new Set<string>();
  for (const p of products) {
    let s = p.slug;
    let n = 2;
    while (seenSlugs.has(s)) s = `${p.slug}-${n++}`;
    seenSlugs.add(s);
    p.slug = s;

    let id = p.id;
    let k = 2;
    while (seenIds.has(id)) id = `${p.id}-${k++}`;
    seenIds.add(id);
    p.id = id;
  }
}
