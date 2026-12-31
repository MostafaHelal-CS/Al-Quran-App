import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute, NavigationRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst, StaleWhileRevalidate } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';

// AL-Quran Service Worker — Robust Prayer Notifications v4
// Strategy: Store schedule in SW, check on every activate/message/fetch,
// use periodic sync where available, and fire missed notifications on wake.
const CACHE_NAME = 'alquran-v4';
const SCHEDULE_KEY = 'prayer_schedule';

// ── Precache & runtime caching ──────────────────────────────────────────────
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html')));

const route = (pattern, Strategy, cacheName, expiration, extra = {}) =>
  registerRoute(pattern, new Strategy({
    cacheName, ...extra,
    plugins: [new ExpirationPlugin(expiration), new CacheableResponsePlugin({ statuses: [0, 200] })],
  }));

route(/^https:\/\/api\.alquran\.cloud\/.*/i, CacheFirst, 'quran-api-v2', { maxEntries: 700, maxAgeSeconds: 7776000 });
route(/^https:\/\/cdn\.islamic\.network\/.*/i, CacheFirst, 'islamic-cdn-v2', { maxEntries: 150, maxAgeSeconds: 7776000 });
route(/^https:\/\/api\.aladhan\.com\/.*/i, NetworkFirst, 'prayer-times-v2', { maxEntries: 90, maxAgeSeconds: 172800 }, { networkTimeoutSeconds: 6 });
route(/^https:\/\/quran-endpoint\.vercel\.app\/.*/i, CacheFirst, 'quran-endpoint', { maxEntries: 200, maxAgeSeconds: 5184000 });
route(/^https:\/\/ahegazy\.github\.io\/.*/i, CacheFirst, 'azkar-v2', { maxEntries: 20, maxAgeSeconds: 2592000 });
route(/^https:\/\/cdn\.jsdelivr\.net\/gh\/fawazahmed0\/.*/i, CacheFirst, 'hadith-v2', { maxEntries: 50, maxAgeSeconds: 5184000 });
route(/^https:\/\/fonts\.googleapis\.com\/.*/i, StaleWhileRevalidate, 'google-fonts-css', { maxEntries: 10 });
route(/^https:\/\/fonts\.gstatic\.com\/.*/i, CacheFirst, 'google-fonts-woff', { maxEntries: 30, maxAgeSeconds: 31536000 });
route(/^https:\/\/cdnjs\.cloudflare\.com\/.*/i, CacheFirst, 'cdn-assets', { maxEntries: 40, maxAgeSeconds: 2592000 });
route(/^https:\/\/nominatim\.openstreetmap\.org\/.*/i, NetworkFirst, 'geocoding', { maxEntries: 20, maxAgeSeconds: 604800 }, { networkTimeoutSeconds: 5 });

// ── Install & Activate ──────────────────────────────────────────────────────
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', e => {
  e.waitUntil(
    Promise.all([
      clients.claim(),
      // Check missed prayers on SW activation (app reopen)
      checkAndFireMissedPrayers()
    ])
  );
});

// ── Cache storage helpers ───────────────────────────────────────────────────
async function getSchedule() {
  try {
    const cache = await caches.open(CACHE_NAME);
    const resp = await cache.match(SCHEDULE_KEY);
    if(!resp) return null;
    return await resp.json();
  } catch { return null; }
}

async function setSchedule(data) {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(SCHEDULE_KEY, new Response(JSON.stringify(data)));
  } catch {}
}

// ── Check and fire any missed or current prayers ────────────────────────────
async function hasVisibleClient() {
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return list.some(c => c.visibilityState === 'visible');
}

async function checkAndFireMissedPrayers() {
  if (await hasVisibleClient()) return;
  const sched = await getSchedule();
  if(!sched || !sched.prayers) return;
  const now = Date.now();
  const { prayers, adhanUrl, city } = sched;

  for(const p of prayers) {
    const diff = now - p.timestamp;
    // Fire if within 0-3 min window (missed while phone was asleep)
    if(diff >= 0 && diff < 3 * 60 * 1000) {
      await self.registration.showNotification('🕌 حان وقت صلاة ' + p.name, {
        body: 'الآن ' + p.time + (city ? ' — ' + city : '') + ' — حي على الصلاة',
        icon: '/Images/faviconLogo.jpg',
        badge: '/Images/faviconLogo.jpg',
        tag: 'azan_' + p.key + '_' + p.timestamp,
        requireInteraction: true,
        vibrate: [300, 100, 300, 100, 300, 100, 300],
        data: { url: '/', adhanUrl },
        actions: [
          { action: 'open', title: '📿 افتح التطبيق' },
          { action: 'dismiss', title: 'إغلاق' }
        ]
      });
      // Broadcast to open tabs to play adhan audio
      const clients = await self.clients.matchAll({ includeUncontrolled: true });
      clients.forEach(c => c.postMessage({ type: 'PLAY_ADHAN', prayer: p.name, adhanUrl }));
    }
    // Fire 5-min warning if within window
    const warn = p.timestamp - 5 * 60 * 1000;
    const warnDiff = now - warn;
    if(warnDiff >= 0 && warnDiff < 3 * 60 * 1000) {
      await self.registration.showNotification('⏰ ' + p.name + ' بعد 5 دقائق', {
        body: 'سيحين وقت صلاة ' + p.name + ' الساعة ' + p.time,
        icon: '/Images/faviconLogo.jpg',
        tag: 'warn_' + p.key + '_' + p.timestamp,
        vibrate: [200, 100, 200],
        requireInteraction: false
      });
    }
  }
}

// ── Active timers (while app is open) ──────────────────────────────────────
let activeTimers = [];

function scheduleTimers(prayers, adhanUrl, city) {
  activeTimers.forEach(t => clearTimeout(t));
  activeTimers = [];
  const now = Date.now();

  prayers.forEach(p => {
    // 5-min warning
    const warn5 = p.timestamp - now - 5 * 60 * 1000;
    if(warn5 > 0 && warn5 < 86400000) {
      activeTimers.push(setTimeout(async () => {
        if (await hasVisibleClient()) return;
        await self.registration.showNotification('⏰ ' + p.name + ' بعد 5 دقائق', {
          body: 'سيحين وقت صلاة ' + p.name + ' الساعة ' + p.time,
          icon: '/Images/faviconLogo.jpg',
          tag: 'warn_' + p.key,
          vibrate: [200, 100, 200],
          requireInteraction: false
        });
      }, warn5));
    }

    // On prayer time
    const onTime = p.timestamp - now;
    if(onTime > 0 && onTime < 86400000) {
      activeTimers.push(setTimeout(async () => {
        if (await hasVisibleClient()) return;
        await self.registration.showNotification('🕌 حان وقت صلاة ' + p.name, {
          body: 'الآن ' + p.time + (city ? ' — ' + city : '') + ' — حي على الصلاة',
          icon: '/Images/faviconLogo.jpg',
          badge: '/Images/faviconLogo.jpg',
          tag: 'azan_' + p.key,
          requireInteraction: true,
          vibrate: [300, 100, 300, 100, 300, 100, 300],
          data: { url: '/', adhanUrl },
          actions: [
            { action: 'open', title: '📿 افتح التطبيق' },
            { action: 'dismiss', title: 'إغلاق' }
          ]
        });
        // Broadcast to open tabs
        const cls = await self.clients.matchAll({ includeUncontrolled: true });
        cls.forEach(c => c.postMessage({ type: 'PLAY_ADHAN', prayer: p.name, adhanUrl }));
      }, onTime));
    }
  });
}

// ── Message handler ─────────────────────────────────────────────────────────
self.addEventListener('message', e => {
  if (e.data?.type === 'SCHEDULE_ADHAN') {
    const { prayers, adhanUrl, city } = e.data;
    if (!Array.isArray(prayers)) return;
    scheduleTimers(prayers, adhanUrl, city);
    // Persist so missed prayers can be checked after a SW restart
    e.waitUntil(setSchedule({ prayers, adhanUrl, city, savedAt: Date.now() }));
  }
  if (e.data?.type === 'CHECK_MISSED') e.waitUntil(checkAndFireMissedPrayers());
});

// ── Periodic Sync (fires every ~15min even when app closed on supported browsers)
self.addEventListener('periodicsync', async e => {
  if(e.tag === 'check-prayer-times') {
    e.waitUntil(checkAndFireMissedPrayers());
  }
});

// ── Push (future server push support) ──────────────────────────────────────
self.addEventListener('push', e => {
  if(!e.data) return;
  const data = e.data.json();
  e.waitUntil(
    self.registration.showNotification(data.title || '🕌 وقت الصلاة', {
      body: data.body || '',
      icon: '/Images/faviconLogo.jpg',
      tag: data.tag || 'prayer',
      requireInteraction: true,
    })
  );
});

// ── Notification click ──────────────────────────────────────────────────────
self.addEventListener('notificationclick', e => {
  e.notification.close();
  if(e.action === 'dismiss') return;
  e.waitUntil(
    clients.matchAll({type: 'window', includeUncontrolled: true}).then(list => {
      const existing = list.find(c => c.url.includes(self.location.origin));
      if(existing) return existing.focus();
      return clients.openWindow('/');
    })
  );
});
