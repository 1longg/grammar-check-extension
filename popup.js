import { DEFAULTS, LANGUAGES, PUBLIC_ENDPOINT, normalizeEndpoint, originPattern } from './lib/settings.js';

const $ = (id) => document.getElementById(id);
const store = chrome.storage.sync;
let s = await store.get(DEFAULTS);

// the site of the tab the popup was opened on (activeTab lets us read its URL)
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
let site = null;
try {
  const url = new URL(tab?.url || '');
  if (url.protocol === 'http:' || url.protocol === 'https:') site = url.hostname;
  else if (url.protocol === 'file:') site = 'file';
} catch { /* chrome:// pages and the like */ }

// ---------- on / off ----------
$('enabled').addEventListener('change', (e) => store.set({ enabled: e.target.checked }));
$('site').addEventListener('change', (e) => {
  const off = new Set(s.disabledSites);
  if (e.target.checked) off.delete(site); else off.add(site);
  store.set({ disabledSites: [...off] });
});

function renderSwitches() {
  const siteOn = site && !s.disabledSites.includes(site);
  $('enabled').checked = s.enabled;
  $('host').textContent = site === 'file' ? 'Local files' : site || 'This page';
  $('site').checked = !!siteOn;
  $('site').disabled = !s.enabled || !site;
  const status = $('site-status');
  status.className = 'status';
  if (!site) status.textContent = 'Chrome does not allow checking here';
  else if (!s.enabled) status.textContent = 'Paused everywhere';
  else if (!siteOn) status.textContent = 'Off on this site';
  else { status.textContent = 'Checking text fields'; status.classList.add('on'); }
}

// ---------- language ----------
for (const [code, name] of LANGUAGES) $('language').append(new Option(name, code));
$('language').addEventListener('change', (e) => store.set({ language: e.target.value }));

// ---------- server ----------
const isPublic = () => s.endpoint === PUBLIC_ENDPOINT;
let showCustom = !isPublic();

function renderServer() {
  $('srv-public').setAttribute('aria-checked', String(!showCustom));
  $('srv-custom').setAttribute('aria-checked', String(showCustom));
  $('custom').hidden = !showCustom;
  if (showCustom && !isPublic() && document.activeElement !== $('endpoint')) $('endpoint').value = s.endpoint;
}

function note(text, kind) {
  const n = $('server-status');
  n.hidden = !text;
  n.textContent = text || '';
  n.className = 'note' + (kind ? ' ' + kind : '');
}

async function test(endpoint) {
  note('Connecting…');
  const res = await chrome.runtime.sendMessage({ type: 'ping', endpoint });
  if (res?.ok) note('Connected to ' + new URL(endpoint).host, 'ok');
  else note(res?.error || 'No answer from the server', 'err');
}

$('srv-public').addEventListener('click', async () => {
  showCustom = false;
  note('');
  renderServer();
  if (!isPublic()) await store.set({ endpoint: PUBLIC_ENDPOINT });
});

$('srv-custom').addEventListener('click', () => {
  showCustom = true;
  renderServer();
  $('endpoint').focus();
});

$('endpoint').addEventListener('input', () => { $('endpoint').classList.remove('invalid'); note(''); });

$('custom').addEventListener('submit', async (e) => {
  e.preventDefault();
  let endpoint;
  try {
    endpoint = normalizeEndpoint($('endpoint').value);
  } catch {
    $('endpoint').classList.add('invalid');
    note('Enter the server address, e.g. http://localhost:8010', 'err');
    return;
  }
  // ask first, while the click still counts as a user gesture. Chrome's prompt can close the popup,
  // so the background also saves the server when the permission arrives (pendingEndpoint).
  const asking = chrome.permissions.request({ origins: [originPattern(endpoint)] });
  chrome.storage.local.set({ pendingEndpoint: endpoint });
  const granted = await asking;
  if (!granted) {
    note('Chrome needs your permission to reach this server', 'err');
    return;
  }
  $('endpoint').value = endpoint;
  await store.set({ endpoint });
  chrome.storage.local.remove('pendingEndpoint');
  await test(endpoint);
});

// ---------- dictionary ----------
const X_SVG = '<svg width="8" height="8" viewBox="0 0 10 10" aria-hidden="true"><path d="M1 1l8 8M9 1L1 9" ' +
  'stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

function renderDictionary() {
  const words = [...s.dictionary].sort((a, b) => a.localeCompare(b));
  $('dict-count').textContent = words.length ? String(words.length) : '';
  const box = $('dict');
  box.replaceChildren();
  if (!words.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Words you add from a suggestion appear here.';
    box.append(p);
    return;
  }
  for (const w of words) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    const label = document.createElement('span');
    label.textContent = w;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.title = 'Remove ' + w;
    remove.setAttribute('aria-label', 'Remove ' + w);
    remove.innerHTML = X_SVG;
    remove.addEventListener('click', () => store.set({ dictionary: s.dictionary.filter((d) => d !== w) }));
    chip.append(label, remove);
    box.append(chip);
  }
}

// ---------- keep in step with storage ----------
function render() {
  renderSwitches();
  $('language').value = s.language;
  renderServer();
  renderDictionary();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  for (const [k, { newValue }] of Object.entries(changes)) s[k] = newValue ?? DEFAULTS[k];
  render();
});

render();
