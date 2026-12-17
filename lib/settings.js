// Settings kept in chrome.storage.sync. content.js (a classic script) repeats the keys it reads.
export const PUBLIC_ENDPOINT = 'https://api.languagetool.org/v2/check';

export const DEFAULTS = {
  enabled: true,          // checking on or off everywhere
  disabledSites: [],      // hostnames where checking is off ("file" for local files)
  endpoint: PUBLIC_ENDPOINT,
  language: 'en-US',
  dictionary: [],         // words never marked, lower case
};

export const LANGUAGES = [
  ['en-US', 'English (US)'],
  ['en-GB', 'English (UK)'],
  ['en-CA', 'English (Canada)'],
  ['en-AU', 'English (Australia)'],
  ['en-NZ', 'English (New Zealand)'],
  ['en-ZA', 'English (South Africa)'],
];

// "localhost:8010", "http://host:8010/", ".../v2" all become ".../v2/check"
export function normalizeEndpoint(input) {
  let s = input.trim();
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  const url = new URL(s); // throws on nonsense
  let path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/v2/check')) path = path.endsWith('/v2') ? path + '/check' : path + '/v2/check';
  url.pathname = path;
  url.search = '';
  url.hash = '';
  return url.toString();
}

// the pattern chrome.permissions needs to reach a server (any port)
export function originPattern(endpoint) {
  const url = new URL(endpoint);
  return `${url.protocol}//${url.hostname}/*`;
}
