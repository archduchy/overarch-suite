# Licences of what is inside

| What | Where | Licence |
|---|---|---|
| `ws` 8.23.4, live connections | `node_modules/ws`, fetched by npm | MIT, © Einar Otto Stangvik, Arnout Kazemier and others |
| `pdfjs-dist` 6.5.438 (pdf.js), reads the PDFs somebody drops on a board | `app/page/pdf/`, taken unchanged out of the npm package (`legacy/build/pdf.min.mjs`, `pdf.worker.min.mjs`, `wasm/jbig2_nowasm_fallback.js`, `wasm/openjpeg_nowasm_fallback.js`; only the ending `.mjs` became `.js`) | Apache-2.0, © Mozilla Foundation and contributors; inside it parts of PDFium (JBIG2, BSD 3-Clause), OpenJPEG (BSD 2-Clause), qcms and core-js (MIT). The full texts lie beside it: `app/page/pdf/LICENSE*.txt` |
| English word list (Hunspell en_US 2020.12.07, made from SCOWL), for the red lines in the app's own window | `app/words/` | free to use, copy and pass on with its notices (SCOWL's own licence, similar to MIT and BSD); the full text lies beside it: `app/words/README_en_US.txt` |
| Lucide icons | `app/page/icons.js`, `app/page/icons-board.js` | ISC, © Lucide Contributors; a part comes from Feather, MIT, © Cole Bemis |

All of them allow use, changes and passing on, also for money, as long as the notice stays with it. The full texts: `node_modules/ws/LICENSE` and https://lucide.dev/license. The Lucide notice has to go along when the folder is given to somebody else; this page is that notice, with the texts below.

Needed on the PC, not inside the folder:

| What | For | Licence |
|---|---|---|
| Node.js | the host | MIT, with parts under other free licences |
| Python 3.10 | the app's own window only | PSF licence |
| Electron 45.7.0 (`D:\claude\overarch\shell\runtime`, shared by the owner's apps) | the app's own window only | MIT, with Chromium's own parts under BSD and others |
| Pillow | only to draw the icon file again | MIT-CMU |
| cloudflared | only for the Internet switch, not included | Apache 2.0 |

The look (`suite.css`, `suite.js`, `suitewin.py`, `suiteparts.py`, `spelling.py`, `winmotion.py`) is our own. No fonts, pictures or sounds from others are inside.

## ISC License (Lucide)
Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

## MIT License (the parts from Feather; `ws` uses the same text)
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
