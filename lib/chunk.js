// Split long text into chunks the API accepts, keeping each chunk's offset in the original text.
// Paragraphs stay whole when they fit; a long paragraph is cut at sentence ends, then at spaces.
// Consecutive pieces are packed together up to `max`, so short texts still cost one request.

export const CHUNK_MAX = 3000;

export function splitIntoChunks(text, max = CHUNK_MAX) {
  const pieces = [];
  let i = 0;
  while (i < text.length) {
    const nl = text.indexOf('\n', i);
    const end = nl === -1 ? text.length : nl + 1; // the newline stays with its paragraph
    const para = { offset: i, text: text.slice(i, end) };
    if (para.text.length <= max) pieces.push(para);
    else pieces.push(...splitLong(para, max));
    i = end;
  }

  const chunks = [];
  let cur = null;
  for (const p of pieces) {
    if (cur && cur.text.length + p.text.length <= max) cur.text += p.text;
    else {
      if (cur) chunks.push(cur);
      cur = { offset: p.offset, text: p.text };
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

const SENTENCE_END = /[.!?]+["'”’)\]]*\s+/g;

function splitLong(piece, max) {
  const out = [];
  const t = piece.text;
  let start = 0;
  while (t.length - start > max) {
    const win = t.slice(start, start + max);
    let cut = 0;
    SENTENCE_END.lastIndex = 0;
    for (let m; (m = SENTENCE_END.exec(win));) cut = m.index + m[0].length;
    if (cut <= 0) {
      const space = win.search(/\s\S*$/); // last space in the window
      cut = space > 0 ? space + 1 : max;
    }
    out.push({ offset: piece.offset + start, text: t.slice(start, start + cut) });
    start += cut;
  }
  out.push({ offset: piece.offset + start, text: t.slice(start) });
  return out;
}
