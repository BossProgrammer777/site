// ---------------------------------------------------------------------------
// Чтение данных из Google Sheets API v4 и сборка публичного каталога.
// Стратегия получения фото:
//   1) =IMAGE("url") в ячейке → URL берём напрямую (userEnteredValue.formulaValue).
//   2) вставленные объекты     → фото извлекаются при СБОРКЕ скриптом
//      scripts/extract-images.mjs в public/photos/<slug>/<хэш>.<ext>, а здесь
//      подставляются по манифесту как статические ссылки.
//   3) fallback                → null → на фронте показываем плейсхолдер.
// ---------------------------------------------------------------------------

import { SPREADSHEET_ID, SHEETS, SheetDef } from './config';
import { getApiKey, getAccessToken } from './googleAuth';
import { normalizeGrid, parseSheet, Cell } from './parse';
import { Catalog, Product, Section } from './types';
import manifestJson from '../public/photos/manifest.json';
import { photoForRow, type PhotoRowIndex } from './photoMatch';

// Манифест фото, сгенерированный при сборке: slug → (номер строки → имя файла).
const photoManifest = manifestJson as unknown as Record<string, Record<string, string>>;
// И код/назва в каждой строке на момент сборки — чтобы не отдать чужое фото,
// если строки в прайсе с тех пор сдвинулись (см. lib/photoMatch.ts).
const photoRows = (manifestJson as unknown as { '#rows'?: Record<string, PhotoRowIndex> })['#rows'];

interface RawSheetResponse {
  sheets?: {
    properties?: { title?: string };
    data?: { rowData?: any[] }[];
  }[];
}

const SHEETS_ENDPOINT = 'https://sheets.googleapis.com/v4/spreadsheets';

/** Один запрос за всеми листами (includeGridData) с нужными полями ячеек. */
async function fetchGrids(): Promise<Map<string, Cell[][]>> {
  const apiKey = getApiKey();
  const token = await getAccessToken().catch(() => null);
  if (!apiKey && !token) {
    throw new Error('Нет учётных данных Google (GOOGLE_API_KEY или сервис-аккаунт).');
  }

  const request = (fields: string) => {
    const params = new URLSearchParams();
    params.set('includeGridData', 'true');
    params.set('fields', fields);
    for (const s of SHEETS) params.append('ranges', s.title);
    if (apiKey) params.set('key', apiKey);
    return fetch(`${SHEETS_ENDPOINT}/${SPREADSHEET_ID}?${params.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      // На стороне Next кэшируем сами (см. lib/cache.ts), поэтому здесь без кэша.
      cache: 'no-store',
    });
  };

  // hyperlink заполняется, только если ссылка покрывает ВЕСЬ текст ячейки; иначе
  // (ссылка на часть текста, лишний пробел/перенос) она лежит в textFormatRuns —
  // запрашиваем и её. Если API отклонит расширенный набор полей (400) —
  // повторяем со старым, чтобы каталог не сломался.
  let res = await request(
    'sheets(properties(title),data(rowData(values(userEnteredValue,effectiveValue,formattedValue,hyperlink,textFormatRuns(format(link(uri))),userEnteredFormat(textFormat(link(uri)))))))',
  );
  if (res.status === 400) {
    console.error('[sheets] расширенные поля отклонены, повтор со стандартными:', (await res.text()).slice(0, 200));
    res = await request(
      'sheets(properties(title),data(rowData(values(userEnteredValue,effectiveValue,formattedValue,hyperlink))))',
    );
  }
  if (!res.ok) {
    throw new Error(`Sheets API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const data = (await res.json()) as RawSheetResponse;

  const byTitle = new Map<string, Cell[][]>();
  for (const sh of data.sheets || []) {
    const title = sh.properties?.title;
    if (!title) continue;
    const rowData = sh.data?.[0]?.rowData;
    byTitle.set(title, normalizeGrid(rowData));
  }
  return byTitle;
}

function buildSection(sheet: SheetDef, products: Product[]): Section {
  const countries = Array.from(
    new Set(products.map((p) => p.country).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b, 'uk'));
  return { slug: sheet.slug, label: sheet.label, products, countries };
}

export async function fetchLiveCatalog(): Promise<Catalog> {
  const grids = await fetchGrids();

  const parsed = SHEETS.map((sheet) => {
    const grid = grids.get(sheet.title) ?? [];
    return { sheet, products: parseSheet(sheet, grid) };
  });

  // Гарантируем уникальность slug (для читаемых URL) по всему каталогу.
  const seenSlugs = new Set<string>();
  for (const { products } of parsed) {
    for (const p of products) {
      let s = p.slug;
      let n = 2;
      while (seenSlugs.has(s)) s = `${p.slug}-${n++}`;
      seenSlugs.add(s);
      p.slug = s;
    }
  }

  // Подставляем фото из манифеста (сгенерирован при сборке из папок Drive).
  // Значение манифеста — уже готовый URL картинки. Собираем дроп-цены в приватную
  // карту (для учёта заказов) и удаляем _row/_drop из товаров — наружу они не идут.
  const dropByCode: Record<string, number> = {};
  const dropById: Record<string, number> = {};
  for (const { sheet, products } of parsed) {
    const sheetPhotos = photoManifest[sheet.slug];
    for (const p of products) {
      if (!p.image && p._row !== undefined && sheetPhotos) {
        const url = photoForRow(p._row, p.code, p.name, sheetPhotos, photoRows?.[sheet.slug]);
        if (url) p.image = url;
      }
      if (p.code && typeof p._drop === 'number') dropByCode[p.code] = p._drop;
      // Лише товари в наявності — ті самі, що потрапляють у каталог і замовлення.
      if (p.anyInStock && typeof p._drop === 'number') dropById[p.id] = p._drop;
      delete p._row;
      delete p._drop;
    }
  }

  // Показываем только товары с хотя бы одним размером в наличии.
  const sections = parsed.map(({ sheet, products }) =>
    buildSection(sheet, products.filter((p) => p.anyInStock)),
  );
  return { sections, fetchedAt: Date.now(), source: 'live', dropByCode, dropById };
}
