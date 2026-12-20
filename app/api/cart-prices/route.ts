import { NextRequest, NextResponse } from 'next/server';
import { getPublicCatalog } from '@/lib/cache';

export const dynamic = 'force-dynamic';

// Актуальні ціни для товарів у кошику. Кошик зберігає ціну на момент додавання,
// а ціна могла змінитись (постачальник, ручна ціна в CRM) — кошик і оформлення
// звіряють її тут, щоб клієнт бачив ту саму суму, що прийде в замовленні.
export async function POST(req: NextRequest) {
  let ids: string[] = [];
  try {
    const body = await req.json();
    ids = Array.isArray(body?.ids) ? body.ids.filter((x: unknown): x is string => typeof x === 'string').slice(0, 50) : [];
  } catch {
    return NextResponse.json({ ok: false, error: 'bad json' }, { status: 400 });
  }
  const want = new Set(ids);
  const prices: Record<string, number> = {};
  if (want.size) {
    const catalog = await getPublicCatalog();
    for (const s of catalog.sections)
      for (const p of s.products) if (want.has(p.id) && p.finalPrice > 0) prices[p.id] = p.finalPrice;
  }
  return NextResponse.json({ ok: true, prices }, { headers: { 'Cache-Control': 'no-store' } });
}
