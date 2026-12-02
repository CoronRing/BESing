# BESing: Browser Extension Script Hub & Manager

Welcome to **BESing** (**B**rowser **E**xtension **S**cript), a unified framework and script manager engineered for **Greasy Fork userscripts** and native **Chrome/Chromium Browser Extensions (Manifest V3)**.

BESing combines an edge-folding desktop pet widget, an anchored non-blocking speech bubble manager, and a curated suite of modular productivity, visual comfort, accessibility, and security tools.

---

## 1. Feature Scripts Documentation

Each bundled script provides specialized browser enhancements and includes its own dedicated documentation page detailing capabilities, technical architecture, and standalone usage:

| Script Name | Category | Version | Summary | Documentation | Source Code |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Ad Cleaner & Element Zapper** | Privacy | 2.1.0 | Aggressive cleaner with a 0 to 4 level (default 3.4) that hides popups, floating bars, ads and everything around the main content, plus a tap-to-hide Element Zapper (`Alt + Z`). | [ad-cleaner.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/ad-cleaner.md) | [ad-cleaner.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/ad-cleaner/ad-cleaner.user.js) |
| **Page Color & Brightness** | Visual | 1.5.0 | True CSS background profiles (EYE, NIGHT, custom), high-contrast text colors, and optional brightness/warmth filters. | [color-change.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/color-change.md) | [color-change.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/color-change/color-change.user.js) |
| **Text Size Enhancer** | Accessibility | 1.1.0 | Scales page text (125%, 150%, 200%+) with smart paragraph unlock & text-only mode for novel/article reading. | [text-size-control.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/text-size-control.md) | [text-size-control.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/text-size-control/text-size-control.user.js) |
| **Force Allow Copy & Paste** | Tools | 1.0.0 | Unlocks restricted text selection, copy, cut, paste, and right-click context menus via capture-phase interceptors. | [force-copy.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/force-copy.md) | [force-copy.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/force-copy/force-copy.user.js) |
| **Reading Assistant** | Productivity | 1.0.0 | Tallies body word count, estimates reading duration, and provides a floating heading outline navigation drawer. | [reading-assistant.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/reading-assistant.md) | [reading-assistant.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/reading-assistant/reading-assistant.user.js) |
| **Night Comfort Dimmer** | Accessibility | 1.0.0 | Hardware-accelerated contrast-preserving dark backdrop filter for late-night viewing comfort. | [dark-dimmer.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/dark-dimmer.md) | [dark-dimmer.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/dark-dimmer/dark-dimmer.user.js) |
| **Markdown Link Copier** | Tools | 1.0.0 | Global shortcut `Alt + C` captures page title and URL formatted as `[Title](URL)` with confirmation toast. | [quick-copy.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/quick-copy.md) | [quick-copy.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/quick-copy/quick-copy.user.js) |
| **Prevent Redirect** | Security | 1.7.0 | Blocks unwanted automatic navigation, popup spam, and tab hijacking, including redirects scheduled before a late userscript injection. Optional strict protection blocks page scripts or rebuilds a page that loaded before BESing. | [prevent-redirect.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/prevent-redirect.md) | [prevent-redirect.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/prevent-redirect/prevent-redirect.user.js) |
| **PageStream** | Productivity | 1.5.0 | Continuous page streaming via smart pagination detection, history tracking, and HTTP 429 flood protection. | [pagestream.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/pagestream.md) | [pagestream.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/pagestream/pagestream.user.js) |
| **Page Trad→Simp** | Tools | 1.0.0 | Offline Traditional Chinese to Standard Simplified Chinese converter with OpenCC character, phrase, and Taiwan/HK term mappings and zero remote calls. | [trad-to-simp.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/trad-to-simp.md) | [trad-to-simp.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/trad-to-simp/trad-to-simp.user.js) |
| **Rest Reminder** | Productivity | 1.2.0 | Repeating eye & body rest reminders displayed as an anchored pet chat bubble with Repeat and Off controls. | [rest-reminder.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/scripts/rest-reminder.md) | [rest-reminder.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/rest-reminder/rest-reminder.user.js) |

---

## 2. Core Architecture Highlights

### Dual-Channel Distribution
BESing provides two distinct installation channels depending on your update preferences:
1. **BESing Stable (`besing-stable.user.js`):** A lightweight dynamic bootstrapper (~13 KB) that automatically fetches and caches the latest mega-bundle in the background from GitHub releases, Greasy Fork, or jsDelivr CDNs with failover. Updates apply silently and seamlessly without requiring manual userscript reinstallations.
2. **BESing Packed (`besing-manager.user.js`):** A monolithic offline bundle (~169 KB) containing the manager core and all 8 pre-installed scripts. Ideal for offline environments or strict Greasy Fork distributions where external CDN downloads are prohibited.

### Edge-Folding Desktop Pet Widget
- **Intelligent Docking:** When dragged within 50px of any screen boundary or corner, the widget folds 65% of its width into the margin, leaving only an animated peek tab and ears visible. Hovering expands it back out smoothly.
- **Customizable Avatar Themes:** Choose between **Cyber Pet** (blinking animated eyes), **Neon Orb**, **Prism Crystal**, and **Minimal Dot** via the Settings panel.

### Non-Blocking Anchored Bubble Menu
- The manager opens as an anchored speech bubble attached directly to the widget via a directional pointer tail.
- Unlike full-page modal backdrops that freeze the underlying site, the host webpage remains completely interactive and scrollable while managing scripts.
- An expand button in the upper right allows switching to full modal mode when desired.

### Multi-Tier Configuration & Site Isolation
Each script has a **mode** (where it runs) and, separately, a **settings scope** (which settings it uses on a site).

Modes. The script list cycles OFF, ON and SITE ONLY; the script's detail page has all four:
- **`ON`:** Runs on every site, except sites set to `SITE OFF`.
- **`SITE ONLY`:** Runs on the current site only and is off everywhere else.
- **`SITE OFF`:** Disabled on the current site only (such as banking portals) while the global setting stays as it is.
- **`OFF`:** Off everywhere.

Settings scope (detail page, **Lock Settings to This Site**):
- **Global:** The script's settings apply on every site.
- **This site:** The site gets its own copy of the settings, starting from the global ones. Changes are saved for that site only and stay through any mode change, including `OFF`. Switching back to **Global** is the only way to discard them. Choosing `SITE ONLY` locks the settings to the site automatically. Rest Reminder has no site scope, because its timer is shared by every site.

**Centralized Settings:** All mode overrides and locked settings across all scripts can be reviewed, toggled, or removed from the **Site Specific Rules** section in Settings.

---

## 3. Directory Layout

- [docs/](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs)
  - [README.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/README.md): Master documentation hub and index.
  - [design.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/design.md): System architecture, technical specifications, and release notes.
  - [SECURITY.md](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/docs/SECURITY.md): Security manifesto, threat models, and safety checklist.
  - `scripts/`: Dedicated documentation pages for each feature script.
- [scripts/](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts)
  - [SCRIPT_LIST.json](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/scripts/SCRIPT_LIST.json): Catalog metadata and bundle registry.
  - Subdirectories containing standalone userscripts (`ad-cleaner`, `color-change`, etc.).
- [src/](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/src)
  - `core/`: Storage adapter, runtime registry, and updater logic.
  - `ui/`: Shadow DOM components, floating widget, speech bubble layout, and CSS styles.
- [userscript/](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/userscript)
  - [besing-manager.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/userscript/besing-manager.user.js): Monolithic userscript distribution.
  - [besing-stable.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/userscript/besing-stable.user.js): GitHub stable automatic bootstrapper.
- [extension/](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/extension)
  - Chrome Manifest V3 extension bundle (`manifest.json`, `content.js`, `pr-main.js`, `popup.html`, `popup.js`). `content.js` and `pr-main.js` are generated by `build.py`; `pr-main.js` is Prevent Redirect's page-world guard, which runs as a MAIN-world content script (Chrome and Edge 111+).
- [demo/](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/demo)
  - Interactive live testing sandbox with rich sample webpage and local preview server.

---

## 4. Quick Start

### As a Userscript
1. Install a userscript manager (Tampermonkey, Violentmonkey, or Greasemonkey).
2. Install [besing-stable.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/userscript/besing-stable.user.js) for automatic updates, or install [besing-manager.user.js](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/userscript/besing-manager.user.js) for the offline standalone build.
3. Visit any website. The floating pet emblem will appear on the bottom-right.

### As a Chrome Extension (Manifest V3)
1. Open Chromium and navigate to `chrome://extensions/`.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the [`BESing/extension`](file:///c:/Users/guanz/Desktop/project-py-NLP%20toolbox/nlp_application_toolbox/BESing/extension) folder.

### Interactive Live Demo
Run the local preview server from the repository root:
```powershell
& "..\.venv\Scripts\python.exe" demo/server.py
```
Open `http://127.0.0.1:8765/demo/index.html` to explore the interactive sandbox.
