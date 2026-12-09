// Register the custom fetch handler before Angular's service worker so we can
// short-circuit API requests (and stop propagation) when needed.
const PERIODIC_SYNC_TAG = 'lunchbuddy-daily-budget-sync';
const DB_NAME = 'lunchbuddy-background';
const DB_VERSION = 1;
const CONFIG_STORE = 'config';
const STATE_STORE = 'state';
const CONFIG_KEY = 'config';
// OAuth tokens shared with the page (see credential-store.service.ts). Both
// sides rotate the refresh token only while holding OAUTH_REFRESH_LOCK.
const OAUTH_KEY = 'oauth';
const OAUTH_REFRESH_LOCK = 'lunchbuddy_oauth_refresh';
const ACCESS_TOKEN_EXPIRY_SKEW_MS = 60 * 1000;
const OAUTH_REQUEST_TIMEOUT_MS = 30 * 1000;
const STATE_KEY = 'state';
const DEFAULT_API_BASE = 'https://api.lunchmoney.dev/v2';
const API_CACHE_NAME = 'lunchbuddy-api-cache-v3';
const SHELL_CACHE_NAME = 'lunchbuddy-shell-v3';
const SHELL_CACHE_PREFIX = 'lunchbuddy-shell-';
const APP_SHELL_URL = '/index.html';
const OFFLINE_URL = '/offline.html';
const JAVASCRIPT_MIME_TOKENS = ['javascript', 'ecmascript'];
const SHELL_CACHEABLE_DESTINATIONS = new Set([
  'document',
  'script',
  'style',
  'image',
  'font',
  'manifest',
]);
const SHELL_ASSET_EXTENSIONS = new Set([
  '.js',
  '.css',
  '.html',
  '.ico',
  '.png',
  '.svg',
  '.webmanifest',
  '.txt',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.jpg',
  '.jpeg',
  '.webp',
  '.avif',
  '.gif',
]);
// Use a higher timeout to avoid premature aborts on first-run authenticated
// requests. All connection types now use 30s timeout.
function getNetworkTimeout() {
  return 30000;
}
const CACHE_FALLBACK_DELAY_MS = 500;
const MAX_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const defaultConfig = () => ({
  authMethod: null,
  apiKey: null,
  connectionId: null,
  apiBaseUrl: DEFAULT_API_BASE,
  preferences: {
    hiddenCategoryIds: [],
    notificationsEnabled: false,
    currency: null,
  },
});

const defaultState = () => ({
  lastRunMs: 0,
  lastAlertSignature: null,
});

// Handle Lunch Money API requests before delegating other traffic to the
// Angular worker.
globalThis.addEventListener('fetch', event => {
  const { request } = event;

  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);
  if (!isApiRequest(url)) {
    if (!isAppShellRequest(request, url)) {
      return;
    }

    if (typeof event.stopImmediatePropagation === 'function') {
      event.stopImmediatePropagation();
    }

    try {
      event.respondWith(handleAppShellRequest(request));
    } catch (error) {
      console.warn(
        '[WARN] custom-service-worker: failed to respond with cached shell data',
        error
      );
    }
    return;
  }

  if (typeof event.stopImmediatePropagation === 'function') {
    event.stopImmediatePropagation();
  }

  try {
    event.respondWith(handleApiRequest(request));
  } catch (error) {
    // Fall back to default handling if respondWith throws for any reason.
    console.warn(
      '[WARN] custom-service-worker: failed to respond with cached API data',
      error
    );
  }
});

// Import Angular's service worker after registering the custom handler.
importScripts('./ngsw-worker.js');

// Warm the shell cache during install.
globalThis.addEventListener('install', event => {
  event.waitUntil(
    (async () => {
      await globalThis.skipWaiting();
      await warmShellCache();
    })()
  );
});

// Clean up old caches during activation.
globalThis.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      const cachesToDelete = cacheNames.filter(
        name =>
          (name.startsWith('lunchbuddy-api-cache-') &&
            name !== API_CACHE_NAME) ||
          (name.startsWith(SHELL_CACHE_PREFIX) && name !== SHELL_CACHE_NAME)
      );
      await Promise.all(cachesToDelete.map(name => caches.delete(name)));
      await pruneApiCache();
      await pruneShellCache();
      await globalThis.clients.claim();
    })()
  );
});

function isApiRequest(url) {
  return (
    url.hostname === 'api.lunchmoney.dev' ||
    url.hostname === 'api-alpha.lunchmoney.dev' ||
    url.hostname === 'api.lunchmoney.app' ||
    url.hostname === 'dev.lunchmoney.app' ||
    (url.hostname === 'localhost' &&
      (url.port === '3000' || url.port === '4600'))
  );
}

function isAppShellRequest(request, url) {
  if (request.method !== 'GET') {
    return false;
  }

  if (url.origin !== globalThis.location.origin) {
    return false;
  }

  if (request.mode === 'navigate') {
    return true;
  }

  if (SHELL_CACHEABLE_DESTINATIONS.has(request.destination)) {
    return true;
  }

  return hasShellAssetExtension(url.pathname);
}

function hasShellAssetExtension(pathname) {
  return SHELL_ASSET_EXTENSIONS.has(getPathExtension(pathname));
}

function getPathExtension(pathname) {
  const lastDot = pathname.lastIndexOf('.');
  if (lastDot === -1) {
    return '';
  }
  return pathname.slice(lastDot).toLowerCase();
}

function getRequestUrl(request) {
  if (typeof request === 'string') {
    return new URL(request, globalThis.location.origin);
  }
  return new URL(request.url, globalThis.location.origin);
}

function getRequestMode(request) {
  if (typeof request === 'string') {
    return '';
  }
  return request.mode ?? '';
}

function getRequestDestination(request) {
  if (typeof request === 'string') {
    return '';
  }
  return request.destination ?? '';
}

function isJavaScriptContentType(contentType) {
  return JAVASCRIPT_MIME_TOKENS.some(token => contentType.includes(token));
}

function isShellResponseCompatible(request, response) {
  const contentType =
    response.headers.get('Content-Type')?.toLowerCase().trim() ?? '';
  if (!contentType) {
    return true;
  }

  const requestUrl = getRequestUrl(request);
  const extension = getPathExtension(requestUrl.pathname);
  const mode = getRequestMode(request);
  const destination = getRequestDestination(request);

  if (destination === 'script' || extension === '.js' || extension === '.mjs') {
    return isJavaScriptContentType(contentType);
  }

  if (destination === 'style' || extension === '.css') {
    return contentType.includes('text/css');
  }

  if (destination === 'manifest' || extension === '.webmanifest') {
    return (
      contentType.includes('manifest+json') ||
      contentType.includes('application/json')
    );
  }

  if (
    mode === 'navigate' ||
    destination === 'document' ||
    extension === '.html'
  ) {
    return contentType.includes('text/html');
  }

  return true;
}

async function getValidShellCacheResponse(request) {
  const cache = await caches.open(SHELL_CACHE_NAME);
  const cachedResponse = await cache.match(request, { ignoreSearch: true });
  if (!cachedResponse) {
    return null;
  }

  if (isShellResponseCompatible(request, cachedResponse)) {
    return cachedResponse;
  }

  await cache.delete(request, { ignoreSearch: true });
  return null;
}

async function handleNavigationRequest() {
  try {
    // Prefer fresh HTML so hashed bundle references stay in sync across deploys.
    const response = await fetchWithTimeout(
      new Request(APP_SHELL_URL),
      getNetworkTimeout()
    );
    if (shouldCacheShellResponse(APP_SHELL_URL, response)) {
      await storeShellResponse(APP_SHELL_URL, response.clone());
      return response;
    }

    const cachedIndex = await getValidShellCacheResponse(APP_SHELL_URL);
    return cachedIndex ?? response;
  } catch (error) {
    console.warn(
      '[WARN] custom-service-worker: navigation fetch failed, serving cached shell fallback',
      error
    );
    return await getNavigationFallback();
  }
}

async function getNavigationFallback() {
  const cachedIndex = await getValidShellCacheResponse(APP_SHELL_URL);
  if (cachedIndex) {
    return cachedIndex;
  }

  const offlineResponse = await getValidShellCacheResponse(OFFLINE_URL);
  if (offlineResponse) {
    return offlineResponse;
  }
  return new Response('Offline', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain' },
  });
}

async function handleAppShellRequest(request) {
  if (request.mode === 'navigate') {
    return handleNavigationRequest();
  }

  const cachedResponse = await getValidShellCacheResponse(request);
  if (cachedResponse) {
    return cachedResponse;
  }

  try {
    const response = await fetch(request);
    if (shouldCacheShellResponse(request, response)) {
      await storeShellResponse(request, response.clone());
    } else if (response?.ok && !isShellResponseCompatible(request, response)) {
      console.warn(
        '[WARN] custom-service-worker: skipping shell cache due to incompatible MIME type',
        request.url,
        response.headers.get('Content-Type')
      );
    }
    return response;
  } catch (error) {
    console.warn(
      '[WARN] custom-service-worker: asset fetch failed, attempting shell cache fallback',
      error
    );
    const fallback = await getValidShellCacheResponse(request);
    if (fallback) {
      return fallback;
    }
    return new Response(null, {
      status: 504,
      statusText: 'Gateway Timeout',
    });
  }
}

function shouldCacheShellResponse(request, response) {
  return !!response?.ok && isShellResponseCompatible(request, response);
}

async function storeShellResponse(request, response) {
  try {
    const cache = await caches.open(SHELL_CACHE_NAME);
    await cache.put(request, response);
  } catch (error) {
    console.warn(
      '[WARN] custom-service-worker: failed to cache shell response',
      error
    );
  }
}

async function warmShellCache() {
  try {
    const cache = await caches.open(SHELL_CACHE_NAME);
    await cache.addAll([APP_SHELL_URL, OFFLINE_URL]);
  } catch (error) {
    console.warn(
      '[WARN] custom-service-worker: failed to warm shell cache',
      error
    );
  }
}

async function pruneShellCache() {
  try {
    const cache = await caches.open(SHELL_CACHE_NAME);
    const requests = await cache.keys();

    for (const request of requests) {
      const response = await cache.match(request);
      if (!response) {
        continue;
      }

      if (!isShellResponseCompatible(request, response)) {
        await cache.delete(request);
      }
    }
  } catch (error) {
    console.warn(
      '[WARN] custom-service-worker: shell cache pruning failed',
      error
    );
  }
}

/**
 * Stores a response in the API cache with a custom timestamp header.
 */
async function putInApiCache(request, response) {
  try {
    const cache = await caches.open(API_CACHE_NAME);
    const headers = new Headers(response.headers);
    headers.set('x-lunchbuddy-cached-at', Date.now().toString());

    const blob = await response.blob();
    const timestampedResponse = new Response(blob, {
      status: response.status,
      statusText: response.statusText,
      headers: headers,
    });

    await cache.put(request, timestampedResponse);
  } catch (error) {
    console.warn(
      '[WARN] custom-service-worker: failed to cache API response with timestamp',
      error
    );
  }
}

/**
 * Checks if a cached response has expired based on its timestamp or Date header.
 */
function isResponseExpired(response, now) {
  const cachedAt = response.headers.get('x-lunchbuddy-cached-at');
  if (cachedAt) {
    const date = Number.parseInt(cachedAt, 10);
    return !Number.isNaN(date) && now - date > MAX_CACHE_AGE_MS;
  }

  const dateHeader = response.headers.get('Date');
  if (dateHeader) {
    const date = Date.parse(dateHeader);
    return !Number.isNaN(date) && now - date > MAX_CACHE_AGE_MS;
  }

  return false;
}

/**
 * Prunes the API cache by removing entries older than MAX_CACHE_AGE_MS.
 */
async function pruneApiCache() {
  try {
    const cache = await caches.open(API_CACHE_NAME);
    const requests = await cache.keys();
    const now = Date.now();

    for (const request of requests) {
      const response = await cache.match(request);
      if (response && isResponseExpired(response, now)) {
        await cache.delete(request);
      }
    }
  } catch (error) {
    console.warn(
      '[WARN] custom-service-worker: API cache pruning failed',
      error
    );
  }
}

async function handleApiRequest(request) {
  // For authenticated requests, prefer network-first to avoid serving offline
  // stubs during first login when caches are empty.
  const hasAuth = !!request.headers.get('Authorization');
  if (hasAuth) {
    return networkFirstAuthenticated(request);
  }

  const cachedPromise = findCachedResponse(request);

  const networkPromise = (async () => {
    try {
      const response = await fetchWithTimeout(
        request.clone(),
        getNetworkTimeout()
      );
      if (response?.ok) {
        await putInApiCache(request, response.clone());
      }
      return response ?? null;
    } catch (error) {
      console.warn(
        '[WARN] custom-service-worker: network request failed, falling back to cache',
        error
      );
      return null;
    }
  })();

  const cacheFallback = (async () => {
    const cached = await cachedPromise;
    if (!cached) {
      return null;
    }
    await delay(CACHE_FALLBACK_DELAY_MS);
    return cached;
  })();

  const firstResponse =
    (await Promise.race([networkPromise, cacheFallback])) ?? null;
  const candidate =
    firstResponse ?? (await cachedPromise) ?? (await networkPromise);

  if (candidate) {
    if (!candidate.ok) {
      const cached = await cachedPromise;
      if (cached) {
        return cached;
      }
    }
    return candidate;
  }

  return getCachedResponse(request);
}

async function networkFirstAuthenticated(request) {
  try {
    const response = await fetchWithTimeout(
      request.clone(),
      getNetworkTimeout()
    );
    if (response?.ok) {
      await putInApiCache(request, response.clone());
      return response;
    }

    // Never serve cached personalized data when credentials are invalid.
    if (isUnauthorizedResponse(response)) {
      return response;
    }

    // For non-OK responses, return cached data when available.
    const cached = await findCachedResponse(request);
    return (
      cached ??
      response ??
      createServiceUnavailableResponse(
        'unavailable',
        'No cached data available and network returned no response'
      )
    );
  } catch (error) {
    // Handle aborted and failed fetches explicitly.
    const name = getErrorName(error);
    const message =
      error && typeof error === 'object' && 'message' in error
        ? error.message
        : 'unknown error';
    console.warn(
      '[WARN] custom-service-worker: authenticated network failed',
      name,
      message
    );

    const cached = await findCachedResponse(request);
    if (cached) {
      return cached;
    }
    return buildUnavailableResponseFromError(name);
  }
}

function isUnauthorizedResponse(response) {
  return !!response && (response.status === 401 || response.status === 403);
}

function createServiceUnavailableResponse(error, message) {
  return new Response(
    JSON.stringify({
      error,
      message,
    }),
    {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

function getErrorName(error) {
  if (error && typeof error === 'object' && 'name' in error) {
    return error.name;
  }
  return 'Error';
}

function buildUnavailableResponseFromError(errorName) {
  if (errorName === 'AbortError') {
    return createServiceUnavailableResponse(
      'timeout',
      'Request timed out and no cache available'
    );
  }

  return createServiceUnavailableResponse(
    'unavailable',
    'Network request failed and no cache available'
  );
}

async function findCachedResponse(request) {
  const cache = await caches.open(API_CACHE_NAME);
  return cache.match(request);
}

async function getCachedResponse(request) {
  const cachedResponse = await findCachedResponse(request);

  if (cachedResponse) {
    return cachedResponse;
  }

  // Return an explicit offline error when no cache entry is available.
  return new Response(
    JSON.stringify({
      error: 'offline',
      message: 'No cached data available',
    }),
    {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

globalThis.addEventListener('message', event => {
  // Reject messages that don't originate from a same-origin client. Service
  // workers in modern browsers only receive messages from their own scope,
  // but defending explicitly closes the gap if that ever changes.
  if (event.origin && event.origin !== globalThis.location.origin) {
    return;
  }

  const data = event.data;
  if (!data || typeof data !== 'object') {
    return;
  }

  if (data.type === 'LUNCHBUDDY_CONFIG_UPDATE') {
    event.waitUntil(storeConfig(data.payload));
  }
});

globalThis.addEventListener('periodicsync', event => {
  if (event.tag === PERIODIC_SYNC_TAG) {
    event.waitUntil(handleBudgetSync('periodic'));
  }
});

globalThis.addEventListener('sync', event => {
  if (event.tag === PERIODIC_SYNC_TAG) {
    event.waitUntil(handleBudgetSync('sync'));
  }
});

async function handleBudgetSync(trigger) {
  const config = (await loadConfig()) ?? defaultConfig();
  if (!config.apiKey || !config.preferences.notificationsEnabled) {
    return;
  }

  const now = new Date();
  const state = (await loadState()) ?? defaultState();

  if (!shouldRunNow(now, state.lastRunMs)) {
    return;
  }

  try {
    const monthRange = getCurrentMonthRange(now);
    const startIso = toIsoDate(monthRange.start);
    const endIso = toIsoDate(monthRange.end);
    const monthKey = startIso;
    const monthProgress = getMonthProgress(now, monthRange);

    const budgetsUrl = buildBudgetsUrl(config.apiBaseUrl, startIso, endIso);
    const categoriesUrl = buildCategoriesUrl(config.apiBaseUrl);
    const isOAuth = config.authMethod === 'oauth';
    // OAuth access tokens are short-lived, so the copy in config is stale.
    const token = isOAuth ? await getOAuthAccessToken() : config.apiKey;
    if (!token) {
      return;
    }

    const fetchBudgetData = bearer => {
      const headers = {
        Authorization: `Bearer ${bearer}`,
        Accept: 'application/json',
      };
      return Promise.all([
        fetch(budgetsUrl, { headers }),
        fetch(categoriesUrl, { headers }),
      ]);
    };

    let [summaryResponse, categoriesResponse] = await fetchBudgetData(token);
    if (
      isOAuth &&
      (isUnauthorizedResponse(summaryResponse) ||
        isUnauthorizedResponse(categoriesResponse))
    ) {
      const retryToken = await getOAuthAccessToken(token);
      if (retryToken) {
        [summaryResponse, categoriesResponse] =
          await fetchBudgetData(retryToken);
      }
    }

    if (!summaryResponse.ok || !categoriesResponse.ok) {
      await storeState({
        lastRunMs: now.getTime(),
        lastAlertSignature: state.lastAlertSignature,
      });
      return;
    }

    const summaryPayload = await summaryResponse.json();
    const categoriesPayload = await categoriesResponse.json();
    const categories = Array.isArray(categoriesPayload?.categories)
      ? categoriesPayload.categories
      : [];

    const summaries = mergeSummaryWithCategories(summaryPayload, categories);
    if (!Array.isArray(summaries)) {
      await storeState({
        lastRunMs: now.getTime(),
        lastAlertSignature: state.lastAlertSignature,
      });
      return;
    }

    const progress = summaries
      .filter(summary => !summary.exclude_from_budget && !summary.is_group)
      .map(summary => buildBudgetProgress(summary, monthKey, monthProgress));

    const alerts = enrichAlerts(
      filterAlerts(
        progress,
        config.preferences.hiddenCategoryIds,
        monthProgress
      ),
      monthProgress
    );
    if (alerts.length === 0) {
      await storeState({
        lastRunMs: now.getTime(),
        lastAlertSignature: null,
      });
      return;
    }

    const signature = buildSignature(alerts);
    if (signature === state.lastAlertSignature) {
      await storeState({
        lastRunMs: now.getTime(),
        lastAlertSignature: state.lastAlertSignature,
      });
      return;
    }

    if (await isAnyClientVisible()) {
      await storeState({
        lastRunMs: now.getTime(),
        lastAlertSignature: null,
      });
      return;
    }

    const payload = buildNotificationPayload(
      alerts,
      config.preferences.currency,
      monthProgress
    );
    await globalThis.registration.showNotification(payload.title, {
      body: payload.body,
      tag: 'lunch-buddy-budget-alerts',
      data: {
        generatedAt: now.toISOString(),
        trigger,
      },
    });

    await storeState({
      lastRunMs: now.getTime(),
      lastAlertSignature: signature,
    });
  } catch (error) {
    console.error('LunchBuddy Service Worker: background sync failed', error);
  }
}

const idbOAuthStore = {
  async load() {
    const db = await openDb();
    if (!db) {
      return null;
    }
    const value = await getValue(db, CONFIG_STORE, OAUTH_KEY);
    db.close();
    return value ?? null;
  },
  async save(record) {
    const db = await openDb();
    if (!db) {
      return;
    }
    await putValue(db, CONFIG_STORE, OAUTH_KEY, record);
    db.close();
  },
};

function withOAuthLock(task) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(OAUTH_REFRESH_LOCK, task) : task();
}

function isTokenFresh(record, now = Date.now()) {
  return record.expiresAt - ACCESS_TOKEN_EXPIRY_SKEW_MS > now;
}

/**
 * Returns an OAuth access token for background requests, refreshing it when
 * it has expired or the API rejected `rejectedToken`. Returns null when it
 * cannot be renewed; the page handles a revoked grant on its next refresh.
 */
async function getOAuthAccessToken(
  rejectedToken = null,
  store = idbOAuthStore
) {
  return withOAuthLock(async () => {
    const record = await store.load();
    if (!record || typeof record.accessToken !== 'string') {
      return null;
    }
    if (record.accessToken !== rejectedToken && isTokenFresh(record)) {
      return record.accessToken;
    }
    if (!record.refreshToken || !record.tokenEndpoint || !record.clientId) {
      return null;
    }

    const tokens = await requestTokenRefresh(record);
    if (!tokens) {
      return null;
    }

    // Sign-out or a new sign-in may have replaced the grant without the
    // lock while this refresh was in flight. Never restore or overwrite it.
    const latest = await store.load();
    if (latest?.refreshToken !== record.refreshToken) {
      return null;
    }

    // The old refresh token is now spent, so save before releasing the lock.
    const next = {
      ...record,
      ...tokens,
      refreshToken: tokens.refreshToken ?? record.refreshToken,
      updatedAt: Date.now(),
    };
    await store.save(next);
    return next.accessToken;
  });
}

async function requestTokenRefresh(record) {
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    OAUTH_REQUEST_TIMEOUT_MS
  );
  try {
    const response = await fetch(record.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: record.refreshToken,
        client_id: record.clientId,
      }).toString(),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn(
        'LunchBuddy Service Worker: OAuth refresh failed',
        response.status
      );
      return null;
    }

    const body = await response.json();
    const tokenType = (body?.token_type ?? 'bearer').toLowerCase();
    if (typeof body?.access_token !== 'string' || tokenType !== 'bearer') {
      return null;
    }

    const expiresIn = Number(body.expires_in);
    return {
      accessToken: body.access_token,
      refreshToken:
        typeof body.refresh_token === 'string' ? body.refresh_token : null,
      expiresAt:
        Number.isFinite(expiresIn) && expiresIn > 0
          ? Date.now() + expiresIn * 1000
          : Number.MAX_SAFE_INTEGER,
    };
  } catch (error) {
    console.warn('LunchBuddy Service Worker: OAuth refresh failed', error);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

function shouldRunNow(now, lastRunMs) {
  if (!lastRunMs) {
    return true;
  }

  const lastRun = new Date(lastRunMs);
  const hoursSince = (now.getTime() - lastRun.getTime()) / (1000 * 60 * 60);
  if (hoursSince >= 36) {
    return true;
  }

  const lastRunDateKey = dateKey(lastRun);
  const currentDateKey = dateKey(now);
  if (lastRunDateKey === currentDateKey) {
    return false;
  }

  return now.getHours() >= 8;
}

function dateKey(date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function buildBudgetsUrl(baseUrl, startIso, endIso) {
  let base = baseUrl || DEFAULT_API_BASE;
  while (base.endsWith('/')) {
    base = base.slice(0, -1);
  }
  return `${base}/summary?start_date=${startIso}&end_date=${endIso}&include_occurrences=true&include_exclude_from_budgets=true`;
}

function buildCategoriesUrl(baseUrl) {
  let base = baseUrl || DEFAULT_API_BASE;
  while (base.endsWith('/')) {
    base = base.slice(0, -1);
  }
  return `${base}/categories?format=flattened`;
}

async function isAnyClientVisible() {
  try {
    const clientList = await globalThis.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    return clientList.some(client => client.visibilityState === 'visible');
  } catch {
    return false;
  }
}

function buildBudgetProgress(summary, monthKey, monthProgress) {
  const budgetAmount =
    summary.occurrence?.budgeted ?? summary.totals?.budgeted ?? 0;
  const spent =
    (summary.totals?.other_activity ?? 0) +
    (summary.totals?.recurring_activity ?? 0);
  const budgetCurrency = summary.occurrence?.budgeted_currency ?? null;

  return {
    categoryId: summary.category_id,
    categoryName: summary.category_name,
    isIncome: !!summary.is_income,
    budgetAmount,
    budgetCurrency,
    spent,
    status: calculateStatus(
      spent,
      budgetAmount,
      monthProgress,
      !!summary.is_income
    ),
  };
}

function calculateStatus(spent, budget, monthProgress, isIncome) {
  if (!budget || budget <= 0) {
    return 'on-track';
  }

  const epsilon = 0.005;
  const normalizedProgress = Math.min(Math.max(monthProgress, 0), 1);

  if (isIncome) {
    const received = Math.max(0, Math.abs(spent));
    const receivedRatio = budget > 0 ? received / budget : 1;
    return receivedRatio + epsilon < normalizedProgress
      ? 'at-risk'
      : 'on-track';
  }

  const ratio = spent / budget;

  if (ratio > 1 + epsilon) {
    return 'over';
  }

  if (Math.abs(ratio - 1) <= epsilon) {
    return 'on-track';
  }

  if (ratio > normalizedProgress + epsilon) {
    return 'at-risk';
  }

  return 'on-track';
}

function mergeSummaryWithCategories(summaryResponse, categories) {
  const categoryMap = new Map();
  const groupNameMap = new Map();

  for (const category of categories ?? []) {
    categoryMap.set(category.id, category);
    if (category.is_group) {
      groupNameMap.set(category.id, category.name);
    }
  }

  const seen = new Set();
  const summaries = summaryResponse?.categories ?? [];
  const items = summaries.map(entry => {
    const metadata = categoryMap.get(entry.category_id);
    if (entry.category_id !== null) {
      seen.add(entry.category_id);
    }

    const occurrence = pickOccurrence(entry.occurrences);
    const groupId = metadata?.group_id ?? null;
    const categoryGroupName =
      groupId === null ? null : (groupNameMap.get(groupId) ?? null);

    return {
      category_id: entry.category_id,
      category_name: metadata?.name ?? 'Uncategorized',
      category_group_name: categoryGroupName,
      group_id: groupId,
      is_group: metadata?.is_group ?? false,
      is_income: metadata?.is_income ?? false,
      exclude_from_budget: metadata?.exclude_from_budget ?? false,
      exclude_from_totals: metadata?.exclude_from_totals ?? false,
      totals: entry.totals ?? emptyTotals(),
      occurrence,
      order: metadata?.order ?? null,
      archived: metadata?.archived ?? false,
    };
  });

  for (const category of categories ?? []) {
    if (seen.has(category.id)) {
      continue;
    }
    const groupId = category.group_id;
    const categoryGroupName =
      groupId === null ? null : (groupNameMap.get(groupId) ?? null);

    items.push({
      category_id: category.id,
      category_name: category.name,
      category_group_name: categoryGroupName,
      group_id: groupId,
      is_group: category.is_group,
      is_income: category.is_income,
      exclude_from_budget: category.exclude_from_budget,
      exclude_from_totals: category.exclude_from_totals,
      totals: emptyTotals(),
      occurrence: undefined,
      order: category.order ?? null,
      archived: category.archived,
    });
  }

  return items;
}

function pickOccurrence(occurrences) {
  if (!occurrences?.length) {
    return undefined;
  }
  return occurrences.find(item => item.current) ?? occurrences[0];
}

function emptyTotals() {
  return {
    other_activity: 0,
    recurring_activity: 0,
    budgeted: null,
    available: null,
    recurring_remaining: 0,
    recurring_expected: 0,
  };
}

// Income alerts only fire from the back half of the month onward — the first
// half is dominated by "salary hasn't arrived yet" false positives.
const INCOME_ALERT_MIN_PROGRESS = 0.5;
const AMOUNT_BUCKET_SIZE = 10;
const MAX_ITEMS_PER_SECTION = 4;

// Each section drives both the title summary and a body block, so its labels
// and ordering live together. `compareMagnitude` ranks the most urgent items
// first within the section (largest overage, smallest remaining, largest
// shortfall).
const ALERT_SECTIONS = [
  {
    type: 'over',
    titleLabel: 'over',
    heading: 'Over budget',
    suffix: 'over',
    compareMagnitude: (a, b) => b.magnitude - a.magnitude,
  },
  {
    type: 'at-risk',
    titleLabel: 'at risk',
    heading: 'At risk',
    suffix: 'left',
    compareMagnitude: (a, b) => a.magnitude - b.magnitude,
  },
  {
    type: 'income-behind',
    titleLabel: 'income behind',
    heading: 'Income behind',
    suffix: 'short',
    compareMagnitude: (a, b) => b.magnitude - a.magnitude,
  },
];

const HTML_ENTITY_MAP = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&#x27;': "'",
};

function decodeHtmlEntities(value) {
  if (value === null || value === undefined) return value;
  return String(value)
    .replaceAll(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(Number.parseInt(hex, 16));
      } catch {
        return '�';
      }
    })
    .replaceAll(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(Number.parseInt(dec, 10));
      } catch {
        return '�';
      }
    })
    .replaceAll(
      /&(?:amp|lt|gt|quot|apos|#39|#x27);/g,
      entity => HTML_ENTITY_MAP[entity] ?? entity
    );
}

function clampProgress(monthProgress) {
  return Math.min(Math.max(monthProgress ?? 0, 0), 1);
}

function filterAlerts(progress, hiddenCategoryIds, monthProgress) {
  const hidden = new Set(hiddenCategoryIds ?? []);
  const incomeAllowed = (monthProgress ?? 0) >= INCOME_ALERT_MIN_PROGRESS;
  return progress.filter(item => {
    if (hidden.has(item.categoryId)) return false;
    if (item.status !== 'over' && item.status !== 'at-risk') return false;
    if (item.isIncome) return incomeAllowed;
    return true;
  });
}

// Annotates each alert with a `displayType` and a `magnitude` (overage,
// remaining, or shortfall depending on type). Consumers treat magnitude as an
// opaque positive scalar — it drives sort order and signature bucketing.
function enrichAlerts(alerts, monthProgress) {
  const progress = clampProgress(monthProgress);
  return alerts.map(alert => {
    if (alert.isIncome) {
      const received = Math.max(0, Math.abs(alert.spent));
      const expected = alert.budgetAmount * progress;
      const shortfall = Math.max(0, expected - received);
      return { ...alert, displayType: 'income-behind', magnitude: shortfall };
    }
    if (alert.status === 'over') {
      const overage = Math.max(0, alert.spent - alert.budgetAmount);
      return { ...alert, displayType: 'over', magnitude: overage };
    }
    const remaining = Math.max(0, alert.budgetAmount - alert.spent);
    return { ...alert, displayType: 'at-risk', magnitude: remaining };
  });
}

function buildSignature(alerts) {
  return alerts
    .map(alert => {
      const bucket =
        Math.floor((alert.magnitude ?? 0) / AMOUNT_BUCKET_SIZE) *
        AMOUNT_BUCKET_SIZE;
      return `${alert.categoryId}:${alert.displayType}:${bucket}`;
    })
    .sort()
    .join('|');
}

function createCurrencyFormatter(preferredCurrency) {
  const code = (preferredCurrency || 'USD').toUpperCase();
  try {
    const formatter = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 0,
    });
    return value => formatter.format(value);
  } catch {
    return value => `$${String(Math.round(value))}`;
  }
}

function bucketAlertsByDisplayType(alerts) {
  const buckets = new Map();
  for (const alert of alerts) {
    const existing = buckets.get(alert.displayType);
    if (existing) {
      existing.push(alert);
    } else {
      buckets.set(alert.displayType, [alert]);
    }
  }
  return buckets;
}

function buildNotificationPayload(alerts, preferredCurrency, monthProgress) {
  const buckets = bucketAlertsByDisplayType(alerts);
  const formatAmount = createCurrencyFormatter(preferredCurrency);

  const progressLabel = Math.round(clampProgress(monthProgress) * 100);
  const lines = [`${String(progressLabel)}% through month`];
  const titleParts = [];

  for (const section of ALERT_SECTIONS) {
    const items = buckets.get(section.type);
    if (!items || items.length === 0) continue;

    titleParts.push(`${String(items.length)} ${section.titleLabel}`);
    items.sort(section.compareMagnitude);
    const visible = items.slice(0, MAX_ITEMS_PER_SECTION);
    const overflow = items.length - visible.length;

    lines.push('', `${section.heading}:`);
    for (const item of visible) {
      lines.push(
        `• ${decodeHtmlEntities(item.categoryName)}: ${formatAmount(item.magnitude)} ${section.suffix}`
      );
    }
    if (overflow > 0) {
      lines.push(`+ ${String(overflow)} more`);
    }
  }

  const summary = titleParts.join(', ');
  const title = summary ? `Budget alerts · ${summary}` : 'Budget alerts';
  return { title, body: lines.join('\n') };
}

function getCurrentMonthRange(today) {
  const start = new Date(today.getFullYear(), today.getMonth(), 1);
  const end = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);
  return { start, end };
}

function toIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getMonthProgress(today, range) {
  const elapsedDays = differenceInCalendarDays(today, range.start) + 1;
  const totalDays = differenceInCalendarDays(range.end, range.start) + 1;
  return Math.min(1, Math.max(0, elapsedDays / totalDays));
}

function differenceInCalendarDays(left, right) {
  const utcLeft = Date.UTC(left.getFullYear(), left.getMonth(), left.getDate());
  const utcRight = Date.UTC(
    right.getFullYear(),
    right.getMonth(),
    right.getDate()
  );
  return Math.floor((utcLeft - utcRight) / (1000 * 60 * 60 * 24));
}

async function openDb() {
  if (!globalThis.indexedDB) {
    return null;
  }

  return new Promise(resolve => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CONFIG_STORE)) {
        db.createObjectStore(CONFIG_STORE);
      }
      if (!db.objectStoreNames.contains(STATE_STORE)) {
        db.createObjectStore(STATE_STORE);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function storeConfig(config) {
  const nextConfig = config ?? defaultConfig();
  const db = await openDb();
  if (!db) {
    if (didConnectionChange(defaultConfig(), nextConfig)) {
      await clearApiCache();
    }
    return;
  }

  const previousConfig = await getValue(db, CONFIG_STORE, CONFIG_KEY);
  await putValue(db, CONFIG_STORE, CONFIG_KEY, nextConfig);
  db.close();

  if (didConnectionChange(previousConfig, nextConfig)) {
    await clearApiCache();
  }
}

async function storeState(state) {
  const db = await openDb();
  if (!db) {
    return;
  }

  await putValue(db, STATE_STORE, STATE_KEY, state ?? defaultState());
  db.close();
}

async function loadConfig() {
  const db = await openDb();
  if (!db) {
    return defaultConfig();
  }

  const value = await getValue(db, CONFIG_STORE, CONFIG_KEY);
  db.close();
  return value ?? defaultConfig();
}

async function loadState() {
  const db = await openDb();
  if (!db) {
    return defaultState();
  }

  const value = await getValue(db, STATE_STORE, STATE_KEY);
  db.close();
  return value ?? defaultState();
}

function putValue(db, storeName, key, value) {
  return new Promise(resolve => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

function getValue(db, storeName, key) {
  return new Promise(resolve => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(undefined);
  });
}

// OAuth access tokens rotate, so prefer the stable connection ID when present.
function connectionKey(config) {
  return config?.connectionId ?? config?.apiKey ?? null;
}

function didConnectionChange(previousConfig, nextConfig) {
  return connectionKey(previousConfig) !== connectionKey(nextConfig);
}

async function clearApiCache() {
  try {
    await caches.delete(API_CACHE_NAME);
  } catch (error) {
    console.warn(
      '[WARN] custom-service-worker: failed to clear API cache',
      error
    );
  }
}

globalThis.addEventListener('notificationclick', event => {
  event.waitUntil(
    (async () => {
      event.notification.close();
      const clients = await globalThis.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const visibleClient = clients.find(
        client => client.visibilityState === 'visible'
      );
      if (visibleClient && 'focus' in visibleClient) {
        return visibleClient.focus();
      }
      const firstClient = clients.find(client => 'focus' in client);
      if (firstClient) {
        return firstClient.focus();
      }
      return globalThis.clients.openWindow('/');
    })()
  );
});

// Expose selected APIs for test harnesses without changing production behavior.
globalThis.__LB_SW_API__ = {
  handleApiRequest,
  isApiRequest,
  handleAppShellRequest,
  isAppShellRequest,
  buildNotificationPayload,
  enrichAlerts,
  filterAlerts,
  buildSignature,
  getOAuthAccessToken,
  apiCacheName: API_CACHE_NAME,
  shellCacheName: SHELL_CACHE_NAME,
  appShellUrl: APP_SHELL_URL,
  offlineUrl: OFFLINE_URL,
};
