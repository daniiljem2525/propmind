// Arendora service worker.
// Назначение: мгновенный холодный старт PWA + web-push + кэш ассетов.
// Оболочка (index.html) отдаётся из кэша сразу, свежая версия подкачивается
// в фоне и применяется со следующего запуска (stale-while-revalidate).
// Навигации ВСЕГДА получают валидный ответ: кэш → сеть → сообщение,
// белого экрана быть не может (урок фиксa «без перехвата навигаций»).
// v3 (2026-11-06): форс-обновление оболочки — выкладка системы заездов
// (посуточно) и правки тарифа Business; клиенты получают новую версию
// сразу при следующем запуске, не дожидаясь фоновой докачки.
const CACHE = "arendora-shell-v24"; // v24 (29.11): сброс кэша — v23 успел закешировать 404-ответ CSS (окно между выкатом HTML и CSS); дополнительно: не-OK ответы больше не кешируются
// v23 (29.11): сброс кэша — подзаголовок тарифов упрощён («Начните бесплатно. Платите только за то, чем пользуетесь.»)
// v22 (29.11): сброс кэша — подзаголовки возможностей и тарифов финализированы
// v21 (29.11): сброс кэша — новые подзаголовки блоков возможностей и тарифов
// v20 (29.11): сброс кэша — «Калькулятор» в навигации шапки и футера, шапка калькулятора как у сайта (+переключатель темы)
// v19 (29.11): сброс кэша — Free «Первая квартира — бесплатно и навсегда», Start без «рантье»
// v18 (29.11): сброс кэша — новый бесплатный инструмент «Калькулятор доходности аренды» + ссылка в «Полезных материалах»
// v17 (29.11): сброс кэша — тариф «Индивидуальный» скрыт из тарифных сеток (решение CEO), правки статей блога
// v16 (29.11): сброс кэша под новый H1 «Ваша недвижимость приносит доход, а не головную боль» (и размер шрифта меньше)
// v15 (29.11): сброс кэша — убраны блок «Роли и права» и отзыв ООО «Гринвуд», тариф Pro расширен, чипы формы реги без «от 100+ объектов»
// v14 (29.11): сброс кэша под новые тексты шага 3 и блока «Для кого Arendora» — оболочка с новым бандлом должна прийти клиентам сразу, не со второго запуска
// v13 (29.11): сброс кэша под правку текста шага 3 блока «Как это работает» — оболочка с новым бандлом должна прийти клиентам сразу, не со второго запуска
// v12 (29.11): сброс кэша под новые тексты шагов 2 и 3 блока «Как это работает» — оболочка с новым бандлом должна прийти клиентам сразу, не со второго запуска
// v11 (29.11): сброс кэша под новый текст шага 1 блока «Как это работает» — оболочка с новым бандлом должна прийти клиентам сразу, не со второго запуска
// v10 (29.11): сброс кэша под новые тексты блоков преимуществ на главной (f1/f2/f6) — оболочка с новым бандлом должна прийти клиентам сразу, не со второго запуска
// v9 (19.11): сброс кэша под мини-обзор интерфейса (onboarding-тур при первом входе) — оболочка с новым бандлом должна прийти клиентам сразу, не со второго запуска
// v8 (15.11): сброс кэша после выката 10 новых статей блога и ретаргета CSS live-only страниц (фикс P0 2026-11-15) // v6: сброс кэша телефонов после включения биллинга ЮKassa (старый бандл рисовал «назначает администратором») // v5: сброс кэша навигаций после перевода пререндеренных страниц на бандл с UTM // v4: перевыкладка оболочки с корректным облачным бэкендом (фикс env-сборки)

self.addEventListener("install", (e) => {
  // Прогреваем оболочку сразу при установке воркера. cache:"reload" —
  // обязательно: без него fetch может отдать устаревшую копию из HTTP-кэша
  // (GitHub Pages держит её до 10 минут после деплоя).
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        cache.put(
          "./index.html",
          await fetch("./index.html", { cache: "reload" })
        );
      } catch {}
    })()
  );
  self.skipWaiting();
});

self.addEventListener("activate", (e) =>
  e.waitUntil(
    self.clients
      .claim()
      .then(() =>
        caches.keys().then((keys) =>
          Promise.all(
            keys.filter((k) => (k.startsWith("arendora-") || k.startsWith("propmind-")) && k !== CACHE).map((k) => caches.delete(k))
          )
        )
      )
  )
);

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || !req.url.startsWith(self.location.origin)) return;

  // Оболочка приложения: любой навигационный запрос отвечаем сохранённым
  // index.html (SPA сам разрулит маршрут), параллельно обновляя кэш.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const shell =
          (await cache.match("./index.html")) || (await cache.match("./"));
        const fresh = fetch(req, { cache: "reload" })
          .then((res) => {
            if (res && res.ok) {
              cache.put("./index.html", res.clone());
              cache.put(req, res.clone());
            }
            return res;
          })
          .catch(() => null);
        if (shell) {
          event.waitUntil(fresh);
          // Свежая версия приоритетна (фиксы видны сразу), но на медленном
          // канале не ждём дольше 1,5 с — отдаём кэш, докачка идёт в фоне
          const timeout = new Promise((r) => setTimeout(() => r(null), 1500));
          const res = await Promise.race([fresh, timeout]);
          return res || shell;
        }
        const res = await fresh;
        return res || new Response("Arendora: нет сети и кэша", { status: 503 });
      })()
    );
    return;
  }

  // Кэшируем только тяжёлые ассеты; html и API — напрямую.
  // 29.11: не-OK ответы (404/5xx) НЕ кешируются — иначе пропавший
  // ассет «залипает» в кеше воркера навсегда (инцидент с CSS v23).
  if (!req.url.includes("/assets/") && !req.url.includes("/video/")) return;
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (!res.ok) return res;
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        })
    )
  );
});

self.addEventListener("push", (event) => {
  let data = { title: "Arendora", body: "Новое уведомление", url: "/app" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {}
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag || "arendora",
      data: { url: data.url },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(
    (event.notification.data && event.notification.data.url) || "/app",
    self.registration.scope
  ).href;
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((list) => {
        for (const client of list) {
          if (client.url.startsWith(self.location.origin)) {
            client.focus();
            if (client.navigate) client.navigate(url).catch(() => {});
            return;
          }
        }
        return self.clients.openWindow(url);
      })
  );
});
