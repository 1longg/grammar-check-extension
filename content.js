// Grammar Check (simple test build). Look: mockup C.
// Fields: <textarea>, <input type="text"> ("plain") and contenteditable ("rich", best effort).
// Marks are drawn in a separate overlay (shadow DOM); the page's own DOM is never touched
// except when the user applies a fix.
(() => {
  const { readEditable, locate, textRects, shiftMatches } = globalThis.GCTextMap;
  const DEBOUNCE_MS = 500;
  // red = spelling, amber = grammar, blue = style and everything else
  const TONES = { misspelling: 'red', typographical: 'red', grammar: 'amber', duplication: 'amber', inconsistency: 'amber' };
  const COPIED_STYLES = [
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch',
    'letterSpacing', 'wordSpacing', 'lineHeight', 'textTransform', 'textIndent', 'textAlign',
    'tabSize', 'direction', 'wordBreak',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  ];

  let field = null;     // the field being checked
  let kind = 'plain';   // 'plain' (textarea/input) or 'rich' (contenteditable)
  let lastText = '';    // field text the current matches are positioned against
  let matches = [];
  let markRects = [];   // rich only: screen rects of each match, for clicks and the bubble
  let timer = 0;
  let seq = 0;
  let openIndex = -1;
  let frame = 0;
  const ignoredWords = new Set(); // this page only
  let dictionary = new Set();     // saved words, lower case
  const storage = globalThis.chrome?.storage?.sync;
  // on/off from the popup. Nothing is checked until the settings are read, so a site that was
  // turned off never sends text, even for a field focused while the page loads.
  const SITE = location.hostname || (location.protocol === 'file:' ? 'file' : location.protocol);
  let activeHere = !storage;

  // ---------- overlay ----------
  const host = document.createElement('div');
  host.style.cssText =
    'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      .mirror { position: fixed; display: none; overflow: hidden; box-sizing: border-box; margin: 0;
        color: transparent; border-style: solid; border-color: transparent; pointer-events: none; }
      .marks { position: fixed; display: none; overflow: hidden; pointer-events: none; }
      /* highlighter marks (mockup C) */
      .err { border-radius: 2px; }
      .err.red { background: linear-gradient(transparent 60%, rgba(229, 72, 77, .26) 60%); }
      .err.amber { background: linear-gradient(transparent 60%, rgba(245, 158, 11, .30) 60%); }
      .err.blue { background: linear-gradient(transparent 60%, rgba(59, 130, 246, .24) 60%); }
      .err.red.active { background: rgba(229, 72, 77, .20); }
      .err.amber.active { background: rgba(245, 158, 11, .24); }
      .err.blue.active { background: rgba(59, 130, 246, .20); }

      /* suggestion bubble (mockup C) */
      .popup { --ax: 24px; position: fixed; pointer-events: auto; box-sizing: border-box; max-width: 360px;
        padding: 8px 8px 8px 14px; border-radius: 16px; background: #fff; color: #1d1d1f;
        font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; text-align: left;
        box-shadow: 0 10px 28px rgba(16, 24, 40, .16), 0 0 0 1px rgba(16, 24, 40, .06);
        transform-origin: var(--ax) top; animation: pop-in .14s ease-out; }
      .popup.above { transform-origin: var(--ax) bottom; }
      .popup[hidden] { display: none; }
      @keyframes pop-in { from { opacity: 0; transform: translateY(-3px) scale(.97); } }
      .popup.above { animation-name: pop-in-above; }
      @keyframes pop-in-above { from { opacity: 0; transform: translateY(3px) scale(.97); } }
      .popup::before { content: ""; position: absolute; left: var(--ax); top: -6px; width: 12px; height: 12px;
        margin-left: -6px; background: #fff; transform: rotate(45deg); box-shadow: -1px -1px 0 rgba(16, 24, 40, .06); }
      .popup.above::before { top: auto; bottom: -6px; box-shadow: 1px 1px 0 rgba(16, 24, 40, .06); }
      .row { position: relative; display: flex; align-items: center; gap: 8px; white-space: nowrap; }
      .from { max-width: 140px; overflow: hidden; text-overflow: ellipsis; font-size: 14px; color: #9aa0aa;
        text-decoration: line-through; text-decoration-color: rgba(229, 72, 77, .7); }
      .arrow { color: #c0c4cc; font-size: 14px; }
      .rep, .act { font: 600 14px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        padding: 7px 12px; border: 0; border-radius: 999px; background: #f1f3f6; color: #1d1d1f; cursor: pointer;
        max-width: 160px; overflow: hidden; text-overflow: ellipsis; transition: background .12s, transform .08s; }
      .rep:hover, .act:hover { background: #e4e7ec; }
      .rep:active, .act:active { transform: scale(.96); }
      .rep.main { background: #16a34a; color: #fff; }
      .rep.main:hover { background: #15803d; }
      .act { font-weight: 500; font-size: 13px; }
      .more { flex: none; width: 28px; height: 28px; display: grid; place-items: center; margin-left: 2px; padding: 0;
        border: 0; border-radius: 50%; background: none; color: #6b6f78; cursor: pointer; }
      .more:hover { background: #f1f3f6; color: #1d1d1f; }
      .hint { margin: 5px 28px 0 0; font-size: 12px; color: #8a8f99; }
      .hint.solo { margin-top: 0; font-size: 13px; color: #1d1d1f; }
    </style>
    <div class="mirror"><div class="inner"></div></div>
    <div class="marks"></div>
    <div class="popup" hidden></div>`;
  const mirror = root.querySelector('.mirror');
  const inner = root.querySelector('.inner');
  const marks = root.querySelector('.marks');
  const popup = root.querySelector('.popup');
  popup.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the field

  const resizeObserver = new ResizeObserver(() => requestLayout());
  const mutationObserver = new MutationObserver(() => {
    // the editor changed its DOM (typing, paste, a framework re-render): batch to one update per frame
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(onContentChange);
  });

  // ---------- which fields ----------
  function editingHost(el) {
    if (!(el instanceof HTMLElement) || !el.isContentEditable) return null;
    while (el.parentElement && el.parentElement.isContentEditable) el = el.parentElement;
    return el;
  }

  // returns [element, kind] or null
  function checkable(el) {
    let target = null;
    let k = 'plain';
    if (el instanceof HTMLTextAreaElement) target = el;
    else if (el instanceof HTMLInputElement) target = el.type === 'text' ? el : null;
    else if ((target = editingHost(el))) k = 'rich';
    if (!target || target.disabled || target.readOnly) return null;
    // spellcheck="false" is not a skip signal: many sites (Google Translate, chat boxes) set it only to hide
    // Chrome's own red squiggles. Size only rules out hidden or tiny fields; one-line auto-growing boxes stay in.
    if (target.offsetHeight < 16 || target.offsetWidth < 40) return null;
    return [target, k];
  }

  document.addEventListener('focusin', (e) => {
    if (!activeHere) return;
    const found = checkable(e.composedPath()[0]);
    if (found) attach(...found);
  }, true);

  function readText(f = field, k = kind) {
    return k === 'rich' ? readEditable(f).text : f.value;
  }

  function attach(el, k) {
    if (el === field) return;
    detach();
    field = el;
    kind = k;
    lastText = readText();
    matches = [];
    if (kind === 'rich') {
      mutationObserver.observe(el, { characterData: true, childList: true, subtree: true });
    } else {
      el.addEventListener('input', onContentChange);
    }
    el.addEventListener('click', onFieldClick);
    el.addEventListener('keydown', onKeyDown);
    resizeObserver.observe(el);
    if (!host.isConnected) document.documentElement.append(host);
    mirror.style.display = kind === 'plain' ? 'block' : 'none';
    marks.style.display = kind === 'rich' ? 'block' : 'none';
    render();
    if (lastText.trim()) schedule();
  }

  function detach() {
    if (!field) return;
    field.removeEventListener('input', onContentChange);
    field.removeEventListener('click', onFieldClick);
    field.removeEventListener('keydown', onKeyDown);
    mutationObserver.disconnect();
    resizeObserver.unobserve(field);
    cancelAnimationFrame(frame);
    hidePopup();
    field = null;
    matches = [];
    markRects = [];
    clearTimeout(timer);
    seq++;
    inner.textContent = '';
    marks.textContent = '';
    mirror.style.display = 'none';
    marks.style.display = 'none';
  }

  // ---------- checking ----------
  function onContentChange() {
    if (!field) return;
    if (!field.isConnected) return detach();
    const text = readText();
    if (text === lastText) return layout(); // DOM changed but not the words (e.g. a style change)
    matches = shiftMatches(matches, lastText, text);
    lastText = text;
    hidePopup();
    render();
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(check, DEBOUNCE_MS);
  }

  async function check() {
    const f = field;
    const k = kind;
    if (!f) return;
    const text = readText(f, k);
    const id = ++seq; // newer requests make older answers stale
    if (!text.trim()) {
      matches = [];
      render();
      return;
    }
    let res;
    try {
      // the background splits long text into chunks, caches them and keeps under the API limits
      res = await chrome.runtime.sendMessage({ type: 'check', text });
    } catch (err) {
      console.warn('[grammar-check] extension unavailable (reload the page?)', err);
      return;
    }
    if (id !== seq || f !== field || readText(f, k) !== text || res?.aborted) return;
    if (!res || res.error) {
      console.warn('[grammar-check]', res?.error || 'no response');
      return;
    }
    lastText = text;
    matches = res.matches.filter((m) => !isKnown(text.substr(m.offset, m.length)));
    hidePopup();
    render();
    if (res.retryIn) {
      // the free API's per-minute limit was reached: the rest of the text is checked when it frees up
      console.info('[grammar-check] API limit reached, checking the rest in', Math.round(res.retryIn / 1000), 's');
      clearTimeout(timer);
      timer = setTimeout(check, res.retryIn);
    }
  }

  // ---------- drawing ----------
  const tone = (m) => TONES[m.issueType] || 'blue';

  function render() {
    if (!field) return;
    if (kind === 'rich') return drawRich();
    // plain: a mirror div with the same text and styles; marked words are spans
    inner.textContent = '';
    const text = field.value;
    const frag = document.createDocumentFragment();
    let pos = 0;
    matches.forEach((m, i) => {
      if (m.offset < pos || m.offset + m.length > text.length) return;
      frag.append(text.slice(pos, m.offset));
      const span = el('span', 'err ' + tone(m) + (i === openIndex ? ' active' : ''), text.slice(m.offset, m.offset + m.length));
      span.dataset.i = String(i);
      frag.append(span);
      pos = m.offset + m.length;
    });
    frag.append(text.slice(pos) + ' '); // trailing space keeps a final empty line's height
    inner.append(frag);
    layoutPlain();
  }

  // rich: measure each match with Range.getClientRects() and draw boxes, clipped to the field
  function drawRich() {
    const box = field.getBoundingClientRect();
    Object.assign(marks.style, {
      left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px',
    });
    marks.textContent = '';
    markRects = [];
    const { text, segs } = readEditable(field);
    if (text !== lastText) return; // a change is on its way through onContentChange
    matches.forEach((m, i) => {
      const rects = textRects(segs, m.offset, m.offset + m.length);
      markRects[i] = rects;
      for (const r of rects) {
        const d = el('div', 'err ' + tone(m) + (i === openIndex ? ' active' : ''));
        Object.assign(d.style, {
          position: 'absolute',
          left: r.left - box.left + 'px', top: r.top - box.top + 'px',
          width: r.width + 'px', height: r.height + 'px',
        });
        marks.append(d);
      }
    });
  }

  function layout() {
    if (!field) return;
    if (!field.isConnected) return detach();
    if (kind === 'rich') drawRich();
    else layoutPlain();
  }

  function requestLayout() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => (kind === 'rich' ? onContentChange() : layout()));
  }

  function layoutPlain() {
    const rect = field.getBoundingClientRect();
    const cs = getComputedStyle(field);
    for (const p of COPIED_STYLES) mirror.style[p] = cs[p];
    Object.assign(mirror.style, {
      left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px',
    });
    // a vertical scrollbar narrows the textarea's text area
    const scrollbar = field.offsetWidth - field.clientWidth -
      parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    mirror.style.paddingRight = parseFloat(cs.paddingRight) + Math.max(0, scrollbar) + 'px';
    if (field instanceof HTMLInputElement) {
      // inputs keep one line and centre it vertically
      mirror.style.whiteSpace = 'pre';
      const contentHeight = field.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      mirror.style.lineHeight = contentHeight + 'px';
    } else {
      mirror.style.whiteSpace = 'pre-wrap';
      mirror.style.overflowWrap = 'break-word';
    }
    mirror.scrollTop = field.scrollTop;
    mirror.scrollLeft = field.scrollLeft;
  }

  window.addEventListener('scroll', () => { hidePopup(); layout(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => { hidePopup(); layout(); });

  // ---------- suggestion bubble ----------
  function onFieldClick(e) {
    let i = -1;
    if (kind === 'rich') {
      const pad = 2;
      i = markRects.findIndex((rects) => rects?.some((r) =>
        e.clientX >= r.left - pad && e.clientX <= r.right + pad &&
        e.clientY >= r.top - pad && e.clientY <= r.bottom + pad));
    } else {
      const caret = field.selectionStart;
      if (caret === field.selectionEnd) {
        i = matches.findIndex((m) => caret >= m.offset && caret <= m.offset + m.length);
      }
    }
    if (i < 0) return hidePopup();
    showPopup(i);
  }

  function onKeyDown(e) {
    if (e.key === 'Escape' && openIndex >= 0) {
      e.preventDefault();
      hidePopup();
    }
  }

  document.addEventListener('mousedown', (e) => {
    if (openIndex < 0) return;
    const path = e.composedPath();
    // the shadow root is closed, so the path stops at the host element
    if (path.includes(host) || path.includes(field)) return;
    hidePopup();
  }, true);

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  const DOTS_SVG = '<svg width="14" height="4" viewBox="0 0 14 4" fill="currentColor">' +
    '<circle cx="2" cy="2" r="1.6"/><circle cx="7" cy="2" r="1.6"/><circle cx="12" cy="2" r="1.6"/></svg>';

  // first line of the mark, where the bubble points
  function anchorRect(i) {
    if (kind === 'rich') return markRects[i]?.[0] || null;
    const span = inner.querySelector(`[data-i="${i}"]`);
    return span ? span.getClientRects()[0] || span.getBoundingClientRect() : null;
  }

  // Bubble: "wrong → [fix] [alt] ⋯" with the rule's message under it.
  function showPopup(i) {
    const m = matches[i];
    openIndex = i;
    render();
    const anchor = anchorRect(i);
    if (!anchor) return hidePopup();
    const word = lastText.substr(m.offset, m.length);

    const row = el('div', 'row');
    const more = el('button', 'more');
    more.title = 'More';
    more.innerHTML = DOTS_SVG;
    more.addEventListener('click', () => {
      const actions = [el('button', 'act', 'Ignore')];
      actions[0].addEventListener('click', () => ignoreMatch(i));
      if (m.issueType === 'misspelling') {
        const add = el('button', 'act', 'Add to dictionary');
        add.addEventListener('click', () => addToDictionary(i));
        actions.push(add);
      }
      row.replaceChildren(...actions);
      placePopup(anchor);
    });

    popup.replaceChildren(row);
    if (m.replacements.length) {
      row.append(el('span', 'from', word), el('span', 'arrow', '→'));
      m.replacements.forEach((rep, k) => {
        const b = el('button', k === 0 ? 'rep main' : 'rep', rep === '' ? 'remove' : rep);
        b.title = rep === '' ? 'Remove "' + word + '"' : rep;
        b.addEventListener('click', () => applyReplacement(i, rep));
        row.append(b);
      });
      row.append(more);
      popup.append(el('p', 'hint', m.message));
    } else {
      // nothing to swap in: the message itself is the content
      row.append(el('span', 'hint solo', m.message), more);
    }

    popup.hidden = false;
    placePopup(anchor);
  }

  function placePopup(r) {
    const pw = popup.offsetWidth;
    const ph = popup.offsetHeight;
    const left = Math.min(Math.max(8, r.left - 14), window.innerWidth - pw - 8);
    let top = r.bottom + 10;
    let above = false;
    if (top + ph > window.innerHeight - 8 && r.top - ph - 10 >= 8) {
      top = r.top - ph - 10;
      above = true;
    }
    const ax = Math.min(Math.max(r.left + Math.min(r.width / 2, 20) - left, 18), pw - 18);
    popup.classList.toggle('above', above);
    popup.style.setProperty('--ax', ax + 'px');
    popup.style.left = left + 'px';
    popup.style.top = top + 'px';
  }

  function hidePopup() {
    if (openIndex < 0) return;
    openIndex = -1;
    popup.hidden = true;
    render();
  }

  function applyReplacement(i, rep) {
    const m = matches[i];
    const f = field;
    hidePopup();
    f.focus();
    if (kind === 'rich') {
      const { segs } = readEditable(f);
      const start = locate(segs, m.offset, false);
      const end = locate(segs, m.offset + m.length, true);
      if (!start || !end) return;
      const range = document.createRange();
      range.setStart(...start);
      range.setEnd(...end);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      // execCommand goes through the editor's own input handling (undo, frameworks see it)
      const ok = rep === '' ? document.execCommand('delete') : document.execCommand('insertText', false, rep);
      if (!ok) console.warn('[grammar-check] this editor did not accept the change');
      return;
    }
    f.setSelectionRange(m.offset, m.offset + m.length);
    // execCommand keeps undo working and fires a real input event that frameworks see
    const ok = rep === '' ? document.execCommand('delete') : document.execCommand('insertText', false, rep);
    if (!ok) {
      f.setRangeText(rep, m.offset, m.offset + m.length, 'end');
      f.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  function ignoreMatch(i) {
    ignoredWords.add(lastText.substr(matches[i].offset, matches[i].length));
    dropKnown();
    field?.focus();
  }

  function addToDictionary(i) {
    dictionary.add(lastText.substr(matches[i].offset, matches[i].length).toLowerCase());
    storage?.set({ dictionary: [...dictionary] }).catch(() => {});
    dropKnown();
    field?.focus();
  }

  // ---------- personal dictionary (chrome.storage.sync) ----------
  function isKnown(word) {
    return ignoredWords.has(word) || dictionary.has(word.toLowerCase());
  }

  function dropKnown() {
    if (!field) return;
    hidePopup();
    matches = matches.filter((m) => !isKnown(lastText.substr(m.offset, m.length)));
    render();
  }

  // ---------- settings from the popup ----------
  const SETTING_DEFAULTS = { dictionary: [], enabled: true, disabledSites: [] };

  function deepActiveElement() {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }

  function applySettings(st) {
    dictionary = new Set(st.dictionary);
    activeHere = st.enabled && !st.disabledSites.includes(SITE);
    if (!activeHere) return detach();
    dropKnown();
    if (!field) {
      const found = checkable(deepActiveElement()); // a field focused before the settings arrived
      if (found) attach(...found);
    }
  }

  storage?.get(SETTING_DEFAULTS).then(applySettings).catch(() => {});
  globalThis.chrome?.storage?.onChanged?.addListener((changes, area) => {
    if (area !== 'sync') return;
    if (changes.dictionary || changes.enabled || changes.disabledSites) {
      storage.get(SETTING_DEFAULTS).then(applySettings).catch(() => {});
    }
    // a new language or server: check again
    if ((changes.language || changes.endpoint) && field) schedule();
  });
})();
