// Dev only (not packaged): a tiny stand-in for the chrome.* APIs so the popup and the content script can run
// in a normal tab with the background module loaded on the same page. Storage lives in memory.
(() => {
  const listeners = { message: [], changed: [] };
  const makeArea = (areaName) => {
    const data = {};
    return {
      async get(keys) {
        if (keys == null) return { ...data };
        if (typeof keys === 'string') return keys in data ? { [keys]: data[keys] } : {};
        if (Array.isArray(keys)) return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]));
        return Object.fromEntries(Object.entries(keys).map(([k, d]) => [k, k in data ? data[k] : d]));
      },
      async set(obj) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) {
          changes[k] = { oldValue: data[k], newValue: structuredClone(v) };
          data[k] = structuredClone(v);
        }
        listeners.changed.forEach((fn) => fn(changes, areaName));
      },
      async remove(keys) {
        for (const k of [].concat(keys)) delete data[k];
      },
    };
  };
  window.chrome = {
    storage: {
      sync: makeArea('sync'),
      local: makeArea('local'),
      onChanged: { addListener: (fn) => listeners.changed.push(fn) },
    },
    runtime: {
      onMessage: { addListener: (fn) => listeners.message.push(fn) },
      sendMessage: (msg) => new Promise((resolve) => {
        const sender = { tab: { id: 1 }, frameId: 0 };
        for (const fn of listeners.message) if (fn(msg, sender, resolve) === true) return;
        resolve(undefined);
      }),
    },
    tabs: { query: async () => [{ url: window.__shimTabUrl || 'https://translate.google.com/' }] },
    permissions: {
      request: async () => true,
      onAdded: { addListener: () => {} },
    },
  };
})();
