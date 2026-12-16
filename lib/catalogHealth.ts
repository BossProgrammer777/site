// ---------------------------------------------------------------------------
// Проверка прайса: изменения у поставщика, которые ломают сайт (пропали бренды,
// массово сменились названия → адреса, дубли кодов, опустевшие разделы…).
//  - catalogHealth(c)        — состояние каталога «здесь и сейчас» (утренний отчёт);
//  - catalogDiff(prev, next) — что резко изменилось с прошлого чтения прайса.
// Только чтение: каталог не меняется. Тексты — HTML для Telegram, по-украински.
// ---------------------------------------------------------------------------

import type { Catalog, Product, Section } from './types';
import { BRAND_LANDINGS, detectBrand, isNoBrandLine } from './brand';

export interface HealthIssue {
  /** Стабильный ключ — чтобы не слать одно и то же повторно. */
  key: string;
  level: 'critical' | 'warn';
  text: string;
  /** Полный список (для файла-вложения), если в тексте показаны не все строки. */
  full?: { title: string; lines: string[] };
}

// Разделы, где бренд обязателен (фильтр «Бренд» и бренд-страницы).
const BRANDED = new Set(['butsy', 'sorokonizhky', 'futzalky', 'dytiache-vzuttia']);
const NO_BRAND_SHARE = 0.2; // > 20% товаров раздела без бренда — тревога
const DROP_SHARE = 0.7; // раздел уменьшился больше чем на 30%

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function examples(list: string[], n = 5): string {
  const shown = list.slice(0, n).map((x) => `• ${esc(x)}`);
  if (list.length > n) shown.push(`… і ще ${list.length - n}`);
  return shown.join('\n');
}

const brandOf = (p: Product, s: Section) => detectBrand(`${p.group || ''} ${p.name}`, s.slug);

/** Проблемы каталога в текущем виде. */
export function catalogHealth(c: Catalog): HealthIssue[] {
  const out: HealthIssue[] = [];

  if (c.source !== 'live') {
    out.push({
      key: 'source',
      level: 'critical',
      text: '🔴 <b>Сайт не читає прайс</b> — показує демо-дані. Перевірте доступ до Google Таблиці.',
    });
    return out;
  }

  for (const s of c.sections) {
    // Раздел пустой — обычно поставщик переименовал лист или колонки.
    if (!s.products.length) {
      out.push({
        key: `empty:${s.slug}`,
        level: 'critical',
        text: `🔴 <b>Розділ «${esc(s.label)}» порожній</b> — у прайсі не знайдено жодного товару. Можливо, змінили назву листа або колонок.`,
      });
      continue;
    }
    // Товары без бренда в брендовых разделах (кроме безбрендовых линеек Tezaz).
    if (BRANDED.has(s.slug) && s.products.length >= 5) {
      const noBrand = s.products.filter((p) => !brandOf(p, s) && !isNoBrandLine(`${p.group || ''} ${p.name}`));
      if (noBrand.length >= 3 && noBrand.length / s.products.length > NO_BRAND_SHARE) {
        out.push({
          key: `brand:${s.slug}`,
          level: 'warn',
          text:
            `🟠 <b>«${esc(s.label)}»: ${noBrand.length} з ${s.products.length} товарів без бренду</b>\n` +
            `Сайт не впізнав бренд за назвою — ці товари не потрапляють у фільтр «Бренд» і на сторінки Nike/Adidas:\n` +
            examples(noBrand.map((p) => p.name)),
          full: { title: `«${s.label}»: товари без бренду (${noBrand.length})`, lines: noBrand.map((p) => `${p.code}: ${p.name}`) },
        });
      }
    }
  }

  // Одинаковый код у разных товаров (в том числе в одном листе: дорослі й дитячі
  // термо-кофти) — норма для этого поставщика, не сообщаем: id и адреса товаров
  // сайт делает уникальными (lib/uniqueKeys.ts), закупка и фото — по строке.

  // Товары без кода: их адрес зависит только от названия.
  const noCode = c.sections.flatMap((s) => s.products.filter((p) => !(p.code || '').trim()).map((p) => `${p.name} (${s.label})`));
  if (noCode.length) {
    out.push({
      key: `nocode:${noCode.length}`,
      level: 'warn',
      text: `🟠 <b>Товари без коду: ${noCode.length}</b>\nПри зміні назви в них зміниться адреса без редиректу:\n` + examples(noCode),
      full: { title: `Товари без коду: ${noCode.length}`, lines: noCode },
    });
  }

  return out;
}

/** Резкие изменения между двумя чтениями прайса (только live → live). */
export function catalogDiff(prev: Catalog | null, next: Catalog): HealthIssue[] {
  if (!prev || prev.source !== 'live' || next.source !== 'live') return [];
  const out: HealthIssue[] = [];
  const prevSec = new Map(prev.sections.map((s) => [s.slug, s]));

  for (const s of next.sections) {
    const before = prevSec.get(s.slug);
    if (!before) continue;

    // Раздел резко уменьшился.
    if (before.products.length >= 10 && s.products.length < before.products.length * DROP_SHARE) {
      out.push({
        key: `drop:${s.slug}:${s.products.length}`,
        level: 'critical',
        text: `🔴 <b>«${esc(s.label)}»: було ${before.products.length} товарів → стало ${s.products.length}</b>\nЙмовірно, змінилась структура прайсу (лист, колонки) або товари видалили.`,
      });
    }

    // Пропал бренд, у которого есть страница (/catalog/<раздел>/<бренд> станет 404).
    for (const b of BRAND_LANDINGS) {
      const had = before.products.filter((p) => brandOf(p, before) === b.name).length;
      const has = s.products.filter((p) => brandOf(p, s) === b.name).length;
      if (had > 0 && has === 0) {
        out.push({
          key: `landing:${s.slug}:${b.slug}`,
          level: 'critical',
          text: `🔴 <b>Сторінка /catalog/${s.slug}/${b.slug} зникне</b> — у «${esc(s.label)}» більше немає товарів ${esc(b.name)} (було ${had}). Можливо, з назв прибрали бренд.`,
        });
      }
    }
  }

  // Переименования (по всем разделам): тот же код, другое название → другой адрес.
  // В одном листе один код бывает у нескольких товаров (дорослі й дитячі термо-кофти
  // 1401) — поэтому сравниваем НАБОРЫ названий по коду: «переименован» лишь тот,
  // чьего названия раньше не было, в пару к названию, которое исчезло. Иначе
  // взрослая кофта при каждом чтении прайса «переименовывалась» в детскую (спам).
  const renamed: { code: string; text: string }[] = [];
  const namesByCode = (products: Product[]) => {
    const m = new Map<string, Product[]>();
    for (const p of products) {
      const code = (p.code || '').trim();
      if (code) m.set(code, [...(m.get(code) || []), p]);
    }
    return m;
  };
  for (const s of next.sections) {
    const before = prevSec.get(s.slug);
    if (!before) continue;
    const oldGroups = namesByCode(before.products);
    for (const [code, nowList] of namesByCode(s.products)) {
      const wasList = oldGroups.get(code);
      if (!wasList) continue; // новый товар, не переименование
      const wasNames = new Set(wasList.map((p) => p.name));
      const nowNames = new Set(nowList.map((p) => p.name));
      const gone = wasList.filter((p) => !nowNames.has(p.name));
      const added = nowList.filter((p) => !wasNames.has(p.name));
      for (let i = 0; i < Math.min(gone.length, added.length); i++) {
        if (gone[i].slug === added[i].slug) continue; // адрес не изменился
        renamed.push({ code, text: `${code}: «${gone[i].name}» → «${added[i].name}» (${s.label})` });
      }
    }
  }
  if (renamed.length) {
    out.push({
      key: `rename:${renamed.map((r) => r.code).sort().join(',')}`,
      level: 'warn',
      text:
        `🟠 <b>Змінено назву ${renamed.length} товар(ів)</b> → змінилась адреса сторінки (старі адреси ведуть на нові через редирект). Якщо назви змінили не ви — перевірте прайс:\n` +
        examples(renamed.map((r) => r.text)),
      full: { title: `Змінено назву: ${renamed.length}`, lines: renamed.map((r) => r.text) },
    });
  }
  return out;
}

/** Готовое сообщение для Telegram (≤ 4000 символов). */
export function healthMessage(title: string, issues: HealthIssue[]): string {
  const body = issues
    .slice()
    .sort((a, b) => (a.level === b.level ? 0 : a.level === 'critical' ? -1 : 1))
    .map((i) => i.text)
    .join('\n\n');
  const msg = `<b>${esc(title)}</b>\n\n${body}`;
  return msg.length > 4000 ? `${msg.slice(0, 3990)}…` : msg;
}

/** Текст файла с полными списками (если в сообщении показаны не все строки). */
export function healthFullText(title: string, issues: HealthIssue[]): string | null {
  const big = issues.filter((i) => i.full && i.full.lines.length > 5);
  if (!big.length) return null;
  const date = new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' });
  return [
    `${title} — ${date}`,
    '',
    ...big.flatMap((i) => [i.full!.title, ...i.full!.lines.map((l) => `  • ${l}`), '']),
  ].join('\n');
}
