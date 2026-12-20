// Ручні ціни з CRM для товарів із прайсу постачальника.
//
// За замовчуванням ціна товару рахується з прайсу (computeFinalPrice). Якщо в CRM
// для товару задали свою ціну, вона приходить сюди (код + назва рядка прайсу) і
// замінює розраховану. У дорослих і дитячих рядків буває один код — тому шукаємо
// рядок із тим самим кодом І назвою; якщо назву з тих пір змінили, а рядок із цим
// кодом один — беремо його. Кілька рядків і жоден не збігся за назвою — не чіпаємо.
import type { Catalog, Product } from './types';
import type { CrmPriceOverride } from './crmFeed';

const norm = (s: string | null | undefined) => (s || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Застосовує ручні ціни до товарів прайсу (не до товарів із CRM). Повертає, скільки рядків змінено. */
export function applyPriceOverrides(catalog: Catalog, overrides: CrmPriceOverride[]): number {
  if (!overrides.length) return 0;
  const byCode = new Map<string, Product[]>();
  for (const s of catalog.sections)
    for (const p of s.products) {
      if (p.id.startsWith('crm-')) continue; // товари з CRM уже мають ціну з CRM
      const code = (p.code || '').trim();
      if (code) byCode.set(code, [...(byCode.get(code) || []), p]);
    }
  let applied = 0;
  for (const o of overrides) {
    const rows = byCode.get(o.code.trim()) || [];
    const named = rows.filter((p) => norm(p.name) === norm(o.name));
    const targets = named.length ? named : rows.length === 1 ? rows : [];
    for (const p of targets) {
      p.finalPrice = Math.round(o.price);
      applied++;
    }
  }
  return applied;
}
