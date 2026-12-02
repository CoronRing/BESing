# Page Trad→Simp

**Script Identifier:** `trad-to-simp`  
**Current Version:** 1.0.0  
**Category:** Tools  
**Author:** BESing Team  
**License:** MIT (upstream OpenCC dictionary data licensed under Apache-2.0 by BYVoid/OpenCC)  
**Source Implementation:** [trad-to-simp.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/trad-to-simp/trad-to-simp.user.js)  
**Distribution Bundle:** [besing-manager.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/userscript/besing-manager.user.js) | [content.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/extension/content.js)

---

## 1. Summary

Page Trad→Simp converts Traditional Chinese web pages (Taiwan, Hong Kong, Macau, and standard Traditional) into Standard Simplified Chinese completely offline with zero remote calls. Unlike Chrome's built-in translator, which frequently misdetects Chinese language variants, requires remote translation servers, or stalls on dynamically loaded pages, Page Trad→Simp embeds a compact compiled OpenCC conversion table (~46.5 KB of dictionary data, ~72 KB total standalone script) directly inside the script so it runs reliably and instantaneously on both desktop and mobile browsers (iOS Safari via Stay, Android Edge, desktop Edge/Chrome).

---

## 2. Key Capabilities

| Feature | Description | Default |
| :--- | :--- | :--- |
| **100% Offline OpenCC Mapping** | Embeds 2,976 BMP character mappings, 256 non-BMP CJK Extension mappings (Planes 2 and 3), 499 phrase disambiguation and guard rules (including `著`/`乾`/`覆`/`藉`/`瞭` context rules), and 838 Taiwan/Hong Kong to Mainland vocabulary substitutions (`TWPhrasesRev` + `HKPhrasesRev` + `牠`/`妳`/`砲`). | Built-in |
| **Two Conversion Profiles** | Switch live between **Mainland Terms** (characters + disambiguation phrases + TW/HK vocabulary such as `軟體→软件`, `伺服器→服务器`, `滑鼠→鼠标`) and **Characters Only** (characters + disambiguation phrases only, keeping regional wording). | `Mainland Terms` |
| **Smart Detect Traditional** | Automatically identifies Traditional Chinese pages via `<html lang>` or character script ratio. Skips pure Simplified Chinese pages so global `ON` mode never alters words like `电子元件`, `使用者`, `停用`, or `著名`, while still converting individual Traditional Chinese blocks on mixed pages. | `ON` |
| **Convert Quotes (`「」→“”`)** | Converts Traditional corner brackets (`「」`/`『』`/`﹁﹂`/`﹃﹄`) into Mainland standard curly quotes (`“”`/`‘’`), automatically skipping text blocks that contain Japanese Hiragana or Katakana. | `ON` |
| **Dynamic Content Watcher** | Uses a debounced `MutationObserver` on `document.body` and `<title>` to convert newly streamed chapters (such as PageStream), SPA route changes, and dynamically loaded comments automatically. | `ON` |
| **Lossless Toggle & Restore** | Stores original text in a leak-free `WeakMap` so toggling **Show Original**, changing conversion profiles, or turning the script `OFF` restores the exact original Traditional text and document title without reloading the page. | Built-in |
| **Safe Exclusions** | Never modifies `<code>`, `<pre>`, `<input>`, `<textarea>`, `<select>`, `[contenteditable]`, `<script>`, `<style>`, `<svg>`, or BESing's own Shadow DOM interface. | Always on |

---

## 3. Architecture & Mobile Optimization

- **Zero Startup Cost When Idle**: Dictionary maps and first-character phrase lookup buckets are materialized lazily (`_ensureEngine()`) only when the script is active and encounters CJK text. Cold-start initialization takes ~5 ms and converts 50,000 characters in ~12 ms.
- **No Remote Calls or Strict CSP Conflicts**: All mappings live as inline UTF-8 strings inside the script with zero `fetch`, `GM_xmlhttpRequest`, `eval`, or WebAssembly usage, making it immune to `connect-src 'none'` and strict Content Security Policies on mobile Safari and desktop browsers.
- **Zero Memory Leaks on Long Reading Sessions**: Original text snapshots live exclusively in a `WeakMap<Text, Record>` rather than strong DOM node sets, so detached nodes from SPAs or long PageStream sessions are garbage-collected normally.
- **CJK Compatibility Normalization**: Strings containing Unicode CJK Compatibility Ideographs (`U+F900..U+FAFF`) are normalized with native `String.prototype.normalize('NFC')` prior to mapping, handling compatibility variants at zero extra bundle size.

---

## 4. Controls in BESing

Open the **Page Trad→Simp** detail panel from BESing's script list:

- **Status & Quick Actions**: Displays the live count of converted text blocks and characters (or whether the page was auto-skipped as Simplified/non-CJK), alongside **Show Original / Show Simplified** (temporary per-tab comparison toggle) and **Re-scan Page**.
- **Conversion Profile**: `Mainland Terms` or `Characters Only`.
- **Options**: Toggles for **Smart Detect Traditional**, **Convert Quotes (`「」→“”`)**, and **Watch Dynamic Content**.
- **Activation Scope**: Supports full BESing per-site control (`OFF`, `SITE OFF`, `SITE ONLY`, `ON`) and **Lock Settings to This Site**.

---

## 5. Standalone Userscript Usage

To install without the BESing manager:
1. Install [trad-to-simp.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/trad-to-simp/trad-to-simp.user.js) in Tampermonkey, Violentmonkey, or Stay.
2. When loaded standalone, it initializes automatically at `document-idle` with `Mainland Terms`, `Smart Detect Traditional`, `Convert Quotes`, and `Watch Dynamic Content` enabled.
