'use client';

import { useEffect } from 'react';
import { useCart, formatUAH } from './CartContext';
import { useLocale } from '../LocaleProvider';
import { localizeProductName } from '@/lib/productL10n';

// Звіряє ціни в кошику з актуальними, щойно кошик завантажився, і показує,
// що змінилось (ціна могла змінитись після додавання товару в кошик).
export function PriceChangeNotice({ className = '' }: { className?: string }) {
  const { items, refreshPrices, priceChanges } = useCart();
  const locale = useLocale();
  const hasItems = items.length > 0;

  useEffect(() => {
    if (hasItems) void refreshPrices();
  }, [hasItems, refreshPrices]);

  if (!priceChanges.length) return null;
  const ru = locale === 'ru';
  return (
    <div className={`rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm [color:#f5d58a] ${className}`}>
      <div className="font-semibold">{ru ? 'Цена обновилась' : 'Ціну оновлено'}</div>
      <ul className="mt-1 space-y-0.5">
        {priceChanges.map((c) => (
          <li key={c.name}>
            {localizeProductName(c.name, locale)}: <span className="line-through opacity-70">{formatUAH(c.from)}</span> → <b>{formatUAH(c.to)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
