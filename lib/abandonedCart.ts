// Брошений кошик. Поки клієнт заповнює оформлення, чернетка (телефон, ім'я,
// доставка, товари) лежить у localStorage. Коли він іде з сайту — закрив вкладку,
// згорнув браузер, перейшов на інший сайт — і НЕ натиснув «Оформити», чернетку
// відправляємо на /api/abandoned-cart: звідти вона йде в CRM (нове замовлення з
// позначкою «Брошений кошик») і в Telegram. Оформив — чернетку видаляємо.
// Тільки для браузера (localStorage / sendBeacon).

import { getAttribution } from './attribution';

const KEY = 'bb_checkout_draft';
const MAX_AGE_MS = 24 * 3_600_000; // стару чернетку (понад добу) не відправляємо

export interface DraftItem {
  productId: string;
  name: string;
  code: string;
  size: string;
  price: number;
  qty: number;
}

export interface DraftFields {
  name: string;
  phone: string;
  city: string;
  warehouse: string;
  payment: string;
  promo: string;
  comment: string;
  items: DraftItem[];
}

interface Draft extends DraftFields {
  id: string;
  updatedAt: number;
  sentHash?: string; // що вже відправили — не дублюємо
  submitting?: boolean; // натиснули «Оформити» — як брошений не відправляємо
}

function read(): Draft | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

function write(d: Draft) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* приватний режим / немає місця — брошений кошик просто не спрацює */
  }
}

function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID().replace(/-/g, '');
  } catch {
    /* ignore */
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Повний український номер: 0XXXXXXXXX або 380XXXXXXXXX. */
export function phoneComplete(phone: string): boolean {
  const d = (phone || '').replace(/\D/g, '');
  return (d.length === 12 && d.startsWith('380')) || (d.length === 10 && d.startsWith('0'));
}

const contentHash = (d: DraftFields) =>
  JSON.stringify([d.name.trim(), d.phone.replace(/\D/g, ''), d.city.trim(), d.warehouse.trim(), d.payment, d.promo.trim(), d.comment.trim(), d.items]);

/** Оновити чернетку (лише коли є повний телефон і товари). */
export function saveDraft(fields: DraftFields) {
  if (!phoneComplete(fields.phone) || !fields.items.length) return;
  const prev = read();
  const fresh = prev && Date.now() - prev.updatedAt < MAX_AGE_MS ? prev : null;
  write({ ...fields, id: fresh?.id || newId(), updatedAt: Date.now(), sentHash: fresh?.sentHash, submitting: false });
}

/** Для замовлення: id чернетки і чи приходила вона вже як брошений кошик. */
export function draftInfo(): { draftId?: string; wasAbandoned?: boolean } {
  const d = read();
  return d ? { draftId: d.id, wasAbandoned: !!d.sentHash } : {};
}

export function markSubmitting(on: boolean) {
  const d = read();
  if (d) write({ ...d, submitting: on });
}

export function clearDraft() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** Клієнт іде з сайту: відправити чернетку як брошений кошик (якщо є що і ще не відправляли). */
export function flushAbandoned() {
  const d = read();
  if (!d || d.submitting || !d.items?.length || !phoneComplete(d.phone)) return;
  if (Date.now() - d.updatedAt > MAX_AGE_MS) {
    clearDraft();
    return;
  }
  const hash = contentHash(d);
  if (hash === d.sentHash) return;
  const { src, srcDetail } = getAttribution();
  const body = JSON.stringify({
    draftId: d.id,
    customer: { name: d.name, phone: d.phone },
    delivery: { city: d.city, warehouse: d.warehouse },
    payment: d.payment,
    promo: d.promo || undefined,
    comment: d.comment,
    items: d.items,
    src,
    srcDetail,
  });
  let sent = false;
  try {
    sent = typeof navigator !== 'undefined' && !!navigator.sendBeacon && navigator.sendBeacon('/api/abandoned-cart', new Blob([body], { type: 'application/json' }));
  } catch {
    sent = false;
  }
  if (!sent) {
    try {
      void fetch('/api/abandoned-cart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true });
      sent = true;
    } catch {
      /* ignore */
    }
  }
  if (sent) write({ ...d, sentHash: hash });
}
