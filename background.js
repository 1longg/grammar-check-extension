// The only place that talks to the LanguageTool API.
// - settings: endpoint and language from chrome.storage.sync
// - long text is checked in chunks (lib/chunk.js); each chunk's result is cached
// - on the public API, requests stay under its free limits (20 requests and 75 KB per minute)
// - a newer check from the same tab cancels the older one
import { splitIntoChunks } from './lib/chunk.js';
import { PUBLIC_ENDPOINT, DEFAULTS, originPattern } from './lib/settings.js';

const MAX_TOTAL = 50_000;     // characters checked per field; the rest is left alone
const WINDOW_MS = 60_000;
const MAX_REQUESTS = 18;      // public limit is 20 per minute; keep a little headroom
const MAX_BYTES = 70_000;     // public limit is 75 KB per minute
const LONGEST_WAIT_MS = 8_000; // wait this long for a free slot, otherwise tell the page when to retry
const CACHE_SIZE = 300;

let settings = { endpoint: DEFAULTS.endpoint, language: DEFAULTS.language };
const ready = chrome.storage.sync.get({ endpoint: DEFAULTS.endpoint, language: DEFAULTS.language })
  .then((s) => { settings = s; });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  if (changes.endpoint) settings.endpoint = changes.endpoint.newValue || PUBLIC_ENDPOINT;
  if (changes.language) settings.language = changes.language.newValue || DEFAULTS.language;
});

// The popup may close while Chrome asks for a server permission; finish saving that server here.
chrome.permissions.onAdded.addListener(async ({ origins = [] }) => {
  const { pendingEndpoint } = await chrome.storage.local.get('pendingEndpoint');
  if (pendingEndpoint && origins.includes(originPattern(pendingEndpoint))) {
    await chrome.storage.sync.set({ endpoint: pendingEndpoint });
  }
  await chrome.storage.local.remove('pendingEndpoint');
});

// ---------- cache (least recently used first out) ----------
const cache = new Map();
function cacheGet(key) {
  const v = cache.get(key);
  if (v) { cache.delete(key); cache.set(key, v); }
  return v;
}
function cachePut(key, v) {
  cache.set(key, v);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
}

// ---------- rate limit (public API only) ----------
class RateLimited extends Error {
  constructor(retryIn) { super('rate limited'); this.retryIn = Math.ceil(retryIn); }
}
const sent = [];       // { t, bytes } of requests in the last minute
let pausedUntil = 0;   // set when the server answers 429

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const id = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(id); reject(signal.reason); }, { once: true });
});

async function waitForSlot(bytes, signal, endpoint) {
  if (endpoint !== PUBLIC_ENDPOINT) return; // your own server, your own limits
  for (;;) {
    signal.throwIfAborted();
    const now = Date.now();
    while (sent.length && sent[0].t <= now - WINDOW_MS) sent.shift();
    const used = sent.reduce((n, r) => n + r.bytes, 0);
    let wait = 0;
    if (pausedUntil > now) wait = pausedUntil - now;
    else if (sent.length >= MAX_REQUESTS || used + bytes > MAX_BYTES) wait = sent[0].t + WINDOW_MS - now + 50;
    if (!wait) { sent.push({ t: now, bytes }); return; }
    if (wait > LONGEST_WAIT_MS) throw new RateLimited(wait);
    await sleep(wait, signal);
  }
}

// ---------- API ----------
async function callApi(text, signal, endpoint = settings.endpoint, language = settings.language) {
  await waitForSlot(new TextEncoder().encode(text).length, signal, endpoint);
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ text, language }),
    signal,
  });
  if (res.status === 429) {
    const after = Number(res.headers.get('Retry-After'));
    pausedUntil = Date.now() + (after > 0 ? after * 1000 : WINDOW_MS);
    throw new RateLimited(pausedUntil - Date.now());
  }
  if (!res.ok) throw new Error('HTTP ' + res.status + ' from ' + new URL(endpoint).host);
  const data = await res.json();
  return data.matches.map((m) => ({
    offset: m.offset,
    length: m.length,
    message: m.message,
    replacements: m.replacements.slice(0, 3).map((r) => r.value),
    issueType: m.rule?.issueType || 'uncategorized',
  }));
}

async function checkText(text, signal) {
  await ready;
  const { endpoint, language } = settings;
  const matches = [];
  for (const chunk of splitIntoChunks(text.slice(0, MAX_TOTAL))) {
    if (!chunk.text.trim()) continue;
    const key = endpoint + '\n' + language + '\n' + chunk.text;
    let found = cacheGet(key);
    if (!found) {
      try {
        found = await callApi(chunk.text, signal, endpoint, language);
      } catch (err) {
        // keep what was checked so far; the page retries the rest (cached chunks are free)
        if (err instanceof RateLimited) return { matches, retryIn: err.retryIn, partial: true };
        throw err;
      }
      cachePut(key, found);
    }
    for (const m of found) matches.push({ ...m, offset: m.offset + chunk.offset });
  }
  return { matches };
}

// ---------- messages ----------
const inflight = new Map(); // "tabId:frameId" -> AbortController

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'check') {
    const key = (sender.tab?.id ?? 'x') + ':' + (sender.frameId ?? 0);
    inflight.get(key)?.abort();
    const ctrl = new AbortController();
    inflight.set(key, ctrl);
    checkText(msg.text, ctrl.signal)
      .then(sendResponse)
      .catch((err) => sendResponse(ctrl.signal.aborted ? { aborted: true } : { error: String(err.message || err) }))
      .finally(() => { if (inflight.get(key) === ctrl) inflight.delete(key); });
    return true;
  }

  if (msg?.type === 'ping') {
    // used by the popup to test a server before or after saving it
    const endpoint = msg.endpoint || settings.endpoint;
    callApi('This is a test.', new AbortController().signal, endpoint)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({
        error: err instanceof RateLimited ? 'Too many checks right now, try again in a minute'
          : err instanceof TypeError ? `Can't reach ${new URL(endpoint).host}. Is the server running?`
            : String(err.message || err),
      }));
    return true;
  }
});
