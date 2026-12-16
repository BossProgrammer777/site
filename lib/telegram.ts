// Отправка заказа в Telegram. Токен и chat id — из env; если не заданы, заказ
// логируется в консоль (для тестового периода без бота).
//
// Фото отправляем БАЙТАМИ (сервер сам скачивает картинку и грузит в Telegram),
// а не ссылкой — так Telegram не зависит от доступности нашего домена, а мы
// проверяем, что скачали именно изображение, а не HTML-заглушку.

// Адрес API можно переопределить (локальные тесты с подставным сервером Telegram).
const API = (method: string) =>
  `${process.env.TELEGRAM_API_URL || 'https://api.telegram.org'}/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`;

interface Pic {
  data: ArrayBuffer;
  type: string;
}

/** Скачивает картинку сервером (таймаут + 1 повтор). null — не вышло; причина — в логах Vercel. */
async function fetchImage(url: string): Promise<Pic | null> {
  let reason = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10_000) });
      const type = res.headers.get('content-type') || '';
      if (!res.ok) reason = `HTTP ${res.status}`;
      else if (!type.startsWith('image/')) reason = `не картинка (${type || 'без типу'})`; // HTML/заглушка
      else {
        const data = await res.arrayBuffer();
        if (data.byteLength >= 100) return { data, type };
        reason = `порожній файл (${data.byteLength} Б)`;
      }
    } catch (e) {
      reason = (e as Error).message;
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 700));
  }
  console.error(`[telegram] фото не скачалось: ${url} — ${reason}`);
  return null;
}

async function telegramError(res: Response): Promise<string> {
  return `${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`;
}

/** Запасной путь: Telegram сам скачивает фото по ссылке (наш домен / Google). */
async function sendPhotosByUrl(chat: string, urls: string[], caption?: string): Promise<boolean> {
  try {
    const res =
      urls.length === 1
        ? await fetch(API('sendPhoto'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chat, photo: urls[0], ...(caption ? { caption, parse_mode: 'HTML' } : {}) }),
          })
        : await fetch(API('sendMediaGroup'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chat,
              media: urls.map((u, i) => ({ type: 'photo', media: u, ...(i === 0 && caption ? { caption, parse_mode: 'HTML' } : {}) })),
            }),
          });
    if (res.ok) return true;
    console.error(`[telegram] фото за посиланням не прийняте: ${await telegramError(res)}`);
  } catch (e) {
    console.error(`[telegram] фото за посиланням: ${(e as Error).message}`);
  }
  return false;
}

function ext(type: string): string {
  if (type.includes('png')) return 'png';
  if (type.includes('webp')) return 'webp';
  return 'jpg';
}

/**
 * Заказ ОДНИМ сообщением: фото товара(ов) + текст заказа подписью.
 *  - 1 фото → sendPhoto (байты) с caption;
 *  - 2+ фото → sendMediaGroup (байты), подпись на первом;
 *  - нет фото / подпись >1024 / фото не скачалось → текст сообщением.
 */
export async function sendTelegramOrder(
  text: string,
  photoUrls: string[] = [],
): Promise<{ sent: boolean }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) {
    console.log('[order] Telegram не налаштований. Замовлення:\n' + text);
    return { sent: false };
  }

  // Скачиваем картинки сервером (до 10).
  const urls = photoUrls.filter(Boolean).slice(0, 10);
  const pics = (await Promise.all(urls.map(fetchImage))).filter((p): p is Pic => !!p);

  const captionFits = text.length <= 1024;

  if (pics.length && captionFits) {
    try {
      if (pics.length === 1) {
        const fd = new FormData();
        fd.append('chat_id', chat);
        fd.append('caption', text);
        fd.append('parse_mode', 'HTML');
        fd.append('photo', new Blob([pics[0].data], { type: pics[0].type }), `photo.${ext(pics[0].type)}`);
        const res = await fetch(API('sendPhoto'), { method: 'POST', body: fd });
        if (res.ok) return { sent: true };
        console.error(`[telegram] sendPhoto (файл) не прийнято: ${await telegramError(res)}`);
      } else {
        const fd = new FormData();
        fd.append('chat_id', chat);
        const media = pics.map((p, i) =>
          i === 0
            ? { type: 'photo', media: `attach://p${i}`, caption: text, parse_mode: 'HTML' }
            : { type: 'photo', media: `attach://p${i}` },
        );
        fd.append('media', JSON.stringify(media));
        pics.forEach((p, i) =>
          fd.append(`p${i}`, new Blob([p.data], { type: p.type }), `p${i}.${ext(p.type)}`),
        );
        const res = await fetch(API('sendMediaGroup'), { method: 'POST', body: fd });
        if (res.ok) return { sent: true };
        console.error(`[telegram] sendMediaGroup (файли) не прийнято: ${await telegramError(res)}`);
      }
    } catch (e) {
      console.error(`[telegram] фото файлом: ${(e as Error).message}`);
    }
  }

  // Фото не скачалось сервером или Telegram не принял файл — пусть Telegram сам
  // возьмёт фото по ссылке (адреса публичные). Только если и это не вышло — текстом.
  if (urls.length && captionFits && (await sendPhotosByUrl(chat, urls, text))) return { sent: true };

  // Фолбэк: текст сообщением.
  const res = await fetch(API('sendMessage'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  if (!res.ok) throw new Error(`Telegram ${res.status}: ${(await res.text()).slice(0, 200)}`);

  // Длинный заказ (подпись не влезла), но фото есть — отдельным альбомом.
  if (urls.length && !captionFits) {
    let ok = false;
    if (pics.length) {
      try {
        // Альбом (sendMediaGroup) — только из 2+ фото; одно фото — sendPhoto.
        const fd = new FormData();
        fd.append('chat_id', chat);
        if (pics.length === 1) {
          fd.append('photo', new Blob([pics[0].data], { type: pics[0].type }), `photo.${ext(pics[0].type)}`);
        } else {
          fd.append('media', JSON.stringify(pics.map((p, i) => ({ type: 'photo', media: `attach://p${i}` }))));
          pics.forEach((p, i) =>
            fd.append(`p${i}`, new Blob([p.data], { type: p.type }), `p${i}.${ext(p.type)}`),
          );
        }
        const r = await fetch(API(pics.length === 1 ? 'sendPhoto' : 'sendMediaGroup'), { method: 'POST', body: fd });
        ok = r.ok;
        if (!ok) console.error(`[telegram] альбом (файли) не прийнято: ${await telegramError(r)}`);
      } catch (e) {
        console.error(`[telegram] альбом файлами: ${(e as Error).message}`);
      }
    }
    // sendMediaGroup требует 2+ фото; одно — sendPhoto (это делает sendPhotosByUrl).
    if (!ok) await sendPhotosByUrl(chat, urls);
  }
  return { sent: true };
}

/**
 * URL картинки для скачивания сервером: прямой URL Google (из /api/img?src=…),
 * либо абсолютный URL на нашем домене для локальных фото.
 */
export function telegramPhotoUrl(image: string | null, base: string): string | null {
  if (!image) return null;
  const m = image.match(/\/api\/img\?src=([^&]+)/);
  if (m) {
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return null;
    }
  }
  if (image.startsWith('http')) return image;
  if (image.startsWith('/')) return `${base}${image}`;
  return null;
}

/** Простое текстовое сообщение (HTML) в ту же группу, что и заказы. */
export async function sendTelegramText(text: string): Promise<{ sent: boolean }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) {
    console.log('[telegram] не налаштований. Повідомлення:\n' + text);
    return { sent: false };
  }
  try {
    const res = await fetch(API('sendMessage'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }),
    });
    return { sent: res.ok };
  } catch {
    return { sent: false };
  }
}

/** Текстовый файл в ту же группу (полный список к оповещению). */
export async function sendTelegramDocument(filename: string, content: string, caption = ''): Promise<{ sent: boolean }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) {
    console.log(`[telegram] не налаштований. Файл ${filename}:\n` + content);
    return { sent: false };
  }
  try {
    const fd = new FormData();
    fd.append('chat_id', chat);
    if (caption) fd.append('caption', caption);
    fd.append('document', new Blob([content], { type: 'text/plain; charset=utf-8' }), filename);
    const res = await fetch(API('sendDocument'), { method: 'POST', body: fd });
    return { sent: res.ok };
  } catch {
    return { sent: false };
  }
}
