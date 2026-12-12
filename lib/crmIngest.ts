import { sendTelegramOrder } from './telegram';
import { siteUrl } from './site';
import type { Catalog } from './types';

// Закупка (дроп) саме заказаного товару: за id рядка прайсу. Один код буває
// в кількох рядках з різною ціною, і пошук за кодом давав ціну чужого рядка.
// За кодом — лише запасний варіант.
export function productDrop(
  catalog: Pick<Catalog, 'dropById' | 'dropByCode'>,
  productId: string | null | undefined,
  code: string,
): number {
  const byId = productId ? catalog.dropById?.[productId] : undefined;
  if (typeof byId === 'number') return byId;
  return catalog.dropByCode?.[code] ?? 0;
}

// Абсолютный адрес фото товара для позиции заказа в CRM (как в синке каталога:
// свои файлы — с домена сайта, внешние — через прокси сайта /api/img).
// Шлём фото именно заказанного товара: в CRM товары ищутся по коду, а один код
// бывает у нескольких моделей (FG/SG, взрослые/детские) — фото оттуда может быть чужим.
export function crmImageUrl(image: string | null | undefined): string | null {
  if (!image) return null;
  if (image.startsWith('/')) return `${siteUrl()}${image}`;
  if (image.startsWith('http')) return `${siteUrl()}/api/img?src=${encodeURIComponent(image)}`;
  return null;
}

// Пересылка заказа в CRM (/api/ingest/order). В отличие от прежнего варианта —
// НЕ глушит ошибки молча: если не настроены env, не совпал токен, CRM вернула
// не-2xx или сеть упала — шлёт предупреждение в тот же Telegram, чтобы менеджер
// одразу побачив, що замовлення НЕ потрапило в CRM (і додав вручну).
// Повертає відповідь CRM ({ ok, id, number, created }) або null, якщо не долетіло.
export async function forwardOrderToCrm(
  payload: unknown,
  context = '',
): Promise<{ ok?: boolean; number?: string; created?: boolean } | null> {
  const url = process.env.CRM_INGEST_URL;
  const token = process.env.CRM_SYNC_TOKEN;
  const ctx = context ? ` (${context})` : '';

  if (!url || !token) {
    await alert(
      `⚠️ <b>Замовлення НЕ передано в CRM</b>${ctx}\n` +
        `Причина: на сайті не налаштовано CRM_INGEST_URL / CRM_SYNC_TOKEN.`,
    );
    return null;
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-crm-token': token },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      await alert(
        `⚠️ <b>Замовлення НЕ долетіло в CRM</b>${ctx}\n` +
          `HTTP ${res.status}. ${detail}`,
      );
      return null;
    }
    return (await res.json().catch(() => ({ ok: true }))) as { ok?: boolean; number?: string; created?: boolean };
  } catch (e) {
    await alert(`⚠️ <b>Замовлення НЕ долетіло в CRM</b>${ctx}\n${(e as Error).message}`);
    return null;
  }
}

async function alert(msg: string) {
  try {
    await sendTelegramOrder(msg, []);
  } catch {
    /* алерт не критичен */
  }
}
