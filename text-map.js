// Text <-> position helpers shared by content.js. Pure functions where possible so they can be unit tested.
(() => {
  const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE',
    'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE',
    'SECTION', 'TABLE', 'TD', 'TH', 'TR', 'UL',
  ]);
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT']);

  // Flatten an editable element into plain text. Every text node becomes a segment
  // { node, start } so an offset in the text can be mapped back to a DOM position.
  // Block elements and <br> add a "\n" that belongs to no node, so paragraphs stay apart.
  function readEditable(root) {
    let text = '';
    const segs = [];
    const newline = () => { if (text && !text.endsWith('\n')) text += '\n'; };
    const walk = (parent) => {
      for (let n = parent.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === Node.TEXT_NODE) {
          if (n.data) {
            segs.push({ node: n, start: text.length });
            text += n.data;
          }
        } else if (n.nodeType === Node.ELEMENT_NODE) {
          if (SKIP_TAGS.has(n.tagName)) continue;
          if (n.tagName === 'BR') { text += '\n'; continue; }
          if (n.getAttribute('contenteditable') === 'false') continue; // mention chips, embeds
          const block = BLOCK_TAGS.has(n.tagName);
          if (block) newline();
          walk(n);
          if (block) newline();
        }
      }
    };
    walk(root);
    return { text, segs };
  }

  // Map a text offset to [textNode, offsetInNode]. A start position prefers the node that
  // begins there; an end position prefers the node that ends there.
  function locate(segs, offset, isEnd) {
    for (const s of segs) {
      const end = s.start + s.node.data.length;
      if (isEnd ? offset > s.start && offset <= end : offset >= s.start && offset < end) {
        return [s.node, offset - s.start];
      }
    }
    return null;
  }

  // Screen rects of text [start, end), measured per text node so element boxes never sneak in.
  function textRects(segs, start, end) {
    const out = [];
    for (const s of segs) {
      const a = Math.max(start, s.start);
      const b = Math.min(end, s.start + s.node.data.length);
      if (a >= b) continue;
      const range = document.createRange();
      range.setStart(s.node, a - s.start);
      range.setEnd(s.node, b - s.start);
      for (const r of range.getClientRects()) if (r.width > 0.5 && r.height > 0.5) out.push(r);
    }
    return out;
  }

  // After an edit, keep marks that the edit did not touch: drop the ones it overlaps,
  // move the ones after it by the length change.
  function shiftMatches(matches, oldText, newText) {
    const min = Math.min(oldText.length, newText.length);
    let start = 0;
    while (start < min && oldText[start] === newText[start]) start++;
    let tail = 0;
    while (tail < min - start &&
      oldText[oldText.length - 1 - tail] === newText[newText.length - 1 - tail]) tail++;
    const oldEnd = oldText.length - tail;
    const delta = newText.length - oldText.length;
    return matches
      .filter((m) => m.offset + m.length < start || m.offset > oldEnd)
      .map((m) => (m.offset > oldEnd ? { ...m, offset: m.offset + delta } : m));
  }

  globalThis.GCTextMap = { readEditable, locate, textRects, shiftMatches };
})();
