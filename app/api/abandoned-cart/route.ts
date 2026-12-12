import { NextRequest, NextResponse } from 'next/server';
import { getPublicCatalog } from '@/lib/cache';
import { sendTelegramOrder, telegramPhotoUrl } from '@/lib/telegram';
import { crmImageUrl, forwardOrderToCrm, productDrop } from '@/lib/crmIngest';
import { formatUAH } from '@/lib/format';
import { siteUrl } from '@/lib/site';
import { findPromo, promoDiscount } from '@/lib/promo';

export const dynamic = 'force-dynamic';

// Брошений кошик: клієнт ввів телефон і товари на сторінці оформлення, але пішов
// із сайту, не натиснувши «Оформити» (шле lib/abandonedCart.ts через sendBeacon).
// Йде в CRM як нове замовлення з позначкою «Брошений кошик» і в Telegram.
// Якщо клієнт повертався і знову пішов — CRM оновлює той самий кошик, а в
// Telegram повторно не пишемо.

interface Body {
  draftId?: string;
  customer?: { name?: string; phone?: string };
  delivery?: { city?: string; warehouse?: string };
  payment?: string;
  promo?: string;
  comment?: string;
  items?: { productId?: string; name?: string; code?: string; size?: string; price?: number; qty?: number }[];
  src?: string;
  srcDetail?: string;
}

const esc = (s: string) => (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cut = (s: unknown, n: number) => String(s ?? '').trim().slice(0, n);

export async function POST(req: NextRequest) {
  let body: Body;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return NextResponse.json({ ok: false, error: 'bad json' }, { status: 400 });
  }

  const draftId = cut(body.draftId, 64);
  const phone = cut(body.customer?.phone, 32);
  const digits = phone.replace(/\D/g, '');
  const rawItems = Array.isArray(body.items) ? body.items.slice(0, 20) : [];
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(draftId) || digits.length < 10 || !rawItems.length) {
    return NextResponse.json({ ok: false, error: 'bad request' }, { status: 400 });
  }
  const name = cut(body.customer?.name, 100);
  const city = cut(body.delivery?.city, 120);
  const warehouse = cut(body.delivery?.warehouse, 200);
  const payment = cut(body.payment, 60);
  const comment = cut(body.comment, 500);

  // Ціни й назви — з актуального каталогу (не довіряємо браузеру). Товари, яких
  // у каталозі немає, відкидаємо: так кошик не підробити.
  const catalog = await getPublicCatalog();
  const byId = new Map<string, { price: number; name: string; code: string; image: string | null }>();
  for (const s of catalog.sections)
    for (const p of s.products) byId.set(p.id, { price: p.finalPrice, name: p.name, code: p.code, image: p.image });

  let total = 0;
  const lines = rawItems
    .map((it) => {
      const found = it.productId ? byId.get(String(it.productId)) : undefined;
      if (!found) return null;
      const qty = Math.min(20, Math.max(1, Math.floor(Number(it.qty) || 1)));
      const sum = found.price * qty;
      total += sum;
      return {
        productId: String(it.productId),
        name: found.name,
        code: found.code,
        size: cut(it.size, 20),
        qty,
        price: found.price,
        sum,
        image: found.image,
        drop: productDrop(catalog, String(it.productId), found.code),
      };
    })
    .filter((l): l is NonNullable<typeof l> => !!l);
  if (!lines.length) return NextResponse.json({ ok: false, error: 'no items' }, { status: 400 });

  const promo = findPromo(body.promo);
  const discount = promoDiscount(total, body.promo);
  const payTotal = Math.max(0, total - discount);
  const src = cut(body.src, 40) || 'Пряме';

  const crm = await forwardOrderToCrm(
    {
      abandoned: true,
      draftId,
      customer: { name, phone, city, warehouse },
      source: 'WEBSITE',
      refSource: src,
      refDetail: cut(body.srcDetail, 300),
      paymentMethod: /передопла|предопла/i.test(payment) ? 'BANK_TRANSFER' : 'COD',
      comment,
      promo: discount > 0 && promo ? promo.code : '',
      discount,
      items: lines.map((l) => ({
        code: l.code,
        name: l.name,
        image: crmImageUrl(l.image),
        size: l.size,
        price: l.price,
        qty: l.qty,
        drop: l.drop,
      })),
    },
    `брошений кошик · ${phone}`,
  );

  // CRM оновила вже наявний кошик (клієнт повертався) — у Telegram не дублюємо.
  if (crm && crm.created === false) return NextResponse.json({ ok: true, created: false });

  const itemsText = lines
    .map(
      (l, i) =>
        `${i + 1}. <b>${esc(l.name)}</b>\n   Код: ${esc(l.code)} · Розмір: ${esc(l.size) || '—'} · ${l.qty} × ${formatUAH(l.price)} = <b>${formatUAH(l.sum)}</b>`,
    )
    .join('\n');
  const totalBlock =
    discount > 0 && promo
      ? `💳 Сума: ${formatUAH(total)}\n🎁 Знижка (${esc(promo.code)}): −${formatUAH(discount)}\n💰 <b>До сплати: ${formatUAH(payTotal)}</b>`
      : `💳 <b>Разом: ${formatUAH(total)}</b>`;
  const text =
    `🛒 <b>БРОШЕНИЙ КОШИК</b>${crm?.number ? ` · №${esc(crm.number)}` : ''}\n` +
    `Клієнт вийшов із сайту, не оформивши замовлення — передзвонити.\n\n` +
    `${itemsText}\n\n${totalBlock}\n\n` +
    `👤 <b>Клієнт:</b> ${esc(name) || '— (не вказав)'}\n` +
    `📞 <b>Телефон:</b> ${esc(phone)}` +
    (city ? `\n🏙 <b>Місто:</b> ${esc(city)}` : '') +
    (warehouse ? `\n📦 <b>Відділення НП:</b> ${esc(warehouse)}` : '') +
    `\n🌐 <b>Джерело:</b> ${esc(src)}` +
    (payment ? `\n💳 <b>Оплата:</b> ${esc(payment)}` : '') +
    (comment ? `\n📝 <b>Коментар:</b> ${esc(comment)}` : '');

  const base = siteUrl();
  const photos = lines.map((l) => telegramPhotoUrl(l.image, base)).filter((u): u is string => !!u);
  try {
    await sendTelegramOrder(text, photos);
  } catch {
    /* сповіщення не критичне — кошик уже в CRM */
  }
  return NextResponse.json({ ok: true, created: true });
}
