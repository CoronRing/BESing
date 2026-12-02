# Page Color & Brightness Customizer

**Script Identifier:** `color-change`  
**Current Version:** 1.5.0  
**Category:** Visual  
**Author:** BESing Team  
**License:** MIT  
**Source Implementation:** [color-change.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/color-change/color-change.user.js)  
**Distribution Bundle:** [besing-manager.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/userscript/besing-manager.user.js) | [content.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/extension/content.js)

---

## 1. Summary

Page Color customizes website backgrounds, text colors, brightness, and amber warmth for visual comfort during extended reading sessions. Background presets and custom colors are applied as a true CSS background stylesheet behind page content (using CSP-safe `adoptedStyleSheets` with `<style>` fallback), so light text on black or dark backgrounds renders at full contrast and embedded images stay true to their original colors.

---

## 2. Key Capabilities

| Feature | Description | Range / Values |
| :--- | :--- | :--- |
| **Built-in & Custom Profiles** | One-tap profile presets combining background color, text color, brightness, and warmth, plus custom saved profiles. | Built-in `EYE` (`#cce8cf` + `#0f172a`) and `NIGHT` (`#222428` + `#e5e7eb`), plus custom profiles |
| **True CSS Background Presets** | Applies background colors behind page content by styling `html`/`body` and clearing opaque inner container backgrounds while keeping sticky headers/dialogs opaque and media/inputs untouched. | Original, Eye Green (`#cce8cf`), Old Paper (`#f4ecd8`), Dark (`#18181b`), Sepia (`#eee4cd`), Cool Mint (`#e0f2fe`), or any custom hex color |
| **High-Contrast Text Colors** | Independently overrides page text colors via CSP-safe stylesheet rules without touching form controls or BESing's UI. | Original, White, Black, Charcoal, Gray, Cream, or any custom hex color |
| **Brightness Toggle & Slider** | Independent on/off brightness overlay that lightens or dims the viewport on demand. | `-100%` (Light, `screen`) to `+100%` (Dark, `normal`), hidden (`display: none`) when off |
| **Warmth Toggle & Slider** | Independent warm amber blue-light filter (`mix-blend-mode: multiply`). | `0%` to `100%`, hidden (`display: none`) when off |
| **Clean Restoration** | Removing the stylesheets and overlays on `destroy()` or switching to `Original` restores the site's exact native styling. | Automatic on `destroy()` or reset |

---

## 3. Architecture & Layer Stacking

- **Background Layer (`_bgSheet` / `#besing-bg-color-style`)**: Applied directly to `html` and `body` behind all page content, clearing inner container backgrounds to `transparent` so `body`'s background shows cleanly behind text while preserving `<img>`, `<video>`, `<canvas>`, `<svg>`, `<input>`, `<textarea>`, `<select>`, `<button>`, and BESing's Shadow DOM. Sticky/modal elements (`header`, `nav`, `dialog`, `[role="dialog"]`, `[role="menu"]`) receive the solid background color so scrolling content does not bleed through.
- **Text Color Layer (`_textColorSheet` / `#besing-text-color-style`)**: Sets `color` directly on `body` and text/reading elements, always painting on top of the background at full contrast.
- **Optional Overlays (`display: none` when disabled)**:
  - `#besing-bg-brightness-overlay` (`z-index: 2147483630`, active only when Brightness is toggled ON and non-zero).
  - `#besing-warmth-overlay` (`z-index: 2147483635`, active only when Warmth is toggled ON and non-zero).
- **BESing Widget & Manager**: `z-index: 2147483647` inside Shadow DOM (always unaffected).

---

## 4. Standalone Userscript Usage

To run standalone without the BESing manager:
1. Install [color-change.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/color-change/color-change.user.js) in Tampermonkey, Violentmonkey, or Stay.
2. Customize defaults by calling `ColorChange.init({ preset: 'custom', customColor: '#000000', textColor: 'white' })`.
