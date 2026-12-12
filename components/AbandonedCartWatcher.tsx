'use client';

import { useEffect } from 'react';
import { flushAbandoned } from '@/lib/abandonedCart';

// Слухає, коли клієнт іде з сайту (закрив вкладку, згорнув браузер, перейшов
// на інший сайт), і відправляє неоформлену чернетку як брошений кошик.
// Стоїть у layout, тож спрацює з будь-якої сторінки, а не лише з оформлення.
export function AbandonedCartWatcher() {
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushAbandoned();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushAbandoned);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushAbandoned);
    };
  }, []);
  return null;
}
