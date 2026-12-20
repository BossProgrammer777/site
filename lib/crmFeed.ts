// ---------------------------------------------------------------------------
// Подмешивание товаров из BootsBaza CRM (закрытый фид /api/site-feed).
// В CRM оператор помечает товар «Вигрузити на сайт» — тут мы забираем такие
// товары и добавляем в соответствующие разделы каталога. Всё best-effort:
// нет URL/токена или ошибка сети → возвращаем [] и сайт работает как обычно.
// ---------------------------------------------------------------------------

import { Product, SizeAvailability } from './types';
import { productSlug } from './slug';

interface CrmFeedItem {
  code: string;
  name: string;
  section: string; // slug раздела сайта (butsy / sorokonizhky / …)
  group: string | null;
  country: string;
  finalPrice: number;
  image: string | null;
  images?: (string | null)[];
  sizes: { label: string; qty: number }[];
  notes: string | null;
}

export interface CrmProduct {
  section: string;
  product: Product;
}

function toProduct(it: CrmFeedItem): Product {
  const sizes: SizeAvailability[] = (it.sizes || []).map((s) => ({
    label: s.label,
    qty: s.qty,
    inStock: s.qty > 0,
  }));
  const anyInStock = sizes.some((s) => s.inStock);
  return {
    id: `crm-${it.code}`,
    slug: productSlug(it.name, it.code),
    code: it.code,
    name: it.name,
    country: it.country || '',
    finalPrice: it.finalPrice,
    image: it.image || (it.images && it.images[0]) || null,
    images: (it.images || []).filter((u): u is string => !!u),
    sizes,
    sizeGrid: [],
    notes: it.notes || null,
    group: it.group || null,
    anyInStock,
    mediaUrl: null,
  };
}

/** Ручна ціна з CRM для рядка прайсу: код + назва (дорослі/дитячі з одним кодом). */
export interface CrmPriceOverride {
  code: string;
  name: string;
  price: number;
}

export interface CrmFeed {
  products: CrmProduct[];
  priceOverrides: CrmPriceOverride[];
}

/** Товари з CRM і ручні ціни — одним запитом. Будь-який збій → порожньо (сайт працює як зазвичай). */
/** Адрес фида CRM: CRM_FEED_URL, иначе — тот же сервер CRM, куда сайт шлёт заказы (CRM_INGEST_URL). */
function crmFeedUrl(): string | null {
  if (process.env.CRM_FEED_URL) return process.env.CRM_FEED_URL;
  try {
    const ingest = process.env.CRM_INGEST_URL;
    return ingest ? new URL('/api/site-feed', ingest).toString() : null;
  } catch {
    return null;
  }
}

export async function fetchCrmFeed(): Promise<CrmFeed> {
  const empty: CrmFeed = { products: [], priceOverrides: [] };
  const url = crmFeedUrl();
  const token = process.env.CRM_SYNC_TOKEN;
  if (!url || !token) return empty; // фид не настроен — тихо пропускаем
  try {
    const res = await fetch(url, {
      headers: { 'x-crm-token': token },
      cache: 'no-store',
      // не даём фиду подвесить сборку каталога
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return empty;
    const data = await res.json();
    if (!data?.ok) return empty;
    const products = Array.isArray(data.products)
      ? (data.products as CrmFeedItem[])
          .filter((it) => it && it.code && it.section && it.finalPrice > 0)
          .map((it) => ({ section: it.section, product: toProduct(it) }))
          .filter((x) => x.product.anyInStock)
      : [];
    const priceOverrides = Array.isArray(data.priceOverrides)
      ? (data.priceOverrides as CrmPriceOverride[]).filter(
          (o) => o && typeof o.code === 'string' && o.code.trim() && Number.isFinite(o.price) && o.price > 0,
        )
      : [];
    return { products, priceOverrides };
  } catch {
    return empty;
  }
}

export async function fetchCrmProducts(): Promise<CrmProduct[]> {
  return (await fetchCrmFeed()).products;
}
