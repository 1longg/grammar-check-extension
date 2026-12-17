# Grammar Check (simple test build)

A tiny Chrome extension (Manifest V3, plain JavaScript, no build step) that marks English
spelling and grammar errors in `<textarea>`, `<input type="text">` and contenteditable editors (best effort)
using the LanguageTool API.
Click an underlined word to see suggestions, apply one, or ignore it.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick this `grammar-extension` folder.
3. To use `test.html` from disk, open the extension's **Details** and turn on **Allow access to file URLs**.
   Or serve the folder: `python3 -m http.server 8000` and open http://localhost:8000/test.html.

## Settings (toolbar button)

- On/off everywhere, and on/off for the current site. A site that is off never sends text.
- Language: English (US, UK, Canada, Australia, New Zealand, South Africa).
- Server: the public LanguageTool API, or your own. Chrome asks for permission to reach your server.
- Dictionary: every word you added, with a button to remove it.

## Self-hosted LanguageTool

```bash
docker run -d --name languagetool -p 8010:8010 erikvl87/languagetool
```

Then open the extension's popup, pick **My server**, type `localhost:8010` and press **Save**.
The popup tests the server and says whether it answered.

## Limits and long text

- Text is checked in chunks of up to 3,000 characters, split at paragraphs, then sentences.
  Up to 50,000 characters per field are checked.
- Each chunk's result is cached, so editing one paragraph only re-checks that paragraph.
- On the public API the extension stays under 18 requests and 70 KB per minute (its limits are 20 and 75 KB).
  When the limit is reached, or the server answers 429, it waits and checks the rest automatically.
- A new check from the same tab cancels the one still running.

## What this build does

- Checks the focused textarea/input 500 ms after you stop typing (and once on focus).
- Skips password fields and disabled, read-only, hidden or tiny fields (under 16×40 px).
  `spellcheck="false"` is ignored on purpose: sites set it to hide Chrome's own squiggles.
- All API calls go through the background service worker (`background.js`).
- Underlines are drawn in a shadow DOM overlay; the page's own field is never modified except when you apply a fix.
- Errors are marked like a highlighter: red = spelling, amber = grammar, blue = style and other hints.
- Click a mark for a small bubble: `wrong → [fix] [alt]`, the rule's message under it, and ⋯ for Ignore / Add to dictionary.
- Add to dictionary saves the word in `chrome.storage.sync`; Ignore lasts until the page reloads.
- Apply uses `execCommand('insertText')` (keeps undo), falling back to `setRangeText` + an `input` event.
- Contenteditable: text is read from the text nodes (`text-map.js`), marks are measured with `Range.getClientRects()`,
  changes are picked up with a MutationObserver, and fixes go through `execCommand` on a selection.
  A fix on a word split across tags takes the style of its first part.

## Not in this build yet

Unit tests, PRIVACY.md, an icon.

## Files

`manifest.json`, `background.js` (API, cache, limits), `content.js` + `text-map.js` (fields, marks, bubble),
`popup.*` (settings), `lib/` (chunking and settings shared by the background and the popup).
`dev/` holds a stand-in for the `chrome` APIs to run the popup and `test.html` in a normal tab; it is not packaged.

## Privacy

Text from the field you focus or type in is sent to the server chosen in the popup
(by default `https://api.languagetool.org/v2/check`), only on sites where checking is on.
The extension stores only the words you add to the dictionary (in Chrome sync storage); it never stores your text.

License: MIT
