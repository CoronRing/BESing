// ==UserScript==
// @name         BESing Packed
// @namespace    https://github.com/CoronRing/BESing
// @version      1.15.0
// @description  Universal Browser Extension & Greasy Fork Script Manager (Packed Standalone) with 4-way edge folding, desktop pet themes, non-blocking anchored bubble menu, and bundled productivity tools.
// @author       BESing Team
// @license      MIT
// @match        *://*/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// @grant        unsafeWindow
// @connect      127.0.0.1
// @connect      localhost
// @connect      supabase.co
// @connect      *.supabase.co
// @connect      raw.githubusercontent.com
// @connect      github.com
// @connect      update.greasyfork.org
// @connect      greasyfork.org
// @connect      cdn.jsdelivr.net
// @updateURL    https://raw.githubusercontent.com/CoronRing/BESing/master/userscript/besing-manager.meta.js
// @downloadURL  https://raw.githubusercontent.com/CoronRing/BESing/master/userscript/besing-manager.user.js
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  // Userscript managers inject into every frame. Only the top frame gets the widget and menu;
  // child frames (ads, embeds) run the modules listed here and nothing else.
  const IS_TOP_FRAME = (() => {
    try { return window.top === window.self; } catch (e) { return false; }
  })();
  const FRAME_SAFE_MODULES = new Set(['prevent-redirect', 'force-copy']);
  // Modules whose settings drive state shared by every site, so they cannot be locked to one site.
  const GLOBAL_ONLY_SETTINGS = new Set(['rest-reminder', 'browser-sync', 'settings-sync', 'quick-transfer', 'quick-copy']);
  // Per-script activation policies: 'none' (open-and-use tool), 'global' (OFF | ON only), or 'site' (default).
  const NO_ACTIVATION_SCRIPTS = new Set(['quick-transfer', 'quick-copy']);
  const GLOBAL_ONLY_ACTIVATION = new Set(['rest-reminder', 'browser-sync', 'settings-sync']);
  const ALERT_WINDOW_MS = 30000;
  const ALERT_MAX_FLASHES = 5;
  const ALERT_MIN_FLASH_GAP_MS = 350;

  // Ownership claim shared by every JS world (userscript sandboxes, extension content scripts, page).
  // Worlds do not share globals, and <html> may not exist yet at document-start, but they do share
  // event dispatch on `document`: the owner cancels this event, and a newcomer sees it was cancelled.
  const CLAIM_EVENT = 'besing:claim-page';
  const BOOT_LOG_KEY = 'boot_log';
  const BOOT_LOG_MIRROR_KEY = 'besing_boot_log_mirror';
  const BOOT_LOG_LIMIT = 20;
  const BOOT_LOG_MAX_EVENTS = 40;
  const BOOT_LOG_MAX_ERRORS = 12;

  const getLiveInstance = () => {
    const inst = (typeof unsafeWindow !== 'undefined' && unsafeWindow.__BESING_INSTANCE__) ||
                 (typeof window !== 'undefined' && window.__BESING_INSTANCE__);
    return inst && !inst.disposed ? inst : null;
  };

  // 1. Unified Adapter Layer
  const BESAdapter = {
    isGM: typeof GM_getValue === 'function' && typeof GM_setValue === 'function',
    isExt: typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.storage.local,

    // `timeoutMs` bounds the wait for extension storage before falling back to the localStorage mirror.
    // When `skipLocalFallback` is true, extension storage errors/timeouts return `undefined` instead of
    // per-origin localStorage, so cross-site state readers know not to overwrite shared state.
    async get(key, defaultValue = null, timeoutMs = 350, skipLocalFallback = false) {
      if (this.isGM) {
        try {
          const val = GM_getValue(key, defaultValue);
          return val !== undefined ? val : defaultValue;
        } catch (e) {
          return skipLocalFallback ? undefined : defaultValue;
        }
      }
      if (this.isExt) {
        return new Promise(resolve => {
          let resolved = false;
          const fallbackLocal = () => {
            if (skipLocalFallback) {
              resolve(undefined);
              return;
            }
            try {
              const item = window.localStorage.getItem('besing_' + key);
              resolve((item !== null && item !== undefined) ? JSON.parse(item) : defaultValue);
            } catch (e) {
              resolve(defaultValue);
            }
          };
          // Mobile Edge / WebKit timeout guard
          const timer = setTimeout(() => {
            if (!resolved) {
              resolved = true;
              fallbackLocal();
            }
          }, timeoutMs);

          try {
            chrome.storage.local.get([key], res => {
              if (!resolved) {
                resolved = true;
                clearTimeout(timer);
                if (chrome.runtime && chrome.runtime.lastError) {
                  fallbackLocal();
                } else {
                  const val = (res && res[key] !== undefined) ? res[key] : defaultValue;
                  try {
                    window.localStorage.setItem('besing_' + key, JSON.stringify(val));
                  } catch (e) {}
                  resolve(val);
                }
              }
            });
          } catch (err) {
            if (!resolved) {
              resolved = true;
              clearTimeout(timer);
              fallbackLocal();
            }
          }
        });
      }
      try {
        const item = window.localStorage.getItem('besing_' + key);
        return (item !== null && item !== undefined) ? JSON.parse(item) : defaultValue;
      } catch (e) {
        return defaultValue;
      }
    },

    // How the last getAll() was answered, for the boot log: `source` is the backend
    // ('gm', 'ext', 'ext-timeout', 'ext-error' or 'local'), `found` lists the keys that existed
    // there, and `local` the keys taken from this site's localStorage mirror. Keys in neither
    // fell back to defaults. `lateMs` is set when extension storage answered after the timeout.
    lastLoad: null,

    async getAll(defaults = {}) {
      const keys = Object.keys(defaults);
      const result = { ...defaults };
      const t0 = Date.now();
      const local = [];

      // Pre-fill from localStorage synchronously
      for (const k of keys) {
        try {
          const item = window.localStorage.getItem('besing_' + k);
          if (item !== null && item !== undefined) {
            result[k] = JSON.parse(item);
            local.push(k);
          }
        } catch (e) {}
      }

      if (this.isGM) {
        const found = [];
        for (const k of keys) {
          try {
            const val = GM_getValue(k, undefined);
            if (val !== undefined) {
              result[k] = val;
              found.push(k);
            }
          } catch (e) {}
        }
        this.lastLoad = { source: 'gm', ms: Date.now() - t0, found, local };
        return result;
      }

      if (this.isExt) {
        const report = { source: 'ext', ms: null, found: [], local };
        this.lastLoad = report;
        return new Promise(resolve => {
          let resolved = false;
          // Mobile Edge / WebKit timeout guard: 350ms race
          const timer = setTimeout(() => {
            if (!resolved) {
              resolved = true;
              report.source = 'ext-timeout';
              report.ms = Date.now() - t0;
              resolve(result);
            }
          }, 350);

          try {
            chrome.storage.local.get(keys, res => {
              if (resolved) {
                report.lateMs = Date.now() - t0;
                return;
              }
              resolved = true;
              clearTimeout(timer);
              report.ms = Date.now() - t0;
              if (chrome.runtime && chrome.runtime.lastError) {
                report.source = 'ext-error';
                resolve(result);
              } else if (res && typeof res === 'object') {
                for (const k of keys) {
                  if (res[k] !== undefined) {
                    result[k] = res[k];
                    report.found.push(k);
                    try {
                      window.localStorage.setItem('besing_' + k, JSON.stringify(res[k]));
                    } catch (e) {}
                  }
                }
                resolve(result);
              } else {
                resolve(result);
              }
            });
          } catch (err) {
            if (!resolved) {
              resolved = true;
              clearTimeout(timer);
              report.source = 'ext-error';
              report.ms = Date.now() - t0;
              resolve(result);
            }
          }
        });
      }

      this.lastLoad = { source: 'local', ms: Date.now() - t0, found: local.slice(), local };
      return result;
    },

    async set(key, value) {
      if (this.isGM) {
        try { GM_setValue(key, value); return true; } catch (e) { return false; }
      }
      if (this.isExt) {
        try {
          window.localStorage.setItem('besing_' + key, JSON.stringify(value));
        } catch (e) {}
        return new Promise(resolve => {
          try {
            chrome.storage.local.set({ [key]: value }, () => resolve(!chrome.runtime?.lastError));
          } catch (e) {
            resolve(false);
          }
        });
      }
      try {
        window.localStorage.setItem('besing_' + key, JSON.stringify(value));
        return true;
      } catch (e) {
        return false;
      }
    },

    registerMenu(name, cb) {
      if (typeof GM_registerMenuCommand === 'function') {
        try { GM_registerMenuCommand(name, cb); } catch (e) {}
      }
    }
  };

  // 2. Storage Manager
  class BESStorage {
    // Reads synchronously so code that must run at document-start (Prevent Redirect's shields) sees
    // the user's real modes and settings: userscript manager storage is synchronous, and extension
    // storage is mirrored into this site's localStorage on every read and write.
    constructor() {
      const readLocal = (k, def) => {
        if (BESAdapter.isGM) {
          try {
            const val = GM_getValue(k, undefined);
            if (val !== undefined && val !== null) return val;
          } catch (e) {}
        }
        try {
          const item = window.localStorage.getItem('besing_' + k);
          return (item !== null && item !== undefined) ? JSON.parse(item) : def;
        } catch (e) {
          return def;
        }
      };

      this._writeSeq = 0;
      this.siteRules = readLocal('site_rules', {});
      this.enabledScripts = readLocal('enabled_scripts', { 'prevent-redirect': true });
      if (this.enabledScripts['prevent-redirect'] === undefined) {
        this.enabledScripts['prevent-redirect'] = true;
      }
      this.scriptConfigs = readLocal('script_configs', {});
      this.settingsTimestamps = readLocal('settings_timestamps', {});
      this.widgetPos = readLocal('widget_position', null);
      this.settings = {
        theme: 'cyber-pet',
        agentUrl: 'http://127.0.0.1:8765/api/sync',
        authToken: '',
        updateChannel: 'github',
        autoCheckUpdates: true,
        cloudSync: {},
        scriptSort: 'smart',
        scriptLastUsed: {},
        logSyncMode: 'off',
        ...readLocal('global_settings', {})
      };
    }

    _defaultSettings() {
      return {
        theme: 'cyber-pet',
        agentUrl: 'http://127.0.0.1:8765/api/sync',
        authToken: '',
        updateChannel: 'github',
        autoCheckUpdates: true,
        cloudSync: {},
        scriptSort: 'smart',
        scriptLastUsed: {},
        logSyncMode: 'off'
      };
    }

    _applyLoadedData(data) {
      this.siteRules = (data.site_rules && typeof data.site_rules === 'object') ? data.site_rules : {};

      // Migrate legacy blocked_sites array if present
      if (Array.isArray(data.blocked_sites)) {
        for (const item of data.blocked_sites) {
          const host = (item.host || '').toLowerCase().trim();
          if (host) {
            if (!this.siteRules[host]) this.siteRules[host] = { disableAll: true, scripts: {}, configs: {} };
            else this.siteRules[host].disableAll = true;
          }
        }
      }

      this.enabledScripts = (data.enabled_scripts && typeof data.enabled_scripts === 'object') ? data.enabled_scripts : {};
      if (this.enabledScripts['prevent-redirect'] === undefined) {
        this.enabledScripts['prevent-redirect'] = true;
      }

      this.scriptConfigs = (data.script_configs && typeof data.script_configs === 'object') ? data.script_configs : {};
      this.settingsTimestamps = (data.settings_timestamps && typeof data.settings_timestamps === 'object') ? data.settings_timestamps : (this.settingsTimestamps || {});
      if (data.widget_position !== undefined) {
        this.widgetPos = data.widget_position || null;
      }
      this.settings = { ...this._defaultSettings(), ...(data.global_settings || {}) };
      if (!this.settings.cloudSync || typeof this.settings.cloudSync !== 'object') {
        this.settings.cloudSync = {};
      }
      // Seamless migration: adopt legacy browser-sync Sync Link into manager-level cloudSync.
      const legacyBS = this.scriptConfigs['browser-sync'];
      if (!this.settings.cloudSync.syncLink && legacyBS && legacyBS.syncLink) {
        this.settings.cloudSync = {
          syncLink: legacyBS.syncLink,
          deviceName: legacyBS.deviceName || this.settings.cloudSync.deviceName || '',
          accountLabel: legacyBS.accountLabel || this.settings.cloudSync.accountLabel || ''
        };
      }
    }

    async init() {
      const data = await BESAdapter.getAll({
        site_rules: this.siteRules || {},
        blocked_sites: [],
        enabled_scripts: this.enabledScripts || {},
        script_configs: this.scriptConfigs || {},
        settings_timestamps: this.settingsTimestamps || {},
        widget_position: this.widgetPos,
        global_settings: this.settings || {}
      });

      this._applyLoadedData(data);
    }

    async syncFromStore(externalChanges = null) {
      const prevRules = JSON.stringify({
        siteRules: this.siteRules,
        enabledScripts: this.enabledScripts,
        scriptConfigs: this.scriptConfigs
      });
      const prevSettings = JSON.stringify(this.settings);
      const prevPos = JSON.stringify(this.widgetPos);

      if (externalChanges && typeof externalChanges === 'object') {
        const mirror = (k, v) => {
          try { window.localStorage.setItem('besing_' + k, JSON.stringify(v)); } catch (e) {}
        };
        if ('site_rules' in externalChanges) {
          const v = (externalChanges.site_rules && typeof externalChanges.site_rules === 'object') ? externalChanges.site_rules : {};
          this.siteRules = v;
          mirror('site_rules', v);
        }
        if ('enabled_scripts' in externalChanges) {
          const v = (externalChanges.enabled_scripts && typeof externalChanges.enabled_scripts === 'object') ? externalChanges.enabled_scripts : {};
          if (v['prevent-redirect'] === undefined) v['prevent-redirect'] = true;
          this.enabledScripts = v;
          mirror('enabled_scripts', v);
        }
        if ('script_configs' in externalChanges) {
          const v = (externalChanges.script_configs && typeof externalChanges.script_configs === 'object') ? externalChanges.script_configs : {};
          this.scriptConfigs = v;
          mirror('script_configs', v);
        }
        if ('settings_timestamps' in externalChanges) {
          const v = (externalChanges.settings_timestamps && typeof externalChanges.settings_timestamps === 'object') ? externalChanges.settings_timestamps : {};
          this.settingsTimestamps = v;
          mirror('settings_timestamps', v);
        }
        if ('global_settings' in externalChanges) {
          const v = (externalChanges.global_settings && typeof externalChanges.global_settings === 'object') ? externalChanges.global_settings : {};
          this.settings = { ...this._defaultSettings(), ...v };
          mirror('global_settings', this.settings);
        }
        if ('widget_position' in externalChanges) {
          this.widgetPos = externalChanges.widget_position || null;
          mirror('widget_position', this.widgetPos);
        }
      } else {
        const seqBefore = this._writeSeq;
        const data = await BESAdapter.getAll({
          site_rules: {},
          enabled_scripts: { 'prevent-redirect': true },
          script_configs: {},
          settings_timestamps: {},
          widget_position: null,
          global_settings: this._defaultSettings()
        });
        if (this._writeSeq !== seqBefore) {
          return { rulesChanged: false, settingsChanged: false, posChanged: false, stale: true };
        }
        const src = BESAdapter.lastLoad && BESAdapter.lastLoad.source;
        if (src !== 'gm' && src !== 'ext') {
          return { rulesChanged: false, settingsChanged: false, posChanged: false };
        }
        this._applyLoadedData(data);
      }

      const nextRules = JSON.stringify({
        siteRules: this.siteRules,
        enabledScripts: this.enabledScripts,
        scriptConfigs: this.scriptConfigs
      });
      const nextSettings = JSON.stringify(this.settings);
      const nextPos = JSON.stringify(this.widgetPos);

      return {
        rulesChanged: nextRules !== prevRules,
        settingsChanged: nextSettings !== prevSettings,
        posChanged: nextPos !== prevPos
      };
    }

    getCurrentHost() {
      return (window.location.hostname || 'localhost').toLowerCase().trim();
    }

    isCurrentBlocked() {
      return this.isSiteDisabledAll(this.getCurrentHost());
    }

    isSiteDisabledAll(host = this.getCurrentHost()) {
      const h = (host || '').toLowerCase().trim();
      return !!(this.siteRules[h] && this.siteRules[h].disableAll);
    }

    async setSiteDisabledAll(host, disabled) {
      const h = (host || this.getCurrentHost()).toLowerCase().trim();
      if (!h) return;
      this._writeSeq++;
      if (!this.siteRules[h]) this.siteRules[h] = { disableAll: false, scripts: {}, configs: {} };
      this.siteRules[h].disableAll = !!disabled;
      this.cleanupSiteRule(h);
      await BESAdapter.set('site_rules', this.siteRules);
    }

    getActivationMode(scriptId) {
      const mod = BUILTIN_MODULES.find(m => m.id === scriptId);
      if (mod && (mod.activationMode === 'none' || mod.activationMode === 'global' || mod.activationMode === 'site')) {
        return mod.activationMode;
      }
      if (NO_ACTIVATION_SCRIPTS.has(scriptId)) return 'none';
      if (GLOBAL_ONLY_ACTIVATION.has(scriptId)) return 'global';
      return 'site';
    }

    // Mode: 'none' | 'off' | 'site' | 'site-off' | 'on'
    getScriptMode(scriptId, host = this.getCurrentHost()) {
      const actMode = this.getActivationMode(scriptId);
      if (actMode === 'none') return 'none';
      if (actMode === 'global') {
        return this.enabledScripts[scriptId] ? 'on' : 'off';
      }

      const h = (host || '').toLowerCase().trim();
      const siteConfig = this.siteRules[h];

      if (siteConfig && siteConfig.scripts && siteConfig.scripts[scriptId] !== undefined) {
        return siteConfig.scripts[scriptId] ? 'site' : 'site-off';
      }

      if (this.enabledScripts[scriptId] !== undefined) {
        return this.enabledScripts[scriptId] ? 'on' : 'off';
      }
      if (scriptId === 'prevent-redirect') return 'on';
      return 'off';
    }

    isScriptActiveOnSite(scriptId, host = this.getCurrentHost()) {
      const actMode = this.getActivationMode(scriptId);
      if (actMode === 'none') return false;

      const h = (host || '').toLowerCase().trim();
      if (this.isSiteDisabledAll(h)) return false;

      if (actMode === 'global') {
        return Boolean(this.enabledScripts[scriptId]);
      }

      const siteConfig = this.siteRules[h];
      if (siteConfig && siteConfig.scripts && siteConfig.scripts[scriptId] !== undefined) {
        return !!siteConfig.scripts[scriptId];
      }

      if (this.enabledScripts[scriptId] !== undefined) {
        return !!this.enabledScripts[scriptId];
      }
      if (scriptId === 'prevent-redirect') return true;

      return false;
    }

    // Modes only decide where a script runs. Settings locked to a site (see isConfigLocked) are never
    // touched here; the only way to drop them is to switch the lock back to global.
    async setScriptMode(scriptId, mode, host = this.getCurrentHost()) {
      const actMode = this.getActivationMode(scriptId);
      if (actMode === 'none') return;
      if (actMode === 'global') {
        mode = (mode === 'on' || mode === 'site') ? 'on' : 'off';
      }

      const h = (host || '').toLowerCase().trim();
      this._writeSeq++;
      if (!this.siteRules[h]) this.siteRules[h] = { disableAll: false, scripts: {}, configs: {} };
      if (!this.siteRules[h].scripts) this.siteRules[h].scripts = {};

      if (mode === 'on') {
        // Global ON: active across all sites by default; remove any site override for this host
        this.enabledScripts[scriptId] = true;
        delete this.siteRules[h].scripts[scriptId];
      } else if (mode === 'site') {
        // Active on this site only; globally OFF elsewhere. Its settings follow it to this site.
        this.siteRules[h].scripts[scriptId] = true;
        this.enabledScripts[scriptId] = false;
        this.lockConfigToSite(scriptId, h);
      } else if (mode === 'site-off') {
        // Explicitly disabled on this site only (e.g. RBC), global stays enabled
        this.siteRules[h].scripts[scriptId] = false;
      } else {
        // OFF: Remove site override if present, and disable globally
        delete this.siteRules[h].scripts[scriptId];
        this.enabledScripts[scriptId] = false;
      }

      this.cleanupSiteRule(h);
      this._touchTimestamp(`enabled:${scriptId}`);
      if (actMode === 'site') this._touchTimestamp(`site:${h}`);
      await BESAdapter.set('enabled_scripts', this.enabledScripts);
      await BESAdapter.set('site_rules', this.siteRules);
      await BESAdapter.set('settings_timestamps', this.settingsTimestamps);
    }

    // Settings are locked to a site when `siteRules[host].configs[scriptId]` exists. Data saved by
    // earlier versions in that place (site-only mode) is therefore already locked.
    isConfigLocked(scriptId, host = this.getCurrentHost()) {
      const h = (host || '').toLowerCase().trim();
      const rule = this.siteRules[h];
      return !!(rule && rule.configs && rule.configs[scriptId] && typeof rule.configs[scriptId] === 'object');
    }

    // Starts a site lock from a copy of the current global settings, so the site keeps today's values
    // when the global settings change later. Does not persist; callers save `site_rules`.
    lockConfigToSite(scriptId, host) {
      if (GLOBAL_ONLY_SETTINGS.has(scriptId) || this.isConfigLocked(scriptId, host)) return;
      if (!this.siteRules[host]) this.siteRules[host] = { disableAll: false, scripts: {}, configs: {} };
      if (!this.siteRules[host].configs) this.siteRules[host].configs = {};
      this.siteRules[host].configs[scriptId] = JSON.parse(JSON.stringify(this.scriptConfigs[scriptId] || {}));
    }

    // Locking copies the global settings to the site; unlocking discards the site's settings.
    async setConfigLock(scriptId, locked, host = this.getCurrentHost()) {
      const h = (host || '').toLowerCase().trim();
      if (!h) return;
      this._writeSeq++;
      if (locked) {
        this.lockConfigToSite(scriptId, h);
      } else if (this.siteRules[h] && this.siteRules[h].configs) {
        delete this.siteRules[h].configs[scriptId];
        this.cleanupSiteRule(h);
      }
      this._touchTimestamp(`site:${h}`);
      await BESAdapter.set('site_rules', this.siteRules);
      await BESAdapter.set('settings_timestamps', this.settingsTimestamps);
    }

    getScriptSiteOverrides(scriptId) {
      const list = [];
      Object.keys(this.siteRules || {}).forEach(h => {
        const rule = this.siteRules[h];
        if (rule && rule.scripts && rule.scripts[scriptId] !== undefined) {
          list.push({
            host: h,
            mode: rule.scripts[scriptId] ? 'site' : 'site-off',
            enabled: !!rule.scripts[scriptId],
            hasConfig: !!(rule.configs && rule.configs[scriptId])
          });
        }
      });
      return list;
    }

    async setSiteOverride(scriptId, host, mode) {
      if (this.getActivationMode(scriptId) !== 'site') return;
      const h = (host || '').toLowerCase().trim();
      if (!h) return;
      this._writeSeq++;
      if (!this.siteRules[h]) this.siteRules[h] = { disableAll: false, scripts: {}, configs: {} };
      if (!this.siteRules[h].scripts) this.siteRules[h].scripts = {};

      if (mode === 'site' || mode === true) {
        this.siteRules[h].scripts[scriptId] = true;
      } else if (mode === 'site-off' || mode === false) {
        this.siteRules[h].scripts[scriptId] = false;
      } else {
        delete this.siteRules[h].scripts[scriptId];
      }

      this.cleanupSiteRule(h);
      this._touchTimestamp(`site:${h}`);
      await BESAdapter.set('site_rules', this.siteRules);
      await BESAdapter.set('settings_timestamps', this.settingsTimestamps);
    }

    async removeSiteOverride(scriptId, host) {
      const h = (host || '').toLowerCase().trim();
      if (!h || !this.siteRules[h]) return;
      this._writeSeq++;
      if (this.siteRules[h].scripts) delete this.siteRules[h].scripts[scriptId];
      this.cleanupSiteRule(h);
      this._touchTimestamp(`site:${h}`);
      await BESAdapter.set('site_rules', this.siteRules);
      await BESAdapter.set('settings_timestamps', this.settingsTimestamps);
    }

    // Script settings: the site's locked copy when one exists (whatever the script's mode), else global.
    getScriptConfig(scriptId, host = this.getCurrentHost()) {
      const h = (host || '').toLowerCase().trim();
      if (this.isConfigLocked(scriptId, h)) {
        return { ...(this.scriptConfigs[scriptId] || {}), ...this.siteRules[h].configs[scriptId] };
      }
      return { ...(this.scriptConfigs[scriptId] || {}) };
    }

    async setScriptConfig(scriptId, patch, host = this.getCurrentHost()) {
      const h = (host || '').toLowerCase().trim();
      this._writeSeq++;

      if (this.isConfigLocked(scriptId, h)) {
        this.siteRules[h].configs[scriptId] = { ...this.siteRules[h].configs[scriptId], ...patch };
        this._touchTimestamp(`site:${h}`);
        await BESAdapter.set('site_rules', this.siteRules);
      } else {
        this.scriptConfigs[scriptId] = { ...(this.scriptConfigs[scriptId] || {}), ...patch };
        this._touchTimestamp(`config:${scriptId}`);
        await BESAdapter.set('script_configs', this.scriptConfigs);
      }
      await BESAdapter.set('settings_timestamps', this.settingsTimestamps);
    }

    async toggleSiteRule(host, ruleKey, val) {
      const h = (host || '').toLowerCase().trim();
      this._writeSeq++;
      if (!this.siteRules[h]) this.siteRules[h] = { disableAll: false, scripts: {}, configs: {} };
      if (!this.siteRules[h].scripts) this.siteRules[h].scripts = {};

      if (ruleKey === 'disableAll') {
        this.siteRules[h].disableAll = !!val;
      } else {
        this.siteRules[h].scripts[ruleKey] = !!val;
      }

      this.cleanupSiteRule(h);
      this._touchTimestamp(`site:${h}`);
      await BESAdapter.set('site_rules', this.siteRules);
      await BESAdapter.set('settings_timestamps', this.settingsTimestamps);
    }

    cleanupSiteRule(host) {
      const rule = this.siteRules[host];
      if (!rule) return;
      const hasScripts = rule.scripts && Object.keys(rule.scripts).length > 0;
      const hasConfigs = rule.configs && Object.keys(rule.configs).length > 0;
      if (!rule.disableAll && !hasScripts && !hasConfigs) {
        delete this.siteRules[host];
      }
    }

    async removeSiteRule(host, ruleKey = null) {
      const h = (host || '').toLowerCase().trim();
      if (!this.siteRules[h]) return;
      this._writeSeq++;

      if (!ruleKey || ruleKey === 'all') {
        delete this.siteRules[h];
      } else if (ruleKey === 'disableAll') {
        this.siteRules[h].disableAll = false;
        this.cleanupSiteRule(h);
      } else if (this.siteRules[h].scripts) {
        // Removes the mode rule only; locked settings stay until unlocked.
        delete this.siteRules[h].scripts[ruleKey];
        this.cleanupSiteRule(h);
      }

      this._touchTimestamp(`site:${h}`);
      await BESAdapter.set('site_rules', this.siteRules);
      await BESAdapter.set('settings_timestamps', this.settingsTimestamps);
    }

    getAllSiteRules() {
      return this.siteRules || {};
    }

    getBlockedSites() {
      return Object.keys(this.siteRules)
        .filter(h => this.siteRules[h] && this.siteRules[h].disableAll)
        .map(h => ({ host: h, addedAt: Date.now() }));
    }

    getWidgetPosition() {
      return this.widgetPos;
    }

    async setWidgetPosition(pos) {
      this._writeSeq++;
      this.widgetPos = pos;
      await BESAdapter.set('widget_position', pos);
    }

    getTheme() {
      return this.settings.theme || 'cyber-pet';
    }

    async setTheme(theme) {
      this._writeSeq++;
      this.settings.theme = theme;
      this._touchTimestamp('ui:theme');
      await BESAdapter.set('global_settings', this.settings);
      await BESAdapter.set('settings_timestamps', this.settingsTimestamps);
    }

    async updateSettings(patch) {
      this._writeSeq++;
      this.settings = { ...this.settings, ...patch };
      await BESAdapter.set('global_settings', this.settings);
    }

    getScriptSort() {
      return this.settings && this.settings.scriptSort === 'recent' ? 'recent' : 'smart';
    }

    getLogSyncMode() {
      const m = this.settings && this.settings.logSyncMode;
      return (m === 'device' || m === 'all') ? m : 'off';
    }

    async setLogSyncMode(mode) {
      const next = (mode === 'device' || mode === 'all') ? mode : 'off';
      this._writeSeq++;
      this.settings.logSyncMode = next;
      await BESAdapter.set('global_settings', this.settings);
    }

    async setScriptSort(sortMode) {
      const next = sortMode === 'recent' ? 'recent' : 'smart';
      if (this.settings.scriptSort === next) return;
      this._writeSeq++;
      this.settings.scriptSort = next;
      await BESAdapter.set('global_settings', this.settings);
    }

    recordScriptUsed(scriptId) {
      if (!scriptId) return;
      if (!this.settings.scriptLastUsed || typeof this.settings.scriptLastUsed !== 'object') {
        this.settings.scriptLastUsed = {};
      }
      this.settings.scriptLastUsed[scriptId] = Date.now();
      this._writeSeq++;
      BESAdapter.set('global_settings', this.settings).catch(() => {});
    }

    _touchTimestamp(entryKey) {
      if (!entryKey) return;
      if (!this.settingsTimestamps || typeof this.settingsTimestamps !== 'object') {
        this.settingsTimestamps = {};
      }
      this.settingsTimestamps[entryKey] = Date.now();
      try {
        window.dispatchEvent(new CustomEvent('besing:settings-mutated', { detail: { key: entryKey, ts: this.settingsTimestamps[entryKey] } }));
      } catch (e) {}
    }

    async persistFromCloudMerge({ rulesTouched = false, settingsTouched = false } = {}) {
      this._writeSeq++;
      if (rulesTouched) {
        await BESAdapter.set('enabled_scripts', this.enabledScripts);
        await BESAdapter.set('script_configs', this.scriptConfigs);
        await BESAdapter.set('site_rules', this.siteRules);
      }
      if (settingsTouched) {
        await BESAdapter.set('global_settings', this.settings);
      }
      await BESAdapter.set('settings_timestamps', this.settingsTimestamps);
    }

    getCloudConfig() {
      const c = (this.settings && this.settings.cloudSync && typeof this.settings.cloudSync === 'object')
        ? this.settings.cloudSync
        : {};
      const legacy = (this.scriptConfigs && this.scriptConfigs['browser-sync']) || {};
      return {
        syncLink: (c.syncLink && String(c.syncLink).trim()) || (legacy.syncLink && String(legacy.syncLink).trim()) || '',
        deviceName: (c.deviceName && String(c.deviceName).trim()) || (legacy.deviceName && String(legacy.deviceName).trim()) || '',
        accountLabel: (c.accountLabel && String(c.accountLabel).trim()) || (legacy.accountLabel && String(legacy.accountLabel).trim()) || ''
      };
    }

    async setCloudConfig(patch) {
      const cur = this.getCloudConfig();
      const next = Object.assign({}, cur, patch || {});
      await this.updateSettings({ cloudSync: next });
    }
  }

  // Shared manager-level Cloud Database client (used by Browser Sync, Settings Sync, Quick Transfer,
  // and future BESing scripts). Keeps one Sync Link and unified traffic accounting across all modules.
  class BESCloud {
    constructor(app) {
      this.app = app;
      this.STATS_KEY = 'browser_sync_stats';
    }

    isExtensionMode() {
      if (typeof GM_getValue === 'function' && typeof GM_setValue === 'function') return false;
      return typeof chrome !== 'undefined'
        && !!chrome.runtime
        && typeof chrome.runtime.id === 'string'
        && chrome.runtime.id.length > 0
        && typeof chrome.runtime.sendMessage === 'function'
        && !!chrome.storage
        && !!chrome.storage.local;
    }

    _b64UrlEncode(str) {
      const bytes = new TextEncoder().encode(String(str || ''));
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    _b64UrlDecode(str) {
      let b64 = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }

    parseSyncLink(raw) {
      const s = String(raw || '').trim();
      if (!s) return null;
      try {
        let payloadStr = s;
        if (s.startsWith('besing-sync://')) payloadStr = this._b64UrlDecode(s.slice('besing-sync://'.length));
        else if (!s.startsWith('{')) return null;
        const obj = JSON.parse(payloadStr);
        const url = String(obj.u || obj.url || '').trim().replace(/\/+$/, '');
        const key = String(obj.k || obj.anonKey || obj.key || '').trim();
        const secret = String(obj.s || obj.secret || '').trim();
        if (!url || !key || !secret || secret.length < 16) return null;
        const isHttps = url.startsWith('https://');
        const isLocal = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(url);
        if (!isHttps && !isLocal) return null;
        return { url, key, secret };
      } catch (e) {
        return null;
      }
    }

    defaultDeviceName() {
      const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      const touch = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) ? navigator.maxTouchPoints : 0;
      if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && touch > 1)) return 'iPad';
      if (/iPhone|iPod/i.test(ua)) return 'iPhone';
      if (/Android/i.test(ua)) return 'Android';
      if (/Windows/i.test(ua)) return 'Windows-PC';
      if (/Macintosh|Mac OS/i.test(ua)) return 'Mac';
      return 'Device';
    }

    getConfig() {
      const c = this.app.storage.getCloudConfig();
      if (!c.deviceName) c.deviceName = this.defaultDeviceName();
      return c;
    }

    async setConfig(patch) {
      await this.app.storage.setCloudConfig(patch);
    }

    isConfigured() {
      return Boolean(this.parseSyncLink(this.getConfig().syncLink));
    }

    async generateSetupBundle(supabaseUrl, anonKey, retentionDays = 7) {
      const bs = this.app.modules.find(m => m.id === 'browser-sync');
      if (bs && typeof bs.generateSetupBundle === 'function') {
        return await bs.generateSetupBundle(supabaseUrl, anonKey, retentionDays);
      }
      return { ok: false, error: 'Browser Sync generator unavailable.' };
    }

    _todayStr() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    async _recordTraffic(kind, bytesSent, bytesReceived) {
      const today = this._todayStr();
      const s = (await this.app.readSharedState(this.STATS_KEY, null)) || {
        day: today, bytesSentToday: 0, bytesReceivedToday: 0, pushesToday: 0, pullsToday: 0,
        bytesSentTotal: 0, bytesReceivedTotal: 0, pushesTotal: 0, pullsTotal: 0
      };
      if (s.day !== today) {
        s.day = today; s.bytesSentToday = 0; s.bytesReceivedToday = 0; s.pushesToday = 0; s.pullsToday = 0;
      }
      s.bytesSentToday += bytesSent;
      s.bytesReceivedToday += bytesReceived;
      s.bytesSentTotal += bytesSent;
      s.bytesReceivedTotal += bytesReceived;
      if (kind === 'push') { s.pushesToday += 1; s.pushesTotal += 1; }
      if (kind === 'pull') { s.pullsToday += 1; s.pullsTotal += 1; }
      await this.app.writeSharedState(this.STATS_KEY, s);
      return s;
    }

    _sendExt(msg) {
      return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) { settled = true; resolve({ ok: false, error: 'Extension background worker timed out' }); }
        }, 20000);
        try {
          chrome.runtime.sendMessage(msg, (resp) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (chrome.runtime && chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
            else resolve(resp || { ok: false, error: 'Empty response from background worker' });
          });
        } catch (e) {
          if (!settled) { settled = true; clearTimeout(timer); resolve({ ok: false, error: e.message || String(e) }); }
        }
      });
    }

    async getInfo() {
      if (this.isExtensionMode()) {
        return await this._sendExt({ type: 'besing-cloud:get-info' });
      }
      const cfg = this.getConfig();
      const stats = await this.app.readSharedState(this.STATS_KEY, null);
      return {
        ok: true,
        mode: 'userscript',
        configured: this.isConfigured(),
        deviceName: cfg.deviceName,
        accountLabel: cfg.accountLabel,
        detectedEmail: '',
        stats
      };
    }

    async rpc(fnName, args = {}, { trafficKind = 'push', syncLink = null, keepalive = false } = {}) {
      if (this.isExtensionMode()) {
        return await this._sendExt({ type: 'besing-cloud:rpc', fnName, args, trafficKind, syncLink });
      }
      const creds = this.parseSyncLink(syncLink || this.getConfig().syncLink);
      if (!creds) return { ok: false, error: 'Cloud database not linked. Configure Sync Link in BESing Settings.' };

      const endpoint = `${creds.url}/rest/v1/rpc/${fnName}`;
      const bodyStr = JSON.stringify(Object.assign({}, args || {}, { p_secret: creds.secret }));
      const bytesSent = new TextEncoder().encode(bodyStr).length;
      const headers = {
        'apikey': creds.key,
        'Authorization': `Bearer ${creds.key}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      };

      const doFetch = async () => {
        const opts = { method: 'POST', headers, body: bodyStr };
        if (keepalive && bytesSent < 60000) opts.keepalive = true;
        const res = await fetch(endpoint, opts);
        const text = await res.text();
        const bytesReceived = new TextEncoder().encode(text).length;
        await this._recordTraffic(trafficKind, bytesSent, bytesReceived);
        if (!res.ok) {
          let msg = `HTTP ${res.status}`;
          try { const j = JSON.parse(text); if (j && j.message) msg = `${res.status}: ${j.message}`; } catch (e) {}
          return { ok: false, status: res.status, error: msg };
        }
        return { ok: true, data: text ? JSON.parse(text) : {} };
      };

      if (keepalive || typeof GM_xmlhttpRequest !== 'function') {
        try { return await doFetch(); } catch (e) { return { ok: false, error: e.message || String(e) }; }
      }

      return await new Promise((resolve) => {
        let done = false;
        try {
          GM_xmlhttpRequest({
            method: 'POST',
            url: endpoint,
            headers,
            data: bodyStr,
            timeout: 20000,
            onload: async (res) => {
              if (done) return;
              done = true;
              const text = res.responseText || '';
              const bytesReceived = new TextEncoder().encode(text).length;
              await this._recordTraffic(trafficKind, bytesSent, bytesReceived);
              if (res.status >= 200 && res.status < 300) {
                try { resolve({ ok: true, data: text ? JSON.parse(text) : {} }); } catch (e) { resolve({ ok: true, data: {} }); }
              } else {
                let msg = `HTTP ${res.status}`;
                try { const j = JSON.parse(text); if (j && j.message) msg = `${res.status}: ${j.message}`; } catch (e) {}
                resolve({ ok: false, status: res.status, error: msg });
              }
            },
            onerror: () => {
              if (done) return;
              done = true;
              doFetch().then(resolve).catch(e => resolve({ ok: false, error: e.message || String(e) }));
            },
            ontimeout: () => {
              if (done) return;
              done = true;
              resolve({ ok: false, error: 'Request timed out' });
            }
          });
        } catch (e) {
          if (!done) {
            done = true;
            doFetch().then(resolve).catch(err => resolve({ ok: false, error: err.message || String(err) }));
          }
        }
      });
    }

    async kvSync(namespace, entries = [], since = null) {
      return await this.rpc('besing_kv_sync', {
        p_namespace: namespace,
        p_entries: entries,
        p_since: since
      }, { trafficKind: 'pull' });
    }

    async testConnection(syncLink) {
      const raw = syncLink || this.getConfig().syncLink;
      if (!this.parseSyncLink(raw)) {
        return { ok: false, error: 'Invalid Sync Link format (must be besing-sync://... with HTTPS URL, publishable key, and secret >= 16 chars).' };
      }
      const t0 = Date.now();
      const res = await this.rpc('besing_sync_pull', {
        p_since: null,
        p_device_hashes: {},
        p_history_limit: 1
      }, { trafficKind: 'pull', syncLink: raw });
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Connection failed' };
      const d = res.data || {};
      return {
        ok: true,
        latencyMs: Date.now() - t0,
        deviceCount: Array.isArray(d.devices) ? d.devices.length : 0,
        retentionDays: d.retention_days || 7
      };
    }
  }

  // Write-only Cloud Debug Log Sync (24h TTL inside besing_script_kv namespace 'debug_logs').
  // Supports 3 modes: 'off', 'device' (this device only), and 'all' (remote toggle for all devices).
  class BESLogSync {
    constructor(app) {
      this.app = app;
      this.NAMESPACE = 'debug_logs';
      this.META_KEY = 'debug_log_sync_meta';
      this.TTL_HOURS = 24;
      this.PUSH_MIN_INTERVAL_MS = 180000; // 3 min throttle across tabs
      this.POLICY_CHECK_INTERVAL_MS = 900000; // 15 min lightweight delta check
      this.MAX_PAYLOAD_BYTES = 18000;
      this._busy = false;
    }

    _sanitizeStr(s) {
      return String(s || '')
        .replace(/besing-sync:\/\/[A-Za-z0-9_=-]+/gi, 'besing-sync://[REDACTED]')
        .replace(/([?&](?:token|key|apikey|secret|password|auth|session|code)=)[^&\s]+/gi, '$1[REDACTED]');
    }

    async _getMeta() {
      const m = await this.app.readSharedState(this.META_KEY, null);
      if (m && typeof m === 'object' && m.deviceId) return m;
      const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      const next = {
        deviceId: 'd_' + rand,
        lastPushAt: 0,
        lastPolicyCheckAt: 0,
        lastPolicyServerTime: null,
        remoteAllEnabled: false,
        remoteAllBy: '',
        remoteAllUpdatedMs: 0
      };
      await this.app.writeSharedState(this.META_KEY, next);
      return next;
    }

    async _saveMeta(meta) {
      await this.app.writeSharedState(this.META_KEY, meta);
    }

    _effectiveMode(meta) {
      const local = this.app.storage.getLogSyncMode();
      if (local === 'all') return 'all';
      if (meta && meta.remoteAllEnabled) return 'all';
      return local;
    }

    async _buildCompactPayload() {
      const cfg = this.app.cloud.getConfig();
      const env = describeEnvironment();
      const rawEntries = await BESBootLog.read();
      const compact = [];
      for (const e of (rawEntries || []).slice(0, 20)) {
        if (!e || typeof e !== 'object') continue;
        compact.push({
          t: e.t || 0,
          host: String(e.host || '').slice(0, 80),
          path: this._sanitizeStr(String(e.path || '').split('?')[0]).slice(0, 80),
          status: BESBootLog.statusOf(e),
          stages: e.stages || {},
          errors: (Array.isArray(e.errors) ? e.errors : []).slice(0, 6).map(x => this._sanitizeStr(x).slice(0, 180)),
          events: (Array.isArray(e.events) ? e.events : []).slice(-10).map(x => this._sanitizeStr(x).slice(0, 140))
        });
      }
      const payload = {
        deviceName: String(cfg.deviceName || 'Device').slice(0, 80),
        accountLabel: String(cfg.accountLabel || '').slice(0, 80),
        mode: env.mode || 'userscript',
        manager: env.manager || '',
        ua: String((typeof navigator !== 'undefined' && navigator.userAgent) || '').slice(0, 160),
        version: BESUpdater.CURRENT_VERSION,
        updatedAt: new Date().toISOString(),
        entries: compact
      };
      // Trim older entries if payload exceeds 18 KB cap.
      while (payload.entries.length > 3 && JSON.stringify(payload).length > this.MAX_PAYLOAD_BYTES) {
        payload.entries.pop();
      }
      return payload;
    }

    async pushOwnLog({ force = false } = {}) {
      if (!this.app.cloud.isConfigured()) return { ok: false, error: 'Cloud DB not linked.' };
      if (this._busy && !force) return { ok: true, skipped: true };
      const meta = await this._getMeta();
      const now = Date.now();
      if (!force && now - (meta.lastPushAt || 0) < this.PUSH_MIN_INTERVAL_MS) {
        return { ok: true, skipped: true };
      }
      this._busy = true;
      try {
        const payload = await this._buildCompactPayload();
        // Future p_since makes besing_kv_sync return entries: [] (true write-only push, ~110 B response).
        const res = await this.app.cloud.rpc('besing_kv_sync', {
          p_namespace: this.NAMESPACE,
          p_entries: [{
            key: 'device:' + meta.deviceId,
            value: payload,
            deleted: false,
            ttl_hours: this.TTL_HOURS,
            updated_ms: now,
            updated_by: payload.deviceName
          }],
          p_since: new Date(now + 60000).toISOString()
        }, { trafficKind: 'push' });
        if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Log push failed' };
        meta.lastPushAt = now;
        await this._saveMeta(meta);
        return { ok: true };
      } finally {
        this._busy = false;
      }
    }

    async refreshPolicy({ force = false } = {}) {
      if (!this.app.cloud.isConfigured()) return { ok: false, configured: false, mode: this.app.storage.getLogSyncMode() };
      const meta = await this._getMeta();
      const now = Date.now();
      if (!force && now - (meta.lastPolicyCheckAt || 0) < this.POLICY_CHECK_INTERVAL_MS) {
        return { ok: true, configured: true, mode: this._effectiveMode(meta), meta };
      }
      const res = await this.app.cloud.rpc('besing_kv_sync', {
        p_namespace: this.NAMESPACE,
        p_entries: [],
        p_since: force ? null : meta.lastPolicyServerTime
      }, { trafficKind: 'pull' });
      if (!res || !res.ok) return { ok: false, configured: true, mode: this._effectiveMode(meta), error: (res && res.error) || 'Policy check failed' };

      const data = res.data || {};
      const rows = Array.isArray(data.entries) ? data.entries : [];
      const policyRow = rows.find(r => r && r.key === 'policy:all');
      if (policyRow) {
        const enabled = Boolean(!policyRow.deleted && policyRow.value && policyRow.value.enabled);
        meta.remoteAllEnabled = enabled;
        meta.remoteAllBy = (policyRow.value && policyRow.value.setBy) || policyRow.updated_by || '';
        meta.remoteAllUpdatedMs = Number(policyRow.updated_ms) || now;
        if (!enabled && this.app.storage.getLogSyncMode() === 'all') {
          await this.app.storage.setLogSyncMode('off');
        }
      } else if (force) {
        // Full fetch saw no active policy:all row (expired after 24h or never set).
        meta.remoteAllEnabled = false;
        if (this.app.storage.getLogSyncMode() === 'all') {
          await this.app.storage.setLogSyncMode('off');
        }
      }
      meta.lastPolicyCheckAt = now;
      if (data.server_time) meta.lastPolicyServerTime = data.server_time;
      await this._saveMeta(meta);
      return { ok: true, configured: true, mode: this._effectiveMode(meta), meta };
    }

    async setMode(mode) {
      const next = (mode === 'device' || mode === 'all') ? mode : 'off';
      if (next !== 'off' && !this.app.cloud.isConfigured()) {
        return { ok: false, error: 'Cloud DB not linked. Paste Sync Link in Cloud Database above.' };
      }
      await this.app.storage.setLogSyncMode(next);
      if (!this.app.cloud.isConfigured()) {
        return { ok: true, mode: 'off' };
      }

      const meta = await this._getMeta();
      const cfg = this.app.cloud.getConfig();
      const now = Date.now();
      const entries = [];

      if (next === 'all') {
        entries.push({
          key: 'policy:all',
          value: { enabled: true, setBy: cfg.deviceName || 'Device', updatedAt: new Date(now).toISOString() },
          deleted: false,
          ttl_hours: this.TTL_HOURS,
          updated_ms: now,
          updated_by: cfg.deviceName || 'Device'
        });
        meta.remoteAllEnabled = true;
        meta.remoteAllBy = cfg.deviceName || 'Device';
      } else {
        // Switching to 'off' or 'device' clears any global 'all' broadcast so other devices stop uploading.
        entries.push({
          key: 'policy:all',
          value: { enabled: false, setBy: cfg.deviceName || 'Device', updatedAt: new Date(now).toISOString() },
          deleted: false,
          ttl_hours: this.TTL_HOURS,
          updated_ms: now,
          updated_by: cfg.deviceName || 'Device'
        });
        meta.remoteAllEnabled = false;
      }

      if (next === 'device' || next === 'all') {
        const payload = await this._buildCompactPayload();
        entries.push({
          key: 'device:' + meta.deviceId,
          value: payload,
          deleted: false,
          ttl_hours: this.TTL_HOURS,
          updated_ms: now,
          updated_by: payload.deviceName
        });
        meta.lastPushAt = now;
      }

      const res = await this.app.cloud.rpc('besing_kv_sync', {
        p_namespace: this.NAMESPACE,
        p_entries: entries,
        p_since: new Date(now + 60000).toISOString()
      }, { trafficKind: 'push' });
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Failed to update log sync' };
      meta.lastPolicyCheckAt = now;
      await this._saveMeta(meta);
      return { ok: true, mode: next };
    }

    async checkAndAutoPush() {
      if (!this.app.cloud.isConfigured()) return;
      const pol = await this.refreshPolicy({ force: false });
      const activeMode = (pol && pol.mode) || this.app.storage.getLogSyncMode();
      if (activeMode === 'device' || activeMode === 'all') {
        await this.pushOwnLog({ force: false });
      }
    }

    async fetchAllCloudLogsReport() {
      if (!this.app.cloud.isConfigured()) {
        return { ok: false, error: 'Cloud DB not linked. Paste Sync Link in Cloud Database above.' };
      }
      const res = await this.app.cloud.rpc('besing_kv_sync', {
        p_namespace: this.NAMESPACE,
        p_entries: [],
        p_since: null
      }, { trafficKind: 'pull' });
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Failed to fetch cloud logs' };

      const rows = (res.data && Array.isArray(res.data.entries)) ? res.data.entries : [];
      const devRows = rows
        .filter(r => r && !r.deleted && typeof r.key === 'string' && r.key.startsWith('device:') && r.value)
        .sort((a, b) => (Number(b.updated_ms) || 0) - (Number(a.updated_ms) || 0));

      const lines = [
        `BESing Cloud Debug Logs (24h retention) - ${new Date().toISOString()}`,
        `Active devices with logs: ${devRows.length}`,
        ''
      ];
      if (devRows.length === 0) {
        lines.push('No cloud logs uploaded in the last 24 hours.');
      }
      devRows.forEach(r => {
        const v = r.value || {};
        lines.push(`================ ${v.deviceName || r.updated_by || r.key} (${v.mode || '?'}, v${v.version || '?'}) ================`);
        lines.push(`Updated: ${v.updatedAt || new Date(Number(r.updated_ms) || 0).toISOString()}`);
        if (v.ua) lines.push(`UA: ${v.ua}`);
        const entries = Array.isArray(v.entries) ? v.entries : [];
        if (entries.length === 0) {
          lines.push('  (no page loads recorded)');
        } else {
          entries.forEach(e => {
            const ts = e.t ? new Date(e.t).toISOString().slice(11, 19) : '??:??:??';
            lines.push(`  [${ts}] ${e.status || '?'} ${e.host || ''}${e.path || ''}`);
            if (Array.isArray(e.errors) && e.errors.length) {
              e.errors.forEach(err => lines.push(`    ERR: ${err}`));
            }
            if (Array.isArray(e.events) && e.events.length) {
              lines.push(`    EVT: ${e.events.slice(-4).join(' | ')}`);
            }
          });
        }
        lines.push('');
      });
      return { ok: true, deviceCount: devRows.length, report: lines.join('\n') };
    }
  }

  // Boot diagnostics: a history of page loads with how far each one got, when, and what failed.
  // A load missing from the list means the userscript manager never injected BESing.
  // Entries live in manager storage (shared by every site) and are mirrored to this site's
  // localStorage, so a load whose manager storage misbehaves still leaves a trace here.
  const BESBootLog = {
    entry: null,
    // ms since navigation start when this copy of BESing began running (the injection delay).
    startedAt: (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0,
    _persistTimer: 0,
    _writing: Promise.resolve(),
    // Scripts stopped by Prevent Redirect's script gate on this load, from every JS world.
    gated: 0,

    elapsed() {
      const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
      return Math.round(now - this.startedAt);
    },

    ensureEntry() {
      if (!this.entry) {
        let navType = '';
        try {
          const nav = performance.getEntriesByType('navigation')[0];
          navType = nav ? nav.type : '';
        } catch (e) {}
        this.entry = {
          id: Math.random().toString(36).slice(2, 10),
          t: Date.now(),
          u: Date.now(),
          host: (window.location.hostname || '').toLowerCase(),
          v: '1.15.0',
          nav: navType,
          injectMs: Math.round(this.startedAt),
          ready: document.readyState,
          vis: document.visibilityState,
          stages: {},
          info: {},
          events: [],
          errors: []
        };
      }
      return this.entry;
    },

    // Marks the first time a boot stage was reached (ms since BESing started) and merges `info` into the entry.
    record(stage, info) {
      if (!IS_TOP_FRAME) return;
      try {
        const e = this.ensureEntry();
        if (e.stages[stage] === undefined) e.stages[stage] = this.elapsed();
        if (info && typeof info === 'object') Object.assign(e.info, info);
        this.schedulePersist();
      } catch (err) {}
    },

    event(name) {
      if (!IS_TOP_FRAME) return;
      try {
        const e = this.ensureEntry();
        if (e.events.length >= BOOT_LOG_MAX_EVENTS) return;
        e.events.push(`+${this.elapsed()} ${name}`);
        this.schedulePersist();
      } catch (err) {}
    },

    error(where, err) {
      if (!IS_TOP_FRAME) return;
      try {
        const e = this.ensureEntry();
        if (e.errors.length >= BOOT_LOG_MAX_ERRORS) return;
        const msg = (err && err.message) ? `${err.name || 'Error'}: ${err.message}` : String(err);
        e.errors.push(`+${this.elapsed()} ${where}: ${msg.slice(0, 240)}`);
        this.schedulePersist();
      } catch (x) {}
    },

    // Snapshot of what the user should be seeing right now, logged as an event.
    check(label) {
      if (!IS_TOP_FRAME) return;
      try {
        const app = getLiveInstance();
        if (!app) {
          this.event(`${label}: no live instance`);
          return;
        }
        const parts = [];
        if (!app.host) {
          parts.push(app.storage && app.storage.isCurrentBlocked() ? 'site-disabled' : 'NO-HOST');
        } else {
          parts.push(app.host.isConnected ? 'host-in-dom' : 'HOST-DETACHED');
          try {
            const cs = getComputedStyle(app.host);
            if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') {
              parts.push(`HOST-HIDDEN(${cs.display}/${cs.visibility}/${cs.opacity})`);
            }
          } catch (e) {}
          if (!app.widgetEl || !app.shadow || !app.shadow.contains(app.widgetEl)) {
            parts.push('NO-WIDGET');
          } else {
            const r = app.widgetEl.getBoundingClientRect();
            const onScreen = r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 &&
              r.left < window.innerWidth && r.top < window.innerHeight;
            const folded = (app.widgetEl.className.match(/folded-\w+/) || [''])[0];
            parts.push(`widget ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} ${onScreen ? 'on-screen' : 'OFF-SCREEN'}${folded ? ' ' + folded : ''}`);
          }
        }
        const running = (app.modules || []).filter(m => m.running).map(m => m.id);
        parts.push(`running[${running.join(',')}]`);
        if (running.includes('ad-cleaner')) {
          const ac = (app.modules || []).find(m => m.id === 'ad-cleaner');
          if (ac && typeof ac.debugStatus === 'function') parts.push(ac.debugStatus());
        }
        if (running.includes('pagestream')) {
          const ps = (app.modules || []).find(m => m.id === 'pagestream');
          if (ps && typeof ps.debugStatus === 'function') parts.push(ps.debugStatus());
        }
        if (running.includes('browser-sync')) {
          const bs = (app.modules || []).find(m => m.id === 'browser-sync');
          if (bs && typeof bs.debugStatus === 'function') parts.push(bs.debugStatus());
        }
        if (running.includes('trad-to-simp')) {
          const ts = (app.modules || []).find(m => m.id === 'trad-to-simp');
          if (ts && typeof ts.debugStatus === 'function') parts.push(ts.debugStatus());
        }
        if (running.includes('prevent-redirect')) {
          const pr = (app.modules || []).find(m => m.id === 'prevent-redirect');
          // Asked over a DOM event, which also reaches a guard living in another JS world.
          const answer = pr && typeof pr._pingGuard === 'function' ? pr._pingGuard() : null;
          parts.push(`page-guard-${answer === 'on' ? 'ok' : (answer === 'off' ? 'OFF' : 'MISSING')}`);
          parts.push(pr && pr._navigateHandler ? 'nav-guard-on' : 'NAV-GUARD-OFF');
          if (pr && pr._cfg && pr._cfg.blockScripts !== 'off') parts.push(`gate=${pr._cfg.blockScripts} gated=${this.gated}`);
        }
        parts.push(`vis=${document.visibilityState}`);
        this.event(`${label}: ${parts.join(' ')}`);
      } catch (err) {
        this.error(`check ${label}`, err);
      }
    },

    schedulePersist() {
      if (this._persistTimer) return;
      this._persistTimer = setTimeout(() => {
        this._persistTimer = 0;
        this.persist();
      }, 150);
    },

    // A late-start timer purge can cancel the pending write; forget its id and schedule a new one.
    rearm() {
      this._persistTimer = 0;
      if (this.entry) this.schedulePersist();
    },

    // Writes are chained so one page never interleaves two read-modify-write cycles.
    persist() {
      if (!this.entry) return this._writing;
      if (this._persistTimer) {
        clearTimeout(this._persistTimer);
        this._persistTimer = 0;
      }
      this.entry.u = Date.now();
      const snapshot = JSON.parse(JSON.stringify(this.entry));
      this._writing = this._writing.then(async () => {
        try {
          window.localStorage.setItem(BOOT_LOG_MIRROR_KEY, JSON.stringify(this.merge([snapshot], this.readMirror())));
        } catch (e) {}
        try {
          const list = await BESAdapter.get(BOOT_LOG_KEY, [], 3000);
          await BESAdapter.set(BOOT_LOG_KEY, this.merge([snapshot], list));
        } catch (e) {}
      });
      return this._writing;
    },

    readMirror() {
      try {
        const raw = window.localStorage.getItem(BOOT_LOG_MIRROR_KEY);
        const list = raw ? JSON.parse(raw) : [];
        return Array.isArray(list) ? list : [];
      } catch (e) {
        return [];
      }
    },

    // Combines entry lists, keeping the most recently updated copy of each load, newest load first.
    merge(...lists) {
      const byId = new Map();
      for (const list of lists) {
        if (!Array.isArray(list)) continue;
        for (const e of list) {
          if (!e || !e.id) continue;
          const prev = byId.get(e.id);
          if (!prev || (e.u || 0) > (prev.u || 0)) byId.set(e.id, e);
        }
      }
      return Array.from(byId.values()).sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, BOOT_LOG_LIMIT);
    },

    async read() {
      await this.persist();
      const list = await BESAdapter.get(BOOT_LOG_KEY, [], 3000);
      return this.merge(list, this.readMirror());
    },

    async clear() {
      try { window.localStorage.removeItem(BOOT_LOG_MIRROR_KEY); } catch (e) {}
      await BESAdapter.set(BOOT_LOG_KEY, []);
    },

    // One-line status used by the Settings list and the copied report.
    statusOf(e) {
      const s = (e && e.stages) || {};
      if (s.skipped !== undefined) return 'skipped (another copy owns the page)';
      if (s.mounted !== undefined) return `shown ${s.mounted}ms`;
      if (s.blocked !== undefined) return 'site disabled';
      if (s.storage !== undefined) return 'stopped after settings load';
      return 'stopped at start';
    },

    // Plain-text report meant to be pasted into a bug report.
    async buildReport() {
      const entries = await this.read();
      const pad = (n) => String(n).padStart(2, '0');
      const fmt = (t) => {
        const d = new Date(t || 0);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      };
      const env = describeEnvironment();
      const lines = [
        `BESing debug log (v1.15.0), copied ${fmt(Date.now())}`,
        `UA: ${navigator.userAgent}`,
        `This copy: ${Object.entries(env).map(([k, v]) => `${k}=${v}`).join(' ')}`,
        `Times: "inject" is ms from navigation start until BESing began; stage and event times are ms after that.`,
        `${entries.length} loads, newest first:`,
        ''
      ];
      entries.forEach((e, i) => {
        const s = e.stages || {};
        const stageText = Object.entries(s).map(([k, v]) => `${k} ${v}`).join(', ');
        const here = this.entry && e.id === this.entry.id ? ' (this page)' : '';
        lines.push(`#${i + 1} ${fmt(e.t)} ${e.host || '?'} [${e.nav || '?'}] -- ${this.statusOf(e)}${here}`);
        const late = e.ready && e.ready !== 'loading' ? ' (LATE: page scripts had already run)' : '';
        const inject = e.injectMs !== undefined ? `inject ${e.injectMs}ms, ` : '';
        lines.push(`  ${inject}ready=${e.ready}${late}, vis=${e.vis || '?'}, v${e.v}`);
        lines.push(`  stages: ${stageText || 'none'}`);
        const info = e.info || {};
        if (Object.keys(info).length) {
          lines.push(`  info: ${Object.entries(info).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ')}`);
        }
        (e.events || []).forEach(ev => lines.push(`  ${ev}`));
        (e.errors || []).forEach(er => lines.push(`  ERROR ${er}`));
        lines.push('');
      });
      return lines.join('\n');
    }
  };

  // Short description of how this copy of BESing was loaded, for the boot log.
  function describeEnvironment() {
    const env = {};
    try {
      if (typeof GM_info !== 'undefined' && GM_info) {
        env.handler = `${GM_info.scriptHandler || '?'} ${GM_info.version || ''}`.trim();
        if (GM_info.injectInto) env.injectInto = GM_info.injectInto;
        if (GM_info.script) env.script = `${GM_info.script.name || '?'} ${GM_info.script.version || ''}`.trim();
      } else if (BESAdapter.isExt) {
        env.handler = 'BESing extension';
      } else {
        env.handler = 'none';
      }
      const win = (typeof unsafeWindow !== 'undefined' && unsafeWindow) || window;
      const loader = (typeof window !== 'undefined' && window.__BESING_LOADER_INFO__) || (win && win.__BESING_LOADER_INFO__);
      if (loader) env.loader = `stable ${loader.version || '?'} ${loader.source || '?'}`;
      env.storage = BESAdapter.isGM ? 'gm' : (BESAdapter.isExt ? 'ext' : 'local');
      env.frame = IS_TOP_FRAME ? 'top' : 'child';
    } catch (e) {}
    return env;
  }

  // Copies text from inside a tap or click handler, and must be called before that handler awaits
  // anything: WebKit only allows clipboard writes while the tap's user activation is live.
  // Resolves to the method the browser confirmed ('clipboard' or 'command'), or '' when none did.
  // GM_setClipboard is deliberately not used: it reports nothing, and Stay on iOS Edge accepts
  // the call without copying.
  async function copyTextToClipboard(text) {
    let pending = null;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        // Started synchronously so it carries the activation. It can also stay pending forever
        // when the browser withholds permission, so it is raced.
        pending = Promise.race([
          navigator.clipboard.writeText(text).then(() => true, () => false),
          new Promise(resolve => setTimeout(() => resolve(false), 1500))
        ]);
      }
    } catch (e) {
      pending = null;
    }
    if (!pending && copyViaCommand(text)) return 'command';
    if (pending && await pending) return 'clipboard';
    if (pending && copyViaCommand(text)) return 'command';
    return '';
  }

  // execCommand('copy') with the selection steps iOS needs (a range on the field plus
  // setSelectionRange). Returns the browser's answer, which is false when it refused.
  function copyViaCommand(text) {
    let ta = null;
    try {
      ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.contentEditable = 'true';
      ta.style.cssText = 'position:fixed;top:0;left:-9999px;width:2em;height:2em;padding:0;border:0;font-size:16px;';
      (document.body || document.documentElement).appendChild(ta);
      const range = document.createRange();
      range.selectNodeContents(ta);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      sel.removeAllRanges();
      return !!ok;
    } catch (e) {
      return false;
    } finally {
      if (ta) ta.remove();
    }
  }

  // Opens the system share sheet (iOS offers Copy, Notes, Messages). Like copying, it must be
  // called before the tap handler awaits. Resolves to 'shared', 'cancelled' or 'unavailable'.
  async function shareText(title, text) {
    if (!navigator.share) return 'unavailable';
    try {
      await navigator.share({ title, text });
      return 'shared';
    } catch (e) {
      return e && e.name === 'AbortError' ? 'cancelled' : 'unavailable';
    }
  }

  // Full-screen viewer for the debug log with large Copy and Share buttons, for touch devices where
  // selecting text in the small Settings panel is impractical. It is its own element with its own
  // shadow root, so it works even when the BESing icon never mounted on this load.
  function openBootLogViewer(report) {
    try {
      const old = document.getElementById('__besing_log_viewer__');
      if (old) old.remove();
      const host = document.createElement('besing-log-viewer');
      host.id = '__besing_log_viewer__';
      host.style.cssText = 'position:fixed !important;top:0 !important;left:0 !important;right:0 !important;bottom:0 !important;z-index:2147483647 !important;display:block !important;';
      (document.body || document.documentElement).appendChild(host);
      const root = host.attachShadow({ mode: 'open' });

      const style = document.createElement('style');
      style.textContent = `
        :host { all: initial; }
        .wrap { position: fixed; inset: 0; display: flex; flex-direction: column; gap: 10px; padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom)); background: #0b1120; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; box-sizing: border-box; }
        .bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
        .title { font-size: 16px; font-weight: 700; flex: 1 1 100%; }
        button, a.btn { flex: 1 1 0; min-height: 44px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.15); background: #1e293b; color: #e2e8f0; font-size: 15px; font-weight: 600; text-align: center; text-decoration: none; display: flex; align-items: center; justify-content: center; padding: 0 10px; cursor: pointer; font-family: inherit; }
        button.primary { background: linear-gradient(135deg, #0284c7, #2563eb); border-color: transparent; color: #fff; }
        .msg { font-size: 13px; min-height: 18px; color: #34d399; }
        .msg.warn { color: #fbbf24; }
        textarea { flex: 1; width: 100%; box-sizing: border-box; background: #020617; color: #e2e8f0; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px; padding: 10px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.45; resize: none; -webkit-user-select: text; user-select: text; }
      `;
      root.appendChild(style);

      const wrap = document.createElement('div');
      wrap.className = 'wrap';
      const bar = document.createElement('div');
      bar.className = 'bar';
      const title = document.createElement('div');
      title.className = 'title';
      title.textContent = 'BESing debug log';
      bar.appendChild(title);

      const msg = document.createElement('div');
      msg.className = 'msg';
      const say = (text, warn) => {
        msg.textContent = text;
        msg.className = warn ? 'msg warn' : 'msg';
      };

      const copyBtn = document.createElement('button');
      copyBtn.className = 'primary';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', async () => {
        const method = await copyTextToClipboard(report);
        BESBootLog.event(`log copy from viewer: ${method || 'failed'}`);
        if (method) say('Copied. Paste it into your message.');
        else say('This browser blocked copying. Use Share, or press and hold the text and choose Select All.', true);
      });
      bar.appendChild(copyBtn);

      if (navigator.share) {
        const shareBtn = document.createElement('button');
        shareBtn.textContent = 'Share';
        shareBtn.addEventListener('click', async () => {
          const result = await shareText('BESing debug log', report);
          if (result === 'unavailable') say('Sharing is not available here.', true);
        });
        bar.appendChild(shareBtn);
      }

      // Plain-text tab as a last resort; a real link, so popup guards do not treat it as a script popup.
      try {
        const url = URL.createObjectURL(new Blob([report], { type: 'text/plain;charset=utf-8' }));
        const tabLink = document.createElement('a');
        tabLink.className = 'btn';
        tabLink.href = url;
        tabLink.target = '_blank';
        tabLink.rel = 'noopener';
        tabLink.textContent = 'Open as Tab';
        bar.appendChild(tabLink);
      } catch (e) {}

      const closeBtn = document.createElement('button');
      closeBtn.textContent = 'Close';
      closeBtn.addEventListener('click', () => host.remove());
      bar.appendChild(closeBtn);

      const ta = document.createElement('textarea');
      ta.readOnly = true;
      ta.value = report;

      wrap.appendChild(bar);
      wrap.appendChild(msg);
      wrap.appendChild(ta);
      root.appendChild(wrap);
      return true;
    } catch (err) {
      BESBootLog.error('log viewer', err);
      return false;
    }
  }

  // 3. Pre-bundled Modules (Off by default, zero remote eval)
  const BUILTIN_MODULES = [
    // Module: Reading Assistant
    (() => {
      const mod = {
    id: 'reading-assistant',
    name: 'Reading Assistant',
    version: '1.0.0',
    description: 'Word count, read time, and quick heading outline.',
    category: 'Productivity',
    _dom: null,

    init() {
      this.destroy();
      const text = document.body ? document.body.innerText || '' : '';
      const words = text.trim().split(/\s+/).filter(Boolean).length;
      const readMin = Math.max(1, Math.ceil(words / 200));
      const headings = Array.from(document.querySelectorAll('h1, h2, h3')).filter(h => h.innerText.trim()).slice(0, 15);

      const badge = document.createElement('div');
      badge.id = 'besing-reading-assistant-badge';
      badge.style.cssText = `position:fixed;bottom:24px;left:24px;z-index:999980;background:rgba(15,23,42,0.88);backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,0.15);border-radius:9999px;padding:8px 16px;color:#e2e8f0;font-family:-apple-system,sans-serif;font-size:13px;font-weight:500;display:flex;align-items:center;gap:10px;box-shadow:0 8px 24px rgba(0,0,0,0.35);cursor:pointer;user-select:none;transition:all 0.2s ease;`;
      badge.innerHTML = `<span style="display:flex;align-items:center;gap:5px;color:#38bdf8;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>${readMin} min</span><span style="color:rgba(255,255,255,0.25);">|</span><span style="color:#94a3b8;">${words.toLocaleString()} words</span>${headings.length ? `<span style="background:rgba(56,189,248,0.15);color:#38bdf8;padding:2px 7px;border-radius:10px;font-size:11px;font-weight:600;">${headings.length} headings</span>` : ''}`;

      let popover = null;
      badge.onclick = (e) => {
        e.stopPropagation();
        if (popover) { popover.remove(); popover = null; return; }
        if (!headings.length) return;
        popover = document.createElement('div');
        popover.style.cssText = `position:fixed;bottom:74px;left:24px;width:300px;max-height:360px;overflow-y:auto;background:#0f172a;border:1px solid rgba(255,255,255,0.15);border-radius:12px;padding:14px;color:#f1f5f9;font-family:-apple-system,sans-serif;font-size:13px;box-shadow:0 16px 36px rgba(0,0,0,0.5);z-index:999981;`;
        popover.innerHTML = '<div style="font-weight:600;margin-bottom:8px;color:#38bdf8;font-size:12px;text-transform:uppercase;">Document Outline</div>';
        headings.forEach(h => {
          const item = document.createElement('div');
          const level = parseInt(h.tagName[1], 10);
          item.style.cssText = `padding:5px 8px;margin-bottom:2px;border-radius:6px;cursor:pointer;padding-left:${(level-1)*12 + 6}px;color:${level===1?'#f8fafc':(level===2?'#cbd5e1':'#94a3b8')};font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;`;
          item.textContent = h.innerText.trim();
          item.onmouseenter = () => item.style.background = 'rgba(255,255,255,0.08)';
          item.onmouseleave = () => item.style.background = 'transparent';
          item.onclick = (ev) => {
            ev.stopPropagation();
            h.scrollIntoView({ behavior: 'smooth', block: 'start' });
            popover.remove(); popover = null;
          };
          popover.appendChild(item);
        });
        document.body.appendChild(popover);
        this._popover = popover;
        const closeDoc = () => { if (popover) { popover.remove(); popover = null; } this._popover = null; document.removeEventListener('click', closeDoc); };
        setTimeout(() => document.addEventListener('click', closeDoc), 50);
      };

      document.body.appendChild(badge);
      this._dom = badge;
    },

    destroy() {
      if (this._popover) { this._popover.remove(); this._popover = null; }
      if (this._dom) { this._dom.remove(); this._dom = null; }
      const b = document.getElementById('besing-reading-assistant-badge');
      if (b) b.remove();
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><path d=\"M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z\"></path><path d=\"M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z\"></path></svg>";
      mod.author = "BESing Team";
      mod.category = "Productivity";
      return mod;
    })(),

    // Module: Page Text Zoom
    (() => {
      const mod = {
    id: 'text-size-control',
    name: 'Page Text Zoom',
    version: '1.2.0',
    description: 'Scales text and page zoom beyond 200% for comfortable reading.',
    category: 'Accessibility',
    _styleNode: null,
    _adoptedSheet: null,
    _origMap: null,
    _touchedEls: null,
    _observer: null,
    _scanTimer: null,
    _config: {
      fontSizePercent: 125,
      mode: 'hybrid' // 'hybrid' | 'text-only' | 'zoom'
    },

    SKIP_TAGS: new Set([
      'SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'TITLE', 'HEAD',
      'SVG', 'PATH', 'CANVAS', 'IMG', 'VIDEO', 'AUDIO', 'IFRAME', 'OBJECT',
      'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'BESING-HOST', 'BESING-LOG-VIEWER'
    ]),

    _isIOSWebKit() {
      const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      const maxTouch = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) ? navigator.maxTouchPoints : 0;
      return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouch > 1);
    },

    _setCss(cssText) {
      // Prefer constructed stylesheets (immune to strict style-src CSP), falling back to <style>.
      try {
        if (typeof CSSStyleSheet !== 'undefined' && document.adoptedStyleSheets) {
          if (!this._adoptedSheet) {
            this._adoptedSheet = new CSSStyleSheet();
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, this._adoptedSheet];
          }
          this._adoptedSheet.replaceSync(cssText || '');
          if (this._styleNode) {
            this._styleNode.remove();
            this._styleNode = null;
          }
          return;
        }
      } catch (e) {}

      if (!this._styleNode) {
        const style = document.createElement('style');
        style.id = 'besing-text-size-style';
        (document.head || document.documentElement).appendChild(style);
        this._styleNode = style;
      }
      this._styleNode.textContent = cssText || '';
    },

    _clearCss() {
      if (this._adoptedSheet) {
        try {
          this._adoptedSheet.replaceSync('');
          if (document.adoptedStyleSheets) {
            document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== this._adoptedSheet);
          }
        } catch (e) {}
        this._adoptedSheet = null;
      }
      if (this._styleNode) {
        this._styleNode.remove();
        this._styleNode = null;
      }
      const s = document.getElementById('besing-text-size-style');
      if (s) s.remove();
    },

    _isBesingNode(el) {
      if (!el || el.nodeType !== 1) return true;
      const id = el.id || '';
      if (id === '__besing_root__' || id === 'besing-zapper-hud' || id === 'pagestream-status-toast' || id.startsWith('besing-')) return true;
      if (el.closest && el.closest('besing-host, besing-log-viewer, #__besing_root__, #besing-zapper-hud')) return true;
      return false;
    },

    _hasDirectText(el) {
      for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim().length > 0) return true;
      }
      return false;
    },

    _scaleProportionalRoot(root, scale) {
      if (!root) return;
      if (!this._origMap) this._origMap = new WeakMap();
      if (!this._touchedEls) this._touchedEls = new Set();

      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      const targets = [];
      let count = 0;
      const MAX_SCAN = 4000;

      let node = walker.currentNode;
      while (node && count < MAX_SCAN) {
        if (node.nodeType === 1) {
          const tag = node.tagName;
          if (!this.SKIP_TAGS.has(tag) && !this._isBesingNode(node)) {
            if (this._hasDirectText(node)) {
              targets.push(node);
            }
          }
          count++;
        }
        node = walker.nextNode();
      }

      // Measure first (avoids layout thrashing from interleaved read/write), then apply.
      const toWrite = [];
      for (let i = 0; i < targets.length; i++) {
        const el = targets[i];
        let rec = this._origMap.get(el);
        if (!rec) {
          const cs = window.getComputedStyle(el);
          const px = parseFloat(cs && cs.fontSize);
          if (!Number.isFinite(px) || px < 6 || px > 120) continue;
          const lhPx = parseFloat(cs && cs.lineHeight);
          rec = {
            origPx: px,
            origLhPx: Number.isFinite(lhPx) ? lhPx : null,
            inlineFs: el.style.getPropertyValue('font-size'),
            inlineFsPrio: el.style.getPropertyPriority('font-size'),
            inlineLh: el.style.getPropertyValue('line-height'),
            inlineLhPrio: el.style.getPropertyPriority('line-height')
          };
          this._origMap.set(el, rec);
        }
        toWrite.push([el, rec]);
      }

      for (let i = 0; i < toWrite.length; i++) {
        const el = toWrite[i][0];
        const rec = toWrite[i][1];
        const nextPx = Math.min(96, Math.max(8, rec.origPx * scale));
        el.style.setProperty('font-size', `${nextPx.toFixed(2)}px`, 'important');
        if (scale > 1.05 && rec.origLhPx !== null && rec.origLhPx < nextPx * 1.35) {
          el.style.setProperty('line-height', `${(nextPx * 1.55).toFixed(2)}px`, 'important');
        }
        this._touchedEls.add(el);
      }
    },

    _restoreProportional() {
      if (this._observer) {
        this._observer.disconnect();
        this._observer = null;
      }
      if (this._scanTimer) {
        clearTimeout(this._scanTimer);
        this._scanTimer = null;
      }
      if (this._touchedEls && this._origMap) {
        this._touchedEls.forEach(el => {
          const rec = this._origMap.get(el);
          if (!rec) return;
          if (rec.inlineFs) el.style.setProperty('font-size', rec.inlineFs, rec.inlineFsPrio || '');
          else el.style.removeProperty('font-size');
          if (rec.inlineLh) el.style.setProperty('line-height', rec.inlineLh, rec.inlineLhPrio || '');
          else el.style.removeProperty('line-height');
        });
        this._touchedEls.clear();
      }
    },

    _watchDynamicContent(scale) {
      this._currentScale = scale;
      if (this._observer || !document.body) return;
      const self = this;
      this._observer = new MutationObserver((mutations) => {
        let added = false;
        for (let i = 0; i < mutations.length; i++) {
          const list = mutations[i].addedNodes;
          for (let j = 0; j < list.length; j++) {
            const n = list[j];
            if (n.nodeType === 1 && !self._isBesingNode(n)) {
              added = true;
              break;
            }
          }
          if (added) break;
        }
        if (!added) return;
        if (self._scanTimer) clearTimeout(self._scanTimer);
        self._scanTimer = setTimeout(() => {
          self._scanTimer = null;
          if (document.body && self._currentScale && self._currentScale !== 1) {
            self._scaleProportionalRoot(document.body, self._currentScale);
          }
        }, 180);
      });
      this._observer.observe(document.body, { childList: true, subtree: true });
    },

    init(cfg) {
      this.destroy();
      if (cfg && typeof cfg === 'object') {
        this._config = { ...this._config, ...cfg };
      }
      this.applySize();
    },

    onConfigChange(cfg) {
      if (cfg && typeof cfg === 'object') {
        this._config = { ...this._config, ...cfg };
      }
      this.applySize();
    },

    applySize() {
      const percent = Math.max(70, Math.min(400, Number(this._config.fontSizePercent) || 125));
      const scale = percent / 100;
      const mode = this._config.mode || 'hybrid';
      const counterScale = (1 / scale).toFixed(4);
      const isIOS = this._isIOSWebKit();

      if (percent === 100) {
        document.documentElement.style.zoom = '';
        this._restoreProportional();
        this._clearCss();
        return;
      }

      // On iOS/iPadOS Safari, CSS `zoom` on <html> is counter-scaled by WebKit, so Smart Hybrid
      // routes to true proportional font scaling (same engine as Text Only, without breaking layout).
      if (mode === 'text-only' || (mode === 'hybrid' && isIOS)) {
        document.documentElement.style.zoom = '';
        this._setCss(`
          html, body {
            -webkit-text-size-adjust: 100% !important;
            text-size-adjust: 100% !important;
          }
          #__besing_root__, #besing-zapper-hud, #pagestream-status-toast {
            -webkit-text-size-adjust: 100% !important;
            text-size-adjust: 100% !important;
          }
        `);
        if (document.body) {
          this._scaleProportionalRoot(document.body, scale);
          this._watchDynamicContent(scale);
        } else {
          document.addEventListener('DOMContentLoaded', () => {
            if (document.body) {
              this._scaleProportionalRoot(document.body, scale);
              this._watchDynamicContent(scale);
            }
          }, { once: true });
        }
      } else if (mode === 'zoom') {
        // Standard Page Zoom (desktop Chromium/Edge full-layout zoom)
        this._restoreProportional();
        document.documentElement.style.zoom = scale;
        this._setCss(`
          html, body {
            -webkit-text-size-adjust: ${percent}% !important;
            text-size-adjust: ${percent}% !important;
          }
          #__besing_root__, #besing-zapper-hud, #pagestream-status-toast {
            zoom: ${counterScale} !important;
            -webkit-text-size-adjust: 100% !important;
            text-size-adjust: 100% !important;
          }
        `);
      } else {
        // Desktop Smart Hybrid (Chromium/Edge): Page zoom + guaranteed paragraph autosize unlock
        this._restoreProportional();
        document.documentElement.style.zoom = scale;
        this._setCss(`
          html, body {
            -webkit-text-size-adjust: ${percent}% !important;
            text-size-adjust: ${percent}% !important;
          }
          #content, #content p, #txtContent, #txtContent p,
          .chaptercontent, .chaptercontent p, .showtxt, .showtxt p,
          .read-content, .read-content p, article p, .novel-content,
          .entry-content p, .post-content p, .article-content p, p {
            -webkit-text-size-adjust: ${percent}% !important;
            text-size-adjust: ${percent}% !important;
          }
          #__besing_root__, #besing-zapper-hud, #pagestream-status-toast {
            zoom: ${counterScale} !important;
            -webkit-text-size-adjust: 100% !important;
            text-size-adjust: 100% !important;
          }
        `);
      }
    },

    destroy() {
      document.documentElement.style.zoom = '';
      this._restoreProportional();
      this._clearCss();
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><path d=\"M4 7V4h16v3M9 20h6M12 4v16\"/></svg>";
      mod.author = "BESing Team";
      mod.category = "Accessibility";
      return mod;
    })(),

    // Module: Force Copy
    (() => {
      const mod = {
    id: 'force-copy',
    name: 'Force Copy',
    version: '1.0.0',
    description: 'Unlocks disabled text selection, copy, paste, and right-click.',
    category: 'Tools',
    _styleNode: null,
    _listeners: [],
    _interval: null,
    _config: {
      allowSelect: true,
      allowCopy: true,
      allowPaste: true,
      allowContextMenu: true
    },

    init(cfg) {
      this.destroy();
      if (cfg && typeof cfg === 'object') {
        this._config = { ...this._config, ...cfg };
      }

      // 1. Force enable CSS user-select
      this._injectStyle();

      // 2. Attach capture listeners to block website event prevention
      this._attachCaptureInterceptors();

      // 3. Clear legacy inline event handlers
      this._clearInlineHandlers();

      // 4. Periodic check to neutralize dynamic re-binding
      this._interval = setInterval(() => this._clearInlineHandlers(), 2000);
    },

    _injectStyle() {
      if (!this._styleNode) {
        const style = document.createElement('style');
        style.id = 'besing-force-copy-style';
        style.textContent = `
          *, *::before, *::after {
            -webkit-user-select: text !important;
            -moz-user-select: text !important;
            -ms-user-select: text !important;
            user-select: text !important;
            -webkit-touch-callout: default !important;
          }
          input, textarea, [contenteditable="true"] {
            -webkit-user-select: auto !important;
            user-select: auto !important;
          }
        `;
        (document.head || document.documentElement).appendChild(style);
        this._styleNode = style;
      }
    },

    _attachCaptureInterceptors() {
      const handleCapture = (e) => {
        const type = e.type;
        if (type === 'copy' || type === 'cut') {
          if (this._config.allowCopy) e.stopImmediatePropagation();
        } else if (type === 'paste') {
          if (this._config.allowPaste) e.stopImmediatePropagation();
        } else if (type === 'contextmenu') {
          if (this._config.allowContextMenu) e.stopImmediatePropagation();
        } else if (type === 'selectstart' || type === 'selectionchange' || type === 'dragstart') {
          if (this._config.allowSelect) e.stopImmediatePropagation();
        }
      };

      const handleKeydown = (e) => {
        const key = (e.key || '').toLowerCase();
        if (e.ctrlKey || e.metaKey) {
          if (['c', 'x', 'a'].includes(key) && this._config.allowCopy) {
            e.stopImmediatePropagation();
          } else if (key === 'v' && this._config.allowPaste) {
            e.stopImmediatePropagation();
          }
        }
      };

      const events = ['copy', 'cut', 'paste', 'contextmenu', 'selectstart', 'dragstart'];
      events.forEach(evt => {
        window.addEventListener(evt, handleCapture, { capture: true, passive: false });
        document.addEventListener(evt, handleCapture, { capture: true, passive: false });
        this._listeners.push({ target: window, event: evt, fn: handleCapture });
        this._listeners.push({ target: document, event: evt, fn: handleCapture });
      });

      window.addEventListener('keydown', handleKeydown, { capture: true, passive: false });
      this._listeners.push({ target: window, event: 'keydown', fn: handleKeydown });
    },

    _clearInlineHandlers() {
      const events = ['oncopy', 'oncut', 'onpaste', 'oncontextmenu', 'onselectstart', 'ondragstart', 'onmousedown', 'onmouseup'];
      events.forEach(evt => {
        try {
          if (document[evt]) document[evt] = null;
          if (document.body && document.body[evt]) document.body[evt] = null;
        } catch (e) {}
      });
    },

    onConfigChange(cfg) {
      if (cfg && typeof cfg === 'object') {
        this._config = { ...this._config, ...cfg };
      }
    },

    destroy() {
      if (this._interval) {
        clearInterval(this._interval);
        this._interval = null;
      }
      this._listeners.forEach(l => {
        try { l.target.removeEventListener(l.event, l.fn, { capture: true }); } catch (e) {}
      });
      this._listeners = [];

      if (this._styleNode) {
        this._styleNode.remove();
        this._styleNode = null;
      }
      const s = document.getElementById('besing-force-copy-style');
      if (s) s.remove();
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\"></path><rect x=\"8\" y=\"2\" width=\"8\" height=\"4\" rx=\"1\" ry=\"1\"></rect><path d=\"M9 14h6M9 18h4\"></path></svg>";
      mod.author = "BESing Team";
      mod.category = "Tools";
      return mod;
    })(),

    // Module: Page Color
    (() => {
      const mod = {
    id: 'color-change',
    name: 'Page Color',
    version: '1.5.0',
    description: 'Color profiles, brightness, warmth, and text color presets.',
    category: 'Visual',
    _bgSheet: null,
    _bgStyle: null,
    _brightnessOverlay: null,
    _warmthOverlay: null,
    _textColorSheet: null,
    _textColorStyle: null,
    _config: {
      brightnessEnabled: false,
      brightness: 0, // -100 (lighten) to +100 (darken)
      warmthEnabled: false,
      warmth: 35, // 0..100 warm amber blue-light filter
      preset: 'eye-protect',
      customColor: '#cce8cf',
      textColor: 'default',
      customTextColor: '#ffffff',
      activeProfile: '',
      profiles: []
    },

    DEFAULT_PROFILES: [
      {
        id: 'eye',
        name: 'EYE',
        builtin: true,
        preset: 'eye-protect',
        customColor: '#cce8cf',
        textColor: 'black',
        customTextColor: '#0f172a',
        brightnessEnabled: false,
        brightness: 0,
        warmthEnabled: false,
        warmth: 0
      },
      {
        id: 'night',
        name: 'NIGHT',
        builtin: true,
        preset: 'custom',
        customColor: '#222428',
        textColor: 'custom',
        customTextColor: '#e5e7eb',
        brightnessEnabled: false,
        brightness: 0,
        warmthEnabled: false,
        warmth: 0
      }
    ],

    PRESETS: {
      'none': { name: 'Original', color: 'transparent', overlay: 'transparent' },
      'eye-protect': { name: 'Eye Green', color: '#cce8cf', overlay: 'rgba(204, 232, 207, 0.45)' },
      'old-paper': { name: 'Old Paper', color: '#f4ecd8', overlay: 'rgba(244, 236, 216, 0.48)' },
      'dark': { name: 'Dark', color: '#18181b', overlay: 'rgba(24, 24, 27, 0.65)' },
      'soft-sepia': { name: 'Sepia', color: '#eee4cd', overlay: 'rgba(238, 228, 205, 0.42)' },
      'cool-mint': { name: 'Cool Mint', color: '#e0f2fe', overlay: 'rgba(224, 242, 254, 0.42)' }
    },

    TEXT_COLORS: {
      'default': { name: 'Original', color: 'transparent', text: null, border: '#475569' },
      'white': { name: 'White', color: '#ffffff', text: '#ffffff', border: '#f8fafc' },
      'black': { name: 'Black', color: '#0f172a', text: '#0f172a', border: '#0f172a' },
      'charcoal': { name: 'Charcoal', color: '#334155', text: '#334155', border: '#64748b' },
      'gray': { name: 'Gray', color: '#94a3b8', text: '#94a3b8', border: '#94a3b8' },
      'amber': { name: 'Cream', color: '#fef3c7', text: '#fef3c7', border: '#fde68a' }
    },

    _normalizeConfig(cfg) {
      const merged = { ...this._config, ...(cfg && typeof cfg === 'object' ? cfg : {}) };
      if (cfg && cfg.brightnessEnabled === undefined && Number(cfg.brightness) !== 0 && !isNaN(Number(cfg.brightness))) {
        merged.brightnessEnabled = true;
      }
      return merged;
    },

    init(cfg) {
      this.destroy();
      this._config = this._normalizeConfig(cfg);
      this._createOverlays();
      this.applyConfig();
    },

    _createOverlays() {
      const mountRoot = document.documentElement || document.body;
      if (!mountRoot) return;

      if (!this._brightnessOverlay) {
        const bLayer = document.createElement('div');
        bLayer.id = 'besing-bg-brightness-overlay';
        bLayer.style.cssText = 'position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483630!important;display:none;transition:background-color 0.15s ease,opacity 0.15s ease!important;';
        mountRoot.appendChild(bLayer);
        this._brightnessOverlay = bLayer;
      }

      if (!this._warmthOverlay) {
        const wLayer = document.createElement('div');
        wLayer.id = 'besing-warmth-overlay';
        wLayer.style.cssText = 'position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483635!important;mix-blend-mode:multiply!important;display:none;transition:background-color 0.2s ease!important;';
        mountRoot.appendChild(wLayer);
        this._warmthOverlay = wLayer;
      }
    },

    onConfigChange(cfg) {
      this._config = this._normalizeConfig(cfg);
      this.applyConfig();
    },

    _applySheet(sheetProp, styleProp, styleId, css) {
      try {
        if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in document) {
          if (!this[sheetProp]) this[sheetProp] = new CSSStyleSheet();
          this[sheetProp].replaceSync(css);
          if (!document.adoptedStyleSheets.includes(this[sheetProp])) {
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, this[sheetProp]];
          }
          return;
        }
      } catch (e) {
        this[sheetProp] = null;
      }
      if (!this[styleProp]) {
        const s = document.createElement('style');
        s.id = styleId;
        (document.head || document.documentElement).appendChild(s);
        this[styleProp] = s;
      }
      this[styleProp].textContent = css;
    },

    _clearSheet(sheetProp, styleProp, styleId) {
      if (this[sheetProp]) {
        try {
          document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== this[sheetProp]);
        } catch (e) {}
        this[sheetProp] = null;
      }
      if (this[styleProp]) {
        this[styleProp].remove();
        this[styleProp] = null;
      }
      const s = document.getElementById(styleId);
      if (s) s.remove();
    },

    applyConfig() {
      this._createOverlays();

      const presetKey = this._config.preset || 'none';
      let presetColor = null;

      if (presetKey === 'custom') {
        presetColor = (this._config.customColor || '#cce8cf').trim();
      } else if (this.PRESETS[presetKey] && presetKey !== 'none') {
        presetColor = this.PRESETS[presetKey].color;
      }

      // True CSS background layer (painted behind text & media, never an overlay covering text).
      if (presetColor && presetColor !== 'transparent') {
        this._applySheet('_bgSheet', '_bgStyle', 'besing-bg-color-style', `
          html, body {
            background-color: ${presetColor} !important;
            background-image: none !important;
          }
          body :where(
            main, article, section, aside, footer, p, ul, ol, li, dl, dt, dd,
            blockquote, pre, table, thead, tbody, tfoot, tr, td, th,
            figure, figcaption, details, summary, form, fieldset, span, a
          ):not([id^="besing-"]):not([id="pagestream-status-toast"]):not([class*="besing-"]),
          body div:not([id^="besing-"]):not([id="pagestream-status-toast"]):not([class*="besing-"]):not([role="dialog"]):not([role="menu"]) {
            background-color: transparent !important;
          }
          body :where(
            main, article, section,
            #content, #txtContent, .chaptercontent, .showtxt, .read-content, .entry-content, .post-content, .article-content
          ):not([id^="besing-"]):not([class*="besing-"]) {
            background-image: none !important;
          }
          body :where(header, nav, dialog, [role="dialog"], [role="menu"]):not([id^="besing-"]):not([class*="besing-"]) {
            background-color: ${presetColor} !important;
          }
        `);
      } else {
        this._clearSheet('_bgSheet', '_bgStyle', 'besing-bg-color-style');
      }

      // Brightness dragger (with independent on/off switch)
      const bEnabled = Boolean(this._config.brightnessEnabled);
      const bVal = Math.max(-100, Math.min(100, Number(this._config.brightness) || 0));
      if (this._brightnessOverlay) {
        if (bEnabled && bVal < 0) {
          const factor = Math.min(0.88, (Math.abs(bVal) / 100) * 0.95).toFixed(3);
          this._brightnessOverlay.style.display = 'block';
          this._brightnessOverlay.style.backgroundColor = `rgba(255, 255, 255, ${factor})`;
          this._brightnessOverlay.style.mixBlendMode = 'screen';
        } else if (bEnabled && bVal > 0) {
          const factor = Math.min(0.92, (bVal / 100) * 0.96).toFixed(3);
          this._brightnessOverlay.style.display = 'block';
          this._brightnessOverlay.style.backgroundColor = `rgba(0, 0, 0, ${factor})`;
          this._brightnessOverlay.style.mixBlendMode = 'normal';
        } else {
          this._brightnessOverlay.style.display = 'none';
          this._brightnessOverlay.style.backgroundColor = 'transparent';
        }
      }

      // Warmth dragger (warm amber blue-light filter with independent on/off switch)
      const wEnabled = Boolean(this._config.warmthEnabled);
      const wVal = Math.max(0, Math.min(100, Number(this._config.warmth) || 0));
      if (this._warmthOverlay) {
        if (wEnabled && wVal > 0) {
          const alpha = (0.04 + (wVal / 100) * 0.38).toFixed(3);
          this._warmthOverlay.style.display = 'block';
          this._warmthOverlay.style.backgroundColor = `rgba(255, 148, 36, ${alpha})`;
        } else {
          this._warmthOverlay.style.display = 'none';
          this._warmthOverlay.style.backgroundColor = 'transparent';
        }
      }

      // Text Color
      const tKey = this._config.textColor || 'default';
      let resolvedTextColor = null;
      if (tKey === 'custom') {
        resolvedTextColor = this._config.customTextColor || '#ffffff';
      } else if (this.TEXT_COLORS[tKey] && tKey !== 'default') {
        resolvedTextColor = this.TEXT_COLORS[tKey].text;
      }

      if (resolvedTextColor) {
        this._applySheet('_textColorSheet', '_textColorStyle', 'besing-text-color-style', `
          body,
          body *:not(besing-host):not(besing-log-viewer):not(#__besing_root__):not(#__besing_root__ *):not([id^="besing-"]):not([id="pagestream-status-toast"]):not([class*="besing-"]):not(input):not(textarea):not(select):not(button),
          p:not(#__besing_root__ *), span:not(#__besing_root__ *),
          a:not(#__besing_root__ *), li:not(#__besing_root__ *),
          h1:not(#__besing_root__ *), h2:not(#__besing_root__ *), h3:not(#__besing_root__ *),
          h4:not(#__besing_root__ *), h5:not(#__besing_root__ *), h6:not(#__besing_root__ *),
          article:not(#__besing_root__ *), section:not(#__besing_root__ *), blockquote:not(#__besing_root__ *),
          #content:not(#__besing_root__ *), #content *:not(#__besing_root__ *):not(input):not(textarea):not(button),
          #txtContent:not(#__besing_root__ *), #txtContent *:not(#__besing_root__ *):not(input):not(textarea):not(button),
          .chaptercontent:not(#__besing_root__ *), .chaptercontent *:not(#__besing_root__ *):not(input):not(textarea):not(button),
          .showtxt:not(#__besing_root__ *), .showtxt *:not(#__besing_root__ *):not(input):not(textarea):not(button),
          .read-content:not(#__besing_root__ *), .read-content *:not(#__besing_root__ *):not(input):not(textarea):not(button),
          .entry-content:not(#__besing_root__ *), .entry-content *:not(#__besing_root__ *):not(input):not(textarea):not(button) {
            color: ${resolvedTextColor} !important;
          }
        `);
      } else {
        this._clearSheet('_textColorSheet', '_textColorStyle', 'besing-text-color-style');
      }
    },

    destroy() {
      [this._brightnessOverlay, this._warmthOverlay].forEach(el => {
        if (el) el.remove();
      });
      this._brightnessOverlay = null;
      this._warmthOverlay = null;
      this._clearSheet('_bgSheet', '_bgStyle', 'besing-bg-color-style');
      this._clearSheet('_textColorSheet', '_textColorStyle', 'besing-text-color-style');
      ['besing-bg-preset-overlay', 'besing-bg-brightness-overlay', 'besing-warmth-overlay', 'besing-night-dimmer-overlay'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.remove();
      });
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><circle cx=\"12\" cy=\"12\" r=\"5\"/><path d=\"M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42\"/></svg>";
      mod.author = "BESing Team";
      mod.category = "Visual";
      return mod;
    })(),

    // Module: Page Copy
    (() => {
      const mod = {
    id: 'quick-copy',
    name: 'Page Copy',
    version: '2.0.0',
    activationMode: 'none',
    description: 'Copy link, Markdown, HTML, or full WARC archive with media.',
    category: 'Tools',
    MAX_CLIPBOARD_HTML_BYTES: 1500000,
    MAX_WARC_ASSETS: 60,
    MAX_WARC_TOTAL_BYTES: 25 * 1024 * 1024,

    _manager() {
      const inst = (typeof window !== 'undefined' && window.__BESING_INSTANCE__) ||
                   (typeof unsafeWindow !== 'undefined' && unsafeWindow.__BESING_INSTANCE__);
      return inst && !inst.disposed ? inst : null;
    },

    _slug(ext) {
      const base = (document.title || window.location.hostname || 'page')
        .toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fff]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'page';
      const stamp = new Date().toISOString().slice(0, 10);
      return `${base}-${stamp}.${ext}`;
    },

    async _copyText(text) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (e) {}
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (e) {
        return false;
      }
    },

    async _promptSaveFile(blob, filename, mimeType) {
      const mgr = this._manager();
      if (mgr) mgr._suppressOutsideCloseUntil = Date.now() + 800;

      // Prefer native Save As dialog when available so user can cancel cleanly if they only wanted clipboard.
      if (typeof window.showSaveFilePicker === 'function') {
        try {
          const ext = '.' + (filename.split('.').pop() || 'txt');
          const handle = await window.showSaveFilePicker({
            suggestedName: filename,
            types: [{ description: ext.toUpperCase().slice(1) + ' File', accept: { [mimeType || 'application/octet-stream']: [ext] } }]
          });
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          return { saved: true, cancelled: false };
        } catch (err) {
          if (err && err.name === 'AbortError') return { saved: false, cancelled: true };
        }
      }

      // Universal fallback (iOS Safari, mobile browsers, Firefox)
      try {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        a.addEventListener('click', (ev) => ev.stopPropagation());
        const host = (mgr && mgr.shadow) ? mgr.shadow : (document.body || document.documentElement);
        host.appendChild(a);
        a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 2000);
        return { saved: true, cancelled: false };
      } catch (e) {
        return { saved: false, cancelled: false, error: e.message || String(e) };
      }
    },

    // 1. Copy Markdown link: [Title](URL)
    async copyLink() {
      const title = (document.title || window.location.hostname || 'Untitled').replace(/[\[\]]/g, '').trim();
      const md = `[${title}](${window.location.href})`;
      const ok = await this._copyText(md);
      return { ok, text: md, msg: ok ? 'Copied link.' : 'Copy blocked by browser.' };
    },

    // Convert DOM subtree to clean text-only Markdown (omitting media, scripts, nav, and BESing UI).
    _extractMarkdown() {
      const root = document.querySelector('article, main, [role="main"]') || document.body || document.documentElement;
      const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA']);
      const skipClosest = (el) => el.id === '__besing_root__' || el.tagName === 'BESING-HOST' || (el.id && el.id.startsWith('besing-'));

      const walk = (node, listDepth = 0) => {
        if (!node) return '';
        if (node.nodeType === 3) {
          return (node.nodeValue || '').replace(/\s+/g, ' ');
        }
        if (node.nodeType !== 1) return '';
        if (skipTags.has(node.tagName) || skipClosest(node)) return '';
        if (node.hidden || node.getAttribute('aria-hidden') === 'true') return '';

        const tag = node.tagName;
        const inner = () => Array.from(node.childNodes).map(c => walk(c, listDepth)).join('');

        if (/^H[1-6]$/.test(tag)) {
          const t = inner().trim();
          return t ? `\n\n${'#'.repeat(Number(tag[1]))} ${t}\n\n` : '';
        }
        if (tag === 'PRE') {
          const code = (node.textContent || '').replace(/\n+$/, '');
          return code ? `\n\n\`\`\`\n${code}\n\`\`\`\n\n` : '';
        }
        if (tag === 'CODE') {
          const t = (node.textContent || '').trim();
          return t ? `\`${t.replace(/`/g, "'")}\`` : '';
        }
        if (tag === 'BLOCKQUOTE') {
          const t = inner().trim();
          return t ? `\n\n${t.split('\n').map(l => `> ${l}`).join('\n')}\n\n` : '';
        }
        if (tag === 'A') {
          const t = inner().trim();
          const href = node.href || '';
          if (!t) return '';
          if (/^https?:\/\//i.test(href)) return `[${t}](${href})`;
          return t;
        }
        if (tag === 'STRONG' || tag === 'B') {
          const t = inner().trim();
          return t ? `**${t}**` : '';
        }
        if (tag === 'EM' || tag === 'I') {
          const t = inner().trim();
          return t ? `*${t}*` : '';
        }
        if (tag === 'BR') return '\n';
        if (tag === 'HR') return '\n\n---\n\n';
        if (tag === 'LI') {
          const indent = '  '.repeat(Math.max(0, listDepth - 1));
          const t = Array.from(node.childNodes).map(c => walk(c, listDepth)).join('').trim();
          return t ? `${indent}- ${t}\n` : '';
        }
        if (tag === 'UL' || tag === 'OL') {
          const items = Array.from(node.childNodes).map(c => walk(c, listDepth + 1)).join('');
          return items ? `\n${items}\n` : '';
        }
        if (tag === 'P' || tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE' || tag === 'HEADER' || tag === 'TR') {
          const t = inner().trim();
          return t ? `\n\n${t}\n\n` : '';
        }
        if (tag === 'TD' || tag === 'TH') {
          const t = inner().trim();
          return t ? `${t} | ` : '';
        }
        return inner();
      };

      const title = (document.title || window.location.hostname || 'Untitled').trim();
      const bodyMd = walk(root, 0)
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      return `# ${title}\n\nSource: ${window.location.href}\n\n${bodyMd}\n`;
    },

    // 2. Copy text-only Markdown to clipboard + prompt file save (.md)
    async copyMarkdown() {
      const md = this._extractMarkdown();
      const copied = await this._copyText(md);
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const saveRes = await this._promptSaveFile(blob, this._slug('md'), 'text/markdown');
      const kb = (blob.size / 1024).toFixed(1);
      if (saveRes.cancelled) {
        return { ok: copied, msg: copied ? `Copied Markdown (${kb} KB). Save dismissed.` : 'Save cancelled.' };
      }
      return { ok: true, msg: `${copied ? 'Copied & saved' : 'Saved'} Markdown (${kb} KB).` };
    },

    _serializeCleanHtml() {
      const clone = document.documentElement.cloneNode(true);
      clone.querySelectorAll('#__besing_root__, besing-host, #besing-bg-preset-overlay, #besing-bg-brightness-overlay, #besing-night-dimmer-overlay, #besing-text-color-style, #besing-text-size-style, #besing-ad-cleaner-style').forEach(el => el.remove());
      return '<!DOCTYPE html>\n' + clone.outerHTML;
    },

    // 3. Copy HTML to clipboard (if <= 1.5 MB) + prompt file save (.html)
    async copyHtml() {
      const html = this._serializeCleanHtml();
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      let copied = false;
      let tooLarge = false;
      if (blob.size <= this.MAX_CLIPBOARD_HTML_BYTES) {
        copied = await this._copyText(html);
      } else {
        tooLarge = true;
      }
      const saveRes = await this._promptSaveFile(blob, this._slug('html'), 'text/html');
      const kb = (blob.size / 1024).toFixed(1);
      if (saveRes.cancelled) {
        if (tooLarge) return { ok: false, msg: `HTML too large for clipboard (${kb} KB). Save dismissed.` };
        return { ok: copied, msg: copied ? `Copied HTML (${kb} KB). Save dismissed.` : 'Save cancelled.' };
      }
      if (tooLarge) return { ok: true, msg: `Saved HTML (${kb} KB, skipped clipboard size limit).` };
      return { ok: true, msg: `${copied ? 'Copied & saved' : 'Saved'} HTML (${kb} KB).` };
    },

    async _fetchAssetBytes(url) {
      // Try native fetch first (fast for same-origin & CORS assets)
      try {
        const res = await fetch(url, { credentials: 'omit' });
        if (res.ok) {
          const buf = await res.arrayBuffer();
          return {
            ok: true,
            bytes: new Uint8Array(buf),
            contentType: res.headers.get('content-type') || 'application/octet-stream',
            status: res.status
          };
        }
      } catch (e) {}

      // Fallback to GM_xmlhttpRequest in Tampermonkey/Stay to capture cross-origin media
      if (typeof GM_xmlhttpRequest === 'function') {
        return new Promise((resolve) => {
          try {
            GM_xmlhttpRequest({
              method: 'GET',
              url,
              responseType: 'arraybuffer',
              timeout: 6000,
              onload: (r) => {
                if (r.status >= 200 && r.status < 300 && r.response) {
                  let ct = 'application/octet-stream';
                  const m = String(r.responseHeaders || '').match(/content-type:\s*([^\r\n]+)/i);
                  if (m) ct = m[1].trim();
                  resolve({ ok: true, bytes: new Uint8Array(r.response), contentType: ct, status: r.status });
                } else {
                  resolve({ ok: false });
                }
              },
              onerror: () => resolve({ ok: false }),
              ontimeout: () => resolve({ ok: false })
            });
          } catch (e) {
            resolve({ ok: false });
          }
        });
      }
      return { ok: false };
    },

    _uuid() {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
      });
    },

    _buildWarcRecord(headersObj, payloadBytes) {
      const enc = new TextEncoder();
      const lines = ['WARC/1.0'];
      Object.keys(headersObj).forEach(k => {
        if (headersObj[k] !== undefined && headersObj[k] !== null) {
          lines.push(`${k}: ${headersObj[k]}`);
        }
      });
      lines.push(`Content-Length: ${payloadBytes.byteLength}`);
      lines.push('', '');
      const headBytes = enc.encode(lines.join('\r\n'));
      const tailBytes = enc.encode('\r\n\r\n');
      const out = new Uint8Array(headBytes.byteLength + payloadBytes.byteLength + tailBytes.byteLength);
      out.set(headBytes, 0);
      out.set(payloadBytes, headBytes.byteLength);
      out.set(tailBytes, headBytes.byteLength + payloadBytes.byteLength);
      return out;
    },

    _buildHttpResponsePayload(status, contentType, bodyBytes) {
      const enc = new TextEncoder();
      const httpHead = enc.encode(
        `HTTP/1.1 ${status || 200} OK\r\nContent-Type: ${contentType || 'application/octet-stream'}\r\nContent-Length: ${bodyBytes.byteLength}\r\n\r\n`
      );
      const out = new Uint8Array(httpHead.byteLength + bodyBytes.byteLength);
      out.set(httpHead, 0);
      out.set(bodyBytes, httpHead.byteLength);
      return out;
    },

    // 4. Save ISO 28500 WARC archive including main HTML + page media (images, stylesheets, posters, audio)
    async saveWarc(onProgress) {
      const enc = new TextEncoder();
      const warcDate = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      const filename = this._slug('warc');
      const chunks = [];
      let totalBytes = 0;

      const infoPayload = enc.encode(
        `software: BESing Page Copy/${this.version}\r\nformat: WARC File Format 1.0\r\nconformsTo: http://bibnum.bnf.fr/WARC/WARC_ISO_28500_version1_latestdraft.pdf\r\n`
      );
      const infoRec = this._buildWarcRecord({
        'WARC-Type': 'warcinfo',
        'WARC-Date': warcDate,
        'WARC-Filename': filename,
        'WARC-Record-ID': `<urn:uuid:${this._uuid()}>`,
        'Content-Type': 'application/warc-fields'
      }, infoPayload);
      chunks.push(infoRec);
      totalBytes += infoRec.byteLength;

      // Main page HTML response record
      const htmlBytes = enc.encode(this._serializeCleanHtml());
      const mainPayload = this._buildHttpResponsePayload(200, 'text/html; charset=utf-8', htmlBytes);
      const mainRec = this._buildWarcRecord({
        'WARC-Type': 'response',
        'WARC-Target-URI': window.location.href,
        'WARC-Date': warcDate,
        'WARC-Record-ID': `<urn:uuid:${this._uuid()}>`,
        'Content-Type': 'application/http; msgtype=response'
      }, mainPayload);
      chunks.push(mainRec);
      totalBytes += mainRec.byteLength;

      // Collect unique media & stylesheet URLs on the page
      const assetUrls = [];
      const seen = new Set([window.location.href]);
      const addUrl = (raw) => {
        if (!raw || assetUrls.length >= this.MAX_WARC_ASSETS) return;
        try {
          const abs = new URL(raw, window.location.href).href;
          if (!/^https?:\/\//i.test(abs) || seen.has(abs)) return;
          seen.add(abs);
          assetUrls.push(abs);
        } catch (e) {}
      };

      document.querySelectorAll('img[src], img[currentSrc]').forEach(img => {
        if (img.closest('#__besing_root__')) return;
        addUrl(img.currentSrc || img.src);
      });
      document.querySelectorAll('link[rel="stylesheet"][href], link[rel~="icon"][href]').forEach(l => addUrl(l.href));
      document.querySelectorAll('video[poster]').forEach(v => addUrl(v.getAttribute('poster')));
      document.querySelectorAll('video[src], audio[src], source[src]').forEach(m => addUrl(m.src));

      let packedCount = 0;
      for (let i = 0; i < assetUrls.length; i++) {
        if (totalBytes >= this.MAX_WARC_TOTAL_BYTES) break;
        if (typeof onProgress === 'function') {
          onProgress(`Packing media ${i + 1}/${assetUrls.length}...`);
        }
        const assetUrl = assetUrls[i];
        const fetched = await this._fetchAssetBytes(assetUrl);
        if (!fetched || !fetched.ok || !fetched.bytes || fetched.bytes.byteLength === 0) continue;
        if (totalBytes + fetched.bytes.byteLength > this.MAX_WARC_TOTAL_BYTES) continue;

        const payload = this._buildHttpResponsePayload(fetched.status || 200, fetched.contentType, fetched.bytes);
        const rec = this._buildWarcRecord({
          'WARC-Type': 'response',
          'WARC-Target-URI': assetUrl,
          'WARC-Date': warcDate,
          'WARC-Record-ID': `<urn:uuid:${this._uuid()}>`,
          'Content-Type': 'application/http; msgtype=response'
        }, payload);
        chunks.push(rec);
        totalBytes += rec.byteLength;
        packedCount++;
      }

      const blob = new Blob(chunks, { type: 'application/warc' });
      const saveRes = await this._promptSaveFile(blob, filename, 'application/warc');
      const sizeStr = blob.size >= 1048576 ? `${(blob.size / 1048576).toFixed(2)} MB` : `${(blob.size / 1024).toFixed(1)} KB`;
      if (saveRes.cancelled) {
        return { ok: false, msg: `WARC save dismissed (${packedCount} media, ${sizeStr}).` };
      }
      return { ok: true, msg: `Saved WARC (${packedCount} media, ${sizeStr}).`, mediaCount: packedCount, sizeBytes: blob.size };
    },

    init() {},
    destroy() {}
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><path d=\"M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71\"></path><path d=\"M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71\"></path></svg>";
      mod.author = "BESing Team";
      mod.category = "Tools";
      return mod;
    })(),

    // Module: AD Block
    (() => {
      const mod = {
    id: 'ad-cleaner',
    name: 'AD Block',
    version: '2.1.0',
    description: 'Hides ads, popups, sticky bars, and clutter with Element Zapper.',
    category: 'Privacy',

    DEFAULT_LEVEL: 3.4,
    MAX_LEVEL: 4,
    // Each rule runs at or above its level. Documented in docs/scripts/ad-cleaner.md, "Aggressiveness Levels".
    LEVELS: {
      knownAds: 0.5,
      overlays: 1,
      floats: 1.5,
      thirdParty: 2,
      imageLinks: 2.5,
      allFloating: 3,
      widgets: 3.2,
      sidebars: 3.4,
      comments: 3.6,
      isolate: 3.8,
      media: 4
    },
    LEVEL_NAMES: [
      [4, 'Text Only', 'Only the main content and page links stay, without images, video or frames.'],
      [3.8, 'Main Content Only', 'Everything beside the main content goes, except navigation and page links.'],
      [3.6, 'No Comments', 'Also hides comment sections.'],
      [3.4, 'No Sidebars', 'Also hides sidebars and asides outside the main content.'],
      [3.2, 'No Widgets', 'Also hides related, share, newsletter and promo widgets outside the main content.'],
      [3, 'Nothing Floats', 'Hides every fixed or sticky element, including headers.'],
      [2.5, 'Image Ads', 'Also hides off-site image links and blocks labelled as ads.'],
      [2, 'Third-Party', 'Also hides third-party frames, ad-sized boxes and ad class names.'],
      [1.5, 'Floats', 'Hides fixed bars, corner floats and scroll followers. Keeps a top header.'],
      [1, 'Popups', 'Hides popups covering a quarter of the screen and unlocks scrolling.'],
      [0.5, 'Known Ads', 'Hides known ad slots and cookie consent banners.'],
      [0, 'Zaps Only', 'Only elements you zapped are hidden.']
    ],
    // Hide reasons that mean "this was an ad", whose emptied wrappers are collapsed too.
    AD_REASONS: ['zap', 'known-ad', 'iframe', 'ad-class', 'ad-size', 'image-link', 'ad-label'],
    // Hide reasons for page structure rather than ads or popups; these use display: none. Every other reason cloaks.
    LAYOUT_REASONS: ['sidebar', 'widget', 'comments', 'isolate', 'ad-shell', 'media'],
    // Ads and popups are cloaked instead of removed: moved far off screen, transparent and unclickable, but still
    // laid out with a size. An ad script that checks whether its slot rendered finds that it did, so it does not
    // re-insert or reload the ad, and a slot that is never on screen never triggers refresh-when-visible.
    CLOAK_STYLE: [['position', 'absolute'], ['left', '-99999px'], ['top', '-99999px'], ['right', 'auto'], ['bottom', 'auto'],
      ['opacity', '0'], ['pointer-events', 'none'], ['transition', 'none']],
    // Elements examined per MutationObserver callback before the rest is left to the next full scan.
    SYNC_BUDGET: 400,
    SYNC_ATTRIBUTE_BUDGET: 60,
    // Below this level, a fixed element that appears right after you press a button or menu is kept.
    USER_POPUP_GRACE_BELOW: 3.5,
    USER_POPUP_GRACE_MS: 1500,
    STANDALONE_STORAGE_KEY: 'besing-ad-cleaner',

    // Specific ad network and consent manager selectors, applied by stylesheet the moment the page renders.
    KNOWN_AD_SELECTORS: [
      'ins.adsbygoogle', '.adsbygoogle', '[id^="google_ads_iframe"]', '[id^="google_ads_frame"]', '[id^="div-gpt-ad"]',
      '[data-ad-slot]', '[data-ad-client]', '[data-google-query-id]', '[data-ad-unit]', '[data-adunit]',
      'amp-ad', 'amp-embed', 'amp-sticky-ad', '[id^="taboola-"]', '.trc_related_container', '.OUTBRAIN', '[data-widget-id^="AR_"]',
      '[id^="ezoic-pub-ad"]', '.ezoic-ad', '[class^="adthrive"]', '[id^="mgid_"]', '.mgbox', '[id^="rc_widget"]',
      'iframe[src*="doubleclick.net"]', 'iframe[src*="googlesyndication.com"]', 'iframe[src*="amazon-adsystem.com"]',
      'iframe[src*="adnxs.com"]', 'iframe[src*="criteo"]', 'a[href*="doubleclick.net"]', 'a[href*="googleadservices.com"]',
      '[aria-label="Advertisement" i]', '[aria-label="Ads" i]', '[aria-label="Sponsored" i]',
      '#onetrust-consent-sdk', '#onetrust-banner-sdk', '#CybotCookiebotDialog', '#CybotCookiebotDialogBodyUnderlay',
      '.qc-cmp2-container', '#qc-cmp2-container', '[id^="sp_message_container"]', '.fc-consent-root', '#didomi-host',
      '#truste-consent-track', '.truste_overlay', '.truste_box_overlay', '#usercentrics-root', '#cmpbox', '#cmpbox2',
      '.cc-window', '#cookie-law-info-bar', '#cookiescript_injected', '.cky-consent-container', '.cky-overlay',
      '#moove_gdpr_cookie_info_bar', '#gdpr-cookie-message', '.osano-cm-window', '#termly-code-snippet-support'
    ],
    // Broad consent and newsletter patterns, applied by scan so they can never hide the main content or <body>.
    CONSENT_SELECTORS: [
      '[id*="cookie-banner" i]', '[class*="cookie-banner" i]', '[id*="cookie-consent" i]', '[class*="cookie-consent" i]',
      '[id*="cookieconsent" i]', '[class*="cookieconsent" i]', '[id*="cookie-notice" i]', '[class*="cookie-notice" i]',
      '[id*="cookie-bar" i]', '[class*="cookie-bar" i]', '[id*="consent-banner" i]', '[class*="consent-banner" i]',
      '[class*="consent-modal" i]', '[id*="gdpr" i]', '[class*="gdpr" i]', '[class*="newsletter-popup" i]',
      '[id*="newsletter-modal" i]', '[class*="popup-overlay" i]', '[role="dialog"][aria-label*="cookie" i]',
      '[role="dialog"][aria-label*="consent" i]'
    ],
    AD_TOKENS: ['ad', 'ads', 'adv', 'advert', 'adverts', 'advertisement', 'advertisements', 'advertising', 'adsense',
      'adsbygoogle', 'adslot', 'adunit', 'adbox', 'adblock', 'adbanner', 'adwrap', 'adwrapper', 'adcontainer', 'adholder',
      'adplaceholder', 'adspace', 'adzone', 'adframe', 'sponsor', 'sponsored', 'sponsors', 'sponsorship', 'promoted',
      'dfp', 'doubleclick', 'taboola', 'outbrain', 'mgid', 'revcontent', 'zergnet', 'adthrive', 'mediavine', 'ezoic',
      'googleads', 'gads', 'guanggao'],
    WIDGET_TOKENS: ['related', 'recommend', 'recommended', 'recommendation', 'recommendations', 'trending', 'popular',
      'mostread', 'mostpopular', 'newsletter', 'subscribe', 'subscription', 'signup', 'social', 'share', 'sharing',
      'sharebar', 'follow', 'promo', 'promotion', 'banner', 'widget', 'widgets', 'toast', 'popup', 'modal', 'overlay',
      'interstitial', 'smartbanner', 'appbanner', 'openapp', 'getapp', 'downloadapp', 'appdownload', 'upsell', 'paywall'],
    SIDEBAR_TOKENS: ['sidebar', 'sidebars', 'aside', 'rail', 'rightrail', 'leftrail', 'rightcol', 'leftcol',
      'rightcolumn', 'leftcolumn', 'sidecol', 'sidecolumn', 'sidebox'],
    COMMENT_TOKENS: ['comment', 'comments', 'commentlist', 'disqus', 'discussion', 'replies', 'respond'],
    NAV_TOKENS: ['nav', 'navbar', 'navigation', 'menu', 'header', 'breadcrumb', 'breadcrumbs', 'topbar'],
    PAGER_TOKENS: ['pagination', 'pager', 'paging', 'pagenav', 'nextprev', 'chapternav', 'pages', 'page'],
    AD_LABELS: ['advertisement', 'advertisements', 'advertising', 'advert', 'ad', 'ads', 'sponsored', 'sponsoredcontent',
      'sponsoredlinks', 'promoted', 'promotedcontent', 'paidcontent', 'partnercontent', 'paidpartnership', 'adchoices',
      'anzeige', 'werbung', 'publicité', 'publicite', 'publicidad', 'pubblicità', 'pubblicita', 'реклама', '广告',
      '廣告', '推广', '推廣', '赞助', '贊助', '赞助商', '广告位', '広告', '광고', 'スポンサー'],
    PAGER_LINK_RE: /^(next|prev|previous|older|newer|first|last|next page|previous page|下一[页頁章节節篇]?|上一[页頁章节節篇]?|下[页頁]|上[页頁]|目录|目錄|返回目录|章节目录|›|»|«|‹|→|←|>|<|\d{1,4})$/i,
    // Third-party frames that are usually content, kept until the higher levels.
    EMBED_HOSTS: ['youtube.com', 'youtube-nocookie.com', 'player.vimeo.com', 'player.bilibili.com', 'dailymotion.com',
      'player.twitch.tv', 'clips.twitch.tv', 'open.spotify.com', 'w.soundcloud.com', 'embed.music.apple.com',
      'archive.org', 'codepen.io', 'jsfiddle.net', 'codesandbox.io', 'stackblitz.com', 'openstreetmap.org',
      'docs.google.com', 'drive.google.com', 'platform.twitter.com', 'embed.ted.com'],
    // Third-party frames needed to use the site; only level 4 hides them.
    ESSENTIAL_HOSTS: ['recaptcha.net', 'hcaptcha.com', 'challenges.cloudflare.com', 'js.stripe.com', 'hooks.stripe.com',
      'checkout.stripe.com', 'paypal.com', 'paypalobjects.com', 'appleid.apple.com', 'accounts.google.com',
      'login.microsoftonline.com'],
    // Standard IAB ad slot sizes.
    AD_SIZES: [[300, 250], [336, 280], [728, 90], [970, 90], [970, 250], [320, 50], [320, 100], [300, 50], [468, 60],
      [160, 600], [120, 600], [300, 600], [250, 250], [200, 200], [234, 60], [300, 100], [320, 480], [480, 320]],

    _config: null,
    _level: 3.4,
    _host: '',
    _running: false,
    _sheet: null,
    _styleEl: null,
    _observer: null,
    _scanTimer: 0,
    _lastScanAt: 0,
    _scanCost: 0,
    _scanCount: 0,
    _hidden: null,
    _styled: null,
    _firstSeen: null,
    _graceKept: null,
    _followers: null,
    _tokenCache: null,
    _lastGesture: null,
    _main: null,
    _mainAt: 0,
    _mainState: '',
    _protect: null,
    _joinedOk: new Map(),
    _listeners: null,
    _shortcutHandler: null,

    _zapperActive: false,
    _zapFrame: null,
    _zapUi: null,
    _zapCallback: null,
    _zapHistory: null,
    _zapParentKeyHandler: null,
    _zapScrollHandler: null,

    init(config = {}) {
      this.destroy();
      this._running = true;
      this._host = (window.location.hostname || 'localhost').toLowerCase().trim();
      this._hidden = new Map();
      this._styled = new Map();
      this._firstSeen = new WeakMap();
      this._graceKept = new WeakSet();
      this._followers = new WeakMap();
      this._tokenCache = new Map();
      this._lastGesture = { t: 0, interactive: false };
      this._listeners = [];
      this._zapHistory = [];
      this._config = this._withStandaloneConfig(config || {});
      this._level = this._readLevel(this._config);
      this._applySheet();
      this._listen();
      this._setupGlobalShortcut();
      this._schedule(0);
    },

    onConfigChange(newConfig) {
      const cfg = newConfig || {};
      const nextLevel = this._readLevel(cfg);
      const levelChanged = nextLevel !== this._level;
      this._config = cfg;
      this._level = nextLevel;
      if (!this._running) return;
      if (levelChanged) {
        this._restoreAll();
      } else {
        // Release zapped elements whose selector is no longer listed.
        const listed = this._zapSelectors();
        for (const [el, rec] of Array.from(this._hidden)) {
          if (rec.reason !== 'zap') continue;
          const still = listed.some(sel => {
            try { return el.matches(sel); } catch (e) { return false; }
          });
          if (!still) this._unhide(el);
        }
      }
      this._applySheet();
      this._schedule(0);
    },

    destroy() {
      this.stopZapper();
      this._running = false;
      if (this._scanTimer) clearTimeout(this._scanTimer);
      this._scanTimer = 0;
      if (this._observer) {
        this._observer.disconnect();
        this._observer = null;
      }
      (this._listeners || []).forEach(([target, type, fn, opts]) => {
        try { target.removeEventListener(type, fn, opts); } catch (e) {}
      });
      this._listeners = [];
      if (this._shortcutHandler) {
        window.removeEventListener('keydown', this._shortcutHandler, true);
        this._shortcutHandler = null;
      }
      if (this._hidden) this._restoreAll();
      if (this._sheet) {
        try {
          document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== this._sheet);
        } catch (e) {}
        this._sheet = null;
      }
      if (this._styleEl) {
        this._styleEl.remove();
        this._styleEl = null;
      }
      const legacyStyle = document.getElementById('besing-ad-cleaner-style');
      if (legacyStyle) legacyStyle.remove();
      this._main = null;
      this._protect = null;
    },

    // ---------- Settings ----------

    _readLevel(cfg) {
      const n = Number(cfg && cfg.level);
      if (cfg && cfg.level !== undefined && cfg.level !== null && cfg.level !== '' && Number.isFinite(n)) {
        return Math.round(Math.min(this.MAX_LEVEL, Math.max(0, n)) * 10) / 10;
      }
      return this.DEFAULT_LEVEL;
    },

    describeLevel(level) {
      const lv = Number(level);
      const hit = this.LEVEL_NAMES.find(([min]) => lv >= min - 1e-9) || this.LEVEL_NAMES[this.LEVEL_NAMES.length - 1];
      return { name: hit[1], detail: hit[2] };
    },

    _at(rule) {
      return this._level >= this.LEVELS[rule] - 1e-9;
    },

    _getManager() {
      return (typeof window !== 'undefined' && window.__BESING_INSTANCE__) ||
             (typeof unsafeWindow !== 'undefined' && unsafeWindow.__BESING_INSTANCE__) || null;
    },

    // Without the BESing manager, settings live in this site's localStorage.
    _withStandaloneConfig(config) {
      if (this._getManager() || Object.keys(config).length > 0) return config;
      try {
        const raw = window.localStorage.getItem(this.STANDALONE_STORAGE_KEY);
        return raw ? JSON.parse(raw) || {} : {};
      } catch (e) {
        return {};
      }
    },

    _persist(patch) {
      this._config = { ...(this._config || {}), ...patch };
      if (typeof this._zapCallback === 'function') {
        try { this._zapCallback(patch); } catch (e) {}
        return;
      }
      const mgr = this._getManager();
      if (mgr && typeof mgr.applyScriptConfig === 'function') {
        mgr.applyScriptConfig(this.id, patch);
        return;
      }
      try {
        window.localStorage.setItem(this.STANDALONE_STORAGE_KEY, JSON.stringify(this._config));
      } catch (e) {}
    },

    // Zapped selectors for this host, plus the pre-2.0 list that was not keyed by host.
    getZapLists(cfg = this._config) {
      const map = (cfg && cfg.zapped && typeof cfg.zapped === 'object') ? cfg.zapped : {};
      const host = this._host || (window.location.hostname || '').toLowerCase();
      return {
        site: Array.isArray(map[host]) ? map[host].filter(s => typeof s === 'string') : [],
        legacy: Array.isArray(cfg && cfg.blockedSelectors) ? cfg.blockedSelectors.filter(s => typeof s === 'string') : []
      };
    },

    _zapSelectors() {
      const { site, legacy } = this.getZapLists();
      return site.concat(legacy);
    },

    _saveSiteZaps(list) {
      const map = { ...((this._config && this._config.zapped) || {}) };
      if (list.length) map[this._host] = list;
      else delete map[this._host];
      this._persist({ zapped: map });
    },

    // ---------- Stylesheet ----------

    _buildCss() {
      const rules = ['[data-besing-ac]{opacity:0!important;pointer-events:none!important}'];
      const cloak = this.CLOAK_STYLE.map(([p, v]) => `${p}:${v}!important`).join(';');
      const selectors = this._zapSelectors().slice();
      if (this._at('knownAds')) selectors.push(...this.KNOWN_AD_SELECTORS);
      // One rule per selector: an invalid selector only drops its own rule. The sheet cloaks a matching ad the
      // moment it is inserted, before any script runs.
      selectors.forEach(sel => {
        if (sel && !/[{}]/.test(sel)) rules.push(`${sel}:not(html):not(body){${cloak}}`);
      });
      if (this._at('media')) {
        rules.push('img,picture,video,audio,canvas,embed,object,svg,figure,iframe:not([data-besing-ui]){display:none!important}');
        rules.push('*:not([data-besing-ui]),*::before,*::after{background-image:none!important}');
      }
      return rules.join('\n');
    },

    // A constructed sheet is CSSOM, so strict style-src CSP does not block it the way it blocks <style>.
    _applySheet() {
      const css = this._buildCss();
      try {
        if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in document) {
          if (!this._sheet) this._sheet = new CSSStyleSheet();
          this._sheet.replaceSync(css);
          this._ensureAdopted();
          if (document.adoptedStyleSheets.includes(this._sheet)) return;
        }
      } catch (e) {
        this._sheet = null;
      }
      if (!this._styleEl) {
        this._styleEl = document.createElement('style');
        this._styleEl.id = 'besing-ad-cleaner-style';
      }
      this._styleEl.textContent = css;
      this._ensureStyleEl();
    },

    _ensureAdopted() {
      if (!this._sheet) return;
      try {
        if (!document.adoptedStyleSheets.includes(this._sheet)) {
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, this._sheet];
        }
      } catch (e) {}
    },

    _ensureStyleEl() {
      if (!this._styleEl || this._styleEl.isConnected) return;
      const parent = document.head || document.documentElement;
      if (parent) parent.appendChild(this._styleEl);
    },

    // ---------- Scheduling ----------

    _listen() {
      const on = (target, type, fn, opts) => {
        target.addEventListener(type, fn, opts);
        this._listeners.push([target, type, fn, opts]);
      };
      const reschedule = () => this._schedule(200);
      on(window, 'scroll', reschedule, { passive: true });
      on(window, 'resize', reschedule, { passive: true });
      on(document, 'DOMContentLoaded', () => this._schedule(0), false);
      on(window, 'load', () => this._schedule(0), false);
      const gesture = (e) => {
        const t = e.target;
        const interactive = !!(t && t.closest && t.closest(
          'button,[role="button"],[role="menuitem"],[role="tab"],summary,label,select,input,a[href^="#"],a:not([href]),' +
          '[aria-haspopup],[aria-expanded],[aria-controls],[data-toggle],[data-bs-toggle]'));
        this._lastGesture = { t: Date.now(), interactive };
      };
      on(window, 'pointerdown', gesture, { capture: true, passive: true });
      on(window, 'keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') gesture(e); }, { capture: true, passive: true });
      this._observe();
    },

    _observe() {
      const root = document.documentElement;
      if (!root) {
        setTimeout(() => { if (this._running && !this._observer) this._observe(); }, 20);
        return;
      }
      this._observer = new MutationObserver((records) => {
        const fresh = [];
        records.forEach(r => {
          const rec = r.type === 'attributes' ? this._styled.get(r.target) : null;
          if (!rec) {
            fresh.push(r);
            return;
          }
          // On elements this module handles, put back any style the page overwrote, without a full scan.
          if (r.attributeName !== 'style') return;
          rec.forEach((v, prop) => {
            if (r.target.style.getPropertyValue(prop) !== v.value || r.target.style.getPropertyPriority(prop) !== 'important') {
              r.target.style.setProperty(prop, v.value, 'important');
            }
          });
        });
        if (!fresh.length || !this._running) return;
        let complete = false;
        try {
          complete = this._handleNow(fresh);
        } catch (err) {
          console.warn('[BESing Ad Cleaner] mutation check failed', err);
        }
        this._schedule(complete ? 400 : 60);
      });
      this._observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'id', 'open', 'src'] });
    },

    _schedule(delay = 120) {
      if (!this._running || this._scanTimer) return;
      const minGap = Math.max(250, this._scanCost * 8);
      const wait = Math.max(delay, this._lastScanAt + minGap - Date.now(), 0);
      this._scanTimer = setTimeout(() => {
        this._scanTimer = 0;
        if (!this._running) return;
        const t0 = Date.now();
        try {
          this._scan();
        } catch (err) {
          console.warn('[BESing Ad Cleaner] scan failed', err);
        }
        this._lastScanAt = Date.now();
        this._scanCost = this._lastScanAt - t0;
        this._scanCount++;
      }, wait);
    },

    // ---------- Element helpers ----------

    _isOwnUi(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.localName.startsWith('besing')) return true;
      if (el.hasAttribute('data-besing-ui') || el.hasAttribute('data-pagestream-page')) return true;
      const tag = `${el.id || ''} ${typeof el.className === 'string' ? el.className : ''}`;
      return /(^|[\s_])(besing|pagestream)/i.test(tag);
    },

    _tokens(el) {
      const id = el.getAttribute('id') || '';
      const cls = el.getAttribute('class') || '';
      if (!id && !cls) return null;
      const key = `${id} ${cls}`;
      let set = this._tokenCache.get(key);
      if (set) return set;
      const words = key.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      set = new Set(words);
      for (let i = 0; i + 1 < words.length; i++) set.add(words[i] + words[i + 1]);
      // camelCase parts count only when long: generated ids such as Wikipedia's "mwAdQ" must not yield "ad".
      key.split(/[^A-Za-z0-9]+/).forEach(w => {
        w.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(' ').forEach(part => {
          if (part.length >= 4) set.add(part);
        });
      });
      if (this._tokenCache.size > 4000) this._tokenCache.clear();
      this._tokenCache.set(key, set);
      return set;
    },

    _hasToken(tokens, list) {
      if (!tokens) return false;
      for (let i = 0; i < list.length; i++) if (tokens.has(list[i])) return true;
      return false;
    },

    _textLen(el, ctx) {
      if (ctx && ctx.text.has(el)) return ctx.text.get(el);
      const n = (el.textContent || '').replace(/\s+/g, '').length;
      if (ctx) ctx.text.set(el, n);
      return n;
    },

    _site(host) {
      const h = String(host || '').toLowerCase();
      if (/^[\d.]+$/.test(h) || h.includes(':')) return h;
      const parts = h.split('.').filter(Boolean);
      if (parts.length <= 2) return parts.join('.');
      // Two-letter country domains with a short second level (co.uk, com.cn, com.au) keep three labels.
      const keep = (parts[parts.length - 1].length === 2 && parts[parts.length - 2].length <= 3) ? 3 : 2;
      return parts.slice(-keep).join('.');
    },

    _isSameSite(host) {
      return this._site(host) === this._site(this._host);
    },

    _hostIn(host, list) {
      return list.some(d => host === d || host.endsWith('.' + d));
    },

    _frameKind(el) {
      const raw = el.getAttribute('src') || el.getAttribute('data') || '';
      if (!raw || raw === 'about:blank' || /^javascript:/i.test(raw) || el.hasAttribute('srcdoc')) return 'blank';
      let url;
      try { url = new URL(raw, window.location.href); } catch (e) { return 'third'; }
      if (url.protocol === 'data:' || url.protocol === 'blob:') return 'blank';
      const host = url.hostname.toLowerCase();
      if (host === 'google.com' || host.endsWith('.google.com') || host.endsWith('.gstatic.com')) {
        if (/^\/recaptcha/.test(url.pathname)) return 'essential';
        if (/^\/maps/.test(url.pathname) || host === 'maps.google.com') return 'embed';
      }
      if (this._hostIn(host, this.ESSENTIAL_HOSTS)) return 'essential';
      if (this._isSameSite(host)) return 'first';
      if (this._hostIn(host, this.EMBED_HOSTS)) return 'embed';
      return 'third';
    },

    _setStyle(el, prop, value) {
      let rec = this._styled.get(el);
      if (!rec) {
        rec = new Map();
        this._styled.set(el, rec);
      }
      if (!rec.has(prop)) {
        rec.set(prop, { value, orig: el.style.getPropertyValue(prop), priority: el.style.getPropertyPriority(prop) });
      } else {
        rec.get(prop).value = value;
      }
      el.style.setProperty(prop, value, 'important');
    },

    _restoreStyle(el, prop) {
      const rec = this._styled.get(el);
      if (!rec || !rec.has(prop)) return;
      const { orig, priority } = rec.get(prop);
      rec.delete(prop);
      if (orig) el.style.setProperty(prop, orig, priority);
      else el.style.removeProperty(prop);
      if (!rec.size) this._styled.delete(el);
    },

    _hide(el, reason) {
      if (!el || el.nodeType !== 1 || this._hidden.has(el) || this._isOwnUi(el)) return false;
      if (el === document.documentElement || el === document.body || el === document.head) return false;
      const rec = { reason, props: [] };
      this._hidden.set(el, rec);
      const styles = this.LAYOUT_REASONS.includes(reason) ? [['display', 'none']] : this.CLOAK_STYLE;
      styles.forEach(([prop, value]) => {
        this._setStyle(el, prop, value);
        rec.props.push(prop);
      });
      try { el.setAttribute('data-besing-ac', reason); } catch (e) {}
      // A hidden modal <dialog> or popover would still make the rest of the page inert.
      if (el.localName === 'dialog' && el.open) {
        try { el.close(); } catch (e) {}
      }
      try {
        if (el.matches(':popover-open')) el.hidePopover();
      } catch (e) {}
      this._silence(el);
      return true;
    },

    // Cloaked ads keep running, so mute and pause any media in them. Frames are left loaded: blanking one
    // makes its ad script reload it.
    _silence(el) {
      const media = el.matches('video,audio') ? [el] : Array.from(el.querySelectorAll('video,audio'));
      media.forEach(m => {
        try {
          m.muted = true;
          if (!m.paused) m.pause();
        } catch (e) {}
      });
    },

    _unhide(el) {
      const rec = this._hidden.get(el);
      if (!rec) return;
      this._hidden.delete(el);
      rec.props.forEach(prop => this._restoreStyle(el, prop));
      try { el.removeAttribute('data-besing-ac'); } catch (e) {}
    },

    _restoreAll() {
      Array.from(this._hidden.keys()).forEach(el => this._unhide(el));
      Array.from(this._styled.entries()).forEach(([el, rec]) => {
        Array.from(rec.keys()).forEach(prop => this._restoreStyle(el, prop));
      });
      this._hidden.clear();
      this._styled.clear();
    },

    // ---------- Main content ----------

    _findMain() {
      const body = document.body;
      if (!body) return null;
      const inline = new Set(['SPAN', 'B', 'I', 'EM', 'STRONG', 'FONT', 'SMALL', 'U', 'MARK', 'SUB', 'SUP', 'CODE', 'Q', 'CITE', 'ABBR', 'TIME', 'LABEL', 'S', 'DEL', 'INS', 'BIG']);
      const paragraphish = new Set(['P', 'PRE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'DD', 'DT', 'FIGCAPTION']);
      const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TEMPLATE', 'OPTION', 'BUTTON', 'SELECT']);
      const cjk = /[぀-ヿ㐀-鿿가-힯]/;
      const scores = new Map();
      const add = (el, v) => { if (el && el !== document.documentElement) scores.set(el, (scores.get(el) || 0) + v); };
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      let node;
      let budget = 20000;
      while ((node = walker.nextNode()) && budget-- > 0) {
        const text = node.nodeValue.trim();
        const len = text.length;
        if (len < 8 || (len < 20 && !cjk.test(text))) continue;
        let p = node.parentElement;
        if (!p || skip.has(p.tagName)) continue;
        for (let i = 0; i < 4 && p && inline.has(p.tagName); i++) p = p.parentElement;
        if (!p) continue;
        if (p.closest('a,nav,header,footer,aside,[data-besing-ac],[id*="comment" i],[class*="comment" i]') || this._isOwnUi(p)) continue;
        const weight = cjk.test(text) ? len * 2 : len;
        if (paragraphish.has(p.tagName)) {
          add(p.parentElement, weight);
          add(p.parentElement && p.parentElement.parentElement, weight / 2);
        } else {
          add(p, weight);
          add(p.parentElement, weight / 2);
        }
      }
      let best = null;
      let bestScore = 0;
      scores.forEach((s, el) => {
        if (s > bestScore && el !== body) {
          best = el;
          bestScore = s;
        }
      });
      if (!best || bestScore < 500) return null;
      // Climb to take in the headline next to the text, as long as the parent adds little else.
      for (let i = 0; i < 3 && !best.querySelector('h1'); i++) {
        const parent = best.parentElement;
        if (!parent || parent === body || parent === document.documentElement) break;
        const heading = Array.from(parent.querySelectorAll('h1,h2')).find(h => !best.contains(h));
        if (!heading || this._textLen(parent) > this._textLen(best) * 1.25 + 300) break;
        best = parent;
      }
      return best;
    },

    // ---------- Scan ----------

    _scan() {
      const html = document.documentElement;
      const body = document.body;
      if (!html) return;
      if (this._sheet) this._ensureAdopted();
      else this._ensureStyleEl();
      if (!body) return;

      const now = Date.now();
      // Prune elements the page removed, and re-assert styles the page overwrote.
      this._styled.forEach((rec, el) => {
        if (!el.isConnected) {
          this._styled.delete(el);
          this._hidden.delete(el);
          return;
        }
        rec.forEach((v, prop) => {
          if (el.style.getPropertyValue(prop) !== v.value || el.style.getPropertyPriority(prop) !== 'important') {
            el.style.setProperty(prop, v.value, 'important');
          }
        });
      });

      const state = document.readyState;
      if (!this._main || !this._main.isConnected || now - this._mainAt > 2000 || state !== this._mainState) {
        // While the page is still parsing, the main content is not known yet, so main-based rules wait.
        this._main = state === 'loading' ? null : this._findMain();
        this._mainAt = now;
        this._mainState = state;
      }
      const protect = this._protectSet();
      this._protect = protect;
      protect.forEach(n => {
        const rec = this._hidden.get(n);
        if (rec && rec.reason !== 'zap') this._unhide(n);
      });
      const ctx = this._newCtx(protect);

      const querySafe = (sel, fn) => {
        try { document.querySelectorAll(sel).forEach(fn); } catch (e) {}
      };
      this._zapSelectors().forEach(sel => querySafe(sel, el => { if (el !== html && el !== body) ctx.hide.push([el, 'zap']); }));
      if (this._at('knownAds')) {
        this.KNOWN_AD_SELECTORS.forEach(sel => querySafe(sel, el => ctx.queue(el, 'known-ad')));
        this.CONSENT_SELECTORS.forEach(sel => querySafe(sel, el => {
          if (this._textLen(el, ctx) <= 3000) ctx.queue(el, 'consent');
        }));
      }

      // Read pass: every decision is collected first, so layout is computed once instead of after every write.
      const walker = document.createTreeWalker(html, NodeFilter.SHOW_ELEMENT, { acceptNode: (n) => this._walkFilter(n) });
      let el;
      while ((el = walker.nextNode())) {
        if (el !== body) this._classify(el, ctx);
      }
      if (this._at('thirdParty')) this._checkAdSizes(ctx);
      if (this._at('isolate') && ctx.main && document.readyState !== 'loading') this._isolate(ctx);

      this._applyCtx(ctx);
      if (this._at('overlays')) this._unlockPage(ctx);
      // Media in cloaked ads can start again on its own.
      this._hidden.forEach((rec, hiddenEl) => { if (rec.props.length > 1) this._silence(hiddenEl); });
      if (this._at('media')) {
        document.querySelectorAll('video,audio').forEach(m => { try { if (!m.paused) m.pause(); } catch (e) {} });
      }
    },

    _protectSet() {
      const set = new Set([document.documentElement, document.body]);
      for (let n = this._main; n; n = n.parentElement) set.add(n);
      return set;
    },

    _newCtx(protect) {
      const ctx = {
        main: this._main, protect, vw: window.innerWidth, vh: window.innerHeight, now: Date.now(),
        text: new Map(), hide: [], statics: [], adLeaves: []
      };
      ctx.queue = (el, reason) => { if (el && !protect.has(el)) ctx.hide.push([el, reason]); };
      return ctx;
    },

    _walkFilter(el) {
      if (el === document.head || this._hidden.has(el) || this._isOwnUi(el)) return NodeFilter.FILTER_REJECT;
      if (el.namespaceURI === 'http://www.w3.org/2000/svg' && el.localName !== 'svg') return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },

    // Every per-element rule; decisions go into ctx and are applied by _applyCtx.
    _classify(el, ctx) {
      const cs = window.getComputedStyle(el);
      const pos = cs.position;
      if (pos === 'fixed') this._checkFixed(el, cs, ctx, ctx.now);
      else if (pos === 'sticky' || pos === '-webkit-sticky') this._checkSticky(el, ctx);
      else if (pos === 'absolute' && this._at('floats')) this._checkFollower(el, cs, ctx);
      const tag = el.localName;
      if (tag === 'iframe' || tag === 'frame' || tag === 'embed' || tag === 'object') this._checkFrame(el, ctx);
      if (tag === 'iframe' || tag === 'ins' || tag === 'embed' || tag === 'object' || tag === 'canvas') ctx.adLeaves.push(el);
      if (this._at('thirdParty')) this._checkTokens(el, ctx);
      if (this._at('imageLinks')) {
        if (tag === 'a') this._checkImageLink(el, ctx);
        if (el.childElementCount === 0) this._checkAdLabel(el, ctx);
      }
    },

    // Selector rules for a single element; the full scan uses querySelectorAll for these instead.
    _matchSelectors(el, ctx) {
      // One joined selector per list; a list holding an invalid selector falls back to testing each one.
      const matchesAny = (list) => {
        if (!list.length) return false;
        const joined = list.join(',');
        let ok = this._joinedOk.get(joined);
        if (ok === undefined) {
          try {
            document.documentElement.matches(joined);
            ok = true;
          } catch (e) {
            ok = false;
          }
          if (this._joinedOk.size > 50) this._joinedOk.clear();
          this._joinedOk.set(joined, ok);
        }
        if (ok) return el.matches(joined);
        return list.some(sel => {
          try { return el.matches(sel); } catch (e) { return false; }
        });
      };
      if (matchesAny(this._zapSelectors())) {
        ctx.hide.push([el, 'zap']);
        return;
      }
      if (!this._at('knownAds')) return;
      if (matchesAny(this.KNOWN_AD_SELECTORS)) ctx.queue(el, 'known-ad');
      else if (matchesAny(this.CONSENT_SELECTORS) && this._textLen(el, ctx) <= 3000) ctx.queue(el, 'consent');
    },

    _applyCtx(ctx) {
      const hiddenAds = [];
      let newlyHidden = 0;
      ctx.hide.forEach(([target, reason]) => {
        if ((reason === 'zap' || !ctx.protect.has(target)) && this._hide(target, reason)) {
          newlyHidden++;
          if (this.AD_REASONS.includes(reason)) hiddenAds.push(target);
        }
      });
      this._collapseShells(hiddenAds, ctx);
      ctx.statics.forEach(target => this._setStyle(target, 'position', 'static'));
      if (newlyHidden > 0) {
        try {
          window.dispatchEvent(new CustomEvent('besing:tool-activity', {
            detail: { id: 'ad-cleaner', count: this._hidden ? this._hidden.size : newlyHidden, mode: 'set', flash: false }
          }));
        } catch (e) {}
      }
    },

    // Runs inside the MutationObserver callback, which the browser runs before it paints, so an ad that is
    // inserted, re-inserted or switched to fixed is hidden before it is ever drawn. Returns false when the
    // budget ran out and the next full scan should come soon.
    _handleNow(records) {
      if (!document.body || !this._hidden) return false;
      const ctx = this._newCtx(this._protect || this._protectSet());
      const isolate = this._at('isolate') && ctx.main && document.readyState !== 'loading';
      const seen = new Set();
      let budget = this.SYNC_BUDGET;
      const visit = (root, limit) => {
        if (!root || root.nodeType !== 1 || !root.isConnected || seen.has(root)) return;
        if (this._walkFilter(root) !== NodeFilter.FILTER_ACCEPT || root.closest('[data-besing-ac]')) return;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, { acceptNode: (n) => this._walkFilter(n) });
        let left = limit;
        for (let el = root; el && budget > 0 && left > 0; el = walker.nextNode()) {
          if (seen.has(el)) continue;
          seen.add(el);
          budget--;
          left--;
          if (el === document.body || el === document.documentElement) continue;
          this._matchSelectors(el, ctx);
          this._classify(el, ctx);
        }
      };
      for (const r of records) {
        if (budget <= 0) break;
        if (r.type === 'childList') {
          r.addedNodes.forEach(n => {
            if (n.nodeType !== 1) return;
            visit(n, this.SYNC_BUDGET);
            if (isolate && ctx.protect.has(r.target) && !ctx.protect.has(n)) this._isolateCheck(n, ctx);
          });
        } else {
          visit(r.target, this.SYNC_ATTRIBUTE_BUDGET);
        }
      }
      if (this._at('thirdParty')) this._checkAdSizes(ctx);
      this._applyCtx(ctx);
      return budget > 0;
    },

    _rectOf(el) {
      const r = el.getBoundingClientRect();
      if ((r.width < 2 || r.height < 2) && el.childElementCount > 0) {
        // Zero-size fixed wrappers whose children are what shows.
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        Array.from(el.children).forEach(c => {
          const cr = c.getBoundingClientRect();
          if (cr.width < 1 || cr.height < 1) return;
          left = Math.min(left, cr.left); top = Math.min(top, cr.top);
          right = Math.max(right, cr.right); bottom = Math.max(bottom, cr.bottom);
        });
        if (right > left && bottom > top) return { left, top, right, bottom, width: right - left, height: bottom - top };
      }
      return r;
    },

    _keptForUser(el, now) {
      if (this._graceKept.has(el)) return this._level < this.USER_POPUP_GRACE_BELOW;
      if (!this._firstSeen.has(el)) {
        this._firstSeen.set(el, now);
        const g = this._lastGesture;
        if (g.interactive && now >= g.t && now - g.t <= this.USER_POPUP_GRACE_MS) this._graceKept.add(el);
      }
      return this._graceKept.has(el) && this._level < this.USER_POPUP_GRACE_BELOW;
    },

    _checkFixed(el, cs, ctx, now) {
      if (ctx.protect.has(el) || cs.display === 'none' || cs.visibility === 'hidden') return;
      const r = this._rectOf(el);
      if (r.width < 2 || r.height < 2) return;
      if (this._keptForUser(el, now)) return;
      // Without a detected main content, a text-heavy fixed element may be the page itself.
      if (!ctx.main && this._textLen(el, ctx) > 2000) return;
      const visW = Math.max(0, Math.min(r.right, ctx.vw) - Math.max(r.left, 0));
      const visH = Math.max(0, Math.min(r.bottom, ctx.vh) - Math.max(r.top, 0));
      const coverage = (visW * visH) / Math.max(1, ctx.vw * ctx.vh);
      const isHeader = r.top <= 4 && r.width >= ctx.vw * 0.6 && r.height <= ctx.vh * 0.3;
      if (this._at('allFloating')) ctx.queue(el, 'fixed');
      else if (this._at('floats') && !isHeader) ctx.queue(el, 'float');
      else if (this._at('overlays') && coverage >= 0.25) ctx.queue(el, 'overlay');
    },

    _checkSticky(el, ctx) {
      if (this._styled.has(el) && this._styled.get(el).has('position')) return;
      const isHeader = /^(header|nav)$/.test(el.localName) ||
        /^(banner|navigation)$/.test(el.getAttribute('role') || '') || this._hasToken(this._tokens(el), this.NAV_TOKENS);
      if (this._at('allFloating') || (this._at('thirdParty') && !isHeader)) ctx.statics.push(el);
    },

    // Absolutely positioned elements that a script keeps at the same screen spot while the page scrolls.
    _checkFollower(el, cs, ctx) {
      const z = parseInt(cs.zIndex, 10);
      if (!(z > 0) || ctx.protect.has(el)) return;
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (area < 1000 || area > ctx.vw * ctx.vh * 0.6) return;
      const sy = window.scrollY;
      const prev = this._followers.get(el);
      this._followers.set(el, { top: r.top, sy });
      if (prev && Math.abs(sy - prev.sy) > 60 && Math.abs(r.top - prev.top) < 3) ctx.queue(el, 'follower');
    },

    _checkFrame(el, ctx) {
      if (el.hasAttribute('data-besing-ui')) return;
      const kind = this._frameKind(el);
      const inMain = !!(ctx.main && ctx.main.contains(el));
      if (kind === 'third' && this._at('thirdParty')) {
        ctx.queue(el, 'iframe');
      } else if (kind === 'blank' && el.localName === 'iframe' && this._at('imageLinks')) {
        const r = el.getBoundingClientRect();
        if (r.width < 30 || r.height < 30) return;
        let editable = false;
        try { editable = !!(el.contentDocument && el.contentDocument.body && el.contentDocument.body.isContentEditable); } catch (e) {}
        if (!editable) ctx.queue(el, 'iframe');
      } else if (kind === 'embed' && !inMain && this._at('allFloating')) {
        ctx.queue(el, 'iframe');
      } else if (this._at('media')) {
        ctx.queue(el, 'media');
      }
    },

    _checkTokens(el, ctx) {
      if (ctx.protect.has(el)) return;
      const tokens = this._tokens(el);
      const role = el.getAttribute('role') || '';
      const outside = !!ctx.main && !ctx.main.contains(el);
      if (tokens && this._hasToken(tokens, this.AD_TOKENS)) {
        if (this._textLen(el, ctx) <= 1500) ctx.queue(el, 'ad-class');
        return;
      }
      if (this._at('comments') && (this._hasToken(tokens, this.COMMENT_TOKENS) || el.id === 'disqus_thread')) {
        ctx.queue(el, 'comments');
        return;
      }
      if (!outside) return;
      if (this._at('sidebars') && (el.localName === 'aside' || role === 'complementary' || this._hasToken(tokens, this.SIDEBAR_TOKENS))) {
        ctx.queue(el, 'sidebar');
        return;
      }
      if (this._at('widgets') && this._hasToken(tokens, this.WIDGET_TOKENS)) {
        ctx.queue(el, 'widget');
      }
    },

    _checkImageLink(a, ctx) {
      if (ctx.protect.has(a)) return;
      const href = a.getAttribute('href') || '';
      if (!href || /^(#|javascript:|mailto:|tel:)/i.test(href)) return;
      let host;
      try { host = new URL(href, window.location.href).hostname.toLowerCase(); } catch (e) { return; }
      if (!host || this._isSameSite(host)) return;
      if (!a.querySelector('img,picture,video,canvas,svg')) return;
      if ((a.textContent || '').trim().length >= 40) return;
      ctx.queue(this._sameBoxWrapper(a, ctx), 'image-link');
    },

    _checkAdLabel(el, ctx) {
      const raw = (el.textContent || '').trim();
      if (!raw || raw.length > 24) return;
      const norm = raw.replace(/[\s\-–—_|·•:：()[\]【】（）「」]/g, '').toLowerCase();
      if (!this.AD_LABELS.includes(norm)) return;
      let best = null;
      let cur = el.parentElement;
      for (let i = 0; i < 5 && cur && !ctx.protect.has(cur) && cur !== document.body; i++) {
        if (this._textLen(cur, ctx) - norm.length > 300) break;
        best = cur;
        cur = cur.parentElement;
      }
      if (best) ctx.queue(best, 'ad-label');
    },

    _checkAdSizes(ctx) {
      const near = (a, b) => Math.abs(a - b) <= 3;
      ctx.adLeaves.forEach(leaf => {
        let cur = leaf;
        for (let i = 0; i < 4 && cur && !ctx.protect.has(cur) && cur !== document.body; i++) {
          const r = cur.getBoundingClientRect();
          if (this.AD_SIZES.some(([w, h]) => near(r.width, w) && near(r.height, h)) && this._textLen(cur, ctx) < 60) {
            ctx.queue(this._sameBoxWrapper(cur, ctx), 'ad-size');
            return;
          }
          cur = cur.parentElement;
        }
      });
    },

    // The outermost ancestor that draws the same box, so the whole slot goes instead of leaving its frame.
    _sameBoxWrapper(el, ctx) {
      let cur = el;
      const r = el.getBoundingClientRect();
      for (let i = 0; i < 6; i++) {
        const p = cur.parentElement;
        if (!p || p === document.body || p === document.documentElement || (ctx && ctx.protect.has(p))) break;
        const pr = p.getBoundingClientRect();
        if (Math.abs(pr.left - r.left) <= 4 && Math.abs(pr.top - r.top) <= 4 &&
            Math.abs(pr.right - r.right) <= 4 && Math.abs(pr.bottom - r.bottom) <= 4) cur = p;
        else break;
      }
      return cur;
    },

    _isPager(el, ctx) {
      if (this._hasToken(this._tokens(el), this.PAGER_TOKENS)) return true;
      if (this._textLen(el, ctx) > 400) return false;
      const links = el.matches('a') ? [el] : Array.from(el.querySelectorAll('a'));
      return links.some(a => /^(next|prev)$/i.test(a.getAttribute('rel') || '') ||
        this.PAGER_LINK_RE.test((a.textContent || '').trim()));
    },

    // Ad slots leave their wrappers behind as empty boxes with margins or a fixed height; hide wrappers
    // that show nothing once the ad inside is gone.
    _collapseShells(hiddenAds, ctx) {
      const seen = new Set();
      hiddenAds.forEach(el => {
        let cur = el.parentElement;
        for (let i = 0; i < 3 && cur && !ctx.protect.has(cur) && !seen.has(cur); i++) {
          seen.add(cur);
          if (this._hidden.has(cur) || this._isOwnUi(cur) || this._showsContent(cur)) break;
          this._hide(cur, 'ad-shell');
          cur = cur.parentElement;
        }
      });
    },

    // Whether anything inside, outside the elements this module hid, still shows text or media.
    _showsContent(root) {
      const visible = (e) => (typeof e.checkVisibility === 'function' ? e.checkVisibility() : e.getClientRects().length > 0);
      const mediaTags = /^(img|picture|video|iframe|canvas|svg|object|embed|input|button|select|textarea)$/;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => {
          if (n.nodeType === 3) {
            return n.nodeValue.trim() && n.parentElement && visible(n.parentElement) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          }
          if (this._hidden.has(n) || /^(script|style|noscript|template)$/.test(n.localName)) return NodeFilter.FILTER_REJECT;
          if (mediaTags.test(n.localName)) return visible(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_SKIP;
        }
      });
      return !!walker.nextNode();
    },

    // Hide every sibling along the path from <body> to the main content.
    _isolate(ctx) {
      for (let n = ctx.main; n && n !== document.body && n.parentElement; n = n.parentElement) {
        Array.from(n.parentElement.children).forEach(s => {
          if (s !== n) this._isolateCheck(s, ctx);
        });
      }
    },

    _isolateCheck(s, ctx) {
      if (ctx.protect.has(s) || this._isOwnUi(s)) return;
      if (/^(script|style|link|meta|noscript|template)$/.test(s.localName)) return;
      if (!this._at('media') && (/^(header|nav)$/.test(s.localName) || /^(banner|navigation)$/.test(s.getAttribute('role') || '') ||
          this._hasToken(this._tokens(s), this.NAV_TOKENS))) return;
      if (this._isPager(s, ctx)) return;
      ctx.queue(s, 'isolate');
    },

    // Popups lock scrolling, blur the page or disable clicks on it; undo that.
    _unlockPage(ctx) {
      const html = document.documentElement;
      const body = document.body;
      const scroller = document.scrollingElement || html;
      const htmlCs = getComputedStyle(html);
      const bodyCs = getComputedStyle(body);
      const scrollable = scroller.scrollHeight > window.innerHeight + 40;
      if (scrollable && htmlCs.overflowY === 'hidden') this._setStyle(html, 'overflow-y', 'auto');
      if (scrollable && bodyCs.overflowY === 'hidden') this._setStyle(body, 'overflow-y', 'visible');
      if (bodyCs.position === 'fixed' && scrollable) this._setStyle(body, 'position', 'static');
      if (bodyCs.pointerEvents === 'none') this._setStyle(body, 'pointer-events', 'auto');
      if (htmlCs.pointerEvents === 'none') this._setStyle(html, 'pointer-events', 'auto');
      ctx.protect.forEach(n => {
        if (n === html) return;
        const f = getComputedStyle(n).filter;
        if (f && f.includes('blur')) this._setStyle(n, 'filter', 'none');
        if (n.hasAttribute('inert')) n.removeAttribute('inert');
      });
    },

    // ---------- Status ----------

    getStats() {
      const byReason = {};
      if (this._hidden) this._hidden.forEach(rec => { byReason[rec.reason] = (byReason[rec.reason] || 0) + 1; });
      let statics = 0;
      if (this._styled) {
        this._styled.forEach((rec, el) => {
          if (rec.has('position') && rec.get('position').value === 'static' && el !== document.body) statics++;
        });
      }
      const main = this._main;
      let mainLabel = 'none';
      if (main) {
        mainLabel = main.localName + (main.id ? `#${main.id}` : '') +
          (typeof main.className === 'string' && main.className.trim() ? '.' + main.className.trim().split(/\s+/)[0] : '');
      }
      return { level: this._level, hidden: this._hidden ? this._hidden.size : 0, byReason, statics, main: mainLabel, scans: this._scanCount, scanMs: this._scanCost };
    },

    debugStatus() {
      const s = this.getStats();
      const reasons = Object.entries(s.byReason).map(([k, v]) => `${k}:${v}`).join(',');
      const sheet = this._sheet ? 'adopted' : (this._styleEl && this._styleEl.isConnected ? 'style' : 'NO-SHEET');
      return `ad L${s.level} ${sheet} hidden=${s.hidden}${reasons ? `(${reasons})` : ''} static=${s.statics} main=${s.main} scans=${s.scans}/${s.scanMs}ms`;
    },

    // ---------- Element Zapper ----------

    _setupGlobalShortcut() {
      if (this._shortcutHandler) return;
      this._shortcutHandler = (e) => {
        if (e.altKey && !e.shiftKey && (e.key === 'z' || e.key === 'Z' || e.code === 'KeyZ')) {
          e.preventDefault();
          if (this._zapperActive) this.stopZapper();
          else this.startZapper();
        }
      };
      window.addEventListener('keydown', this._shortcutHandler, true);
    },

    _stableToken(s) {
      if (!s || s.length > 40 || /^\d/.test(s) || s.includes('__besing')) return false;
      if (/^(css|sc|jsx|emotion|styled|svelte|astro|tw|_)-?[a-z0-9]{4,}$/i.test(s) && /\d/.test(s)) return false;
      if (/\d{3,}/.test(s)) return false;
      if (/[a-z]/i.test(s) && (s.match(/\d/g) || []).length >= 2 && s.length >= 6 && !/[-_]/.test(s)) return false;
      if (/__[a-z0-9]{5,}$/i.test(s) || s.includes(':')) return false;
      return true;
    },

    safeEscape(str) {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(str);
      return String(str).replace(/([ #;&,.+*~':"!^$[\]()=>|/@])/g, '\\$1');
    },

    _isUniqueSelector(sel, el) {
      try {
        const m = document.querySelectorAll(sel);
        return m.length === 1 && m[0] === el;
      } catch (e) {
        return false;
      }
    },

    // Shortest path of stable ids, classes and positions that matches only this element.
    computeSelector(el) {
      if (!el || el === document.body || el === document.documentElement) return '';
      const parts = [];
      let cur = el;
      for (let depth = 0; cur && cur.nodeType === 1 && depth < 8; depth++) {
        if (cur === document.body) {
          parts.unshift('body');
          break;
        }
        if (cur === document.documentElement) break;
        const id = cur.getAttribute('id');
        let part;
        if (id && this._stableToken(id)) {
          part = `#${this.safeEscape(id)}`;
        } else {
          const tag = this.safeEscape(cur.localName);
          const classes = Array.from(cur.classList).filter(c => !c.startsWith('besing') && this._stableToken(c)).slice(0, 2);
          part = tag + classes.map(c => `.${this.safeEscape(c)}`).join('');
          const parent = cur.parentElement;
          if (parent) {
            const same = Array.from(parent.children).filter(s => s.localName === cur.localName);
            if (same.length > 1) {
              let ambiguous = classes.length === 0;
              if (!ambiguous) {
                try { ambiguous = parent.querySelectorAll(`:scope > ${part}`).length > 1; } catch (e) { ambiguous = true; }
              }
              if (ambiguous) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
            }
          }
        }
        parts.unshift(part);
        const sel = parts.join(' > ');
        if (this._isUniqueSelector(sel, el)) return sel;
        cur = cur.parentElement;
      }
      return parts.join(' > ');
    },

    // The element a tap means: a whole floating bar when any part of it is tapped, otherwise the outermost
    // wrapper drawing the same box as the tapped element.
    _resolveTarget(el) {
      const body = document.body;
      const main = this._main;
      let floating = null;
      for (let n = el; n && n !== body && n !== document.documentElement; n = n.parentElement) {
        const pos = getComputedStyle(n).position;
        if ((pos === 'fixed' || pos === 'sticky' || pos === '-webkit-sticky') && !(main && n.contains(main))) floating = n;
      }
      if (floating) return floating;
      return this._sameBoxWrapper(el, null);
    },

    _targetAt(x, y) {
      const list = document.elementsFromPoint(x, y);
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        if (el === this._zapFrame || el === document.documentElement || el === document.body) continue;
        if (this._isOwnUi(el)) continue;
        return this._resolveTarget(el);
      }
      return null;
    },

    startZapper(onZappedCallback) {
      if (this._zapperActive) return;
      if (!this._hidden) {
        // Launched while the cleaner is off: run with zaps only.
        this.init({ ...(this._config || {}), level: 0 });
      }
      this._zapperActive = true;
      this._zapCallback = typeof onZappedCallback === 'function' ? onZappedCallback : null;
      this._zapHistory = [];
      window.__BESING_ZAPPER_ACTIVE__ = true;
      if (typeof unsafeWindow !== 'undefined') {
        try { unsafeWindow.__BESING_ZAPPER_ACTIVE__ = true; } catch (e) {}
      }
      const mgr = this._getManager();
      if (mgr && typeof mgr.closeModal === 'function') mgr.closeModal();

      // A same-origin frame over the whole page: taps land in it, so neither the page nor its ad frames
      // receive any event while zapping.
      const frame = document.createElement('iframe');
      frame.setAttribute('data-besing-ui', 'zapper');
      frame.setAttribute('aria-label', 'BESing Element Zapper');
      frame.setAttribute('title', 'BESing Element Zapper');
      const supportsPopover = typeof frame.showPopover === 'function';
      if (supportsPopover) frame.setAttribute('popover', 'manual');
      const fs = frame.style;
      [['position', 'fixed'], ['inset', '0'], ['top', '0'], ['left', '0'], ['width', '100%'], ['height', '100%'],
        ['max-width', 'none'], ['max-height', 'none'], ['margin', '0'], ['padding', '0'], ['border', '0'],
        ['background', 'transparent'], ['z-index', '2147483647'], ['display', 'block'], ['visibility', 'visible'],
        ['opacity', '1'], ['pointer-events', 'auto'], ['color-scheme', 'normal'], ['transform', 'none'], ['filter', 'none']
      ].forEach(([p, v]) => fs.setProperty(p, v, 'important'));
      frame.addEventListener('load', () => this._buildZapperUi(frame));
      (document.documentElement || document.body).appendChild(frame);
      if (supportsPopover) {
        try { frame.showPopover(); } catch (e) {}
      }
      this._zapFrame = frame;
      this._buildZapperUi(frame);

      this._zapParentKeyHandler = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.stopZapper();
        }
      };
      window.addEventListener('keydown', this._zapParentKeyHandler, true);
      this._zapScrollHandler = () => {
        if (this._zapUi && this._zapUi.lastPoint && this._zapUi.lastPoint.mouse) {
          this._zapHover(this._zapUi.lastPoint.x, this._zapUi.lastPoint.y);
        }
      };
      window.addEventListener('scroll', this._zapScrollHandler, { passive: true });
    },

    _buildZapperUi(frame) {
      if (!this._zapperActive || frame !== this._zapFrame) return;
      const doc = frame.contentDocument;
      if (!doc || doc.getElementById('besing-zap-root')) return;
      if (!doc.documentElement) doc.appendChild(doc.createElement('html'));
      if (!doc.body) doc.documentElement.appendChild(doc.createElement('body'));
      const css = (el, text) => { el.style.cssText = text; return el; };
      css(doc.documentElement, 'margin:0;padding:0;height:100%;background:transparent;color-scheme:normal;overflow:hidden;');
      css(doc.body, 'margin:0;padding:0;height:100%;background:transparent;overflow:hidden;touch-action:none;cursor:crosshair;' +
        '-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;');

      const root = css(doc.createElement('div'), 'position:fixed;inset:0;');
      root.id = 'besing-zap-root';

      const box = css(doc.createElement('div'), 'position:fixed;display:none;pointer-events:none;border:2.5px solid #ef4444;' +
        'background:rgba(239,68,68,0.22);border-radius:4px;box-shadow:0 0 16px rgba(239,68,68,0.6);box-sizing:border-box;');
      const badge = css(doc.createElement('div'), 'position:absolute;left:-2px;bottom:100%;margin-bottom:3px;background:#ef4444;color:#fff;' +
        'font:700 10px/1.4 ui-monospace,Menlo,Consolas,monospace;padding:2px 6px;border-radius:4px;white-space:nowrap;' +
        'max-width:90vw;overflow:hidden;text-overflow:ellipsis;');
      box.appendChild(badge);

      const hud = css(doc.createElement('div'), 'position:fixed;top:10px;left:50%;transform:translateX(-50%);width:calc(100% - 24px);' +
        'max-width:520px;box-sizing:border-box;background:rgba(15,23,42,0.96);border:1.5px solid rgba(239,68,68,0.7);border-radius:12px;' +
        'padding:8px 10px;box-shadow:0 10px 30px rgba(0,0,0,0.6);display:flex;flex-direction:column;gap:6px;cursor:default;color:#f1f5f9;');
      const row = css(doc.createElement('div'), 'display:flex;align-items:center;gap:8px;');
      const tag = css(doc.createElement('span'), 'background:#ef4444;color:#fff;font-size:10px;font-weight:800;padding:2px 7px;border-radius:6px;flex-shrink:0;');
      tag.textContent = '⚡ ZAPPER';
      const hint = css(doc.createElement('span'), 'font-size:12px;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;');
      hint.textContent = 'Tap anything to hide it';
      row.appendChild(tag);
      row.appendChild(hint);
      const btnStyle = 'background:rgba(255,255,255,0.14);border:1px solid rgba(255,255,255,0.25);color:#fff;font-size:12px;' +
        'font-weight:700;padding:6px 10px;border-radius:7px;cursor:pointer;flex:1;font-family:inherit;';
      const actions = css(doc.createElement('div'), 'display:flex;gap:6px;');
      const mkBtn = (label, title, fn) => {
        const b = css(doc.createElement('button'), btnStyle);
        b.type = 'button';
        b.textContent = label;
        b.title = title;
        b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
        actions.appendChild(b);
        return b;
      };
      mkBtn('↶ Undo', 'Show the last hidden element again', () => this._zapUndo());
      mkBtn('⬆ Bigger', 'Hide the container around the last hidden element instead', () => this._zapWider());
      const done = mkBtn('✓ Done', 'Leave the Zapper (Esc)', () => this.stopZapper());
      done.style.background = '#ef4444';
      done.style.borderColor = '#ef4444';
      const status = css(doc.createElement('div'), 'font:600 10px/1.4 ui-monospace,Menlo,Consolas,monospace;color:#4ade80;' +
        'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:14px;');
      hud.appendChild(row);
      hud.appendChild(actions);
      hud.appendChild(status);

      root.appendChild(box);
      root.appendChild(hud);
      doc.body.appendChild(root);
      this._zapUi = { doc, box, badge, hud, status, down: null, lastPoint: null, raf: 0 };

      const inHud = (e) => hud.contains(e.target);
      doc.addEventListener('pointerdown', (e) => {
        if (inHud(e)) return;
        e.preventDefault();
        this._zapUi.down = { x: e.clientX, y: e.clientY, lastY: e.clientY, lastX: e.clientX, panning: false, id: e.pointerId };
        if (e.pointerType !== 'mouse') this._zapHover(e.clientX, e.clientY);
      });
      doc.addEventListener('pointermove', (e) => {
        const ui = this._zapUi;
        if (!ui) return;
        ui.lastPoint = { x: e.clientX, y: e.clientY, mouse: e.pointerType === 'mouse' };
        const d = ui.down;
        if (d && e.pointerType !== 'mouse') {
          // Touch drags scroll the page underneath.
          if (!d.panning && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) {
            d.panning = true;
            box.style.display = 'none';
          }
          if (d.panning) {
            window.scrollBy(d.lastX - e.clientX, d.lastY - e.clientY);
            d.lastX = e.clientX;
            d.lastY = e.clientY;
          }
          return;
        }
        if (inHud(e)) {
          box.style.display = 'none';
          return;
        }
        if (ui.raf) return;
        ui.raf = requestAnimationFrame(() => {
          ui.raf = 0;
          if (this._zapUi === ui && ui.lastPoint) this._zapHover(ui.lastPoint.x, ui.lastPoint.y);
        });
      });
      doc.addEventListener('pointerup', (e) => {
        const d = this._zapUi && this._zapUi.down;
        if (this._zapUi) this._zapUi.down = null;
        if (inHud(e) || !d || d.panning) return;
        if (e.button !== undefined && e.button > 0) return;
        e.preventDefault();
        const target = this._targetAt(e.clientX, e.clientY);
        if (target) this._zapElement(target);
        else this._zapStatus('Nothing to hide here');
        box.style.display = 'none';
      });
      doc.addEventListener('pointercancel', () => { if (this._zapUi) this._zapUi.down = null; });
      doc.addEventListener('wheel', (e) => {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? window.innerHeight : 1);
        window.scrollBy(e.deltaX * unit, e.deltaY * unit);
      }, { passive: false });
      doc.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.stopZapper();
      });
      doc.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.stopZapper();
        else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) this._zapUndo();
      });
      try { frame.contentWindow.focus(); } catch (e) {}
    },

    _zapHover(x, y) {
      const ui = this._zapUi;
      if (!ui) return;
      const target = this._targetAt(x, y);
      if (!target) {
        ui.box.style.display = 'none';
        return;
      }
      const r = target.getBoundingClientRect();
      ui.box.style.display = 'block';
      ui.box.style.left = `${r.left}px`;
      ui.box.style.top = `${r.top}px`;
      ui.box.style.width = `${r.width}px`;
      ui.box.style.height = `${r.height}px`;
      ui.badge.style.bottom = r.top < 24 ? 'auto' : '100%';
      ui.badge.style.top = r.top < 24 ? '2px' : 'auto';
      ui.badge.textContent = `${this.computeSelector(target)} (${Math.round(r.width)}×${Math.round(r.height)})`;
    },

    _zapStatus(text) {
      if (this._zapUi) this._zapUi.status.textContent = text;
    },

    _zapElement(target) {
      const sel = this.computeSelector(target);
      if (!sel) return;
      this._hide(target, 'zap');
      const { site } = this.getZapLists();
      const list = site.includes(sel) ? site : site.concat([sel]);
      this._zapHistory.push({ el: target, sel, added: !site.includes(sel) });
      this._saveSiteZaps(list);
      this._applySheet();
      this._zapStatus(`Hidden: ${sel}`);
    },

    _zapUndo() {
      const last = this._zapHistory.pop();
      if (!last) {
        this._zapStatus('Nothing to undo');
        return;
      }
      this._unhide(last.el);
      if (last.added) {
        const { site } = this.getZapLists();
        this._saveSiteZaps(site.filter(s => s !== last.sel));
        this._applySheet();
      }
      this._zapStatus(`Restored: ${last.sel}`);
    },

    _zapWider() {
      const last = this._zapHistory[this._zapHistory.length - 1];
      if (!last) {
        this._zapStatus('Hide something first');
        return;
      }
      const parent = last.el.parentElement;
      if (!parent || parent === document.body || parent === document.documentElement) {
        this._zapStatus('Already the largest block');
        return;
      }
      this._zapUndo();
      this._zapElement(this._sameBoxWrapper(parent, null));
    },

    stopZapper() {
      if (!this._zapperActive && !this._zapFrame) return;
      this._zapperActive = false;
      window.__BESING_ZAPPER_ACTIVE__ = false;
      if (typeof unsafeWindow !== 'undefined') {
        try { unsafeWindow.__BESING_ZAPPER_ACTIVE__ = false; } catch (e) {}
      }
      if (this._zapUi && this._zapUi.raf) cancelAnimationFrame(this._zapUi.raf);
      this._zapUi = null;
      if (this._zapFrame) {
        this._zapFrame.remove();
        this._zapFrame = null;
      }
      if (this._zapParentKeyHandler) {
        window.removeEventListener('keydown', this._zapParentKeyHandler, true);
        this._zapParentKeyHandler = null;
      }
      if (this._zapScrollHandler) {
        window.removeEventListener('scroll', this._zapScrollHandler, { passive: true });
        this._zapScrollHandler = null;
      }
      this._zapCallback = null;
      this._zapHistory = [];
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><polygon points=\"13 2 3 14 12 14 11 22 21 10 12 10 13 2\"></polygon></svg>";
      mod.author = "BESing Team";
      mod.category = "Privacy";
      return mod;
    })(),

    // Module: AD Prevent Redirect
    (() => {
      const mod = {
    id: 'prevent-redirect',
    name: 'AD Prevent Redirect',
    version: '1.7.0',
    description: 'Blocks auto-redirects, popups, and malicious script traps.',
    category: 'Security',
    _cfg: null,
    _gateCount: 0,
    _lateHandled: false,
    _origOpen: null,
    _origUnsafeOpen: null,
    _origWebSocket: null,
    _origUnsafeWebSocket: null,
    _origFunction: null,
    _origUnsafeFunction: null,
    _origSetTimeout: null,
    _origUnsafeSetTimeout: null,
    _origSetInterval: null,
    _origUnsafeSetInterval: null,
    _origAnchorClick: null,
    _origElementClick: null,
    _origAssign: null,
    _origReplace: null,
    _origScriptSrcDesc: null,
    _origIframeSrcDesc: null,
    _origAppendChild: null,
    _origInsertBefore: null,
    _origInsertAdjacentHTML: null,
    _origAEL: null,
    _origDocAEL: null,
    _origDocWrite: null,
    _origDocWriteln: null,
    _scriptObserver: null,
    _clickHandler: null,
    _auxClickHandler: null,
    _touchHandler: null,
    _beforeUnloadHandler: null,
    _userIntentionalClick: false,
    _userClickTimer: null,
    _injectedGuardEl: null,
    _navigationTarget: null,
    _navigateHandler: null,
    _sweepHandler: null,

    _isSameHost(targetUrl) {
      if (!targetUrl || typeof targetUrl !== 'string') return true;
      const trimmed = targetUrl.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('javascript:') || trimmed.startsWith('mailto:') || trimmed.startsWith('tel:')) {
        return true;
      }
      try {
        const parsed = new URL(trimmed, window.location.href);
        if (parsed.protocol === 'javascript:' || parsed.protocol === 'about:') return true;
        const curHost = (window.location.hostname || '').toLowerCase();
        const targetHost = (parsed.hostname || '').toLowerCase();
        if (!targetHost || !curHost) return true;
        return targetHost === curHost || targetHost.endsWith('.' + curHost) || curHost.endsWith('.' + targetHost);
      } catch (e) {
        return false;
      }
    },

    _isAdOrRedirectUrl(targetUrl) {
      if (!targetUrl || typeof targetUrl !== 'string') return false;
      const u = targetUrl.toLowerCase().trim();
      if (!u || u.startsWith('#') || u.startsWith('javascript:') || u.startsWith('about:')) return false;

      // 1. Relative or absolute script paths commonly used for mobile redirect and malicious tracking
      if (/(?:^|\/)(?:config\/)?(?:v\d+|tj|fumeiti|ads?|union|pop|float|jump|tongji|statistics)\.js(?:$|\?)/i.test(u)) {
        return true;
      }

      // 2. Non-standard ports commonly used by evasive ad/redirect servers
      if (/:(8001|8002|8003|8080|8081|8887|8888|9999|20091|20092|20093)\b/.test(u)) {
        if (!this._isSameHost(u)) return true;
      }

      // 3. Known mobile ad / redirect networks
      const adDomains = [
        'lkg6odg', 'kt6th8f', 'fumeiti', 'comprelu', 'dsygc',
        'uuysi5', 'uuysi6', '5bjoeih', 'xq04k6u', 'qq26oeg',
        'adzxdimq', 'vdxqxca', 'oybhpsij', 'popcash', 'propellerads',
        'exoclick', 'adsterra', 'clickadu', 'richpush', 'trafficjunky',
        'adservice', 'adnetwork', 'tsyndicate', 'hilltopads', 'adcash',
        'juicyads', 'yabidos', '7461c', '7461m'
      ];
      for (let i = 0; i < adDomains.length; i++) {
        if (u.includes(adDomains[i])) return true;
      }

      // 4. Known ad tracking redirect url path patterns
      if (/(\/sc\/\d+|\/cc\/\d+|\/d\/\d+|\/mj1\/\d+|\/stats\/\d+|\/push\/|\/stat\/|\/click\/)/.test(u) && !this._isSameHost(u)) {
        return true;
      }
      if ((u.includes('?n=') || u.includes('&target=1') || u.includes('is_not=1') || u.includes('ikooenpn') || u.includes('srisnadi')) && !this._isSameHost(u)) {
        return true;
      }

      return false;
    },

    _isAdCode(codeStr) {
      if (!codeStr || typeof codeStr !== 'string') return false;
      const s = codeStr.toLowerCase();
      // 1. Direct location hijacking with ad tokens or evasion params
      if (/(top\.location|window\.location|location\.href)\s*(!=|==|=)/.test(s) && (s.includes('http') || s.includes('target=1') || s.includes('purl') || s.includes('ikooenpn') || s.includes('srisnadi') || s.includes(':800') || s.includes(':888') || s.includes('7461') || s.includes('comprelu') || s.includes('kt6th8f') || s.includes('lkg6odg') || s.includes('adzxdimq') || s.includes('dsygc'))) {
        return true;
      }
      // 2. Mobile touch/sensor trap listeners that manipulate location
      if ((s.includes('touchend') || s.includes('touchstart') || s.includes('changedtouches') || s.includes('clientheight')) && (s.includes('location.href') || s.includes('top.location') || s.includes('window.location'))) {
        return true;
      }
      // 3. Mobile ad skip delay timers & evasion functions
      if (/(compel_skip_delay|seo_skip_delay|compel_click|ikooenpn_m|srisnadi_m|wsxg|adzxdimq|oybhpsij|7461c|7461m)/.test(s)) {
        return true;
      }
      // 4. Evasive websocket payload loaders
      if (s.includes('new function') && (s.includes('_tdcs') || s.includes('wvsyru') || s.includes('nnkqek') || s.includes('7461'))) {
        return true;
      }
      return false;
    },

    // Verdict cache: frameworks re-register the same listener and timer functions constantly,
    // and toString() plus the regex scan is the costliest part of every hooked call.
    _fnVerdicts: null,

    _isAdFunction(fn) {
      if (typeof fn !== 'function') return false;
      if (!this._fnVerdicts) this._fnVerdicts = new WeakMap();
      const cached = this._fnVerdicts.get(fn);
      if (cached !== undefined) return cached;
      let verdict = false;
      try {
        verdict = this._isAdCode(Function.prototype.toString.call(fn));
      } catch (e) {}
      this._fnVerdicts.set(fn, verdict);
      return verdict;
    },

    _createFakeWindow(url) {
      const fake = {
        closed: false,
        name: '',
        opener: window,
        parent: window,
        top: window,
        frames: [],
        length: 0,
        close() { this.closed = true; },
        focus() {},
        blur() {},
        postMessage() {},
        print() {},
        stop() {},
        location: {
          href: url || 'about:blank',
          hash: '',
          host: '',
          hostname: '',
          origin: '',
          pathname: '',
          port: '',
          protocol: 'https:',
          search: '',
          assign() {},
          replace() {},
          reload() {},
          toString() { return url || 'about:blank'; }
        },
        document: {
          open() { return this; },
          close() {},
          write() {},
          writeln() {},
          createElement(tag) { return document.createElement(tag || 'div'); }
        },
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() { return true; }
      };
      fake.window = fake;
      return fake;
    },

    _createFakeWebSocket(url) {
      this.notifyBlocked(url, 'ad tunnel WebSocket');
      return {
        url: url,
        readyState: 3, // CLOSED
        bufferedAmount: 0,
        extensions: '',
        protocol: '',
        binaryType: 'blob',
        send() {},
        close() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() { return true; }
      };
    },

    _isTrapStyle(style) {
      if (!style) return false;
      const hidden = style.includes('opacity:0.01') || style.includes('opacity: 0.01') || style.includes('opacity:0;') || style.includes('opacity: 0;');
      const layered = style.includes('position:fixed') || style.includes('position: fixed') || style.includes('position:absolute') || style.includes('position: absolute');
      return hidden && layered;
    },

    // Removes traps that were already in the page when this module started: invisible tap overlays
    // and ad iframes. The hooks only see what is added after init, so this matters when the
    // userscript manager injected late and the page's ad scripts have already run.
    _sweepExisting() {
      let removed = 0;
      try {
        document.querySelectorAll('div[style], a[style]').forEach(el => {
          if (el.closest && el.closest('besing-host, besing-log-viewer, #besing-zapper-hud')) return;
          if (this._isTrapStyle(el.getAttribute('style') || '')) {
            el.remove();
            removed++;
          }
        });
        document.querySelectorAll('iframe[src]').forEach(el => {
          if (this._isAdOrRedirectUrl(el.getAttribute('src') || '')) {
            el.remove();
            removed++;
          }
        });
      } catch (e) {}
      if (removed) this.notifyBlocked(`${removed} element(s)`, 'traps already in the page');
      return removed;
    },

    // Navigation API guard. The `navigate` event fires when a navigation starts, however it was
    // triggered (a `location.href` assignment, a timer or a touch handler registered long before
    // this module ran), so it still protects pages where BESing was injected after the page's
    // scripts. Policy matches the rest of the module: script-driven navigation may not leave the site.
    _attachNavigationGuard(unsafeWin) {
      const nav = (unsafeWin && unsafeWin.navigation) || window.navigation;
      if (!nav || typeof nav.addEventListener !== 'function') return false;
      const self = this;
      this._navigateHandler = function (e) {
        try {
          if (e.navigationType === 'reload' || e.navigationType === 'traverse') return;
          if (e.downloadRequest !== null && e.downloadRequest !== undefined) return;
          // Form posts (logins, payment confirmations) are left alone; ad scripts do not use them.
          if (e.formData) return;
          const url = e.destination && e.destination.url;
          const isAd = self._isAdOrRedirectUrl(url);
          const isExternal = !self._isSameHost(url);
          if (!isAd && !isExternal) return;
          if (!e.cancelable) {
            // The browser does not let this one be stopped. Reported so the debug log shows it.
            if (!e.userInitiated || isAd) {
              try {
                window.dispatchEvent(new CustomEvent('besing:redirect-missed', {
                  detail: { url, reason: 'navigation not cancelable' }
                }));
              } catch (err) {}
            }
            return;
          }
          // Links the user tapped are judged by the click guard instead.
          if (e.userInitiated && !isAd) return;
          e.preventDefault();
          self.notifyBlocked(url, isAd ? 'ad redirect (navigate event)' : 'script redirect off-site (navigate event)');
        } catch (err) {}
      };
      nav.addEventListener('navigate', this._navigateHandler);
      this._navigationTarget = nav;
      return true;
    },

    // A new tab to a page on this site is allowed when the user just tapped or clicked: a real
    // http(s) URL (blank popups are later pointed at ads), not an ad URL, during a user gesture.
    // Without the User Activation API there is no way to tell, so the popup stays blocked.
    _isUserSameSiteTab(url) {
      if (!url || typeof url !== 'string') return false;
      let parsed;
      try { parsed = new URL(url.trim(), window.location.href); } catch (e) { return false; }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      if (!this._isSameHost(parsed.href) || this._isAdOrRedirectUrl(parsed.href)) return false;
      const ua = typeof navigator !== 'undefined' ? navigator.userActivation : null;
      return !!(ua && ua.isActive);
    },

    // Strict options. All are off unless the user turns them on, because each one breaks sites
    // that need their scripts. See docs/scripts/prevent-redirect.md, "Strict Protection".
    //   blockScripts:    'off' | 'third-party' | 'all'   script gate, effective when BESing starts first
    //   scriptAllowlist: hosts whose scripts the gate always allows (string, one per line or comma separated)
    //   lateStart:       'off' | 'purge-timers' | 'rebuild'   what to undo when BESing starts after the page
    _normalizeConfig(cfg) {
      const c = (cfg && typeof cfg === 'object') ? cfg : {};
      const blockScripts = (c.blockScripts === 'third-party' || c.blockScripts === 'all') ? c.blockScripts : 'off';
      const lateStart = (c.lateStart === 'purge-timers' || c.lateStart === 'rebuild') ? c.lateStart : 'off';
      const rawList = Array.isArray(c.scriptAllowlist) ? c.scriptAllowlist : String(c.scriptAllowlist || '').split(/[\s,]+/);
      const scriptAllowlist = rawList
        .map(h => String(h).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/^\*\./, '').replace(/:\d+$/, ''))
        .filter(h => /^[a-z0-9.-]+$/.test(h));
      return { blockScripts, lateStart, scriptAllowlist };
    },

    // Registrable-domain approximation: `img.example.com` and `www.example.com` are the same site,
    // as are `a.example.co.uk` and `b.example.co.uk`. IP addresses compare whole.
    _siteKey(host) {
      const h = String(host || '').toLowerCase().replace(/\.$/, '');
      if (!h || /^[\d.]+$/.test(h) || h.includes(':')) return h;
      const parts = h.split('.');
      if (parts.length <= 2) return h;
      const sld = parts[parts.length - 2];
      const tld = parts[parts.length - 1];
      const keep = (tld.length === 2 && /^(co|com|net|org|gov|edu|ac|or|ne|go)$/.test(sld)) ? 3 : 2;
      return parts.slice(-keep).join('.');
    },

    _isAllowlistedHost(host) {
      const list = (this._cfg && this._cfg.scriptAllowlist) || [];
      const h = String(host || '').toLowerCase();
      return list.some(a => h === a || h.endsWith('.' + a));
    },

    // Whether the script gate stops a script with this `src` ('' for an inline script).
    _gateBlocksScript(src) {
      const mode = this._cfg ? this._cfg.blockScripts : 'off';
      if (mode === 'off') return false;
      const raw = typeof src === 'string' ? src.trim() : '';
      if (!raw) return mode === 'all';
      let parsed;
      try { parsed = new URL(raw, window.location.href); } catch (e) { return mode === 'all'; }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return mode === 'all';
      const host = parsed.hostname.toLowerCase();
      if (this._isAllowlistedHost(host)) return false;
      if (mode === 'all') return true;
      return this._siteKey(host) !== this._siteKey(window.location.hostname);
    },

    _isExecutableScript(node) {
      if (!node || node.tagName !== 'SCRIPT' || node.id === '__besing_pr_guard__') return false;
      const t = (node.getAttribute('type') || '').trim().toLowerCase();
      if (t === 'javascript/blocked') return false;
      return !t || t === 'module' || /(java|ecma)script/.test(t);
    },

    // Neutralizes a script element the gate stops. Changing `type` before the browser prepares the
    // element is what keeps it from running; parsers prepare a script only after a microtask
    // checkpoint, which is when the DOM observer runs.
    _gateScriptNode(node) {
      if (!this._isExecutableScript(node)) return false;
      const src = node.getAttribute('src') || '';
      if (!this._gateBlocksScript(src)) return false;
      try { node.type = 'javascript/blocked'; } catch (e) {}
      this._noteGated(src || 'inline script');
      return true;
    },

    // Gate blocks are counted and reported on their own event, not as redirects, so a page with many
    // third-party scripts does not flood the redirect alert.
    _noteGated(src) {
      this._gateCount++;
      console.info('[BESing Prevent Redirect] Script gate stopped:', src);
      try {
        window.dispatchEvent(new CustomEvent('besing:scripts-gated', { detail: { url: String(src), count: this._gateCount } }));
      } catch (e) {}
    },

    // Cancels every timer and interval the given window has scheduled so far. Timer ids are
    // sequential, so every id below a fresh one covers them all. Returns the highest id cleared.
    _purgeTimers(win) {
      try {
        const newest = Number(win.setTimeout(function () {}, 0)) || 0;
        const last = Math.min(newest, 500000);
        for (let id = last; id > 0; id--) {
          win.clearTimeout(id);
          win.clearInterval(id);
        }
        return last;
      } catch (e) {
        return 0;
      }
    },

    // Strips everything that can run code or hold a tap trap from a detached copy of the page.
    _sanitizeTree(root) {
      const drop = [
        'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal',
        'besing-host', 'besing-log-viewer', '[id^="besing-"]', '[id^="__besing"]',
        'meta[http-equiv="refresh" i]', 'link[rel="modulepreload"]', 'link[rel~="preload"][as="script"]'
      ].join(', ');
      root.querySelectorAll(drop).forEach(el => el.remove());

      const urlAttrs = new Set(['href', 'src', 'action', 'formaction', 'xlink:href']);
      const lazyAttrs = ['data-src', 'data-original', 'data-lazy-src'];
      const traps = [];
      [root, ...root.querySelectorAll('*')].forEach(el => {
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on') || (urlAttrs.has(name) && /^\s*javascript:/i.test(attr.value))) {
            el.removeAttribute(attr.name);
          }
        }
        // Lazy loaders are page scripts, so images they had not reached yet would stay blank.
        if (el.tagName === 'IMG') {
          const cur = el.getAttribute('src') || '';
          if (!cur || cur.startsWith('data:')) {
            const lazy = lazyAttrs.map(a => el.getAttribute(a)).find(Boolean);
            if (lazy) el.setAttribute('src', lazy);
          }
        }
        if (el !== root && this._isTrapStyle(el.getAttribute('style') || '')) traps.push(el);
      });
      traps.forEach(el => el.remove());
    },

    // Replaces the live page with a script-free copy of itself. Listeners the page attached to its
    // elements stay with the discarded originals, and the copy keeps text that scripts wrote
    // (document.write chapters, rendered content), which a re-fetch of the HTML would lose.
    _rebuildPage() {
      const oldRoot = document.documentElement;
      if (!oldRoot) return false;
      try { window.stop(); } catch (e) {}
      try {
        const copy = oldRoot.cloneNode(true);
        this._sanitizeTree(copy);
        document.replaceChild(copy, oldRoot);
        return true;
      } catch (e) {
        console.warn('[BESing Prevent Redirect] Page rebuild failed:', e);
        return false;
      }
    },

    // Called once by the manager right after the boot-time init (and by the standalone script).
    // A late start means the page's scripts already ran; the `lateStart` option decides how much of
    // their work to undo. Child frames are left alone.
    handleLateStart() {
      if (this._lateHandled) return null;
      this._lateHandled = true;
      const action = this._cfg ? this._cfg.lateStart : 'off';
      if (action === 'off' || document.readyState === 'loading') return null;
      let isTop = false;
      try { isTop = window.top === window.self; } catch (e) {}
      if (!isTop) return null;

      const unsafeWin = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : window;
      let timersUpTo = this._purgeTimers(window);
      if (unsafeWin !== window) timersUpTo = Math.max(timersUpTo, this._purgeTimers(unsafeWin));
      // The page-world guard purges the page's own timers, which an isolated world cannot reach.
      try { document.dispatchEvent(new CustomEvent('besing:pr-purge')); } catch (e) {}

      const rebuilt = action === 'rebuild' ? this._rebuildPage() : false;
      const result = { action, timersUpTo, rebuilt, ready: document.readyState };
      console.warn('[BESing Prevent Redirect] Late start handled:', result);
      try { window.dispatchEvent(new CustomEvent('besing:late-start-handled', { detail: result })); } catch (e) {}
      return result;
    },

    onConfigChange(cfg) {
      this._cfg = this._normalizeConfig(cfg);
      this._sendGuardConfig(true);
    },

    notifyBlocked(targetUrl, reason) {
      console.warn(`[BESing Prevent Redirect] Blocked ${reason}:`, targetUrl);
      try {
        window.dispatchEvent(new CustomEvent('besing:redirect-blocked', {
          detail: { url: targetUrl, reason }
        }));
      } catch (e) {}
    },

    _recordUserClick(e) {
      if (typeof window !== 'undefined' && window.__BESING_ZAPPER_ACTIVE__) return;
      const target = e && e.target;
      const link = target && target.closest ? target.closest('a') : null;
      if (link) {
        const href = link.getAttribute('href') || link.href;
        if (!href || typeof href !== 'string') return;
        const trimmed = href.trim();
        if (trimmed === '#' || trimmed.startsWith('#') || trimmed.startsWith('javascript:') || this._isAdOrRedirectUrl(trimmed)) {
          return;
        }
        if (this._isSameHost(trimmed)) {
          this._userIntentionalClick = true;
          if (this._userClickTimer) clearTimeout(this._userClickTimer);
          this._userClickTimer = setTimeout(() => {
            this._userIntentionalClick = false;
          }, 3000);
        }
      }
    },

    init(cfg) {
      this.destroy();
      this._cfg = this._normalizeConfig(cfg);
      const self = this;
      const unsafeWin = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : window;

      // 1. Intercept Function constructor (new Function) to block decrypted mobile ad payloads
      try {
        const OrigFunction = unsafeWin.Function || window.Function;
        this._origFunction = window.Function;
        const hookedFunction = function(...args) {
          const code = args[args.length - 1] || '';
          if (typeof code === 'string' && self._isAdCode(code)) {
            self.notifyBlocked('dynamic payload', 'malicious new Function redirect payload');
            return function() {};
          }
          return OrigFunction.apply(this, args);
        };
        hookedFunction.prototype = OrigFunction.prototype;
        window.Function = hookedFunction;
        if (unsafeWin && unsafeWin !== window) {
          this._origUnsafeFunction = unsafeWin.Function;
          try { unsafeWin.Function = hookedFunction; } catch (e) {}
        }
      } catch (e) {}

      // 2. Intercept EventTarget.prototype.addEventListener & drop malicious listeners
      try {
        const eventProto = (unsafeWin.EventTarget || EventTarget).prototype;
        const origAEL = eventProto.addEventListener;
        this._origAEL = origAEL;
        const hookedAEL = function(type, listener, options) {
          if (type === 'devicemotion' || type === 'deviceorientation') {
            console.warn('[BESing Prevent Redirect] Suppressed mobile sensor trap:', type);
            return;
          }
          if (typeof listener === 'function' && self._isAdFunction(listener)) {
            self.notifyBlocked(type, 'malicious redirect event listener');
            return;
          }
          return origAEL.call(this, type, listener, options);
        };
        eventProto.addEventListener = hookedAEL;
      } catch (e) {}

      // 3. Intercept setTimeout & setInterval to drop auto-redirect timers
      try {
        const origSetTimeout = window.setTimeout;
        this._origSetTimeout = origSetTimeout;
        const hookedSetTimeout = function(handler, delay, ...args) {
          if (typeof handler === 'function' && self._isAdFunction(handler)) {
            self.notifyBlocked('timer', 'malicious auto-redirect setTimeout');
            return 0;
          }
          return origSetTimeout.call(this, handler, delay, ...args);
        };
        window.setTimeout = hookedSetTimeout;
        if (unsafeWin && unsafeWin !== window) {
          this._origUnsafeSetTimeout = unsafeWin.setTimeout;
          try { unsafeWin.setTimeout = hookedSetTimeout; } catch (e) {}
        }

        const origSetInterval = window.setInterval;
        this._origSetInterval = origSetInterval;
        const hookedSetInterval = function(handler, delay, ...args) {
          if (typeof handler === 'function' && self._isAdFunction(handler)) {
            self.notifyBlocked('timer', 'malicious auto-redirect setInterval');
            return 0;
          }
          return origSetInterval.call(this, handler, delay, ...args);
        };
        window.setInterval = hookedSetInterval;
        if (unsafeWin && unsafeWin !== window) {
          this._origUnsafeSetInterval = unsafeWin.setInterval;
          try { unsafeWin.setInterval = hookedSetInterval; } catch (e) {}
        }
      } catch (e) {}

      // 4. Hook WebSocket to block ad tunnels (e.g. wss://...:20091, :20093, :8887)
      try {
        const OrigWS = unsafeWin.WebSocket || window.WebSocket;
        if (OrigWS) {
          this._origWebSocket = window.WebSocket;
          const hookedWebSocket = function(url, protocols) {
            if (self._isAdOrRedirectUrl(url)) {
              return self._createFakeWebSocket(url);
            }
            return new OrigWS(url, protocols);
          };
          hookedWebSocket.prototype = OrigWS.prototype;
          hookedWebSocket.CONNECTING = 0;
          hookedWebSocket.OPEN = 1;
          hookedWebSocket.CLOSING = 2;
          hookedWebSocket.CLOSED = 3;
          window.WebSocket = hookedWebSocket;
          if (unsafeWin && unsafeWin !== window) {
            this._origUnsafeWebSocket = unsafeWin.WebSocket;
            try { unsafeWin.WebSocket = hookedWebSocket; } catch (e) {}
          }
        }
      } catch (e) {}

      // 5. Hook window.open in current scope and unsafeWindow
      const hookedOpen = function (url, target, features) {
        const isExt = url && !self._isSameHost(url);
        const isNewTab = target === '_blank' || target === '_new' || !target;
        const isAd = self._isAdOrRedirectUrl(url);

        if ((isExt || isNewTab || isAd) && !self._isUserSameSiteTab(url)) {
          self.notifyBlocked(url || 'about:blank', isAd ? 'ad window.open redirect' : (isExt ? 'external window.open redirect' : 'new tab popup'));
          return self._createFakeWindow(url);
        }

        const orig = self._origUnsafeOpen || self._origOpen || window.open;
        try {
          return orig.call(this || window, url, target, features);
        } catch (e) {
          return self._createFakeWindow(url);
        }
      };

      this._origOpen = window.open;
      window.open = hookedOpen;
      if (unsafeWin && unsafeWin !== window) {
        this._origUnsafeOpen = unsafeWin.open;
        try { unsafeWin.open = hookedOpen; } catch (e) {}
      }

      // 6. Hook HTMLScriptElement.prototype.src to intercept ad script injections
      try {
        const scriptProto = (unsafeWin.HTMLScriptElement || HTMLScriptElement).prototype;
        const scriptDesc = Object.getOwnPropertyDescriptor(scriptProto, 'src');
        if (scriptDesc && scriptDesc.set) {
          this._origScriptSrcDesc = scriptDesc;
          const origSet = scriptDesc.set;
          Object.defineProperty(scriptProto, 'src', {
            set: function(val) {
              if (self._isAdOrRedirectUrl(val)) {
                self.notifyBlocked(val, 'ad script injection');
                return origSet.call(this, 'data:text/javascript,/*besing-blocked*/');
              }
              if (this.id !== '__besing_pr_guard__' && self._gateBlocksScript(String(val || ''))) {
                self._noteGated(val);
                return origSet.call(this, 'data:text/javascript,/*besing-gated*/');
              }
              return origSet.call(this, val);
            },
            get: scriptDesc.get,
            configurable: true
          });
        }
      } catch (e) {}

      // 7. Hook HTMLIFrameElement.prototype.src to intercept ad iframes
      try {
        const iframeProto = (unsafeWin.HTMLIFrameElement || HTMLIFrameElement).prototype;
        const iframeDesc = Object.getOwnPropertyDescriptor(iframeProto, 'src');
        if (iframeDesc && iframeDesc.set) {
          this._origIframeSrcDesc = iframeDesc;
          const origSet = iframeDesc.set;
          Object.defineProperty(iframeProto, 'src', {
            set: function(val) {
              if (self._isAdOrRedirectUrl(val)) {
                self.notifyBlocked(val, 'ad iframe injection');
                return origSet.call(this, 'about:blank');
              }
              return origSet.call(this, val);
            },
            get: iframeDesc.get,
            configurable: true
          });
        }
      } catch (e) {}

      // 8. Hook Node.prototype.appendChild and insertBefore
      try {
        const nodeProto = (unsafeWin.Node || Node).prototype;
        this._origAppendChild = nodeProto.appendChild;
        nodeProto.appendChild = function(node) {
          if (node && (node.tagName === 'SCRIPT' || node.tagName === 'IFRAME')) {
            const src = node.getAttribute('src') || node.src;
            if (self._isAdOrRedirectUrl(src)) {
              self.notifyBlocked(src, 'injected ' + node.tagName.toLowerCase());
              return node;
            }
            if (self._gateScriptNode(node)) return node;
          }
          return self._origAppendChild.call(this, node);
        };

        this._origInsertBefore = nodeProto.insertBefore;
        nodeProto.insertBefore = function(node, ref) {
          if (node && (node.tagName === 'SCRIPT' || node.tagName === 'IFRAME')) {
            const src = node.getAttribute('src') || node.src;
            if (self._isAdOrRedirectUrl(src)) {
              self.notifyBlocked(src, 'injected ' + node.tagName.toLowerCase());
              return node;
            }
            if (self._gateScriptNode(node)) return node;
          }
          return self._origInsertBefore.call(this, node, ref);
        };
      } catch (e) {}

      // 9. Hook Element.prototype.insertAdjacentHTML to filter invisible touch overlay tiles
      try {
        const elemProto = (unsafeWin.Element || Element).prototype;
        this._origInsertAdjacentHTML = elemProto.insertAdjacentHTML;
        elemProto.insertAdjacentHTML = function(pos, html) {
          if (typeof html === 'string' && html.includes('position:fixed') && (html.includes('opacity:0.01') || html.includes('opacity: 0.01') || html.includes('opacity:0;'))) {
            self.notifyBlocked('overlay', 'invisible trap touch tiles in insertAdjacentHTML');
            return;
          }
          return self._origInsertAdjacentHTML.call(this, pos, html);
        };
      } catch (e) {}

      // 10. Hook HTMLAnchorElement.prototype.click and HTMLElement.prototype.click
      try {
        const anchorProto = (unsafeWin.HTMLAnchorElement || HTMLAnchorElement).prototype;
        this._origAnchorClick = anchorProto.click;
        anchorProto.click = function () {
          const href = this.getAttribute('href') || this.href;
          const target = (this.getAttribute('target') || this.target || '').toLowerCase();
          const isExt = href && !self._isSameHost(href);
          const isNewTab = target === '_blank' || target === '_new';
          const isAd = self._isAdOrRedirectUrl(href);

          if ((isExt || isNewTab || isAd) && !self._isUserSameSiteTab(href)) {
            self.notifyBlocked(href || '', 'programmatic anchor.click()');
            return true;
          }
          return self._origAnchorClick.call(this);
        };
      } catch (e) {}

      // 11. Hook Location.prototype.assign and replace
      try {
        const locProto = (unsafeWin.Location || Location).prototype;
        if (locProto && locProto.assign) {
          this._origAssign = locProto.assign;
          locProto.assign = function (url) {
            if ((url && !self._isSameHost(url)) || self._isAdOrRedirectUrl(url)) {
              self.notifyBlocked(url, 'location.assign redirect');
              return;
            }
            return self._origAssign.call(this, url);
          };
        }
        if (locProto && locProto.replace) {
          this._origReplace = locProto.replace;
          locProto.replace = function (url) {
            if ((url && !self._isSameHost(url)) || self._isAdOrRedirectUrl(url)) {
              self.notifyBlocked(url, 'location.replace redirect');
              return;
            }
            return self._origReplace.call(this, url);
          };
        }
      } catch (e) {}

      // 12. Click and touch tracking to distinguish user navigation from background hijacks
      const isZapperUIEvent = (e) => {
        if (!e) return false;
        if (e.composedPath && typeof e.composedPath === 'function') {
          const path = e.composedPath();
          for (let i = 0; i < path.length; i++) {
            const node = path[i];
            if (!node) continue;
            if (node.id === 'besing-zapper-hud' || node.id === 'besing-zapper-highlight' || node.id === '__besing_root__') return true;
            if (node.tagName && node.tagName.toLowerCase() === 'besing-host') return true;
          }
        }
        const t = e.target;
        if (t && t.closest) {
          if (t.closest('#besing-zapper-hud') || t.closest('#besing-zapper-highlight') || t.closest('besing-host') || t.closest('#__besing_root__')) {
            return true;
          }
        }
        return false;
      };

      this._clickHandler = function (e) {
        if (typeof window !== 'undefined' && window.__BESING_ZAPPER_ACTIVE__) {
          return;
        }
        if (e.isTrusted && isZapperUIEvent(e)) {
          return;
        }
        self._recordUserClick(e);
        const link = e.target && e.target.closest ? e.target.closest('a') : null;
        if (!link) return;
        const href = link.getAttribute('href') || link.href;
        if (!href) return;
        const trimmed = href.trim();
        if (trimmed.startsWith('#') || trimmed.startsWith('javascript:') || trimmed.startsWith('mailto:') || trimmed.startsWith('tel:')) {
          return;
        }

        const target = (link.getAttribute('target') || link.target || '').toLowerCase();
        const isExternal = !self._isSameHost(href);
        const isNewTab = target === '_blank' || target === '_new' || e.ctrlKey || e.metaKey || e.shiftKey;
        const isAd = self._isAdOrRedirectUrl(href);
        // A real tap on a link to this site may open it in a new tab; synthetic clicks may not.
        const userSameSiteTab = isNewTab && e.isTrusted && !isExternal && !isAd;

        if ((isExternal || isNewTab || isAd) && !userSameSiteTab) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          self.notifyBlocked(href, isAd ? 'ad link click' : (isNewTab ? 'new tab link click' : 'external redirect link click'));
        }
      };

      // Intercept document.write and document.writeln to block synchronous ad script injections
      try {
        const origWrite = document.write;
        const origWriteln = document.writeln;
        this._origDocWrite = origWrite;
        this._origDocWriteln = origWriteln;
        document.write = function(...args) {
          const content = args.join('');
          if (self._isAdCode(content) || (content.includes('<script') && self._isAdOrRedirectUrl(content))) {
            self.notifyBlocked('document.write', 'malicious script injection via document.write');
            return;
          }
          return origWrite.apply(this, args);
        };
        document.writeln = function(...args) {
          const content = args.join('');
          if (self._isAdCode(content) || (content.includes('<script') && self._isAdOrRedirectUrl(content))) {
            self.notifyBlocked('document.writeln', 'malicious script injection via document.writeln');
            return;
          }
          return origWriteln.apply(this, args);
        };
      } catch (e) {}

      // Freeze malicious cookie setting (e.g. fumeiti tracking counter)
      try {
        const cookieDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie') || Object.getOwnPropertyDescriptor(document, 'cookie');
        if (cookieDesc && cookieDesc.set) {
          const origCookieSet = cookieDesc.set;
          Object.defineProperty(document, 'cookie', {
            set: function(val) {
              if (typeof val === 'string' && val.includes('fumeiti')) {
                return;
              }
              return origCookieSet.call(this, val);
            },
            get: cookieDesc.get,
            configurable: true
          });
        }
      } catch (e) {}

      // Synchronously scan and intercept script tags and invisible overlay tiles added to DOM.
      // Observing the document (not <html>) keeps working after a late-start page rebuild swaps <html>.
      try {
        const root = document;
        if (root) {
          const observer = new MutationObserver((mutations) => {
            for (let m = 0; m < mutations.length; m++) {
              const added = mutations[m].addedNodes;
              for (let i = 0; i < added.length; i++) {
                const node = added[i];
                if (!node || node.nodeType !== 1) continue;
                // Our own page-world guard quotes the ad patterns it hooks, so it would match itself.
                if (node.id === '__besing_pr_guard__') continue;
                if (node.tagName === 'SCRIPT' && self._gateScriptNode(node)) {
                  node.remove();
                  continue;
                }
                if (node.tagName === 'SCRIPT') {
                  const src = node.getAttribute('src') || node.src || '';
                  const text = node.textContent || '';
                  if (self._isAdOrRedirectUrl(src) || (text && self._isAdCode(text))) {
                    self.notifyBlocked(src || 'inline script', 'DOM MutationObserver blocked script');
                    node.type = 'javascript/blocked';
                    try { node.src = ''; } catch (err) {}
                    try { node.textContent = ''; } catch (err) {}
                    node.remove();
                  }
                } else if (node.tagName === 'DIV' || node.tagName === 'A') {
                  const style = node.getAttribute('style') || '';
                  if (style && (style.includes('opacity:0.01') || style.includes('opacity: 0.01') || style.includes('opacity:0;') || style.includes('opacity: 0;')) && (style.includes('position:fixed') || style.includes('position: fixed') || style.includes('position:absolute'))) {
                    self.notifyBlocked('overlay', 'DOM MutationObserver blocked invisible overlay tile');
                    node.remove();
                  }
                }
              }
            }
          });
          observer.observe(root, { childList: true, subtree: true });
          this._scriptObserver = observer;
        }
      } catch (e) {}

      this._touchHandler = function (e) {
        if (typeof window !== 'undefined' && window.__BESING_ZAPPER_ACTIVE__) {
          return;
        }
        // Neutralize touch on invisible overlays or malicious click-jack tiles
        const target = e.target;
        if (target && target.nodeType === 1) {
          const style = target.getAttribute('style') || '';
          const isTrap = (style.includes('opacity:0.01') || style.includes('opacity: 0.01') || style.includes('opacity:0;') || style.includes('opacity: 0;')) &&
                         (style.includes('position:fixed') || style.includes('position: fixed') || style.includes('position:absolute'));
          if (isTrap) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            self.notifyBlocked('touch-trap', 'quarantined touch on invisible overlay tile');
            try { target.remove(); } catch(err) {}
            return;
          }
        }
      };

      this._auxClickHandler = function (e) {
        if (typeof window !== 'undefined' && window.__BESING_ZAPPER_ACTIVE__) {
          return;
        }
        if (e.button === 1) {
          const link = e.target && e.target.closest ? e.target.closest('a') : null;
          const href = link ? (link.getAttribute('href') || link.href || '') : '';
          if (link && !(e.isTrusted && self._isSameHost(href) && !self._isAdOrRedirectUrl(href))) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            self.notifyBlocked(link.href || '', 'middle-click new tab');
          }
        }
      };

      this._beforeUnloadHandler = function (e) {
        if (!self._userIntentionalClick) {
          console.warn('[BESing Prevent Redirect] Intercepted unauthorized auto-redirect via beforeunload!');
          e.preventDefault();
          e.returnValue = 'Automatic redirect blocked by BESing.';
          return 'Automatic redirect blocked by BESing.';
        }
      };

      window.addEventListener('click', this._clickHandler, true);
      document.addEventListener('click', this._clickHandler, true);
      window.addEventListener('touchstart', this._touchHandler, true);
      document.addEventListener('touchstart', this._touchHandler, true);
      window.addEventListener('touchend', this._touchHandler, true);
      document.addEventListener('touchend', this._touchHandler, true);
      window.addEventListener('auxclick', this._auxClickHandler, true);
      document.addEventListener('auxclick', this._auxClickHandler, true);
      window.addEventListener('beforeunload', this._beforeUnloadHandler, true);

      // Late-start protection: the navigation guard catches redirects scheduled before this module
      // ran, and the sweep removes traps already in the page (again once parsing finishes).
      try { this._attachNavigationGuard(unsafeWin); } catch (e) {}
      this._sweepExisting();
      if (document.readyState === 'loading') {
        this._sweepHandler = () => this._sweepExisting();
        document.addEventListener('DOMContentLoaded', this._sweepHandler, { once: true });
      }

      // 13. Page-world guard. The extension ships it as a MAIN-world content script that is already
      // waiting here; the userscript injects it. Either way it is switched on with this init's settings.
      if (this._pingGuard() === null) this._injectGuard();
      if (typeof window !== 'undefined') window.__BESING_PREVENT_REDIRECT__ = this;
      this._sendGuardConfig(true);
    },

    // Injects the guard as an inline <script> so it runs in the page's own JS world. A strict site
    // CSP blocks this; the debug log then reports `page-guard-MISSING`.
    _injectGuard() {
      try {
        const guardScript = document.createElement('script');
        guardScript.id = '__besing_pr_guard__';
        guardScript.textContent = '(' + this._guardMain.toString() + ')(' + JSON.stringify(this._guardState(true)) + ');';
        const root = document.head || document.documentElement;
        if (root) {
          root.appendChild(guardScript);
          this._injectedGuardEl = guardScript;
          guardScript.remove();
        } else {
          const docObs = new MutationObserver(() => {
            const r = document.head || document.documentElement;
            if (r) {
              docObs.disconnect();
              r.appendChild(guardScript);
              guardScript.remove();
            }
          });
          docObs.observe(document, { childList: true, subtree: true });
        }
      } catch (e) {}
    },

    // 'on' or 'off' from the page-world guard, or null when no guard answered. Events on `document`
    // reach every JS world, so this works from an isolated extension world too.
    _pingGuard() {
      let answer = null;
      const onPong = (e) => { answer = typeof e.detail === 'string' ? e.detail : 'on'; };
      try {
        document.addEventListener('besing:pr-pong', onPong);
        document.dispatchEvent(new CustomEvent('besing:pr-ping'));
      } catch (e) {}
      try { document.removeEventListener('besing:pr-pong', onPong); } catch (e) {}
      return answer;
    },

    _guardState(active) {
      const c = this._cfg || this._normalizeConfig(null);
      return { active: !!active, mode: c.blockScripts, allow: c.scriptAllowlist };
    },

    _sendGuardConfig(active) {
      try {
        document.dispatchEvent(new CustomEvent('besing:pr-config', { detail: JSON.stringify(this._guardState(active)) }));
      } catch (e) {}
    },

    // Page-world guard: hooks the page's own globals, which an isolated JS world cannot reach. It is
    // serialized with toString(), so it must not use anything outside its own body. The userscript
    // injects it inline (_injectGuard); build.py copies the code between the markers below into
    // extension/pr-main.js, a MAIN-world content script, because MV3 applies the extension's own CSP
    // to inline scripts that a content script inserts. `initial` and later 'besing:pr-config' events
    // carry { active, mode, allow }; every hook passes through while `active` is false.
    // <besing-guard>
    _guardMain: function (initial) {
      if (window.__besing_pr_active__) return;
      window.__besing_pr_active__ = true;
      var curHost = (window.location.hostname || '').toLowerCase();
      var STATE = initial || { active: false, mode: 'off', allow: [] };

      document.addEventListener('besing:pr-config', function (e) {
        try {
          var next = JSON.parse(e.detail);
          if (next && typeof next === 'object') STATE = next;
        } catch (err) {}
      });
      document.addEventListener('besing:pr-ping', function () {
        document.dispatchEvent(new CustomEvent('besing:pr-pong', { detail: STATE.active ? 'on' : 'off' }));
      });
      // Late start: cancel the timers the page scheduled before BESing started.
      document.addEventListener('besing:pr-purge', function () {
        if (!STATE.active) return;
        try {
          var newest = Math.min(Number(setTimeout(function () {}, 0)) || 0, 500000);
          for (var id = newest; id > 0; id--) { clearTimeout(id); clearInterval(id); }
        } catch (err) {}
      });

      function siteKey(h) {
        h = String(h || '').toLowerCase();
        if (!h || /^[\d.]+$/.test(h) || h.indexOf(':') !== -1) return h;
        var p = h.split('.');
        if (p.length <= 2) return h;
        var sld = p[p.length - 2], tld = p[p.length - 1];
        var keep = (tld.length === 2 && /^(co|com|net|org|gov|edu|ac|or|ne|go)$/.test(sld)) ? 3 : 2;
        return p.slice(-keep).join('.');
      }

      function gateBlocks(src) {
        if (!STATE.active || (STATE.mode !== 'third-party' && STATE.mode !== 'all')) return false;
        var raw = typeof src === 'string' ? src.trim() : '';
        if (!raw) return STATE.mode === 'all';
        var u;
        try { u = new URL(raw, window.location.href); } catch (e) { return STATE.mode === 'all'; }
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return STATE.mode === 'all';
        var h = u.hostname.toLowerCase();
        var allow = STATE.allow || [];
        for (var i = 0; i < allow.length; i++) {
          if (h === allow[i] || h.endsWith('.' + allow[i])) return false;
        }
        if (STATE.mode === 'all') return true;
        return siteKey(h) !== siteKey(curHost);
      }

      function isExecScript(n) {
        if (!n || n.tagName !== 'SCRIPT' || n.id === '__besing_pr_guard__') return false;
        var t = (n.getAttribute('type') || '').trim().toLowerCase();
        if (t === 'javascript/blocked') return false;
        return !t || t === 'module' || /(java|ecma)script/.test(t);
      }

      function noteGated(src) {
        window.dispatchEvent(new CustomEvent('besing:scripts-gated', { detail: { url: String(src || 'inline script') } }));
      }

      function isSame(u) {
        if (!u || typeof u !== 'string') return true;
        var t = u.trim();
        if (!t || t.indexOf('#') === 0 || t.indexOf('javascript:') === 0) return true;
        try {
          var p = new URL(t, window.location.href);
          var h = (p.hostname || '').toLowerCase();
          return h === curHost || h.endsWith('.' + curHost) || curHost.endsWith('.' + h);
        } catch (e) { return false; }
      }

      function isAd(u) {
        if (!u || typeof u !== 'string') return false;
        var s = u.toLowerCase();
        if (/(?:^|\/)(?:config\/)?(?:v\d+|tj|fumeiti|ads?|union|pop|float|jump|tongji|statistics)\.js(?:$|\?)/i.test(s)) return true;
        if (/:(8001|8002|8003|8080|8081|8887|8888|9999|20091|20092|20093)\b/.test(s) && !isSame(s)) return true;
        if (/(lkg6odg|kt6th8f|fumeiti|comprelu|dsygc|uuysi5|uuysi6|5bjoeih|xq04k6u|qq26oeg|adzxdimq|vdxqxca|oybhpsij|popcash|propellerads|exoclick|adsterra|clickadu|richpush|trafficjunky|adservice|adnetwork|7461c|7461m)/.test(s)) return true;
        if (/(\/sc\/\d+|\/cc\/\d+|\/d\/\d+|\/mj1\/\d+|\/stats\/\d+|\/push\/|\/stat\/|\/click\/)/.test(s) && !isSame(s)) return true;
        if (s.indexOf('?n=') !== -1 || s.indexOf('&target=1') !== -1 || s.indexOf('is_not=1') !== -1 || s.indexOf('ikooenpn') !== -1 || s.indexOf('srisnadi') !== -1) {
          if (!isSame(s)) return true;
        }
        return false;
      }

      function isAdCode(str) {
        if (!str || typeof str !== 'string') return false;
        var s = str.toLowerCase();
        if (/(top\.location|window\.location|location\.href)\s*(!=|==|=)/.test(s) && (s.indexOf('http') !== -1 || s.indexOf('target=1') !== -1 || s.indexOf('purl') !== -1 || s.indexOf('ikooenpn') !== -1 || s.indexOf('srisnadi') !== -1 || s.indexOf(':800') !== -1 || s.indexOf(':888') !== -1 || s.indexOf('7461') !== -1 || s.indexOf('comprelu') !== -1 || s.indexOf('kt6th8f') !== -1 || s.indexOf('lkg6odg') !== -1 || s.indexOf('adzxdimq') !== -1 || s.indexOf('dsygc') !== -1)) return true;
        if ((s.indexOf('touchend') !== -1 || s.indexOf('touchstart') !== -1 || s.indexOf('changedtouches') !== -1 || s.indexOf('clientheight') !== -1) && (s.indexOf('location.href') !== -1 || s.indexOf('top.location') !== -1 || s.indexOf('window.location') !== -1)) return true;
        if (/(compel_skip_delay|seo_skip_delay|compel_click|ikooenpn_m|srisnadi_m|wsxg|adzxdimq|oybhpsij|7461c|7461m)/.test(s)) return true;
        if (s.indexOf('new function') !== -1 && (s.indexOf('_tdcs') !== -1 || s.indexOf('wvsyru') !== -1 || s.indexOf('nnkqek') !== -1 || s.indexOf('7461') !== -1)) return true;
        return false;
      }

      function fakeWin(u) {
        var f = {
          closed: false, name: '', opener: window, parent: window, top: window, frames: [], length: 0,
          close: function () { this.closed = true; }, focus: function () {}, blur: function () {},
          postMessage: function () {}, print: function () {}, stop: function () {},
          location: { href: u || 'about:blank', assign: function () {}, replace: function () {}, reload: function () {} },
          document: { open: function () { return this; }, close: function () {}, write: function () {}, writeln: function () {} }
        };
        f.window = f;
        return f;
      }

      // Same-site new tab during a user gesture is allowed; everything else that opens a window is not.
      function userSameSiteTab(u) {
        if (!u || typeof u !== 'string') return false;
        try {
          var p = new URL(u.trim(), window.location.href);
          if (p.protocol !== 'http:' && p.protocol !== 'https:') return false;
          if (!isSame(p.href) || isAd(p.href)) return false;
        } catch (e) { return false; }
        var ua = navigator.userActivation;
        return !!(ua && ua.isActive);
      }

      var origOpen = window.open;
      window.open = function (url, target, feat) {
        if (STATE.active && (isAd(url) || (url && !isSame(url)) || target === '_blank' || target === '_new' || !target) && !userSameSiteTab(url)) {
          window.dispatchEvent(new CustomEvent('besing:redirect-blocked', { detail: { url: url, reason: 'page-script window.open' } }));
          return fakeWin(url);
        }
        return origOpen.call(this || window, url, target, feat);
      };

      var fnVerdicts = (typeof WeakMap === 'function') ? new WeakMap() : null;
      var isAdFn = function (f) {
        if (fnVerdicts) {
          var hit = fnVerdicts.get(f);
          if (hit !== undefined) return hit;
        }
        var verdict = false;
        try { verdict = isAdCode(Function.prototype.toString.call(f)); } catch (e) {}
        if (fnVerdicts) fnVerdicts.set(f, verdict);
        return verdict;
      };

      var OrigFunction = window.Function;
      window.Function = function (...args) {
        var code = args[args.length - 1] || '';
        if (STATE.active && typeof code === 'string' && isAdCode(code)) {
          window.dispatchEvent(new CustomEvent('besing:redirect-blocked', { detail: { url: 'payload', reason: 'page-script new Function' } }));
          return function () {};
        }
        return OrigFunction.apply(this, args);
      };
      window.Function.prototype = OrigFunction.prototype;

      var origAEL = EventTarget.prototype.addEventListener;
      EventTarget.prototype.addEventListener = function (t, l, o) {
        if (STATE.active) {
          if (t === 'devicemotion' || t === 'deviceorientation') return;
          if (typeof l === 'function' && isAdFn(l)) {
            window.dispatchEvent(new CustomEvent('besing:redirect-blocked', { detail: { url: t, reason: 'page-script addEventListener' } }));
            return;
          }
        }
        return origAEL.call(this, t, l, o);
      };

      var origSetTimeout = window.setTimeout;
      window.setTimeout = function (h, d, ...args) {
        if (STATE.active && typeof h === 'function' && isAdFn(h)) return 0;
        return origSetTimeout.call(this, h, d, ...args);
      };

      var origSetInterval = window.setInterval;
      window.setInterval = function (h, d, ...args) {
        if (STATE.active && typeof h === 'function' && isAdFn(h)) return 0;
        return origSetInterval.call(this, h, d, ...args);
      };

      var OrigWS = window.WebSocket;
      if (OrigWS) {
        window.WebSocket = function (url, proto) {
          if (STATE.active && isAd(url)) {
            window.dispatchEvent(new CustomEvent('besing:redirect-blocked', { detail: { url: url, reason: 'page-script WebSocket' } }));
            return { url: url, readyState: 3, send: function () {}, close: function () {}, addEventListener: function () {}, removeEventListener: function () {} };
          }
          return proto === undefined ? new OrigWS(url) : new OrigWS(url, proto);
        };
        window.WebSocket.prototype = OrigWS.prototype;
      }

      try {
        var sDesc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
        if (sDesc && sDesc.set) {
          var oSet = sDesc.set;
          Object.defineProperty(HTMLScriptElement.prototype, 'src', {
            set: function (v) {
              if (STATE.active && isAd(v)) {
                window.dispatchEvent(new CustomEvent('besing:redirect-blocked', { detail: { url: v, reason: 'page-script script.src' } }));
                return oSet.call(this, 'data:text/javascript,/*besing-blocked*/');
              }
              if (this.id !== '__besing_pr_guard__' && gateBlocks(String(v || ''))) {
                noteGated(v);
                return oSet.call(this, 'data:text/javascript,/*besing-gated*/');
              }
              return oSet.call(this, v);
            },
            get: sDesc.get,
            configurable: true
          });
        }
      } catch (e) {}

      // Script gate for scripts that page code inserts.
      ['appendChild', 'insertBefore'].forEach(function (name) {
        var orig = Node.prototype[name];
        Node.prototype[name] = function (node) {
          if (node && node.tagName === 'SCRIPT' && isExecScript(node) && gateBlocks(node.getAttribute('src') || '')) {
            try { node.type = 'javascript/blocked'; } catch (e) {}
            noteGated(node.getAttribute('src'));
            return node;
          }
          return orig.apply(this, arguments);
        };
      });

      var oInsert = Element.prototype.insertAdjacentHTML;
      Element.prototype.insertAdjacentHTML = function (p, h) {
        if (STATE.active && typeof h === 'string' && h.indexOf('position:fixed') !== -1 && (h.indexOf('opacity:0.01') !== -1 || h.indexOf('opacity: 0.01') !== -1 || h.indexOf('opacity:0;') !== -1)) {
          return;
        }
        return oInsert.call(this, p, h);
      };
    },
    // </besing-guard>


    destroy() {
      const unsafeWin = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : window;
      if (this._origOpen) {
        window.open = this._origOpen;
        this._origOpen = null;
      }
      if (this._origUnsafeOpen && unsafeWin) {
        try { unsafeWin.open = this._origUnsafeOpen; } catch (e) {}
        this._origUnsafeOpen = null;
      }
      if (this._origFunction) {
        window.Function = this._origFunction;
        this._origFunction = null;
      }
      if (this._origUnsafeFunction && unsafeWin) {
        try { unsafeWin.Function = this._origUnsafeFunction; } catch (e) {}
        this._origUnsafeFunction = null;
      }
      if (this._origSetTimeout) {
        window.setTimeout = this._origSetTimeout;
        this._origSetTimeout = null;
      }
      if (this._origUnsafeSetTimeout && unsafeWin) {
        try { unsafeWin.setTimeout = this._origUnsafeSetTimeout; } catch (e) {}
        this._origUnsafeSetTimeout = null;
      }
      if (this._origSetInterval) {
        window.setInterval = this._origSetInterval;
        this._origSetInterval = null;
      }
      if (this._origUnsafeSetInterval && unsafeWin) {
        try { unsafeWin.setInterval = this._origUnsafeSetInterval; } catch (e) {}
        this._origUnsafeSetInterval = null;
      }
      if (this._origWebSocket) {
        window.WebSocket = this._origWebSocket;
        this._origWebSocket = null;
      }
      if (this._origUnsafeWebSocket && unsafeWin) {
        try { unsafeWin.WebSocket = this._origUnsafeWebSocket; } catch (e) {}
        this._origUnsafeWebSocket = null;
      }
      if (this._origAEL) {
        try {
          const eventProto = (unsafeWin.EventTarget || EventTarget).prototype;
          eventProto.addEventListener = this._origAEL;
        } catch (e) {}
        this._origAEL = null;
      }
      if (this._origScriptSrcDesc) {
        try {
          Object.defineProperty((unsafeWin.HTMLScriptElement || HTMLScriptElement).prototype, 'src', this._origScriptSrcDesc);
        } catch (e) {}
        this._origScriptSrcDesc = null;
      }
      if (this._origIframeSrcDesc) {
        try {
          Object.defineProperty((unsafeWin.HTMLIFrameElement || HTMLIFrameElement).prototype, 'src', this._origIframeSrcDesc);
        } catch (e) {}
        this._origIframeSrcDesc = null;
      }
      if (this._origAppendChild) {
        try { (unsafeWin.Node || Node).prototype.appendChild = this._origAppendChild; } catch (e) {}
        this._origAppendChild = null;
      }
      if (this._origInsertBefore) {
        try { (unsafeWin.Node || Node).prototype.insertBefore = this._origInsertBefore; } catch (e) {}
        this._origInsertBefore = null;
      }
      if (this._origInsertAdjacentHTML) {
        try { (unsafeWin.Element || Element).prototype.insertAdjacentHTML = this._origInsertAdjacentHTML; } catch (e) {}
        this._origInsertAdjacentHTML = null;
      }
      if (this._origAnchorClick) {
        try {
          (unsafeWin.HTMLAnchorElement || HTMLAnchorElement).prototype.click = this._origAnchorClick;
        } catch (e) {}
        this._origAnchorClick = null;
      }
      if (this._origAssign) {
        try {
          (unsafeWin.Location || Location).prototype.assign = this._origAssign;
        } catch (e) {}
        this._origAssign = null;
      }
      if (this._origReplace) {
        try {
          (unsafeWin.Location || Location).prototype.replace = this._origReplace;
        } catch (e) {}
        this._origReplace = null;
      }
      if (this._clickHandler) {
        window.removeEventListener('click', this._clickHandler, true);
        document.removeEventListener('click', this._clickHandler, true);
        this._clickHandler = null;
      }
      if (this._touchHandler) {
        window.removeEventListener('touchstart', this._touchHandler, true);
        document.removeEventListener('touchstart', this._touchHandler, true);
        window.removeEventListener('touchend', this._touchHandler, true);
        document.removeEventListener('touchend', this._touchHandler, true);
        this._touchHandler = null;
      }
      if (this._scriptObserver) {
        try { this._scriptObserver.disconnect(); } catch (e) {}
        this._scriptObserver = null;
      }
      if (this._origDocWrite) {
        try { document.write = this._origDocWrite; } catch (e) {}
        this._origDocWrite = null;
      }
      if (this._origDocWriteln) {
        try { document.writeln = this._origDocWriteln; } catch (e) {}
        this._origDocWriteln = null;
      }
      if (this._auxClickHandler) {
        window.removeEventListener('auxclick', this._auxClickHandler, true);
        document.removeEventListener('auxclick', this._auxClickHandler, true);
        this._auxClickHandler = null;
      }
      if (this._beforeUnloadHandler) {
        window.removeEventListener('beforeunload', this._beforeUnloadHandler, true);
        this._beforeUnloadHandler = null;
      }
      if (this._userClickTimer) {
        clearTimeout(this._userClickTimer);
        this._userClickTimer = null;
      }
      if (this._navigationTarget && this._navigateHandler) {
        try { this._navigationTarget.removeEventListener('navigate', this._navigateHandler); } catch (e) {}
      }
      this._navigationTarget = null;
      this._navigateHandler = null;
      if (this._sweepHandler) {
        document.removeEventListener('DOMContentLoaded', this._sweepHandler);
        this._sweepHandler = null;
      }
      this._userIntentionalClick = false;
      // The page-world guard stays installed for the life of the page; switch all of its hooks off.
      this._sendGuardConfig(false);
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><rect x=\"3\" y=\"11\" width=\"18\" height=\"11\" rx=\"2\" ry=\"2\"></rect><path d=\"M7 11V7a5 5 0 0 1 10 0v4\"></path></svg>";
      mod.author = "BESing Team";
      mod.category = "Security";
      return mod;
    })(),

    // Module: Page Trad→Simp
    (() => {
      const mod = {
    id: 'trad-to-simp',
    name: 'Page Trad→Simp',
    version: '1.0.0',
    description: 'Offline Traditional to Standard Simplified Chinese converter with zero remote calls.',
    category: 'Tools',

    // Compiled offline OpenCC T->S tables (Apache-2.0 upstream data from BYVoid/OpenCC):
    // - _BMP_T/_BMP_S: 2,976 BMP 1-to-1 mappings (TSCharacters + safe TW/HK glyph variants)
    // - _EXT_T/_EXT_S: 256 non-BMP CJK Extension mappings
    // - _SHARED_T/_SHARED_S: exclusion sets used to derive strict Traditional/Simplified detectors at runtime
    // - _BASE_P: 499 phrase disambiguation and guard rules (TSPhrases + 著 guards)
    // - _REG_P/_REG_CT/_REG_CS: 838 TW/HK -> Mainland vocabulary mappings (TWPhrasesRev + HKPhrasesRev + 牠/妳/砲)
    _BMP_T: "㑯㑳㑶㓨㘚㜄㜏㠏㥮㩜㩳㩵䁻䃮䊷䋙䋚䋹䋻䍦䎱䙡䜀䝼䥇䥑䥱䦛䦟䯀䰾䱷䱽䲁䲘䴉丟並乾亂亙亞佇佈佔併來侖侶侷俁係俔俠俥俬倀倆倈倉個們倖倫倲偉偑側偵偽傌傑傖傘備傢傭傯傳傴債傷傾僂僅僉僑僕僞僥僨僱價儀儁儂億儈儉儎儐儔儕儘償優儲儷儸儺儻儼兇兌兒兗內兩冊冑冪凈凍凜凱別刪剄則剋剎剗剛剝剮剴創剷劃劄劇劉劊劌劍劏劑劚勁動務勛勝勞勢勩勱勳勵勸勻匭匯匱區協卹卻卽厙厠厤厭厲厴參叄叢吒吳吶呂咼員唄唸問啓啞啟啢喎喚喪喫喬單喲嗆嗇嗊嗎嗚嗩嗶嘆嘍嘓嘔嘖嘗嘜嘩嘮嘯嘰嘵嘸嘽噁噓噚噝噠噥噦噯噲噴噸噹嚀嚇嚌嚐嚕嚙嚥嚦嚨嚮嚲嚳嚴嚶囀囁囂囅囈囉囌囑囪圇國圍園圓圖團垻埡埰執堅堊堖堝堯報場塊塋塏塒塗塚塢塤塵塹墊墜墮墰墳墶墻墾壇壋壎壓壘壙壚壜壞壟壠壢壩壪壯壺壼壽夠夢夥夾奐奧奩奪奬奮奼妝姍姦娛婁婦婭媧媯媰媼媽嫋嫗嫵嫺嫻嫿嬀嬃嬈嬋嬌嬙嬡嬤嬪嬰嬸孃孋孌孫學孿宮寀寢實寧審寫寬寵寶將專尋對導尷屆屍屓屜屢層屨屬岡峯峴島峽崍崑崗崙崢崬嵐嵗嵾嶁嶄嶇嶔嶗嶠嶢嶧嶨嶮嶸嶺嶼嶽巋巒巔巖巰巹帥師帳帶幀幃幓幗幘幟幣幫幬幷幹幾庫廁廂廄廈廎廕廚廝廟廠廡廢廣廩廬廳弒弔弳張強彆彈彌彎彔彙彠彥彫彲彿後徑從徠復徵徹恆恥悅悞悵悶悽惡惱惲惻愛愜愨愴愷愾慄態慍慘慚慟慣慤慪慫慮慳慶慺慼慾憂憊憐憑憒憖憚憤憫憮憲憶懇應懌懍懞懟懣懤懨懲懶懷懸懺懼懾戀戇戔戧戩戰戱戲戶扞拋拚挩挱挾捨捫捱捲掃掄掆掗掙掛採揀揚換揮揯損搖搗搧搵搶摑摜摟摯摳摶摺摻撈撏撐撓撝撟撣撥撫撲撳撻撾撿擁擄擇擊擋擓擔據擠擡擣擬擯擰擱擲擴擷擺擻擼擽擾攄攆攏攔攖攙攛攜攝攢攣攤攪攬敍敎敓敗敘敵數斂斃斆斕斬斷於旂旣昇時晉晝暈暉暘暢暫曄曆曇曉曏曖曠曨曬書會朧朮東枱枴柵柺査桿梔梘條梟梲棄棊棖棗棟棡棧棲棶椏椲楊楓楨業極榘榦榪榮榲榿構槍槓槤槧槨槮槳槶槼樁樂樅樑樓標樞樢樣樧樫樳樸樹樺樿橈橋機橢橫檁檉檔檜檟檢檣檮檯檳檸檻櫃櫓櫚櫛櫝櫞櫟櫥櫧櫨櫪櫫櫬櫱櫳櫸櫻欄欅權欏欒欖欞欽歎歐歟歡歲歷歸歿殘殞殤殨殫殭殮殯殰殲殺殻殼毀毆毿氂氈氌氣氫氬氳氾汎汙決沒沖況泝洩洶浹涇涗涼淒淚淥淨淩淪淵淶淺渙減渢渦測渾湊湞湧湯溈準溝溫溮溳溼滄滅滌滎滙滬滯滲滷滸滻滾滿漁漊漚漢漣漬漲漵漸漿潀潁潑潔潙潚潛潤潯潰潷潿澀澆澇澐澗澠澤澦澩澮澱澾濁濃濄濕濘濚濛濜濟濤濧濫濰濱濺濼濾瀂瀅瀆瀇瀉瀋瀏瀕瀘瀝瀟瀠瀦瀧瀨瀰瀲瀾灃灄灑灕灘灝灡灣灤灧灩災為烏烴無煉煒煙煢煥煩煬煱熅熒熗熱熲熾燁燈燉燒燙燜營燦燬燭燴燶燻燼燾爍爐爛爭爲爺爾牀牆牘牴牽犖犛犢犧狀狹狽猙猶猻獁獃獄獅獎獨獪獫獮獰獱獲獵獷獸獺獻獼玀現琱琺琿瑋瑒瑣瑤瑩瑪瑲璉璡璣璦璫璯環璵璸璽璿瓊瓏瓔瓚甌甕產産畝畢畫異畵當疇疊痙痠痺痾瘂瘋瘍瘓瘞瘡瘧瘮瘲瘺瘻療癆癇癉癒癘癟癡癢癤癥癧癩癬癭癮癰癱癲發皁皚皰皸皺盃盜盞盡監盤盧盪眞眥眾睏睜睞睪瞘瞜瞞瞶瞼矇矓矚矯硃硜硤硨硯碕碩碭碸確碼碽磑磚磠磣磧磯磽磾礄礎礙礦礪礫礬礱祕祿禍禎禕禡禦禪禮禰禱禿秈稅稈稏稜稟種稱穀穇穌積穎穠穡穢穩穫穭窩窪窮窯窵窶窺竄竅竇竈竊竪競筆筍筧筴箇箋箏箚節範築篋篔篠篤篩篳簀簍簑簞簡簣簫簷簹簽簾籃籌籔籙籛籜籟籠籤籩籪籬籮籲粧粵糉糝糞糧糭糰糲糴糶糹糾紀紂約紅紆紇紈紉紋納紐紓純紕紖紗紘紙級紛紜紝紡紬紮細紱紲紳紵紹紺紼紿絀終絃組絅絆絎結絕絛絝絞絡絢給絨絰統絲絳絶絹綁綃綆綈綉綌綏綐綑經綜綞綠綢綣綫綬維綯綰綱網綳綴綵綸綹綺綻綽綾綿緄緇緊緋緑緒緓緔緗緘緙線緝緞締緡緣緦編緩緬緯緱緲練緶緹緻緼縈縉縊縋縐縑縕縗縛縝縞縟縣縧縫縭縮縱縲縳縴縵縶縷縹總績繃繅繆繒織繕繚繞繡繢繩繪繫繭繮繯繰繳繸繹繼繽繾繿纇纈纊續纍纏纓纔纖纘纜缽罃罈罌罎罰罵罷羅羆羈羋羣羥羨義羶習翫翬翹翽耬耮聖聞聯聰聲聳聵聶職聹聽聾肅脅脈脛脣脩脫脹腎腖腡腦腫腳腸膃膕膚膞膠膩膽膾膿臉臍臏臘臚臟臠臢臥臨臺與興舉舊舖舘艙艤艦艫艱艷芻苧茲荊莊莖莢莧華菴菸萇萊萬萴萵葉葒著葤葦葯葷蒐蒓蒔蒕蒞蒼蓀蓆蓋蓮蓯蓴蓽蔔蔘蔞蔣蔥蔦蔭蕁蕆蕎蕒蕓蕕蕘蕢蕩蕪蕭蕷薀薈薊薌薑薔薘薟薦薩薴薵薹薺藍藎藝藥藪藭藴藶藹藺蘀蘄蘆蘇蘊蘋蘚蘞蘢蘭蘺蘿虆處虛虜號虧虯蛺蛻蜆蝕蝟蝦蝨蝸螄螞螢螮螻螿蟄蟈蟎蟣蟬蟯蟲蟶蟻蠁蠅蠆蠍蠐蠑蠔蠟蠣蠨蠱蠶蠻衆衊術衕衚衛衝衞衹袞袷裊裏補裝裡製複褌褘褲褳褸褻襇襉襏襖襝襠襤襪襬襯襲襴覈見覎規覓視覘覡覥覦親覬覯覲覷覺覽覿觀觴觶觸訁訂訃計訊訌討訐訒訓訕訖託記訛訝訟訢訣訥訩訪設許訴訶診註証詁詆詎詐詒詔評詖詗詘詛詞詠詡詢詣試詩詫詬詭詮詰話該詳詵詼詿誄誅誆誇誌認誑誒誕誘誚語誠誡誣誤誥誦誨說説誰課誶誹誼誾調諂諄談諉請諍諏諑諒論諗諛諜諝諞諡諢諤諦諧諫諭諮諱諳諶諷諸諺諼諾謀謁謂謄謅謊謎謐謔謖謗謙謚講謝謠謡謨謫謬謭謳謹謾譁證譎譏譖識譙譚譜譟譫譭譯議譴護譸譽譾讀讅變讋讌讎讒讓讕讖讚讜讞谿豈豎豐豔豬豶貍貓貙貝貞貟負財貢貧貨販貪貫責貯貰貲貳貴貶買貸貺費貼貽貿賀賁賂賃賄賅資賈賊賑賒賓賕賙賚賜賞賠賡賢賣賤賦賧質賫賬賭賰賴賵賺賻購賽賾贄贅贇贈贊贋贍贏贐贓贔贖贗贛贜赬趕趙趨趲跡踐踰踴蹌蹕蹟蹠蹣蹤蹺躂躉躊躋躍躎躑躒躓躕躚躡躥躦躪軀車軋軌軍軑軒軔軛軟軤軫軲軸軹軺軻軼軾較輅輇輈載輊輒輓輔輕輛輜輝輞輟輥輦輩輪輬輯輳輸輻輼輾輿轀轂轄轅轆轉轍轎轔轟轡轢轤辦辭辮辯農迴逕這連週進遊運過達違遙遜遞遠遡適遲遶遷選遺遼邁還邇邊邏邐郟郵鄆鄉鄒鄔鄖鄧鄭鄰鄲鄴鄶鄺酇酈醃醖醜醞醟醣醫醬醱釀釁釃釅釋釐釒釓釔釕釗釘釙針釣釤釦釧釩釵釷釹釺釾鈀鈁鈃鈄鈅鈈鈉鈍鈎鈐鈑鈒鈔鈕鈞鈡鈣鈥鈦鈧鈮鈰鈳鈴鈷鈸鈹鈺鈽鈾鈿鉀鉅鉆鉈鉉鉋鉍鉑鉕鉗鉚鉛鉞鉢鉤鉦鉬鉭鉳鉶鉸鉺鉻鉿銀銃銅銍銑銓銖銘銚銛銜銠銣銥銦銨銩銪銫銬銱銳銷銹銻銼鋁鋃鋅鋇鋌鋏鋒鋙鋝鋟鋣鋤鋥鋦鋨鋩鋪鋭鋮鋯鋰鋱鋶鋸鋼錁錄錆錇錈錏錐錒錕錘錙錚錛錟錠錡錢錦錨錩錫錮錯録錳錶錸錼鍀鍁鍃鍅鍆鍇鍈鍊鍋鍍鍔鍘鍚鍛鍠鍤鍥鍩鍬鍰鍵鍶鍺鍼鍾鎂鎄鎇鎊鎌鎔鎖鎘鎚鎛鎡鎢鎣鎦鎧鎩鎪鎬鎭鎮鎰鎲鎳鎵鎶鎸鎿鏃鏇鏈鏌鏍鏐鏑鏗鏘鏜鏝鏞鏟鏡鏢鏤鏨鏰鏵鏷鏹鏺鏽鐃鐋鐐鐒鐓鐔鐘鐙鐝鐠鐥鐦鐧鐨鐫鐮鐯鐲鐳鐵鐶鐸鐺鐿鑄鑊鑌鑑鑒鑔鑕鑞鑠鑣鑥鑭鑰鑱鑲鑷鑹鑼鑽鑾鑿钁钂長門閂閃閆閈閉開閌閎閏閑閒間閔閘閡閣閤閥閨閩閫閬閭閱閲閶閹閻閼閽閾閿闃闆闇闈闊闋闌闍闐闒闓闔闕闖關闞闠闡闢闤闥陘陝陞陣陰陳陸陽隉隊階隕際隨險隯隱隴隸隻雋雖雙雛雜雞離難雲電霑霢霧霽靂靄靆靈靉靚靜靝靦靨鞏鞝鞦鞽韁韃韆韉韋韌韍韓韙韜韝韞韻響頁頂頃項順頇須頊頌頎頏預頑頒頓頗領頜頡頤頦頭頮頰頲頴頷頸頹頻頽顆題額顎顏顒顓顔願顙顛類顢顥顧顫顬顯顰顱顳顴風颭颮颯颱颳颶颸颺颻颼飀飄飆飈飛飠飢飣飥飩飪飫飭飯飱飲飴飼飽飾飿餃餄餅餈餉養餌餎餏餑餒餓餕餖餘餚餛餜餞餡館餬餱餳餵餶餷餺餼餾餿饁饃饅饈饉饊饋饌饑饒饗饜饞饢馬馭馮馱馳馴馹駁駐駑駒駔駕駘駙駛駝駟駡駢駭駰駱駸駿騁騂騅騌騍騎騏騖騙騤騧騫騭騮騰騶騷騸騾驀驁驂驃驄驅驊驌驍驏驕驗驚驛驟驢驤驥驦驪驫骯髏髒體髕髖髮鬆鬍鬚鬢鬥鬧鬨鬩鬮鬱鬹魎魘魚魛魢魨魯魴魷魺鮁鮃鮊鮋鮍鮎鮐鮑鮒鮓鮚鮜鮝鮞鮣鮦鮪鮫鮭鮮鮳鮶鮺鯀鯁鯇鯉鯊鯒鯔鯕鯖鯗鯛鯝鯡鯢鯤鯧鯨鯪鯫鯰鯴鯷鯽鯿鰁鰂鰃鰆鰈鰉鰌鰍鰏鰐鰒鰓鰛鰜鰟鰠鰣鰥鰧鰨鰩鰭鰮鰱鰲鰳鰵鰷鰹鰺鰻鰼鰾鱂鱅鱈鱉鱒鱔鱖鱗鱘鱝鱟鱠鱣鱤鱧鱨鱭鱯鱷鱸鱺鳥鳧鳩鳬鳲鳳鳴鳶鳾鴆鴇鴉鴒鴕鴛鴝鴞鴟鴣鴦鴨鴯鴰鴴鴷鴻鴿鵁鵂鵃鵐鵑鵒鵓鵜鵝鵠鵡鵪鵬鵮鵯鵰鵲鵷鵾鶄鶇鶉鶊鶓鶖鶘鶚鶡鶥鶩鶪鶬鶯鶲鶴鶹鶺鶻鶼鶿鷀鷁鷂鷄鷉鷊鷓鷖鷗鷙鷚鷥鷦鷫鷯鷲鷳鷴鷸鷹鷺鷽鸂鸇鸊鸌鸏鸕鸘鸚鸛鸝鸞鹵鹹鹺鹼鹽麗麥麩麪麫麯麴麵麼麽黃黌點黨黲黴黶黷黽黿鼂鼉鼕鼴齊齋齎齏齒齔齕齗齙齜齟齠齡齣齦齧齪齬齲齶齷龍龎龐龑龔龕龜鿁鿓",
    _BMP_S: "㑔㑇㐹刾㘎㚯㛣㟆㤘㨫㧐擜䀥鿎䌶䌺䌻䌿䌾䍠䎬䙌䜧䞍䦂鿏䥾䦶䦷䯅鲃䲣䲝鳚鳤鹮丢并干乱亘亚伫布占并来仑侣局俣系伣侠伡私伥俩俫仓个们幸伦㑈伟㐽侧侦伪㐷杰伧伞备家佣偬传伛债伤倾偻仅佥侨仆伪侥偾雇价仪俊侬亿侩俭傤傧俦侪尽偿优储俪㑩傩傥俨凶兑儿兖内两册胄幂净冻凛凯别删刭则克刹刬刚剥剐剀创铲划札剧刘刽刿剑㓥剂㔉劲动务勋胜劳势勚劢勋励劝匀匦汇匮区协恤却即厍厕历厌厉厣参叁丛咤吴呐吕呙员呗念问启哑启唡㖞唤丧吃乔单哟呛啬唝吗呜唢哔叹喽啯呕啧尝唛哗唠啸叽哓呒啴恶嘘㖊咝哒哝哕嗳哙喷吨当咛吓哜尝噜啮咽呖咙向亸喾严嘤啭嗫嚣冁呓啰苏嘱囱囵国围园圆图团坝垭采执坚垩垴埚尧报场块茔垲埘涂冢坞埙尘堑垫坠堕坛坟垯墙垦坛垱埙压垒圹垆坛坏垄垅坜坝塆壮壶壸寿够梦伙夹奂奥奁夺奖奋姹妆姗奸娱娄妇娅娲妫㛀媪妈袅妪妩娴娴婳妫媭娆婵娇嫱嫒嬷嫔婴婶娘㛤娈孙学孪宫采寝实宁审写宽宠宝将专寻对导尴届尸屃屉屡层屦属冈峰岘岛峡崃昆岗仑峥岽岚岁㟥嵝崭岖嵚崂峤峣峄峃崄嵘岭屿岳岿峦巅岩巯卺帅师帐带帧帏㡎帼帻帜币帮帱并干几库厕厢厩厦庼荫厨厮庙厂庑废广廪庐厅弑吊弪张强别弹弥弯录汇彟彦雕彨佛后径从徕复征彻恒耻悦悮怅闷凄恶恼恽恻爱惬悫怆恺忾栗态愠惨惭恸惯悫怄怂虑悭庆㥪戚欲忧惫怜凭愦慭惮愤悯怃宪忆恳应怿懔蒙怼懑㤽恹惩懒怀悬忏惧慑恋戆戋戗戬战戯戏户捍抛拼捝挲挟舍扪挨卷扫抡㧏挜挣挂采拣扬换挥搄损摇捣扇揾抢掴掼搂挚抠抟折掺捞挦撑挠㧑挢掸拨抚扑揿挞挝捡拥掳择击挡㧟担据挤抬捣拟摈拧搁掷扩撷摆擞撸㧰扰摅撵拢拦撄搀撺携摄攒挛摊搅揽叙教敚败叙敌数敛毙敩斓斩断于旗既升时晋昼晕晖旸畅暂晔历昙晓向暧旷昽晒书会胧术东台拐栅拐查杆栀枧条枭棁弃棋枨枣栋㭎栈栖梾桠㭏杨枫桢业极矩干杩荣榅桤构枪杠梿椠椁椮桨椢椝桩乐枞梁楼标枢㭤样榝㭴桪朴树桦椫桡桥机椭横檩柽档桧槚检樯梼台槟柠槛柜橹榈栉椟橼栎橱槠栌枥橥榇蘖栊榉樱栏榉权椤栾榄棂钦叹欧欤欢岁历归殁残殒殇㱮殚僵殓殡㱩歼杀壳壳毁殴毵牦毡氇气氢氩氲泛泛污决没冲况溯泄汹浃泾涚凉凄泪渌净凌沦渊涞浅涣减沨涡测浑凑浈涌汤沩准沟温浉涢湿沧灭涤荥汇沪滞渗卤浒浐滚满渔溇沤汉涟渍涨溆渐浆潨颍泼洁沩㴋潜润浔溃滗涠涩浇涝沄涧渑泽滪泶浍淀㳠浊浓㳡湿泞溁蒙浕济涛㳔滥潍滨溅泺滤澛滢渎㲿泻沈浏濒泸沥潇潆潴泷濑弥潋澜沣滠洒漓滩灏㳕湾滦滟滟灾为乌烃无炼炜烟茕焕烦炀㶽煴荧炝热颎炽烨灯炖烧烫焖营灿毁烛烩㶶熏烬焘烁炉烂争为爷尔床墙牍抵牵荦牦犊牺状狭狈狰犹狲犸呆狱狮奖独狯猃狝狞㺍获猎犷兽獭献猕猡现雕珐珲玮玚琐瑶莹玛玱琏琎玑瑷珰㻅环玙瑸玺璇琼珑璎瓒瓯瓮产产亩毕画异画当畴叠痉酸痹疴痖疯疡痪瘗疮疟瘆疭瘘瘘疗痨痫瘅愈疠瘪痴痒疖症疬癞癣瘿瘾痈瘫癫发皂皑疱皲皱杯盗盏尽监盘卢荡真眦众困睁睐睾眍䁖瞒瞆睑蒙眬瞩矫朱硁硖砗砚埼硕砀砜确码䂵硙砖硵碜碛矶硗䃅硚础碍矿砺砾矾砻秘禄祸祯祎祃御禅礼祢祷秃籼税秆䅉棱禀种称谷䅟稣积颖秾穑秽稳获穞窝洼穷窑窎窭窥窜窍窦灶窃竖竞笔笋笕䇲个笺筝札节范筑箧筼筿笃筛筚箦篓蓑箪简篑箫檐筜签帘篮筹䉤箓篯箨籁笼签笾簖篱箩吁妆粤粽糁粪粮粽团粝籴粜纟纠纪纣约红纡纥纨纫纹纳纽纾纯纰纼纱纮纸级纷纭纴纺䌷扎细绂绁绅纻绍绀绋绐绌终弦组䌹绊绗结绝绦绔绞络绚给绒绖统丝绛绝绢绑绡绠绨绣绤绥䌼捆经综缍绿绸绻线绶维绹绾纲网绷缀彩纶绺绮绽绰绫绵绲缁紧绯绿绪绬绱缃缄缂线缉缎缔缗缘缌编缓缅纬缑缈练缏缇致缊萦缙缢缒绉缣缊缞缚缜缟缛县绦缝缡缩纵缧䌸纤缦絷缕缥总绩绷缫缪缯织缮缭绕绣缋绳绘系茧缰缳缲缴䍁绎继缤缱䍀颣缬纩续累缠缨才纤缵缆钵䓨坛罂坛罚骂罢罗罴羁芈群羟羡义膻习玩翚翘翙耧耢圣闻联聪声耸聩聂职聍听聋肃胁脉胫唇修脱胀肾胨脶脑肿脚肠腽腘肤䏝胶腻胆脍脓脸脐膑腊胪脏脔臜卧临台与兴举旧铺馆舱舣舰舻艰艳刍苎兹荆庄茎荚苋华庵烟苌莱万荝莴叶荭着荮苇药荤搜莼莳蒀莅苍荪席盖莲苁莼荜卜参蒌蒋葱茑荫荨蒇荞荬芸莸荛蒉荡芜萧蓣蕰荟蓟芗姜蔷荙莶荐萨苧䓓苔荠蓝荩艺药薮䓖蕴苈蔼蔺萚蕲芦苏蕴苹藓蔹茏兰蓠萝蔂处虚虏号亏虬蛱蜕蚬蚀猬虾虱蜗蛳蚂萤䗖蝼螀蛰蝈螨虮蝉蛲虫蛏蚁蚃蝇虿蝎蛴蝾蚝蜡蛎蟏蛊蚕蛮众蔑术同胡卫冲卫只衮夹袅里补装里制复裈袆裤裢褛亵裥裥袯袄裣裆褴袜摆衬袭襕核见觃规觅视觇觋觍觎亲觊觏觐觑觉览觌观觞觯触讠订讣计讯讧讨讦讱训讪讫托记讹讶讼䜣诀讷讻访设许诉诃诊注证诂诋讵诈诒诏评诐诇诎诅词咏诩询诣试诗诧诟诡诠诘话该详诜诙诖诔诛诓夸志认诳诶诞诱诮语诚诫诬误诰诵诲说说谁课谇诽谊訚调谄谆谈诿请诤诹诼谅论谂谀谍谞谝谥诨谔谛谐谏谕咨讳谙谌讽诸谚谖诺谋谒谓誊诌谎谜谧谑谡谤谦谥讲谢谣谣谟谪谬谫讴谨谩哗证谲讥谮识谯谭谱噪谵毁译议谴护诪誉谫读谉变詟䜩雠谗让谰谶赞谠谳溪岂竖丰艳猪豮狸猫䝙贝贞贠负财贡贫货贩贪贯责贮贳赀贰贵贬买贷贶费贴贻贸贺贲赂赁贿赅资贾贼赈赊宾赇赒赉赐赏赔赓贤卖贱赋赕质赍账赌䞐赖赗赚赙购赛赜贽赘赟赠赞赝赡赢赆赃赑赎赝赣赃赪赶赵趋趱迹践逾踊跄跸迹跖蹒踪跷跶趸踌跻跃䟢踯跞踬蹰跹蹑蹿躜躏躯车轧轨军轪轩轫轭软轷轸轱轴轵轺轲轶轼较辂辁辀载轾辄挽辅轻辆辎辉辋辍辊辇辈轮辌辑辏输辐辒辗舆辒毂辖辕辘转辙轿辚轰辔轹轳办辞辫辩农回径这连周进游运过达违遥逊递远溯适迟绕迁选遗辽迈还迩边逻逦郏邮郓乡邹邬郧邓郑邻郸邺郐邝酂郦腌酝丑酝蒏糖医酱酦酿衅酾酽释厘钅钆钇钌钊钉钋针钓钐扣钏钒钗钍钕钎䥺钯钫钘钭钥钚钠钝钩钤钣钑钞钮钧钟钙钬钛钪铌铈钶铃钴钹铍钰钸铀钿钾巨钻铊铉铇铋铂钷钳铆铅钺钵钩钲钼钽锫铏铰铒铬铪银铳铜铚铣铨铢铭铫铦衔铑铷铱铟铵铥铕铯铐铞锐销锈锑锉铝锒锌钡铤铗锋铻锊锓铘锄锃锔锇铓铺锐铖锆锂铽锍锯钢锞录锖锫锩铔锥锕锟锤锱铮锛锬锭锜钱锦锚锠锡锢错录锰表铼镎锝锨锪钫钔锴锳炼锅镀锷铡钖锻锽锸锲锘锹锾键锶锗针钟镁锿镅镑镰镕锁镉锤镈镃钨蓥镏铠铩锼镐镇镇镒镋镍镓鿔镌镎镞旋链镆镙镠镝铿锵镗镘镛铲镜镖镂錾镚铧镤镪䥽锈铙铴镣铹镦镡钟镫镢镨䦅锎锏镄镌镰䦃镯镭铁镮铎铛镱铸镬镔鉴鉴镲锧镴铄镳镥镧钥镵镶镊镩锣钻銮凿镢镋长门闩闪闫闬闭开闶闳闰闲闲间闵闸阂阁合阀闺闽阃阆闾阅阅阊阉阎阏阍阈阌阒板暗闱阔阕阑阇阗阘闿阖阙闯关阚阓阐辟阛闼陉陕升阵阴陈陆阳陧队阶陨际随险陦隐陇隶只隽虽双雏杂鸡离难云电沾霡雾霁雳霭叇灵叆靓静靔腼靥巩绱秋鞒缰鞑千鞯韦韧韨韩韪韬鞲韫韵响页顶顷项顺顸须顼颂颀颃预顽颁顿颇领颌颉颐颏头颒颊颋颕颔颈颓频颓颗题额颚颜颙颛颜愿颡颠类颟颢顾颤颥显颦颅颞颧风飐飑飒台刮飓飔飏飖飕飗飘飙飚飞饣饥饤饦饨饪饫饬饭飧饮饴饲饱饰饳饺饸饼糍饷养饵饹饻饽馁饿馂饾余肴馄馃饯馅馆糊糇饧喂馉馇馎饩馏馊馌馍馒馐馑馓馈馔饥饶飨餍馋馕马驭冯驮驰驯驲驳驻驽驹驵驾骀驸驶驼驷骂骈骇骃骆骎骏骋骍骓骔骒骑骐骛骗骙䯄骞骘骝腾驺骚骟骡蓦骜骖骠骢驱骅骕骁骣骄验惊驿骤驴骧骥骦骊骉肮髅脏体髌髋发松胡须鬓斗闹哄阋阄郁鬶魉魇鱼鱽鱾鲀鲁鲂鱿鲄鲅鲆鲌鲉鲏鲇鲐鲍鲋鲊鲒鲘鲞鲕䲟鲖鲔鲛鲑鲜鲓鲪鲝鲧鲠鲩鲤鲨鲬鲻鲯鲭鲞鲷鲴鲱鲵鲲鲳鲸鲮鲰鲶鲺鳀鲫鳊鳈鲗鳂䲠鲽鳇䲡鳅鲾鳄鳆鳃鳁鳒鳑鳋鲥鳏䲢鳎鳐鳍鳁鲢鳌鳓鳘鲦鲣鲹鳗鳛鳔鳉鳙鳕鳖鳟鳝鳜鳞鲟鲼鲎鲙鳣鳡鳢鲿鲚鳠鳄鲈鲡鸟凫鸠凫鸤凤鸣鸢䴓鸩鸨鸦鸰鸵鸳鸲鸮鸱鸪鸯鸭鸸鸹鸻䴕鸿鸽䴔鸺鸼鹀鹃鹆鹁鹈鹅鹄鹉鹌鹏鹐鹎雕鹊鹓鹍䴖鸫鹑鹒鹋鹙鹕鹗鹖鹛鹜䴗鸧莺鹟鹤鹠鹡鹘鹣鹚鹚鹢鹞鸡䴘鹝鹧鹥鸥鸷鹨鸶鹪鹔鹩鹫鹇鹇鹬鹰鹭鸴㶉鹯䴙鹱鹲鸬鹴鹦鹳鹂鸾卤咸鹾碱盐丽麦麸面面曲曲面么么黄黉点党黪霉黡黩黾鼋鼌鼍冬鼹齐斋赍齑齿龀龁龂龅龇龃龆龄出龈啮龊龉龋腭龌龙厐庞䶮龚龛龟䜤鿒",
    _EXT_T: "㗲㜢㠣㺏䁪䓣䡵䥕䧢䮄僤勣嗰嚧埨塸塿墠壗娙孻嵽巘廞彄晛暐曥朥桱梜橯櫍欓浿湋漍潕澫濆灒灙熰燀燖璊璕璗瓅瓛睍礐篢篸籅紃紞絪絺綄綎綖綝綡綧綪縯繶繻纁纆纕膢蒍蔄蔯蔿蘟虉蝀蟳襀訏詀詝詪詷諓諟諲諴謏譓譞軏軝輄輋輗輮輶鄩鄳醲釴釿鈇鉊鉝鉥鉧鉮鉷銈銶鋐鋗鋹錀錞錤鍭鎓鎝鏏鏻鐄鐇鐍鐏鐩鐽鑪闉闑隑隤隮頍頔頠頫頵顗餗餸饘馼駃駉駓駪駼騄騊騑騞騠騱騵驎魟鮀鮆鮈鮟鮠鮡鮸鯻鰊鰤鰶鱀鱇鱚鱲鵏鵟鶠鶱鷟鷭鸑麬麳齘齮齯齼𠁞𠗣𡃕𡅏𡑍𡑭𡓾𡔖𡞵𡠹𡢃𡮉𡮣𡳳𡻕𡾱𢣚𢶫𢹿𣈶𣙎𣞻𣠩𣠲𣯶𣾷𤁣𤅶𤓩𤪺𤫩𤳸𥊝𥌃𥕥𥖅𥗽𥢢𥸠𥼽𦘧𦣎𦪙𧜗𧜵𧝞𧟀𧩙𧵳𧶧𨊰𨊸𨋢𨤻𨦫𨧀𨧜𨨏𨭆𨭎𨯅𩞯𩠴𩣑𩶘𰻞",
    _EXT_S: "𠵾𡞱𫵷𤠋𥇢𬜯𫟦𬭯𨸟𫠊𫢸𪟝𠮶𠰷𫭢𫭟𪣻𫮃𡋤𫰛𡥧𫶇𪩘𫷷𫸩𬀪𬀩𣆐𦛨𣐕𬂩𣓿𬃊𣗋𬇙𣲗𬇹𣲘𬇕𣸣𪷽𣺼𬉼𬊤𬊈𫞩𬍤𬍡𬍛𤩽𪾢𬒈𬕂𥮾𥫣𬘓𬘘𬘡𫄨𬘫𬘩𫄧𬘭𫟅𬘯𬘬𬙂𫄷𦈡𫄸𬙊𬙋𦝼𫇭𬜬𫈟𫇭𦻕𬟁𬟽𫊻𫌀𬣙𧮪𬣞𬣳𫍣𬣡𬤊𬤇𫍯𫍲𬤝𫍽𫐄𬨂𨐈𪨶𫐐𫐓𬨎𬩽𫑡𬪩𬬩𬬱𫓧𬬿𫟷𬬸𬭁𬬹𫟹𫓯𨱇𬭎𫓶𬬮𬬭𬭚𫓹𬭤𬭩𨱏𬭬𬭸𨱑𫔍𫔎𨱔𬭼𫟼𬬻𬮱𫔶𬮿𬯎𬯀𫠆𬱖𬱟𫖯𫖳𫖮𫗧𩠌𫗴𫘜𫘝𬳶𬳵𬳽𬳿𫘧𫘦𬴂𬴃𫘨𫘬𫘪𬴊𫚉𬶍𫚖𬶋𩽾𬶏𬶐𩾃𬶟𬶠𫚕𬶭𬶨𩾌𬶮𫚭𬷕𫛭𬸘𬸣𬸦𬸪𬸚𤿲𪎌𬹼𬺈𫠜𬺓𠀾㓆𠴛𠲥𫭼𡋗𡋀𡍣㛟㛿㛠𡭜𡭬𡳃岁㟜𢘝𢫞𢬦暅㭣𣘓𣞎𣑶毶㳢𣺽𣷷𤊰㻘㻏𤳄𥅿𥅘𥐰𥐯𬒗䅪𥮋𥹥𡳒𦟗䑽䘞䙊䘛𧝧䜥䞌䞎䢀䢁䢂𨤰䦀𬭊䦁𬭛𬭶𬭳䥿䭪𩠠䯃䲞𰻝",
    _SHARED_T: "乾夥於緼繫苧著藴蘋輼醖鍾餘麼麽",
    _SHARED_S: "㐹万丑丰么于云亘仆价伙余佛佣俊修僵克党冢冬准凌几凶出划刮制千升卜占即卷厂厘只台叶吁吃合吊同后向呆周咨咸咽哄唇喂噪回困坏埼夸奸姜娘家尸局岩岳巨布帘席干幸广庵弦彩征御志念恤愈愿戚扇才扎托扣折抬抵拐拼挂挨挲挽捆捍据搜教斗旋旗既昆暗曲札朱朴杆杠杯杰松板极柜查栗核梁棋棱檐欲污沈沾泄泛注涂涌淀游溪溯漓潨熏狸玩璇症痹皂真着睾矩确私秋种筑糊糖系累胄胜胡腊腌膻致舍芸苔苧苹范荐蒙蓑蔑虫蚝蜡蝎表谷跖踊辟适逾郁酸采里雇雕面飧",
    _BASE_P: "一坏>一坯|一目瞭然>一目了然|七逕>七迳|上逕>上迳|上鍊>上链|不瞭解>不了解|专著|么麼>幺麽|么麽>幺麽|九逕山>九迳山|乾亨|乾佑縣>乾佑县|乾元|乾化三年|乾化二年|乾化五年|乾化元年|乾化四年|乾化年間>乾化年间|乾卦|乾嘉|乾圖>乾图|乾坤|乾坤一擲>乾坤一掷|乾坤再造|乾坤大挪移|乾宅|乾安縣>乾安县|乾安鎮>乾安镇|乾定|乾寧>乾宁|乾封|乾州|乾德|乾斷>乾断|乾斷食>干断食|乾旦|乾明|乾曜|乾清宮>乾清宫|乾盛世|乾祐|乾符|乾統>乾统|乾綱>乾纲|乾縣>乾县|乾興>乾兴|乾象|乾造|乾道|乾闥婆>乾闼婆|乾陵|乾隆|乾隆年間>乾隆年间|乾隆皇帝|二噁英>二𫫇英|以免藉口>以免借口|伟著|佳著|偉著>伟著|傢俱>家具|允祕|八濛山|其陰多蒐>其阴多蒐|凌藉>凌借|函覆>函复|剋架|剋毒|千鍾粟>千锺粟|卓著|南氾|南逕>南迳|原著|反反覆覆>反反复复|反覆>反复|反覆思維>反复思维|反覆思量>反复思量|反覆性>反复性|合著|合著者|名著|名覆金甌>名复金瓯|吳祕>吴祕|吳育昇>吴育昇|哪吒|回覆>回复|土坏>土坯|土著|坏土>坯土|坏子>坯子|坏布>坯布|坏戶>坯户|墨沈沈>墨沉沉|壺裏乾坤>壶里乾坤|夥多|夥頤>夥颐|大目乾連冥間救母變文>大目乾连冥间救母变文|大著|宏著|宫商角徵羽|專著>专著|尼乾子|尼乾陀|巨著|年釐|幺麼>幺麽|幺麼小丑>幺麽小丑|幺麼小醜>幺麽小丑|康乾|張昇>张昇|張法乾>张法乾|彰著|彷彿>仿佛|後梁乾化>后梁乾化|徐胤昇|復甦>复苏|徵弦|徵絃>徵弦|徵羽摩柯|徵聲>徵声|徵調>徵调|徵音|恶名昭著|惡名昭著>恶名昭著|意志消沈>意志消沉|慰藉着|憑藉>凭借|憑藉着>凭借着|懷釐>怀釐|手鍊>手链|打坏>打坯|扞格|扭轉乾坤>扭转乾坤|批覆>批复|找藉口>找借口|折戟沈沙>折戟沉沙|折戟沈河>折戟沉河|拉坏>拉坯|拉鍊>拉链|拉鍊工程>拉链工程|拙著|拜覆>拜复|挨剋|捏坏>捏坯|撰著|擊沈>击沉|據瞭解>据了解|新著|於世成|於乎|於仲完|於倫>於伦|於其一|於則>於则|於勇明|於呼哀哉|於單>於单|於坦|於崇文|於忠祥|於惟一|於戲>於戏|於敖|於梨華>於梨华|於清言|於潛>於潜|於琳|於穆|於竹屋|於菟|於邑|於陵子|旋乾轉坤>旋乾转坤|旋轉乾坤>旋转乾坤|旋轉乾坤之力>旋转乾坤之力|旧著|明瞭>明了|明覆>明复|昏沈>昏沉|春蒐|春釐|昭著|显著|显著标志|显著特征|暗沈沈>暗沉沉|書中自有千鍾粟>书中自有千锺粟|朝乾夕惕|木吒|李乾德|李昇|李昇勳>李昇勋|李澤鉅>李泽钜|李祕|李鍊福>李链福|李鍾郁>李锺郁|束脩|東氾>东氾|校著|梁乾化|梁昇卿|梁章鉅>梁章钜|楊聯陞>杨联陞|樊於期|死氣沈沈>死气沉沉|段脩|毛坏>毛坯|水逕>水迳|氾勝之>氾胜之|氾南|氾國>氾国|氾水|沈下>沉下|沈不住氣>沉不住气|沈住氣>沉住气|沈冤>沉冤|沈厚>沉厚|沈吟>沉吟|沈寂>沉寂|沈得住氣>沉得住气|沈思>沉思|沈思往事>沉思往事|沈悶>沉闷|沈沒>沉没|沈沒成本>沉没成本|沈浮>沉浮|沈浸>沉浸|沈浸於>沉浸于|沈淪>沉沦|沈湎>沉湎|沈湎酒色>沉湎酒色|沈溺>沉溺|沈滯>沉滞|沈滯性>沉滞性|沈澱>沉淀|沈澱出來>沉淀出来|沈澱劑>沉淀剂|沈澱法>沉淀法|沈澱物>沉淀物|沈濁>沉浊|沈甸甸>沉甸甸|沈痛>沉痛|沈痼>沉痼|沈痾>沉疴|沈睡>沉睡|沈睡不醒>沉睡不醒|沈砂池>沉砂池|沈積>沉积|沈積岩>沉积岩|沈積石>沉积石|沈筒>沉筒|沈船>沉船|沈落>沉落|沈迷>沉迷|沈迷不醒>沉迷不醒|沈醉>沉醉|沈重>沉重|沈降>沉降|沈陷>沉陷|沈靜>沉静|沈靜下來>沉静下来|沈香>沉香|沈鬱>沉郁|沈魚落雁>沉鱼落雁|沈默>沉默|沈默不語>沉默不语|沈默寡言>沉默寡言|沙逕>沙迳|河逕>河迳|流徵|浪蕩乾坤>浪荡乾坤|浮沈>浮沉|海哩>海里|深沈>深沉|深沈不露>深沉不露|溫昇豪>温昇豪|滑藉>滑借|烏昇>乌昇|烏沈沈>乌沉沉|烏逕>乌迳|狐藉虎威>狐借虎威|王彥昇>王彦昇|珍珠項鍊>珍珠项链|甚夥|甚鉅>甚钜|甦生>苏生|甦醒>苏醒|申昇勳>申昇勋|申覆>申复|畢昇>毕昇|盧象昇>卢象昇|目劄|瞭如>了如|瞭如指掌>了如指掌|瞭然>了然|瞭然於心>了然于心|瞭若指掌>了若指掌|瞭解>了解|瞭解到>了解到|破釜沈舟>破釜沉舟|磚坏>砖坯|示覆>示复|社逕>社迳|祕丕笈|祕彭祖|祕瓊>祕琼|祝釐|稟覆>禀复|竺乾|答覆>答复|篤麼>笃麽|簡單明瞭>简单明了|籌畫>筹划|素藉>素借|編著>编著|编著|耳沈>耳沉|肉脩|肘手鍊足>肘手链足|胤祕|脩敬|脩炳|脩脡|脩脯|脩金|脫坏>脱坯|腶脩|臭名昭著|舊著>旧著|英哩>英里|茅蒐|茵藉>茵借|萬鍾>万锺|落雁沈魚>落雁沉鱼|著书|著于|著作|著作权|著作權>著作权|著史|著名|著式|著录|著志|著成|著效|著文|著於>著于|著書>著书|著有|著白|著称|著称于世|著稱>著称|著稱於世>著称于世|著績>著绩|著绩|著者|著譯>著译|著译|著述|著錄>著录|蒐于紅>蒐于红|蒐於紅>蒐于红|蒐狩|蒐獮>蒐狝|蒐獵>蒐猎|蒐田|蒐畋|蒐苗|蒜薹|蔣昇>蒋昇|蕓薹>芸薹|蕭乾>萧乾|藉代>借代|藉以>借以|藉助>借助|藉助於>借助于|藉卉>借卉|藉口>借口|藉喻>借喻|藉寇兵>借寇兵|藉寇兵齎盜糧>借寇兵赍盗粮|藉手>借手|藉據>借据|藉故>借故|藉故推辭>借故推辞|藉方>借方|藉條>借条|藉槁>借槁|藉機>借机|藉此>借此|藉此機會>借此机会|藉甚>借甚|藉由>借由|藉着>借着|藉端>借端|藉端生事>借端生事|藉箸代籌>借箸代筹|藉草枕塊>借草枕块|藉詞>借词|藉讀>借读|藉資>借资|袁祕|袖裏乾坤>袖里乾坤|袷袢|製坏>制坯|覆信>复信|覆呈>复呈|覆命>复命|覆墓>复墓|覆帳>复帐|覆按>复按|覆文>复文|覆校>复校|覆電>复电|見覆>见复|角徵|角徵羽|計畫>计划|論著>论著|譯著>译著|變徵>变徵|變徵之聲>变徵之声|變徵之音>变徵之音|论著|译著|谿工|赤石逕>赤石迳|踅門瞭戶>踅门了户|躪藉>躏借|載沈載浮>载沉载浮|載浮載沈>载浮载沉|辛祕|逆釐|逕口>迳口|逕聯>迳联|逕頭>迳头|遗著|遺著>遗著|郭子乾|酒逢知己千鍾少>酒逢知己千锺少|醞藉>酝借|重覆>重复|金吒|金昇玟|金鍊>金链|鈞覆>钧复|鉅子>钜子|鉅萬>钜万|鉅著>巨著|鉅防>钜防|鉸鍊>铰链|銀鍊>银链|鋼坏>钢坯|錢鍾書>钱锺书|鍊墜>链坠|鍊子>链子|鍊形>链形|鍊條>链条|鍊錘>链锤|鍊鎖>链锁|鍛鍾>锻锺|鍾繇>锺繇|鍾萬梅>锺万梅|鍾重發>锺重发|鍾鍛>锺锻|鍾馗>锺馗|鎖鍊>锁链|鐵鍊>铁链|鑽石項鍊>钻石项链|鑿坏>凿坯|閻鶴昇>阎鹤昇|陰沈>阴沉|陰沈沈>阴沉沉|陰陰沈沈>阴阴沉沉|陳志昇>陈志昇|陳昇>陈昇|陶坏>陶坯|雁杳魚沈>雁杳鱼沉|電覆>电复|韓昇延>韩昇延|項鍊>项链|頸鍊>颈链|顛乾倒坤>颠乾倒坤|顛倒乾坤>颠倒乾坤|顧藉>顾借|顯著>显著|顯著標志>显著标志|顯著特徵>显著特征|魏徵|魚沈雁杳>鱼沉雁杳|鴻篇鉅著>鸿篇巨著|鸿篇巨著|麪坏兒>面坯儿|麼些族>麽些族|黃鍾公>黄锺公|黑沈沈>黑沉沉|龔昇>龚昇",
    _REG_P: "A型肝炎>甲型肝炎|A肝>甲肝|BMW集團>宝马集团|B型肝炎>乙型肝炎|B肝>乙肝|C型肝炎>丙型肝炎|C肝>丙肝|D型肝炎>丁型肝炎|D肝>丁肝|E型肝炎>戊型肝炎|E肝>戊肝|PN接面>PN结|SQL隱碼攻擊>SQL注入|三極體>三极管|下拉式清單>下拉列表|丙胺酸>丙氨酸|丟擲>抛出|中介軟體>中间件|丹尼·波爾>丹尼·博伊尔|丹尼·鮑伊>丹尼·博伊尔|主機板>主板|主程式>主程序|主開機記錄>主引导记录|乙太網>以太网|乙太網路>以太网|乙太網路由器>以太网路由器|乙太網路路由器>以太网路由器|乙醯胺酚>对乙酰氨基酚|乳酪>奶酪|二極體>二极管|互動>交互|互動式>交互式|亞塞拜然>阿塞拜疆|亮胺酸>亮氨酸|人工智慧>人工智能|介面>界面|介面卡>适配器|代謝症候群>代谢综合征|伊利諾>伊利诺伊|伊利諾州>伊利诺伊州|伊力·卡山>伊利亚·卡赞|伊波拉>埃博拉|伺服器>服务器|佇列>队列|位元>比特|位元率>比特率|位元組>字节|位元速率>码率|位址>地址|位址列>地址栏|低階>低级|佐治·古尼>乔治·克鲁尼|佛漢·威廉斯>沃恩·威廉斯|佛瑞>福雷|作業系統>操作系统|使用者>用户|使用者名稱>用户名|來電轉接>呼叫转移|例項>实例|保羅·夏傑斯>保罗·哈吉斯|保羅·海吉斯>保罗·哈吉斯|保羅·湯馬士·安德遜>保罗·托马斯·安德森|停用>禁用|偵錯>调试|偵錯程式>调试器|傅立葉>傅里叶|傳送>发送|傷心小棧>红心大战|價效比>性价比|優先順序>优先级|儲存>保存|元件>组件|光碟>光盘|光碟機>光驱|克林·伊斯威特>克林特·伊斯特伍德|克羅埃西亞>克罗地亚|克萊門第>克莱门蒂|克里斯多福·諾蘭>克里斯托弗·诺兰|入口網站>门户网站|內建>内置|內碼表>代码页|全域性>全局|全形>全角|全球資訊網>万维网|冰棒>冰棍|冷盤>凉菜|凱吉>凯奇|凱文·科斯納>凯文·科斯特纳|凱薩琳·畢格羅>凯瑟琳·毕格罗|函式>函数|函數語言程式設計>函数式编程|刀鋒伺服器>刀片服务器|分割槽>分区|分散式>分布式|分時多工>时分复用|分時多重進接>时分多址|分碼多重進接>码分多址|分空間多重進接>空分多址|分頻多工>频分复用|分頻多重進接>频分多址|列印>打印|列支敦斯登>列支敦士登|列舉>枚举|利蓋悌>利盖蒂|前處理器>预处理器|剪下>剪切|剪貼簿>剪贴板|副檔名>扩展名|加彭>加蓬|勞勃·懷斯>罗伯特·怀斯|勞勃·班頓>罗伯特·本顿|勞勃·瑞福>罗伯特·雷德福|包羅定>鲍罗丁|北卡羅萊納>北卡罗来纳|北卡羅萊納州>北卡罗来纳州|北馬利安納>北马里亚纳|北馬利安納群島>北马里亚纳群岛|匯入>导入|匯出>导出|匯流排>总线|區域性>局部|區域網>局域网|千里達及托巴哥>特立尼达和多巴哥|半形>半角|南卡羅萊納>南卡罗来纳|南卡羅萊納州>南卡罗来纳州|占士·金馬倫>詹姆斯·卡梅隆|卡達>卡塔尔|印表機>打印机|即時>实时|厄利垂亞>厄立特里亚|厄瓜多>厄瓜多尔|原始檔>源文件|原始碼>源代码|原生代碼>本地代码|參數列>参数表|取樣>采样|取樣率>采样率|叢集>集群|古利姆·迪托路>吉列尔莫·德尔托罗|叮叮噹>丁丁当|叮叮噹噹>丁丁当当|叮噹>丁当|史他汀類>他汀类|史克里亞賓>斯克里亚宾|史卡拉第>斯卡拉蒂|史托克豪森>施托克豪森|史提夫·麥昆>史蒂夫·麦奎因|史提芬·史匹堡>斯蒂芬·斯皮尔伯格|史特勞斯>施特劳斯|史特拉汶斯基>斯特拉文斯基|史瓦濟蘭>斯威士兰|史蒂芬·史匹柏>斯蒂芬·斯皮尔伯格|史麥塔納>斯美塔那|吉勒摩·戴托羅>吉列尔莫·德尔托罗|吉布地>吉布堤|吉里巴斯>基里巴斯|名字空間>命名空间|名稱空間>命名空间|吐瓦魯>图瓦卢|向量>矢量|呼叫>调用|命令列>命令行|咖哩>咖喱|哈薩克>哈萨克斯坦|哥斯大黎加>哥斯达黎加|唐氏症>唐氏综合征|啟用>激活|喬治·克隆尼>乔治·克鲁尼|喬治亞共和國>格鲁吉亚共和国|喬治亞州>佐治亚州|單核心>宏内核|嘉芙蓮·碧格露>凯瑟琳·毕格罗|回撥>回调|圖示>图标|土庫曼>土库曼斯坦|坦尚尼亞>坦桑尼亚|型別>类型|埠>端口|執行檔>可执行文件|執行程式>运行程序|執行緒>线程|執行長>首席执行官|基斯杜化·路蘭>克里斯托弗·诺兰|堆疊>堆栈|場效電晶體>场效应管|塑膠>塑料|塔吉克>塔吉克斯坦|塞席爾>塞舌尔|塞普勒斯>塞浦路斯|夏農>香农|外掛>插件|外接>外置|外部索引鍵>外键|多囊性卵巢症候群>多囊卵巢综合征|多型>多态|多執行緒>多线程|多尼采第>多尼采蒂|多工>多任务|多明尼加>多米尼加|大腸激躁症>肠易激综合征|大衛·連>大卫·利恩|天冬胺酸>天冬氨酸|天冬醯胺>天冬酰胺|天門冬胺酸>天门冬氨酸|天門冬醯胺>天门冬酰胺|太空梭>航天飞机|失智症>痴呆症|奇連·伊士活>克林特·伊斯特伍德|奇雲·高士拿>凯文·科斯特纳|奈及利亞>尼日利亚|奈米>纳米|奧克拉荷馬>俄克拉何马|奧克拉荷馬城>俄克拉何马城|奧克拉荷馬州>俄克拉何马州|奧克拉荷馬市>俄克拉何马市|奧利佛·史東>奥利弗·斯通|奧利華·史東>奥利弗·斯通|奧勒岡>俄勒冈|奧勒岡州>俄勒冈州|奧福>奥尔夫|好市多>开市客|好市多公司>开市客公司|妥瑞氏症>抽动秽语综合征|妥瑞症>抽动秽语综合征|威廉·佛烈金>威廉·弗莱德金|威廉·佛雷金>威廉·弗莱德金|威斯康辛>威斯康星|威斯康辛州>威斯康星州|嬌生公司>强生公司|子程式>子程序|子行程>子进程|子音>辅音|字串>字符串|字元>字符|字元集>字符集|字型>字体|字型檔>字库|字尾>后缀|字首>前缀|存取>访问|存檔>存盘|孟德爾頌>门德尔松|安地卡及巴布達>安提瓜和巴布达|安比西林>氨苄西林|安莫西林>阿莫西林|安裝程式>安装程序|宏都拉斯>洪都拉斯|宕機>死机|定址>寻址|客戶支援>客户支持|宣告>声明|密芝根>密歇根|密芝根州>密歇根州|密西根>密歇根|密西根州>密歇根州|實體地址>物理地址|實體記憶體>物理内存|寫程式>写程序|寬頻>宽带|寮人民民主共和國>老挝人民民主共和国|寮國>老挝|寶僑>宝洁|寶僑公司>宝洁公司|專案>项目|對乙醯胺基酚>对乙酰氨基酚|對映>映射|對話方塊>对话框|小程式>小程序|尚比亞>赞比亚|尤拉>欧拉|尼日>尼日尔|巢狀>嵌套|工作列>任务栏|工作管理員>任务管理器|巨集>宏|巨集函式>宏函数|巨集呼叫>宏调用|巨集命令>宏命令|巨集定義>宏定义|巨集展開>宏展开|巨集指令>宏指令|巨集替換>宏替换|巨集程式設計>宏编程|巨集處理>宏处理|巨集語言>宏语言|巴布亞紐幾內亞>巴布亚新几内亚|巴貝多>巴巴多斯|巴金森氏症>帕金森病|市場行銷>市场营销|布列敦>布雷顿|布列敦森林>布雷顿森林|布列敦森林制度>布雷顿森林体系|布吉納法索>布基纳法索|布拉姆斯>勃拉姆斯|布林>布尔|布瑞頓>布里顿|布萊德·彼特>布拉德·皮特|布萊茲>布列兹|帕金森氏症>帕金森病|帛琉>帕劳|常駐程式>守护进程|平行計算>并行计算|幾內亞比索>几内亚比绍|序列>串行|序列埠>串口|序號產生器>注册机|庫欣氏症候群>库欣综合征|康乃狄克>康涅狄格|康乃狄克州>康涅狄格州|建構函式>构造函数|建構子>构造器|建立>创建|引數>参数|彩色超音波>彩超|影像>图像|影印>复印|影片>视频|彼得·傑克森>彼得·杰克逊|彼德·積遜>彼得·杰克逊|後勤支援>后勤支持|後天免疫缺乏症候群>获得性免疫缺陷综合征|後設資料>元数据|微控制器>单片机|德布西>德彪西|德弗札克>德沃夏克|德拉瓦>特拉华|德拉瓦州>特拉华州|德薩斯>得克萨斯|德薩斯州>得克萨斯州|心肌梗塞>心肌梗死|快取>缓存|快取記憶體>高速缓存|快捷半導體>仙童半导体|快閃記憶體>闪存|急性呼吸窘迫症候群>急性呼吸窘迫综合征|惡意程式>恶意程序|愛滋病>艾滋病|愛滋病患>艾滋病人|愛滋病毒>艾滋病毒|愛瑪·湯馬士>艾玛·托马斯|愛荷華>艾奥瓦|愛荷華州>艾奥瓦州|愛黛兒·羅曼斯基>阿黛尔·罗曼斯基|感測>传感|慢性疲勞症候群>慢性疲劳综合征|憂鬱症>抑郁症|應用程式>应用程序|戒斷症候群>戒断综合征|截圖>截屏|戴奧辛>二𫫇英|戴流士>戴留斯|批次>批量|技術支援>技术支持|技術長>首席技术官|拉摩>拉莫|拉羅>拉洛|拉赫曼尼諾夫>拉赫玛尼诺夫|指令式程式設計>命令式编程|指令碼>脚本|指標>指针|捲軸>滚动条|掃描器>扫描仪|排程>调度|控制代碼>句柄|控制元件>控件|提佩特>蒂佩特|搜尋>搜索|摺積>卷积|撥出>呼出|擴充套件>扩展|擴音>免提|擷取>截取|攜帶型>便携式|攝護腺>前列腺|支援>支持|支援多平臺>支持多平台|效能>性能|整合>集成|數位>数字|數位人文>数字人文|數位印刷>数字印刷|數位電子>数字电子|數位電路>数字电路|數據機>调制解调器|文件>文档|文書處理>文字处理|斯洛維尼亞>斯洛文尼亚|新增>添加|新罕布夏>新罕布什尔|新罕布夏州>新罕布什尔州|方程式|映象>镜像|映象管>显像管|時脈頻率>时钟频率|普羅高菲夫>普罗科菲耶夫|普賽爾>珀塞尔|晶片>芯片|智慧>智能|智慧財產權>知识产权|暫存器>寄存器|最佳化>优化|有失真壓縮>有损压缩|朗·侯活>朗·霍华德|朗·霍華>朗·霍华德|林姆斯基-高沙可夫>里姆斯基-科萨科夫|查德>乍得|查理士·路雲>查尔斯·罗文|查詢>查找|柯恩兄弟>科恩兄弟|柯普蘭>科普兰|柯雷利>科雷利|核取按鈕>复选按钮|核取方塊>复选框|核心>内核|格瑞那達>格林纳达|桌上型>桌面型|桌上型電腦>台式机|桌布>壁纸|梅湘>梅西安|梅爾·吉勃遜>梅尔·吉布森|梳芙厘>舒芙蕾|森·曼特斯>山姆·曼德斯|楊納傑克>雅纳切克|榴槤>榴莲|標頭檔案>头文件|模組>模块|模里西斯>毛里求斯|機會率>概率|機率>概率|檔名>文件名|檔案>文件|檢視>查看|欄位>字段|歐巴馬>奥巴马|正子>正电子|正子斷層造影>正电子发射计算机断层|正規化>范式|正規表示式>正则表达式|殭屍行程>僵尸进程|母音>元音|氣泡排序>冒泡排序|永珍>万象|永續性>持久性|汶萊>文莱|沙烏地阿拉伯>沙特阿拉伯|沙烏地阿美>沙特阿美|沙烏地阿美公司>沙特阿美公司|法蘭絲·麥杜雯>弗朗西丝·麦克多曼德|法蘭西絲·麥朵曼>弗朗西丝·麦克多曼德|泡麵>方便面|波克夏海瑟威>伯克希尔哈撒韦|波克夏海瑟威公司>伯克希尔哈撒韦公司|波凱里尼>博凯里尼|波士尼亞赫塞哥維納>波斯尼亚黑塞哥维那|波札那>博茨瓦纳|波長分波多工>波分复用|活地·亞倫>伍迪·艾伦|海飛茲>海菲茨|游標>光标|湯賀柏>汤姆·霍伯|溢位>溢出|滑鼠>鼠标|演算法>算法|漢他病毒>汉坦病毒|潘德列茲基>潘德列茨基|烏茲別克>乌兹别克斯坦|無失真壓縮>无损压缩|燒錄>刻录|營運長>首席运营官|父行程>父进程|片語>词组|物件>对象|物件導向>面向对象|狀態列>状态栏|獅子山>塞拉利昂|珍·康萍>简·坎皮恩|珍·甘比茵>简·坎皮恩|班·艾佛列克>本·阿弗莱克|瓜地馬拉>危地马拉|甘比亞>冈比亚|甘胺酸>甘氨酸|甲硫胺酸>甲硫氨酸|畢·彼特>布拉德·皮特|畫素>像素|異亮胺酸>异亮氨酸|異白胺酸>异亮氨酸|登入>登录|登出>注销|登錄檔>注册表|白胺酸>亮氨酸|白血球>白细胞|白遼士>柏辽兹|盧安達>卢旺达|目的碼>目标代码|直譯器>解释器|相容>兼容|相簿>相册|真實模式>实模式|睡眠呼吸中止症>睡眠呼吸暂停综合征|矽>硅|砈>砹|破圖>花屏|硬碟>硬盘|硬體>硬件|碟片>盘片|磁碟>磁盘|磁碟機代號>盘符|磁軌>磁道|社群>社区|福斯汽車>大众汽车|福斯汽車集團>大众汽车集团|福斯集團>大众集团|私隱權>隐私权|程序導向>面向过程|程序式程式設計>过程式编程|程式>程序|程式庫>程序库|程式碼>代码|程式設計>编程|程式設計師>程序员|程式語言>编程语言|稽核>审核|穀氨醯胺>谷氨酰胺|穀胺酸>谷氨酸|穆索斯基>穆索尔斯基|積體電路>集成电路|空氣清淨機>空气净化器|空間多工>空分复用|突尼西亞>突尼斯|筆記型電腦>笔记本电脑|簡報>演示文稿|簡訊>短信|簽帳金融卡>借记卡|米克·尼高斯>迈克·尼科尔斯|米歇爾·哈札納維西斯>米歇尔·阿扎纳维西于斯|米路·吉遜>梅尔·吉布森|米高·哈薩拿維斯>米歇尔·阿扎纳维西于斯|米高·德格拉斯>迈克尔·道格拉斯|精胺酸>精氨酸|約瑟·曼基威士>约瑟夫·曼凯维奇|約瑟夫·孟威茲>约瑟夫·曼凯维奇|紅血球>红细胞|紐澤西>新泽西|紐澤西州>新泽西州|紐西蘭>新西兰|索羅門群島>所罗门群岛|索馬利亞>索马里|終端使用者>最终用户|組合語言>汇编语言|組胺酸>组氨酸|組譯>汇编|組譯器>汇编器|結束通話>挂断|絲胺酸>丝氨酸|經前症候群>经前期综合征|維吉尼亞>弗吉尼亚|維吉尼亞州>弗吉尼亚州|維德角>佛得角|維珍尼亞>弗吉尼亚|維珍尼亞州>弗吉尼亚州|網咖>网吧|網絡卡>网卡|網路>网络|網路上的芳鄰>网上邻居|網路社群>网络社区|網際網路>互联网|線上>在线|線上社群>在线社区|編寫程式>编写程序|縮圖>缩略图|縮排>缩进|繫結>绑定|纈胺酸>缬氨酸|羅勃·辛密克斯>罗伯特·泽米吉斯|羅德島>罗得岛|羅德島州>罗得岛州|羅拔·淮斯>罗伯特·怀斯|羅拔·湛米基斯>罗伯特·泽米吉斯|羅拔·烈福>罗伯特·雷德福|美屬維京群島>美属维尔京群岛|義大利>意大利|老年失智症>老年痴呆症|聖克里斯多福及尼維斯>圣基茨和尼维斯|聖文森及格瑞那丁>圣文森特和格林纳丁斯|聖露西亞>圣卢西亚|聖馬利諾>圣马力诺|聯結器>连接器|聯絡>联系|肯亞>肯尼亚|背景處理程序>后台进程|胰臟>胰腺|胱胺酸>胱氨酸|胺基酸>氨基酸|脯胺酸>脯氨酸|腎病症候群>肾病综合征|腕隧道症候群>腕管综合征|腦梗塞>脑梗死|腳踏車>自行车|自動旋轉螢幕>自动转屏|自閉症>孤独症|興德密特>欣德米特|色胺酸>色氨酸|艾克森美孚>埃克森美孚|艾力謝路·高沙里斯·依拿力圖>亚历杭德罗·冈萨雷斯·伊纳里图|艾爾加>埃尔加|艾瑪·湯瑪斯>艾玛·托马斯|苯丙胺酸>苯丙氨酸|茅利塔尼亞>毛里塔尼亚|荀白克>勋伯格|莫三比克>莫桑比克|莫札特>莫扎特|華倫·比提>沃伦·比蒂|華格納>瓦格纳|華爾頓>沃尔顿|萊許>赖希|萊雅>欧莱雅|萊雅集團>欧莱雅集团|萬用字元>通配符|萬那杜>瓦努阿图|葉門>也门|葛令卡>格林卡|葛利格>格里格|葛拉斯>格拉斯|葛摩>科摩罗|蒲隆地>布隆迪|蓋亞那>圭亚那|蓋希文>格什温|蕭士塔高維契>肖斯塔科维奇|蕭邦>肖邦|薛尼·波拉克>西德尼·波拉克|薩拉沙泰>萨拉萨蒂|薩提>萨蒂|藍色畫面>蓝屏|蘇利南>苏里南|蘇胺酸>苏氨酸|虛擬函式>虚函数|虛擬機器>虚拟机|虛擬碼>伪代码|螢幕>屏幕|血紅素>血红蛋白|行內函數>内联函数|行動式>便携式|行動數據>移动数据|行動硬碟>移动硬盘|行動網路>移动网络|行動通訊>移动通信|行動電話>移动电话|行程管理>进程管理|行程間通訊>进程间通信|衣索比亞>埃塞俄比亚|表示式>表达式|裝置>设备|複製>拷贝|西元>公元|西恩·貝克>肖恩·贝克|西維吉尼亞>西弗吉尼亚|西維吉尼亞州>西弗吉尼亚州|西維珍尼亞>西弗吉尼亚|西維珍尼亞州>西弗吉尼亚州|西貝流士>西贝柳斯|視窗>窗口|視覺化>可视化|視訊>视频|視訊會議>视频会议|視訊記憶體>显存|視訊通話>视频通话|解析度>分辨率|解構函式>析构函数|解構子>析构函数|解除安裝>卸载|觸控>触摸|觸控式螢幕>触摸屏|計程車>出租车|訊息>消息|訊號>信号|訊雜比>信噪比|記憶體>内存|記憶體模組>内存条|設定>设置|許可權>权限|詹姆斯·卡麥隆>詹姆斯·卡梅隆|調變>调制|諾魯>瑙鲁|識別符號>标识符|變數>变量|象牙海岸>科特迪瓦|貝南>贝宁|貝里尼>贝利尼|貝里斯>伯利兹|貼上>粘贴|資料>数据|資料來源>数据源|資料倉儲>数据仓库|資料包>数据报|資料夾>文件夹|資料庫>数据库|資料探勘>数据挖掘|資訊>信息|資訊安全>信息安全|資訊理論>信息论|資訊科技>信息技术|資訊長>首席信息官|賓·艾佛力>本·阿弗莱克|賓士>奔驰|賓夕凡尼亞>宾夕法尼亚|賓夕凡尼亞州>宾夕法尼亚州|賴比瑞亞>利比里亚|賴索托>莱索托|超程式設計>元编程|超音波>超声波|路蘭>诺兰|跳脫字元>转义字符|軟碟機>软驱|軟體>软件|軟體動物>软体动物|載入>加载|載入程式>引导程序|輝達>英伟达|辛·貝克>肖恩·贝克|辛巴威>津巴布韦|迦納>加纳|迴圈>循环|通訊>通信|通話卡>通讯卡|通話記錄>联系历史|速食麵>方便面|連結>链接|連結串列>链表|連線>连接|進位制>进制|進階>高级|進階搜尋>高级搜索|進階設定>高级设置|進階選項>高级选项|運算元>操作数|運算子>操作符|運算式>表达式|過動症>多动症|過載>重载|遞迴>递归|遠端>远程|遮蔽>屏蔽|選單>菜单|邏輯閘>逻辑门|那杜>温纳图万|部落格>博客|都會網路>城域网|酪胺酸>酪氨酸|醯>酰|釋出>发布|重新命名>重命名|重新整理>刷新|重灌>重装|金氧半導體>金属氧化物半导体|金鑰>密钥|鈽>钚|鉲>锎|鋂>镅|錄影>录像|鎝>锝|鎦>镥|鑀>锿|開啟>打开|開源社群>开源社区|閘流體>晶闸管|閘道器>网关|閘電路>门电路|關聯式資料庫>关系数据库|防寫>写保护|防毒>杀毒|阻斷劑>阻滞剂|阿利安卓·崗札雷·伊納利圖>亚历杭德罗·冈萨雷斯·伊纳里图|阿拉伯聯合大公國>阿拉伯联合酋长国|阿斯匹靈>阿司匹林|阿斯特捷利康>阿斯利康|阿斯特捷利康公司>阿斯利康公司|阿茲海默氏症>阿尔茨海默氏症|阿茲海默症>阿尔茨海默症|陣列>数组|除錯>调试|隨身碟>U盘|雜湊>哈希|離線>脱机|離胺酸>赖氨酸|雲端儲存>云存储|雲端計算>云计算|雷射>激光|雷諾氏症候群>雷诺综合征|電晶體>晶体管|電腦保安>计算机安全|電腦斷層>计算机断层|電腦科學>计算机科学|電腦程式>计算机程序|霍洛維茲>霍洛维茨|非同步>异步|韋本>韦伯恩|韋瓦第>维瓦尔第|韌體>固件|韓德爾>亨德尔|音效卡>声卡|音訊>音频|頁尾>页脚|頁首>页眉|預設值>默认值|頻寬>带宽|類别範本>类模板|類比>模拟|類比電子>模拟电子|類比電路>模拟电路|顧爾德>古尔德|顯示卡>显卡|飛航模式>飞行模式|馬丁·史柯西斯>马丁·斯科塞斯|馬凡氏症>马方综合征|馬凡氏症候群>马方综合征|馬利共和國>马里共和国|馬利蘭>马里兰|馬利蘭州>马里兰州|馬爾地夫>马尔代夫|馬田·史高西斯>马丁·斯科塞斯|駭客>黑客|驅動程式>驱动程序|高安兄弟>科恩兄弟|高效能運算>高性能计算|高畫質>高清|高空彈跳>蹦极|高階>高级|高階語言>高级语言|麥克·尼可斯>迈克·尼科尔斯|麥克·道格拉斯>迈克尔·道格拉斯|麩胺酸>谷氨酸|麩醯胺酸>谷氨酰胺|麻薩諸塞>马萨诸塞|麻薩諸塞州>马萨诸塞州|黃體素>孕酮|點選>点击|點陣圖>位图",
    _REG_CT: "牠妳砲",
    _REG_CS: "它你炮",

    _config: {
      mode: 'mainland',     // 'mainland' (characters + phrases + TW/HK terms) | 'chars' (characters + phrase disambiguation only)
      smartDetect: true,    // Auto-detect Traditional pages/blocks; skip pure Simplified pages
      convertQuotes: true,  // Convert 「」/『』 to “”/‘’ (skips Japanese kana blocks)
      watchDynamic: true    // Observe DOM mutations (PageStream, SPAs, infinite scroll)
    },

    SKIP_TAGS: new Set([
      'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION',
      'CODE', 'PRE', 'KBD', 'SAMP', 'VAR', 'SVG', 'MATH', 'CANVAS', 'IFRAME', 'OBJECT',
      'EMBED', 'HEAD', 'META', 'LINK', 'BESING-HOST', 'BESING-LOG-VIEWER'
    ]),

    _CJK_OR_QUOTE_RE: /[\u3400-\u9FFF\uF900-\uFAFF\u300C-\u300F\uFE41-\uFE44]|[\uD840-\uD8BF][\uDC00-\uDFFF]/,
    _COMPAT_RE: /[\uF900-\uFAFF]/,
    _KANA_RE: /[\u3040-\u309F\u30A0-\u30FF]/,
    _QUOTE_RE: /[「」『』﹁﹂﹃﹄]/,

    // Runtime state (engine tables are lazily materialized only on first CJK conversion)
    _engineReady: false,
    _charMapBase: null,
    _charMapFull: null,
    _phraseIdxBase: null,
    _phraseIdxFull: null,
    _strictTrad: null,
    _strictSimp: null,

    _active: false,
    _paused: false,
    _isWriting: false,
    _pageIsTrad: false,
    _pageState: 'idle', // 'idle' | 'trad' | 'mixed' | 'simp' | 'non-cjk' | 'forced'
    _convertedNodes: 0,
    _convertedChars: 0,
    _scanGen: 0,
    _origTextMap: null,
    _origTitle: null,
    _lastTitleOut: null,

    _bodyObserver: null,
    _titleObserver: null,
    _pendingRoots: null,
    _flushTimer: null,
    _domReadyHandler: null,
    _loadHandler: null,

    _ensureEngine() {
      if (this._engineReady) return;

      const baseChars = new Map();
      const bmpT = this._BMP_T;
      const bmpS = this._BMP_S;
      for (let i = 0; i < bmpT.length; i++) {
        baseChars.set(bmpT[i], bmpS[i]);
      }

      const extT = Array.from(this._EXT_T);
      const extS = Array.from(this._EXT_S);
      for (let i = 0; i < extT.length; i++) {
        baseChars.set(extT[i], extS[i]);
      }

      const fullChars = new Map(baseChars);
      const regCT = this._REG_CT;
      const regCS = this._REG_CS;
      for (let i = 0; i < regCT.length; i++) {
        fullChars.set(regCT[i], regCS[i]);
      }

      const sharedT = new Set(Array.from(this._SHARED_T));
      const sharedS = new Set(Array.from(this._SHARED_S));
      const strictTrad = new Set();
      const strictSimp = new Set();

      for (let i = 0; i < bmpT.length; i++) {
        const t = bmpT[i];
        const s = bmpS[i];
        if (!sharedT.has(t)) strictTrad.add(t);
        if (!sharedS.has(s)) strictSimp.add(s);
      }
      for (let i = 0; i < regCT.length; i++) {
        strictTrad.add(regCT[i]);
      }

      const parsePhrases = (encoded, targetMap) => {
        if (!encoded) return;
        const parts = encoded.split('|');
        for (let i = 0; i < parts.length; i++) {
          const item = parts[i];
          if (!item) continue;
          const sep = item.indexOf('>');
          if (sep === -1) {
            targetMap.set(item, item);
          } else {
            targetMap.set(item.slice(0, sep), item.slice(sep + 1));
          }
        }
      };

      const buildIndex = (phraseMap) => {
        const idx = new Map();
        phraseMap.forEach((val, key) => {
          const first = key[0];
          let bucket = idx.get(first);
          if (!bucket) {
            bucket = [];
            idx.set(first, bucket);
          }
          bucket.push([key, val]);
        });
        idx.forEach((bucket) => {
          if (bucket.length > 1) {
            bucket.sort((a, b) => b[0].length - a[0].length);
          }
        });
        return idx;
      };

      const basePhraseMap = new Map();
      parsePhrases(this._BASE_P, basePhraseMap);

      const fullPhraseMap = new Map(basePhraseMap);
      parsePhrases(this._REG_P, fullPhraseMap);

      this._charMapBase = baseChars;
      this._charMapFull = fullChars;
      this._phraseIdxBase = buildIndex(basePhraseMap);
      this._phraseIdxFull = buildIndex(fullPhraseMap);
      this._strictTrad = strictTrad;
      this._strictSimp = strictSimp;
      this._engineReady = true;
    },

    _countScriptChars(text, maxInspect = 1200) {
      if (!text || !this._CJK_OR_QUOTE_RE.test(text)) return { trad: 0, simp: 0 };
      this._ensureEngine();
      let trad = 0;
      let simp = 0;
      const limit = Math.min(text.length, maxInspect);
      for (let i = 0; i < limit; i++) {
        const ch = text[i];
        if (this._strictTrad.has(ch)) trad++;
        else if (this._strictSimp.has(ch)) simp++;
      }
      return { trad, simp };
    },

    _convertQuotesText(text) {
      if (!this._QUOTE_RE.test(text) || this._KANA_RE.test(text)) return text;
      return text
        .replace(/[「﹁]/g, '“')
        .replace(/[」﹂]/g, '”')
        .replace(/[『﹃]/g, '‘')
        .replace(/[』﹄]/g, '’');
    },

    convertText(text, opts) {
      if (!text || typeof text !== 'string') return text;
      if (!this._CJK_OR_QUOTE_RE.test(text)) return text;
      this._ensureEngine();

      const cfg = opts ? { ...this._config, ...opts } : this._config;
      const useRegional = cfg.mode !== 'chars';
      const charMap = useRegional ? this._charMapFull : this._charMapBase;
      const phraseIdx = useRegional ? this._phraseIdxFull : this._phraseIdxBase;

      let src = this._COMPAT_RE.test(text) ? text.normalize('NFC') : text;
      const len = src.length;
      let out = '';
      let lastCopied = 0;
      let i = 0;

      while (i < len) {
        const code = src.charCodeAt(i);
        // Handle non-BMP surrogate pairs
        if (code >= 0xD800 && code <= 0xDBFF && i + 1 < len) {
          const next = src.charCodeAt(i + 1);
          if (next >= 0xDC00 && next <= 0xDFFF) {
            const pair = src.slice(i, i + 2);
            const mappedPair = charMap.get(pair);
            if (mappedPair !== undefined && mappedPair !== pair) {
              if (i > lastCopied) out += src.slice(lastCopied, i);
              out += mappedPair;
              lastCopied = i + 2;
            }
            i += 2;
            continue;
          }
        }

        const ch = src[i];
        const bucket = phraseIdx.get(ch);
        let matched = false;
        if (bucket) {
          for (let b = 0; b < bucket.length; b++) {
            const pat = bucket[b][0];
            if (src.startsWith(pat, i)) {
              const rep = bucket[b][1];
              if (rep !== pat) {
                if (i > lastCopied) out += src.slice(lastCopied, i);
                out += rep;
                lastCopied = i + pat.length;
              }
              i += pat.length;
              matched = true;
              break;
            }
          }
        }
        if (matched) continue;

        const mapped = charMap.get(ch);
        if (mapped !== undefined && mapped !== ch) {
          if (i > lastCopied) out += src.slice(lastCopied, i);
          out += mapped;
          lastCopied = i + 1;
        }
        i++;
      }

      if (lastCopied === 0) {
        out = src;
      } else if (lastCopied < len) {
        out += src.slice(lastCopied);
      }

      if (cfg.convertQuotes) {
        out = this._convertQuotesText(out);
      }
      return out;
    },

    _isBesingNode(el) {
      if (!el || el.nodeType !== 1) return false;
      const tag = el.tagName;
      if (tag === 'BESING-HOST' || tag === 'BESING-LOG-VIEWER') return true;
      const id = el.id || '';
      if (id === '__besing_root__' || id === 'besing-zapper-hud' || id === 'pagestream-status-toast') return true;
      if (el.closest && el.closest('besing-host, besing-log-viewer, #__besing_root__, #besing-zapper-hud')) return true;
      return false;
    },

    _shouldSkipElement(el) {
      if (!el || el.nodeType !== 1) return true;
      if (this.SKIP_TAGS.has(el.tagName)) return true;
      if (el.isContentEditable) return true;
      if (this._isBesingNode(el)) return true;
      return false;
    },

    _shouldSkipTextNode(textNode) {
      if (!textNode || textNode.nodeType !== 3) return true;
      let p = textNode.parentElement;
      if (!p) return true;
      while (p && p !== document.documentElement) {
        if (this.SKIP_TAGS.has(p.tagName) || p.isContentEditable || this._isBesingNode(p)) {
          return true;
        }
        p = p.parentElement;
      }
      return false;
    },

    _detectPageScript(root) {
      if (!this._config.smartDetect) {
        this._pageIsTrad = true;
        this._pageState = 'forced';
        return true;
      }

      const lang = String((document.documentElement && document.documentElement.lang) || '').trim().toLowerCase();
      if (/^zh[-_](hant|tw|hk|mo)\b/.test(lang)) {
        this._pageIsTrad = true;
        this._pageState = 'trad';
        return true;
      }
      const isDeclaredSimp = /^zh[-_](hans|cn|sg)\b/.test(lang);

      let trad = 0;
      let simp = 0;
      const titleCounts = this._countScriptChars(this._origTitle !== null ? this._origTitle : (document.title || ''), 400);
      trad += titleCounts.trad;
      simp += titleCounts.simp;

      const scanRoot = root || document.body;
      if (scanRoot) {
        const walker = document.createTreeWalker(scanRoot, NodeFilter.SHOW_TEXT, {
          acceptNode: (node) => {
            if (!node.nodeValue || node.nodeValue.trim().length === 0) return NodeFilter.FILTER_REJECT;
            if (this._shouldSkipTextNode(node)) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          }
        });
        let sampledChars = 0;
        let n = walker.nextNode();
        while (n && sampledChars < 6000) {
          const rec = this._origTextMap && this._origTextMap.get(n);
          const text = (rec && n.nodeValue === rec.lastOut) ? rec.orig : n.nodeValue;
          if (this._CJK_OR_QUOTE_RE.test(text)) {
            const c = this._countScriptChars(text, 800);
            trad += c.trad;
            simp += c.simp;
            sampledChars += Math.min(text.length, 800);
          }
          n = walker.nextNode();
        }
      }

      if (trad === 0 && simp === 0) {
        this._pageIsTrad = false;
        this._pageState = 'non-cjk';
        return false;
      }

      const pageThreshold = isDeclaredSimp ? 0.65 : 0.50;
      if (trad >= 1 && (simp === 0 || (trad / (trad + simp)) >= pageThreshold)) {
        this._pageIsTrad = true;
        this._pageState = 'trad';
        return true;
      }

      this._pageIsTrad = false;
      this._pageState = trad > 0 ? 'mixed' : 'simp';
      return false;
    },

    _shouldConvertText(text) {
      if (!text || !this._CJK_OR_QUOTE_RE.test(text)) return false;
      if (!this._config.smartDetect || this._pageIsTrad) return true;
      const c = this._countScriptChars(text, 1200);
      return c.trad >= 1 && (c.simp === 0 || c.trad >= c.simp);
    },

    _countDiffChars(a, b) {
      const len = Math.min(a.length, b.length);
      let diff = Math.abs(a.length - b.length);
      for (let i = 0; i < len; i++) {
        if (a[i] !== b[i]) diff++;
      }
      return diff;
    },

    _processTextNode(node) {
      if (!node || node.nodeType !== 3) return false;
      const current = node.nodeValue;
      if (!current || !this._CJK_OR_QUOTE_RE.test(current)) return false;

      if (!this._origTextMap) this._origTextMap = new WeakMap();
      const existing = this._origTextMap.get(node);
      // Determine authoritative source text (if page mutated the node, adopt the new source)
      const source = (existing && current === existing.lastOut) ? existing.orig : current;

      if (!this._shouldConvertText(source)) {
        // If previously converted under different settings, restore original
        if (existing && current === existing.lastOut && current !== existing.orig) {
          this._isWriting = true;
          try {
            node.nodeValue = existing.orig;
          } finally {
            this._isWriting = false;
          }
          if (existing.gen === this._scanGen) {
            this._convertedNodes = Math.max(0, this._convertedNodes - 1);
            this._convertedChars = Math.max(0, this._convertedChars - (existing.charDiff || 0));
          }
          this._origTextMap.delete(node);
        }
        return false;
      }

      const converted = this.convertText(source);
      if (converted === source) {
        if (existing && current === existing.lastOut && current !== source) {
          this._isWriting = true;
          try {
            node.nodeValue = source;
          } finally {
            this._isWriting = false;
          }
          if (existing.gen === this._scanGen) {
            this._convertedNodes = Math.max(0, this._convertedNodes - 1);
            this._convertedChars = Math.max(0, this._convertedChars - (existing.charDiff || 0));
          }
          this._origTextMap.delete(node);
        }
        return false;
      }

      if (current !== converted) {
        this._isWriting = true;
        try {
          node.nodeValue = converted;
        } finally {
          this._isWriting = false;
        }
      }

      const countedThisGen = Boolean(existing && existing.gen === this._scanGen);
      const charDiff = this._countDiffChars(source, converted);
      this._origTextMap.set(node, { orig: source, lastOut: converted, charDiff, gen: this._scanGen });
      if (!countedThisGen) {
        this._convertedNodes++;
        this._convertedChars += charDiff;
      } else if (existing.charDiff !== charDiff) {
        this._convertedChars += (charDiff - (existing.charDiff || 0));
      }
      return true;
    },

    _convertTitle() {
      const curTitle = document.title;
      if (!curTitle) return;
      const source = (this._origTitle !== null && curTitle === this._lastTitleOut) ? this._origTitle : curTitle;
      if (!this._shouldConvertText(source)) {
        if (this._origTitle !== null && curTitle === this._lastTitleOut && curTitle !== this._origTitle) {
          this._isWriting = true;
          try { document.title = this._origTitle; } finally { this._isWriting = false; }
          this._origTitle = null;
          this._lastTitleOut = null;
        }
        return;
      }
      const converted = this.convertText(source);
      if (converted !== source) {
        this._origTitle = source;
        this._lastTitleOut = converted;
        if (curTitle !== converted) {
          this._isWriting = true;
          try { document.title = converted; } finally { this._isWriting = false; }
        }
      }
    },

    _restoreTitle() {
      if (this._origTitle !== null && document.title === this._lastTitleOut) {
        this._isWriting = true;
        try { document.title = this._origTitle; } finally { this._isWriting = false; }
      }
      this._origTitle = null;
      this._lastTitleOut = null;
    },

    _convertRoot(root) {
      if (!root) return 0;
      if (root.nodeType === 3) {
        if (this._shouldSkipTextNode(root)) return 0;
        return this._processTextNode(root) ? 1 : 0;
      }
      if (root.nodeType !== 1 && root.nodeType !== 11) return 0;
      if (root.nodeType === 1 && this._shouldSkipElement(root)) return 0;

      let changed = 0;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => {
          if (!node.nodeValue || !this._CJK_OR_QUOTE_RE.test(node.nodeValue)) return NodeFilter.FILTER_REJECT;
          if (this._shouldSkipTextNode(node)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      const nodes = [];
      let n = walker.nextNode();
      while (n) {
        nodes.push(n);
        n = walker.nextNode();
      }

      for (let i = 0; i < nodes.length; i++) {
        if (this._processTextNode(nodes[i])) changed++;
      }
      return changed;
    },

    _restoreAll() {
      this._restoreTitle();
      if (document.body && this._origTextMap) {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n = walker.nextNode();
        this._isWriting = true;
        try {
          while (n) {
            const rec = this._origTextMap.get(n);
            if (rec && n.nodeValue === rec.lastOut) {
              n.nodeValue = rec.orig;
            }
            if (rec) this._origTextMap.delete(n);
            n = walker.nextNode();
          }
        } finally {
          this._isWriting = false;
        }
      }
      this._convertedNodes = 0;
      this._convertedChars = 0;
    },

    _emitActivity(count) {
      if (!count || count <= 0) return;
      try {
        window.dispatchEvent(new CustomEvent('besing:tool-activity', {
          detail: { id: this.id, count, flash: false }
        }));
      } catch (e) {}
    },

    _flushPending() {
      this._flushTimer = null;
      if (!this._active || this._paused || !this._pendingRoots || this._pendingRoots.size === 0) return;

      const roots = Array.from(this._pendingRoots);
      this._pendingRoots.clear();

      // If page was previously non-Traditional (e.g. SPA empty shell before hydration),
      // re-evaluate when substantial new content arrives.
      if (this._config.smartDetect && !this._pageIsTrad) {
        for (let i = 0; i < roots.length; i++) {
          const r = roots[i];
          if (r && r.isConnected && r.nodeType === 1) {
            const txt = r.textContent || '';
            if (txt.length >= 20 && this._CJK_OR_QUOTE_RE.test(txt)) {
              const c = this._countScriptChars(txt, 1500);
              if (c.trad >= 3 && (c.simp === 0 || (c.trad / (c.trad + c.simp)) >= 0.50)) {
                this._detectPageScript(document.body);
                if (this._pageIsTrad) {
                  this._convertTitle();
                  const total = this._convertRoot(document.body);
                  this._emitActivity(total);
                  return;
                }
              }
            }
          }
        }
      }

      let changed = 0;
      for (let i = 0; i < roots.length; i++) {
        const r = roots[i];
        if (!r || !r.isConnected) continue;
        changed += this._convertRoot(r);
      }
      this._emitActivity(changed);
    },

    _schedulePending(node) {
      if (!node || !this._active || this._paused) return;
      if (!this._pendingRoots) this._pendingRoots = new Set();
      this._pendingRoots.add(node);
      if (!this._flushTimer) {
        this._flushTimer = setTimeout(() => this._flushPending(), 120);
      }
    },

    _startObservers() {
      this._stopObservers();
      if (!this._config.watchDynamic) return;

      if (document.body) {
        this._bodyObserver = new MutationObserver((mutations) => {
          if (this._isWriting || !this._active || this._paused) return;
          for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            if (m.type === 'characterData') {
              const t = m.target;
              if (t && t.nodeType === 3) {
                const rec = this._origTextMap && this._origTextMap.get(t);
                if (rec && t.nodeValue === rec.lastOut) continue;
                if (t.nodeValue && this._CJK_OR_QUOTE_RE.test(t.nodeValue) && !this._shouldSkipTextNode(t)) {
                  this._schedulePending(t);
                }
              }
            } else if (m.type === 'childList' && m.addedNodes && m.addedNodes.length) {
              for (let j = 0; j < m.addedNodes.length; j++) {
                const added = m.addedNodes[j];
                if (!added) continue;
                if (added.nodeType === 1) {
                  if (!this._shouldSkipElement(added)) this._schedulePending(added);
                } else if (added.nodeType === 3) {
                  if (added.nodeValue && this._CJK_OR_QUOTE_RE.test(added.nodeValue) && !this._shouldSkipTextNode(added)) {
                    this._schedulePending(added);
                  }
                }
              }
            }
          }
        });
        this._bodyObserver.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true
        });
      }

      const titleEl = document.querySelector('title');
      if (titleEl) {
        this._titleObserver = new MutationObserver(() => {
          if (this._isWriting || !this._active || this._paused) return;
          this._convertTitle();
        });
        this._titleObserver.observe(titleEl, { childList: true, characterData: true, subtree: true });
      }
    },

    _stopObservers() {
      if (this._bodyObserver) {
        this._bodyObserver.disconnect();
        this._bodyObserver = null;
      }
      if (this._titleObserver) {
        this._titleObserver.disconnect();
        this._titleObserver = null;
      }
      if (this._flushTimer) {
        clearTimeout(this._flushTimer);
        this._flushTimer = null;
      }
      if (this._pendingRoots) {
        this._pendingRoots.clear();
      }
    },

    _runInitialScan() {
      if (!this._active || this._paused) return;
      this._scanGen++;
      this._convertedNodes = 0;
      this._convertedChars = 0;
      this._detectPageScript(document.body);
      this._convertTitle();
      const changed = document.body ? this._convertRoot(document.body) : 0;
      this._startObservers();
      this._emitActivity(changed);
    },

    rescan() {
      if (!this._active) return;
      this._paused = false;
      this._scanGen++;
      this._convertedNodes = 0;
      this._convertedChars = 0;
      this._detectPageScript(document.body);
      this._convertTitle();
      const changed = document.body ? this._convertRoot(document.body) : 0;
      this._startObservers();
      this._emitActivity(changed);
    },

    setPaused(paused) {
      const next = Boolean(paused);
      if (next === this._paused) return;
      this._paused = next;
      if (next) {
        this._stopObservers();
        this._restoreAll();
      } else if (this._active) {
        this.rescan();
      }
    },

    getStats() {
      return {
        active: this._active,
        paused: this._paused,
        pageState: this._pageState,
        pageIsTrad: this._pageIsTrad,
        convertedNodes: this._convertedNodes,
        convertedChars: this._convertedChars,
        mode: this._config.mode
      };
    },

    getSummaryStat() {
      if (!this._active) return '';
      if (this._paused) return 'original';
      if (this._convertedNodes > 0) return `${this._convertedNodes} converted`;
      if (this._pageState === 'simp') return 'skipped (simp)';
      if (this._pageState === 'non-cjk') return 'no CJK';
      return '0 converted';
    },

    debugStatus() {
      return `t2s=${this._config.mode}(n=${this._convertedNodes},c=${this._convertedChars},p=${this._pageState}${this._paused ? ',paused' : ''})`;
    },

    init(cfg) {
      this.destroy();
      if (cfg && typeof cfg === 'object') {
        this._config = { ...this._config, ...cfg };
      }
      this._active = true;
      this._paused = false;
      this._origTextMap = new WeakMap();
      this._pendingRoots = new Set();

      if (document.readyState === 'loading') {
        this._domReadyHandler = () => {
          this._domReadyHandler = null;
          this._runInitialScan();
        };
        document.addEventListener('DOMContentLoaded', this._domReadyHandler, { once: true });
      } else {
        this._runInitialScan();
      }

      if (document.readyState !== 'complete') {
        this._loadHandler = () => {
          this._loadHandler = null;
          if (this._active && !this._paused && this._convertedNodes === 0) {
            this._runInitialScan();
          }
        };
        window.addEventListener('load', this._loadHandler, { once: true });
      }
    },

    onConfigChange(cfg) {
      if (cfg && typeof cfg === 'object') {
        this._config = { ...this._config, ...cfg };
      }
      if (!this._active) return;
      if (this._paused) return;
      this.rescan();
    },

    destroy() {
      this._active = false;
      this._paused = false;
      if (this._domReadyHandler) {
        document.removeEventListener('DOMContentLoaded', this._domReadyHandler);
        this._domReadyHandler = null;
      }
      if (this._loadHandler) {
        window.removeEventListener('load', this._loadHandler);
        this._loadHandler = null;
      }
      this._stopObservers();
      this._restoreAll();
      this._pageIsTrad = false;
      this._pageState = 'idle';
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 8l6 6\"></path><path d=\"M4 14l6-6 2-3\"></path><path d=\"M2 5h12\"></path><path d=\"M7 2h1\"></path><path d=\"M22 22l-5-10-5 10\"></path><path d=\"M14 18h6\"></path></svg>";
      mod.author = "BESing Team";
      mod.category = "Tools";
      return mod;
    })(),

    // Module: PageStream
    (() => {
      const mod = {
    id: 'pagestream',
    name: 'PageStream',
    version: '1.5.0',
    description: 'Auto-loads next pages for continuous scrolling.',
    category: 'Productivity',

    // Runtime state
    _active: false,
    _config: {
      whenToLoad: 'bottom', // 'start', 'half point', 'bottom' (90%)
      preloadPages: 1,      // default: 1
      enableHistory: true,  // default: true
      mode: 'auto',         // 'auto', 'splice', 'click'
      customNextSelector: '',
      customPageSelector: ''
    },

    _curPageNum: 1,
    _initialUrl: '',
    _initialTitle: '',
    _currentNextUrl: null,
    _currentNextElement: null,
    _pageCache: [], // Preloaded pages [{ pageNum, url, title, contentNodes, nextUrl }]
    _pushedUrls: new Set(),
    _loadedUrls: new Set(),
    _observer: null,
    _scrollHandler: null,
    _popstateHandler: null,
    _styleEl: null,
    _isLoading: false,
    _isPreloading: false,
    _preloadTimer: null,
    _preloadPromise: null,  // in-flight background preload, awaited by the scroll trigger
    _recheckTimer: null,    // deferred scroll check after a cooldown or load
    _lastStreamTime: 0,
    _lastFetchTime: 0,
    _minStreamInterval: 2500, // Minimum 2.5s between page loads
    _minFetchInterval: 1500,  // Minimum 1.5s between network fetches
    _hasEnded: false,
    _consecutiveErrors: 0,
    _maxPagesPerSession: 50,  // Circuit breaker: max 50 streamed pages per session
    _rule: null,
    _liveMainSignature: null, // selector of page 1's content container, reused on fetched pages
    _maxContentScripts: 3,    // document.write content scripts resolved per fetched page

    // Built-in site rules (Pagetual format compatible)
    _builtinRules: [
      {
        name: 'shudugu',
        url: '^https?://(?:www\\.)?shudugu\\.org/',
        nextLink: '#next_url, .bottem2 a:last-child, .bottem1 a:last-child, a:contains("下一页"), a:contains("下一章")',
        pageElement: '#content, #txtContent, .chaptercontent, .content',
        replace: '.bottem2, .bottem1, .page_chapter',
        filter: '.ad-banner, ins, .read_ads'
      },
      {
        // Pages 2+ of each chapter write their text from /i/a.aspx with document.write.
        name: 'suduguu',
        url: '^https?://(?:www\\.|m\\.)?suduguu\\.com/\\d+/\\d+(?:-\\d+)?\\.html',
        nextLink: '.prenext a:contains("下一页"), .prenext a:contains("下一章")',
        pageElement: '.con',
        replace: '.prenext'
      },
      {
        // GB2312, declared only in <meta>. One page per chapter, so the forward link is 下一章;
        // the breadcrumb and chapter heading sit outside .read_chapterDetail and would otherwise
        // be spliced in again on every page.
        name: 'trxs',
        url: '^https?://(?:www\\.)?trxs\\.cc/[a-z]+/\\d+/\\d+\\.html',
        nextLink: '.pageNav a:contains("下一章")',
        pageElement: '.read_chapterDetail',
        replace: '.pageNav'
      },
      {
        name: 'biquge',
        url: '^https?://(?:www\\.)?(?:biquge|xbiquge|bqg)\\w*\\.',
        nextLink: '#next_url, .bottem2 a:last-child, a.next, a:contains("下一页"), a:contains("下一章")',
        pageElement: '#content, #htmlContent, .showtxt',
        replace: '.bottem2, .page_chapter'
      },
      {
        name: 'generic-novel',
        url: '^https?://.*novel.*',
        nextLink: 'a[rel="next"], a.next, .next>a, a:contains("下一章"), a:contains("下一页")',
        pageElement: '#content, .content, .read-content, #chaptercontent, article'
      },
      {
        name: 'google-search',
        url: '^https?://(?:www\\.)?google\\.[a-z.]+/search',
        nextLink: '#pnnext, a[aria-label="Next page"]',
        pageElement: '#search, #rso',
        replace: '#rcnt #navcnt'
      },
      {
        name: 'bing-search',
        url: '^https?://(?:www\\.)?bing\\.com/search',
        nextLink: 'a.sb_pagN, a[title="Next page"]',
        pageElement: '#b_results',
        replace: '.b_pag'
      },
      {
        name: 'baidu-search',
        url: '^https?://(?:www\\.)?baidu\\.com/s',
        nextLink: 'a.n:last-child, a:contains("下一页>")',
        pageElement: '#content_left',
        replace: '#page'
      }
    ],

    init(config = {}) {
      if (this._active) {
        this.destroy();
      }
      this._active = true;
      this._config = {
        whenToLoad: config.whenToLoad || 'bottom',
        preloadPages: config.preloadPages !== undefined ? Number(config.preloadPages) : 1,
        enableHistory: config.enableHistory !== false,
        mode: config.mode || 'auto',
        customNextSelector: config.customNextSelector || '',
        customPageSelector: config.customPageSelector || ''
      };

      this._curPageNum = 1;
      this._initialUrl = window.location.href;
      this._initialTitle = document.title;
      this._loadedUrls = new Set([this._initialUrl]);
      this._pushedUrls = new Set([this._initialUrl]);
      this._pageCache = [];
      this._isLoading = false;
      this._isPreloading = false;
      this._preloadTimer = null;
      this._lastStreamTime = 0;
      this._lastFetchTime = 0;
      this._hasEnded = false;
      this._consecutiveErrors = 0;
      this._domReadyHandler = null;
      this._loadRetryHandler = null;

      this._matchRule();
      this._setupScrollListener();
      this._setupHistoryObserver();

      const startDomSetup = () => {
        if (!this._active) return;
        this._initialTitle = document.title || this._initialTitle;
        this._injectStyles();
        if (!this._liveMainSignature) {
          this._liveMainSignature = this._signatureOf(this._findMainContentElement(document));
        }
        this._setupNextLink();
        this._resumeStreamedPages();

        if (this._config.preloadPages > 0 && this._currentNextUrl) {
          this._schedulePreload(2500);
        }
        this._scheduleRecheck(1000);
      };

      // In Stay / Safari / userscript document-start, init() runs before DOMContentLoaded while
      // document.body is still empty. Defer DOM detection until the page has parsed so next links
      // and main content containers actually exist.
      if (document.readyState === 'loading') {
        this._domReadyHandler = () => {
          this._domReadyHandler = null;
          startDomSetup();
        };
        document.addEventListener('DOMContentLoaded', this._domReadyHandler, { once: true });
      } else {
        startDomSetup();
      }

      // Secondary retry after window load in case dynamic pagination links render late.
      if (document.readyState !== 'complete') {
        this._loadRetryHandler = () => {
          this._loadRetryHandler = null;
          if (!this._active || this._curPageNum > 1) return;
          if (!this._liveMainSignature) {
            this._liveMainSignature = this._signatureOf(this._findMainContentElement(document));
          }
          if (!this._currentNextUrl && !this._currentNextElement) {
            this._hasEnded = false;
            this._setupNextLink();
            if (this._config.preloadPages > 0 && this._currentNextUrl) {
              this._schedulePreload(1500);
            }
          }
        };
        window.addEventListener('load', this._loadRetryHandler, { once: true });
      }

      console.log(`[PageStream] Initialized (When: ${this._config.whenToLoad}, Preload: ${this._config.preloadPages}, History: ${this._config.enableHistory})`);
    },

    debugStatus() {
      const ruleName = this._rule ? this._rule.name : 'auto';
      const hasNext = Boolean(this._currentNextUrl || this._currentNextElement);
      return `ps=${ruleName}(next=${hasNext ? 'yes' : 'no'},p=${this._curPageNum}${this._hasEnded ? ',end' : ''})`;
    },

    destroy() {
      if (!this._active) return;
      this._active = false;

      if (this._domReadyHandler) {
        document.removeEventListener('DOMContentLoaded', this._domReadyHandler);
        this._domReadyHandler = null;
      }
      if (this._loadRetryHandler) {
        window.removeEventListener('load', this._loadRetryHandler);
        this._loadRetryHandler = null;
      }

      if (this._preloadTimer) {
        clearTimeout(this._preloadTimer);
        this._preloadTimer = null;
      }
      if (this._recheckTimer) {
        clearTimeout(this._recheckTimer);
        this._recheckTimer = null;
      }
      if (this._scrollHandler) {
        window.removeEventListener('scroll', this._scrollHandler);
        this._scrollHandler = null;
      }
      if (this._popstateHandler) {
        window.removeEventListener('popstate', this._popstateHandler);
        this._popstateHandler = null;
      }
      if (this._observer) {
        this._observer.disconnect();
        this._observer = null;
      }
      // Pages already streamed stay on screen, together with their dividers, styles and the footer
      // navigation (which points at the newest page), so turning PageStream off only stops further
      // loading and the reader keeps their place.
      const toast = document.getElementById('pagestream-status-toast');
      if (toast) toast.remove();

      this._pageCache = [];
      this._preloadPromise = null;
      this._loadedUrls.clear();
      this._pushedUrls.clear();
      console.log('[PageStream] Destroyed (streamed pages kept)');
    },

    // Picks up pages streamed before PageStream was turned off, so turning it back on continues
    // after the newest one instead of streaming page 2 again.
    _resumeStreamedPages() {
      const blocks = document.querySelectorAll('.pagestream-streamed-block');
      if (!blocks.length) return;
      blocks.forEach(b => {
        const u = b.getAttribute('data-pagestream-url');
        if (u) {
          this._loadedUrls.add(u);
          this._pushedUrls.add(u);
        }
        const n = parseInt(b.getAttribute('data-pagestream-page'), 10);
        if (n > this._curPageNum) this._curPageNum = n;
      });
      const last = blocks[blocks.length - 1];
      const next = last.getAttribute('data-pagestream-next') || null;
      this._currentNextUrl = next && !this._loadedUrls.has(next) && this._ruleAllows(next) ? next : null;
      this._currentNextElement = null;
      this._hasEnded = !this._currentNextUrl;
      const cont = document.getElementById('pagestream-continue');
      if (cont && this._currentNextUrl) cont.remove();
      console.log(`[PageStream] Resumed after page ${this._curPageNum}; next: ${this._currentNextUrl || 'none'}`);
    },

    onConfigChange(newConfig = {}) {
      const selectorsChanged =
        (newConfig.customNextSelector || '') !== (this._config.customNextSelector || '') ||
        (newConfig.customPageSelector || '') !== (this._config.customPageSelector || '');
      this._config = {
        ...this._config,
        ...newConfig,
        preloadPages: newConfig.preloadPages !== undefined ? Number(newConfig.preloadPages) : this._config.preloadPages,
        enableHistory: newConfig.enableHistory !== false
      };
      // Re-detect the next link only before anything was streamed; afterwards the newest page's
      // next link is already known and the live document's link would point back at page 2.
      if (selectorsChanged && this._curPageNum === 1) {
        this._setupNextLink();
      }
      if (this._config.preloadPages > 0 && this._pageCache.length === 0) {
        this._schedulePreload(2000);
      }
    },

    // 1. Rule & Selector Matching
    _matchRule() {
      const curHref = window.location.href;
      for (const rule of this._builtinRules) {
        try {
          const reg = new RegExp(rule.url, 'i');
          if (reg.test(curHref)) {
            this._rule = rule;
            console.log(`[PageStream] Matched rule: ${rule.name}`);
            return;
          }
        } catch (e) {}
      }
      this._rule = null;
    },

    _setupNextLink() {
      const doc = document;
      let nextEl = null;

      // 1. User custom selector override
      if (this._config.customNextSelector) {
        try {
          nextEl = this._queryBySelector(this._config.customNextSelector, doc);
        } catch (e) {}
      }

      // 2. Active rule nextLink
      if (!nextEl && this._rule && this._rule.nextLink) {
        nextEl = this._queryBySelector(this._rule.nextLink, doc);
      }

      // 3. Smart Heuristic Detection
      if (!nextEl) {
        nextEl = this._smartDetectNextLink(doc);
      }

      if (nextEl) {
        this._currentNextElement = nextEl;
        const href = this._extractHref(nextEl);
        this._currentNextUrl = this._ruleAllows(href) ? href : null;
      } else {
        this._currentNextElement = null;
        this._currentNextUrl = null;
      }
    },

    // With a site rule, only pages its URL pattern matches are streamed; a finished book's last
    // "next" link often leads to the table of contents instead of another chapter.
    _ruleAllows(url) {
      if (!url || !this._rule || !this._rule.url) return true;
      try {
        return new RegExp(this._rule.url, 'i').test(url);
      } catch (e) {
        return true;
      }
    },

    _extractHref(el, baseUrl = window.location.href) {
      if (!el) return null;
      let rawHref = null;
      if (el.getAttribute) {
        rawHref = el.getAttribute('href') || el.getAttribute('data-href') || el.getAttribute('data-url');
      }
      if (!rawHref && el.href) {
        rawHref = el.href;
      }
      if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) return null;
      try {
        return new URL(rawHref, baseUrl).href;
      } catch (e) {
        return null;
      }
    },

    _queryBySelector(selectorStr, root = document) {
      if (!selectorStr) return null;
      const selectors = selectorStr.split(',').map(s => s.trim()).filter(Boolean);
      for (const sel of selectors) {
        if (sel.includes(':contains(')) {
          const m = sel.match(/^(.*?):contains\(['"]?(.*?)['"]?\)$/);
          if (m) {
            const baseTag = m[1] || '*';
            const textMatch = m[2];
            const candidates = root.querySelectorAll(baseTag);
            for (const c of candidates) {
              if (c.textContent && c.textContent.trim().includes(textMatch)) {
                return c;
              }
            }
            continue;
          }
        }
        try {
          const found = root.querySelector(sel);
          if (found) return found;
        } catch (e) {}
      }
      return null;
    },

    _smartDetectNextLink(doc = document) {
      // 1. Standard HTML5 next links
      const relNext = doc.querySelector('a[rel~="next"], link[rel="next"]');
      if (relNext && relNext.href) return relNext;

      // 2. High-confidence class/ID selectors
      const standardSelectors = [
        '#next_url', 'a#next_url', '#next-url', 'a#next-url',
        'a.next', '.next>a', 'a.next_page', '#next_page', '.page-next>a',
        '#next-page', 'a#next-page', '.pagination-next>a', 'a.page-numbers.next',
        '[aria-label="Next"]', '[aria-label="Next page"]', '[aria-label$="next page"]',
        '.pagination .active + li > a', '.pagination .current + a',
        'a#pb_next', 'a#rightFix', 'a#linkNext', 'a.btn-next'
      ];
      for (const sel of standardSelectors) {
        const el = doc.querySelector(sel);
        if (el && (el.href || el.tagName.toLowerCase() === 'button')) return el;
      }

      // 3. Text content heuristic on links
      const nextTexts = [
        '下一页', '下一頁', '下一章', '下页', '后一页', '后一章',
        'next page', 'next chapter', 'next', 'next >', '›', '»'
      ];
      const links = doc.querySelectorAll('a[href], button');
      for (const a of links) {
        const txt = (a.innerText || a.textContent || '').trim().toLowerCase();
        if (!txt) continue;
        for (const target of nextTexts) {
          if (txt === target || (txt.length < 25 && txt.includes(target))) {
            return a;
          }
        }
      }

      // 4. Numeric page increment heuristic
      const numMatch = window.location.href.match(/([?&]p(?:age)?=|\/page\/|\/p\/|\bpage-)(\d+)/i);
      if (numMatch) {
        const nextNum = parseInt(numMatch[2], 10) + 1;
        const pageLink = doc.querySelector(`a[href*="page=${nextNum}"], a[href*="/page/${nextNum}"], a[href*="p=${nextNum}"]`);
        if (pageLink) return pageLink;
      }

      return null;
    },

    _findMainContentElement(doc = document) {
      // 1. Custom page selector override
      if (this._config.customPageSelector) {
        try {
          const el = this._queryBySelector(this._config.customPageSelector, doc);
          if (el) return el;
        } catch (e) {}
      }

      // 2. Active rule pageElement
      if (this._rule && this._rule.pageElement) {
        const el = this._queryBySelector(this._rule.pageElement, doc);
        if (el) return el;
      }

      // 3. On fetched pages, the same container page 1 used
      if (doc !== document && this._liveMainSignature) {
        try {
          const el = doc.querySelector(this._liveMainSignature);
          if (el) return el;
        } catch (e) {}
      }

      // 4. Common content container candidates
      const candidates = [
        '#content', '#txtContent', '#chaptercontent', '.chaptercontent',
        '.novel-content', '.read-content', '.post-content', '.entry-content',
        '.article-content', 'article', 'main', '[role="main"]',
        '#main', '.main-content', '.post', '.results', '#results'
      ];

      for (const sel of candidates) {
        const el = doc.querySelector(sel);
        if (el && el.innerText && el.innerText.trim().length > 100) {
          return el;
        }
      }

      // 5. Heuristic: Find element with highest paragraph / text density
      let bestEl = null;
      let maxScore = 0;
      const divs = doc.querySelectorAll('div, section, article, main');
      for (const d of divs) {
        // Skip nav, header, footer, sidebar, comments
        const cls = (d.className || '') + ' ' + (d.id || '');
        if (/header|footer|nav|sidebar|comment|menu|ad-|banner/i.test(cls)) continue;
        const pCount = d.querySelectorAll('p').length;
        const textLen = (d.innerText || '').length;
        const score = pCount * 150 + textLen;
        if (score > maxScore && textLen > 200) {
          maxScore = score;
          bestEl = d;
        }
      }

      return bestEl || doc.body;
    },

    // CSS selector identifying a content container (id, or tag plus classes), or null for <body>.
    _signatureOf(el) {
      if (!el || !el.tagName || el === el.ownerDocument.body || el === el.ownerDocument.documentElement) return null;
      const esc = (v) => (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(v) : String(v).replace(/[^\w-]/g, '\\$&');
      if (el.id) return `#${esc(el.id)}`;
      const classes = String(el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
      return el.tagName.toLowerCase() + classes.map(c => `.${esc(c)}`).join('');
    },

    // `fetch(...).text()` decodes as UTF-8 unless the Content-Type header names a charset. Many
    // Chinese novel sites serve GBK or Big5 and declare it only in a <meta> tag, so every
    // multi-byte character would come back as U+FFFD (a page of question marks) even though the
    // browser renders the same document correctly. These read the bytes and pick the encoding the
    // browser itself would have used.
    //
    // `fallbacks` are tried in order after the BOM, the response header and (with `sniffMeta`) the
    // document's own declaration; `utf-8` is the last resort. Returns the text and the label that
    // produced it, so a document can pass its encoding on to the scripts it loads.
    _decodeResponse(buffer, resp, { sniffMeta = false, fallbacks = [] } = {}) {
      const bytes = new Uint8Array(buffer);
      const labels = [];

      const bom = this._charsetFromBom(bytes);
      if (bom) labels.push(bom);

      let header = '';
      try {
        header = this._charsetFromContentType(resp && resp.headers && resp.headers.get('content-type'));
      } catch (e) {}
      if (header) labels.push(header);

      if (sniffMeta) {
        const meta = this._charsetFromMeta(bytes);
        if (meta) labels.push(meta);
      }

      fallbacks.forEach(label => { if (label) labels.push(label); });
      labels.push('utf-8');

      for (const label of labels) {
        try {
          // Throws RangeError for a label TextDecoder does not know; 'utf-8' always succeeds.
          return { text: new TextDecoder(label).decode(bytes), charset: label };
        } catch (e) {}
      }
      return { text: '', charset: 'utf-8' };
    },

    _charsetFromBom(bytes) {
      if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return 'utf-8';
      if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) return 'utf-16le';
      if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) return 'utf-16be';
      return '';
    },

    _charsetFromContentType(value) {
      const m = /charset\s*=\s*"?([\w.:+-]+)"?/i.exec(value || '');
      return m ? m[1].trim() : '';
    },

    // Reads <meta charset> or <meta http-equiv="Content-Type" content="...; charset=..."> out of
    // the start of the document. Decoding that prescan as windows-1252 is safe: every encoding
    // this has to recognise leaves ASCII bytes in place, so the declaration cannot be hidden by
    // reading it in the wrong encoding.
    _charsetFromMeta(bytes) {
      let head;
      try {
        head = new TextDecoder('windows-1252').decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
      } catch (e) {
        return '';
      }
      const m = /<meta[^>]*?charset\s*=\s*["']?\s*([\w.:+-]+)/i.exec(head);
      return m ? m[1].trim() : '';
    },

    // Some sites (many novel sites) write the page text from a script, e.g.
    // <div class="con"><script src="/i/a.aspx?id=1&p=2"></script></div> answering document.write("<p>...</p>").
    // Fetched pages never run scripts, so the text would be missing. This finds such scripts inside
    // content containers, reads the string literals they would write (never executing them), and
    // puts the resulting HTML in the script's place. Only same-origin scripts are fetched.
    async _resolveWrittenContent(doc, pageUrl, pageCharset) {
      const containers = [];
      const ruleEl = (this._config.customPageSelector && this._queryBySelector(this._config.customPageSelector, doc)) ||
        (this._rule && this._rule.pageElement && this._queryBySelector(this._rule.pageElement, doc));
      if (ruleEl) containers.push(ruleEl);
      const contentLike = /(^|[\s_-])(con|content|contents|chapter\w*|txt\w*|text|article|read\w*|book\w*|novel\w*|entry|post)([\s_-]|$)/i;
      const scripts = Array.from(doc.querySelectorAll('body script')).filter(sc => {
        const parent = sc.parentElement;
        if (!parent || parent === doc.body) return false;
        if (containers.some(c => c.contains(sc))) return true;
        return contentLike.test(`${parent.id || ''} ${parent.getAttribute('class') || ''}`);
      }).slice(0, this._maxContentScripts);

      let origin;
      try { origin = new URL(pageUrl).origin; } catch (e) { return 0; }
      let resolved = 0;
      for (const sc of scripts) {
        let code = '';
        const src = sc.getAttribute('src');
        if (src) {
          let abs;
          try { abs = new URL(src, pageUrl); } catch (e) { continue; }
          if (abs.origin !== origin || abs.origin !== window.location.origin) continue;
          try {
            const resp = await fetch(abs.href, { credentials: 'include' });
            if (!resp.ok) continue;
            // A script carries no <meta>, so its encoding comes from the response header, its
            // own charset attribute, or the encoding of the page that loads it.
            code = this._decodeResponse(await resp.arrayBuffer(), resp, {
              fallbacks: [sc.getAttribute('charset'), pageCharset, document.characterSet]
            }).text;
          } catch (e) {
            continue;
          }
        } else {
          code = sc.textContent || '';
        }
        if (!code || code.length > 2000000) continue;
        const html = this._extractWrittenHtml(code);
        if (!html) continue;
        const written = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
        written.querySelectorAll('script, iframe, object, embed').forEach(n => n.remove());
        const frag = doc.createDocumentFragment();
        Array.from(written.body.childNodes).forEach(n => frag.appendChild(doc.importNode(n, true)));
        sc.replaceWith(frag);
        resolved++;
      }
      return resolved;
    },

    // Concatenates the string literals passed to document.write / document.writeln in `code`.
    _extractWrittenHtml(code) {
      const calls = /document\.write(?:ln)?\(\s*(?:"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'|`((?:[^`\\$]|\\[\s\S])*)`)\s*\)/g;
      let out = '';
      let m;
      while ((m = calls.exec(code)) !== null) {
        const body = m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3]);
        out += this._decodeJsString(body);
      }
      return out;
    },

    // Decodes the escapes of a JavaScript string literal body without evaluating it.
    _decodeJsString(body) {
      const simple = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0', '\n': '', '\r': '' };
      return body.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (all, esc) => {
        if (esc[0] === 'u' && esc.length > 1) {
          const hex = esc[1] === '{' ? esc.slice(2, -1) : esc.slice(1);
          try { return String.fromCodePoint(parseInt(hex, 16)); } catch (e) { return ''; }
        }
        if (esc[0] === 'x' && esc.length === 3) return String.fromCharCode(parseInt(esc.slice(1), 16));
        return Object.prototype.hasOwnProperty.call(simple, esc) ? simple[esc] : esc;
      });
    },

    // 2. Scroll & Trigger Evaluation (Requirement 3)
    _setupScrollListener() {
      let ticking = false;
      this._scrollHandler = () => {
        if (ticking) return;
        ticking = true;
        window.requestAnimationFrame(() => {
          this._checkScrollTrigger();
          ticking = false;
        });
      };
      window.addEventListener('scroll', this._scrollHandler, { passive: true });
    },

    // Re-runs the scroll check once a cooldown or load ends. A reader who reaches the bottom during
    // the cooldown and stops scrolling fires no further scroll events, so the trigger would be lost.
    _scheduleRecheck(delay) {
      if (this._recheckTimer || !this._active || this._hasEnded) return;
      this._recheckTimer = setTimeout(() => {
        this._recheckTimer = null;
        this._checkScrollTrigger();
      }, Math.max(50, delay));
    },

    _checkScrollTrigger() {
      if (!this._active || this._hasEnded) return;
      if (this._isLoading) {
        this._scheduleRecheck(500);
        return;
      }

      // Rate limit check: do not evaluate trigger if within cooldown period
      const now = Date.now();
      const cooldownLeft = this._minStreamInterval - (now - this._lastStreamTime);
      if (cooldownLeft > 0) {
        this._scheduleRecheck(cooldownLeft + 50);
        return;
      }

      // Circuit breaker check
      if (this._curPageNum >= this._maxPagesPerSession) {
        if (!this._hasEnded) {
          console.warn(`[PageStream] Reached maximum safe page limit (${this._maxPagesPerSession}). Halting automatic streaming.`);
          this._showToast(`PageStream: Reached safety limit (${this._maxPagesPerSession} pages). Streaming paused.`);
          this._hasEnded = true;
        }
        return;
      }

      const innerHeight = window.innerHeight;
      const scrollY = window.scrollY || window.pageYOffset || document.documentElement.scrollTop;
      const thresholdMode = this._config.whenToLoad; // 'start' (15%), 'half point' (50%), 'bottom' (90%)

      let shouldTrigger = false;

      if (this._curPageNum === 1) {
        // Page 1: measure progress through the original document
        const scrollHeight = Math.max(
          document.body.scrollHeight,
          document.documentElement.scrollHeight,
          document.body.offsetHeight,
          document.documentElement.offsetHeight
        );
        const scrollBottom = scrollY + innerHeight;
        const progress = scrollHeight > 0 ? (scrollBottom / scrollHeight) : 0;

        if (thresholdMode === 'start') {
          // Trigger at 15% mark or if page is short, but require user to have actually scrolled a bit (>= 80px)
          shouldTrigger = (progress >= 0.15 && scrollY >= 80) || (scrollHeight <= innerHeight * 1.15 && scrollY >= 30);
        } else if (thresholdMode === 'half point') {
          // Trigger at 50% mark
          shouldTrigger = progress >= 0.50;
        } else {
          // 'bottom': Trigger at 90% mark
          shouldTrigger = progress >= 0.90;
        }
      } else {
        // Page N >= 2: measure progress strictly through the LATEST streamed block
        const latestBlock = document.querySelector(`.pagestream-streamed-block[data-pagestream-page="${this._curPageNum}"]`);
        if (!latestBlock) {
          // Fallback if latestBlock DOM element was removed or not found
          const scrollHeight = Math.max(
            document.body.scrollHeight,
            document.documentElement.scrollHeight
          );
          const scrollBottom = scrollY + innerHeight;
          const progress = scrollHeight > 0 ? (scrollBottom / scrollHeight) : 0;
          if (thresholdMode === 'start') {
            shouldTrigger = progress >= 0.85;
          } else if (thresholdMode === 'half point') {
            shouldTrigger = progress >= 0.90;
          } else {
            shouldTrigger = progress >= 0.95;
          }
        } else {
          const rect = latestBlock.getBoundingClientRect();
          const blockHeight = rect.height || latestBlock.offsetHeight || 1;
          // How much of the latest block has entered the viewport
          const scrolledIntoBlock = innerHeight - rect.top;

          // If the top of the block has not entered the viewport, user is still reading previous page!
          if (scrolledIntoBlock <= 0) {
            return;
          }

          const progress = scrolledIntoBlock / blockHeight;

          if (thresholdMode === 'start') {
            // Trigger when user scrolls 15% into this new block
            shouldTrigger = progress >= 0.15;
          } else if (thresholdMode === 'half point') {
            // Trigger when user scrolls 50% into this new block
            shouldTrigger = progress >= 0.50;
          } else {
            // 'bottom': Trigger when user scrolls 90% into this new block
            shouldTrigger = progress >= 0.90;
          }
        }
      }

      if (shouldTrigger) {
        this._streamNextPage();
      }
    },

    // 3. Page Streaming Execution (Fetch/Splice or Click)
    async _streamNextPage() {
      if (this._isLoading || this._hasEnded || !this._active) return;

      const now = Date.now();
      if (now - this._lastStreamTime < this._minStreamInterval) return;

      this._isLoading = true;
      this._lastStreamTime = now;

      try {
        // A background preload may be fetching this very page; wait for it instead of fetching it twice.
        if (this._preloadPromise) {
          try { await this._preloadPromise; } catch (e) {}
          if (!this._active || this._hasEnded) return;
        }

        // 1. Check if we already have preloaded page ready
        if (this._pageCache.length > 0) {
          const cached = this._pageCache.shift();
          this._insertPage(cached);
          // Preload next page politely after 3000ms delay
          this._schedulePreload(3000);
          return;
        }

        // 2. Check mode: Click vs URL Fetch
        if (this._curPageNum === 1 && !this._currentNextUrl && !this._currentNextElement) {
          if (document.readyState === 'loading') return;
          if (!this._liveMainSignature) {
            this._liveMainSignature = this._signatureOf(this._findMainContentElement(document));
          }
          this._setupNextLink();
        }
        const isClickMode = this._config.mode === 'click' ||
          (this._config.mode === 'auto' && this._isClickOnlyElement(this._currentNextElement));

        if (isClickMode && this._currentNextElement) {
          await this._executeAutoClick(this._currentNextElement);
        } else if (this._currentNextUrl) {
          await this._fetchAndSplice(this._currentNextUrl);
        } else if (document.readyState === 'complete') {
          console.log('[PageStream] No more pages detected.');
          this._hasEnded = true;
        }
      } catch (err) {
        console.error('[PageStream] Error streaming next page:', err);
      } finally {
        this._isLoading = false;
      }
    },

    _isClickOnlyElement(el) {
      if (!el) return false;
      const tag = el.tagName.toLowerCase();
      if (tag === 'button') return true;
      if (tag === 'a') {
        const href = el.getAttribute('href');
        return !href || href === '#' || href.startsWith('javascript:');
      }
      return true;
    },

    async _executeAutoClick(btn) {
      console.log('[PageStream] Automating click on next button:', btn);
      this._lastStreamTime = Date.now();
      const preCount = document.querySelectorAll('*').length;
      try {
        btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
        btn.click();
      } catch (e) {
        const evt = new MouseEvent('click', { bubbles: true, cancelable: true, view: window });
        btn.dispatchEvent(evt);
      }

      // Wait for DOM mutation or new content
      await new Promise(r => setTimeout(r, 1200));
      const postCount = document.querySelectorAll('*').length;
      if (postCount > preCount) {
        this._curPageNum++;
        this._createDivider(this._curPageNum, window.location.href, document.title || `Page ${this._curPageNum}`);
        this._setupNextLink();
      }
    },

    async _fetchAndSplice(url) {
      if (this._loadedUrls.has(url)) {
        console.log(`[PageStream] URL already loaded or cyclic: ${url}`);
        this._hasEnded = true;
        return;
      }

      console.log(`[PageStream] Fetching next page: ${url}`);
      const pageData = await this._loadRemotePage(url);
      if (!pageData) {
        this._hasEnded = true;
        this._showContinueLink(url);
        return;
      }

      this._loadedUrls.add(url);
      this._insertPage(pageData);

      // Background preload next page if configured (scheduled with a 3500ms delay to be polite to the host)
      this._schedulePreload(3500);
    },

    async _loadRemotePage(url) {
      // Minimum fetch interval throttle
      const now = Date.now();
      const timeSinceLastFetch = now - this._lastFetchTime;
      if (timeSinceLastFetch < this._minFetchInterval) {
        await new Promise(r => setTimeout(r, this._minFetchInterval - timeSinceLastFetch));
      }
      this._lastFetchTime = Date.now();

      try {
        const resp = await fetch(url, {
          headers: {
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
          },
          credentials: 'include'
        });

        // HTTP Rate limit and Block protection
        if (resp.status === 429) {
          console.error('[PageStream] HTTP 429 Too Many Requests detected. Halting PageStream to prevent IP ban.');
          this._hasEnded = true;
          this._showToast('PageStream: Server rate limit reached (HTTP 429). Streaming stopped to protect your IP.');
          return null;
        }

        if (resp.status === 403) {
          console.error('[PageStream] HTTP 403 Forbidden detected. Halting PageStream.');
          this._hasEnded = true;
          this._showToast('PageStream: Access forbidden (HTTP 403). Streaming stopped.');
          return null;
        }

        if (!resp.ok) {
          console.warn(`[PageStream] Remote page returned HTTP ${resp.status}`);
          this._consecutiveErrors++;
          if (this._consecutiveErrors >= 2) {
            this._hasEnded = true;
            this._showToast(`PageStream: Repeated server errors (HTTP ${resp.status}). Streaming stopped.`);
          }
          return null;
        }

        // Successful response - reset error counter
        this._consecutiveErrors = 0;

        const decoded = this._decodeResponse(await resp.arrayBuffer(), resp, {
          sniffMeta: true,
          fallbacks: [document.characterSet]
        });
        const parser = new DOMParser();
        const doc = parser.parseFromString(decoded.text, 'text/html');

        await this._resolveWrittenContent(doc, url, decoded.charset);

        const title = (doc.querySelector('title') ? doc.querySelector('title').textContent : '') || `Page ${this._curPageNum + 1}`;
        const mainContent = this._findMainContentElement(doc);
        // Splicing a whole <body> would duplicate the site's header, menus and footer.
        if (!mainContent || (mainContent === doc.body && this._liveMainSignature)) {
          console.warn('[PageStream] Could not detect main content container in remote document.');
          this._showToast('PageStream: could not find the text on the next page. Streaming stopped.');
          return null;
        }

        // Clean up unwanted elements inside cloned content
        if (this._rule && this._rule.filter) {
          mainContent.querySelectorAll(this._rule.filter).forEach(e => e.remove());
        }

        // Clean scripts to prevent re-execution/malicious ads
        mainContent.querySelectorAll('script').forEach(s => s.remove());

        if ((mainContent.textContent || '').trim().length < 20 && !mainContent.querySelector('img')) {
          console.warn(`[PageStream] Next page has no readable content: ${url}`);
          this._showToast('PageStream: the next page had no readable text. Streaming stopped.');
          return null;
        }

        // Smart next link extraction from the loaded document
        let nextEl = null;
        if (this._config.customNextSelector) {
          nextEl = this._queryBySelector(this._config.customNextSelector, doc);
        }
        if (!nextEl && this._rule && this._rule.nextLink) {
          nextEl = this._queryBySelector(this._rule.nextLink, doc);
        }
        if (!nextEl) {
          nextEl = this._smartDetectNextLink(doc);
        }

        const nextUrl = this._extractHref(nextEl, url);

        return {
          pageNum: this._curPageNum + 1,
          url,
          title: title.trim(),
          contentNode: document.importNode(mainContent, true),
          footerNavs: this._extractFooterNavs(doc, mainContent, url),
          nextUrl,
          nextEl
        };
      } catch (e) {
        console.warn('[PageStream] Failed to load remote page:', e);
        this._consecutiveErrors++;
        if (this._consecutiveErrors >= 2) {
          this._hasEnded = true;
        }
        return null;
      }
    },

    _insertPage(pageData) {
      // A fetch that finishes after PageStream was turned off is discarded.
      if (!this._active) return;
      const { url, title, contentNode, nextUrl, footerNavs } = pageData;
      const escUrl = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(url) : String(url).replace(/["\\]/g, '\\$&');
      if (document.querySelector(`.pagestream-streamed-block[data-pagestream-url="${escUrl}"]`)) {
        console.log(`[PageStream] Page already on screen, skipped: ${url}`);
        return;
      }
      // Numbered at insert time: a page preloaded ahead does not know how many pages precede it.
      const pageNum = this._curPageNum + 1;
      this._curPageNum = pageNum;
      this._currentNextUrl = nextUrl;

      if (!nextUrl || this._loadedUrls.has(nextUrl) || nextUrl === window.location.href || !this._ruleAllows(nextUrl)) {
        console.log('[PageStream] No further unique next pages detected.');
        this._currentNextUrl = null;
        this._hasEnded = true;
      }

      // 1. Create clean divider (Cyber-Pet badge, NO TaiChi icon)
      const divider = this._createDivider(pageNum, url, title);

      // 2. Wrap content node in streamed container
      const streamedWrapper = document.createElement('div');
      streamedWrapper.className = 'pagestream-streamed-block';
      streamedWrapper.setAttribute('data-pagestream-page', pageNum);
      streamedWrapper.setAttribute('data-pagestream-url', url);
      streamedWrapper.setAttribute('data-pagestream-title', title);
      if (nextUrl) streamedWrapper.setAttribute('data-pagestream-next', nextUrl);
      streamedWrapper.appendChild(contentNode);
      // The page's own footer navigation (previous / contents / next) sits right under its text.
      (footerNavs || []).forEach(nav => streamedWrapper.appendChild(nav));

      // 3. Find insertion target: ALWAYS after the latest streamed block if one exists!
      const existingBlocks = document.querySelectorAll('.pagestream-streamed-block');
      const lastBlock = existingBlocks.length > 0 ? existingBlocks[existingBlocks.length - 1] : null;

      if (lastBlock && lastBlock.parentNode) {
        lastBlock.parentNode.insertBefore(divider, lastBlock.nextSibling);
        lastBlock.parentNode.insertBefore(streamedWrapper, divider.nextSibling);
      } else {
        const currentMain = this._findMainContentElement(document);
        if (currentMain && currentMain.parentNode) {
          // Insert after page 1's content and its footer navigation, so that bar stays with page 1
          const anchor = this._lastFooterSibling(currentMain);
          anchor.parentNode.insertBefore(divider, anchor.nextSibling);
          anchor.parentNode.insertBefore(streamedWrapper, divider.nextSibling);
        } else {
          document.body.appendChild(divider);
          document.body.appendChild(streamedWrapper);
        }
      }

      // 4. Observe divider and content for History pushState (Requirement 1)
      if (this._observer) {
        this._observer.observe(divider);
        this._observer.observe(streamedWrapper);
      }

      console.log(`[PageStream] Successfully spliced Page ${pageNum}: ${title}`);
    },

    // The rule's `replace` elements that follow a fetched page's content (its footer navigation:
    // previous, contents, next), cloned into this document with scripts removed and absolute links.
    // Navigation inside the content is already part of the streamed content.
    _extractFooterNavs(doc, mainContent, pageUrl) {
      if (!this._rule || !this._rule.replace || !mainContent) return [];
      let found;
      try { found = Array.from(doc.querySelectorAll(this._rule.replace)); } catch (e) { return []; }
      return found
        .filter(el => this._follows(el, mainContent))
        .map(el => {
          const clone = document.importNode(el, true);
          clone.querySelectorAll('script, iframe, object, embed').forEach(n => n.remove());
          clone.querySelectorAll('a[href]').forEach(a => {
            const raw = a.getAttribute('href') || '';
            if (!raw || raw.startsWith('#') || /^javascript:/i.test(raw)) return;
            try { a.setAttribute('href', new URL(raw, pageUrl).href); } catch (e) {}
          });
          clone.style.display = '';
          return clone;
        });
    },

    // True when `el` comes after `main` in the document and is not inside or around it.
    _follows(el, main) {
      if (!el || !main || el === main || el.contains(main) || main.contains(el)) return false;
      return !!(main.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    },

    // The last of page 1's footer navigation elements that directly follow its content as siblings,
    // or the content itself. Streamed pages are inserted after it.
    _lastFooterSibling(main) {
      let anchor = main;
      if (!this._rule || !this._rule.replace) return anchor;
      let live;
      try { live = Array.from(document.querySelectorAll(this._rule.replace)); } catch (e) { return anchor; }
      live.forEach(el => {
        if (el.parentNode === main.parentNode && !el.closest('.pagestream-streamed-block') &&
            (anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) {
          anchor = el;
        }
      });
      return anchor;
    },

    _createDivider(pageNum, url, title) {
      const divider = document.createElement('div');
      divider.className = 'pagestream-divider';
      divider.setAttribute('data-pagestream-page', pageNum);
      divider.setAttribute('data-pagestream-url', url);
      divider.setAttribute('data-pagestream-title', title);

      // Modern Cyber-Pet style divider - clean, minimal, NO TaiChi icon
      divider.innerHTML = `
        <div class="pagestream-divider-line"></div>
        <div class="pagestream-divider-badge">
          <span class="pagestream-badge-icon">📄</span>
          <span class="pagestream-badge-text">Page ${pageNum}: ${this._escapeHtml(title)}</span>
          <a href="${this._escapeHtml(url)}" class="pagestream-badge-link" target="_blank" title="Open original page in new tab">↗</a>
        </div>
        <div class="pagestream-divider-line"></div>
      `;

      return divider;
    },

    // 4. Preload Engine (Requirement 2)
    _schedulePreload(delay = 3000) {
      if (this._preloadTimer) {
        clearTimeout(this._preloadTimer);
        this._preloadTimer = null;
      }
      if (!this._active || this._hasEnded || this._config.preloadPages <= 0) return;

      this._preloadTimer = setTimeout(() => {
        this._preloadTimer = null;
        this._checkAndPreload();
      }, delay);
    },

    async _checkAndPreload() {
      const preloadCount = this._config.preloadPages;
      if (preloadCount <= 0 || !this._active || this._hasEnded || this._isPreloading || this._isLoading) return;

      if (this._pageCache.length < preloadCount && this._currentNextUrl) {
        const targetUrl = this._currentNextUrl;
        if (this._loadedUrls.has(targetUrl)) return;

        this._isPreloading = true;
        console.log(`[PageStream] Preloading background page: ${targetUrl}`);
        this._preloadPromise = (async () => {
          try {
            const preData = await this._loadRemotePage(targetUrl);
            // Dropped if the page was streamed directly while this preload was in flight.
            if (preData && this._active && !this._loadedUrls.has(targetUrl)) {
              this._loadedUrls.add(targetUrl);
              this._pageCache.push(preData);
              this._currentNextUrl = preData.nextUrl;
              console.log(`[PageStream] Background preloaded ${targetUrl} ready in cache.`);
            }
          } catch (e) {
            console.warn('[PageStream] Preload failed:', e);
          } finally {
            this._isPreloading = false;
            this._preloadPromise = null;
          }
        })();
        await this._preloadPromise;
      }
    },

    // 5. History Synchronization (Requirement 1)
    _setupHistoryObserver() {
      if (!this._config.enableHistory) return;

      // Track active page intersection
      this._observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting && entry.intersectionRatio > 0.1) {
            const el = entry.target;
            const pageNum = el.getAttribute('data-pagestream-page');
            const pageUrl = el.getAttribute('data-pagestream-url');
            const pageTitle = el.getAttribute('data-pagestream-title');

            if (pageUrl && pageUrl !== window.location.href) {
              this._syncHistory(pageNum, pageUrl, pageTitle);
            }
          }
        });
      }, {
        threshold: [0.1, 0.5],
        rootMargin: '-10% 0px -70% 0px' // Active reading zone
      });

      // Handle browser back/forward buttons
      this._popstateHandler = (e) => {
        if (e.state && e.state.pagestream) {
          const targetPage = e.state.pagestream;
          const targetEl = document.querySelector(`[data-pagestream-page="${targetPage}"]`);
          if (targetEl) {
            targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      };
      window.addEventListener('popstate', this._popstateHandler);
    },

    _syncHistory(pageNum, pageUrl, pageTitle) {
      if (!this._config.enableHistory || !pageUrl) return;

      const num = parseInt(pageNum, 10);
      const title = pageTitle || document.title;

      try {
        if (!this._pushedUrls.has(pageUrl)) {
          // Push newly scrolled-to page into browser history
          this._pushedUrls.add(pageUrl);
          window.history.pushState({ pagestream: num, url: pageUrl }, title, pageUrl);
          console.log(`[PageStream] History pushState: Page ${num} -> ${pageUrl}`);
        } else {
          // Replace current state when scrolling through already recorded page
          window.history.replaceState({ pagestream: num, url: pageUrl }, title, pageUrl);
        }
      } catch (e) {
        // Cross-origin URL or sandbox origin restriction guard
      }

      if (title) {
        try { document.title = title; } catch (e) {}
      }
    },

    _escapeHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    },

    // When streaming stops on an error, the site's own pagination may already be hidden, so a plain
    // same-tab link to the page that failed is added after the last streamed block.
    _showContinueLink(url) {
      try {
        if (!url || document.getElementById('pagestream-continue')) return;
        const wrap = document.createElement('div');
        wrap.id = 'pagestream-continue';
        wrap.className = 'pagestream-continue';
        const link = document.createElement('a');
        link.href = url;
        link.textContent = 'Continue reading: open the next page';
        wrap.appendChild(link);
        const blocks = document.querySelectorAll('.pagestream-streamed-block');
        const last = blocks.length ? blocks[blocks.length - 1] : this._findMainContentElement(document);
        if (last && last.parentNode && last !== document.body) last.parentNode.insertBefore(wrap, last.nextSibling);
        else (document.body || document.documentElement).appendChild(wrap);
      } catch (e) {}
    },

    _showToast(msg) {
      try {
        let toast = document.getElementById('pagestream-status-toast');
        if (!toast) {
          toast = document.createElement('div');
          toast.id = 'pagestream-status-toast';
          toast.className = 'pagestream-status-toast';
          (document.body || document.documentElement).appendChild(toast);
        }
        toast.textContent = msg;
        toast.classList.add('visible');
        setTimeout(() => {
          if (toast && toast.parentNode) {
            toast.classList.remove('visible');
          }
        }, 4500);
      } catch (e) {}
    },

    // 6. Visual Styles (Divider, Frosted Glass, No TaiChi)
    _injectStyles() {
      if (document.getElementById('pagestream-injected-styles')) return;
      const style = document.createElement('style');
      style.id = 'pagestream-injected-styles';
      style.textContent = `
        .pagestream-divider {
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 14px !important;
          margin: 36px 0 !important;
          padding: 10px 0 !important;
          user-select: none !important;
          -webkit-user-select: none !important;
          width: 100% !important;
          box-sizing: border-box !important;
          clear: both !important;
        }
        .pagestream-divider-line {
          flex: 1 !important;
          height: 1px !important;
          background: linear-gradient(90deg, transparent, rgba(56, 189, 248, 0.4), transparent) !important;
        }
        .pagestream-divider-badge {
          display: inline-flex !important;
          align-items: center !important;
          gap: 8px !important;
          padding: 6px 14px !important;
          background: rgba(15, 23, 42, 0.85) !important;
          backdrop-filter: blur(8px) !important;
          -webkit-backdrop-filter: blur(8px) !important;
          border: 1px solid rgba(56, 189, 248, 0.35) !important;
          border-radius: 9999px !important;
          box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25), 0 0 10px rgba(56, 189, 248, 0.15) !important;
          color: #f1f5f9 !important;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
          font-size: 12px !important;
          font-weight: 600 !important;
        }
        .pagestream-badge-icon {
          font-size: 13px !important;
        }
        .pagestream-badge-text {
          max-width: 320px !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
          white-space: nowrap !important;
          color: #e2e8f0 !important;
        }
        .pagestream-badge-link {
          color: #38bdf8 !important;
          text-decoration: none !important;
          font-size: 13px !important;
          font-weight: 700 !important;
          margin-left: 2px !important;
          transition: transform 0.15s ease !important;
        }
        .pagestream-badge-link:hover {
          transform: scale(1.2) !important;
          color: #7dd3fc !important;
        }
        .pagestream-streamed-block {
          width: 100% !important;
          box-sizing: border-box !important;
          animation: pagestreamFadeIn 0.35s ease-out !important;
        }
        .pagestream-continue {
          text-align: center !important;
          margin: 28px 0 !important;
        }
        .pagestream-continue a {
          display: inline-block !important;
          padding: 12px 22px !important;
          border-radius: 9999px !important;
          background: rgba(15, 23, 42, 0.85) !important;
          border: 1px solid rgba(56, 189, 248, 0.45) !important;
          color: #38bdf8 !important;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
          font-size: 15px !important;
          font-weight: 600 !important;
          text-decoration: none !important;
        }
        .pagestream-status-toast {
          position: fixed !important;
          bottom: 24px !important;
          left: 50% !important;
          transform: translateX(-50%) translateY(20px) !important;
          background: rgba(15, 23, 42, 0.94) !important;
          backdrop-filter: blur(10px) !important;
          -webkit-backdrop-filter: blur(10px) !important;
          color: #f87171 !important;
          border: 1px solid rgba(248, 113, 113, 0.4) !important;
          border-radius: 9999px !important;
          padding: 8px 18px !important;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
          font-size: 13px !important;
          font-weight: 600 !important;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4) !important;
          z-index: 2147483647 !important;
          pointer-events: none !important;
          opacity: 0 !important;
          transition: opacity 0.3s ease, transform 0.3s ease !important;
        }
        .pagestream-status-toast.visible {
          opacity: 1 !important;
          transform: translateX(-50%) translateY(0) !important;
        }
        @keyframes pagestreamFadeIn {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `;
      (document.head || document.documentElement).appendChild(style);
      this._styleEl = style;
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><polyline points=\"7 13 12 18 17 13\"></polyline><polyline points=\"7 6 12 11 17 6\"></polyline></svg>";
      mod.author = "BESing Team";
      mod.category = "Productivity";
      return mod;
    })(),

    // Module: Rest Reminder
    (() => {
      const mod = {
    id: 'rest-reminder',
    name: 'Rest Reminder',
    version: '1.2.0',
    activationMode: 'global',
    description: 'Repeating eye and body rest reminder bubble.',
    category: 'Productivity',
    SHARED_KEY: 'rest_reminder',
    LOCAL_KEY: 'besing_rest_reminder_state',
    SYNC_INTERVAL_MS: 5000,
    MAX_TIMEOUT_MS: 2147483647,
    _config: null,
    _active: false,
    _state: null,
    _timer: null,
    _syncInterval: null,
    _syncing: false,
    _resyncPending: false,
    _chatBoxEl: null,
    _preview: false,
    _boundReposition: null,
    _boundWake: null,

    init(config = {}) {
      this.destroy();
      this._config = config || {};
      this._active = true;

      // Background tabs throttle timers, and other tabs may press Repeat or Off, so the state is
      // re-read on a slow poll while visible and immediately whenever the page comes back.
      this._boundWake = () => {
        if (document.visibilityState !== 'hidden') this._sync();
      };
      document.addEventListener('visibilitychange', this._boundWake);
      window.addEventListener('pageshow', this._boundWake);
      window.addEventListener('focus', this._boundWake);
      this._syncInterval = setInterval(() => {
        if (document.visibilityState !== 'hidden') this._sync();
      }, this.SYNC_INTERVAL_MS);

      this._sync(true);
    },

    onConfigChange(newConfig, meta = {}) {
      const prevInterval = this._getIntervalMinutes();
      this._config = newConfig || {};
      const nextInterval = this._getIntervalMinutes();
      this._syncChatBoxLabels();
      if (!this._active) return;
      if (meta && meta.local === true && prevInterval !== nextInterval) {
        this._startCycle();
      } else if (prevInterval !== nextInterval) {
        this._sync();
      }
    },

    destroy() {
      this._active = false;
      this._resyncPending = false;
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      if (this._syncInterval) {
        clearInterval(this._syncInterval);
        this._syncInterval = null;
      }
      if (this._boundWake) {
        document.removeEventListener('visibilitychange', this._boundWake);
        window.removeEventListener('pageshow', this._boundWake);
        window.removeEventListener('focus', this._boundWake);
        this._boundWake = null;
      }
      this.dismissChatBox();
    },

    _getIntervalMinutes() {
      const cfg = this._config || {};
      const val = Number(cfg.intervalMinutes);
      if (!isNaN(val) && val >= 1 && val <= 240) {
        return val;
      }
      return 20; // Default 20 minutes
    },

    _manager() {
      const inst = (typeof window !== 'undefined' && window.__BESING_INSTANCE__) ||
                   (typeof unsafeWindow !== 'undefined' && unsafeWindow.__BESING_INSTANCE__);
      return inst && !inst.disposed ? inst : null;
    },

    /** @returns {Promise<RestReminderState | null | undefined>} */
    async _readState() {
      const appMgr = this._manager();
      if (appMgr && typeof appMgr.readSharedState === 'function') {
        try {
          return await appMgr.readSharedState(this.SHARED_KEY, null);
        } catch (e) {
          return undefined;
        }
      }
      try {
        const raw = window.localStorage.getItem(this.LOCAL_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    },

    /** @param {RestReminderState} state */
    async _writeState(state) {
      const appMgr = this._manager();
      if (appMgr && typeof appMgr.writeSharedState === 'function') {
        try {
          await appMgr.writeSharedState(this.SHARED_KEY, state);
          return;
        } catch (e) {}
      }
      try {
        window.localStorage.setItem(this.LOCAL_KEY, JSON.stringify(state));
      } catch (e) {}
    },

    _isValidState(state) {
      return !!state && typeof state === 'object' && Number.isFinite(Number(state.due)) && Number(state.due) > 0;
    },

    // Reads the shared state and brings this page in line with it.
    // Inside BESing, the manager clears `off` when the user turns the script back on, so `off: true`
    // always means dormant (preventing a loading tab from overwriting a concurrent Off action).
    // Standalone installs have no manager UI, so a page reload (isInit) starts a fresh cycle.
    async _sync(isInit = false) {
      if (this._syncing) {
        this._resyncPending = true;
        return;
      }
      this._syncing = true;
      try {
        const state = await this._readState();
        if (!this._active || state === undefined) return;
        const managed = !!this._manager();
        if (state && state.off && (managed || !isInit)) {
          this._goDormant();
          return;
        }
        if (!this._isValidState(state) || state.off) {
          await this._startCycle();
          return;
        }
        this._apply(state);
      } finally {
        this._syncing = false;
        if (this._resyncPending && this._active) {
          this._resyncPending = false;
          this._sync(false);
        }
      }
    },

    /** @returns {Promise<RestReminderState>} */
    async _startCycle() {
      const minutes = this._getIntervalMinutes();
      const state = { due: Date.now() + minutes * 60 * 1000, intervalMinutes: minutes, off: false };
      await this._writeState(state);
      if (this._active) this._apply(state);
      return state;
    },

    /** @param {RestReminderState} state */
    _apply(state) {
      this._state = state;
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      const remaining = Number(state.due) - Date.now();
      if (remaining <= 0) {
        this._ensureChatBox();
        return;
      }
      if (this._chatBoxEl && !this._preview) {
        // Another tab pressed Repeat.
        this.dismissChatBox();
      }
      this._timer = setTimeout(() => this._sync(), Math.min(this.MAX_TIMEOUT_MS, Math.max(250, remaining)));
    },

    // Another tab pressed Off: stop here too, without touching storage.
    _goDormant() {
      this._state = null;
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      if (!this._preview) this.dismissChatBox();
    },

    _syncChatBoxLabels() {
      if (!this._chatBoxEl) return;
      const interval = this._getIntervalMinutes();
      const activeMinutes = (this._state && Number(this._state.intervalMinutes)) || interval;
      const badge = this._chatBoxEl.querySelector('.besing-rest-badge');
      if (badge) badge.textContent = `${activeMinutes}m`;
      const repeatSpan = this._chatBoxEl.querySelector('#besing-rest-btn-repeat span');
      if (repeatSpan) repeatSpan.textContent = `Repeat (${interval}m)`;
    },

    // Keeps the bubble on screen while the reminder is due, rebuilding it if the page or the
    // BESing layer removed it.
    _ensureChatBox() {
      const appMgr = this._manager();
      const box = this._chatBoxEl;
      const layer = appMgr && appMgr.shadow;
      if (box && box.isConnected && (!layer || box.getRootNode() === layer)) {
        this._preview = false;
        if (appMgr && appMgr.widgetEl) appMgr.widgetEl.classList.add('besing-pulse-alert');
        this._syncChatBoxLabels();
        this._repositionChatBox();
        return;
      }
      if (box) this.dismissChatBox();
      this.showReminderChatBox();
    },

    /** @param {{ preview?: boolean }} [options] preview shows the bubble without a due reminder. */
    showReminderChatBox(options = {}) {
      if (this._chatBoxEl && this._chatBoxEl.isConnected) return; // Already visible
      if (this._chatBoxEl) this.dismissChatBox();
      this._preview = !!options.preview;

      const appMgr = this._manager();

      if (appMgr && typeof appMgr.ensureMounted === 'function') {
        appMgr.ensureMounted();
        if (appMgr.widgetEl) {
          // Un-dock if folded so user sees the full pet icon and speech bubble
          appMgr.widgetEl.classList.remove('folded-left', 'folded-right', 'folded-top', 'folded-bottom');
        }
      }

      const targetContainer = appMgr ? appMgr.shadow : (document.body || document.documentElement);
      if (!targetContainer) return;

      const interval = this._getIntervalMinutes();
      const activeMinutes = (this._state && Number(this._state.intervalMinutes)) || interval;

      // 1. Create chat box element
      const box = document.createElement('div');
      box.className = 'besing-rest-chat-box';
      box.id = 'besing-rest-chat-box';

      const html = `
        <div class="besing-rest-arrow" id="besing-rest-arrow"></div>
        <div class="besing-rest-header">
          <span class="besing-rest-avatar">🐾</span>
          <span class="besing-rest-title">Time to Rest!</span>
          <span class="besing-rest-badge">${activeMinutes}m</span>
        </div>
        <div class="besing-rest-msg">
          You've been active for <strong>${activeMinutes} minute${activeMinutes === 1 ? '' : 's'}</strong>! Look away from the screen, blink, and stretch.
        </div>
        <div class="besing-rest-actions">
          <button type="button" class="besing-rest-btn-repeat" id="besing-rest-btn-repeat">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>
            <span>Repeat (${interval}m)</span>
          </button>
          <button type="button" class="besing-rest-btn-off" id="besing-rest-btn-off">
            Off
          </button>
        </div>
      `;
      // The manager's parser works on Trusted Types sites, where innerHTML throws.
      if (appMgr && typeof appMgr.setSafeHTML === 'function') {
        appMgr.setSafeHTML(box, html);
      } else {
        box.innerHTML = html;
      }

      // 2. Insert into shadow DOM if available, otherwise document.body
      targetContainer.appendChild(box);
      this._chatBoxEl = box;

      this._repositionChatBox();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => this._repositionChatBox());
      }
      setTimeout(() => this._repositionChatBox(), 200);

      // 3. Highlight pet icon with alert pulse while chat box is open
      if (appMgr && appMgr.widgetEl) {
        appMgr.widgetEl.classList.add('besing-pulse-alert');
      }

      // 4. Bind Repeat button (Primary action): starts the next cycle for every tab and site
      const btnRepeat = box.querySelector('#besing-rest-btn-repeat');
      if (btnRepeat) {
        btnRepeat.onclick = (e) => {
          e.stopPropagation();
          this.dismissChatBox();
          this._startCycle();
        };
      }

      // 5. Bind Off button
      const btnOff = box.querySelector('#besing-rest-btn-off');
      if (btnOff) {
        btnOff.onclick = (e) => {
          e.stopPropagation();
          this.dismissChatBox();
          this._disableReminder();
        };
      }

      // 6. Track resize & reposition
      this._boundReposition = () => this._repositionChatBox();
      window.addEventListener('resize', this._boundReposition);
      window.addEventListener('scroll', this._boundReposition, { passive: true });
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', this._boundReposition);
        window.visualViewport.addEventListener('scroll', this._boundReposition);
      }
    },

    dismissChatBox() {
      if (this._chatBoxEl) {
        if (this._chatBoxEl.parentNode) {
          this._chatBoxEl.parentNode.removeChild(this._chatBoxEl);
        }
        this._chatBoxEl = null;
      }
      this._preview = false;
      if (this._boundReposition) {
        window.removeEventListener('resize', this._boundReposition);
        window.removeEventListener('scroll', this._boundReposition);
        if (window.visualViewport) {
          window.visualViewport.removeEventListener('resize', this._boundReposition);
          window.visualViewport.removeEventListener('scroll', this._boundReposition);
        }
        this._boundReposition = null;
      }
      const appMgr = this._manager();
      if (appMgr && appMgr.widgetEl) {
        appMgr.widgetEl.classList.remove('besing-pulse-alert');
      }
    },

    _repositionChatBox() {
      if (!this._chatBoxEl) return;
      const appMgr = this._manager();
      const widget = appMgr && appMgr.widgetEl;
      const box = this._chatBoxEl;
      const arrow = box.querySelector('#besing-rest-arrow');

      // Inside the BESing layer, positions use the manager's zoom-independent coordinates.
      const inManagerLayer = !!(appMgr && appMgr.shadow && box.getRootNode() === appMgr.shadow && typeof appMgr.getViewportMetrics === 'function');
      const metrics = inManagerLayer ? appMgr.getViewportMetrics() : null;
      const rawW = metrics ? metrics.width : (window.visualViewport?.width || window.innerWidth || 0);
      const rawH = metrics ? metrics.height : (window.visualViewport?.height || window.innerHeight || 0);
      const vpW = rawW > 50 ? rawW : 800;
      const vpH = rawH > 50 ? rawH : 600;
      const boxW = Math.min(270, vpW - 24);

      let targetX = vpW - boxW - 20;
      let targetY = vpH - 180;
      let isAbove = true;

      if (widget) {
        const rect = inManagerLayer ? appMgr.getLocalRect(widget) : widget.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const widgetCenterX = rect.left + rect.width / 2;

          targetX = Math.max(12, Math.min(vpW - boxW - 12, widgetCenterX - boxW / 2));

          if (rect.top > 160) {
            targetY = rect.top - 145;
            isAbove = true;
          } else {
            targetY = rect.bottom + 12;
            isAbove = false;
          }

          if (arrow) {
            arrow.className = isAbove ? 'besing-rest-arrow arrow-bottom' : 'besing-rest-arrow arrow-top';
            const arrowLeft = Math.max(16, Math.min(boxW - 28, widgetCenterX - targetX - 6));
            arrow.style.left = `${arrowLeft}px`;
          }
        }
      }

      box.style.left = `${Math.round(targetX)}px`;
      box.style.top = `${Math.round(targetY)}px`;
      box.style.width = `${Math.round(boxW)}px`;
    },

    // Off applies everywhere: the shared state tells open tabs to stop, and the script is switched
    // off globally, including any per-site "on" rules, so new pages do not start it again.
    async _disableReminder() {
      this.destroy();
      await this._writeState({ due: 0, intervalMinutes: this._getIntervalMinutes(), off: true });
      const appMgr = this._manager();
      if (appMgr && appMgr.storage && typeof appMgr.storage.setScriptMode === 'function') {
        const storage = appMgr.storage;
        await storage.setScriptMode(this.id, 'off', storage.getCurrentHost());
        if (typeof storage.getScriptSiteOverrides === 'function' && typeof storage.removeSiteOverride === 'function') {
          for (const rule of storage.getScriptSiteOverrides(this.id)) {
            if (rule.enabled) await storage.removeSiteOverride(this.id, rule.host);
          }
        }
        if (typeof appMgr.refreshCurrentSiteModules === 'function') {
          appMgr.refreshCurrentSiteModules();
        }
        if (appMgr.menuWrapperEl && typeof appMgr.renderBody === 'function') {
          appMgr.renderBody();
        }
      }
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><circle cx=\"12\" cy=\"12\" r=\"10\"></circle><polyline points=\"12 6 12 12 16 14\"></polyline></svg>";
      mod.author = "BESing Team";
      mod.category = "Productivity";
      return mod;
    })(),

    // Module: Exporter Grok
    (() => {
      const mod = {
    id: 'grok-exporter',
    name: 'Exporter Grok',
    version: '1.1.0',
    description: 'Export full Grok chats as plain text or Markdown.',
    category: 'Tools',
    _config: null,
    _toolbarEl: null,
    _watchTimer: null,
    _toastEl: null,
    _toastTimer: null,
    _busy: false,

    // Grok's own web API, called same-origin with the user's session cookies.
    API_BASE: '/rest/app-chat/conversations',
    LOAD_BATCH_SIZE: 75,
    ASSET_BASE: 'https://assets.grok.com/',
    TOOLBAR_ID: 'besing-grok-exporter-toolbar',
    TOAST_ID: 'besing-grok-exporter-toast',

    init(config = {}) {
      this.destroy();
      this._config = config || {};
      if (!this.isGrokHost()) return;
      this._syncToolbar();
      this._watchTimer = setInterval(() => this._syncToolbar(), 1000);
    },

    onConfigChange(newConfig) {
      this._config = newConfig || {};
      this._syncToolbar();
    },

    destroy() {
      if (this._watchTimer) {
        clearInterval(this._watchTimer);
        this._watchTimer = null;
      }
      this._removeToolbar();
      this._hideToast();
    },

    isGrokHost() {
      return /(^|\.)grok\.com$/i.test(window.location.hostname);
    },

    /**
     * Grok puts the conversation ID in different places:
     * - regular chats: grok.com/c/<id>
     * - chats inside a project: grok.com/project/<projectId>?tab=conversations&chat=<id>
     */
    getConversationId() {
      if (!this.isGrokHost()) return null;
      const idPattern = /^[A-Za-z0-9-]{8,}$/;
      const m = window.location.pathname.match(/\/c\/([A-Za-z0-9-]{8,})/);
      if (m) return m[1];
      const params = new URLSearchParams(window.location.search);
      for (const key of ['chat', 'conversation', 'conversationId']) {
        const value = params.get(key);
        if (value && idPattern.test(value)) return value;
      }
      return null;
    },

    // ---------- Public actions ----------

    async copyConversation(cfg = this._config) {
      if (!this._beginAction()) return null;
      const exportPromise = this.exportConversation(cfg);
      try {
        let result;
        try {
          // ClipboardItem accepts a promise, which keeps the click's user activation
          // alive while the conversation is still being fetched.
          if (typeof ClipboardItem === 'function' && navigator.clipboard && navigator.clipboard.write) {
            // The HTML flavor carries explicit <br> breaks for rich-text targets that would
            // otherwise collapse plain line breaks.
            const item = new ClipboardItem({
              'text/plain': exportPromise.then(r => new Blob([r.content], { type: 'text/plain' })),
              'text/html': exportPromise.then(r => new Blob([this._toClipboardHtml(r.content)], { type: 'text/html' }))
            });
            await navigator.clipboard.write([item]);
            result = await exportPromise;
          } else {
            throw new Error('ClipboardItem unavailable');
          }
        } catch (clipErr) {
          result = await exportPromise;
          await this._fallbackCopy(result.content);
        }
        this.toast(`Copied ${result.messageCount} messages (${this._formatCount(result.content.length)} chars)${this._noteSuffix(result)}`, 'ok');
        return result;
      } catch (err) {
        this.toast(`Copy failed: ${err && err.message ? err.message : err}`, 'error');
        return null;
      } finally {
        this._endAction();
      }
    },

    async downloadConversation(cfg = this._config) {
      if (!this._beginAction()) return null;
      try {
        const result = await this.exportConversation(cfg);
        const blob = new Blob([result.content], { type: `${result.mimeType};charset=utf-8` });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = this._buildFilename(result.title, result.extension);
        a.style.display = 'none';
        (document.body || document.documentElement).appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        this.toast(`Downloaded ${result.messageCount} messages as ${a.download}${this._noteSuffix(result)}`, 'ok');
        return result;
      } catch (err) {
        this.toast(`Download failed: ${err && err.message ? err.message : err}`, 'error');
        return null;
      } finally {
        this._endAction();
      }
    },

    /**
     * Builds the export for the conversation on the current page, as plain text or Markdown.
     * Resolves to { content, format, extension, mimeType, title, messageCount, branchCount, source }.
     */
    async exportConversation(cfg = this._config) {
      const options = this._resolveOptions(cfg);
      const conversationId = this.getConversationId();
      if (!conversationId) {
        throw new Error('Open a Grok conversation first (a chat, or a chat inside a project)');
      }

      let messages;
      let branchCount = 1;
      let source = 'api';
      let apiError = null;
      try {
        const fetched = await this._fetchFromApi(conversationId);
        messages = fetched.messages;
        branchCount = fetched.branchCount;
        if (!messages.length) throw new Error('API returned no messages');
      } catch (err) {
        apiError = err;
        console.warn('[BESing Grok Exporter] API export failed, falling back to page scroll capture:', err);
        this.toast('Grok API unavailable, scrolling the page to capture messages...', 'info', 0);
        messages = await this._captureFromDom();
        source = 'dom';
      }
      if (!messages.length) {
        throw apiError || new Error('No messages found on this page');
      }

      const title = await this._fetchTitle(conversationId);
      const isMarkdown = options.format === 'markdown';
      const content = isMarkdown
        ? this._toMarkdown({ title, messages, options, source })
        : this._toPlainText({ title, messages, options, source });
      return {
        content,
        format: options.format,
        extension: isMarkdown ? 'md' : 'txt',
        mimeType: isMarkdown ? 'text/markdown' : 'text/plain',
        title,
        messageCount: messages.length,
        branchCount,
        source
      };
    },

    // ---------- Grok API ----------

    async _apiJson(path, init = {}) {
      const res = await fetch(path, {
        credentials: 'include',
        ...init,
        headers: { 'Content-Type': 'application/json', ...(init.headers || {}) }
      });
      if (!res.ok) {
        throw new Error(`Grok API ${init.method || 'GET'} ${path.split('?')[0]} returned HTTP ${res.status}`);
      }
      return res.json();
    },

    async _fetchFromApi(conversationId) {
      const base = `${this.API_BASE}/${encodeURIComponent(conversationId)}`;
      const tree = await this._apiJson(`${base}/response-node?includeThreads=true`);
      const nodes = (tree && (tree.responseNodes || tree.nodes)) || [];
      if (!nodes.length) return { messages: [], branchCount: 0 };

      const ids = nodes.map(n => n.responseId).filter(Boolean);
      const bodies = new Map();
      for (let i = 0; i < ids.length; i += this.LOAD_BATCH_SIZE) {
        const batch = ids.slice(i, i + this.LOAD_BATCH_SIZE);
        const loaded = await this._apiJson(`${base}/load-responses`, {
          method: 'POST',
          body: JSON.stringify({ responseIds: batch })
        });
        const list = Array.isArray(loaded) ? loaded : ((loaded && loaded.responses) || []);
        list.forEach(r => { if (r && r.responseId) bodies.set(r.responseId, r); });
      }

      const { path, branchCount } = this._selectBranch(nodes, bodies, this._visibleResponseIds());
      const messages = [];
      path.forEach(node => {
        const body = bodies.get(node.responseId);
        if (!body) return;
        const msg = this._normalizeApiMessage(body, node);
        if (msg.text || msg.images.length || msg.attachmentCount) messages.push(msg);
      });
      return { messages, branchCount };
    },

    async _fetchTitle(conversationId) {
      try {
        const meta = await this._apiJson(`${this.API_BASE}/${encodeURIComponent(conversationId)}`);
        const t = meta && (meta.title || (meta.conversation && meta.conversation.title));
        if (t && String(t).trim()) return String(t).trim();
      } catch (e) {}
      const docTitle = (document.title || '').replace(/\s*[-|–]\s*Grok\s*$/i, '').trim();
      return docTitle && docTitle.toLowerCase() !== 'grok' ? docTitle : 'Grok Conversation';
    },

    /**
     * Grok stores a conversation as a tree: regenerating or editing a message starts a branch.
     * Picks the root-to-leaf path that contains the most responses mounted on the page
     * (the branch the user is looking at), breaking ties by the newest leaf.
     */
    _selectBranch(nodes, bodies, preferredIds) {
      const byId = new Map();
      nodes.forEach(n => { if (n && n.responseId) byId.set(n.responseId, n); });
      const parents = new Set();
      byId.forEach(n => { if (n.parentResponseId) parents.add(n.parentResponseId); });
      const leaves = [...byId.values()].filter(n => !parents.has(n.responseId));
      const order = new Map([...byId.keys()].map((id, idx) => [id, idx]));

      let best = null;
      leaves.forEach(leaf => {
        const path = [];
        const seen = new Set();
        let cur = leaf;
        while (cur && !seen.has(cur.responseId)) {
          seen.add(cur.responseId);
          path.push(cur);
          cur = cur.parentResponseId ? byId.get(cur.parentResponseId) : null;
        }
        path.reverse();
        const score = path.reduce((acc, n) => acc + (preferredIds.has(n.responseId) ? 1 : 0), 0);
        const body = bodies.get(leaf.responseId);
        const parsed = body && body.createTime ? Date.parse(body.createTime) : NaN;
        const time = isNaN(parsed) ? (order.get(leaf.responseId) || 0) : parsed;
        if (!best || score > best.score || (score === best.score && time > best.time)) {
          best = { path, score, time };
        }
      });
      return { path: best ? best.path : [], branchCount: Math.max(1, leaves.length) };
    },

    _visibleResponseIds() {
      const ids = new Set();
      document.querySelectorAll('[id^="response-"]').forEach(el => {
        const id = el.id.slice('response-'.length);
        if (id) ids.add(id);
      });
      const rid = new URLSearchParams(window.location.search).get('rid');
      if (rid) ids.add(rid);
      return ids;
    },

    _normalizeApiMessage(body, node) {
      const sender = String(body.sender || node.sender || '').toLowerCase();
      const isUser = sender === 'human' || sender === 'user';
      let text = typeof body.message === 'string' ? body.message : '';
      if (isUser && !text.trim() && typeof body.query === 'string') text = body.query;

      const images = (Array.isArray(body.generatedImageUrls) ? body.generatedImageUrls : [])
        .filter(u => typeof u === 'string' && u.trim())
        .map(u => (/^https?:\/\//i.test(u) ? u : this.ASSET_BASE + u.replace(/^\/+/, '')));

      const sources = (Array.isArray(body.webSearchResults) ? body.webSearchResults : [])
        .filter(s => s && typeof s.url === 'string')
        .map(s => ({ url: s.url, title: (s.title || s.url).toString().trim() }));

      return {
        role: isUser ? 'user' : 'assistant',
        text: this._cleanText(text),
        thinking: typeof body.thinkingTrace === 'string' ? body.thinkingTrace.trim() : '',
        createTime: body.createTime || '',
        images,
        sources,
        attachmentCount: Array.isArray(body.fileAttachments) ? body.fileAttachments.length : 0
      };
    },

    _cleanText(text) {
      return String(text || '')
        // Inline citation cards are UI markup that renders as nothing useful outside Grok.
        .replace(/<grok:render\b[\s\S]*?<\/grok:render>/gi, '')
        .replace(/<grok:render\b[^>]*\/>/gi, '')
        .replace(/[ \t]+\n/g, '\n')
        .trim();
    },

    // ---------- DOM fallback ----------

    /**
     * Grok virtualizes its transcript, so only nearby messages are mounted.
     * Scrolls the transcript top to bottom and collects each message as it mounts.
     */
    async _captureFromDom() {
      const first = document.querySelector('[id^="response-"]');
      if (!first) return [];
      const scroller = this._findScrollContainer(first);
      const originalTop = scroller.scrollTop;
      const collected = new Map();
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const collect = () => {
        document.querySelectorAll('[id^="response-"]').forEach(el => {
          if (collected.has(el.id)) return;
          const content = el.querySelector('.response-content-markdown') || el;
          const text = (content.innerText || '').trim();
          if (!text) return;
          collected.set(el.id, {
            role: el.classList.contains('items-end') ? 'user' : 'assistant',
            text,
            thinking: '',
            createTime: '',
            images: [],
            sources: [],
            attachmentCount: 0
          });
        });
      };

      // Reach the true top first: Grok loads older turns as the top comes into view.
      let lastHeight = -1;
      for (let i = 0; i < 40; i++) {
        scroller.scrollTop = 0;
        await wait(400);
        if (scroller.scrollHeight === lastHeight && scroller.scrollTop === 0) break;
        lastHeight = scroller.scrollHeight;
      }

      let stalled = 0;
      for (let i = 0; i < 2000 && stalled < 3; i++) {
        collect();
        const before = scroller.scrollTop;
        scroller.scrollTop = before + Math.max(200, scroller.clientHeight * 0.7);
        await wait(250);
        stalled = scroller.scrollTop <= before ? stalled + 1 : 0;
      }
      collect();
      scroller.scrollTop = originalTop;
      return [...collected.values()];
    },

    _findScrollContainer(el) {
      let cur = el.parentElement;
      while (cur && cur !== document.body) {
        const style = window.getComputedStyle(cur);
        if (/(auto|scroll)/.test(style.overflowY) && cur.scrollHeight > cur.clientHeight + 10) return cur;
        cur = cur.parentElement;
      }
      return document.scrollingElement || document.documentElement;
    },

    // ---------- Markdown ----------

    _resolveOptions(cfg) {
      const c = cfg || {};
      return {
        format: c.format === 'markdown' ? 'markdown' : 'text',
        includeThinking: c.includeThinking === true,
        includeTimestamps: c.includeTimestamps === true,
        includeSources: c.includeSources === true
      };
    },

    /**
     * Plain text keeps every line break exactly as written, with a [User] / [Grok] label per turn.
     * Markdown viewers join single line breaks into one paragraph, which plain text avoids.
     */
    _toPlainText({ title, messages, options, source }) {
      const lines = [];
      lines.push(title);
      lines.push(`Exported from Grok on ${new Date().toLocaleString()} · ${window.location.href}`);
      if (source === 'dom') {
        lines.push('(Captured from the rendered page because the Grok API was unavailable.)');
      }

      messages.forEach(msg => {
        lines.push('');
        let label = msg.role === 'user' ? '[User]' : '[Grok]';
        if (options.includeTimestamps && msg.createTime) {
          const d = new Date(msg.createTime);
          if (!isNaN(d.getTime())) label += ` ${d.toLocaleString()}`;
        }
        lines.push(label);
        if (options.includeThinking && msg.thinking) {
          lines.push('[Thinking]', msg.thinking, '[/Thinking]');
        }
        if (msg.attachmentCount) {
          lines.push(`(${msg.attachmentCount} attachment${msg.attachmentCount > 1 ? 's' : ''} not included)`);
        }
        if (msg.text) lines.push(msg.text);
        msg.images.forEach((url, idx) => lines.push(`[Image ${idx + 1}] ${url}`));
        if (options.includeSources && msg.sources.length) {
          lines.push('Sources:');
          msg.sources.forEach(s => lines.push(`- ${s.title}: ${s.url}`));
        }
      });

      return lines.join('\n').replace(/\r\n?/g, '\n').trim() + '\n';
    },

    _toClipboardHtml(text) {
      const escaped = String(text || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
      return `<div style="white-space:pre-wrap;">${escaped.split('\n').join('<br>')}</div>`;
    },

    _toMarkdown({ title, messages, options, source }) {
      const lines = [];
      lines.push(`# ${title}`, '');
      lines.push(`Exported from Grok on ${new Date().toLocaleString()} · ${window.location.origin}${window.location.pathname}`);
      if (source === 'dom') {
        lines.push('', '> Captured from the rendered page because the Grok API was unavailable. Formatting such as code fences and tables may be simplified.');
      }
      lines.push('');

      messages.forEach(msg => {
        lines.push('---', '');
        let heading = msg.role === 'user' ? '## User' : '## Grok';
        if (options.includeTimestamps && msg.createTime) {
          const d = new Date(msg.createTime);
          if (!isNaN(d.getTime())) heading += ` · ${d.toLocaleString()}`;
        }
        lines.push(heading, '');

        if (options.includeThinking && msg.thinking) {
          lines.push('<details>', '<summary>Thinking</summary>', '', msg.thinking, '', '</details>', '');
        }
        if (msg.attachmentCount) {
          lines.push(`*[${msg.attachmentCount} attachment${msg.attachmentCount > 1 ? 's' : ''} not included]*`, '');
        }
        if (msg.text) lines.push(msg.text, '');
        msg.images.forEach((url, idx) => lines.push(`![Generated image ${idx + 1}](${url})`, ''));
        if (options.includeSources && msg.sources.length) {
          lines.push('**Sources**', '');
          msg.sources.forEach(s => lines.push(`- [${s.title.replace(/[\[\]]/g, '')}](${s.url})`));
          lines.push('');
        }
      });

      return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
    },

    _buildFilename(title, extension = 'txt') {
      const safe = String(title || 'Grok Conversation')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 100) || 'Grok Conversation';
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      return `Grok - ${safe} - ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.${extension}`;
    },

    _noteSuffix(result) {
      const notes = [];
      if (result.branchCount > 1) notes.push(`current branch of ${result.branchCount}`);
      if (result.source === 'dom') notes.push('page capture');
      return notes.length ? ` (${notes.join(', ')})` : '';
    },

    _formatCount(n) {
      return Number(n).toLocaleString();
    },

    async _fallbackCopy(text) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          return;
        } catch (e) {}
      }
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0;';
      (document.body || document.documentElement).appendChild(ta);
      ta.select();
      const ok = document.execCommand && document.execCommand('copy');
      ta.remove();
      if (!ok) {
        throw new Error('Clipboard blocked by the browser. Use Download instead.');
      }
    },

    _beginAction() {
      if (this._busy) {
        this.toast('Export already in progress...', 'info');
        return false;
      }
      this._busy = true;
      this._setToolbarBusy(true);
      this.toast('Loading the full conversation...', 'info', 0);
      return true;
    },

    _endAction() {
      this._busy = false;
      this._setToolbarBusy(false);
    },

    // ---------- Page UI (built with DOM APIs; no innerHTML, for Trusted Types pages) ----------

    _svg(paths) {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('width', '15');
      svg.setAttribute('height', '15');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2.2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      paths.forEach(([tag, attrs]) => {
        const el = document.createElementNS(NS, tag);
        Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
        svg.appendChild(el);
      });
      return svg;
    },

    _makeButton(label, title, icon, onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = title;
      btn.style.cssText = 'display:flex;align-items:center;gap:6px;padding:7px 12px;border-radius:999px;border:1px solid rgba(129,140,248,0.45);background:rgba(15,23,42,0.92);color:#e0e7ff;font:600 12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,0.35);transition:transform 0.15s ease,border-color 0.15s ease,opacity 0.15s ease;';
      btn.appendChild(icon);
      const span = document.createElement('span');
      span.textContent = label;
      btn.appendChild(span);
      btn.addEventListener('mouseenter', () => { btn.style.borderColor = 'rgba(165,180,252,0.9)'; btn.style.transform = 'translateY(-1px)'; });
      btn.addEventListener('mouseleave', () => { btn.style.borderColor = 'rgba(129,140,248,0.45)'; btn.style.transform = ''; });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      });
      return btn;
    },

    _syncToolbar() {
      const shouldShow = this.isGrokHost() && !!this.getConversationId() && (this._config || {}).showFloatingButtons !== false;
      if (!shouldShow) {
        this._removeToolbar();
        return;
      }
      if (this._toolbarEl && this._toolbarEl.isConnected) return;
      this._removeToolbar();

      const bar = document.createElement('div');
      bar.id = this.TOOLBAR_ID;
      bar.style.cssText = 'position:fixed;right:16px;bottom:140px;z-index:2147483646;display:flex;flex-direction:column;align-items:flex-end;gap:6px;';
      bar.appendChild(this._makeButton('Copy chat', 'Copy the full conversation', this._svg([
        ['rect', { x: '9', y: '9', width: '13', height: '13', rx: '2' }],
        ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }]
      ]), () => this.copyConversation()));
      bar.appendChild(this._makeButton('Download', 'Download the full conversation (plain text or Markdown, set in BESing)', this._svg([
        ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
        ['polyline', { points: '7 10 12 15 17 10' }],
        ['line', { x1: '12', y1: '15', x2: '12', y2: '3' }]
      ]), () => this.downloadConversation()));

      (document.body || document.documentElement).appendChild(bar);
      this._toolbarEl = bar;
      this._setToolbarBusy(this._busy);
    },

    _removeToolbar() {
      if (this._toolbarEl) {
        this._toolbarEl.remove();
        this._toolbarEl = null;
      }
      const stray = document.getElementById(this.TOOLBAR_ID);
      if (stray) stray.remove();
    },

    _setToolbarBusy(busy) {
      if (!this._toolbarEl) return;
      this._toolbarEl.querySelectorAll('button').forEach(b => {
        b.disabled = busy;
        b.style.opacity = busy ? '0.55' : '1';
        b.style.cursor = busy ? 'progress' : 'pointer';
      });
    },

    toast(message, kind = 'info', durationMs = 3500) {
      this._hideToast();
      const colors = {
        ok: ['#34d399', 'rgba(52,211,153,0.45)'],
        error: ['#f87171', 'rgba(248,113,113,0.5)'],
        info: ['#93c5fd', 'rgba(147,197,253,0.45)']
      };
      const [fg, border] = colors[kind] || colors.info;
      const t = document.createElement('div');
      t.id = this.TOAST_ID;
      t.textContent = message;
      t.style.cssText = `position:fixed;top:24px;right:24px;max-width:min(420px,calc(100vw - 48px));background:#0f172a;color:${fg};border:1px solid ${border};padding:10px 16px;border-radius:10px;font:500 13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 10px 25px rgba(0,0,0,0.5);z-index:2147483647;transition:opacity 0.3s ease;`;
      (document.body || document.documentElement).appendChild(t);
      this._toastEl = t;
      if (durationMs > 0) {
        this._toastTimer = setTimeout(() => {
          t.style.opacity = '0';
          setTimeout(() => { if (this._toastEl === t) this._hideToast(); }, 300);
        }, durationMs);
      }
    },

    _hideToast() {
      if (this._toastTimer) {
        clearTimeout(this._toastTimer);
        this._toastTimer = null;
      }
      if (this._toastEl) {
        this._toastEl.remove();
        this._toastEl = null;
      }
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><path d=\"M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z\"></path><polyline points=\"9 9 12 12 15 9\"></polyline><line x1=\"12\" y1=\"6\" x2=\"12\" y2=\"12\"></line></svg>";
      mod.author = "BESing Team";
      mod.category = "Tools";
      return mod;
    })(),

    // Module: Sync History
    (() => {
      const mod = {
    id: 'browser-sync',
    name: 'Sync History',
    version: '1.3.0',
    activationMode: 'global',
    description: 'Sync tabs, groups, 7-day history, and usage across devices.',
    category: 'Sync',

    SHARED_CACHE_KEY: 'browser_sync_cache',
    SHARED_STATS_KEY: 'browser_sync_stats',
    SHARED_META_KEY: 'browser_sync_meta',
    SHARED_PENDING_KEY: 'browser_sync_pending',
    SHARED_TABS_KEY: 'browser_sync_tabs',
    SHARED_CLOSED_KEY: 'browser_sync_closed',
    SHARED_DEDUP_KEY: 'browser_sync_dedup',

    SENSITIVE_PARAMS: [
      'token', 'access_token', 'id_token', 'refresh_token', 'auth', 'auth_token',
      'key', 'apikey', 'api_key', 'secret', 'password', 'passwd', 'pwd',
      'session', 'sessionid', 'session_id', 'sid', 'code', 'state', 'sig',
      'signature', 'jwt', 'bearer', 'oauth', 'nonce', 'csrf', 'xsrf',
      'credential', 'credentials', 'private_key', 'client_secret'
    ],
    TRACKING_PARAMS: [
      'fbclid', 'gclid', 'dclid', 'msclkid', 'mc_cid', 'mc_eid',
      'ref_src', 'ref_url', 'igshid', 'sxsrf', 'ved', 'ei'
    ],

    _config: null,
    _active: false,
    _tabId: null,
    _lastUrl: '',
    _lastActivityTs: 0,
    _activeSegmentStart: 0,
    _usageTimer: null,
    _pullCheckTimer: null,
    _visitDelayTimer: null,
    _boundVisibility: null,
    _boundPageHide: null,
    _boundBeforeUnload: null,
    _boundPageShow: null,
    _boundActivity: null,
    _boundRouteChange: null,
    _origPushState: null,
    _origReplaceState: null,
    _pushInFlight: false,
    _pullInFlight: false,
    _pageHidingAt: 0,
    _lastTabRefreshTs: 0,
    _lastTabCount: 0,
    _lastClosedCount: 0,

    // -----------------------------------------------------------------------
    // Runtime & Helpers
    // -----------------------------------------------------------------------

    _getCloudConfig() {
      const cfg = this._config || {};
      const mgr = this._manager();
      const cloud = (mgr && mgr.cloud && typeof mgr.cloud.getConfig === 'function')
        ? mgr.cloud.getConfig()
        : {};
      return {
        syncLink: (cloud.syncLink && String(cloud.syncLink).trim()) || (cfg.syncLink && String(cfg.syncLink).trim()) || '',
        deviceName: (cloud.deviceName && String(cloud.deviceName).trim()) || (cfg.deviceName && String(cfg.deviceName).trim()) || this.defaultDeviceName(),
        accountLabel: (cloud.accountLabel && String(cloud.accountLabel).trim()) || (cfg.accountLabel && String(cfg.accountLabel).trim()) || ''
      };
    },

    _manager() {
      const inst = (typeof window !== 'undefined' && window.__BESING_INSTANCE__) ||
                   (typeof unsafeWindow !== 'undefined' && unsafeWindow.__BESING_INSTANCE__);
      return inst && !inst.disposed ? inst : null;
    },

    isExtensionMode() {
      if (typeof GM_getValue === 'function' && typeof GM_setValue === 'function') return false;
      return typeof chrome !== 'undefined'
        && !!chrome.runtime
        && typeof chrome.runtime.id === 'string'
        && chrome.runtime.id.length > 0
        && typeof chrome.runtime.sendMessage === 'function'
        && !!chrome.storage
        && !!chrome.storage.local;
    },

    _sendExt(msg) {
      return new Promise((resolve) => {
        if (!this.isExtensionMode()) {
          resolve({ ok: false, error: 'Not in extension mode' });
          return;
        }
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve({ ok: false, error: 'Extension background worker timed out' });
          }
        }, 12000);
        try {
          chrome.runtime.sendMessage(msg, (resp) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (chrome.runtime && chrome.runtime.lastError) {
              resolve({ ok: false, error: chrome.runtime.lastError.message });
            } else {
              resolve(resp || { ok: false, error: 'Empty response from background worker' });
            }
          });
        } catch (e) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({ ok: false, error: e.message || String(e) });
          }
        }
      });
    },

    async _readShared(key, fallback) {
      const mgr = this._manager();
      if (mgr && typeof mgr.readSharedState === 'function') {
        try {
          const val = await mgr.readSharedState(key, fallback);
          return val !== undefined ? val : fallback;
        } catch (e) {}
      }
      if (typeof GM_getValue === 'function') {
        try {
          const raw = GM_getValue('shared_' + key, undefined);
          if (raw !== undefined) return raw;
        } catch (e) {}
      }
      try {
        const s = window.localStorage.getItem('besing_shared_' + key);
        return s ? JSON.parse(s) : fallback;
      } catch (e) {
        return fallback;
      }
    },

    async _writeShared(key, val) {
      const mgr = this._manager();
      if (mgr && typeof mgr.writeSharedState === 'function') {
        try {
          await mgr.writeSharedState(key, val);
          return true;
        } catch (e) {}
      }
      if (typeof GM_setValue === 'function') {
        try {
          GM_setValue('shared_' + key, val);
          return true;
        } catch (e) {}
      }
      try {
        window.localStorage.setItem('besing_shared_' + key, JSON.stringify(val));
        return true;
      } catch (e) {
        return false;
      }
    },

    _b64UrlEncode(str) {
      const bytes = new TextEncoder().encode(String(str || ''));
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },

    _b64UrlDecode(str) {
      let b64 = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    },

    parseSyncLink(raw) {
      const s = String(raw || '').trim();
      if (!s) return null;
      try {
        let payloadStr = s;
        if (s.startsWith('besing-sync://')) {
          payloadStr = this._b64UrlDecode(s.slice('besing-sync://'.length));
        } else if (!s.startsWith('{')) {
          return null;
        }
        const obj = JSON.parse(payloadStr);
        const url = String(obj.u || obj.url || '').trim().replace(/\/+$/, '');
        const key = String(obj.k || obj.anonKey || obj.key || '').trim();
        const secret = String(obj.s || obj.secret || '').trim();
        if (!url || !key || !secret || secret.length < 16) return null;
        const isHttps = url.startsWith('https://');
        const isLocalTest = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(url);
        if (!isHttps && !isLocalTest) return null;
        return { url, key, secret };
      } catch (e) {
        return null;
      }
    },

    buildSyncLink(url, anonKey, secret) {
      const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
      const cleanKey = String(anonKey || '').trim();
      const cleanSecret = String(secret || '').trim();
      if (!cleanUrl || !cleanKey || cleanSecret.length < 16) return null;
      return 'besing-sync://' + this._b64UrlEncode(JSON.stringify({ v: 1, u: cleanUrl, k: cleanKey, s: cleanSecret }));
    },

    generateRandomSecret() {
      const bytes = new Uint8Array(32);
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        crypto.getRandomValues(bytes);
      } else {
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
      }
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },

    async sha256Hex(text) {
      const bytes = new TextEncoder().encode(String(text || ''));
      if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
        try {
          const digest = await crypto.subtle.digest('SHA-256', bytes);
          return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
        } catch (e) {}
      }
      // Pure JS SHA-256 fallback for non-HTTPS contexts (e.g. local demo server).
      const K = [
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
      ];
      let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
      const bitLen = bytes.length * 8;
      const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
      const buf = new Uint8Array(paddedLen);
      buf.set(bytes);
      buf[bytes.length] = 0x80;
      const view = new DataView(buf.buffer);
      view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
      view.setUint32(paddedLen - 4, bitLen >>> 0, false);
      const w = new Uint32Array(64);
      const rotr = (x, n) => (x >>> n) | (x << (32 - n));
      for (let off = 0; off < paddedLen; off += 64) {
        for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
        for (let i = 16; i < 64; i++) {
          const s0 = rotr(w[i-15], 7) ^ rotr(w[i-15], 18) ^ (w[i-15] >>> 3);
          const s1 = rotr(w[i-2], 17) ^ rotr(w[i-2], 19) ^ (w[i-2] >>> 10);
          w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0;
        }
        let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
        for (let i = 0; i < 64; i++) {
          const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
          const ch = (e & f) ^ (~e & g);
          const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
          const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
          const maj = (a & b) ^ (a & c) ^ (b & c);
          const t2 = (S0 + maj) >>> 0;
          h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
        }
        h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
        h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
      }
      return [h0,h1,h2,h3,h4,h5,h6,h7].map(v => v.toString(16).padStart(8, '0')).join('');
    },

    async generateSetupBundle(supabaseUrl, anonKey, retentionDays = 7) {
      const cleanUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
      const cleanKey = String(anonKey || '').trim();
      const isHttps = cleanUrl.startsWith('https://');
      const isLocal = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(cleanUrl);
      if (!cleanUrl || (!isHttps && !isLocal)) {
        return { ok: false, error: 'Supabase URL must start with https://' };
      }
      if (!cleanKey || cleanKey.length < 16) {
        return { ok: false, error: 'Paste your Supabase publishable/anon key (never the service_role key).' };
      }
      const secret = this.generateRandomSecret();
      const spaceHash = await this.sha256Hex(secret);
      const syncLink = this.buildSyncLink(cleanUrl, cleanKey, secret);
      const days = Math.max(1, Math.min(90, Number(retentionDays) || 7));
      const sql = `insert into public.besing_sync_spaces (space_hash, label, retention_days)\nvalues ('${spaceHash}', 'personal', ${days})\non conflict (space_hash) do nothing;`;
      return { ok: true, syncLink, spaceHash, sql };
    },

    detectBrowser() {
      const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      if (/EdgiOS|EdgA|Edg\//i.test(ua)) return 'edge';
      if (/CriOS/i.test(ua)) return 'chrome';
      if (/FxiOS|Firefox\//i.test(ua)) return 'firefox';
      if (/OPR\/|OPiOS/i.test(ua)) return 'opera';
      if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return 'safari';
      if (/Chrome\//i.test(ua)) return 'chrome';
      return 'browser';
    },

    detectPlatform() {
      const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      const maxTouch = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) ? navigator.maxTouchPoints : 0;
      if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && maxTouch > 1)) return 'ipados';
      if (/iPhone|iPod/i.test(ua)) return 'ios';
      if (/Android/i.test(ua)) return 'android';
      if (/Windows/i.test(ua)) return 'windows';
      if (/Macintosh|Mac OS/i.test(ua)) return 'macos';
      if (/Linux/i.test(ua)) return 'linux';
      return 'web';
    },

    defaultDeviceName() {
      const p = this.detectPlatform();
      if (p === 'ios') return 'iPhone';
      if (p === 'ipados') return 'iPad';
      if (p === 'windows') return 'Windows-PC';
      if (p === 'macos') return 'Mac';
      if (p === 'android') return 'Android';
      return 'Device';
    },

    _todayStr() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },

    _parseExcludeHosts(cfg) {
      const raw = (cfg && typeof cfg.excludeHosts === 'string') ? cfg.excludeHosts : '';
      return raw.split(/[\s,;]+/).map(h => h.trim().toLowerCase()).filter(Boolean);
    },

    sanitizeUrl(rawUrl, excludeList = []) {
      if (!rawUrl || typeof rawUrl !== 'string') return null;
      let parsed;
      try { parsed = new URL(rawUrl.trim()); } catch (e) { return null; }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      const host = (parsed.hostname || '').toLowerCase();
      if (!host) return null;
      for (let i = 0; i < excludeList.length; i++) {
        const rule = excludeList[i];
        if (host === rule || host.endsWith('.' + rule)) return null;
      }
      parsed.username = '';
      parsed.password = '';
      parsed.hash = '';

      const sens = new Set(this.SENSITIVE_PARAMS);
      const track = new Set(this.TRACKING_PARAMS);
      const del = [];
      parsed.searchParams.forEach((_, k) => {
        const lk = k.toLowerCase();
        if (sens.has(lk) || track.has(lk) || lk.startsWith('utm_')) del.push(k);
      });
      for (let i = 0; i < del.length; i++) parsed.searchParams.delete(del[i]);

      let clean = parsed.toString();
      if (clean.length > 500) clean = clean.slice(0, 500);
      return { url: clean, host: host.slice(0, 160) };
    },

    _cleanTitle(raw) {
      let s = String(raw || '').replace(/\s+/g, ' ').trim();
      if (/^https?:\/\//i.test(s)) {
        const cleaned = this.sanitizeUrl(s, []);
        s = cleaned ? cleaned.url : '';
      }
      const re = new RegExp('([?&])(' + this.SENSITIVE_PARAMS.join('|') + ')=[^&\\s#]+', 'gi');
      s = s.replace(re, '$1$2=[redacted]');
      return s.slice(0, 200);
    },

    // -----------------------------------------------------------------------
    // Userscript-Mode State & Network RPC
    // -----------------------------------------------------------------------

    async _ensureMeta() {
      let meta = await this._readShared(this.SHARED_META_KEY, null);
      if (!meta || !meta.instanceId) {
        const bytes = new Uint8Array(10);
        if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
          crypto.getRandomValues(bytes);
        } else {
          for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        const hex = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
        meta = { instanceId: 'usr-' + hex, createdAt: Date.now() };
        await this._writeShared(this.SHARED_META_KEY, meta);
      }
      return meta;
    },

    _getTabId() {
      if (this._tabId) return this._tabId;
      try {
        let id = window.sessionStorage.getItem('__besing_sync_tab_id__');
        if (!id) {
          id = 't-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
          window.sessionStorage.setItem('__besing_sync_tab_id__', id);
        }
        this._tabId = id;
        return id;
      } catch (e) {
        this._tabId = 't-' + Math.random().toString(36).slice(2, 10);
        return this._tabId;
      }
    },

    async _getCache() {
      const c = await this._readShared(this.SHARED_CACHE_KEY, null);
      if (c && typeof c === 'object') {
        return {
          devices: Array.isArray(c.devices) ? c.devices : [],
          history: Array.isArray(c.history) ? c.history : [],
          usage: Array.isArray(c.usage) ? c.usage : [],
          lastServerTime: c.lastServerTime || null,
          lastPullAt: Number(c.lastPullAt) || 0,
          lastPushAt: Number(c.lastPushAt) || 0,
          pullLockUntil: Number(c.pullLockUntil) || 0,
          lastError: c.lastError || null,
          retentionDays: Number(c.retentionDays) || 7
        };
      }
      return {
        devices: [], history: [], usage: [],
        lastServerTime: null, lastPullAt: 0, lastPushAt: 0, pullLockUntil: 0,
        lastError: null, retentionDays: 7
      };
    },

    async _recordTraffic(kind, bytesSent, bytesReceived) {
      const today = this._todayStr();
      const s = (await this._readShared(this.SHARED_STATS_KEY, null)) || {
        day: today, bytesSentToday: 0, bytesReceivedToday: 0, pushesToday: 0, pullsToday: 0,
        bytesSentTotal: 0, bytesReceivedTotal: 0, pushesTotal: 0, pullsTotal: 0
      };
      if (s.day !== today) {
        s.day = today; s.bytesSentToday = 0; s.bytesReceivedToday = 0; s.pushesToday = 0; s.pullsToday = 0;
      }
      s.bytesSentToday += bytesSent;
      s.bytesReceivedToday += bytesReceived;
      s.bytesSentTotal += bytesSent;
      s.bytesReceivedTotal += bytesReceived;
      if (kind === 'push') { s.pushesToday += 1; s.pushesTotal += 1; }
      if (kind === 'pull') { s.pullsToday += 1; s.pullsTotal += 1; }
      await this._writeShared(this.SHARED_STATS_KEY, s);
      return s;
    },

    _rpc(creds, fnName, bodyObj, trafficKind, { keepalive = false } = {}) {
      const endpoint = `${creds.url}/rest/v1/rpc/${fnName}`;
      const bodyStr = JSON.stringify(bodyObj);
      const bytesSent = new TextEncoder().encode(bodyStr).length;
      const headers = {
        'apikey': creds.key,
        'Authorization': `Bearer ${creds.key}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      };

      const doFetch = async () => {
        const opts = { method: 'POST', headers, body: bodyStr };
        if (keepalive && bytesSent < 60000) opts.keepalive = true;
        const res = await fetch(endpoint, opts);
        const text = await res.text();
        const bytesReceived = new TextEncoder().encode(text).length;
        await this._recordTraffic(trafficKind, bytesSent, bytesReceived);
        if (!res.ok) {
          let msg = `HTTP ${res.status}`;
          try { const j = JSON.parse(text); if (j && j.message) msg = `${res.status}: ${j.message}`; } catch (e) {}
          throw new Error(msg);
        }
        return text ? JSON.parse(text) : {};
      };

      // Prefer GM_xmlhttpRequest whenever available: it runs in the extension background context
      // (bypasses strict page connect-src CSP and completes even if the tab is hiding/closing).
      if (typeof GM_xmlhttpRequest !== 'function') {
        return doFetch();
      }

      return new Promise((resolve, reject) => {
        let done = false;
        try {
          GM_xmlhttpRequest({
            method: 'POST',
            url: endpoint,
            headers,
            data: bodyStr,
            timeout: 12000,
            onload: async (res) => {
              if (done) return;
              done = true;
              const text = res.responseText || '';
              const bytesReceived = new TextEncoder().encode(text).length;
              await this._recordTraffic(trafficKind, bytesSent, bytesReceived);
              if (res.status >= 200 && res.status < 300) {
                try { resolve(text ? JSON.parse(text) : {}); } catch (e) { resolve({}); }
              } else {
                let msg = `HTTP ${res.status}`;
                try { const j = JSON.parse(text); if (j && j.message) msg = `${res.status}: ${j.message}`; } catch (e) {}
                reject(new Error(msg));
              }
            },
            onerror: () => {
              if (done) return;
              done = true;
              // Fallback to native fetch (Supabase PostgREST supports CORS *).
              doFetch().then(resolve, reject);
            },
            ontimeout: () => {
              if (done) return;
              done = true;
              reject(new Error('Request timed out'));
            }
          });
        } catch (e) {
          if (!done) {
            done = true;
            doFetch().then(resolve, reject);
          }
        }
      });
    },

    _normalizeTabUrl(rawUrl) {
      if (!rawUrl || typeof rawUrl !== 'string') return '';
      try {
        const u = new URL(rawUrl.trim());
        const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : '/';
        return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${path}${u.search}`;
      } catch (e) {
        return String(rawUrl).trim().replace(/\/+$/, '');
      }
    },

    _dedupTabs(list, now = Date.now()) {
      const cutoff = now - 24 * 60 * 60 * 1000;
      const valid = (Array.isArray(list) ? list : [])
        .filter(t => t && t.url && Date.parse(t.lastActiveAt || 0) >= cutoff)
        .sort((a, b) => Date.parse(b.lastActiveAt || 0) - Date.parse(a.lastActiveAt || 0));
      const seenUrls = new Set();
      const seenIds = new Set();
      const out = [];
      for (let i = 0; i < valid.length; i++) {
        const t = valid[i];
        const norm = this._normalizeTabUrl(t.url);
        if (!norm || seenUrls.has(norm)) continue;
        if (t.id && seenIds.has(t.id)) continue;
        seenUrls.add(norm);
        if (t.id) seenIds.add(t.id);
        out.push(t);
        if (out.length >= 50) break;
      }
      return out;
    },

    debugStatus() {
      let tabsN = this._lastTabCount;
      let closedN = this._lastClosedCount;
      if (typeof GM_getValue === 'function') {
        try {
          const t = GM_getValue('shared_' + this.SHARED_TABS_KEY, null);
          const c = GM_getValue('shared_' + this.SHARED_CLOSED_KEY, null);
          if (Array.isArray(t)) tabsN = t.length;
          if (Array.isArray(c)) closedN = c.length;
        } catch (e) {}
      }
      return `bs=tabs:${tabsN},closed:${closedN}`;
    },

    async _updateActiveTabRecord(clean, title, remove = false, { activeOverride = null } = {}) {
      const tabId = this._getTabId();
      const now = Date.now();
      const normUrl = clean ? this._normalizeTabUrl(clean.url) : '';
      const list = (await this._readShared(this.SHARED_TABS_KEY, [])) || [];
      const isActive = activeOverride !== null ? Boolean(activeOverride) : (document.visibilityState === 'visible');

      const filtered = this._dedupTabs(list, now)
        .filter(t => t.id !== tabId && (!normUrl || this._normalizeTabUrl(t.url) !== normUrl))
        .map(t => (isActive && !remove && t.active) ? { ...t, active: false } : t);

      if (!remove && clean) {
        filtered.unshift({
          id: tabId,
          url: clean.url,
          title: this._cleanTitle(title || clean.host),
          groupId: '',
          windowId: '',
          active: isActive,
          pinned: false,
          lastActiveAt: new Date(now).toISOString()
        });
        this._lastTabRefreshTs = now;
      }
      const next = filtered.slice(0, 50);
      this._lastTabCount = next.length;
      await this._writeShared(this.SHARED_TABS_KEY, next);
      return next;
    },

    async _recordCurrentVisit({ forcePush = false } = {}) {
      if (!this._active || this.isExtensionMode()) return;
      const cfg = this._config || {};
      const cloud = this._getCloudConfig();
      const creds = this.parseSyncLink(cloud.syncLink);
      if (!creds) return;

      const clean = this.sanitizeUrl(window.location.href, this._parseExcludeHosts(cfg));
      if (!clean) return;
      const title = this._cleanTitle(document.title || clean.host);
      this._lastUrl = clean.url;

      await this._updateActiveTabRecord(clean, title, false);

      // Client-side 60s dedup so refreshes/SPA jitter never bloat history.
      const now = Date.now();
      const dedup = (await this._readShared(this.SHARED_DEDUP_KEY, {})) || {};
      const prevTs = Number(dedup[clean.url]) || 0;
      let queuedVisit = false;

      if (now - prevTs >= 60000) {
        dedup[clean.url] = now;
        // Trim dedup map so GM storage stays tiny.
        const keys = Object.keys(dedup);
        if (keys.length > 150) {
          for (let i = 0; i < keys.length; i++) {
            if (now - Number(dedup[keys[i]]) > 180000) delete dedup[keys[i]];
          }
        }
        await this._writeShared(this.SHARED_DEDUP_KEY, dedup);

        const pending = (await this._readShared(this.SHARED_PENDING_KEY, null)) || { history: [], usage: {} };
        if (!Array.isArray(pending.history)) pending.history = [];
        if (!pending.usage || typeof pending.usage !== 'object') pending.usage = {};

        pending.history.push({
          url: clean.url,
          host: clean.host,
          title,
          visitedAt: new Date(now).toISOString()
        });
        if (pending.history.length > 100) pending.history = pending.history.slice(-100);

        const uKey = `${this._todayStr()}|${clean.host}`;
        if (!pending.usage[uKey]) pending.usage[uKey] = { day: this._todayStr(), host: clean.host, seconds: 0, visits: 0 };
        pending.usage[uKey].visits += 1;

        await this._writeShared(this.SHARED_PENDING_KEY, pending);
        queuedVisit = true;
      }

      if ((queuedVisit && cfg.pushEveryVisit !== false) || forcePush) {
        await this._userscriptPush({ includeTabs: true });
      }
    },

    async _commitUsageSegment() {
      if (!this._activeSegmentStart || this.isExtensionMode()) return;
      const now = Date.now();
      const start = this._activeSegmentStart;
      this._activeSegmentStart = (document.visibilityState === 'visible') ? now : 0;

      // Only count time if user interacted recently (within 65s).
      const activeEnd = Math.min(now, (this._lastActivityTs || now) + 65000);
      const elapsedSec = Math.round((activeEnd - start) / 1000);
      if (elapsedSec < 2 || elapsedSec > 3600) return;

      const cfg = this._config || {};
      const clean = this.sanitizeUrl(window.location.href, this._parseExcludeHosts(cfg));
      if (!clean) return;

      const pending = (await this._readShared(this.SHARED_PENDING_KEY, null)) || { history: [], usage: {} };
      if (!Array.isArray(pending.history)) pending.history = [];
      if (!pending.usage || typeof pending.usage !== 'object') pending.usage = {};

      const uKey = `${this._todayStr()}|${clean.host}`;
      if (!pending.usage[uKey]) pending.usage[uKey] = { day: this._todayStr(), host: clean.host, seconds: 0, visits: 0 };
      pending.usage[uKey].seconds = Math.min(3600, pending.usage[uKey].seconds + elapsedSec);
      await this._writeShared(this.SHARED_PENDING_KEY, pending);
    },

    async _userscriptPush({ includeTabs = true, keepalive = false, force = false } = {}) {
      if (this._pushInFlight && !keepalive) return { ok: true, busy: true };
      const cfg = this._config || {};
      const cloud = this._getCloudConfig();
      const creds = this.parseSyncLink(cloud.syncLink);
      if (!creds) return { ok: false, skipped: true };

      this._pushInFlight = true;
      try {
        await this._commitUsageSegment();
        const meta = await this._ensureMeta();
        const pending = (await this._readShared(this.SHARED_PENDING_KEY, null)) || { history: [], usage: {} };
        const histBatch = Array.isArray(pending.history) ? pending.history.slice(0, 100) : [];
        const usageBatch = pending.usage
          ? Object.values(pending.usage).filter(u => u && (u.seconds > 0 || u.visits > 0)).slice(0, 100)
          : [];
        const rawTabs = includeTabs ? ((await this._readShared(this.SHARED_TABS_KEY, [])) || []) : null;
        const tabs = includeTabs ? this._dedupTabs(rawTabs) : null;
        if (includeTabs && Array.isArray(rawTabs) && tabs.length !== rawTabs.length) {
          await this._writeShared(this.SHARED_TABS_KEY, tabs);
        }
        const closed = includeTabs ? ((await this._readShared(this.SHARED_CLOSED_KEY, [])) || []) : null;
        if (includeTabs) {
          this._lastTabCount = tabs.length;
          this._lastClosedCount = Array.isArray(closed) ? closed.length : 0;
        }

        if (!force && !includeTabs && histBatch.length === 0 && usageBatch.length === 0) {
          return { ok: true, skipped: true };
        }

        const payload = {
          instance_id: meta.instanceId,
          device_name: cloud.deviceName,
          browser: this.detectBrowser(),
          platform: this.detectPlatform(),
          mode: 'userscript',
          account_label: cloud.accountLabel
        };
        if (includeTabs) {
          payload.tabs = (tabs || []).slice(0, 50);
          payload.closed = (closed || []).slice(0, 25);
        }
        if (histBatch.length > 0) payload.history = histBatch;
        if (usageBatch.length > 0) payload.usage = usageBatch;

        const res = await this._rpc(creds, 'besing_sync_push', {
          p_secret: creds.secret,
          p_payload: payload
        }, 'push', { keepalive });

        // Drain flushed items from pending queue.
        const latest = (await this._readShared(this.SHARED_PENDING_KEY, null)) || { history: [], usage: {} };
        latest.history = (Array.isArray(latest.history) ? latest.history : []).slice(histBatch.length);
        if (latest.usage && typeof latest.usage === 'object') {
          for (let i = 0; i < usageBatch.length; i++) {
            const u = usageBatch[i];
            const k = `${u.day}|${u.host}`;
            if (latest.usage[k]) {
              latest.usage[k].seconds = Math.max(0, latest.usage[k].seconds - u.seconds);
              latest.usage[k].visits = Math.max(0, latest.usage[k].visits - u.visits);
              if (latest.usage[k].seconds === 0 && latest.usage[k].visits === 0) delete latest.usage[k];
            }
          }
        }
        await this._writeShared(this.SHARED_PENDING_KEY, latest);

        const cache = await this._getCache();
        cache.lastPushAt = Date.now();
        cache.lastError = null;
        if (res && res.retention_days) cache.retentionDays = res.retention_days;
        await this._writeShared(this.SHARED_CACHE_KEY, cache);
        return { ok: true, res };
      } catch (err) {
        const cache = await this._getCache();
        cache.lastError = `Push failed: ${err.message || err}`;
        await this._writeShared(this.SHARED_CACHE_KEY, cache);
        return { ok: false, error: err.message || String(err) };
      } finally {
        this._pushInFlight = false;
      }
    },

    async _userscriptPull({ full = false, force = false } = {}) {
      if (this._pullInFlight) return { ok: true, busy: true };
      const cfg = this._config || {};
      const cloud = this._getCloudConfig();
      const creds = this.parseSyncLink(cloud.syncLink);
      if (!creds) return { ok: false, skipped: true };

      const cache = await this._getCache();
      const now = Date.now();
      const intervalMs = Math.max(2, Math.min(120, Number(cfg.pullIntervalMinutes) || 10)) * 60 * 1000;

      if (!force) {
        if (now - cache.lastPullAt < intervalMs) return { ok: true, skipped: true, cache };
        if (cache.pullLockUntil && now < cache.pullLockUntil) return { ok: true, skipped: true, cache };
      }

      // Cross-tab lock so opening multiple tabs at once only pulls once.
      cache.pullLockUntil = now + 20000;
      await this._writeShared(this.SHARED_CACHE_KEY, cache);

      this._pullInFlight = true;
      try {
        const deviceHashes = {};
        if (!full) {
          for (let i = 0; i < cache.devices.length; i++) {
            const d = cache.devices[i];
            if (d && d.instance_id && d.snapshot_hash) deviceHashes[d.instance_id] = d.snapshot_hash;
          }
        }

        const res = await this._rpc(creds, 'besing_sync_pull', {
          p_secret: creds.secret,
          p_since: full ? null : cache.lastServerTime,
          p_device_hashes: deviceHashes,
          p_history_limit: full ? 250 : 150
        }, 'pull');

        const prevMap = new Map(cache.devices.map(d => [d.instance_id, d]));
        const mergedDevices = [];
        for (const d of (res.devices || [])) {
          if (d.unchanged && prevMap.has(d.instance_id)) {
            const prev = prevMap.get(d.instance_id);
            mergedDevices.push({
              ...prev,
              device_name: d.device_name,
              browser: d.browser,
              platform: d.platform,
              mode: d.mode,
              account_label: d.account_label,
              snapshot_hash: d.snapshot_hash,
              updated_at: d.updated_at
            });
          } else {
            mergedDevices.push({
              instance_id: d.instance_id,
              device_name: d.device_name,
              browser: d.browser,
              platform: d.platform,
              mode: d.mode,
              account_label: d.account_label,
              tabs: Array.isArray(d.tabs) ? d.tabs : [],
              groups: Array.isArray(d.groups) ? d.groups : [],
              closed: Array.isArray(d.closed) ? d.closed : [],
              snapshot_hash: d.snapshot_hash || '',
              updated_at: d.updated_at
            });
          }
        }

        const retentionDays = Number(res.retention_days) || Number(cfg.retentionDays) || 7;
        const cutoffMs = Date.now() - retentionDays * 86400 * 1000;
        const cutoffDay = new Date(cutoffMs).toISOString().slice(0, 10);

        const histMap = new Map();
        const baseHist = full ? [] : cache.history;
        for (const h of [...(res.history || []), ...baseHist]) {
          if (!h || !h.url) continue;
          const t = Date.parse(h.visitedAt || '');
          if (Number.isFinite(t) && t < cutoffMs) continue;
          const k = h.id ? `id:${h.id}` : `${h.instance_id}|${h.url}|${Math.floor((t || 0) / 300000)}`;
          if (!histMap.has(k)) histMap.set(k, h);
        }
        const mergedHistory = Array.from(histMap.values())
          .sort((a, b) => Date.parse(b.visitedAt || 0) - Date.parse(a.visitedAt || 0))
          .slice(0, 600);

        const usageMap = new Map();
        const baseUsage = full ? [] : cache.usage;
        for (const u of baseUsage) {
          if (u && u.host && u.day >= cutoffDay) usageMap.set(`${u.instance_id}|${u.day}|${u.host}`, u);
        }
        for (const u of (res.usage || [])) {
          if (u && u.host && u.day >= cutoffDay) usageMap.set(`${u.instance_id}|${u.day}|${u.host}`, u);
        }

        const nextCache = {
          devices: mergedDevices,
          history: mergedHistory,
          usage: Array.from(usageMap.values()),
          lastServerTime: res.server_time || new Date().toISOString(),
          lastPullAt: Date.now(),
          lastPushAt: cache.lastPushAt,
          pullLockUntil: 0,
          lastError: null,
          retentionDays
        };
        await this._writeShared(this.SHARED_CACHE_KEY, nextCache);
        return { ok: true, cache: nextCache };
      } catch (err) {
        const cur = await this._getCache();
        cur.pullLockUntil = 0;
        cur.lastError = `Pull failed: ${err.message || err}`;
        await this._writeShared(this.SHARED_CACHE_KEY, cur);
        return { ok: false, error: err.message || String(err) };
      } finally {
        this._pullInFlight = false;
      }
    },

    // -----------------------------------------------------------------------
    // Public API for BESing Manager UI (works in both Extension & Userscript mode)
    // -----------------------------------------------------------------------

    async getState() {
      if (this.isExtensionMode()) {
        return await this._sendExt({ type: 'besing-sync:get-state' });
      }
      const cloud = this._getCloudConfig();
      const meta = await this._ensureMeta();
      const cache = await this._getCache();
      const stats = await this._readShared(this.SHARED_STATS_KEY, null);
      return {
        ok: true,
        mode: 'userscript',
        instanceId: meta.instanceId,
        detectedEmail: '',
        browser: this.detectBrowser(),
        platform: this.detectPlatform(),
        configured: Boolean(this.parseSyncLink(cloud.syncLink)),
        enabled: this._active,
        cache,
        stats
      };
    },

    async syncNow(full = false) {
      if (this.isExtensionMode()) {
        return await this._sendExt({ type: 'besing-sync:sync-now', full });
      }
      if (!this._active) {
        return { ok: false, error: 'Sync History is OFF. Turn it ON to sync.', cache: await this._getCache(), stats: await this._readShared(this.SHARED_STATS_KEY, null) };
      }
      if (!this.parseSyncLink(this._getCloudConfig().syncLink)) {
        return { ok: false, error: 'Cloud DB not linked. Paste Sync Link in Settings.', cache: await this._getCache(), stats: await this._readShared(this.SHARED_STATS_KEY, null) };
      }
      const clean = this.sanitizeUrl(window.location.href, this._parseExcludeHosts(this._config || {}));
      if (clean) {
        await this._updateActiveTabRecord(clean, document.title || clean.host, false);
      }
      const pushRes = await this._userscriptPush({ includeTabs: true, force: true });
      const pullRes = await this._userscriptPull({ full, force: true });
      const stats = await this._readShared(this.SHARED_STATS_KEY, null);
      return {
        ok: Boolean(pullRes.ok),
        error: (pullRes && pullRes.error) || (pushRes && pushRes.error) || null,
        cache: (pullRes && pullRes.cache) || await this._getCache(),
        stats
      };
    },

    async testConnection(syncLink) {
      if (this.isExtensionMode()) {
        return await this._sendExt({ type: 'besing-sync:test-connection', syncLink });
      }
      const creds = this.parseSyncLink(syncLink);
      if (!creds) {
        return { ok: false, error: 'Invalid Sync Link format (must be besing-sync://... with HTTPS URL, API key, and secret >= 16 chars).' };
      }
      const t0 = Date.now();
      try {
        const res = await this._rpc(creds, 'besing_sync_pull', {
          p_secret: creds.secret,
          p_since: null,
          p_device_hashes: {},
          p_history_limit: 5
        }, 'pull');
        return {
          ok: true,
          latencyMs: Date.now() - t0,
          deviceCount: Array.isArray(res.devices) ? res.devices.length : 0,
          retentionDays: res.retention_days || 7
        };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    },

    async openTab(url) {
      const clean = this.sanitizeUrl(url, []);
      if (!clean) return { ok: false, error: 'Invalid URL' };
      if (this.isExtensionMode()) {
        return await this._sendExt({ type: 'besing-sync:open-tab', url: clean.url, active: true });
      }
      try {
        window.open(clean.url, '_blank', 'noopener,noreferrer');
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    async openGroup(title, color, urls) {
      const cleanUrls = (Array.isArray(urls) ? urls : [])
        .map(u => this.sanitizeUrl(u, []))
        .filter(Boolean)
        .map(x => x.url)
        .slice(0, 30);
      if (cleanUrls.length === 0) return { ok: false, error: 'No valid URLs' };
      if (this.isExtensionMode()) {
        return await this._sendExt({ type: 'besing-sync:open-group', title, color, urls: cleanUrls });
      }
      // In userscript/Safari mode, attempt to open up to 10 tabs in the same click gesture.
      let opened = 0;
      const batch = cleanUrls.slice(0, 10);
      for (let i = 0; i < batch.length; i++) {
        try {
          const w = window.open(batch[i], '_blank', 'noopener,noreferrer');
          if (w) opened++;
        } catch (e) {}
      }
      if (opened === 0) {
        try { window.open(batch[0], '_blank', 'noopener,noreferrer'); opened = 1; } catch (e) {}
      }
      return { ok: true, opened, total: cleanUrls.length, userscriptPopupNote: opened < cleanUrls.length };
    },

    async deleteDevice(instanceId) {
      if (this.isExtensionMode()) {
        return await this._sendExt({ type: 'besing-sync:delete-device', instanceId });
      }
      const creds = this.parseSyncLink(this._getCloudConfig().syncLink);
      if (!creds) return { ok: false, error: 'Not configured' };
      try {
        await this._rpc(creds, 'besing_sync_delete_device', {
          p_secret: creds.secret,
          p_instance_id: String(instanceId || '')
        }, 'push');
        const pullRes = await this._userscriptPull({ full: true, force: true });
        return { ok: true, cache: pullRes.cache || await this._getCache() };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    },

    async setRetentionDays(days) {
      const d = Math.max(1, Math.min(90, Number(days) || 7));
      if (this.isExtensionMode()) {
        return await this._sendExt({ type: 'besing-sync:set-retention', days: d });
      }
      const creds = this.parseSyncLink(this._getCloudConfig().syncLink);
      if (!creds) return { ok: false, error: 'Not configured' };
      try {
        const res = await this._rpc(creds, 'besing_sync_set_retention', {
          p_secret: creds.secret,
          p_retention_days: d
        }, 'push');
        const pullRes = await this._userscriptPull({ full: true, force: true });
        return { ok: true, pruned: res.pruned || 0, retentionDays: res.retention_days || d, cache: pullRes.cache || await this._getCache() };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    },

    // -----------------------------------------------------------------------
    // Lifecycle: init, onConfigChange, destroy
    // -----------------------------------------------------------------------

    init(config = {}) {
      this.destroy();
      this._config = config || {};
      this._active = true;

      // Extension mode delegates background syncing to background.js so tabs do not duplicate traffic.
      if (this.isExtensionMode()) return;

      this._lastActivityTs = Date.now();
      this._activeSegmentStart = (document.visibilityState === 'visible') ? Date.now() : 0;

      // Record initial visit once page title has settled, and pull if >= interval has elapsed.
      this._visitDelayTimer = setTimeout(async () => {
        if (!this._active) return;
        await this._recordCurrentVisit();
        await this._userscriptPull({ full: false, force: false });
      }, 1200);

      // Track user activity for accurate foreground usage time (ignores AFK open tabs).
      this._boundActivity = () => {
        this._lastActivityTs = Date.now();
      };
      ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(ev => {
        window.addEventListener(ev, this._boundActivity, { passive: true });
      });

      // Visibility change: flush usage + mark inactive when hiding; refresh active tab + check pull when returning.
      this._boundVisibility = async () => {
        if (!this._active) return;
        const cfg = this._config || {};
        const clean = this.sanitizeUrl(window.location.href, this._parseExcludeHosts(cfg));
        if (document.visibilityState === 'hidden') {
          // Do not race with or overwrite a pagehide/close removal that just ran.
          if (Date.now() - this._pageHidingAt < 2000) return;
          if (clean) {
            await this._updateActiveTabRecord(clean, document.title || clean.host, false, { activeOverride: false });
          }
          await this._userscriptPush({ includeTabs: true, keepalive: true });
        } else {
          this._pageHidingAt = 0;
          this._lastActivityTs = Date.now();
          this._activeSegmentStart = Date.now();
          if (clean) {
            await this._updateActiveTabRecord(clean, document.title || clean.host, false, { activeOverride: true });
          }
          await this._userscriptPull({ full: false, force: false });
        }
      };
      document.addEventListener('visibilitychange', this._boundVisibility);

      // Best-effort flush on tab close / page exit: synchronously remove this tab from open list
      // (matching by tabId OR canonical URL), append to recently closed, and dispatch a push via
      // GM_xmlhttpRequest (bypasses strict page CSP & survives tab unload) with keepalive fetch fallback.
      const handlePageExit = () => {
        if (!this._active) return;
        const now = Date.now();
        if (now - this._pageHidingAt < 1500) return;
        this._pageHidingAt = now;
        if (this._visitDelayTimer) {
          clearTimeout(this._visitDelayTimer);
          this._visitDelayTimer = null;
        }

        const tabId = this._getTabId();
        const cfg = this._config || {};
        const cloud = this._getCloudConfig();
        const creds = this.parseSyncLink(cloud.syncLink);
        const clean = this.sanitizeUrl(window.location.href, this._parseExcludeHosts(cfg));
        const normUrl = clean ? this._normalizeTabUrl(clean.url) : '';

        const dispatchClosePush = (meta, nextTabs, nextClosed) => {
          if (!creds || !meta || !meta.instanceId) return;
          const endpoint = `${creds.url}/rest/v1/rpc/besing_sync_push`;
          const headers = {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'apikey': creds.key,
            'Authorization': `Bearer ${creds.key}`
          };
          const payload = {
            instance_id: meta.instanceId,
            device_name: cloud.deviceName,
            browser: this.detectBrowser(),
            platform: this.detectPlatform(),
            mode: 'userscript',
            account_label: cloud.accountLabel,
            tabs: nextTabs,
            closed: nextClosed
          };
          const bodyStr = JSON.stringify({ p_secret: creds.secret, p_payload: payload });
          const sendKeepaliveFetch = () => {
            if (typeof fetch !== 'function') return;
            try {
              const opts = { method: 'POST', headers, body: bodyStr };
              if (bodyStr.length < 60000) opts.keepalive = true;
              fetch(endpoint, opts).catch(() => {});
            } catch (e) {}
          };
          if (typeof GM_xmlhttpRequest === 'function') {
            try {
              GM_xmlhttpRequest({
                method: 'POST',
                url: endpoint,
                headers,
                data: bodyStr,
                timeout: 8000,
                onerror: sendKeepaliveFetch
              });
              return;
            } catch (e) {}
          }
          sendKeepaliveFetch();
        };

        const hasSyncGM = typeof GM_getValue === 'function' && typeof GM_setValue === 'function';
        if (hasSyncGM) {
          try {
            const tabsKey = 'shared_' + this.SHARED_TABS_KEY;
            const closedKey = 'shared_' + this.SHARED_CLOSED_KEY;
            const metaKey = 'shared_' + this.SHARED_META_KEY;
            const curTabs = GM_getValue(tabsKey, []);
            const curClosed = GM_getValue(closedKey, []);
            const meta = GM_getValue(metaKey, null);
            const isAsyncShim = (curTabs && typeof curTabs.then === 'function')
              || (curClosed && typeof curClosed.then === 'function')
              || (meta && typeof meta.then === 'function');
            if (!isAsyncShim) {
              const nextTabs = this._dedupTabs(curTabs || [], now)
                .filter(t => t.id !== tabId && (!normUrl || this._normalizeTabUrl(t.url) !== normUrl))
                .slice(0, 50);
              GM_setValue(tabsKey, nextTabs);

              let nextClosed = (Array.isArray(curClosed) ? curClosed : [])
                .filter(c => c && (!normUrl || this._normalizeTabUrl(c.url) !== normUrl));
              if (clean) {
                nextClosed.unshift({
                  url: clean.url,
                  title: this._cleanTitle(document.title || clean.host),
                  closedAt: new Date(now).toISOString()
                });
              }
              nextClosed = nextClosed.slice(0, 25);
              GM_setValue(closedKey, nextClosed);
              this._lastTabCount = nextTabs.length;
              this._lastClosedCount = nextClosed.length;

              dispatchClosePush(meta, nextTabs, nextClosed);
              return;
            }
          } catch (e) {}
        }

        // Async fallback when synchronous GM_* is unavailable
        (async () => {
          const nextTabs = await this._updateActiveTabRecord(clean, document.title || '', true);
          let nextClosed = (await this._readShared(this.SHARED_CLOSED_KEY, [])) || [];
          if (clean) {
            nextClosed = [
              { url: clean.url, title: this._cleanTitle(document.title || clean.host), closedAt: new Date(now).toISOString() },
              ...nextClosed.filter(c => c && (!normUrl || this._normalizeTabUrl(c.url) !== normUrl))
            ].slice(0, 25);
            await this._writeShared(this.SHARED_CLOSED_KEY, nextClosed);
          }
          this._lastClosedCount = nextClosed.length;
          const meta = await this._ensureMeta();
          dispatchClosePush(meta, nextTabs, nextClosed);
        })().catch(() => {});
      };
      this._boundPageHide = handlePageExit;
      this._boundBeforeUnload = handlePageExit;
      window.addEventListener('pagehide', this._boundPageHide);
      window.addEventListener('beforeunload', this._boundBeforeUnload);

      // Restore tab into open list if Safari/Mobile Edge brings it back from back/forward cache (bfcache).
      this._boundPageShow = async (e) => {
        if (!this._active) return;
        if (!(e && e.persisted) && !this._pageHidingAt) return;
        this._pageHidingAt = 0;
        const cfg = this._config || {};
        const clean = this.sanitizeUrl(window.location.href, this._parseExcludeHosts(cfg));
        if (!clean) return;
        const normUrl = this._normalizeTabUrl(clean.url);
        await this._updateActiveTabRecord(clean, document.title || clean.host, false, { activeOverride: true });
        const curClosed = (await this._readShared(this.SHARED_CLOSED_KEY, [])) || [];
        const filteredClosed = (Array.isArray(curClosed) ? curClosed : [])
          .filter(c => c && this._normalizeTabUrl(c.url) !== normUrl);
        if (filteredClosed.length !== curClosed.length) {
          await this._writeShared(this.SHARED_CLOSED_KEY, filteredClosed);
          this._lastClosedCount = filteredClosed.length;
        }
        await this._userscriptPush({ includeTabs: true });
      };
      window.addEventListener('pageshow', this._boundPageShow);

      // SPA route change detection (popstate, hashchange, history.pushState).
      this._boundRouteChange = () => {
        if (!this._active) return;
        if (window.location.href !== this._lastUrl) {
          setTimeout(() => {
            if (this._active) this._recordCurrentVisit();
          }, 500);
        }
      };
      window.addEventListener('popstate', this._boundRouteChange);
      window.addEventListener('hashchange', this._boundRouteChange);

      try {
        if (window.history && typeof window.history.pushState === 'function') {
          this._origPushState = window.history.pushState;
          const self = this;
          window.history.pushState = function (...args) {
            const ret = self._origPushState.apply(this, args);
            self._boundRouteChange();
            return ret;
          };
        }
      } catch (e) {}

      // Periodic 60s tick: commit usage, keep active tab fresh, and check whether 10-minute auto-pull is due.
      this._usageTimer = setInterval(async () => {
        if (!this._active || document.visibilityState !== 'visible') return;
        await this._commitUsageSegment();
        const now = Date.now();
        if (now - this._lastTabRefreshTs >= 5 * 60 * 1000) {
          const clean = this.sanitizeUrl(window.location.href, this._parseExcludeHosts(this._config || {}));
          if (clean) await this._updateActiveTabRecord(clean, document.title || clean.host, false, { activeOverride: true });
        }
        const pending = await this._readShared(this.SHARED_PENDING_KEY, null);
        const hasPendingUsage = pending && pending.usage && Object.values(pending.usage).some(u => u && u.seconds >= 30);
        if (hasPendingUsage || (pending && Array.isArray(pending.history) && pending.history.length > 0)) {
          await this._userscriptPush({ includeTabs: false });
        }
        await this._userscriptPull({ full: false, force: false });
      }, 60000);
    },

    onConfigChange(newConfig) {
      const prevLink = (this._config && this._config.syncLink) || '';
      const nextLink = (newConfig && newConfig.syncLink) || '';
      this._config = newConfig || {};
      if (!this._active || this.isExtensionMode()) return;
      if (nextLink && nextLink !== prevLink) {
        this._userscriptPull({ full: true, force: true }).catch(() => {});
      }
    },

    destroy() {
      this._active = false;
      this._pageHidingAt = 0;
      if (this._visitDelayTimer) { clearTimeout(this._visitDelayTimer); this._visitDelayTimer = null; }
      if (this._usageTimer) { clearInterval(this._usageTimer); this._usageTimer = null; }
      if (this._pullCheckTimer) { clearInterval(this._pullCheckTimer); this._pullCheckTimer = null; }
      if (this._boundVisibility) {
        document.removeEventListener('visibilitychange', this._boundVisibility);
        this._boundVisibility = null;
      }
      if (this._boundPageHide) {
        window.removeEventListener('pagehide', this._boundPageHide);
        this._boundPageHide = null;
      }
      if (this._boundBeforeUnload) {
        window.removeEventListener('beforeunload', this._boundBeforeUnload);
        this._boundBeforeUnload = null;
      }
      if (this._boundPageShow) {
        window.removeEventListener('pageshow', this._boundPageShow);
        this._boundPageShow = null;
      }
      if (this._boundActivity) {
        ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(ev => {
          window.removeEventListener(ev, this._boundActivity);
        });
        this._boundActivity = null;
      }
      if (this._boundRouteChange) {
        window.removeEventListener('popstate', this._boundRouteChange);
        window.removeEventListener('hashchange', this._boundRouteChange);
        this._boundRouteChange = null;
      }
      if (this._origPushState) {
        try { window.history.pushState = this._origPushState; } catch (e) {}
        this._origPushState = null;
      }
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><polyline points=\"23 4 23 10 17 10\"></polyline><polyline points=\"1 20 1 14 7 14\"></polyline><path d=\"M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15\"></path></svg>";
      mod.author = "BESing Team";
      mod.category = "Sync";
      return mod;
    })(),

    // Module: Sync Setting
    (() => {
      const mod = {
    id: 'settings-sync',
    name: 'Sync Setting',
    version: '1.2.0',
    activationMode: 'global',
    description: 'Sync script modes, configs, site rules, and theme across devices.',
    category: 'Sync',

    NAMESPACE: 'settings',
    META_KEY: 'settings_sync_meta',
    EXCLUDED_SCRIPTS: ['settings-sync'],

    _config: null,
    _active: false,
    _syncing: false,
    _debounceTimer: null,
    _pollTimer: null,
    _boundMutated: null,
    _boundVisible: null,

    _manager() {
      const inst = (typeof window !== 'undefined' && window.__BESING_INSTANCE__) ||
                   (typeof unsafeWindow !== 'undefined' && unsafeWindow.__BESING_INSTANCE__);
      return inst && !inst.disposed ? inst : null;
    },

    async _readMeta() {
      const mgr = this._manager();
      const fallback = { lastServerTime: null, lastSyncAt: 0, lockUntil: 0, lastError: null, recentLog: [] };
      if (!mgr || typeof mgr.readSharedState !== 'function') return fallback;
      const m = await mgr.readSharedState(this.META_KEY, null);
      if (m && typeof m === 'object') {
        return Object.assign({}, fallback, m, { recentLog: Array.isArray(m.recentLog) ? m.recentLog : [] });
      }
      return fallback;
    },

    async _writeMeta(meta) {
      const mgr = this._manager();
      if (!mgr || typeof mgr.writeSharedState !== 'function') return;
      await mgr.writeSharedState(this.META_KEY, meta);
    },

    _collectLocalEntries(mgr, cfg, onlySinceMs = 0) {
      const st = mgr.storage;
      const tsMap = (st && st.settingsTimestamps && typeof st.settingsTimestamps === 'object') ? st.settingsTimestamps : {};
      const cloud = (mgr.cloud && typeof mgr.cloud.getConfig === 'function') ? mgr.cloud.getConfig() : {};
      const sender = (cloud.deviceName || 'Device').slice(0, 80);
      const entries = [];

      const syncModes = cfg.syncModes !== false;
      const syncConfigs = cfg.syncConfigs !== false;
      const syncSites = cfg.syncSites !== false;
      const syncTheme = cfg.syncTheme !== false;

      const pushEntry = (key, value, deleted = false) => {
        const ts = Number(tsMap[key]) || 0;
        // Skip untouched defaults unless we have a real timestamp or explicit tombstone.
        if (ts <= 0) return;
        if (onlySinceMs > 0 && ts <= onlySinceMs) return;
        entries.push({ key, value: deleted ? null : value, deleted, updated_ms: ts, updated_by: sender });
      };

      if (syncModes) {
        const enabled = st.enabledScripts || {};
        const seenIds = new Set([...Object.keys(enabled), ...Object.keys(tsMap).filter(k => k.startsWith('enabled:')).map(k => k.slice(8))]);
        seenIds.forEach(id => {
          if (!id || this.EXCLUDED_SCRIPTS.includes(id)) return;
          pushEntry(`enabled:${id}`, Boolean(enabled[id]), false);
        });
      }

      if (syncConfigs) {
        const cfgs = st.scriptConfigs || {};
        const seenIds = new Set([...Object.keys(cfgs), ...Object.keys(tsMap).filter(k => k.startsWith('config:')).map(k => k.slice(7))]);
        seenIds.forEach(id => {
          if (!id || this.EXCLUDED_SCRIPTS.includes(id)) return;
          const raw = cfgs[id];
          if (raw && typeof raw === 'object') {
            // Never sync device-local connection secrets or device labels inside script configs.
            const clean = Object.assign({}, raw);
            if (id === 'browser-sync') {
              delete clean.syncLink;
              delete clean.deviceName;
              delete clean.accountLabel;
            }
            pushEntry(`config:${id}`, clean, false);
          } else {
            pushEntry(`config:${id}`, null, true);
          }
        });
      }

      if (syncSites) {
        const rules = st.siteRules || {};
        const seenHosts = new Set([...Object.keys(rules), ...Object.keys(tsMap).filter(k => k.startsWith('site:')).map(k => k.slice(5))]);
        seenHosts.forEach(host => {
          if (!host) return;
          const rule = rules[host];
          if (rule && typeof rule === 'object') {
            pushEntry(`site:${host}`, rule, false);
          } else {
            pushEntry(`site:${host}`, null, true);
          }
        });
      }

      if (syncTheme) {
        const theme = (st.settings && st.settings.theme) ? String(st.settings.theme) : null;
        if (theme) pushEntry('ui:theme', theme, false);
      }

      return entries.slice(0, 100);
    },

    async _applyRemoteEntries(mgr, cfg, remoteEntries) {
      if (!Array.isArray(remoteEntries) || remoteEntries.length === 0) return { applied: 0, logLines: [] };
      const st = mgr.storage;
      if (!st.settingsTimestamps || typeof st.settingsTimestamps !== 'object') st.settingsTimestamps = {};

      const syncModes = cfg.syncModes !== false;
      const syncConfigs = cfg.syncConfigs !== false;
      const syncSites = cfg.syncSites !== false;
      const syncTheme = cfg.syncTheme !== false;

      let applied = 0;
      let rulesTouched = false;
      let settingsTouched = false;
      const logLines = [];

      for (let i = 0; i < remoteEntries.length; i++) {
        const e = remoteEntries[i];
        if (!e || typeof e.key !== 'string') continue;
        const remoteMs = Number(e.updated_ms) || 0;
        const localMs = Number(st.settingsTimestamps[e.key]) || 0;
        if (remoteMs <= localMs) continue;

        const key = e.key;
        const deleted = Boolean(e.deleted);
        const val = e.value;
        let didApply = false;

        if (key.startsWith('enabled:') && syncModes) {
          const id = key.slice(8);
          if (id && !this.EXCLUDED_SCRIPTS.includes(id)) {
            if (!st.enabledScripts) st.enabledScripts = {};
            st.enabledScripts[id] = Boolean(val);
            rulesTouched = true;
            didApply = true;
          }
        } else if (key.startsWith('config:') && syncConfigs) {
          const id = key.slice(7);
          if (id && !this.EXCLUDED_SCRIPTS.includes(id)) {
            if (!st.scriptConfigs) st.scriptConfigs = {};
            if (deleted || !val || typeof val !== 'object') {
              delete st.scriptConfigs[id];
            } else {
              const clean = Object.assign({}, val);
              if (id === 'browser-sync') {
                delete clean.syncLink;
                delete clean.deviceName;
                delete clean.accountLabel;
              }
              st.scriptConfigs[id] = clean;
            }
            rulesTouched = true;
            didApply = true;
          }
        } else if (key.startsWith('site:') && syncSites) {
          const host = key.slice(5);
          if (host) {
            if (!st.siteRules) st.siteRules = {};
            if (deleted || !val || typeof val !== 'object') {
              delete st.siteRules[host];
            } else {
              st.siteRules[host] = val;
            }
            rulesTouched = true;
            didApply = true;
          }
        } else if (key === 'ui:theme' && syncTheme) {
          if (typeof val === 'string' && val) {
            if (!st.settings) st.settings = {};
            st.settings.theme = val;
            settingsTouched = true;
            didApply = true;
          }
        }

        if (didApply) {
          st.settingsTimestamps[key] = remoteMs;
          applied++;
          const who = e.updated_by ? ` from ${e.updated_by}` : '';
          const timeStr = new Date(remoteMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          logLines.push(`${key}${deleted ? ' (removed)' : ''}${who} @ ${timeStr}`);
        }
      }

      if (applied > 0) {
        await st.persistFromCloudMerge({ rulesTouched, settingsTouched });
        if (rulesTouched && typeof mgr.refreshCurrentSiteModules === 'function') {
          mgr.refreshCurrentSiteModules({ fromSync: true });
        }
        if (settingsTouched && mgr.widgetEl && typeof mgr.updatePetIcon === 'function') {
          mgr.updatePetIcon(mgr.widgetEl);
        }
      }
      return { applied, logLines };
    },

    async syncNow({ full = false, force = true } = {}) {
      if (!this._active) {
        return { ok: false, error: 'Sync Setting is OFF. Turn it ON to sync.' };
      }
      if (this._syncing) return { ok: true, busy: true };
      const mgr = this._manager();
      if (!mgr || !mgr.cloud || !mgr.cloud.isConfigured()) {
        return { ok: false, error: 'Cloud DB not linked. Paste Sync Link in Settings.' };
      }

      const meta = await this._readMeta();
      const now = Date.now();
      const cfg = this._config || {};
      const intervalMs = Math.max(2, Math.min(120, Number(cfg.pullIntervalMinutes) || 10)) * 60 * 1000;

      if (!force) {
        if (now - meta.lastSyncAt < intervalMs) return { ok: true, skipped: true, meta };
        if (meta.lockUntil && now < meta.lockUntil) return { ok: true, skipped: true, meta };
      }

      meta.lockUntil = now + 15000;
      await this._writeMeta(meta);

      this._syncing = true;
      try {
        // On full/manual sync, send all timestamped local keys so LWW resolves both ways cleanly.
        const entries = this._collectLocalEntries(mgr, cfg, 0);
        const res = await mgr.cloud.rpc('besing_kv_sync', {
          p_namespace: this.NAMESPACE,
          p_entries: entries,
          p_since: full ? null : meta.lastServerTime
        }, { trafficKind: 'pull' });

        if (!res || !res.ok) {
          throw new Error((res && res.error) || 'Settings sync RPC failed');
        }
        const data = res.data || {};
        const merged = await this._applyRemoteEntries(mgr, cfg, data.entries || []);

        const nextLog = [...merged.logLines, ...meta.recentLog].slice(0, 15);
        const nextMeta = {
          lastServerTime: data.server_time || new Date().toISOString(),
          lastSyncAt: Date.now(),
          lockUntil: 0,
          lastError: null,
          lastAccepted: Number(data.accepted) || 0,
          lastApplied: merged.applied,
          lastStaleIgnored: Number(data.stale_ignored) || 0,
          recentLog: nextLog
        };
        await this._writeMeta(nextMeta);
        return { ok: true, meta: nextMeta, applied: merged.applied, accepted: nextMeta.lastAccepted };
      } catch (err) {
        const cur = await this._readMeta();
        cur.lockUntil = 0;
        cur.lastError = err && err.message ? err.message : String(err);
        await this._writeMeta(cur);
        return { ok: false, error: cur.lastError, meta: cur };
      } finally {
        this._syncing = false;
      }
    },

    async getStatus() {
      const mgr = this._manager();
      const configured = Boolean(mgr && mgr.cloud && mgr.cloud.isConfigured());
      const meta = await this._readMeta();
      const trackedKeys = (mgr && mgr.storage && mgr.storage.settingsTimestamps)
        ? Object.keys(mgr.storage.settingsTimestamps).length
        : 0;
      return { ok: true, configured, enabled: this._active, trackedKeys, meta };
    },

    _schedulePush() {
      if (!this._active) return;
      if (this._debounceTimer) clearTimeout(this._debounceTimer);
      this._debounceTimer = setTimeout(() => {
        this._debounceTimer = null;
        if (this._active) this.syncNow({ full: false, force: true }).catch(() => {});
      }, 4500);
    },

    init(config = {}) {
      this.destroy();
      this._config = config || {};
      this._active = true;

      // Initial delta sync shortly after boot (throttled across tabs via shared meta).
      setTimeout(() => {
        if (this._active) this.syncNow({ full: false, force: false }).catch(() => {});
      }, 2000);

      // Push shortly after local BESing setting mutations.
      this._boundMutated = () => this._schedulePush();
      window.addEventListener('besing:settings-mutated', this._boundMutated);

      // Re-check 10-min sync when tab becomes visible.
      this._boundVisible = () => {
        if (this._active && document.visibilityState === 'visible') {
          this.syncNow({ full: false, force: false }).catch(() => {});
        }
      };
      document.addEventListener('visibilitychange', this._boundVisible);

      this._pollTimer = setInterval(() => {
        if (this._active && document.visibilityState === 'visible') {
          this.syncNow({ full: false, force: false }).catch(() => {});
        }
      }, 60000);
    },

    onConfigChange(newConfig) {
      this._config = newConfig || {};
    },

    destroy() {
      this._active = false;
      if (this._debounceTimer) { clearTimeout(this._debounceTimer); this._debounceTimer = null; }
      if (this._pollTimer) { clearInterval(this._pollTimer); this._pollTimer = null; }
      if (this._boundMutated) {
        window.removeEventListener('besing:settings-mutated', this._boundMutated);
        this._boundMutated = null;
      }
      if (this._boundVisible) {
        document.removeEventListener('visibilitychange', this._boundVisible);
        this._boundVisible = null;
      }
    }
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><circle cx=\"12\" cy=\"12\" r=\"3\"></circle><path d=\"M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z\"></path></svg>";
      mod.author = "BESing Team";
      mod.category = "Sync";
      return mod;
    })(),

    // Module: Sync Transfer
    (() => {
      const mod = {
    id: 'quick-transfer',
    name: 'Sync Transfer',
    version: '1.1.0',
    activationMode: 'none',
    description: 'Send text, screenshots, or files (5 MB, 48h) across devices.',
    category: 'Sync',

    MAX_BYTES: 5 * 1024 * 1024, // 5 MB raw limit
    DEFAULT_TTL_HOURS: 48,

    _manager() {
      const inst = (typeof window !== 'undefined' && window.__BESING_INSTANCE__) ||
                   (typeof unsafeWindow !== 'undefined' && unsafeWindow.__BESING_INSTANCE__);
      return inst && !inst.disposed ? inst : null;
    },

    _senderName() {
      const mgr = this._manager();
      const cloud = (mgr && mgr.cloud && typeof mgr.cloud.getConfig === 'function') ? mgr.cloud.getConfig() : {};
      return (cloud.deviceName && String(cloud.deviceName).trim()) || 'Device';
    },

    isConfigured() {
      const mgr = this._manager();
      return Boolean(mgr && mgr.cloud && typeof mgr.cloud.isConfigured === 'function' && mgr.cloud.isConfigured());
    },

    _blobToBase64(blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || '');
          const comma = res.indexOf(',');
          resolve(comma >= 0 ? res.slice(comma + 1) : res);
        };
        reader.onerror = () => reject(new Error('Failed to read file/image data'));
        reader.readAsDataURL(blob);
      });
    },

    _base64ToBlob(b64, mimeType) {
      const bin = atob(String(b64 || ''));
      const len = bin.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
    },

    async _compressImageIfLarge(blob) {
      // Compress large clipboard PNG screenshots (> 1.5 MB) via canvas WebP/JPEG to keep DB & egress lean.
      if (!blob || blob.size <= 1500000 || !/^image\/(png|bmp|tiff)$/i.test(blob.type || '')) {
        return blob;
      }
      try {
        const bmp = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = bmp.width;
        canvas.height = bmp.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return blob;
        ctx.drawImage(bmp, 0, 0);
        const out = await new Promise((resolve) => {
          canvas.toBlob((b) => resolve(b || blob), 'image/webp', 0.85);
        });
        return (out && out.size < blob.size) ? out : blob;
      } catch (e) {
        return blob;
      }
    },

    async listTransfers() {
      const mgr = this._manager();
      if (!mgr || !mgr.cloud || !mgr.cloud.isConfigured()) {
        return { ok: false, error: 'Cloud database not linked. Configure Sync Link in BESing Settings.' };
      }
      const res = await mgr.cloud.rpc('besing_transfer_list', {}, { trafficKind: 'pull' });
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Failed to list transfers' };
      return { ok: true, items: (res.data && Array.isArray(res.data.items)) ? res.data.items : [], serverTime: res.data && res.data.server_time };
    },

    async sendText(text, title = '', ttlHours = 48) {
      const mgr = this._manager();
      if (!mgr || !mgr.cloud || !mgr.cloud.isConfigured()) {
        return { ok: false, error: 'Cloud database not linked. Configure Sync Link in BESing Settings.' };
      }
      const cleanText = String(text || '');
      if (!cleanText.trim()) return { ok: false, error: 'Enter or paste text to send.' };
      const byteLen = new TextEncoder().encode(cleanText).length;
      if (byteLen > this.MAX_BYTES) {
        return { ok: false, error: `Text is ${(byteLen / (1024 * 1024)).toFixed(2)} MB (max 5 MB).` };
      }
      const autoTitle = String(title || '').trim() || cleanText.trim().split(/\r?\n/)[0].slice(0, 60) || 'Text Snippet';
      const res = await mgr.cloud.rpc('besing_transfer_put', {
        p_payload: {
          kind: 'text',
          title: autoTitle.slice(0, 160),
          mime_type: 'text/plain',
          file_name: '',
          size_bytes: byteLen,
          content: cleanText,
          preview_text: cleanText.replace(/\s+/g, ' ').trim().slice(0, 200),
          sender_name: this._senderName(),
          ttl_hours: Math.max(1, Math.min(48, Number(ttlHours) || this.DEFAULT_TTL_HOURS))
        }
      }, { trafficKind: 'push' });
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Upload failed' };
      return { ok: true, item: res.data };
    },

    async sendBlob(blob, { title = '', fileName = '', ttlHours = 48 } = {}) {
      const mgr = this._manager();
      if (!mgr || !mgr.cloud || !mgr.cloud.isConfigured()) {
        return { ok: false, error: 'Cloud database not linked. Configure Sync Link in BESing Settings.' };
      }
      if (!blob) return { ok: false, error: 'No file or image provided.' };
      let target = blob;
      const isImage = /^image\//i.test(target.type || '');
      if (isImage) {
        target = await this._compressImageIfLarge(target);
      }
      if (target.size > this.MAX_BYTES) {
        return { ok: false, error: `File is ${(target.size / (1024 * 1024)).toFixed(2)} MB (max 5 MB).` };
      }
      const b64 = await this._blobToBase64(target);
      const mime = target.type || (isImage ? 'image/png' : 'application/octet-stream');
      const ext = isImage ? (mime.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') : 'bin';
      const cleanFileName = String(fileName || (target.name || (isImage ? `clipboard-${Date.now()}.${ext}` : `file-${Date.now()}.bin`))).trim().slice(0, 180);
      const cleanTitle = String(title || '').trim() || cleanFileName;
      const res = await mgr.cloud.rpc('besing_transfer_put', {
        p_payload: {
          kind: isImage ? 'image' : 'file',
          title: cleanTitle.slice(0, 160),
          mime_type: mime.slice(0, 120),
          file_name: cleanFileName,
          size_bytes: target.size,
          content: b64,
          preview_text: `${cleanFileName} (${(target.size / 1024).toFixed(1)} KB)`,
          sender_name: this._senderName(),
          ttl_hours: Math.max(1, Math.min(48, Number(ttlHours) || this.DEFAULT_TTL_HOURS))
        }
      }, { trafficKind: 'push' });
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Upload failed' };
      return { ok: true, item: res.data };
    },

    async readClipboardImage() {
      if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
        return { ok: false, error: 'Direct clipboard image read is unavailable here. Click inside the box above and press Ctrl+V (or use Upload File).' };
      }
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find(t => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            return { ok: true, blob };
          }
        }
        return { ok: false, error: 'No image found on clipboard. Copy an image first or paste text into the box.' };
      } catch (e) {
        return { ok: false, error: `Clipboard read denied: ${e.message || e}. Try pressing Ctrl+V inside the text box.` };
      }
    },

    async fetchTransfer(id) {
      const mgr = this._manager();
      if (!mgr || !mgr.cloud || !mgr.cloud.isConfigured()) {
        return { ok: false, error: 'Cloud database not linked.' };
      }
      const res = await mgr.cloud.rpc('besing_transfer_get', { p_id: String(id || '') }, { trafficKind: 'pull' });
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Failed to fetch item' };
      return { ok: true, item: res.data };
    },

    async deleteTransfer(id) {
      const mgr = this._manager();
      if (!mgr || !mgr.cloud || !mgr.cloud.isConfigured()) {
        return { ok: false, error: 'Cloud database not linked.' };
      }
      const res = await mgr.cloud.rpc('besing_transfer_delete', { p_id: String(id || '') }, { trafficKind: 'push' });
      if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Failed to delete item' };
      return { ok: true };
    },

    triggerDownload(item) {
      if (!item) return false;
      try {
        const blob = item.kind === 'text'
          ? new Blob([item.content || ''], { type: 'text/plain;charset=utf-8' })
          : this._base64ToBlob(item.content || '', item.mime_type);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = item.file_name || `${(item.title || 'transfer').replace(/[^a-z0-9._-]+/gi, '_')}.${item.kind === 'text' ? 'txt' : 'bin'}`;
        a.style.display = 'none';
        a.addEventListener('click', (ev) => ev.stopPropagation());
        const mgr = this._manager();
        if (mgr) mgr._suppressOutsideCloseUntil = Date.now() + 600;
        const container = (mgr && mgr.shadow) ? mgr.shadow : (document.body || document.documentElement);
        container.appendChild(a);
        a.click();
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1500);
        return true;
      } catch (e) {
        return false;
      }
    },

    async saveToAlbum(item) {
      if (!item || item.kind !== 'image') return { ok: false, error: 'Not an image.' };
      try {
        const mime = item.mime_type || 'image/png';
        const blob = this._base64ToBlob(item.content || '', mime);
        const ext = (mime.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png';
        const name = item.file_name || `photo-${Date.now()}.${ext}`;
        const file = new File([blob], name, { type: mime });
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
          await navigator.share({ files: [file], title: item.title || name });
          return { ok: true, shared: true };
        }
        return { ok: false, fallbackPreview: true, error: 'Tap Preview, then long-press the image to Save to Photos.' };
      } catch (err) {
        if (err && err.name === 'AbortError') return { ok: true, cancelled: true };
        return { ok: false, fallbackPreview: true, error: 'Tap Preview, then long-press the image to Save to Photos.' };
      }
    },

    async copyImageToClipboard(item) {
      if (!item || item.kind !== 'image') return { ok: false, error: 'Not an image.' };
      try {
        if (typeof ClipboardItem === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.write !== 'function') {
          return { ok: false, error: 'Image clipboard unsupported here.' };
        }
        const mime = item.mime_type || 'image/png';
        let blob = this._base64ToBlob(item.content || '', mime);
        // ClipboardItem most reliably accepts image/png across browsers.
        if (mime !== 'image/png') {
          const bmp = await createImageBitmap(blob);
          const canvas = document.createElement('canvas');
          canvas.width = bmp.width;
          canvas.height = bmp.height;
          canvas.getContext('2d').drawImage(bmp, 0, 0);
          blob = await new Promise((res) => canvas.toBlob(b => res(b || blob), 'image/png'));
        }
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: 'Clipboard image copy blocked.' };
      }
    },

    // Open-and-use tool: init/destroy are no-ops so leaving it OFF costs zero page overhead.
    init() {},
    destroy() {}
  };
      mod.icon = "<svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"></path><polyline points=\"17 8 12 3 7 8\"></polyline><line x1=\"12\" y1=\"3\" x2=\"12\" y2=\"15\"></line></svg>";
      mod.author = "BESing Team";
      mod.category = "Sync";
      return mod;
    })()
  ];

  // 4. Update Engine (Checks version, prompts native update, or auto-updates via stable bootstrapper)
  class BESUpdater {
    static CURRENT_VERSION = '1.15.0';

    static isStableLoader() {
      if (typeof GM_info !== 'undefined' && GM_info && GM_info.script && GM_info.script.name) {
        if (GM_info.script.name.includes('Packed')) return false;
        if (GM_info.script.name.includes('Stable')) return true;
      }
      const win = (typeof unsafeWindow !== 'undefined' && unsafeWindow) || (typeof window !== 'undefined' && window);
      return typeof win !== 'undefined' && (
        win.__BESING_ENVIRONMENT__ === 'stable-loader' ||
        typeof win.__BESING_AUTO_UPDATE__ === 'function' ||
        typeof win.__BESING_RELOAD_LATEST__ === 'function'
      );
    }

    static CHANNELS = {
      github: {
        name: 'GitHub Releases',
        metaUrl: 'https://raw.githubusercontent.com/CoronRing/BESing/master/userscript/besing-manager.meta.js',
        userUrl: 'https://raw.githubusercontent.com/CoronRing/BESing/master/userscript/besing-manager.user.js'
      },
      greasyfork: {
        name: 'Greasy Fork (Public)',
        metaUrl: 'https://update.greasyfork.org/scripts/597772/BESing%20Script%20Manager.meta.js',
        userUrl: 'https://update.greasyfork.org/scripts/597772/BESing%20Script%20Manager.user.js'
      }
    };

    static async fetchText(url) {
      return new Promise((resolve, reject) => {
        const tryFetch = () => {
          const fetchUrl = url.includes('raw.githubusercontent.com')
            ? url.replace('https://raw.githubusercontent.com/CoronRing/BESing/master/', 'https://cdn.jsdelivr.net/gh/CoronRing/BESing@master/')
            : url;
          fetch(`${fetchUrl}${fetchUrl.includes('?') ? '&' : '?'}_t=${Date.now()}`, { cache: 'no-cache' })
            .then(r => r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status)))
            .then(resolve)
            .catch(reject);
        };

        if (typeof GM_xmlhttpRequest === 'function') {
          try {
            GM_xmlhttpRequest({
              method: 'GET',
              url: `${url}${url.includes('?') ? '&' : '?'}_t=${Date.now()}`,
              timeout: 7000,
              onload: (res) => (res.status >= 200 && res.status < 300) ? resolve(res.responseText) : tryFetch(),
              onerror: () => tryFetch(),
              ontimeout: () => tryFetch()
            });
            return;
          } catch (e) {
            tryFetch();
            return;
          }
        } else {
          tryFetch();
        }
      });
    }

    static parseVersion(metaText) {
      const match = metaText.match(/@version\s+([0-9\.]+)/i);
      return match ? match[1].trim() : null;
    }

    static compareVersions(vA, vB) {
      const a = (vA || '0').split('.').map(n => parseInt(n, 10) || 0);
      const b = (vB || '0').split('.').map(n => parseInt(n, 10) || 0);
      const len = Math.max(a.length, b.length);
      for (let i = 0; i < len; i++) {
        const numA = a[i] || 0;
        const numB = b[i] || 0;
        if (numA > numB) return 1;
        if (numA < numB) return -1;
      }
      return 0;
    }

    async checkForUpdates(manual = false) {
      const channelKey = 'github';
      const channel = BESUpdater.CHANNELS[channelKey];
      const isStable = BESUpdater.isStableLoader();
      try {
        const text = await BESUpdater.fetchText(channel.metaUrl);
        const remoteVer = BESUpdater.parseVersion(text);
        if (!remoteVer) throw new Error('Could not parse remote version header');
        const hasUpdate = BESUpdater.compareVersions(remoteVer, BESUpdater.CURRENT_VERSION) > 0;

        let autoUpdated = false;
        if (hasUpdate && isStable) {
          const autoUpdateFn = (typeof window !== 'undefined' && window.__BESING_AUTO_UPDATE__) ||
                               (typeof unsafeWindow !== 'undefined' && unsafeWindow.__BESING_AUTO_UPDATE__);
          if (typeof autoUpdateFn === 'function') {
            try {
              const uRes = await autoUpdateFn(true);
              if (uRes && uRes.ok !== false) autoUpdated = true;
            } catch (e) {
              console.warn('[BESUpdater] Auto-update hook failed:', e);
            }
          }

          if (!autoUpdated) {
            // Direct download & update into GM cache
            try {
              const newCode = await BESUpdater.fetchText(channel.userUrl);
              if (newCode && newCode.length > 500) {
                if (typeof GM_setValue === 'function') {
                  GM_setValue('besing_cached_code', newCode);
                  GM_setValue('besing_cached_version', remoteVer);
                  GM_setValue('besing_last_check', Date.now());
                  autoUpdated = true;
                } else if (BESAdapter.isGM) {
                  await BESAdapter.set('besing_cached_code', newCode);
                  await BESAdapter.set('besing_cached_version', remoteVer);
                  await BESAdapter.set('besing_last_check', Date.now());
                  autoUpdated = true;
                }
              }
            } catch (err) {
              console.warn('[BESUpdater] Fallback download failed:', err);
            }
          }
        }

        return {
          ok: true,
          isStableLoader: isStable,
          channelName: channel.name,
          currentVersion: BESUpdater.CURRENT_VERSION,
          remoteVersion: remoteVer,
          hasUpdate,
          autoUpdated,
          downloadUrl: channel.userUrl
        };
      } catch (err) {
        return {
          ok: false,
          isStableLoader: isStable,
          channelName: channel.name,
          currentVersion: BESUpdater.CURRENT_VERSION,
          error: err.message
        };
      }
    }

    triggerInstall(downloadUrl) {
      const url = downloadUrl || BESUpdater.CHANNELS.github.userUrl;
      window.open(url, '_blank');
    }
  }

  // 5. App Core & UI Controller
  class BESManagerApp {
    constructor() {
      this.storage = new BESStorage();
      this.updater = new BESUpdater();
      this.modules = [];
      this.host = null;
      this.shadow = null;
      this.widgetEl = null;
      this.cloud = new BESCloud(this);
      this.logSync = new BESLogSync(this);
      this.menuWrapperEl = null;
      this.searchQuery = '';
      this.currentView = 'extensions';
      this.activeConfigScriptId = null;
      this.isExpanded = false;
      this.isDragging = false;
      this.dragMoved = false;
      this.startX = 0;
      this.startY = 0;
      this.initialLeft = 0;
      this.initialTop = 0;
      this.updateAvailable = null;
      this.lastFoldSide = null;
      this.outsideClickHandler = null;
      this.bootDocument = document;
      this.disposed = false;
      this._viewportFrame = 0;
      this._viewportHandler = null;
      this._storageSyncInterval = null;
      this._storageChangeListener = null;
      this._boundWindowFocusSync = null;
      this._storageSyncing = false;
      this._storageSyncPending = false;
      this._pendingExternalChanges = null;
      this._activityMap = new Map();
      this._lastFlashMs = 0;
      this._alertClearTimer = null;
      this._lastWorkingCount = -1;
      this._boundRedirectAlert = null;
      this._boundToolActivity = null;
      this._suppressOutsideCloseUntil = 0;
      this._searchRevealed = false;
      this._prevConfigScriptId = null;
    }

    // Full shutdown used when another instance replaces this one: stops timers, modules and UI,
    // and makes every later lifecycle callback (pageshow, heartbeat, load) a no-op.
    dispose() {
      this.disposed = true;
      if (this._storageSyncInterval) {
        clearInterval(this._storageSyncInterval);
        this._storageSyncInterval = null;
      }
      if (this._storageChangeListener && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
        try { chrome.storage.onChanged.removeListener(this._storageChangeListener); } catch (e) {}
        this._storageChangeListener = null;
      }
      if (this._boundWindowFocusSync) {
        window.removeEventListener('focus', this._boundWindowFocusSync);
        this._boundWindowFocusSync = null;
      }
      if (this._boundRedirectAlert) {
        window.removeEventListener('besing:redirect-blocked', this._boundRedirectAlert);
        this._boundRedirectAlert = null;
      }
      if (this._boundToolActivity) {
        window.removeEventListener('besing:tool-activity', this._boundToolActivity);
        this._boundToolActivity = null;
      }
      this._clearActivityTimers();
      this.teardown();
      this.detachViewportTracking();
    }

    _clearActivityTimers() {
      if (this._alertClearTimer) {
        clearTimeout(this._alertClearTimer);
        this._alertClearTimer = null;
      }
      if (this._activityMap) {
        this._activityMap.forEach(entry => {
          if (entry && entry.expireTimer) {
            clearTimeout(entry.expireTimer);
            entry.expireTimer = null;
          }
        });
      }
    }

    initPreemptiveShields() {
      // 1. Immediately and synchronously arm the security shield (prevent-redirect)
      // so zero page scripts or ad networks can slip through during async storage loading.
      if (!this.modules || this.modules.length === 0) {
        this.modules = BUILTIN_MODULES.map(m => ({
          ...m,
          running: false,
          _lastConfigJson: null
        }));
      }

      // The constructor read modes and settings synchronously, so the shield starts with this site's
      // settings (strict options included) and stays off where the user turned it off.
      const prModule = this.modules.find(m => m.id === 'prevent-redirect');
      const host = this.storage.getCurrentHost();
      if (prModule && typeof prModule.init === 'function' && this.storage.isScriptActiveOnSite(prModule.id, host)) {
        try {
          const cfg = this.storage.getScriptConfig(prModule.id, host);
          prModule.init(cfg);
          prModule.running = true;
          prModule._lastConfigJson = JSON.stringify(cfg);
          console.log('[BESing] Preemptive security shield synchronously armed at document-start.');
          if (typeof prModule.handleLateStart === 'function') prModule.handleLateStart();
        } catch (e) {
          console.warn('[BESing] Preemptive shield init error:', e);
          BESBootLog.error('preemptive prevent-redirect', e);
        }
      }
    }

    async init() {
      await this.storage.init();
      if (this.disposed) return;
      const currentHost = this.storage.getCurrentHost();
      BESBootLog.record('storage', {
        store: BESAdapter.lastLoad,
        modes: BUILTIN_MODULES.reduce((acc, m) => {
          const mode = this.storage.getScriptMode(m.id, currentHost);
          if (mode !== 'off') acc[m.id] = mode;
          return acc;
        }, {})
      });

      if (!IS_TOP_FRAME) {
        this.initFrameModules(currentHost);
        return;
      }

      if (!this.modules || this.modules.length === 0) {
        this.modules = BUILTIN_MODULES.map(m => ({
          ...m,
          running: false,
          _lastConfigJson: null
        }));
      }

      // Re-evaluate modules with loaded storage configuration
      this.modules.forEach(m => {
        const shouldBeActive = this.storage.isScriptActiveOnSite(m.id, currentHost);
        const cfg = this.storage.getScriptConfig(m.id, currentHost);
        const cfgJson = JSON.stringify(cfg);

        if (m.id === 'prevent-redirect') {
          // If explicitly disabled on this site by user, deactivate the preemptive shield
          if (!shouldBeActive && m.running) {
            try {
              m.destroy();
              m.running = false;
              m._lastConfigJson = null;
              console.log('[BESing] Preemptive security shield deactivated per site rule.');
            } catch (err) {}
          } else if (shouldBeActive && !m.running) {
            try {
              m.init(cfg);
              m.running = true;
              m._lastConfigJson = cfgJson;
            } catch (err) {
              BESBootLog.error(`init ${m.id}`, err);
            }
          } else if (shouldBeActive && m.running) {
            try {
              if (typeof m.onConfigChange === 'function' && m._lastConfigJson !== cfgJson) {
                m.onConfigChange(cfg, { local: false });
              }
              m._lastConfigJson = cfgJson;
            } catch (err) {
              BESBootLog.error(`config ${m.id}`, err);
            }
          }
          return;
        }

        if (shouldBeActive && !m.running) {
          try {
            m.init(cfg);
            m.running = true;
            m._lastConfigJson = cfgJson;
          } catch (err) {
            console.error(`[BESing] Error initializing ${m.id}:`, err);
            BESBootLog.error(`init ${m.id}`, err);
          }
        } else if (!shouldBeActive && m.running) {
          try {
            m.destroy();
            m.running = false;
            m._lastConfigJson = null;
          } catch (err) {
            console.error(`[BESing] Error destroying ${m.id}:`, err);
            BESBootLog.error(`destroy ${m.id}`, err);
          }
        } else if (shouldBeActive && m.running) {
          if (typeof m.onConfigChange === 'function' && m._lastConfigJson !== cfgJson) {
            try { m.onConfigChange(cfg, { local: false }); } catch (err) { BESBootLog.error(`config ${m.id}`, err); }
          }
          m._lastConfigJson = cfgJson;
        }
      });
      BESBootLog.record('modules', { running: this.modules.filter(m => m.running).map(m => m.id).join(',') });

      // Throttled Update Check:
      // If running inside stable loader: auto-check in background and silently auto-update!
      // If running full script: check once every 24 hours
      if (BESUpdater.isStableLoader()) {
        setTimeout(async () => {
          await this.updater.checkForUpdates(false).catch(() => {});
        }, 3000);
      } else {
        setTimeout(async () => {
          try {
            const lastCheck = await BESAdapter.get('last_update_check_time', 0);
            const ONE_DAY = 24 * 60 * 60 * 1000;
            if (Date.now() - (lastCheck || 0) > ONE_DAY) {
              await this.updater.checkForUpdates(false).catch(() => {});
              await BESAdapter.set('last_update_check_time', Date.now());
            }
          } catch (e) {}
        }, 4000);
      }

      // Hotkey: Alt + Shift + B
      window.addEventListener('keydown', (e) => {
        if (this.disposed) return;
        if (e.altKey && e.shiftKey && (e.key === 'b' || e.key === 'B')) {
          e.preventDefault();
          this.openModal(this.storage.isCurrentBlocked() ? 'settings' : 'extensions');
        }
      });

      // Userscript manager menu commands. They resolve the live instance at click time,
      // because a later copy of BESing may have replaced this one.
      if (!window.__BESING_MENU_REGISTERED__) {
        window.__BESING_MENU_REGISTERED__ = true;
        const live = () => getLiveInstance() || this;
        BESAdapter.registerMenu('✨ Show / Pull Up BESing Icon', () => {
          live().pullUpIcon();
        });
        BESAdapter.registerMenu('🔄 Reset Icon Position to Default', () => {
          live().resetWidgetPosition();
        });
        BESAdapter.registerMenu('⚙️ Open BESing Settings', () => {
          live().openModal('settings');
        });
        BESAdapter.registerMenu('📦 Open BESing Extensions', () => {
          live().openModal('extensions');
        });
        // Works even when the icon never appeared on this load. A menu command is not a tap on the
        // page, so it cannot copy on iOS; it opens the viewer, whose buttons can.
        BESAdapter.registerMenu('🐞 View BESing Debug Log', async () => {
          openBootLogViewer(await BESBootLog.buildReport());
        });
      }

      // Page Navigation & bfcache Resilience
      window.addEventListener('pageshow', () => {
        if (this.disposed) return;
        this.ensureMounted('pageshow');
        this.clampWidgetPosition();
        this.syncStorage();
        this.refreshCurrentSiteModules({ fromSync: true });
      });

      window.addEventListener('popstate', () => {
        if (this.disposed) return;
        this.ensureMounted('popstate');
        this.clampWidgetPosition();
        this.syncStorage();
        this.refreshCurrentSiteModules({ fromSync: true });
      });

      document.addEventListener('visibilitychange', () => {
        if (this.disposed) return;
        if (document.visibilityState === 'visible') {
          this.ensureMounted('visible');
          this.clampWidgetPosition();
          this.syncStorage();
        }
      });

      this.startHeartbeat();
      this.startCrossTabSync();

      // Direct DOM MutationObserver on document.documentElement
      try {
        const targetNode = document.documentElement || document.body;
        if (targetNode && !this._domObserver) {
          this._domObserver = new MutationObserver(() => {
            if (this.host && !this.host.isConnected && !this.storage.isCurrentBlocked()) {
              this.ensureMounted('dom-observer');
            }
          });
          this._domObserver.observe(targetNode, { childList: true, subtree: false });
        }
      } catch (e) {}

      if (this.storage.isCurrentBlocked()) {
        console.log(`[BESing] Inactive on ${window.location.hostname} (Site blocked)`);
        BESBootLog.record('blocked');
        return;
      }

      this.ensureMounted('init');

      // Lazy write-only Cloud Debug Log sync check (runs 6s after boot; 0 calls if DB unlinked).
      setTimeout(() => {
        if (!this.disposed && this.logSync) {
          this.logSync.checkAndAutoPush().catch(() => {});
        }
      }, 6000);
    }

    // Heartbeat DOM guardian (every 2.5s) to catch any random DOM detachments
    startHeartbeat() {
      if (this._heartbeatInterval || this.disposed || !IS_TOP_FRAME) return;
      this._heartbeatInterval = setInterval(() => {
        this.ensureMounted('heartbeat');
      }, 2500);
    }

    startCrossTabSync() {
      if (this.disposed || !IS_TOP_FRAME) return;
      const hasExtOnChanged = BESAdapter.isExt && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === 'function';
      if (hasExtOnChanged && !this._storageChangeListener) {
        this._storageChangeListener = (changes, areaName) => {
          if (this.disposed || areaName !== 'local' || !changes) return;
          const syncKeys = ['site_rules', 'enabled_scripts', 'script_configs', 'settings_timestamps', 'global_settings', 'widget_position'];
          const extData = {};
          let hasRelevant = false;
          for (const k of syncKeys) {
            if (Object.prototype.hasOwnProperty.call(changes, k)) {
              extData[k] = changes[k].newValue;
              hasRelevant = true;
            }
          }
          if (hasRelevant) {
            this.syncStorage(extData);
          }
          if (Object.prototype.hasOwnProperty.call(changes, 'shared_rest_reminder')) {
            const rr = this.modules.find(mod => mod.id === 'rest-reminder');
            if (rr && rr.running && typeof rr._sync === 'function') {
              rr._sync();
            }
          }
        };
        try {
          chrome.storage.onChanged.addListener(this._storageChangeListener);
        } catch (e) {
          this._storageChangeListener = null;
        }
      }

      if (!this._boundWindowFocusSync) {
        this._boundWindowFocusSync = () => {
          if (!this.disposed) this.syncStorage();
        };
        window.addEventListener('focus', this._boundWindowFocusSync);
      }

      if (!this._storageSyncInterval && !this._storageChangeListener) {
        this._storageSyncInterval = setInterval(() => {
          if (!this.disposed && document.visibilityState !== 'hidden') {
            this.syncStorage();
            const rr = this.modules.find(mod => mod.id === 'rest-reminder');
            if (rr && rr.running && typeof rr._sync === 'function') {
              rr._sync();
            }
          }
        }, 5000);
      }
    }

    async syncStorage(externalChanges = null) {
      if (this.disposed || !IS_TOP_FRAME) return;
      if (this._storageSyncing) {
        if (externalChanges) {
          this._pendingExternalChanges = Object.assign(this._pendingExternalChanges || {}, externalChanges);
        }
        this._storageSyncPending = true;
        return;
      }
      this._storageSyncing = true;
      try {
        const wasBlocked = this.storage.isCurrentBlocked();
        const diff = await this.storage.syncFromStore(externalChanges);
        if (this.disposed) return;
        if (diff.stale) {
          this._storageSyncPending = true;
          return;
        }

        if (diff.rulesChanged) {
          const nowBlocked = this.storage.isCurrentBlocked();
          if (!wasBlocked && nowBlocked) {
            this.closeModal();
            this.teardown();
          } else if (wasBlocked && !nowBlocked) {
            this.ensureMounted('unblocked');
            this.startHeartbeat();
            this.refreshCurrentSiteModules({ fromSync: true });
          } else if (!nowBlocked) {
            this.refreshCurrentSiteModules({ fromSync: true });
          }
        }

        if (diff.settingsChanged && this.widgetEl) {
          this.updatePetIcon(this.widgetEl);
        }

        if (diff.posChanged && this.widgetEl && !this.isDragging) {
          this.restoreWidgetPosition();
          this.checkEdgeDocking(this.widgetEl);
        }

        if ((diff.rulesChanged || diff.settingsChanged) && this.menuWrapperEl && this.shadow) {
          const active = this.shadow.activeElement;
          const isEditingInput = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');
          if (!isEditingInput) {
            this.renderBody();
          }
        }
      } catch (e) {
      } finally {
        this._storageSyncing = false;
        if (this._storageSyncPending && !this.disposed) {
          const nextExt = this._pendingExternalChanges || null;
          this._storageSyncPending = false;
          this._pendingExternalChanges = null;
          this.syncStorage(nextExt);
        }
      }
    }

    async onScriptModeChanged(scriptId, mode) {
      if (scriptId !== 'rest-reminder') return;
      const cfg = this.storage.getScriptConfig('rest-reminder', this.storage.getCurrentHost());
      const raw = Number(cfg && cfg.intervalMinutes);
      const intervalMinutes = (!isNaN(raw) && raw >= 1 && raw <= 240) ? raw : 20;
      if (mode === 'off') {
        await this.writeSharedState('rest_reminder', { due: 0, intervalMinutes, off: true });
      } else if (mode === 'on' || mode === 'site') {
        const state = await this.readSharedState('rest_reminder', null);
        if (state !== undefined && (!state || state.off || !Number.isFinite(Number(state.due)) || Number(state.due) <= 0)) {
          await this.writeSharedState('rest_reminder', {
            due: Date.now() + intervalMinutes * 60 * 1000,
            intervalMinutes,
            off: false
          });
        }
      }
    }

    // Child frames: honor the frame's site rules for frame-safe modules only, with no widget or listeners.
    initFrameModules(currentHost) {
      this.modules.forEach(m => {
        const shouldBeActive = FRAME_SAFE_MODULES.has(m.id) && this.storage.isScriptActiveOnSite(m.id, currentHost);
        const cfg = this.storage.getScriptConfig(m.id, currentHost);
        const cfgJson = JSON.stringify(cfg);
        try {
          if (shouldBeActive && !m.running) {
            m.init(cfg);
            m.running = true;
            m._lastConfigJson = cfgJson;
          } else if (!shouldBeActive && m.running) {
            m.destroy();
            m.running = false;
            m._lastConfigJson = null;
          } else if (shouldBeActive && m.running && typeof m.onConfigChange === 'function' && m._lastConfigJson !== cfgJson) {
            m.onConfigChange(cfg, { local: false });
            m._lastConfigJson = cfgJson;
          }
        } catch (err) {
          console.error(`[BESing] Frame module error ${m.id}:`, err);
        }
      });
    }

    refreshCurrentSiteModules(options = {}) {
      if (this.disposed) return;
      const currentHost = this.storage.getCurrentHost();
      const isLocal = !options.fromSync;
      this.modules.forEach(m => {
        const shouldBeActive = this.storage.isScriptActiveOnSite(m.id, currentHost);
        const cfg = this.storage.getScriptConfig(m.id, currentHost);
        const cfgJson = JSON.stringify(cfg);
        if (shouldBeActive && !m.running) {
          try {
            m.init(cfg);
            m.running = true;
            m._lastConfigJson = cfgJson;
          } catch (err) {
            console.error(`[BESing] Error initializing ${m.id}:`, err);
          }
        } else if (!shouldBeActive && m.running) {
          try {
            m.destroy();
            m.running = false;
            m._lastConfigJson = null;
          } catch (err) {
            console.error(`[BESing] Error destroying ${m.id}:`, err);
          }
        } else if (shouldBeActive && m.running && m._lastConfigJson !== cfgJson) {
          if (typeof m.onConfigChange === 'function') {
            try { m.onConfigChange(cfg, { local: isLocal }); } catch (e) {}
          } else {
            try {
              m.destroy();
              m.init(cfg);
            } catch (e) {}
          }
          m._lastConfigJson = cfgJson;
        }
      });
      this.updateBadge();
    }

    // Prevent Redirect's late-start rebuild replaced <html>. Re-observe the new root and remount;
    // other running modules restart so they hold the new page's elements instead of the old ones.
    onPageRebuilt() {
      if (this.disposed) return;
      if (this._domObserver && document.documentElement) {
        try {
          this._domObserver.disconnect();
          this._domObserver.observe(document.documentElement, { childList: true, subtree: false });
        } catch (e) {}
      }
      const currentHost = this.storage.getCurrentHost();
      this.modules.forEach(m => {
        if (m.id === 'prevent-redirect' || !m.running) return;
        try {
          const cfg = this.storage.getScriptConfig(m.id, currentHost);
          m.destroy();
          m.init(cfg);
          m._lastConfigJson = JSON.stringify(cfg);
        } catch (err) {
          BESBootLog.error(`restart ${m.id}`, err);
        }
      });
      this.ensureMounted('page-rebuilt');
    }

    async applyScriptConfig(scriptId, patch) {
      const currentHost = this.storage.getCurrentHost();
      const savePromise = this.storage.setScriptConfig(scriptId, patch, currentHost);
      this.pushConfigToModule(scriptId, { local: true });
      await savePromise;
    }

    // Hands the settings that apply on this site to a running module, restarting modules that
    // cannot take settings live.
    pushConfigToModule(scriptId, options = { local: true }) {
      const updatedCfg = this.storage.getScriptConfig(scriptId, this.storage.getCurrentHost());
      const m = this.modules.find(mod => mod.id === scriptId);
      if (m && m.running) {
        if (typeof m.onConfigChange === 'function') {
          try { m.onConfigChange(updatedCfg, { local: options.local !== false }); } catch (e) {}
        } else {
          try {
            m.destroy();
            m.init(updatedCfg);
          } catch (e) {}
        }
        m._lastConfigJson = JSON.stringify(updatedCfg);
      }
    }

    // Cross-site state for modules. Userscript manager and extension storage are shared by every
    // site, unlike localStorage, which is separate per origin. Values must be JSON-serializable.
    async readSharedState(key, fallback = null) {
      return BESAdapter.get('shared_' + key, fallback, 2500, BESAdapter.isExt);
    }

    async writeSharedState(key, value) {
      return BESAdapter.set('shared_' + key, value);
    }

    openScriptConfig(scriptId) {
      this.storage.recordScriptUsed(scriptId);
      this.activeConfigScriptId = scriptId;
      this.currentView = 'script-config';
      this.renderBody();
    }

    ensureMounted(reason = '') {
      if (this.disposed || !IS_TOP_FRAME) return;
      if (this.storage.isCurrentBlocked()) return;

      try {
        // Prefer <html> over <body> so SPA hydration on sites like Reddit and LinkedIn does not strip the widget.
        const docRoot = document.documentElement || document.body;
        if (!docRoot) return;

        // Discard stale host from old document (WebKit / iPadOS refresh or bfcache)
        if (this.host && this.host.ownerDocument !== document) {
          BESBootLog.event(`stale host from old document dropped${reason ? ' (' + reason + ')' : ''}`);
          this.host = null;
          this.shadow = null;
          this.widgetEl = null;
        }

        // 1. Host exists in memory, belongs to current document, but got detached
        if (this.host && !this.host.isConnected) {
          BESBootLog.event(`host was detached, reattached${reason ? ' (' + reason + ')' : ''}`);
          docRoot.appendChild(this.host);
          this.clampWidgetPosition();
          return;
        }

        // 2. Host is null or was removed
        if (!this.host) {
          const existing = document.getElementById('__besing_root__');
          if (existing) {
            existing.remove();
          }
          this.mount(reason);
          return;
        }

        // 3. Make sure widget element is present in shadow DOM
        if (this.shadow && (!this.widgetEl || !this.shadow.contains(this.widgetEl))) {
          BESBootLog.event(`widget missing, re-rendered${reason ? ' (' + reason + ')' : ''}`);
          this.renderWidget(this.shadow);
        }
      } catch (err) {
        console.error('[BESing] Mount error:', err);
        BESBootLog.error(`mount${reason ? ' (' + reason + ')' : ''}`, err);
      }
    }

    mount(reason = '') {
      if (this.disposed || !IS_TOP_FRAME) return;
      const docRoot = document.documentElement || document.body;
      if (!docRoot) return;

      // Discard stale host from old document
      if (this.host && this.host.ownerDocument !== document) {
        this.host = null;
        this.shadow = null;
        this.widgetEl = null;
      }

      if (this.host && this.host.isConnected) return;

      if (this.host && !this.host.isConnected) {
        docRoot.appendChild(this.host);
        this.clampWidgetPosition();
        return;
      }

      const host = document.createElement('besing-host');
      host.id = '__besing_root__';
      host.style.position = 'fixed';
      host.style.top = '0';
      host.style.left = '0';
      host.style.width = '0';
      host.style.height = '0';
      host.style.zIndex = '2147483647';
      host.style.overflow = 'visible';
      host.style.pointerEvents = 'none';
      host.style.display = 'block';
      docRoot.appendChild(host);
      this.host = host;

      const shadow = host.attachShadow({ mode: 'open' });
      this.shadow = shadow;

      this.injectStyles(shadow);
      this.attachViewportTracking();
      this.applyViewportCompensation();
      this.renderWidget(shadow);
      if (BESBootLog.entry && BESBootLog.entry.stages.mounted !== undefined) {
        BESBootLog.event(`host recreated${reason ? ' (' + reason + ')' : ''}`);
      } else {
        BESBootLog.record('mounted', reason ? { mountedBy: reason } : undefined);
      }

      if (!this._redirectListenerAttached) {
        this._boundRedirectAlert = () => {
          this.recordToolActivity('prevent-redirect', { count: 1, flash: true });
        };
        this._boundToolActivity = (ev) => {
          const d = ev && ev.detail;
          if (!d || !d.id) return;
          this.recordToolActivity(String(d.id), {
            count: d.count !== undefined ? d.count : 1,
            mode: d.mode === 'set' ? 'set' : 'add',
            flash: Boolean(d.flash)
          });
        };
        window.addEventListener('besing:redirect-blocked', this._boundRedirectAlert);
        window.addEventListener('besing:tool-activity', this._boundToolActivity);
        this._redirectListenerAttached = true;
      }
    }

    // ---- Visual viewport compensation ----
    // The widget layer is position: fixed, which grows and drifts with pinch-zoom on mobile.
    // The host is translated onto the visual viewport and scaled by 1 / zoom, so the widget keeps
    // its normal on-screen size. Widget coordinates live in this "local" space, whose size stays
    // roughly constant while zooming, so saved positions are not disturbed by zoom.

    getViewportMetrics() {
      const doc = document.documentElement;
      const layoutW = (doc && doc.clientWidth) || window.innerWidth || 0;
      const layoutH = window.innerHeight || (doc && doc.clientHeight) || 0;
      const vv = window.visualViewport;
      if (!vv || !(vv.width > 0) || !(vv.height > 0)) {
        return { scale: 1, offsetLeft: 0, offsetTop: 0, width: layoutW, height: layoutH };
      }
      const scale = vv.scale > 0 ? vv.scale : 1;
      return {
        scale,
        offsetLeft: vv.offsetLeft || 0,
        offsetTop: vv.offsetTop || 0,
        width: vv.width * scale,
        height: vv.height * scale
      };
    }

    getLocalRect(el) {
      const r = el.getBoundingClientRect();
      const m = this.getViewportMetrics();
      const left = (r.left - m.offsetLeft) * m.scale;
      const top = (r.top - m.offsetTop) * m.scale;
      const width = r.width * m.scale;
      const height = r.height * m.scale;
      return { left, top, width, height, right: left + width, bottom: top + height };
    }

    applyViewportCompensation() {
      if (!this.host) return;
      const m = this.getViewportMetrics();
      const isIdentity = Math.abs(m.scale - 1) < 0.01 && Math.abs(m.offsetLeft) < 0.5 && Math.abs(m.offsetTop) < 0.5;
      const transform = isIdentity ? 'none' : `translate(${m.offsetLeft}px, ${m.offsetTop}px) scale(${1 / m.scale})`;
      this.host.style.setProperty('--besing-host-w', `${Math.round(m.width)}px`);
      this.host.style.setProperty('--besing-host-h', `${Math.round(m.height)}px`);
      this.host.style.setProperty('--besing-vw', `${Math.round(m.width)}px`);
      this.host.style.setProperty('--besing-vh', `${Math.round(m.height)}px`);
      this.host.style.setProperty('--besing-host-transform', transform);
    }

    attachViewportTracking() {
      if (this._viewportHandler) return;
      this._viewportHandler = () => {
        if (this._viewportFrame) return;
        this._viewportFrame = requestAnimationFrame(() => {
          this._viewportFrame = 0;
          if (this.disposed) return;
          this.applyViewportCompensation();
          if (this.widgetEl && !this.isDragging) {
            this.restoreWidgetPosition();
            this.checkEdgeDocking(this.widgetEl);
          }
          if (this.menuWrapperEl) {
            this.positionBubble(this.menuWrapperEl, this.menuWrapperEl.querySelector('.besing-bubble-panel'), this.menuWrapperEl.querySelector('.besing-bubble-arrow'));
          }
        });
      };
      window.addEventListener('resize', this._viewportHandler);
      window.addEventListener('orientationchange', this._viewportHandler);
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', this._viewportHandler);
        window.visualViewport.addEventListener('scroll', this._viewportHandler);
      }
    }

    detachViewportTracking() {
      if (!this._viewportHandler) return;
      window.removeEventListener('resize', this._viewportHandler);
      window.removeEventListener('orientationchange', this._viewportHandler);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', this._viewportHandler);
        window.visualViewport.removeEventListener('scroll', this._viewportHandler);
      }
      if (this._viewportFrame) cancelAnimationFrame(this._viewportFrame);
      this._viewportFrame = 0;
      this._viewportHandler = null;
    }

    // Re-applies the saved position clamped to the current viewport without saving the clamp,
    // so a temporary shrink (on-screen keyboard, rotation) does not overwrite where the user put it.
    restoreWidgetPosition() {
      if (!this.widgetEl) return;
      const saved = this.storage.getWidgetPosition();
      if (!saved || saved.x === undefined || saved.y === undefined) return;
      const m = this.getViewportMetrics();
      if (m.width < 200 || m.height < 200) return;
      const left = Math.max(0, Math.min(m.width - 48, saved.x));
      const top = Math.max(0, Math.min(m.height - 48, saved.y));
      this.widgetEl.style.left = `${left}px`;
      this.widgetEl.style.top = `${top}px`;
      this.widgetEl.style.right = 'auto';
      this.widgetEl.style.bottom = 'auto';
    }

    // Keeps the widget on screen for the current viewport. The saved position is only written
    // by explicit user actions (drag, pull up, reset), never by a clamp.
    clampWidgetPosition() {
      this.applyViewportCompensation();
      this.restoreWidgetPosition();
    }

    pullUpIcon() {
      if (this.storage.isCurrentBlocked()) {
        console.log('[BESing] Site was blocked. Mounting and opening settings...');
        this.mount();
        this.openModal('settings');
        return;
      }

      this.ensureMounted('pull-up');

      if (!this.widgetEl) {
        if (this.shadow) this.renderWidget(this.shadow);
        else this.mount();
      }

      if (!this.widgetEl) return;

      // 1. Un-dock / un-fold
      this.widgetEl.classList.remove('folded-left', 'folded-right', 'folded-top', 'folded-bottom');

      // 2. Position comfortably in visible viewport (bottom-right)
      this.applyViewportCompensation();
      const m = this.getViewportMetrics();
      const clientW = Math.max(300, m.width || 800);
      const clientH = Math.max(300, m.height || 600);
      const targetLeft = Math.max(20, clientW - 72);
      const targetTop = Math.max(20, clientH - 120);

      this.widgetEl.style.left = `${targetLeft}px`;
      this.widgetEl.style.top = `${targetTop}px`;
      this.widgetEl.style.right = 'auto';
      this.widgetEl.style.bottom = 'auto';
      this.widgetEl.style.display = 'flex';
      this.widgetEl.style.opacity = '1';
      this.widgetEl.style.visibility = 'visible';

      this.storage.setWidgetPosition({ x: targetLeft, y: targetTop });

      // 3. Highlight with bright pulse animation
      this.widgetEl.classList.remove('besing-pulse-alert');
      void this.widgetEl.offsetWidth; // reflow
      this.widgetEl.classList.add('besing-pulse-alert');
      setTimeout(() => {
        if (this.widgetEl) this.widgetEl.classList.remove('besing-pulse-alert');
      }, 2500);

      console.log(`[BESing] Pull-up icon succeeded at (${targetLeft}, ${targetTop})`);
    }

    resetWidgetPosition() {
      if (this.widgetEl) {
        this.widgetEl.classList.remove('folded-left', 'folded-right', 'folded-top', 'folded-bottom');
        this.widgetEl.style.left = '';
        this.widgetEl.style.top = '';
        this.widgetEl.style.right = '18px';
        this.widgetEl.style.bottom = '90px';
        this.widgetEl.style.display = 'flex';
      }
      this.storage.setWidgetPosition(null);
      this.pullUpIcon();
    }

    blinkRedirectAlert() {
      if (!this.widgetEl) return;
      const now = Date.now();
      if (now - this._lastFlashMs < ALERT_MIN_FLASH_GAP_MS) return;
      this._lastFlashMs = now;
      this.widgetEl.classList.remove('redirect-alert');
      void this.widgetEl.offsetWidth;
      this.widgetEl.classList.add('redirect-alert');
      if (this._alertClearTimer) clearTimeout(this._alertClearTimer);
      this._alertClearTimer = setTimeout(() => {
        this._alertClearTimer = null;
        if (this.widgetEl) this.widgetEl.classList.remove('redirect-alert');
      }, 1100);
    }

    // Tracks tool invocations with minimal overhead:
    // - Flash-requesting tools (e.g. prevent-redirect) may flash red at most 5 times within 30s.
    // - Once a tool exceeds 5 flashes in 30s (or reports silent background work like ad-cleaner),
    //   it folds into the bottom-right green working badge until 30s of quiet pass.
    recordToolActivity(scriptId, { count = 1, flash = false, mode = 'add' } = {}) {
      if (this.disposed || !scriptId) return;
      const now = Date.now();
      let entry = this._activityMap.get(scriptId);
      if (!entry) {
        entry = { totalCount: 0, recentFlashTimes: [], folded: false, active: false, expireTimer: null, lastEventAt: 0 };
        this._activityMap.set(scriptId, entry);
      }
      const num = Number(count);
      if (mode === 'set') {
        entry.totalCount = Number.isFinite(num) ? Math.max(0, Math.floor(num)) : entry.totalCount;
      } else {
        entry.totalCount += Number.isFinite(num) && num > 0 ? Math.floor(num) : 1;
      }
      entry.lastEventAt = now;

      if (flash) {
        // Keep only flashes within the rolling 30s window (bounded at 5 timestamps).
        const cutoff = now - ALERT_WINDOW_MS;
        let keep = 0;
        for (let i = 0; i < entry.recentFlashTimes.length; i++) {
          if (entry.recentFlashTimes[i] >= cutoff) {
            entry.recentFlashTimes[keep++] = entry.recentFlashTimes[i];
          }
        }
        entry.recentFlashTimes.length = keep;

        if (!entry.folded && entry.recentFlashTimes.length < ALERT_MAX_FLASHES) {
          entry.recentFlashTimes.push(now);
          this.blinkRedirectAlert();
        } else {
          entry.folded = true;
          entry.active = true;
        }
      } else {
        entry.active = true;
      }

      // Single resettable 30s silence timer per tool: removes it from working badge and resets flash budget.
      if (entry.expireTimer) clearTimeout(entry.expireTimer);
      entry.expireTimer = setTimeout(() => {
        entry.expireTimer = null;
        entry.active = false;
        entry.folded = false;
        entry.recentFlashTimes.length = 0;
        this.updateWorkingBadge();
      }, ALERT_WINDOW_MS);

      this.updateWorkingBadge();
    }

    updateWorkingBadge() {
      if (!this.widgetEl) return;
      let workingCount = 0;
      const activeNames = [];
      this._activityMap.forEach((entry, id) => {
        if (entry && entry.active) {
          workingCount++;
          const mod = this.modules.find(m => m.id === id);
          activeNames.push((mod && mod.name) || id);
        }
      });

      let badge = this.widgetEl.querySelector('.besing-badge-working');
      if (workingCount === this._lastWorkingCount && badge) return;
      this._lastWorkingCount = workingCount;

      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'besing-badge-working';
        this.widgetEl.appendChild(badge);
      }
      badge.textContent = String(workingCount);
      badge.style.display = workingCount > 0 ? 'flex' : 'none';
      badge.title = workingCount > 0 ? `Actively working: ${activeNames.join(', ')}` : '';
    }

    _formatCompactAgo(ts) {
      if (!ts || !Number.isFinite(Number(ts))) return '';
      const sec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
      if (sec < 60) return `${sec}s ago`;
      if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
      if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
      return `${Math.floor(sec / 86400)}d ago`;
    }

    // Zero-polling lazy card summary stat evaluated once when the Extensions list renders.
    getCardStatSync(m, currentMode) {
      if (!m) return '';
      if (typeof m.getSummaryStat === 'function') {
        try {
          const s = m.getSummaryStat();
          if (s) return String(s);
        } catch (e) {}
      }
      const act = this._activityMap.get(m.id);
      if (m.id === 'prevent-redirect') {
        const n = act ? act.totalCount : 0;
        if (n > 0) return `${n} blocked`;
        return currentMode === 'off' || currentMode === 'site-off' ? '' : '0 blocked';
      }
      if (m.id === 'ad-cleaner') {
        const hidden = (m._hidden && typeof m._hidden.size === 'number') ? m._hidden.size : (act ? act.totalCount : 0);
        if (hidden > 0) return `${hidden} hidden`;
        return currentMode === 'off' || currentMode === 'site-off' ? '' : '0 hidden';
      }
      if (m.id === 'rest-reminder') {
        if (currentMode === 'off') return '';
        const due = m._state && Number(m._state.due);
        if (due && due > Date.now()) {
          const mins = Math.max(1, Math.ceil((due - Date.now()) / 60000));
          return `${mins}m left`;
        }
        return 'active';
      }
      if (m.id === 'quick-transfer') {
        return this.cloud && this.cloud.isConfigured() ? 'ready' : 'not linked';
      }
      if (m.id === 'browser-sync' || m.id === 'settings-sync') {
        if (currentMode === 'off') return '';
        return (this.cloud && this.cloud.isConfigured()) ? '' : 'not linked';
      }
      return '';
    }

    // Single lazy async hydration for sync scripts' last-sync timestamps when the script list opens.
    async populateAsyncCardStats(container) {
      if (!container || !container.isConnected) return;
      const updateSlot = (id, text, isErr = false) => {
        const slot = container.querySelector(`.besing-card-stat[data-stat-id="${id}"]`);
        if (!slot || !slot.isConnected) return;
        slot.textContent = text;
        slot.style.display = text ? 'block' : 'none';
        slot.classList.toggle('is-error', Boolean(isErr));
      };

      const bsMod = this.modules.find(m => m.id === 'browser-sync');
      if (bsMod && this.storage.getScriptMode('browser-sync') === 'on' && this.cloud.isConfigured()) {
        try {
          const st = typeof bsMod.getState === 'function' ? await bsMod.getState() : null;
          if (st && st.cache) {
            if (st.cache.lastError) {
              updateSlot('browser-sync', 'sync err', true);
            } else {
              const latest = Math.max(Number(st.cache.lastPullAt) || 0, Number(st.cache.lastPushAt) || 0);
              updateSlot('browser-sync', latest ? `sync ${this._formatCompactAgo(latest)}` : 'linked', false);
            }
          }
        } catch (e) {}
      }

      const ssMod = this.modules.find(m => m.id === 'settings-sync');
      if (ssMod && this.storage.getScriptMode('settings-sync') === 'on' && this.cloud.isConfigured()) {
        try {
          const st = typeof ssMod.getStatus === 'function' ? await ssMod.getStatus() : null;
          if (st && st.meta) {
            if (st.meta.lastError) {
              updateSlot('settings-sync', 'sync err', true);
            } else {
              const ts = Number(st.meta.lastSyncAt) || 0;
              updateSlot('settings-sync', ts ? `sync ${this._formatCompactAgo(ts)}` : 'linked', false);
            }
          }
        } catch (e) {}
      }
    }

    teardown() {
      this._clearActivityTimers();
      this._lastWorkingCount = -1;
      if (this._heartbeatInterval) {
        clearInterval(this._heartbeatInterval);
        this._heartbeatInterval = null;
      }
      if (this._domObserver) {
        this._domObserver.disconnect();
        this._domObserver = null;
      }
      if (this.outsideClickHandler) {
        document.removeEventListener('click', this.outsideClickHandler);
        this.outsideClickHandler = null;
      }
      this.modules.forEach(m => {
        try { m.destroy(); } catch (e) {}
        m.running = false;
      });
      if (this.host) {
        this.host.remove();
        this.host = null;
        this.shadow = null;
        this.widgetEl = null;
        this.menuWrapperEl = null;
      }
    }

    renderWidget(shadow) {
      const btn = document.createElement('div');
      btn.className = 'besing-trigger';
      btn.id = 'besing-widget-btn';

      const savedPos = this.storage.getWidgetPosition();
      const m = this.getViewportMetrics();
      const maxW = Math.max(300, m.width || 800);
      const maxH = Math.max(300, m.height || 600);

      if (savedPos && savedPos.x !== undefined && savedPos.y !== undefined) {
        const clampX = Math.max(0, Math.min(maxW - 48, savedPos.x));
        const clampY = Math.max(0, Math.min(maxH - 48, savedPos.y));
        btn.style.left = `${clampX}px`;
        btn.style.top = `${clampY}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
      } else {
        btn.style.right = '18px';
        btn.style.bottom = '90px';
      }

      this.widgetEl = btn;
      this._lastWorkingCount = -1;
      this.updatePetIcon(btn);
      this.updateBadge();
      this.updateWorkingBadge();
      this.setupDragging(btn);
      shadow.appendChild(btn);

      setTimeout(() => this.checkEdgeDocking(btn), 150);
    }

    updateBadge() {
      if (!this.widgetEl) return;
      let badge = this.widgetEl.querySelector('.besing-badge-count');
      const currentHost = this.storage.getCurrentHost();
      const activeCount = this.modules.filter(m => this.storage.isScriptActiveOnSite(m.id, currentHost)).length;
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'besing-badge-count';
        this.widgetEl.appendChild(badge);
      }
      badge.textContent = activeCount;
      badge.style.display = activeCount > 0 ? 'flex' : 'none';
    }

    safeParseHTML(htmlStr) {
      if (!htmlStr) return document.createDocumentFragment();
      const frag = document.createDocumentFragment();
      const svgNS = 'http://www.w3.org/2000/svg';
      const decodeEntities = (s) => String(s || '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => ({
        amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' '
      }[e] || '&' + e + ';'));

      // Quoted-attribute-aware tokenizer so '>' inside title="..." never prematurely closes a tag.
      const tokenRegex = /<!--[\s\S]*?-->|<\s*(\/?)\s*([a-zA-Z0-9\-:]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?>)|([^<]+)/g;
      const attrRegex = /([a-zA-Z0-9\-:]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

      const voidElements = new Set([
        'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 
        'link', 'meta', 'param', 'source', 'track', 'wbr',
        'path', 'circle', 'rect', 'line', 'polygon', 'polyline', 'ellipse', 'stop'
      ]);

      const stack = [{ node: frag, inSVG: false }];
      let match;

      while ((match = tokenRegex.exec(htmlStr)) !== null) {
        if (match[0].startsWith('<!--')) continue;
        if (match[5]) {
          const text = decodeEntities(match[5]);
          if (text) {
            stack[stack.length - 1].node.appendChild(document.createTextNode(text));
          }
          continue;
        }

        const isClosing = match[1] === '/';
        const rawTagName = match[2];
        const tagName = rawTagName ? rawTagName.toLowerCase() : '';
        const rawAttrs = match[3];
        const isSelfClosing = (match[4] && match[4].startsWith('/')) || voidElements.has(tagName);

        if (isClosing) {
          for (let i = stack.length - 1; i > 0; i--) {
            if (stack[i].tagName === tagName) {
              stack.length = i;
              break;
            }
          }
        } else if (tagName) {
          const parent = stack[stack.length - 1];
          const isSVGTag = tagName === 'svg' || parent.inSVG;
          
          const el = isSVGTag ? document.createElementNS(svgNS, tagName) : document.createElement(tagName);

          let aMatch;
          attrRegex.lastIndex = 0;
          while ((aMatch = attrRegex.exec(rawAttrs)) !== null) {
            const aName = aMatch[1];
            if (aName === '/' || !aName) continue;
            const rawVal = aMatch[2] !== undefined ? aMatch[2] : (aMatch[3] !== undefined ? aMatch[3] : (aMatch[4] !== undefined ? aMatch[4] : ''));
            const aVal = decodeEntities(rawVal);
            if (aName.startsWith('on')) continue;
            if (aName === 'class') {
              if (!isSVGTag) el.className = aVal;
              el.setAttribute('class', aVal);
            } else if (aName === 'style') {
              el.style.cssText = aVal;
              el.setAttribute('style', aVal);
            } else if (aName === 'checked') {
              el.checked = true;
            } else if (aName === 'disabled') {
              el.disabled = true;
            } else if (aName === 'selected') {
              el.selected = true;
            } else if (aName === 'value' && (tagName === 'input' || tagName === 'textarea' || tagName === 'select')) {
              el.value = aVal;
              el.setAttribute('value', aVal);
            } else {
              el.setAttribute(aName, aVal);
            }
          }

          parent.node.appendChild(el);

          if (!isSelfClosing) {
            stack.push({ node: el, inSVG: isSVGTag, tagName: tagName });
          }
        }
      }
      return frag;
    }

    createSVG(svgString) {
      if (!svgString) return null;
      const frag = this.safeParseHTML(svgString);
      return frag.querySelector('svg') || frag.firstElementChild || null;
    }

    setSafeHTML(container, htmlString) {
      if (!container) return;
      while (container.firstChild) {
        container.removeChild(container.firstChild);
      }
      if (!htmlString) return;
      const frag = this.safeParseHTML(htmlString);
      container.appendChild(frag);
    }

    updatePetIcon(btn) {
      const theme = this.storage.getTheme();
      let inner = '';
      if (theme === 'minimal') {
        inner = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="3" width="7" height="7" rx="1.5"></rect>
            <rect x="14" y="3" width="7" height="7" rx="1.5"></rect>
            <rect x="14" y="14" width="7" height="7" rx="1.5"></rect>
            <rect x="3" y="14" width="7" height="7" rx="1.5"></rect>
          </svg>
        `;
      } else if (theme === 'pixel-dino') {
        inner = `
          <svg width="28" height="28" viewBox="0 0 32 32" fill="none">
            <rect x="6" y="8" width="20" height="18" rx="6" fill="#14532d" stroke="#4ade80" stroke-width="1.5"/>
            <rect x="10" y="13" width="3" height="4" fill="#86efac" class="besing-pet-eye"/>
            <rect x="19" y="13" width="3" height="4" fill="#86efac" class="besing-pet-eye"/>
            <path d="M12 21h8" stroke="#86efac" stroke-width="2" stroke-linecap="round"/>
          </svg>
        `;
      } else if (theme === 'slime') {
        inner = `
          <svg width="28" height="28" viewBox="0 0 32 32" fill="none">
            <path d="M7 22C7 13 10 9 16 9C22 9 25 13 25 22C25 25 21 26 16 26C11 26 7 25 7 22Z" fill="#065f46" stroke="#34d399" stroke-width="1.5"/>
            <circle cx="12" cy="17" r="2" fill="#a7f3d0" class="besing-pet-eye"/>
            <circle cx="20" cy="17" r="2" fill="#a7f3d0" class="besing-pet-eye"/>
            <path d="M14 21C15 22 17 22 18 21" stroke="#a7f3d0" stroke-width="1.5" stroke-linecap="round"/>
          </svg>
        `;
      } else {
        // Cyber Pet (Default)
        inner = `
          <svg class="besing-pet-face" width="30" height="30" viewBox="0 0 32 32" fill="none">
            <path d="M7 10L11 14V11C11 9 13 7 16 7C19 7 21 9 21 11V14L25 10C26 9 27 10 27 12V21C27 24 24 26 21 26H11C8 26 5 24 5 21V12C5 10 6 9 7 10Z" fill="#1e1b4b" stroke="#818cf8" stroke-width="1.5"/>
            <ellipse class="besing-pet-eye" cx="11.5" cy="17" rx="2" ry="3" fill="#38bdf8"/>
            <ellipse class="besing-pet-eye" cx="20.5" cy="17" rx="2" ry="3" fill="#38bdf8"/>
            <path d="M14 21.5C15 22.5 17 22.5 18 21.5" stroke="#c084fc" stroke-width="1.5" stroke-linecap="round"/>
          </svg>
        `;
      }
      const oldSvg = btn.querySelector('svg');
      if (oldSvg) oldSvg.remove();
      const node = this.createSVG(inner);
      if (node) {
        btn.insertBefore(node, btn.firstChild);
      } else {
        this.setSafeHTML(btn, inner);
      }
      this.updateBadge();
    }

    setupDragging(btn) {
      let lastToggleTime = 0;
      let isTouch = false;
      const doToggle = () => {
        const now = Date.now();
        if (now - lastToggleTime < 350) return;
        lastToggleTime = now;
        this.toggleModal();
      };

      const onStart = (e) => {
        if (e.target.closest('.besing-bubble-wrapper')) return;
        this.isDragging = true;
        this.dragMoved = false;
        isTouch = !!e.touches;
        const pt = e.touches ? e.touches[0] : e;
        this.startX = pt.clientX;
        this.startY = pt.clientY;

        btn.classList.remove('folded-left', 'folded-right', 'folded-top', 'folded-bottom');
        btn.style.transition = 'none';

        // Prefer the stored coordinates: the measured rect includes fold and hover transforms.
        const styleLeft = parseFloat(btn.style.left);
        const styleTop = parseFloat(btn.style.top);
        if (!isNaN(styleLeft) && !isNaN(styleTop)) {
          this.initialLeft = styleLeft;
          this.initialTop = styleTop;
        } else {
          const rect = this.getLocalRect(btn);
          this.initialLeft = rect.left;
          this.initialTop = rect.top;
        }
        this._dragScale = this.getViewportMetrics().scale;

        window.addEventListener('mousemove', onMove, { passive: false });
        window.addEventListener('mouseup', onEnd);
        window.addEventListener('touchmove', onMove, { passive: false });
        window.addEventListener('touchend', onEnd);
        window.addEventListener('touchcancel', onEnd);
      };

      const onMove = (e) => {
        if (!this.isDragging) return;
        const pt = e.touches ? e.touches[0] : e;
        if (!pt) return;
        const dx = pt.clientX - this.startX;
        const dy = pt.clientY - this.startY;

        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
          this.dragMoved = true;
          if (e.cancelable) e.preventDefault();
        }

        // Pointer deltas are in zoomed page pixels; the widget lives in unzoomed local pixels.
        const s = this._dragScale || 1;
        const m = this.getViewportMetrics();
        const newL = Math.max(0, Math.min(m.width - 48, this.initialLeft + dx * s));
        const newT = Math.max(0, Math.min(m.height - 48, this.initialTop + dy * s));

        btn.style.left = `${newL}px`;
        btn.style.top = `${newT}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';

        if (this.menuWrapperEl) {
          this.positionBubble(this.menuWrapperEl, this.menuWrapperEl.querySelector('.besing-bubble-panel'), this.menuWrapperEl.querySelector('.besing-bubble-arrow'));
        }
      };

      const onEnd = () => {
        if (!this.isDragging) return;
        this.isDragging = false;
        btn.style.transition = '';

        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onEnd);
        window.removeEventListener('touchmove', onMove);
        window.removeEventListener('touchend', onEnd);
        window.removeEventListener('touchcancel', onEnd);

        // Only a real drag moves the saved position; a tap leaves it alone.
        if (this.dragMoved) {
          const left = parseFloat(btn.style.left);
          const top = parseFloat(btn.style.top);
          if (!isNaN(left) && !isNaN(top)) {
            this.storage.setWidgetPosition({ x: Math.round(left), y: Math.round(top) });
          }
        }
        this.checkEdgeDocking(btn);

        if (!this.dragMoved && isTouch) {
          this._justTouchToggled = true;
          setTimeout(() => { this._justTouchToggled = false; }, 600);
          doToggle();
        }
      };

      btn.addEventListener('mousedown', onStart);
      btn.addEventListener('touchstart', onStart, { passive: true });
      btn.addEventListener('click', (e) => {
        if (this.dragMoved || this._justTouchToggled) {
          this.dragMoved = false;
          return;
        }
        doToggle();
      });
    }

    checkEdgeDocking(btn) {
      if (!btn) return;
      const m = this.getViewportMetrics();
      const clientW = m.width;
      const clientH = m.height;
      if (clientW < 200 || clientH < 200) return;

      // Measure unfolded: the fold transform would otherwise shift the rect toward the edge.
      btn.classList.remove('folded-left', 'folded-right', 'folded-top', 'folded-bottom');
      const rect = this.getLocalRect(btn);
      const margin = 14;

      if (rect.right >= clientW - margin) {
        btn.classList.add('folded-right');
      } else if (rect.left <= margin) {
        btn.classList.add('folded-left');
      }

      if (rect.top <= margin) {
        btn.classList.add('folded-top');
      } else if (rect.bottom >= clientH - margin) {
        btn.classList.add('folded-bottom');
      }
    }

    toggleModal() {
      if (this.menuWrapperEl) {
        this.closeModal();
      } else {
        this.openModal('extensions');
      }
    }

    openModal(view = 'extensions') {
      if (this.disposed || !IS_TOP_FRAME) return;
      if (this.outsideClickHandler) {
        document.removeEventListener('click', this.outsideClickHandler, true);
        document.removeEventListener('click', this.outsideClickHandler, false);
        this.outsideClickHandler = null;
      }
      if (this.menuWrapperEl) this.closeModal();
      // The host is torn down on blocked sites; mount it so Settings can still be opened to unblock.
      if (!this.shadow || !this.host || !this.host.isConnected) this.mount();
      if (!this.shadow) return;
      this.currentView = view;
      this.syncStorage();

      const wrapper = document.createElement('div');
      wrapper.className = 'besing-bubble-wrapper';

      const arrow = document.createElement('div');
      arrow.className = 'besing-bubble-arrow';
      wrapper.appendChild(arrow);

      const panel = document.createElement('div');
      panel.className = 'besing-bubble-panel';
      wrapper.appendChild(panel);

      const header = document.createElement('div');
      header.className = 'besing-header';

      const logoGroup = document.createElement('div');
      logoGroup.className = 'besing-logo-group';

      const logoIcon = document.createElement('div');
      logoIcon.className = 'besing-logo-icon';
      const logoSvg = this.createSVG(`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>`);
      if (logoSvg) logoIcon.appendChild(logoSvg);
      logoGroup.appendChild(logoIcon);

      const titleGroup = document.createElement('div');
      const titleSpan = document.createElement('span');
      titleSpan.className = 'besing-title';
      titleSpan.textContent = BESUpdater.isStableLoader() ? 'BESing Stable' : 'BESing Packed';
      const tagSpan = document.createElement('span');
      tagSpan.className = 'besing-tag';
      tagSpan.textContent = `v${BESUpdater.CURRENT_VERSION}`;
      titleGroup.appendChild(titleSpan);
      titleGroup.appendChild(tagSpan);
      logoGroup.appendChild(titleGroup);
      header.appendChild(logoGroup);

      const headerActions = document.createElement('div');
      headerActions.className = 'besing-header-actions';

      const settingsBtn = document.createElement('button');
      settingsBtn.className = `besing-btn-icon ${this.currentView === 'settings' ? 'active' : ''}`;
      settingsBtn.id = 'besing-btn-settings';
      settingsBtn.title = 'Settings';
      const settingsSvg = this.createSVG(`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>`);
      if (settingsSvg) settingsBtn.appendChild(settingsSvg);
      headerActions.appendChild(settingsBtn);

      const expandBtn = document.createElement('button');
      expandBtn.className = 'besing-btn-icon';
      expandBtn.id = 'besing-btn-expand';
      expandBtn.title = 'Toggle Size';
      const expandSvg = this.createSVG(`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`);
      if (expandSvg) expandBtn.appendChild(expandSvg);
      headerActions.appendChild(expandBtn);

      const closeBtn = document.createElement('button');
      closeBtn.className = 'besing-btn-icon';
      closeBtn.id = 'besing-btn-close';
      closeBtn.title = 'Close';
      const closeSvg = this.createSVG(`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`);
      if (closeSvg) closeBtn.appendChild(closeSvg);
      headerActions.appendChild(closeBtn);

      header.appendChild(headerActions);
      panel.appendChild(header);

      const body = document.createElement('div');
      body.className = 'besing-body';
      body.id = 'besing-body';
      panel.appendChild(body);

      this.shadow.appendChild(wrapper);
      this.menuWrapperEl = wrapper;

      this.positionBubble(wrapper, panel, arrow);

      wrapper.addEventListener('click', (e) => e.stopPropagation());
      wrapper.addEventListener('mousedown', (e) => e.stopPropagation());

      closeBtn.onclick = (e) => {
        e.stopPropagation();
        this.closeModal();
      };
      expandBtn.onclick = (e) => {
        e.stopPropagation();
        this.isExpanded = !this.isExpanded;
        panel.classList.toggle('is-expanded', this.isExpanded);
        this.positionBubble(wrapper, panel, arrow);
      };
      settingsBtn.onclick = (e) => {
        e.stopPropagation();
        this.currentView = this.currentView === 'settings' ? 'extensions' : 'settings';
        settingsBtn.classList.toggle('active', this.currentView === 'settings');
        this.renderBody();
      };

      setTimeout(() => {
        if (!this.menuWrapperEl || this.menuWrapperEl !== wrapper) return;
        this.outsideClickHandler = (e) => {
          if (!this.menuWrapperEl) return;
          // Ignore programmatic clicks (e.g. file downloads) and brief file-picker/download guards.
          if (e && e.isTrusted === false) return;
          if (Date.now() < (this._suppressOutsideCloseUntil || 0)) return;
          const path = e.composedPath ? e.composedPath() : [];
          if (!path.includes(wrapper) && (!this.widgetEl || !path.includes(this.widgetEl))) {
            this.closeModal();
          }
        };
        document.addEventListener('click', this.outsideClickHandler);
      }, 80);

      this.renderBody();
    }

    positionBubble(wrapper, panel, arrow) {
      if (panel) {
        panel.style.removeProperty('max-height');
        panel.style.removeProperty('min-height');
      }
      if (this.isExpanded) {
        wrapper.style.left = '50%';
        wrapper.style.top = '50%';
        wrapper.style.bottom = 'auto';
        wrapper.style.right = 'auto';
        wrapper.style.transform = 'translate(-50%, -50%)';
        arrow.style.display = 'none';
        return;
      }

      arrow.style.display = 'block';
      const margin = 14;
      const m = this.getViewportMetrics();
      const bubbleW = Math.min(390, Math.max(200, m.width - 28));

      if (this.widgetEl) {
        const clientW = m.width;
        const clientH = m.height;
        const rect = this.getLocalRect(this.widgetEl);
        const center = rect.left + rect.width / 2;
        const left = Math.max(margin, Math.min(clientW - bubbleW - margin, center - bubbleW / 2));
        const isBottom = rect.top > clientH / 2;

        // Cap the panel to the space on its side of the widget so it never runs off screen.
        const available = isBottom ? rect.top - 10 - margin : clientH - rect.bottom - 10 - margin;
        if (panel) panel.style.setProperty('max-height', `${Math.max(200, Math.round(available))}px`, 'important');
        if (panel) panel.style.setProperty('min-height', `${Math.min(380, Math.max(200, Math.round(available)))}px`, 'important');

        if (isBottom) {
          wrapper.style.bottom = `${clientH - rect.top + 10}px`;
          wrapper.style.top = 'auto';
          arrow.className = 'besing-bubble-arrow arrow-bottom';
        } else {
          wrapper.style.top = `${rect.bottom + 10}px`;
          wrapper.style.bottom = 'auto';
          arrow.className = 'besing-bubble-arrow arrow-top';
        }

        wrapper.style.left = `${left}px`;
        wrapper.style.right = 'auto';
        wrapper.style.transform = 'none';

        const arrowX = Math.max(16, Math.min(bubbleW - 24, center - left - 7));
        arrow.style.left = `${arrowX}px`;
      } else {
        wrapper.style.right = '20px';
        wrapper.style.bottom = '80px';
        arrow.style.display = 'none';
      }
    }

    renderBody() {
      const body = this.menuWrapperEl ? this.menuWrapperEl.querySelector('#besing-body') : null;
      if (!body) return;
      const prevScroll = body.scrollTop;
      const isSameView = this._prevRenderedView === this.currentView
        && (this.currentView !== 'script-config' || this._prevConfigScriptId === this.activeConfigScriptId);
      this._prevRenderedView = this.currentView;
      this._prevConfigScriptId = this.currentView === 'script-config' ? this.activeConfigScriptId : null;
      try {
        this.setSafeHTML(body, '');
        if (!isSameView) {
          body.scrollTop = 0;
          requestAnimationFrame(() => { if (body) body.scrollTop = 0; });
        }

      if (this.currentView === 'settings') {
        const currentHost = window.location.hostname || 'localhost';
        const curTheme = this.storage.getTheme();
        const cloudCfg = this.cloud.getConfig();
        const cloudCreds = this.cloud.parseSyncLink(cloudCfg.syncLink);
        const cloudLinked = Boolean(cloudCreds);
        const escCloud = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const cloudLabelFrom = (creds, acct, dev) => {
          if (!creds) return 'Not Linked';
          let proj = '';
          try { proj = new URL(creds.url).hostname.split('.')[0]; } catch (e) {}
          if (acct) return proj ? `${acct} · ${proj}` : acct;
          if (proj) return proj;
          return dev || 'Linked';
        };
        const initialCloudPill = cloudLabelFrom(cloudCreds, cloudCfg.accountLabel, cloudCfg.deviceName);

        this.setSafeHTML(body, `
          <div class="besing-settings-section">
            <div class="besing-site-card">
              <div class="besing-site-card-header">
                <div>
                  <div class="besing-section-title" style="color:#38bdf8;">Current Website</div>
                  <div class="besing-current-domain">${currentHost}</div>
                </div>
                <div style="display:flex;align-items:center;gap:10px;">
                  <span style="font-size:11px;color:${this.storage.isCurrentBlocked() ? '#f87171' : '#94a3b8'};">${this.storage.isCurrentBlocked() ? 'Site Disabled' : 'Disable on this site'}</span>
                  <label class="besing-switch" title="Disable all scripts on ${currentHost}">
                    <input type="checkbox" id="besing-btn-turn-off-site" ${this.storage.isCurrentBlocked() ? 'checked' : ''}>
                    <span class="besing-slider"></span>
                  </label>
                </div>
              </div>
            </div>

            <div class="besing-update-card" id="besing-cloud-card" style="border-color:${cloudLinked ? 'rgba(16,185,129,0.5)' : 'rgba(245,158,11,0.35)'};">
              <div class="besing-update-header">
                <span class="besing-section-title">Global Sync Link</span>
                <span class="besing-status-pill ${cloudLinked ? 'connected' : ''}" id="besing-cloud-pill" style="${cloudLinked ? 'background:rgba(16,185,129,0.22);color:#34d399;border-color:rgba(16,185,129,0.55);font-weight:700;' : 'background:rgba(245,158,11,0.16);color:#fbbf24;border-color:rgba(245,158,11,0.35);'}">
                  <span id="besing-cloud-pill-text">${escCloud(initialCloudPill)}</span>
                </span>
              </div>
              <div style="display:flex;flex-direction:column;gap:6px;">
                <div style="display:flex;align-items:center;gap:4px;">
                  <input type="password" class="besing-test-input" id="besing-cloud-link" placeholder="Paste besing-sync://... link" value="${escCloud(cloudCfg.syncLink)}" style="flex:1;min-width:0;font-family:monospace;font-size:11px;">
                  <button type="button" class="besing-btn-icon" id="btn-cloud-vis" title="Show / Hide link" style="width:32px;height:32px;flex-shrink:0;">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                  </button>
                  <button type="button" class="besing-btn-icon" id="btn-cloud-copy" title="Copy link" style="width:32px;height:32px;flex-shrink:0;">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                  </button>
                </div>
                <div style="display:flex;gap:6px;">
                  <input type="text" class="besing-test-input" id="besing-cloud-device" placeholder="Device Name" value="${escCloud(cloudCfg.deviceName)}" style="flex:1;min-width:0;">
                  <input type="text" class="besing-test-input" id="besing-cloud-account" placeholder="Profile / User" value="${escCloud(cloudCfg.accountLabel)}" style="flex:1;min-width:0;">
                </div>
                <button type="button" class="besing-btn-sub-action" id="btn-cloud-primary" style="width:100%;min-height:34px;font-size:11.5px;font-weight:700;${cloudLinked ? 'background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.4);color:#fca5a5;' : 'background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.45);color:#34d399;'}">${cloudLinked ? 'Unlink' : 'Save & Test'}</button>
                <div id="besing-cloud-msg" style="font-size:10px;color:#94a3b8;line-height:1.35;"></div>
                <div id="besing-cloud-traffic" style="font-size:10px;color:#64748b;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;"></div>
                <details style="margin-top:2px;">
                  <summary style="font-size:10px;color:#a5b4fc;cursor:pointer;user-select:none;">Link Generator</summary>
                  <div style="display:flex;flex-direction:column;gap:5px;margin-top:6px;">
                    <input type="text" class="besing-test-input" id="besing-cloud-gen-url" placeholder="https://your-project.supabase.co">
                    <input type="password" class="besing-test-input" id="besing-cloud-gen-key" placeholder="Supabase publishable / anon key">
                    <button type="button" class="besing-btn-sub-action" id="btn-cloud-generate" style="background:rgba(99,102,241,0.22);border:1px solid rgba(99,102,241,0.45);color:#a5b4fc;">Generate Sync Link</button>
                    <textarea class="besing-test-input" id="besing-cloud-gen-sql" readonly rows="3" style="display:none;font-family:monospace;font-size:10px;"></textarea>
                  </div>
                </details>
              </div>
            </div>

            <div class="besing-theme-picker">
              <div class="besing-section-title">Display Pattern & Desktop Pet</div>
              <div class="besing-theme-grid">
                <button class="besing-theme-btn ${curTheme==='cyber-pet'?'active':''}" data-t="cyber-pet">
                  <svg width="20" height="20" viewBox="0 0 32 32" fill="none"><rect x="5" y="8" width="22" height="18" rx="8" fill="#1e1b4b" stroke="#818cf8" stroke-width="2"/><ellipse cx="11.5" cy="16.5" rx="2.5" ry="3.5" fill="#38bdf8"/><ellipse cx="20.5" cy="16.5" rx="2.5" ry="3.5" fill="#38bdf8"/></svg>
                  <span>Cyber Pet</span>
                </button>
                <button class="besing-theme-btn ${curTheme==='slime'?'active':''}" data-t="slime">
                  <svg width="20" height="20" viewBox="0 0 32 32" fill="none"><path d="M7 22C7 13 10 9 16 9C22 9 25 13 25 22C25 25 21 26 16 26C11 26 7 25 7 22Z" fill="#065f46" stroke="#34d399" stroke-width="2"/></svg>
                  <span>Cozy Slime</span>
                </button>
                <button class="besing-theme-btn ${curTheme==='pixel-dino'?'active':''}" data-t="pixel-dino">
                  <svg width="20" height="20" viewBox="0 0 32 32" fill="none"><rect x="6" y="8" width="20" height="18" rx="6" fill="#14532d" stroke="#4ade80" stroke-width="2"/></svg>
                  <span>Pixel Dino</span>
                </button>
                <button class="besing-theme-btn ${curTheme==='minimal'?'active':''}" data-t="minimal">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/></svg>
                  <span>Minimal</span>
                </button>
              </div>
            </div>

            <div class="besing-update-card">
              <div class="besing-update-header">
                <span class="besing-section-title">Update Channel</span>
                <span class="besing-status-pill connected" id="besing-update-pill">
                  <span id="besing-update-pill-text">v${BESUpdater.CURRENT_VERSION}</span>
                </span>
              </div>
              <div style="font-size:11px;color:#94a3b8;margin-bottom:6px;">
                ${BESUpdater.isStableLoader() ? 'Mode: <strong style="color:#38bdf8;">BESing Stable (Bootstrapper)</strong> (Automatic silent updates)' : 'Mode: <strong style="color:#a78bfa;">BESing Packed (Standalone)</strong> (Updates via Userscript Manager)'}
              </div>
              ${(!BESUpdater.isStableLoader() && ((typeof window !== 'undefined' && (window.__BESING_ENVIRONMENT__ === 'stable-loader' || typeof window.__BESING_AUTO_UPDATE__ === 'function')) || (typeof unsafeWindow !== 'undefined' && (unsafeWindow.__BESING_ENVIRONMENT__ === 'stable-loader' || typeof unsafeWindow.__BESING_AUTO_UPDATE__ === 'function')))) ? `
                <div style="background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);border-radius:8px;padding:8px 10px;margin-bottom:8px;font-size:11px;color:#fca5a5;line-height:1.4;">
                  ⚠️ <strong>Duplicate Active:</strong> "BESing Stable" bootstrapper is also running on this page. Please disable "BESing Stable" in your userscript manager to prevent conflicts.
                </div>
              ` : ''}
              <div class="besing-update-actions">
                <button class="besing-btn-sync" id="besing-btn-check-update" style="flex:1;">
                  ${BESUpdater.isStableLoader() ? 'Check & Auto-Update Now' : 'Check Updates Now'}
                </button>
              </div>
              <div class="besing-update-msg" id="besing-update-msg">
                ${BESUpdater.isStableLoader() ? 'Updates download and apply automatically in background.' : 'Checks against Greasy Fork / GitHub releases.'}
              </div>
            </div>

            <div class="besing-update-card" style="background:rgba(148,163,184,0.05);border-color:rgba(148,163,184,0.2);">
              <div class="besing-update-header">
                <span class="besing-section-title">Debug Log</span>
                <button type="button" class="besing-btn-sub-action" id="besing-btn-clear-boot-log">Clear</button>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:2px;">
                <span style="font-size:10.5px;color:#cbd5e1;font-weight:600;">Save to DB (24h)</span>
                <span id="besing-logsync-status" style="font-size:9.5px;color:#94a3b8;">${this.storage.getLogSyncMode() === 'all' ? 'All Devices' : (this.storage.getLogSyncMode() === 'device' ? 'This Device' : 'Off')}</span>
              </div>
              <div class="besing-segmented-group" id="group-log-sync-mode" style="margin-top:2px;">
                <button type="button" class="besing-segmented-btn ${this.storage.getLogSyncMode() === 'off' ? 'active' : ''}" data-log-mode="off">Off</button>
                <button type="button" class="besing-segmented-btn ${this.storage.getLogSyncMode() === 'device' ? 'active' : ''}" data-log-mode="device">This Device</button>
                <button type="button" class="besing-segmented-btn ${this.storage.getLogSyncMode() === 'all' ? 'active' : ''}" data-log-mode="all">All Devices</button>
              </div>
              <button type="button" class="besing-btn-sub-action" id="besing-btn-show-logs" style="width:100%;min-height:34px;font-size:11.5px;font-weight:700;color:#38bdf8;border-color:rgba(56,189,248,0.35);">Show Logs</button>
              <div id="besing-boot-log-msg" style="font-size:10px;color:#34d399;display:none;"></div>
              <div id="besing-boot-log-list" style="display:flex;flex-direction:column;gap:4px;max-height:150px;overflow-y:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;color:#cbd5e1;">Loading...</div>
            </div>

            <div class="besing-site-rules-wrap">
              <div class="besing-blocklist-header">
                <span class="besing-blocklist-title">Site Specific Rules</span>
                <span class="besing-blocklist-count" id="besing-rules-count">0</span>
              </div>
              <div class="besing-site-rules-list" id="besing-site-rules-container"></div>
              <div class="besing-add-override-row" style="margin-top:10px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                <input type="text" class="besing-input-sm" id="besing-settings-new-host" placeholder="domain (e.g. google.com, rbc.com)" style="flex:1 1 100%;min-width:0;">
                <select class="besing-select-sm" id="besing-settings-new-script" style="flex:1 1 0;min-width:0;">
                  ${this.modules.filter(mod => this.storage.getActivationMode(mod.id) === 'site').map(mod => `<option value="${mod.id}">${mod.name}</option>`).join('')}
                </select>
                <select class="besing-select-sm" id="besing-settings-new-mode" style="flex:1 1 0;min-width:0;">
                  <option value="site">Site Only (ON)</option>
                  <option value="site-off">Excluded (OFF)</option>
                </select>
                <button type="button" class="besing-btn-sub-action" id="besing-settings-btn-add-rule" style="color:#38bdf8;border-color:rgba(56,189,248,0.3);font-weight:700;">+ Add</button>
              </div>
            </div>
          </div>
        `);

        body.querySelectorAll('.besing-theme-btn').forEach(btn => {
          btn.onclick = async () => {
            const t = btn.getAttribute('data-t');
            await this.storage.setTheme(t);
            this.updatePetIcon(this.widgetEl);
            body.querySelectorAll('.besing-theme-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
          };
        });

        // Manager-level Global Sync Link settings handlers
        (() => {
          const cCard = body.querySelector('#besing-cloud-card');
          const cLink = body.querySelector('#besing-cloud-link');
          const cDev = body.querySelector('#besing-cloud-device');
          const cAcct = body.querySelector('#besing-cloud-account');
          const cMsg = body.querySelector('#besing-cloud-msg');
          const cTraffic = body.querySelector('#besing-cloud-traffic');
          const cPillWrap = body.querySelector('#besing-cloud-pill');
          const cPill = body.querySelector('#besing-cloud-pill-text');
          const btnPrimary = body.querySelector('#btn-cloud-primary');

          let savedLink = (cloudCfg.syncLink || '').trim();
          let savedDev = (cloudCfg.deviceName || '').trim();
          let savedAcct = (cloudCfg.accountLabel || '').trim();
          let isCurrentlyLinked = cloudLinked;

          const fmtB = (n) => {
            const v = Number(n) || 0;
            if (v < 1024) return `${v} B`;
            if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
            return `${(v / (1024 * 1024)).toFixed(2)} MB`;
          };

          const updatePillVisual = (linked, creds, acct, dev) => {
            if (cPill) cPill.textContent = cloudLabelFrom(creds, acct, dev);
            if (cPillWrap) {
              cPillWrap.style.cssText = linked
                ? 'background:rgba(16,185,129,0.22);color:#34d399;border-color:rgba(16,185,129,0.55);font-weight:700;'
                : 'background:rgba(245,158,11,0.16);color:#fbbf24;border-color:rgba(245,158,11,0.35);';
            }
            if (cCard) {
              cCard.style.borderColor = linked ? 'rgba(16,185,129,0.5)' : 'rgba(245,158,11,0.35)';
            }
          };

          const syncPrimaryButton = () => {
            if (!btnPrimary || !cLink) return;
            const curLink = cLink.value.trim();
            const curDev = (cDev && cDev.value ? cDev.value.trim() : '');
            const curAcct = (cAcct && cAcct.value ? cAcct.value.trim() : '');
            const linkDirty = curLink !== savedLink;
            const metaDirty = curDev !== savedDev || curAcct !== savedAcct;

            if (isCurrentlyLinked && !linkDirty && !metaDirty) {
              btnPrimary.dataset.action = 'unlink';
              btnPrimary.textContent = 'Unlink';
              btnPrimary.style.cssText = 'width:100%;min-height:34px;font-size:11.5px;font-weight:700;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.4);color:#fca5a5;';
            } else if (isCurrentlyLinked && !linkDirty && metaDirty) {
              btnPrimary.dataset.action = 'save-meta';
              btnPrimary.textContent = 'Save Identity';
              btnPrimary.style.cssText = 'width:100%;min-height:34px;font-size:11.5px;font-weight:700;background:rgba(56,189,248,0.2);border:1px solid rgba(56,189,248,0.45);color:#38bdf8;';
            } else {
              btnPrimary.dataset.action = 'save';
              btnPrimary.textContent = 'Save & Test';
              btnPrimary.style.cssText = 'width:100%;min-height:34px;font-size:11.5px;font-weight:700;background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.45);color:#34d399;';
            }
          };
          syncPrimaryButton();

          if (cLink) cLink.oninput = syncPrimaryButton;
          if (cDev) cDev.oninput = syncPrimaryButton;
          if (cAcct) cAcct.oninput = syncPrimaryButton;

          this.cloud.getInfo().then(info => {
            if (!info || !info.ok) return;
            if (cAcct && info.detectedEmail && !cAcct.value) {
              cAcct.placeholder = `Auto: ${info.detectedEmail}`;
            }
            if (cTraffic && info.stats) {
              cTraffic.textContent = `Today: ↑ ${fmtB(info.stats.bytesSentToday)} (${info.stats.pushesToday || 0}p) · ↓ ${fmtB(info.stats.bytesReceivedToday)} (${info.stats.pullsToday || 0}g)`;
            }
          }).catch(() => {});

          const btnVis = body.querySelector('#btn-cloud-vis');
          if (btnVis && cLink) {
            const eyeOpen = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
            const eyeOff = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>';
            btnVis.onclick = () => {
              const show = cLink.type === 'password';
              cLink.type = show ? 'text' : 'password';
              this.setSafeHTML(btnVis, show ? eyeOff : eyeOpen);
            };
          }

          const btnCopy = body.querySelector('#btn-cloud-copy');
          if (btnCopy && cLink) {
            btnCopy.onclick = () => {
              const v = cLink.value.trim();
              if (!v) { if (cMsg) cMsg.textContent = 'No Sync Link configured.'; return; }
              copyTextToClipboard(v).then(ok => {
                if (cMsg) {
                  cMsg.textContent = ok ? 'Sync Link copied!' : 'Tap the eye icon to copy manually.';
                  cMsg.style.color = ok ? '#34d399' : '#fbbf24';
                }
              });
            };
          }

          if (btnPrimary && cLink) {
            btnPrimary.onclick = async () => {
              const action = btnPrimary.dataset.action || 'save';
              if (action === 'unlink') {
                cLink.value = '';
                savedLink = '';
                isCurrentlyLinked = false;
                await this.cloud.setConfig({ syncLink: '' });
                await this.applyScriptConfig('browser-sync', { syncLink: '' });
                updatePillVisual(false, null, '', '');
                syncPrimaryButton();
                if (cMsg) { cMsg.textContent = 'Unlinked.'; cMsg.style.color = '#94a3b8'; }
                return;
              }

              const raw = cLink.value.trim();
              const dev = (cDev && cDev.value ? cDev.value.trim() : '') || this.cloud.defaultDeviceName();
              const acct = (cAcct && cAcct.value ? cAcct.value.trim() : '');

              if (action === 'save-meta') {
                await this.cloud.setConfig({ deviceName: dev, accountLabel: acct });
                savedDev = dev;
                savedAcct = acct;
                updatePillVisual(true, this.cloud.parseSyncLink(savedLink), acct, dev);
                syncPrimaryButton();
                if (cMsg) { cMsg.textContent = 'Saved identity.'; cMsg.style.color = '#34d399'; }
                return;
              }

              if (!raw) {
                await this.cloud.setConfig({ deviceName: dev, accountLabel: acct });
                savedDev = dev;
                savedAcct = acct;
                syncPrimaryButton();
                if (cMsg) { cMsg.textContent = 'Saved identity.'; cMsg.style.color = '#94a3b8'; }
                return;
              }
              const parsed = this.cloud.parseSyncLink(raw);
              if (!parsed) {
                if (cMsg) { cMsg.textContent = 'Invalid Sync Link format.'; cMsg.style.color = '#fca5a5'; }
                return;
              }
              btnPrimary.disabled = true;
              btnPrimary.textContent = 'Testing...';
              const res = await this.cloud.testConnection(raw);
              btnPrimary.disabled = false;
              if (!res || !res.ok) {
                syncPrimaryButton();
                if (cMsg) { cMsg.textContent = `Connection failed: ${(res && res.error) || 'unknown error'}`; cMsg.style.color = '#fca5a5'; }
                return;
              }
              await this.cloud.setConfig({ syncLink: raw, deviceName: dev, accountLabel: acct });
              savedLink = raw;
              savedDev = dev;
              savedAcct = acct;
              isCurrentlyLinked = true;
              updatePillVisual(true, parsed, acct, dev);
              syncPrimaryButton();
              if (cMsg) { cMsg.textContent = `Connected in ${res.latencyMs}ms (${res.deviceCount} device(s)).`; cMsg.style.color = '#34d399'; }
            };
          }

          const btnGen = body.querySelector('#btn-cloud-generate');
          if (btnGen) {
            btnGen.onclick = async () => {
              const u = (body.querySelector('#besing-cloud-gen-url')?.value || '').trim();
              const k = (body.querySelector('#besing-cloud-gen-key')?.value || '').trim();
              const b = await this.cloud.generateSetupBundle(u, k, 7);
              if (!b || !b.ok) {
                if (cMsg) { cMsg.textContent = (b && b.error) || 'Failed to generate Sync Link.'; cMsg.style.color = '#fca5a5'; }
                return;
              }
              if (cLink) { cLink.value = b.syncLink; syncPrimaryButton(); }
              const sqlEl = body.querySelector('#besing-cloud-gen-sql');
              if (sqlEl) { sqlEl.value = b.sql; sqlEl.style.display = 'block'; }
              if (cMsg) { cMsg.textContent = 'Generated! Run SQL in Supabase, then tap Save & Test.'; cMsg.style.color = '#34d399'; }
            };
          }
        })();

        const bootLogList = body.querySelector('#besing-boot-log-list');
        const bootLogMsg = body.querySelector('#besing-boot-log-msg');
        // Built ahead of the tap: iOS only allows clipboard writes and sharing during the tap
        // itself, and awaiting storage first would use that window up.
        let bootLogReport = '';
        const renderBootLog = async () => {
          if (!bootLogList) return;
          const entries = await BESBootLog.read();
          bootLogReport = await BESBootLog.buildReport();
          bootLogList.textContent = '';
          if (!entries.length) {
            bootLogList.textContent = 'No page loads recorded yet.';
            return;
          }
          entries.forEach(e => {
            const s = e.stages || {};
            const when = new Date(e.t || 0);
            const pad = (n) => String(n).padStart(2, '0');
            const time = `${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}:${pad(when.getMinutes())}`;
            const status = BESBootLog.statusOf(e);
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;justify-content:space-between;gap:8px;';
            const left = document.createElement('span');
            left.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            left.textContent = `${time} ${e.host || ''}`;
            const right = document.createElement('span');
            right.style.cssText = `flex-shrink:0;color:${s.mounted !== undefined ? '#34d399' : (s.blocked !== undefined ? '#94a3b8' : '#fbbf24')};`;
            right.textContent = e.id === (BESBootLog.entry && BESBootLog.entry.id) ? `${status} (this page)` : status;
            row.appendChild(left);
            row.appendChild(right);
            bootLogList.appendChild(row);
          });
        };
        renderBootLog();
        const showBootLogMsg = (text, color) => {
          if (!bootLogMsg) return;
          bootLogMsg.textContent = text;
          bootLogMsg.style.color = color;
          bootLogMsg.style.display = 'block';
        };
        const showLogsBtn = body.querySelector('#besing-btn-show-logs');
        if (showLogsBtn) {
          showLogsBtn.onclick = async () => {
            openBootLogViewer(bootLogReport || await BESBootLog.buildReport());
          };
        }
        const clearBootLogBtn = body.querySelector('#besing-btn-clear-boot-log');
        if (clearBootLogBtn) {
          clearBootLogBtn.onclick = async () => {
            await BESBootLog.clear();
            if (bootLogMsg) bootLogMsg.style.display = 'none';
            renderBootLog();
          };
        }

        // 3-stage Cloud Debug Log selector (Off | This Device | All Devices)
        const logSyncGroup = body.querySelector('#group-log-sync-mode');
        const logSyncStatus = body.querySelector('#besing-logsync-status');
        const updateLogSyncUI = (activeMode, remoteBy = '') => {
          if (logSyncGroup) {
            logSyncGroup.querySelectorAll('.besing-segmented-btn').forEach(b => {
              b.classList.toggle('active', b.getAttribute('data-log-mode') === activeMode);
            });
          }
          if (logSyncStatus) {
            if (activeMode === 'all') logSyncStatus.textContent = remoteBy ? `All (by ${remoteBy})` : 'All Devices';
            else if (activeMode === 'device') logSyncStatus.textContent = 'This Device';
            else logSyncStatus.textContent = 'Off';
          }
        };
        if (this.cloud.isConfigured()) {
          this.logSync.refreshPolicy({ force: true }).then(pol => {
            if (pol && pol.ok) updateLogSyncUI(pol.mode, pol.meta && pol.meta.remoteAllBy);
          }).catch(() => {});
        }
        if (logSyncGroup) {
          logSyncGroup.querySelectorAll('.besing-segmented-btn').forEach(btn => {
            btn.onclick = async () => {
              const mode = btn.getAttribute('data-log-mode') || 'off';
              showBootLogMsg('Updating...', '#94a3b8');
              const r = await this.logSync.setMode(mode);
              if (r && r.ok) {
                updateLogSyncUI(r.mode);
                showBootLogMsg(
                  r.mode === 'all' ? 'Saving logs for all devices (24h).'
                  : (r.mode === 'device' ? 'Saving logs for this device (24h).' : 'Cloud log off for all devices.'),
                  '#34d399'
                );
              } else {
                showBootLogMsg((r && r.error) || 'Failed to update.', '#fca5a5');
              }
            };
          });
        }

        const checkBtn = body.querySelector('#besing-btn-check-update');
        const updateMsg = body.querySelector('#besing-update-msg');
        checkBtn.onclick = async () => {
          checkBtn.disabled = true;
          updateMsg.textContent = 'Checking for updates...';
          try {
            const res = await this.updater.checkForUpdates(true);
            if (res.ok) {
              if (res.hasUpdate) {
                if (res.isStableLoader && res.autoUpdated) {
                  this.setSafeHTML(updateMsg, `<span style="color:#10b981;font-weight:700;">✅ Auto-Updated to v${res.remoteVersion}!</span> The latest code is installed. <button id="besing-btn-reload-now" style="margin-left:8px;padding:3px 8px;font-size:11px;background:#10b981;color:#fff;border:none;border-radius:4px;cursor:pointer;">Reload Page</button> to activate.`);
                  const rBtn = body.querySelector('#besing-btn-reload-now');
                  if (rBtn) rBtn.onclick = () => window.location.reload();
                } else {
                  this.setSafeHTML(updateMsg, `<span style="color:#a78bfa;font-weight:700;">Update found!</span> v${res.remoteVersion} available. <a href="${res.downloadUrl}" target="_blank" style="color:#38bdf8;text-decoration:underline;">Click here to install update via Userscript Manager</a>.`);
                }
              } else {
                updateMsg.textContent = `✅ BESing is up to date (v${res.currentVersion}).`;
              }
            } else {
              updateMsg.textContent = `Check failed: ${res.error}`;
            }
          } catch (err) {
            updateMsg.textContent = `Error: ${err.message}`;
          } finally {
            checkBtn.disabled = false;
          }
        };

        body.querySelector('#besing-btn-turn-off-site').onchange = async (e) => {
          const val = e.target.checked;
          await this.storage.setSiteDisabledAll(currentHost, val);
          this.refreshCurrentSiteModules();
          if (!val) this.startHeartbeat();
          renderSiteRulesList();
        };

        // Groups start collapsed except the current site; the open set survives re-renders.
        const expandedHosts = new Set([currentHost.toLowerCase()]);
        const renderSiteRulesList = () => {
          const container = body.querySelector('#besing-site-rules-container');
          const countEl = body.querySelector('#besing-rules-count');
          if (!container) return;
          this.setSafeHTML(container, '');
          const allRules = this.storage.getAllSiteRules();
          const hosts = Object.keys(allRules).sort();
          if (countEl) countEl.textContent = hosts.length;

          if (!hosts.length) {
            this.setSafeHTML(container, '<div class="besing-empty-state">No site-specific rules configured.<br><span style="font-size:10px;color:#64748b;">Set a script to "SITE" in the main list to enable it for a single site.</span></div>');
            return;
          }

          hosts.forEach(host => {
            const rule = allRules[host];
            const group = document.createElement('div');
            group.className = expandedHosts.has(host) ? 'besing-site-group' : 'besing-site-group collapsed';

            let ruleCount = 0;
            if (rule.disableAll) ruleCount++;
            if (rule.scripts) ruleCount += Object.keys(rule.scripts).length;
            if (rule.configs) ruleCount += Object.keys(rule.configs).length;

            const groupHeader = document.createElement('div');
            groupHeader.className = 'besing-site-group-header';
            this.setSafeHTML(groupHeader, `
              <div class="besing-site-group-title">
                <svg class="besing-site-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
                <span class="besing-site-host">${host}</span>
                <span class="besing-site-rule-count">${ruleCount} configured</span>
              </div>
              <button type="button" class="besing-btn-del-site" title="Remove all rules for ${host}">Remove Site</button>
            `);

            // Collapsible dropdown toggle: click header to expand/collapse rules
            groupHeader.onclick = (e) => {
              if (e.target.closest('.besing-btn-del-site')) return;
              const collapsed = group.classList.toggle('collapsed');
              if (collapsed) expandedHosts.delete(host);
              else expandedHosts.add(host);
            };

            groupHeader.querySelector('.besing-btn-del-site').onclick = async (e) => {
              e.stopPropagation();
              await this.storage.removeSiteRule(host, 'all');
              renderSiteRulesList();
              this.refreshCurrentSiteModules();
            };
            group.appendChild(groupHeader);

            const rulesList = document.createElement('div');
            rulesList.className = 'besing-site-subrules';

            if (rule.disableAll) {
              const row = document.createElement('div');
              row.className = 'besing-site-rule-row';
              this.setSafeHTML(row, `
                <div class="besing-site-rule-info">
                  <span class="besing-site-rule-name" style="color:#f87171;font-weight:600;">Disable all</span>
                  <span class="besing-site-rule-tag" style="background:rgba(239,68,68,0.15);color:#fca5a5;">Site Disabled</span>
                </div>
                <div class="besing-site-rule-actions">
                  <label class="besing-switch besing-switch-sm">
                    <input type="checkbox" checked>
                    <span class="besing-slider"></span>
                  </label>
                  <button class="besing-rule-remove" title="Remove rule">✕</button>
                </div>
              `);
              row.querySelector('input').onchange = async (e) => {
                await this.storage.toggleSiteRule(host, 'disableAll', e.target.checked);
                renderSiteRulesList();
                this.refreshCurrentSiteModules();
              };
              row.querySelector('.besing-rule-remove').onclick = async (e) => {
                e.stopPropagation();
                await this.storage.removeSiteRule(host, 'disableAll');
                renderSiteRulesList();
                this.refreshCurrentSiteModules();
              };
              rulesList.appendChild(row);
            }

            if (rule.scripts) {
              Object.keys(rule.scripts).forEach(scriptId => {
                const isEnabled = !!rule.scripts[scriptId];
                const m = this.modules.find(mod => mod.id === scriptId) || { name: scriptId };
                const row = document.createElement('div');
                row.className = 'besing-site-rule-row';
                this.setSafeHTML(row, `
                  <div class="besing-site-rule-info">
                    <span class="besing-site-rule-name">${m.name}</span>
                    <span class="besing-site-rule-tag" style="${isEnabled ? 'background:rgba(56,189,248,0.15);color:#38bdf8;' : 'background:rgba(245,158,11,0.15);color:#fbbf24;'}">${isEnabled ? 'Site ON' : 'Excluded (OFF)'}</span>
                  </div>
                  <div class="besing-site-rule-actions">
                    <label class="besing-switch besing-switch-sm" title="Toggle between Site ON and Excluded (OFF)">
                      <input type="checkbox" ${isEnabled ? 'checked' : ''}>
                      <span class="besing-slider"></span>
                    </label>
                    <button class="besing-rule-remove" title="Remove rule">✕</button>
                  </div>
                `);
                row.querySelector('input').onchange = async (e) => {
                  const nextSiteMode = e.target.checked ? 'site' : 'site-off';
                  await this.onScriptModeChanged(scriptId, nextSiteMode);
                  await this.storage.setSiteOverride(scriptId, host, nextSiteMode);
                  renderSiteRulesList();
                  this.refreshCurrentSiteModules();
                };
                row.querySelector('.besing-rule-remove').onclick = async (e) => {
                  e.stopPropagation();
                  await this.storage.removeSiteOverride(scriptId, host);
                  renderSiteRulesList();
                  this.refreshCurrentSiteModules();
                };
                rulesList.appendChild(row);
              });
            }

            if (rule.configs) {
              Object.keys(rule.configs).forEach(scriptId => {
                const m = this.modules.find(mod => mod.id === scriptId) || { name: scriptId };
                const row = document.createElement('div');
                row.className = 'besing-site-rule-row';
                this.setSafeHTML(row, `
                  <div class="besing-site-rule-info">
                    <span class="besing-site-rule-name">${m.name}</span>
                    <span class="besing-site-rule-tag" style="background:rgba(167,139,250,0.15);color:#a78bfa;">Settings Locked</span>
                  </div>
                  <div class="besing-site-rule-actions">
                    <button class="besing-rule-remove" title="Unlock: discard this site's settings and use the global ones">✕</button>
                  </div>
                `);
                row.querySelector('.besing-rule-remove').onclick = async (e) => {
                  e.stopPropagation();
                  await this.storage.setConfigLock(scriptId, false, host);
                  renderSiteRulesList();
                  if (host === this.storage.getCurrentHost()) this.pushConfigToModule(scriptId);
                };
                rulesList.appendChild(row);
              });
            }

            if (ruleCount === 0) {
              const emptyRow = document.createElement('div');
              emptyRow.className = 'besing-site-rule-row';
              emptyRow.style.color = '#64748b';
              emptyRow.style.fontSize = '11px';
              emptyRow.style.padding = '6px 0';
              emptyRow.style.fontStyle = 'italic';
              emptyRow.textContent = 'No active rules configured for this site.';
              rulesList.appendChild(emptyRow);
            }

            group.appendChild(rulesList);
            container.appendChild(group);
          });
        };
        renderSiteRulesList();

        const btnAddSiteRule = body.querySelector('#besing-settings-btn-add-rule');
        if (btnAddSiteRule) {
          btnAddSiteRule.onclick = async () => {
            const inputH = body.querySelector('#besing-settings-new-host');
            const selectS = body.querySelector('#besing-settings-new-script');
            const selectM = body.querySelector('#besing-settings-new-mode');
            const rawH = (inputH ? inputH.value : '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
            if (!rawH) return;
            const scriptId = selectS ? selectS.value : (this.modules[0] ? this.modules[0].id : '');
            const modeVal = selectM ? selectM.value : 'site';
            await this.onScriptModeChanged(scriptId, modeVal);
            await this.storage.setSiteOverride(scriptId, rawH, modeVal);
            inputH.value = '';
            renderSiteRulesList();
            this.refreshCurrentSiteModules();
          };
        }

      } else if (this.currentView === 'script-config') {
        this.renderScriptConfig(body);
      } else {
        // Extensions View: search & sort hidden until user pulls down (unless a query is active).
        const showSearch = Boolean(this._searchRevealed || this.searchQuery);
        this.setSafeHTML(body, `
          <div class="besing-search-wrap ${showSearch ? '' : 'is-collapsed'}" id="besing-search-wrap">
            <svg class="besing-search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
            <input type="text" class="besing-search-input" placeholder="Search scripts..." value="${this.searchQuery}">
          </div>
          <div class="besing-ext-list" id="besing-ext-container"></div>
        `);

        const searchWrap = body.querySelector('#besing-search-wrap');
        const searchInput = body.querySelector('.besing-search-input');
        const extContainer = body.querySelector('#besing-ext-container');

        const revealSearch = (focusInput = false) => {
          if (!searchWrap) return;
          this._searchRevealed = true;
          searchWrap.classList.remove('is-collapsed');
          if (focusInput && searchInput) {
            setTimeout(() => { try { searchInput.focus(); } catch (e) {} }, 60);
          }
        };

        // Reveal search/sort bar when user pulls down at top of list (touch drag down or wheel up).
        let pullStartY = null;
        body.ontouchstart = (ev) => {
          if (this.currentView !== 'extensions') return;
          if (body.scrollTop <= 2 && ev.touches && ev.touches.length === 1) {
            pullStartY = ev.touches[0].clientY;
          } else {
            pullStartY = null;
          }
        };
        body.ontouchmove = (ev) => {
          if (pullStartY === null || this._searchRevealed) return;
          if (body.scrollTop > 2) { pullStartY = null; return; }
          const dy = (ev.touches && ev.touches[0]) ? ev.touches[0].clientY - pullStartY : 0;
          if (dy > 26) {
            pullStartY = null;
            revealSearch(false);
          }
        };
        body.ontouchend = () => { pullStartY = null; };
        body.onwheel = (ev) => {
          if (this.currentView !== 'extensions' || this._searchRevealed) return;
          if (body.scrollTop <= 0 && ev.deltaY < -8) {
            revealSearch(false);
          }
        };

        const renderCards = () => {
          const prevScroll = body ? body.scrollTop : 0;
          this.setSafeHTML(extContainer, '');
          const q = this.searchQuery;
          const currentHost = this.storage.getCurrentHost();
          const sortMode = this.storage.getScriptSort();
          const lastUsedMap = (this.storage.settings && this.storage.settings.scriptLastUsed) || {};

          const filtered = this.modules.filter(m => {
            if (!q) return true;
            return (m.name || '').toLowerCase().includes(q) || (m.description || '').toLowerCase().includes(q);
          });

          const modeRank = (m) => {
            const actMode = this.storage.getActivationMode(m.id);
            if (actMode === 'none') return 2;
            const st = this.storage.getScriptMode(m.id, currentHost);
            if (st === 'on') return 0;
            if (st === 'site') return 1;
            return 3;
          };

          const sorted = filtered.slice().sort((a, b) => {
            if (sortMode === 'recent') {
              const ta = Number(lastUsedMap[a.id]) || 0;
              const tb = Number(lastUsedMap[b.id]) || 0;
              if (tb !== ta) return tb - ta;
              return (a.name || a.id).localeCompare(b.name || b.id);
            }
            const ra = modeRank(a);
            const rb = modeRank(b);
            if (ra !== rb) return ra - rb;
            return (a.name || a.id).localeCompare(b.name || b.id);
          });

          const header = document.createElement('div');
          header.className = 'besing-section-heading';
          this.setSafeHTML(header, `
            <div style="display:flex;align-items:center;gap:6px;">
              <span>Scripts</span>
              <span class="besing-pill-count">${sorted.length}</span>
              <button type="button" class="besing-sort-btn" id="besing-btn-toggle-search" title="Search" style="padding:2px 5px;display:inline-flex;align-items:center;">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
              </button>
            </div>
            <div class="besing-sort-group" title="Sort scripts">
              <button type="button" class="besing-sort-btn ${sortMode === 'smart' ? 'active' : ''}" data-sort="smart" title="Smart sort">Smart</button>
              <button type="button" class="besing-sort-btn ${sortMode === 'recent' ? 'active' : ''}" data-sort="recent" title="Recent sort">Recent</button>
            </div>
          `);
          const toggleSearchBtn = header.querySelector('#besing-btn-toggle-search');
          if (toggleSearchBtn) {
            toggleSearchBtn.onclick = (e) => {
              e.stopPropagation();
              if (searchWrap && searchWrap.classList.contains('is-collapsed')) {
                revealSearch(true);
              } else if (searchWrap) {
                this._searchRevealed = false;
                this.searchQuery = '';
                if (searchInput) searchInput.value = '';
                searchWrap.classList.add('is-collapsed');
                renderCards();
              }
            };
          }
          header.querySelectorAll('.besing-sort-btn[data-sort]').forEach(btn => {
            btn.onclick = async (e) => {
              e.stopPropagation();
              const nextSort = btn.getAttribute('data-sort') || 'smart';
              await this.storage.setScriptSort(nextSort);
              renderCards();
            };
          });
          extContainer.appendChild(header);

          if (!sorted.length) {
            const empty = document.createElement('div');
            empty.className = 'besing-empty-state';
            empty.textContent = q ? 'No scripts match your search.' : 'No scripts found.';
            extContainer.appendChild(empty);
            if (body && prevScroll > 0) body.scrollTop = prevScroll;
            return;
          }

          sorted.forEach(m => {
            const card = document.createElement('div');
            card.className = 'besing-ext-card';
            card.setAttribute('data-id', m.id);
            const actMode = this.storage.getActivationMode(m.id); // 'site' | 'global' | 'none'
            let currentMode = this.storage.getScriptMode(m.id, currentHost); // 'none' | 'off' | 'site' | 'site-off' | 'on'

            const describeRotator = (mode) => {
              if (actMode === 'global') {
                return mode === 'on'
                  ? { text: 'on', title: 'State: GLOBAL ON. Click to turn OFF' }
                  : { text: 'off', title: 'State: OFF. Click to turn ON globally' };
              }
              if (mode === 'on') return { text: 'on', title: 'State: GLOBAL ON. Click to activate on THIS SITE ONLY' };
              if (mode === 'site') return { text: 'site on', title: `State: SITE ON (${currentHost}). Click to turn OFF globally` };
              if (mode === 'site-off') return { text: 'site off', title: `State: EXCLUDED on ${currentHost}. Click to turn OFF globally` };
              return { text: 'off', title: 'State: OFF. Click to turn ON globally' };
            };

            const rot = describeRotator(currentMode);
            const statText = this.getCardStatSync(m, currentMode);

            const controlsHtml = actMode === 'none'
              ? `
                <button type="button" class="besing-tool-pill" data-script-id="${m.id}" title="Open ${m.name} (no activation needed)">Open</button>
              `
              : `
                <button type="button" class="besing-btn-script-gear" data-script-id="${m.id}" title="Configure ${m.name}">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                </button>
                <button type="button" class="besing-rotator-toggle mode-${currentMode}" data-script-id="${m.id}" title="${rot.title}">
                  <span class="besing-rotator-knob"></span>
                  <span class="besing-rotator-text">${rot.text}</span>
                </button>
              `;

            this.setSafeHTML(card, `
              <div class="besing-ext-info-group">
                <div class="besing-ext-icon">${m.icon || '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>'}</div>
                <div class="besing-ext-meta">
                  <div class="besing-ext-title-row">
                    <span class="besing-ext-name" title="${m.name} • v${m.version || '1.0.0'} • ${m.category || 'General'}">${m.name}</span>
                  </div>
                  <p class="besing-ext-desc">${m.description || ''}</p>
                </div>
              </div>
              <div class="besing-ext-right">
                <div class="besing-ext-actions">
                  ${controlsHtml}
                </div>
                <div class="besing-card-stat" data-stat-id="${m.id}" style="display:${statText ? 'block' : 'none'};">${statText}</div>
              </div>
            `);

            const toolBtn = card.querySelector('.besing-tool-pill');
            if (toolBtn) {
              toolBtn.onclick = (e) => {
                e.stopPropagation();
                this.openScriptConfig(m.id);
              };
            }

            const rotatorBtn = card.querySelector('.besing-rotator-toggle');
            if (rotatorBtn) {
              rotatorBtn.onclick = async (e) => {
                e.stopPropagation();
                let nextMode = 'on';
                if (actMode === 'global') {
                  nextMode = currentMode === 'on' ? 'off' : 'on';
                } else if (currentMode === 'off') {
                  nextMode = 'on';
                } else if (currentMode === 'on') {
                  nextMode = 'site';
                } else {
                  nextMode = 'off';
                }
                currentMode = nextMode;
                await this.onScriptModeChanged(m.id, nextMode);
                await this.storage.setScriptMode(m.id, nextMode, currentHost);

                // Update toggle state in-place to prevent resetting scroll position to top
                rotatorBtn.className = `besing-rotator-toggle mode-${nextMode}`;
                const nextRot = describeRotator(nextMode);
                rotatorBtn.title = nextRot.title;
                const textSpan = rotatorBtn.querySelector('.besing-rotator-text');
                if (textSpan) textSpan.textContent = nextRot.text;

                this.refreshCurrentSiteModules();
                const statEl = card.querySelector('.besing-card-stat');
                if (statEl) {
                  const nextStat = this.getCardStatSync(m, nextMode);
                  statEl.textContent = nextStat;
                  statEl.style.display = nextStat ? 'block' : 'none';
                  statEl.classList.remove('is-error');
                }
              };
            }

            const btnGear = card.querySelector('.besing-btn-script-gear');
            if (btnGear) {
              btnGear.onclick = (e) => {
                e.stopPropagation();
                this.openScriptConfig(m.id);
              };
            }

            const infoGroup = card.querySelector('.besing-ext-info-group');
            if (infoGroup) {
              infoGroup.style.cursor = 'pointer';
              infoGroup.title = 'Click to open configuration for ' + m.name;
              infoGroup.onclick = (e) => {
                e.stopPropagation();
                this.openScriptConfig(m.id);
              };
            }

            extContainer.appendChild(card);
          });

          this.populateAsyncCardStats(extContainer);

          if (body && prevScroll > 0) body.scrollTop = prevScroll;
          requestAnimationFrame(() => {
            if (body && prevScroll > 0) body.scrollTop = prevScroll;
          });
        };

        if (searchInput) {
          searchInput.oninput = (e) => {
            this.searchQuery = e.target.value.toLowerCase().trim();
            renderCards();
          };
        }

        renderCards();
      }
    } catch (err) {
      console.error('[BESing] Error rendering menu body:', err);
      this.setSafeHTML(body, `
        <div class="besing-empty-state" style="color:#fca5a5;border-color:rgba(239,68,68,0.3);background:rgba(239,68,68,0.05);padding:16px;">
          <div style="font-weight:700;margin-bottom:6px;">Failed to render script menu</div>
          <div style="font-size:11px;color:#94a3b8;font-family:monospace;">${err.message || err}</div>
          <button type="button" id="besing-btn-retry-render" style="margin-top:10px;padding:4px 10px;font-size:11px;background:#38bdf8;color:#0f172a;border:none;border-radius:6px;cursor:pointer;font-weight:700;">Retry</button>
        </div>
      `);
      const retryBtn = body.querySelector('#besing-btn-retry-render');
      if (retryBtn) retryBtn.onclick = () => this.renderBody();
    }
    if (isSameView && prevScroll > 0) {
      body.scrollTop = prevScroll;
    }
  }

    renderScriptConfig(body) {
      const m = this.modules.find(mod => mod.id === this.activeConfigScriptId);
      if (!m) {
        this.currentView = 'extensions';
        this.renderBody();
        return;
      }

      const currentHost = this.storage.getCurrentHost();
      const actMode = this.storage.getActivationMode(m.id);
      const currentMode = this.storage.getScriptMode(m.id, currentHost);
      const cfg = this.storage.getScriptConfig(m.id, currentHost);

      let scopeNotice = '';
      if (actMode === 'site' && currentMode === 'site') {
        scopeNotice = `
          <div class="besing-config-scope site">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/></svg>
            <div><strong>Site Only:</strong> ${currentHost}</div>
          </div>
        `;
      } else if (actMode === 'site' && currentMode === 'site-off') {
        scopeNotice = `
          <div class="besing-config-scope site-off">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
            <div><strong style="color:#fbbf24;">Excluded:</strong> ${currentHost}</div>
          </div>
        `;
      }

      let specificControls = '';
      let hasSettings = true;

      if (m.id === 'text-size-control') {
        const curZoom = Math.max(70, Math.min(400, Number(cfg.fontSizePercent) || 125));
        const curMode = cfg.mode || 'hybrid';
        const presets = [100, 115, 125, 150, 175, 200, 250, 300];
        const presetsHtml = presets.map(p => `
          <button type="button" class="besing-zoom-pill ${curZoom === p ? 'active' : ''}" data-zoom="${p}">${p}%</button>
        `).join('');

        specificControls = `
          <div class="besing-config-section">
            <div class="besing-zoom-hero">
              <div class="besing-zoom-val" id="besing-zoom-val">${curZoom}%</div>
              <div class="besing-zoom-desc">Active Text & Page Scale (Supports beyond 200% system max)</div>
            </div>

            <div class="besing-zoom-slider-row">
              <button type="button" class="besing-stepper-btn" id="btn-zoom-minus" title="Decrease">−</button>
              <input type="range" class="besing-slider-range" id="zoom-range" min="80" max="350" step="5" value="${curZoom}">
              <button type="button" class="besing-stepper-btn" id="btn-zoom-plus" title="Increase">+</button>
            </div>

            <div class="besing-section-title" style="margin-top:10px;">Scale Presets</div>
            <div class="besing-preset-row">
              ${presetsHtml}
            </div>

            <div class="besing-section-title" style="margin-top:10px;">Scaling Mode</div>
            <div class="besing-segmented-group" id="group-text-size-mode" style="margin-top:4px;">
              <button type="button" class="besing-segmented-btn ${curMode === 'hybrid' ? 'active' : ''}" data-mode="hybrid" title="Page zoom with paragraph unlock (Recommended)">⚡ Smart Hybrid</button>
              <button type="button" class="besing-segmented-btn ${curMode === 'text-only' ? 'active' : ''}" data-mode="text-only" title="Scales paragraphs and headings directly without altering page width">📖 Text Only</button>
              <button type="button" class="besing-segmented-btn ${curMode === 'zoom' ? 'active' : ''}" data-mode="zoom" title="Full layout and element zoom">🔍 Page Zoom</button>
            </div>

            <div style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;">
              <button type="button" class="besing-btn-sub-action" id="btn-reset-zoom">Reset to 100%</button>
              <span style="font-size:10px;color:#64748b;">Counter-zoomed widget stays crisp</span>
            </div>
          </div>
        `;
      } else if (m.id === 'color-change') {
        const curBrightness = Math.max(-100, Math.min(100, Number(cfg.brightness) || 0));
        const bEnabled = cfg.brightnessEnabled !== undefined ? Boolean(cfg.brightnessEnabled) : (curBrightness !== 0);
        const curWarmth = Math.max(0, Math.min(100, Number(cfg.warmth) || 35));
        const wEnabled = Boolean(cfg.warmthEnabled);
        const curPreset = cfg.preset || 'eye-protect';
        const customColor = cfg.customColor || '#cce8cf';
        const curTextColor = cfg.textColor || 'default';
        const customTextColor = cfg.customTextColor || '#ffffff';
        const activeProfile = String(cfg.activeProfile || '');
        const customProfiles = Array.isArray(cfg.profiles) ? cfg.profiles : [];
        const defaultProfiles = Array.isArray(m.DEFAULT_PROFILES) ? m.DEFAULT_PROFILES : [
          { id: 'eye', name: 'EYE', builtin: true, preset: 'eye-protect', customColor: '#cce8cf', textColor: 'black', customTextColor: '#0f172a', brightnessEnabled: false, brightness: 0, warmthEnabled: false, warmth: 0 },
          { id: 'night', name: 'NIGHT', builtin: true, preset: 'custom', customColor: '#222428', textColor: 'custom', customTextColor: '#e5e7eb', brightnessEnabled: false, brightness: 0, warmthEnabled: false, warmth: 0 }
        ];
        const allProfiles = [...defaultProfiles, ...customProfiles];

        const presets = [
          { key: 'none', name: 'Original', color: 'transparent', border: '#475569' },
          { key: 'eye-protect', name: 'Eye Green', color: '#cce8cf', border: '#86efac' },
          { key: 'old-paper', name: 'Old Paper', color: '#f4ecd8', border: '#fcd34d' },
          { key: 'dark', name: 'Dark', color: '#18181b', border: '#38bdf8' },
          { key: 'soft-sepia', name: 'Sepia', color: '#eee4cd', border: '#d97706' },
          { key: 'cool-mint', name: 'Cool Mint', color: '#e0f2fe', border: '#7dd3fc' }
        ];

        const textPresets = [
          { key: 'default', name: 'Original', color: 'transparent', border: '#475569' },
          { key: 'white', name: 'White', color: '#ffffff', border: '#f8fafc' },
          { key: 'black', name: 'Black', color: '#0f172a', border: '#0f172a' },
          { key: 'charcoal', name: 'Charcoal', color: '#334155', border: '#64748b' },
          { key: 'gray', name: 'Gray', color: '#94a3b8', border: '#94a3b8' },
          { key: 'amber', name: 'Cream', color: '#fef3c7', border: '#fde68a' }
        ];

        const escColor = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const profileSwatchesHtml = allProfiles.map(p => {
          const bgC = p.preset === 'custom' ? (p.customColor || '#cce8cf') : ((presets.find(x => x.key === p.preset) || {}).color || 'transparent');
          const txtC = p.textColor === 'custom' ? (p.customTextColor || '#fff') : ((textPresets.find(x => x.key === p.textColor) || {}).color || '#94a3b8');
          const delBtn = p.builtin ? '' : `<span class="besing-prof-del" data-del-profile="${escColor(p.id)}" title="Delete" style="margin-left:4px;color:#fca5a5;font-weight:700;">×</span>`;
          return `
            <button type="button" class="besing-zoom-pill besing-color-profile-btn ${activeProfile === p.id ? 'active' : ''}" data-profile-id="${escColor(p.id)}" style="display:inline-flex;align-items:center;gap:5px;padding:4px 9px;">
              <span style="width:10px;height:10px;border-radius:50%;background:${bgC};border:1.5px solid ${txtC === 'transparent' ? '#64748b' : txtC};display:inline-block;"></span>
              <span>${escColor(p.name)}</span>${delBtn}
            </button>
          `;
        }).join('');

        const presetsHtml = presets.map(p => `
          <button type="button" class="besing-preset-card besing-bg-preset-card ${curPreset === p.key ? 'active' : ''}" data-preset="${p.key}">
            <span class="besing-preset-swatch" style="background:${p.color};border-color:${p.border}"></span>
            <span class="besing-preset-label">${p.name}</span>
          </button>
        `).join('');

        const textPresetsHtml = textPresets.map(p => `
          <button type="button" class="besing-preset-card besing-text-preset-card ${curTextColor === p.key ? 'active' : ''}" data-text-color="${p.key}">
            <span class="besing-preset-swatch" style="background:${p.color};border-color:${p.border}"></span>
            <span class="besing-preset-label">${p.name}</span>
          </button>
        `).join('');

        const bLabel = !bEnabled ? 'Off' : (curBrightness < 0 ? `Light +${Math.abs(curBrightness)}%` : (curBrightness > 0 ? `Dark +${curBrightness}%` : '0%'));
        const wLabel = !wEnabled ? 'Off' : `${curWarmth}%`;

        specificControls = `
          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Profiles</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;" id="color-profile-list">
              ${profileSwatchesHtml}
            </div>
            <div style="display:flex;gap:6px;margin-top:6px;">
              <input type="text" class="besing-test-input" id="input-color-profile-name" placeholder="New profile name" style="flex:1;min-width:0;padding:4px 8px;font-size:11px;">
              <button type="button" class="besing-btn-sub-action" id="btn-save-color-profile" style="color:#38bdf8;border-color:rgba(56,189,248,0.4);font-weight:700;">+ Save</button>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="besing-section-title">Brightness</span>
                <span class="besing-brightness-badge" id="brightness-badge">${bLabel}</span>
              </div>
              <label class="besing-switch besing-switch-sm">
                <input type="checkbox" id="chk-brightness-on" ${bEnabled ? 'checked' : ''}>
                <span class="besing-slider"></span>
              </label>
            </div>
            <input type="range" class="besing-slider-range brightness-range" id="brightness-range" min="-100" max="100" step="2" value="${curBrightness}">
            <div class="besing-range-ticks">
              <span>Light</span>
              <span class="tick-center">0%</span>
              <span>Dark</span>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="besing-section-title">Warmth</span>
                <span class="besing-brightness-badge" id="warmth-badge">${wLabel}</span>
              </div>
              <label class="besing-switch besing-switch-sm">
                <input type="checkbox" id="chk-warmth-on" ${wEnabled ? 'checked' : ''}>
                <span class="besing-slider"></span>
              </label>
            </div>
            <input type="range" class="besing-slider-range" id="warmth-range" min="0" max="100" step="2" value="${curWarmth}">
            <div class="besing-range-ticks">
              <span>Cool</span>
              <span>Warm</span>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-title">Background</div>
            <div class="besing-preset-grid">
              ${presetsHtml}
            </div>
            <div class="besing-custom-color-row">
              <input type="color" id="custom-color-picker" value="${customColor}">
              <input type="text" id="custom-color-hex" class="besing-input-sm" value="${customColor}">
              <button type="button" class="besing-btn-sub-action" id="btn-apply-custom-color">Apply</button>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-title">Text Color</div>
            <div class="besing-preset-grid">
              ${textPresetsHtml}
            </div>
            <div class="besing-custom-color-row">
              <input type="color" id="custom-text-color-picker" value="${customTextColor}">
              <input type="text" id="custom-text-color-hex" class="besing-input-sm" value="${customTextColor}">
              <button type="button" class="besing-btn-sub-action" id="btn-apply-custom-text">Apply</button>
            </div>
          </div>

          <div style="display:flex;justify-content:flex-end;">
            <button type="button" class="besing-btn-sub-action" id="btn-reset-bg">Reset</button>
          </div>
        `;
      } else if (m.id === 'quick-copy') {
        hasSettings = false;
        specificControls = `
          <div class="besing-config-section" style="display:flex;flex-direction:column;gap:8px;">
            <div style="font-size:10px;color:#94a3b8;">2-4 open a save prompt. Cancel save to keep clipboard only.</div>
            <button type="button" class="besing-btn-sub-action" id="btn-pcopy-link" style="padding:10px 12px;font-size:12px;font-weight:700;text-align:left;background:rgba(56,189,248,0.16);border:1px solid rgba(56,189,248,0.4);color:#38bdf8;">1. Copy Link ([Title](URL))</button>
            <button type="button" class="besing-btn-sub-action" id="btn-pcopy-md" style="padding:10px 12px;font-size:12px;font-weight:700;text-align:left;background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.4);color:#34d399;">2. Copy Markdown (Text + .md)</button>
            <button type="button" class="besing-btn-sub-action" id="btn-pcopy-html" style="padding:10px 12px;font-size:12px;font-weight:700;text-align:left;background:rgba(99,102,241,0.18);border:1px solid rgba(99,102,241,0.45);color:#a5b4fc;">3. Copy HTML (Clipboard + .html)</button>
            <button type="button" class="besing-btn-sub-action" id="btn-pcopy-warc" style="padding:10px 12px;font-size:12px;font-weight:700;text-align:left;background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.4);color:#fbbf24;">4. Save WARC (With Media)</button>
            <div id="pcopy-status" style="font-size:10.5px;color:#94a3b8;min-height:14px;line-height:1.35;"></div>
          </div>
        `;
      } else if (m.id === 'force-copy') {
        const allowSelect = cfg.allowSelect !== false;
        const allowCopy = cfg.allowCopy !== false;
        const allowPaste = cfg.allowPaste !== false;
        const allowContextMenu = cfg.allowContextMenu !== false;

        specificControls = `
          <div class="besing-config-section">
            <div class="besing-unlocked-banner">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
              <div>
                <div style="font-weight:700;color:#f1f5f9;font-size:12px;">Copy & Selection Shield Active</div>
                <div style="font-size:10px;color:#94a3b8;">CSS <code>user-select: none</code> restrictions and copy blocking event scripts are bypassed in capture phase.</div>
              </div>
            </div>

            <div class="besing-toggle-row-list" style="margin-top:12px;">
              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Force Allow Text Selection</div>
                  <div class="besing-toggle-desc">Overrides CSS <code>user-select: none</code> on all elements</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-allow-select" ${allowSelect ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>

              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Force Allow Copy & Cut</div>
                  <div class="besing-toggle-desc">Bypasses Ctrl+C, Ctrl+X, and clipboard prevention listeners</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-allow-copy" ${allowCopy ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>

              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Force Allow Paste</div>
                  <div class="besing-toggle-desc">Permits pasting into protected password & text inputs</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-allow-paste" ${allowPaste ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>

              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Allow Right-Click Context Menu</div>
                  <div class="besing-toggle-desc">Bypasses right-click blocking event listeners</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-allow-context" ${allowContextMenu ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>
            </div>

            <div class="besing-copy-test-box">
              <div style="font-size:11px;font-weight:600;color:#cbd5e1;margin-bottom:4px;">Selection & Copy Sandbox:</div>
              <div class="besing-test-text" id="besing-test-selection" style="user-select:text;-webkit-user-select:text;">
                ✨ Try selecting and copying this text (Ctrl+C), then paste below to verify!
              </div>
              <input type="text" class="besing-test-input" placeholder="Paste (Ctrl+V) copied text here to test...">
            </div>
          </div>
        `;
      } else if (m.id === 'ad-cleaner') {
        const level = typeof m._readLevel === 'function' ? m._readLevel(cfg) : 3.4;
        const levelInfo = typeof m.describeLevel === 'function' ? m.describeLevel(level) : { name: '', detail: '' };
        const zapLists = typeof m.getZapLists === 'function' ? m.getZapLists(cfg) : { site: [], legacy: [] };
        const stats = m.running && typeof m.getStats === 'function' ? m.getStats() : null;
        const escAttr = (v) => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const zapRows = [
          ...zapLists.site.map((sel, idx) => ({ sel, kind: 'site', idx })),
          ...zapLists.legacy.map((sel, idx) => ({ sel, kind: 'legacy', idx }))
        ];
        let blockedListHtml = '';
        if (zapRows.length === 0) {
          blockedListHtml = `<div class="besing-zapped-empty">No elements zapped on this site yet.</div>`;
        } else {
          blockedListHtml = zapRows.map(row => `
            <div class="besing-zapped-item">
              <code class="besing-zapped-selector" title="${escAttr(row.sel)}">${row.kind === 'legacy' ? '[all sites] ' : ''}${escAttr(row.sel)}</code>
              <button type="button" class="besing-btn-restore-zapped" data-kind="${row.kind}" data-index="${row.idx}" title="Show this element again">✕</button>
            </div>
          `).join('');
        }
        let statsText = 'Not running on this page.';
        if (stats) {
          const reasons = Object.entries(stats.byReason).map(([k, v]) => `${k} ${v}`).join(', ');
          statsText = `Hidden on this page: ${stats.hidden}${reasons ? ` (${reasons})` : ''}. Unstuck: ${stats.statics}. Main content: ${stats.main}.`;
        }

        specificControls = `
          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Aggressiveness</span>
              <span class="besing-brightness-badge" id="ac-level-badge">${level.toFixed(1)} · ${escAttr(levelInfo.name)}</span>
            </div>
            <input type="range" class="besing-slider-range ac-level-range" id="ac-level-range" min="0" max="4" step="0.1" value="${level}">
            <div class="besing-range-ticks">
              <span>0 Zaps only</span>
              <span>2 Third-party</span>
              <span>3.4 Default</span>
              <span>4 Text only</span>
            </div>
            <p id="ac-level-detail" style="font-size:11px;color:#cbd5e1;line-height:1.4;margin:6px 0 0;">${escAttr(levelInfo.detail)} Higher levels include everything below them.</p>
            <p id="ac-stats" style="font-size:10px;color:#94a3b8;line-height:1.35;margin:6px 0 0;">${escAttr(statsText)}</p>
          </div>

          <div class="besing-config-section besing-zapper-hero-section">
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <span style="font-size:12px;font-weight:700;color:#f87171;display:flex;align-items:center;gap:6px;">
                <span>🎯</span> Element Zapper
              </span>
              <span class="besing-shortcut-badge" title="Global Shortcut: Press Alt + Z anywhere on the webpage">Alt + Z</span>
            </div>
            <p style="font-size:11px;color:#cbd5e1;line-height:1.4;margin:0;">
              Tap or click anything the cleaner missed to hide it on this site. The page cannot receive your taps while the Zapper is open, so ads cannot open. Use Undo or Bigger to fix a pick.
            </p>
            <button type="button" class="besing-btn-zapper-launch" id="btn-launch-zapper">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>
              <span>Launch Element Zapper</span>
            </button>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row" style="margin-bottom:6px;">
              <span style="font-size:11px;font-weight:700;color:#cbd5e1;">Zapped on this Website (${zapRows.length})</span>
              ${zapRows.length > 0 ? '<button type="button" class="besing-btn-sub-action" id="btn-clear-zapped" style="color:#f87171;">Clear All</button>' : ''}
            </div>
            <div class="besing-zapped-list">
              ${blockedListHtml}
            </div>
          </div>
        `;
      } else if (m.id === 'pagestream') {
        const whenToLoad = cfg.whenToLoad || 'bottom';
        const preloadPages = cfg.preloadPages !== undefined ? Number(cfg.preloadPages) : 1;
        const enableHistory = cfg.enableHistory !== false;
        const streamMode = cfg.mode || 'auto';
        const customNextSelector = cfg.customNextSelector || '';
        const customPageSelector = cfg.customPageSelector || '';

        specificControls = `
          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">When to Load Next Page</span>
              <span class="besing-shortcut-badge" id="badge-when-load">${whenToLoad === 'start' ? 'Start (15%)' : (whenToLoad === 'half point' ? 'Half Point (50%)' : 'Bottom (90%)')}</span>
            </div>
            <div class="besing-segmented-group" id="group-when-load" style="margin-top:8px;">
              <button type="button" class="besing-segmented-btn ${whenToLoad === 'start' ? 'active' : ''}" data-when="start">Start</button>
              <button type="button" class="besing-segmented-btn ${whenToLoad === 'half point' ? 'active' : ''}" data-when="half point">Half Point (50%)</button>
              <button type="button" class="besing-segmented-btn ${whenToLoad === 'bottom' ? 'active' : ''}" data-when="bottom">Bottom (90%)</button>
            </div>
            <p style="font-size:10px;color:#94a3b8;margin-top:6px;line-height:1.3;">
              Controls scroll trigger threshold. Bottom triggers at 90% mark to avoid reading stall before the page end.
            </p>
          </div>

          <div class="besing-config-section">
            <div class="besing-toggle-row">
              <div>
                <div class="besing-toggle-title">Preload Next Pages</div>
                <div class="besing-toggle-desc">Fetches upcoming page in background for zero-lag instant splicing</div>
              </div>
              <div class="besing-stepper-row">
                <button type="button" class="besing-stepper-btn" id="btn-preload-minus">−</button>
                <span class="besing-stepper-val" id="val-preload-pages">${preloadPages}</span>
                <button type="button" class="besing-stepper-btn" id="btn-preload-plus">+</button>
              </div>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-toggle-row">
              <div>
                <div class="besing-toggle-title">Browser History Sync</div>
                <div class="besing-toggle-desc">Pushes visited pages into history & updates address bar URL while scrolling</div>
              </div>
              <label class="besing-switch besing-switch-sm">
                <input type="checkbox" id="chk-stream-history" ${enableHistory ? 'checked' : ''}>
                <span class="besing-slider"></span>
              </label>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Streaming Engine Mode</span>
            </div>
            <div class="besing-segmented-group" id="group-stream-mode" style="margin-top:8px;">
              <button type="button" class="besing-segmented-btn ${streamMode === 'auto' ? 'active' : ''}" data-mode="auto">Smart Auto</button>
              <button type="button" class="besing-segmented-btn ${streamMode === 'splice' ? 'active' : ''}" data-mode="splice">Fetch & Splice</button>
              <button type="button" class="besing-segmented-btn ${streamMode === 'click' ? 'active' : ''}" data-mode="click">Auto Click</button>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row" style="margin-bottom:6px;">
              <span class="besing-section-title">Custom Selector Overrides</span>
              <span style="font-size:10px;color:#64748b;">Optional</span>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;">
              <input type="text" class="besing-test-input" id="input-custom-next" placeholder="Next link selector (e.g. a.next, #next_page)" value="${customNextSelector}">
              <input type="text" class="besing-test-input" id="input-custom-page" placeholder="Content container selector (e.g. #content, article)" value="${customPageSelector}">
              <button type="button" class="besing-btn-sub-action" id="btn-save-selectors" style="align-self:flex-end;">Save Custom Selectors</button>
            </div>
          </div>
        `;
      } else if (m.id === 'rest-reminder') {
        const intervalMinutes = cfg.intervalMinutes !== undefined ? Number(cfg.intervalMinutes) : 20;
        const activePreset = cfg.activePreset || (intervalMinutes === 20 ? '20' : (intervalMinutes === 45 ? '45' : (intervalMinutes === 60 ? '60' : 'custom')));
        const customMinutes = cfg.customMinutes !== undefined ? Number(cfg.customMinutes) : 30;

        specificControls = `
          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Next Reminder</span>
              <span class="besing-shortcut-badge" id="badge-reminder-remaining" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;color:#38bdf8;">--:--</span>
            </div>
            <p id="txt-reminder-due" style="font-size:10px;color:#94a3b8;margin-top:4px;line-height:1.3;">Reading timer...</p>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Reminder Interval</span>
              <span class="besing-shortcut-badge" id="badge-reminder-interval">${intervalMinutes} min</span>
            </div>
            <div class="besing-segmented-group" id="group-reminder-preset" style="margin-top:8px;">
              <button type="button" class="besing-segmented-btn ${activePreset === '20' ? 'active' : ''}" data-preset="20">20m (Default)</button>
              <button type="button" class="besing-segmented-btn ${activePreset === '45' ? 'active' : ''}" data-preset="45">45m</button>
              <button type="button" class="besing-segmented-btn ${activePreset === '60' ? 'active' : ''}" data-preset="60">60m</button>
              <button type="button" class="besing-segmented-btn ${activePreset === 'custom' ? 'active' : ''}" data-preset="custom">Custom</button>
            </div>
            <p style="font-size:10px;color:#94a3b8;margin-top:6px;line-height:1.3;">
              When the time is up, a chat bubble pops up on the icon with Repeat and Off buttons. It remains until you choose an action. One timer is shared by every tab and site: Repeat or Off on any page applies everywhere within a few seconds.
            </p>
          </div>

          <div class="besing-config-section" id="section-custom-minutes" style="${activePreset === 'custom' ? 'display:block;' : 'display:none;'}">
            <div class="besing-toggle-row">
              <div>
                <div class="besing-toggle-title">Custom Duration (Minutes)</div>
                <div class="besing-toggle-desc">Set repeating rest interval (1–240 minutes)</div>
              </div>
              <div class="besing-stepper-row">
                <button type="button" class="besing-stepper-btn" id="btn-custom-minus">−</button>
                <input type="number" class="besing-test-input" id="input-custom-min" min="1" max="240" value="${customMinutes}" style="width:58px;padding:3px 6px;text-align:center;font-weight:700;font-family:monospace;color:#38bdf8;">
                <button type="button" class="besing-stepper-btn" id="btn-custom-plus">+</button>
              </div>
            </div>
          </div>

          <div class="besing-config-section">
            <button type="button" class="besing-btn-zapper-launch" id="btn-test-reminder" style="background:linear-gradient(135deg, rgba(56,189,248,0.2), rgba(99,102,241,0.25));border-color:rgba(56,189,248,0.4);color:#38bdf8;">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
              <span>Test Chat Bubble Now</span>
            </button>
          </div>
        `;
      } else if (m.id === 'trad-to-simp') {
        const t2sMode = cfg.mode === 'chars' ? 'chars' : 'mainland';
        const smartDetect = cfg.smartDetect !== false;
        const convertQuotes = cfg.convertQuotes !== false;
        const watchDynamic = cfg.watchDynamic !== false;
        const st = typeof m.getStats === 'function'
          ? m.getStats()
          : { active: false, paused: false, pageState: 'idle', convertedNodes: 0, convertedChars: 0 };
        const isActive = Boolean(st.active);
        const isPaused = Boolean(st.paused);

        let statusLine = 'Turn ON or SITE ONLY above to convert this page offline.';
        if (isActive) {
          if (isPaused) {
            statusLine = 'Showing original Traditional text (paused on this tab).';
          } else if (st.convertedNodes > 0) {
            const tag = st.pageState === 'trad' ? 'Traditional page' : (st.pageState === 'forced' ? 'Forced mode' : 'Mixed page');
            statusLine = `Converted ${st.convertedNodes} blocks (${st.convertedChars} chars) • ${tag}`;
          } else if (st.pageState === 'simp') {
            statusLine = 'Auto-skipped: page is already Simplified Chinese.';
          } else if (st.pageState === 'non-cjk') {
            statusLine = 'No Traditional Chinese detected on this page.';
          } else {
            statusLine = 'Active (0 Traditional blocks found so far).';
          }
        }
        const btnDisabled = isActive ? '' : 'disabled';
        const btnDisStyle = isActive ? '' : 'opacity:0.45;cursor:not-allowed;';

        specificControls = `
          <div class="besing-config-section">
            <p style="font-size:11px;color:#cbd5e1;line-height:1.4;margin:0;" id="t2s-status-line">${statusLine}</p>
            <div style="display:flex;gap:8px;margin-top:8px;">
              <button type="button" class="besing-btn-zapper-launch" id="btn-t2s-toggle-orig" ${btnDisabled} style="flex:1;background:linear-gradient(135deg, rgba(56,189,248,0.2), rgba(99,102,241,0.25));border:1px solid rgba(56,189,248,0.4);color:#38bdf8;box-shadow:none;${btnDisStyle}">
                <span id="t2s-toggle-orig-label">${isPaused ? 'Show Simplified' : 'Show Original'}</span>
              </button>
              <button type="button" class="besing-btn-zapper-launch" id="btn-t2s-rescan" ${btnDisabled} style="flex:1;background:linear-gradient(135deg, rgba(16,185,129,0.2), rgba(20,184,166,0.25));border:1px solid rgba(16,185,129,0.4);color:#34d399;box-shadow:none;${btnDisStyle}">
                <span>Re-scan Page</span>
              </button>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Conversion Profile</span>
            </div>
            <div class="besing-segmented-group" id="group-t2s-mode" style="margin-top:8px;">
              <button type="button" class="besing-segmented-btn ${t2sMode === 'mainland' ? 'active' : ''}" data-mode="mainland">Mainland Terms</button>
              <button type="button" class="besing-segmented-btn ${t2sMode === 'chars' ? 'active' : ''}" data-mode="chars">Characters Only</button>
            </div>
            <p style="font-size:10px;color:#94a3b8;margin-top:6px;line-height:1.35;">
              Mainland Terms maps characters, disambiguation phrases, and TW/HK vocabulary (e.g. 軟體→软件, 伺服器→服务器). Characters Only keeps regional wording.
            </p>
          </div>

          <div class="besing-config-section">
            <div class="besing-toggle-row-list">
              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Smart Detect Traditional</div>
                  <div class="besing-toggle-desc">Skips Simplified pages; converts only Traditional pages or blocks</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-t2s-smart" ${smartDetect ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>

              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Convert Quotes (「」→“”)</div>
                  <div class="besing-toggle-desc">Converts corner brackets to Mainland curly quotes (skips Japanese)</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-t2s-quotes" ${convertQuotes ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>

              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Watch Dynamic Content</div>
                  <div class="besing-toggle-desc">Auto-converts PageStream chapters, comments, and SPA updates</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-t2s-watch" ${watchDynamic ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>
            </div>
          </div>
        `;
      } else if (m.id === 'grok-exporter') {
        const onGrok = typeof m.isGrokHost === 'function' && m.isGrokHost();
        const hasConversation = onGrok && typeof m.getConversationId === 'function' && !!m.getConversationId();
        const includeThinking = cfg.includeThinking === true;
        const includeTimestamps = cfg.includeTimestamps === true;
        const includeSources = cfg.includeSources === true;
        const showFloatingButtons = cfg.showFloatingButtons !== false;
        const exportFormat = cfg.format === 'markdown' ? 'markdown' : 'text';
        const statusText = !onGrok
          ? 'Open a conversation on grok.com to export it.'
          : (hasConversation ? 'Exports every message on the branch you are viewing, including ones Grok has not rendered yet.' : 'Open a conversation (a chat, or a chat inside a project) to export it.');
        const disabledAttr = hasConversation ? '' : 'disabled';
        const disabledStyle = hasConversation ? '' : 'opacity:0.45;cursor:not-allowed;';

        specificControls = `
          <div class="besing-config-section">
            <p style="font-size:11px;color:#cbd5e1;line-height:1.4;margin:0;" id="grok-export-status">${statusText}</p>
            <div style="display:flex;gap:8px;">
              <button type="button" class="besing-btn-zapper-launch" id="btn-grok-copy" ${disabledAttr} style="flex:1;background:linear-gradient(135deg, rgba(56,189,248,0.2), rgba(99,102,241,0.25));border:1px solid rgba(56,189,248,0.4);color:#38bdf8;box-shadow:none;${disabledStyle}">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                <span>Copy Full Chat</span>
              </button>
              <button type="button" class="besing-btn-zapper-launch" id="btn-grok-download" ${disabledAttr} style="flex:1;background:linear-gradient(135deg, rgba(16,185,129,0.2), rgba(20,184,166,0.25));border:1px solid rgba(16,185,129,0.4);color:#34d399;box-shadow:none;${disabledStyle}">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                <span id="grok-download-label">${exportFormat === 'markdown' ? 'Download .md' : 'Download .txt'}</span>
              </button>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Output Format</span>
            </div>
            <div class="besing-segmented-group" id="group-grok-format" style="margin-top:8px;">
              <button type="button" class="besing-segmented-btn ${exportFormat === 'text' ? 'active' : ''}" data-format="text">Plain Text</button>
              <button type="button" class="besing-segmented-btn ${exportFormat === 'markdown' ? 'active' : ''}" data-format="markdown">Markdown</button>
            </div>
            <p style="font-size:10px;color:#94a3b8;margin-top:6px;line-height:1.3;">
              Plain Text labels each turn [User] / [Grok] and keeps every line break. Markdown uses headings, but Markdown viewers join single line breaks.
            </p>
          </div>

          <div class="besing-config-section">
            <div class="besing-toggle-row-list">
              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Floating Buttons on Grok</div>
                  <div class="besing-toggle-desc">Shows Copy and Download buttons at the bottom right of conversation pages</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-grok-floating" ${showFloatingButtons ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>

              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Include Thinking</div>
                  <div class="besing-toggle-desc">Adds Grok's reasoning trace as a collapsible block when available</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-grok-thinking" ${includeThinking ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>

              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Include Timestamps</div>
                  <div class="besing-toggle-desc">Adds the send time next to each message heading</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-grok-timestamps" ${includeTimestamps ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>

              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Include Web Sources</div>
                  <div class="besing-toggle-desc">Lists the web search results Grok used under each answer</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-grok-sources" ${includeSources ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>
            </div>
          </div>
        `;
      } else if (m.id === 'browser-sync') {
        const escAttr = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const hasLink = this.cloud.isConfigured();
        const activeSubTab = this._bsyncTab === 'history' ? 'history' : 'devices';
        const isExt = typeof m.isExtensionMode === 'function' && m.isExtensionMode();
        const pullMinVal = Math.max(2, Math.min(120, Number(cfg.pullIntervalMinutes) || 10));
        const retentionVal = Math.max(1, Math.min(90, Number(cfg.retentionDays) || 7));
        const excludeVal = escAttr(cfg.excludeHosts || '');
        const pushEveryVisit = cfg.pushEveryVisit !== false;
        const importNative = cfg.importToNativeHistory === true;

        specificControls = `
          <div class="besing-config-section" style="padding:10px;border:1px solid rgba(56,189,248,0.22);border-radius:10px;background:rgba(15,23,42,0.55);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:6px;">
                  <span id="bsync-status-dot" style="width:8px;height:8px;border-radius:50%;background:${hasLink ? '#34d399' : '#f59e0b'};display:inline-block;flex-shrink:0;"></span>
                  <span id="bsync-status-label" style="font-size:12px;font-weight:700;color:#e2e8f0;">${hasLink ? 'Linked' : 'Not Linked'}</span>
                  <span style="font-size:10px;padding:1px 6px;border-radius:999px;background:rgba(99,102,241,0.2);color:#a5b4fc;border:1px solid rgba(99,102,241,0.35);">${isExt ? 'Edge Extension' : 'Userscript'}</span>
                </div>
                <div id="bsync-meta-line" style="font-size:10px;color:#94a3b8;margin-top:3px;">Loading...</div>
              </div>
              <button type="button" class="besing-btn-sub-action" id="btn-bsync-now" style="padding:6px 10px;font-size:11px;font-weight:700;background:rgba(56,189,248,0.2);border:1px solid rgba(56,189,248,0.45);color:#38bdf8;white-space:nowrap;">Sync Now</button>
            </div>
            ${!hasLink ? `<button type="button" class="besing-btn-sub-action" id="btn-bsync-open-cloud" style="margin-top:8px;width:100%;color:#fbbf24;border-color:rgba(245,158,11,0.4);">Open Settings to Link DB</button>` : ''}
          </div>

          <div class="besing-segmented-group" id="group-bsync-tabs" style="margin-top:6px;">
            <button type="button" class="besing-segmented-btn ${activeSubTab === 'devices' ? 'active' : ''}" data-tab="devices">Devices</button>
            <button type="button" class="besing-segmented-btn ${activeSubTab === 'history' ? 'active' : ''}" data-tab="history">History</button>
          </div>

          <div id="bsync-pane-devices" style="display:${activeSubTab === 'devices' ? 'block' : 'none'};margin-top:6px;">
            <div id="bsync-devices-list" style="display:flex;flex-direction:column;gap:6px;">
              <p style="font-size:11px;color:#94a3b8;margin:4px 0;">Loading devices...</p>
            </div>
          </div>

          <div id="bsync-pane-history" style="display:${activeSubTab === 'history' ? 'block' : 'none'};margin-top:6px;">
            <div style="display:flex;gap:6px;margin-bottom:8px;">
              <input type="text" class="besing-test-input" id="bsync-hist-search" placeholder="Search history..." style="flex:1;min-width:0;">
              <select class="besing-test-input" id="bsync-hist-filter" style="width:115px;padding:4px 6px;">
                <option value="all">All Devices</option>
              </select>
            </div>
            <div id="bsync-history-list" style="display:flex;flex-direction:column;gap:5px;">
              <p style="font-size:11px;color:#94a3b8;margin:4px 0;">Loading history...</p>
            </div>
          </div>

          <details class="besing-config-section" style="margin-top:4px;">
            <summary style="font-size:11px;font-weight:700;color:#94a3b8;cursor:pointer;user-select:none;">Options</summary>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px;">
              <input type="text" class="besing-test-input" id="bsync-input-exclude" placeholder="Exclude domains (e.g. bank.com)" value="${excludeVal}">
              <div style="display:flex;gap:8px;align-items:center;">
                <label style="font-size:11px;color:#cbd5e1;flex:1;">Pull (min):
                  <input type="number" class="besing-test-input" id="bsync-input-pullmin" min="2" max="120" value="${pullMinVal}" style="width:52px;margin-left:4px;padding:3px 6px;">
                </label>
                <label style="font-size:11px;color:#cbd5e1;flex:1;">Keep (days):
                  <input type="number" class="besing-test-input" id="bsync-input-retention" min="1" max="90" value="${retentionVal}" style="width:52px;margin-left:4px;padding:3px 6px;">
                </label>
              </div>
              <div class="besing-toggle-row">
                <div class="besing-toggle-title">Push Every Visit</div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-bsync-visit" ${pushEveryVisit ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>
              <div class="besing-toggle-row" style="display:${isExt ? 'flex' : 'none'};">
                <div class="besing-toggle-title">Import to Edge History</div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-bsync-import" ${importNative ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <span id="bsync-setup-msg" style="font-size:10px;color:#94a3b8;"></span>
                <button type="button" class="besing-btn-sub-action" id="btn-bsync-save-prefs">Save</button>
              </div>
            </div>
          </details>
        `;
      } else if (m.id === 'settings-sync') {
        const linked = this.cloud.isConfigured();
        const syncModes = cfg.syncModes !== false;
        const syncConfigs = cfg.syncConfigs !== false;
        const syncSites = cfg.syncSites !== false;
        const syncTheme = cfg.syncTheme !== false;
        const pullMin = Math.max(2, Math.min(120, Number(cfg.pullIntervalMinutes) || 10));

        specificControls = `
          <div class="besing-config-section" style="padding:10px;border:1px solid rgba(56,189,248,0.22);border-radius:10px;background:rgba(15,23,42,0.55);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:6px;">
                  <span id="ssync-dot" style="width:8px;height:8px;border-radius:50%;background:${linked ? '#34d399' : '#f59e0b'};display:inline-block;"></span>
                  <span id="ssync-status-label" style="font-size:12px;font-weight:700;color:#e2e8f0;">${linked ? 'Cloud Linked' : 'Not Linked'}</span>
                  <span style="font-size:10px;padding:1px 6px;border-radius:999px;background:rgba(16,185,129,0.16);color:#34d399;border:1px solid rgba(16,185,129,0.35);">UTC Latest Wins</span>
                </div>
                <div id="ssync-meta-line" style="font-size:10px;color:#94a3b8;margin-top:3px;">Checking sync state...</div>
              </div>
              <div style="display:flex;gap:5px;">
                <button type="button" class="besing-btn-sub-action" id="btn-ssync-now" style="padding:6px 10px;font-size:11px;font-weight:700;background:rgba(56,189,248,0.2);border:1px solid rgba(56,189,248,0.45);color:#38bdf8;">Sync Now</button>
                <button type="button" class="besing-btn-sub-action" id="btn-ssync-full" title="Pull every remote key and merge with latest UTC timestamps" style="padding:6px 8px;font-size:10px;">Full</button>
              </div>
            </div>
            ${!linked ? `<button type="button" class="besing-btn-sub-action" id="btn-ssync-open-cloud" style="margin-top:8px;width:100%;color:#fbbf24;border-color:rgba(245,158,11,0.4);">Configure Shared Sync Link in Settings</button>` : ''}
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Synced Categories</span>
            </div>
            <p style="font-size:10px;color:#94a3b8;margin:4px 0 8px;line-height:1.35;">
              Every change is stamped in UTC epoch time so conflicts resolve to the newest edit per key. Device-local items (Sync Link, Device Name, Widget Position, Debug Log) are never overwritten.
            </p>
            <div class="besing-toggle-row-list">
              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Script On / Off Modes</div>
                  <div class="besing-toggle-desc">Global activation state of bundled modules</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-ssync-modes" ${syncModes ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>
              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Script Configurations</div>
                  <div class="besing-toggle-desc">Zoom levels, Ad Cleaner aggressiveness, colors, intervals</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-ssync-configs" ${syncConfigs ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>
              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Site-Specific Rules & Zaps</div>
                  <div class="besing-toggle-desc">Per-domain overrides, blocklist, and zapped selectors</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-ssync-sites" ${syncSites ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>
              <div class="besing-toggle-row">
                <div>
                  <div class="besing-toggle-title">Desktop Pet Theme</div>
                  <div class="besing-toggle-desc">Cyber Pet, Cozy Slime, Pixel Dino, or Minimal</div>
                </div>
                <label class="besing-switch besing-switch-sm">
                  <input type="checkbox" id="chk-ssync-theme" ${syncTheme ? 'checked' : ''}>
                  <span class="besing-slider"></span>
                </label>
              </div>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-top:8px;">
              <label style="font-size:11px;color:#cbd5e1;">Auto-pull interval (min):
                <input type="number" class="besing-test-input" id="ssync-input-pullmin" min="2" max="120" value="${pullMin}" style="width:58px;margin-left:6px;padding:3px 6px;">
              </label>
              <button type="button" class="besing-btn-sub-action" id="btn-ssync-save">Save</button>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Recent Remote Updates</span>
            </div>
            <div id="ssync-log-list" style="display:flex;flex-direction:column;gap:4px;margin-top:6px;font-size:10px;color:#94a3b8;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">
              <div>No remote updates applied yet.</div>
            </div>
          </div>
        `;
      } else if (m.id === 'quick-transfer') {
        const linked = this.cloud.isConfigured();

        specificControls = `
          <div class="besing-config-section" style="padding:10px;border:1px solid rgba(56,189,248,0.22);border-radius:10px;background:rgba(15,23,42,0.55);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div>
                <div style="font-size:12px;font-weight:700;color:#e2e8f0;">Sync Transfer</div>
                <div id="qtx-status-line" style="font-size:10px;color:#94a3b8;margin-top:2px;">${linked ? 'Max 5 MB · Expires in 48h' : 'Link Cloud DB in Settings first.'}</div>
              </div>
              <button type="button" class="besing-btn-sub-action" id="btn-qtx-refresh" style="padding:5px 10px;font-size:11px;color:#38bdf8;border-color:rgba(56,189,248,0.4);">Refresh</button>
            </div>
            ${!linked ? `<button type="button" class="besing-btn-sub-action" id="btn-qtx-open-cloud" style="margin-top:8px;width:100%;color:#fbbf24;border-color:rgba(245,158,11,0.4);">Open Settings</button>` : ''}
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Send</span>
              <span style="font-size:10px;color:#64748b;">5 MB · 48h</span>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
              <input type="text" class="besing-test-input" id="qtx-input-title" placeholder="Name (optional)">
              <textarea class="besing-test-input" id="qtx-input-text" rows="3" placeholder="Text or Ctrl+V image..." style="resize:vertical;font-size:11px;"></textarea>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="besing-btn-sub-action" id="btn-qtx-send-text" style="flex:1;min-width:74px;background:rgba(56,189,248,0.2);border:1px solid rgba(56,189,248,0.45);color:#38bdf8;font-weight:700;">Send</button>
                <button type="button" class="besing-btn-sub-action" id="btn-qtx-paste-img" style="flex:1;min-width:74px;background:rgba(168,85,247,0.2);border:1px solid rgba(168,85,247,0.45);color:#c084fc;">Paste Img</button>
                <label class="besing-btn-sub-action besing-upload-label" id="lbl-qtx-photo" style="flex:1;min-width:68px;background:rgba(236,72,153,0.18);border:1px solid rgba(236,72,153,0.4);color:#f472b6;">
                  <span>Photo</span>
                  <input type="file" id="qtx-input-photo" accept="image/*">
                </label>
                <label class="besing-btn-sub-action besing-upload-label" id="lbl-qtx-file" style="flex:1;min-width:64px;background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.45);color:#34d399;">
                  <span>File</span>
                  <input type="file" id="qtx-input-file">
                </label>
              </div>
              <div id="qtx-send-msg" style="font-size:10px;color:#94a3b8;line-height:1.35;"></div>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Drops</span>
              <span id="qtx-count-badge" style="font-size:10px;color:#94a3b8;">--</span>
            </div>
            <div id="qtx-preview-box" style="display:none;margin-top:6px;padding:8px;border-radius:8px;background:rgba(15,23,42,0.85);border:1px solid rgba(56,189,248,0.35);"></div>
            <div id="qtx-items-list" style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
              <p style="font-size:11px;color:#94a3b8;margin:4px 0;">Loading...</p>
            </div>
          </div>
        `;
      } else if (m.id === 'prevent-redirect') {
        const blockScripts = (cfg.blockScripts === 'third-party' || cfg.blockScripts === 'all') ? cfg.blockScripts : 'off';
        const lateStart = (cfg.lateStart === 'purge-timers' || cfg.lateStart === 'rebuild') ? cfg.lateStart : 'off';
        const allowlist = String(cfg.scriptAllowlist || '').replace(/[&<>"']/g, '');

        specificControls = `
          <div class="besing-config-section">
            <p style="font-size:11px;color:#94a3b8;line-height:1.4;margin:0;">${m.description || ''}</p>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Strict Protection</span>
              <span class="besing-shortcut-badge" style="color:#fbbf24;">Can break sites</span>
            </div>
            <p style="font-size:10px;color:#94a3b8;margin:6px 0 0;line-height:1.35;">
              Off by default. For sites that still redirect. Turn on <strong>Lock Settings to This Site</strong> above first so other sites are not affected.
            </p>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">Block Page Scripts</span>
              <span style="font-size:10px;color:#64748b;">Stopped on this page: ${BESBootLog.gated}</span>
            </div>
            <div class="besing-segmented-group" id="group-pr-gate" style="margin-top:8px;">
              <button type="button" class="besing-segmented-btn ${blockScripts === 'off' ? 'active' : ''}" data-gate="off">Off</button>
              <button type="button" class="besing-segmented-btn ${blockScripts === 'third-party' ? 'active' : ''}" data-gate="third-party">Other Sites</button>
              <button type="button" class="besing-segmented-btn ${blockScripts === 'all' ? 'active' : ''}" data-gate="all">All Scripts</button>
            </div>
            <p style="font-size:10px;color:#94a3b8;margin-top:6px;line-height:1.35;">
              <strong>Other Sites</strong> stops scripts loaded from other domains, where most ad networks live. <strong>All Scripts</strong> runs the page with no scripts at all. Scripts are stopped before they run, so this works when BESing starts before the page does.
            </p>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px;">
              <input type="text" class="besing-test-input" id="input-pr-allowlist" placeholder="Always allow scripts from (e.g. cdnjs.cloudflare.com)" value="${allowlist}">
              <button type="button" class="besing-btn-sub-action" id="btn-save-pr-allowlist" style="align-self:flex-end;">Save Allowed Hosts</button>
            </div>
          </div>

          <div class="besing-config-section">
            <div class="besing-section-header-row">
              <span class="besing-section-title">If BESing Starts Late</span>
            </div>
            <div class="besing-segmented-group" id="group-pr-late" style="margin-top:8px;">
              <button type="button" class="besing-segmented-btn ${lateStart === 'off' ? 'active' : ''}" data-late="off">Off</button>
              <button type="button" class="besing-segmented-btn ${lateStart === 'purge-timers' ? 'active' : ''}" data-late="purge-timers">Cancel Timers</button>
              <button type="button" class="besing-segmented-btn ${lateStart === 'rebuild' ? 'active' : ''}" data-late="rebuild">Rebuild Page</button>
            </div>
            <p style="font-size:10px;color:#94a3b8;margin-top:6px;line-height:1.35;">
              When the browser starts BESing after the page has loaded, the page's scripts have already run. <strong>Cancel Timers</strong> stops the redirects they scheduled for later. <strong>Rebuild Page</strong> also swaps in a script-free copy of the page, which drops tap traps; site features that need scripts stop working. Applies from the next page load.
            </p>
          </div>
        `;
      } else {
        hasSettings = false;
        specificControls = `
          <div class="besing-config-section">
            <p style="font-size:11px;color:#94a3b8;line-height:1.4;">${m.description || 'No additional custom options for this script.'}</p>
            <div style="margin-top:12px;font-size:10px;color:#64748b;">
              Author: ${m.author || 'BESing Team'} | Category: ${m.category || 'General'}
            </div>
          </div>
        `;
      }

      // Activation controls reflect the script's activation policy ('site' | 'global' | 'none').
      let headerToggleHtml = '';
      if (actMode === 'none') {
        headerToggleHtml = `<span class="besing-tool-badge">Tool</span>`;
      } else if (actMode === 'global') {
        headerToggleHtml = `
          <div class="besing-tri-toggle" title="Global status">
            <button type="button" class="besing-tri-btn ${currentMode === 'off' ? 'active active-off' : ''}" data-mode="off" title="Turn off everywhere">OFF</button>
            <button type="button" class="besing-tri-btn ${currentMode === 'on' ? 'active active-on' : ''}" data-mode="on" title="Run globally">ON</button>
          </div>
        `;
      } else {
        headerToggleHtml = `
          <div class="besing-tri-toggle" title="Status on ${currentHost}">
            <button type="button" class="besing-tri-btn ${currentMode === 'off' ? 'active active-off' : ''}" data-mode="off" title="Turn off on every site">OFF</button>
            <button type="button" class="besing-tri-btn ${currentMode === 'site-off' ? 'active active-site-off' : ''}" data-mode="site-off" title="Turn off on ${currentHost} only; other sites keep their setting">SITE OFF</button>
            <button type="button" class="besing-tri-btn ${currentMode === 'site' ? 'active active-site' : ''}" data-mode="site" title="Run on ${currentHost} only; off on other sites">SITE ONLY</button>
            <button type="button" class="besing-tri-btn ${currentMode === 'on' ? 'active active-on' : ''}" data-mode="on" title="Run on every site">ON</button>
          </div>
        `;
      }

      // Settings lock: where this script's settings are read from and saved to on this site.
      const canLock = hasSettings && actMode === 'site' && !GLOBAL_ONLY_SETTINGS.has(m.id);
      const isLocked = canLock && this.storage.isConfigLocked(m.id, currentHost);
      const lockHtml = canLock ? `
        <div class="besing-config-section">
          <div class="besing-section-header-row">
            <span class="besing-section-title">Lock Settings to This Site</span>
          </div>
          <div class="besing-segmented-group" id="group-config-scope" style="margin-top:8px;">
            <button type="button" class="besing-segmented-btn ${isLocked ? '' : 'active'}" data-scope="global">Global</button>
            <button type="button" class="besing-segmented-btn ${isLocked ? 'active' : ''}" data-scope="site">${currentHost}</button>
          </div>
          <p style="font-size:10px;color:#94a3b8;margin-top:6px;line-height:1.35;">
            ${isLocked
              ? `Settings below are saved for <strong>${currentHost}</strong> only. They stay even when the script is turned off, until you switch back to Global, which discards them.`
              : 'Settings below apply on every site. Choose this site to give it its own copy.'}
          </p>
        </div>
      ` : '';

      this.setSafeHTML(body, `
        <div class="besing-secondary-header">
          <div class="besing-secondary-top-bar">
            <button type="button" class="besing-btn-back" id="besing-btn-back">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
              <span>All Scripts</span>
            </button>
            ${headerToggleHtml}
          </div>
          <div class="besing-secondary-title-group">
            <div class="besing-ext-icon sm">${m.icon || ''}</div>
            <div class="besing-secondary-meta">
              <span class="besing-secondary-title">${m.name}</span>
              <span class="besing-ext-ver" style="font-size:10px;color:#94a3b8;">v${m.version || '1.0.0'} • ${m.category || 'General'}</span>
            </div>
          </div>
        </div>

        ${scopeNotice}

        <div class="besing-secondary-content" style="display:flex;flex-direction:column;gap:10px;">
          ${lockHtml}
          ${specificControls}
        </div>
      `);

      // Bind Back Button
      const btnBack = body.querySelector('#besing-btn-back');
      if (btnBack) {
        btnBack.onclick = () => {
          this.currentView = 'extensions';
          this.renderBody();
        };
      }

      // Bind Tri-Toggle in Secondary Menu
      const btnOff = body.querySelector('[data-mode="off"]');
      const btnSite = body.querySelector('[data-mode="site"]');
      const btnSiteOff = body.querySelector('[data-mode="site-off"]');
      const btnOn = body.querySelector('[data-mode="on"]');

      const handleModeChange = async (newMode) => {
        await this.onScriptModeChanged(m.id, newMode);
        await this.storage.setScriptMode(m.id, newMode, currentHost);
        this.refreshCurrentSiteModules();
        this.renderBody();
      };

      if (btnOff) btnOff.onclick = (e) => { e.stopPropagation(); handleModeChange('off'); };
      if (btnSite) btnSite.onclick = (e) => { e.stopPropagation(); handleModeChange('site'); };
      if (btnSiteOff) btnSiteOff.onclick = (e) => { e.stopPropagation(); handleModeChange('site-off'); };
      if (btnOn) btnOn.onclick = (e) => { e.stopPropagation(); handleModeChange('on'); };

      // Settings lock. The running module is given the settings that now apply on this site.
      const groupScope = body.querySelector('#group-config-scope');
      if (groupScope) {
        groupScope.querySelectorAll('.besing-segmented-btn').forEach(btn => {
          btn.onclick = async (e) => {
            e.stopPropagation();
            const lock = btn.getAttribute('data-scope') === 'site';
            if (lock === this.storage.isConfigLocked(m.id, currentHost)) return;
            await this.storage.setConfigLock(m.id, lock, currentHost);
            this.pushConfigToModule(m.id);
            this.renderBody();
          };
        });
      }

      // Bind Handlers
      if (m.id === 'text-size-control') {
        const zoomVal = body.querySelector('#besing-zoom-val');
        const zoomRange = body.querySelector('#zoom-range');
        const btnMinus = body.querySelector('#btn-zoom-minus');
        const btnPlus = body.querySelector('#btn-zoom-plus');
        const btnReset = body.querySelector('#btn-reset-zoom');

        const updateZoom = async (val) => {
          const clamped = Math.max(80, Math.min(350, Math.round(val)));
          if (zoomVal) zoomVal.textContent = `${clamped}%`;
          if (zoomRange) zoomRange.value = clamped;
          body.querySelectorAll('.besing-zoom-pill').forEach(btn => {
            btn.classList.toggle('active', Number(btn.getAttribute('data-zoom')) === clamped);
          });
          await this.applyScriptConfig(m.id, { fontSizePercent: clamped });
        };

        if (zoomRange) {
          zoomRange.oninput = (e) => updateZoom(e.target.value);
        }
        if (btnMinus) {
          btnMinus.onclick = () => updateZoom(Number(zoomRange.value) - 10);
        }
        if (btnPlus) {
          btnPlus.onclick = () => updateZoom(Number(zoomRange.value) + 10);
        }
        if (btnReset) {
          btnReset.onclick = () => updateZoom(100);
        }
        body.querySelectorAll('.besing-zoom-pill').forEach(btn => {
          btn.onclick = () => updateZoom(Number(btn.getAttribute('data-zoom')));
        });

        const groupTextMode = body.querySelector('#group-text-size-mode');
        if (groupTextMode) {
          groupTextMode.querySelectorAll('.besing-segmented-btn').forEach(btn => {
            btn.onclick = async () => {
              const modeVal = btn.getAttribute('data-mode');
              groupTextMode.querySelectorAll('.besing-segmented-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              await this.applyScriptConfig(m.id, { mode: modeVal });
            };
          });
        }
      } else if (m.id === 'color-change') {
        const chkB = body.querySelector('#chk-brightness-on');
        const bRange = body.querySelector('#brightness-range');
        const bBadge = body.querySelector('#brightness-badge');
        const chkW = body.querySelector('#chk-warmth-on');
        const wRange = body.querySelector('#warmth-range');
        const wBadge = body.querySelector('#warmth-badge');
        const customPicker = body.querySelector('#custom-color-picker');
        const customHex = body.querySelector('#custom-color-hex');
        const btnApplyCustom = body.querySelector('#btn-apply-custom-color');
        const customTextPicker = body.querySelector('#custom-text-color-picker');
        const customTextHex = body.querySelector('#custom-text-color-hex');
        const btnApplyCustomText = body.querySelector('#btn-apply-custom-text');
        const btnResetBg = body.querySelector('#btn-reset-bg');
        const btnSaveProf = body.querySelector('#btn-save-color-profile');
        const inProfName = body.querySelector('#input-color-profile-name');

        const refreshBLabel = (on, val) => {
          if (!bBadge) return;
          const b = Number(val) || 0;
          bBadge.textContent = !on ? 'Off' : (b < 0 ? `Light +${Math.abs(b)}%` : (b > 0 ? `Dark +${b}%` : '0%'));
        };
        const refreshWLabel = (on, val) => {
          if (!wBadge) return;
          wBadge.textContent = !on ? 'Off' : `${Number(val) || 0}%`;
        };

        if (chkB) {
          chkB.onchange = async () => {
            const on = Boolean(chkB.checked);
            refreshBLabel(on, bRange ? bRange.value : 0);
            await this.applyScriptConfig(m.id, { brightnessEnabled: on, activeProfile: '' });
          };
        }
        if (bRange) {
          bRange.oninput = async (e) => {
            const b = Number(e.target.value) || 0;
            if (chkB && !chkB.checked) chkB.checked = true;
            refreshBLabel(true, b);
            await this.applyScriptConfig(m.id, { brightnessEnabled: true, brightness: b, activeProfile: '' });
          };
        }
        if (chkW) {
          chkW.onchange = async () => {
            const on = Boolean(chkW.checked);
            refreshWLabel(on, wRange ? wRange.value : 35);
            await this.applyScriptConfig(m.id, { warmthEnabled: on, activeProfile: '' });
          };
        }
        if (wRange) {
          wRange.oninput = async (e) => {
            const w = Number(e.target.value) || 0;
            if (chkW && !chkW.checked) chkW.checked = true;
            refreshWLabel(true, w);
            await this.applyScriptConfig(m.id, { warmthEnabled: true, warmth: w, activeProfile: '' });
          };
        }

        body.querySelectorAll('.besing-bg-preset-card').forEach(card => {
          card.onclick = async () => {
            const pKey = card.getAttribute('data-preset');
            body.querySelectorAll('.besing-bg-preset-card').forEach(c => c.classList.remove('active'));
            card.classList.add('active');
            await this.applyScriptConfig(m.id, { preset: pKey, activeProfile: '' });
          };
        });

        if (customPicker && customHex) {
          customPicker.oninput = (e) => { customHex.value = e.target.value; };
          if (btnApplyCustom) {
            btnApplyCustom.onclick = async () => {
              const col = customHex.value.trim() || '#cce8cf';
              body.querySelectorAll('.besing-bg-preset-card').forEach(c => c.classList.remove('active'));
              await this.applyScriptConfig(m.id, { preset: 'custom', customColor: col, activeProfile: '' });
            };
          }
        }

        body.querySelectorAll('.besing-text-preset-card').forEach(card => {
          card.onclick = async () => {
            const tKey = card.getAttribute('data-text-color');
            body.querySelectorAll('.besing-text-preset-card').forEach(c => c.classList.remove('active'));
            card.classList.add('active');
            await this.applyScriptConfig(m.id, { textColor: tKey, activeProfile: '' });
          };
        });

        if (customTextPicker && customTextHex) {
          customTextPicker.oninput = (e) => { customTextHex.value = e.target.value; };
          if (btnApplyCustomText) {
            btnApplyCustomText.onclick = async () => {
              const col = customTextHex.value.trim() || '#ffffff';
              body.querySelectorAll('.besing-text-preset-card').forEach(c => c.classList.remove('active'));
              await this.applyScriptConfig(m.id, { textColor: 'custom', customTextColor: col, activeProfile: '' });
            };
          }
        }

        // Profile apply & delete
        const getCurColorCfg = () => this.storage.getScriptConfig(m.id, currentHost) || {};
        const defaultProfs = Array.isArray(m.DEFAULT_PROFILES) ? m.DEFAULT_PROFILES : [];
        body.querySelectorAll('.besing-color-profile-btn').forEach(btn => {
          btn.onclick = async (ev) => {
            const delEl = ev.target && ev.target.closest ? ev.target.closest('.besing-prof-del') : null;
            if (delEl) {
              ev.stopPropagation();
              const delId = delEl.getAttribute('data-del-profile');
              const cur = getCurColorCfg();
              const nextProfs = (Array.isArray(cur.profiles) ? cur.profiles : []).filter(p => p && p.id !== delId);
              await this.applyScriptConfig(m.id, { profiles: nextProfs, activeProfile: cur.activeProfile === delId ? '' : (cur.activeProfile || '') });
              this.renderBody();
              return;
            }
            const pid = btn.getAttribute('data-profile-id');
            const cur = getCurColorCfg();
            const list = [...defaultProfs, ...(Array.isArray(cur.profiles) ? cur.profiles : [])];
            const found = list.find(p => p && p.id === pid);
            if (!found) return;
            await this.applyScriptConfig(m.id, {
              preset: found.preset || 'none',
              customColor: found.customColor || '#cce8cf',
              textColor: found.textColor || 'default',
              customTextColor: found.customTextColor || '#ffffff',
              brightnessEnabled: Boolean(found.brightnessEnabled),
              brightness: Number(found.brightness) || 0,
              warmthEnabled: Boolean(found.warmthEnabled),
              warmth: Number(found.warmth) || 0,
              activeProfile: found.id
            });
            this.renderBody();
          };
        });

        if (btnSaveProf && inProfName) {
          btnSaveProf.onclick = async () => {
            const name = inProfName.value.trim().slice(0, 24);
            if (!name) return;
            const cur = getCurColorCfg();
            const existing = Array.isArray(cur.profiles) ? cur.profiles.slice() : [];
            const id = 'p_' + Date.now().toString(36);
            existing.push({
              id,
              name,
              preset: cur.preset || 'none',
              customColor: cur.customColor || '#cce8cf',
              textColor: cur.textColor || 'default',
              customTextColor: cur.customTextColor || '#ffffff',
              brightnessEnabled: Boolean(cur.brightnessEnabled),
              brightness: Number(cur.brightness) || 0,
              warmthEnabled: Boolean(cur.warmthEnabled),
              warmth: Number(cur.warmth) || 0
            });
            await this.applyScriptConfig(m.id, { profiles: existing.slice(-12), activeProfile: id });
            this.renderBody();
          };
        }

        if (btnResetBg) {
          btnResetBg.onclick = async () => {
            await this.applyScriptConfig(m.id, {
              brightnessEnabled: false,
              brightness: 0,
              warmthEnabled: false,
              warmth: 35,
              preset: 'none',
              textColor: 'default',
              activeProfile: ''
            });
            this.renderBody();
          };
        }
      } else if (m.id === 'quick-copy') {
        const statusEl = body.querySelector('#pcopy-status');
        const setStatus = (txt, color = '#94a3b8') => {
          if (!statusEl) return;
          statusEl.textContent = txt;
          statusEl.style.color = color;
        };
        const runCopy = async (btn, fn) => {
          if (!btn || typeof fn !== 'function') return;
          btn.disabled = true;
          try {
            const res = await fn();
            setStatus((res && res.msg) || 'Done.', res && res.ok ? '#34d399' : '#fbbf24');
          } catch (e) {
            setStatus(e.message || String(e), '#fca5a5');
          } finally {
            btn.disabled = false;
          }
        };
        const bLink = body.querySelector('#btn-pcopy-link');
        const bMd = body.querySelector('#btn-pcopy-md');
        const bHtml = body.querySelector('#btn-pcopy-html');
        const bWarc = body.querySelector('#btn-pcopy-warc');
        if (bLink) bLink.onclick = () => runCopy(bLink, () => m.copyLink());
        if (bMd) bMd.onclick = () => runCopy(bMd, () => m.copyMarkdown());
        if (bHtml) bHtml.onclick = () => runCopy(bHtml, () => m.copyHtml());
        if (bWarc) bWarc.onclick = () => runCopy(bWarc, () => m.saveWarc((msg) => setStatus(msg, '#fbbf24')));
      } else if (m.id === 'force-copy') {
        const chkSelect = body.querySelector('#chk-allow-select');
        const chkCopy = body.querySelector('#chk-allow-copy');
        const chkPaste = body.querySelector('#chk-allow-paste');
        const chkContext = body.querySelector('#chk-allow-context');

        const saveForceCopy = async () => {
          await this.applyScriptConfig(m.id, {
            allowSelect: !!(chkSelect && chkSelect.checked),
            allowCopy: !!(chkCopy && chkCopy.checked),
            allowPaste: !!(chkPaste && chkPaste.checked),
            allowContextMenu: !!(chkContext && chkContext.checked)
          });
        };

        if (chkSelect) chkSelect.onchange = saveForceCopy;
        if (chkCopy) chkCopy.onchange = saveForceCopy;
        if (chkPaste) chkPaste.onchange = saveForceCopy;
        if (chkContext) chkContext.onchange = saveForceCopy;
      } else if (m.id === 'ad-cleaner') {
        const btnLaunch = body.querySelector('#btn-launch-zapper');
        const levelRange = body.querySelector('#ac-level-range');
        const levelBadge = body.querySelector('#ac-level-badge');
        const levelDetail = body.querySelector('#ac-level-detail');
        const statsEl = body.querySelector('#ac-stats');
        const btnClearAll = body.querySelector('#btn-clear-zapped');
        const currentHost = this.storage.getCurrentHost();
        const readCfg = () => this.storage.getScriptConfig(m.id, currentHost);

        const refreshStats = () => {
          if (!statsEl || !m.running || typeof m.getStats !== 'function') return;
          const st = m.getStats();
          const reasons = Object.entries(st.byReason).map(([k, v]) => `${k} ${v}`).join(', ');
          statsEl.textContent = `Hidden on this page: ${st.hidden}${reasons ? ` (${reasons})` : ''}. Unstuck: ${st.statics}. Main content: ${st.main}.`;
        };

        if (levelRange) {
          const showLevel = (v) => {
            const info = typeof m.describeLevel === 'function' ? m.describeLevel(v) : { name: '', detail: '' };
            if (levelBadge) levelBadge.textContent = `${Number(v).toFixed(1)} · ${info.name}`;
            if (levelDetail) levelDetail.textContent = `${info.detail} Higher levels include everything below them.`;
          };
          levelRange.oninput = (e) => showLevel(e.target.value);
          levelRange.onchange = async (e) => {
            showLevel(e.target.value);
            await this.applyScriptConfig(m.id, { level: Number(e.target.value) });
            setTimeout(refreshStats, 900);
          };
        }

        if (btnLaunch) {
          btnLaunch.onclick = () => {
            this.closeModal();
            if (typeof m.init === 'function' && !m.running) {
              const cfgNow = readCfg();
              m.init(cfgNow);
              m.running = true;
              m._lastConfigJson = JSON.stringify(cfgNow);
            }
            if (typeof m.startZapper === 'function') {
              m.startZapper(async (patch) => {
                await this.applyScriptConfig(m.id, patch);
              });
            }
          };
        }

        if (btnClearAll) {
          btnClearAll.onclick = async () => {
            const cfgNow = readCfg();
            const zapped = { ...(cfgNow.zapped || {}) };
            delete zapped[currentHost];
            await this.applyScriptConfig(m.id, { zapped, blockedSelectors: [] });
            this.renderBody();
          };
        }

        body.querySelectorAll('.besing-btn-restore-zapped').forEach(btn => {
          btn.onclick = async (e) => {
            e.stopPropagation();
            const idx = Number(btn.getAttribute('data-index'));
            const cfgNow = readCfg();
            if (btn.getAttribute('data-kind') === 'legacy') {
              const list = Array.isArray(cfgNow.blockedSelectors) ? [...cfgNow.blockedSelectors] : [];
              if (idx < 0 || idx >= list.length) return;
              list.splice(idx, 1);
              await this.applyScriptConfig(m.id, { blockedSelectors: list });
            } else {
              const zapped = { ...(cfgNow.zapped || {}) };
              const list = Array.isArray(zapped[currentHost]) ? [...zapped[currentHost]] : [];
              if (idx < 0 || idx >= list.length) return;
              list.splice(idx, 1);
              if (list.length) zapped[currentHost] = list;
              else delete zapped[currentHost];
              await this.applyScriptConfig(m.id, { zapped });
            }
            this.renderBody();
          };
        });
      } else if (m.id === 'pagestream') {
        // "When to load" 3-state buttons
        const groupWhen = body.querySelector('#group-when-load');
        const badgeWhen = body.querySelector('#badge-when-load');
        if (groupWhen) {
          groupWhen.querySelectorAll('.besing-segmented-btn').forEach(btn => {
            btn.onclick = async () => {
              const whenVal = btn.getAttribute('data-when');
              groupWhen.querySelectorAll('.besing-segmented-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              if (badgeWhen) {
                badgeWhen.textContent = whenVal === 'start' ? 'Start (15%)' : (whenVal === 'half point' ? 'Half Point (50%)' : 'Bottom (90%)');
              }
              await this.applyScriptConfig(m.id, { whenToLoad: whenVal });
            };
          });
        }

        // Preload stepper
        const btnPreMinus = body.querySelector('#btn-preload-minus');
        const btnPrePlus = body.querySelector('#btn-preload-plus');
        const valPreload = body.querySelector('#val-preload-pages');
        const updatePreload = async (newVal) => {
          const clamped = Math.max(0, Math.min(5, newVal));
          if (valPreload) valPreload.textContent = clamped;
          await this.applyScriptConfig(m.id, { preloadPages: clamped });
        };
        if (btnPreMinus && valPreload) {
          btnPreMinus.onclick = () => updatePreload(Number(valPreload.textContent) - 1);
        }
        if (btnPrePlus && valPreload) {
          btnPrePlus.onclick = () => updatePreload(Number(valPreload.textContent) + 1);
        }

        // History sync checkbox
        const chkHistory = body.querySelector('#chk-stream-history');
        if (chkHistory) {
          chkHistory.onchange = async () => {
            await this.applyScriptConfig(m.id, { enableHistory: chkHistory.checked });
          };
        }

        // Streaming mode buttons
        const groupMode = body.querySelector('#group-stream-mode');
        if (groupMode) {
          groupMode.querySelectorAll('.besing-segmented-btn').forEach(btn => {
            btn.onclick = async () => {
              const modeVal = btn.getAttribute('data-mode');
              groupMode.querySelectorAll('.besing-segmented-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              await this.applyScriptConfig(m.id, { mode: modeVal });
            };
          });
        }

        // Custom selectors
        const btnSaveSelectors = body.querySelector('#btn-save-selectors');
        const inNext = body.querySelector('#input-custom-next');
        const inPage = body.querySelector('#input-custom-page');
        if (btnSaveSelectors && inNext && inPage) {
          btnSaveSelectors.onclick = async () => {
            await this.applyScriptConfig(m.id, {
              customNextSelector: inNext.value.trim(),
              customPageSelector: inPage.value.trim()
            });
            btnSaveSelectors.textContent = 'Saved!';
            setTimeout(() => { btnSaveSelectors.textContent = 'Save Custom Selectors'; }, 1500);
          };
        }
      } else if (m.id === 'rest-reminder') {
        const groupPreset = body.querySelector('#group-reminder-preset');
        const badgeInterval = body.querySelector('#badge-reminder-interval');
        const secCustom = body.querySelector('#section-custom-minutes');
        const inCustomMin = body.querySelector('#input-custom-min');
        const btnMinus = body.querySelector('#btn-custom-minus');
        const btnPlus = body.querySelector('#btn-custom-plus');
        const btnTest = body.querySelector('#btn-test-reminder');
        const badgeRemaining = body.querySelector('#badge-reminder-remaining');
        const txtDue = body.querySelector('#txt-reminder-due');

        // Live countdown from the shared timer. It ticks every second and re-reads the shared state
        // every 5 seconds, so Repeat or an interval change in any tab shows up here.
        let reminderState = m._state || null;
        let countdownTimer = null;
        const formatRemaining = (ms) => {
          const total = Math.max(0, Math.ceil(ms / 1000));
          const h = Math.floor(total / 3600);
          const mm = Math.floor((total % 3600) / 60);
          const ss = total % 60;
          const pad = (n) => String(n).padStart(2, '0');
          return h > 0 ? `${h}:${pad(mm)}:${pad(ss)}` : `${mm}:${pad(ss)}`;
        };
        const paintCountdown = () => {
          if (!badgeRemaining || !badgeRemaining.isConnected) {
            if (countdownTimer) clearInterval(countdownTimer);
            countdownTimer = null;
            return;
          }
          const due = reminderState && !reminderState.off ? Number(reminderState.due) : 0;
          if (!m.running) {
            badgeRemaining.textContent = 'Off';
            if (txtDue) txtDue.textContent = 'Rest Reminder is off on this site. Switch it on to start the timer.';
          } else if (!due) {
            badgeRemaining.textContent = 'Off';
            if (txtDue) txtDue.textContent = 'No reminder is scheduled.';
          } else if (due <= Date.now()) {
            badgeRemaining.textContent = 'Now';
            if (txtDue) txtDue.textContent = 'Time for a break. Use Repeat or Off on the chat bubble.';
          } else {
            badgeRemaining.textContent = formatRemaining(due - Date.now());
            const at = new Date(due);
            if (txtDue) txtDue.textContent = `Due at ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}, shared by every tab and site.`;
          }
        };
        const refreshReminderState = async () => {
          try {
            const shared = await this.readSharedState(m.SHARED_KEY || 'rest_reminder', null);
            if (shared !== undefined) reminderState = shared;
          } catch (e) {}
          paintCountdown();
        };
        if (badgeRemaining) {
          let ticks = 0;
          paintCountdown();
          refreshReminderState();
          countdownTimer = setInterval(() => {
            if (++ticks % 5 === 0) refreshReminderState();
            else paintCountdown();
          }, 1000);
        }

        const updateInterval = async (preset, minutes) => {
          const clamped = Math.max(1, Math.min(240, Number(minutes) || 20));
          if (badgeInterval) badgeInterval.textContent = `${clamped} min`;
          if (inCustomMin && preset === 'custom') inCustomMin.value = clamped;
          if (secCustom) secCustom.style.display = preset === 'custom' ? 'block' : 'none';

          await this.applyScriptConfig(m.id, {
            activePreset: preset,
            intervalMinutes: clamped,
            customMinutes: preset === 'custom' ? clamped : (Number(inCustomMin?.value) || 30)
          });
          // A new interval starts a new cycle; show it once the shared state is written.
          setTimeout(refreshReminderState, 300);
        };

        if (groupPreset) {
          groupPreset.querySelectorAll('.besing-segmented-btn').forEach(btn => {
            btn.onclick = async () => {
              const pVal = btn.getAttribute('data-preset');
              groupPreset.querySelectorAll('.besing-segmented-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              if (pVal === 'custom') {
                const custVal = Number(inCustomMin?.value) || 30;
                await updateInterval('custom', custVal);
              } else {
                await updateInterval(pVal, Number(pVal));
              }
            };
          });
        }

        if (btnMinus && inCustomMin) {
          btnMinus.onclick = async () => {
            const nextVal = Math.max(1, (Number(inCustomMin.value) || 30) - 5);
            inCustomMin.value = nextVal;
            await updateInterval('custom', nextVal);
          };
        }

        if (btnPlus && inCustomMin) {
          btnPlus.onclick = async () => {
            const nextVal = Math.min(240, (Number(inCustomMin.value) || 30) + 5);
            inCustomMin.value = nextVal;
            await updateInterval('custom', nextVal);
          };
        }

        if (inCustomMin) {
          inCustomMin.onchange = async () => {
            const val = Math.max(1, Math.min(240, Number(inCustomMin.value) || 20));
            inCustomMin.value = val;
            await updateInterval('custom', val);
          };
        }

        if (btnTest) {
          btnTest.onclick = () => {
            this.closeModal();
            if (typeof m.showReminderChatBox === 'function') {
              m.showReminderChatBox({ preview: true });
            }
          };
        }
      } else if (m.id === 'trad-to-simp') {
        const statusEl = body.querySelector('#t2s-status-line');
        const btnToggleOrig = body.querySelector('#btn-t2s-toggle-orig');
        const toggleOrigLabel = body.querySelector('#t2s-toggle-orig-label');
        const btnRescan = body.querySelector('#btn-t2s-rescan');

        const refreshStatus = () => {
          const st = typeof m.getStats === 'function' ? m.getStats() : null;
          if (!st || !statusEl) return;
          if (!st.active) {
            statusEl.textContent = 'Turn ON or SITE ONLY above to convert this page offline.';
          } else if (st.paused) {
            statusEl.textContent = 'Showing original Traditional text (paused on this tab).';
          } else if (st.convertedNodes > 0) {
            const tag = st.pageState === 'trad' ? 'Traditional page' : (st.pageState === 'forced' ? 'Forced mode' : 'Mixed page');
            statusEl.textContent = `Converted ${st.convertedNodes} blocks (${st.convertedChars} chars) • ${tag}`;
          } else if (st.pageState === 'simp') {
            statusEl.textContent = 'Auto-skipped: page is already Simplified Chinese.';
          } else if (st.pageState === 'non-cjk') {
            statusEl.textContent = 'No Traditional Chinese detected on this page.';
          } else {
            statusEl.textContent = 'Active (0 Traditional blocks found so far).';
          }
          if (toggleOrigLabel) toggleOrigLabel.textContent = st.paused ? 'Show Simplified' : 'Show Original';
        };

        if (btnToggleOrig) {
          btnToggleOrig.onclick = () => {
            if (btnToggleOrig.disabled || typeof m.setPaused !== 'function') return;
            const st = typeof m.getStats === 'function' ? m.getStats() : { paused: false };
            m.setPaused(!st.paused);
            refreshStatus();
          };
        }
        if (btnRescan) {
          btnRescan.onclick = () => {
            if (btnRescan.disabled || typeof m.rescan !== 'function') return;
            m.rescan();
            refreshStatus();
          };
        }

        const groupMode = body.querySelector('#group-t2s-mode');
        if (groupMode) {
          groupMode.querySelectorAll('.besing-segmented-btn').forEach(btn => {
            btn.onclick = async () => {
              const modeVal = btn.getAttribute('data-mode') === 'chars' ? 'chars' : 'mainland';
              groupMode.querySelectorAll('.besing-segmented-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              await this.applyScriptConfig(m.id, { mode: modeVal });
              refreshStatus();
            };
          });
        }

        const bindToggle = (selector, key) => {
          const chk = body.querySelector(selector);
          if (chk) {
            chk.onchange = async () => {
              await this.applyScriptConfig(m.id, { [key]: chk.checked });
              refreshStatus();
            };
          }
        };
        bindToggle('#chk-t2s-smart', 'smartDetect');
        bindToggle('#chk-t2s-quotes', 'convertQuotes');
        bindToggle('#chk-t2s-watch', 'watchDynamic');
      } else if (m.id === 'grok-exporter') {
        const btnCopy = body.querySelector('#btn-grok-copy');
        const btnDownload = body.querySelector('#btn-grok-download');
        const statusEl = body.querySelector('#grok-export-status');
        const currentCfg = () => this.storage.getScriptConfig(m.id, this.storage.getCurrentHost());

        const runExport = async (btn, action) => {
          if (!btn || btn.disabled || typeof m[action] !== 'function') return;
          const label = btn.querySelector('span');
          const original = label ? label.textContent : '';
          btn.disabled = true;
          if (label) label.textContent = 'Working...';
          const result = await m[action](currentCfg());
          btn.disabled = false;
          if (label) label.textContent = original;
          if (statusEl && result) {
            const verb = action === 'copyConversation' ? 'Copied' : 'Downloaded';
            const branchNote = result.branchCount > 1 ? ` (current branch of ${result.branchCount})` : '';
            statusEl.textContent = `${verb} ${result.messageCount} messages from "${result.title}"${branchNote}.`;
          }
        };

        if (btnCopy) btnCopy.onclick = () => runExport(btnCopy, 'copyConversation');
        if (btnDownload) btnDownload.onclick = () => runExport(btnDownload, 'downloadConversation');

        const bindToggle = (selector, key) => {
          const chk = body.querySelector(selector);
          if (chk) {
            chk.onchange = async () => {
              await this.applyScriptConfig(m.id, { [key]: chk.checked });
            };
          }
        };
        const groupFormat = body.querySelector('#group-grok-format');
        const downloadLabel = body.querySelector('#grok-download-label');
        if (groupFormat) {
          groupFormat.querySelectorAll('.besing-segmented-btn').forEach(btn => {
            btn.onclick = async () => {
              const formatVal = btn.getAttribute('data-format');
              groupFormat.querySelectorAll('.besing-segmented-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              if (downloadLabel) downloadLabel.textContent = formatVal === 'markdown' ? 'Download .md' : 'Download .txt';
              await this.applyScriptConfig(m.id, { format: formatVal });
            };
          });
        }
        bindToggle('#chk-grok-floating', 'showFloatingButtons');
        bindToggle('#chk-grok-thinking', 'includeThinking');
        bindToggle('#chk-grok-timestamps', 'includeTimestamps');
        bindToggle('#chk-grok-sources', 'includeSources');
      } else if (m.id === 'browser-sync') {
        const el = (sel) => body.querySelector(sel);
        const tabGroup = el('#group-bsync-tabs');
        const panes = {
          devices: el('#bsync-pane-devices'),
          history: el('#bsync-pane-history')
        };
        const switchTab = (tabName) => {
          const cleanTab = tabName === 'history' ? 'history' : 'devices';
          this._bsyncTab = cleanTab;
          if (tabGroup) {
            tabGroup.querySelectorAll('.besing-segmented-btn').forEach(b => {
              b.classList.toggle('active', b.getAttribute('data-tab') === cleanTab);
            });
          }
          Object.keys(panes).forEach(k => {
            if (panes[k]) panes[k].style.display = (k === cleanTab) ? 'block' : 'none';
          });
        };
        if (tabGroup) {
          tabGroup.querySelectorAll('.besing-segmented-btn').forEach(btn => {
            btn.onclick = () => switchTab(btn.getAttribute('data-tab') || 'devices');
          });
        }
        if (el('#btn-bsync-open-cloud')) {
          el('#btn-bsync-open-cloud').onclick = () => {
            this.currentView = 'settings';
            this.renderBody();
          };
        }

        const GROUP_COLORS = {
          blue: '#3b82f6', red: '#ef4444', yellow: '#eab308', green: '#22c55e',
          pink: '#ec4899', purple: '#a855f7', cyan: '#06b6d4', orange: '#f97316', grey: '#94a3b8'
        };

        const fmtAgo = (isoOrMs) => {
          const ts = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs || '');
          if (!ts || isNaN(ts)) return 'never';
          const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
          if (sec < 60) return `${sec}s ago`;
          if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
          if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
          return `${Math.floor(sec / 86400)}d ago`;
        };

        const safeHref = (u) => {
          const s = String(u || '').trim();
          return /^https?:\/\//i.test(s) ? s : null;
        };

        const makeLinkRow = (url, title, subText) => {
          const href = safeHref(url);
          const row = document.createElement(href ? 'a' : 'div');
          if (href) {
            row.href = href;
            row.target = '_blank';
            row.rel = 'noopener noreferrer';
            row.onclick = (ev) => {
              if (typeof m.isExtensionMode === 'function' && m.isExtensionMode()) {
                ev.preventDefault();
                m.openTab(href);
              }
            };
          }
          row.style.cssText = 'display:flex;flex-direction:column;gap:1px;padding:5px 7px;border-radius:7px;background:rgba(30,41,59,0.55);border:1px solid rgba(148,163,184,0.12);text-decoration:none;color:#e2e8f0;cursor:pointer;';
          const tEl = document.createElement('div');
          tEl.textContent = title || url || '(untitled)';
          tEl.style.cssText = 'font-size:11px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#f1f5f9;';
          const sEl = document.createElement('div');
          sEl.textContent = subText || url || '';
          sEl.style.cssText = 'font-size:9.5px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
          row.appendChild(tEl);
          row.appendChild(sEl);
          return row;
        };

        let liveState = null;

        const populateFilters = (devices) => {
          const histSel = el('#bsync-hist-filter');
          if (!histSel) return;
          const prev = histSel.value || 'all';
          while (histSel.firstChild) histSel.removeChild(histSel.firstChild);
          const allOpt = document.createElement('option');
          allOpt.value = 'all';
          allOpt.textContent = 'All Devices';
          histSel.appendChild(allOpt);
          (devices || []).forEach(d => {
            const opt = document.createElement('option');
            opt.value = d.instance_id;
            opt.textContent = `${d.device_name || 'Device'} (${d.browser || '?'})`;
            histSel.appendChild(opt);
          });
          histSel.value = Array.from(histSel.options).some(o => o.value === prev) ? prev : 'all';
        };

        const renderDevices = (state) => {
          const list = el('#bsync-devices-list');
          if (!list) return;
          while (list.firstChild) list.removeChild(list.firstChild);
          const devices = (state && state.cache && state.cache.devices) || [];
          if (!state || !state.configured) {
            const p = document.createElement('p');
            p.style.cssText = 'font-size:11px;color:#94a3b8;margin:4px 0;';
            p.textContent = 'Link Global Sync Link in Settings first.';
            list.appendChild(p);
            return;
          }
          if (devices.length === 0) {
            const p = document.createElement('p');
            p.style.cssText = 'font-size:11px;color:#94a3b8;margin:4px 0;';
            p.textContent = 'No synced devices yet.';
            list.appendChild(p);
            return;
          }

          devices.forEach(d => {
            const isSelf = state.instanceId && d.instance_id === state.instanceId;
            const tabsArr = Array.isArray(d.tabs) ? d.tabs : [];
            const groupsArr = Array.isArray(d.groups) ? d.groups : [];
            const closedArr = Array.isArray(d.closed) ? d.closed : [];

            // Devices start collapsed by default so long tab lists stay compact on mobile.
            const card = document.createElement('details');
            card.className = 'besing-bsync-device';
            card.style.cssText = 'padding:8px;border-radius:9px;background:rgba(15,23,42,0.7);border:1px solid rgba(148,163,184,0.18);';

            const sum = document.createElement('summary');
            sum.style.cssText = 'list-style:none;display:flex;align-items:center;justify-content:space-between;gap:6px;cursor:pointer;user-select:none;';
            const left = document.createElement('div');
            left.style.cssText = 'min-width:0;flex:1;';
            const nameRow = document.createElement('div');
            nameRow.style.cssText = 'font-size:12px;font-weight:700;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
            nameRow.textContent = `▸ ${d.device_name || 'Device'} (${d.browser || 'browser'})${isSelf ? ' · This' : ''}`;
            const subRow = document.createElement('div');
            subRow.style.cssText = 'font-size:9.5px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
            const acctPart = d.account_label ? `${d.account_label} · ` : '';
            subRow.textContent = `${acctPart}${tabsArr.length} tab(s)${groupsArr.length ? ` · ${groupsArr.length} group(s)` : ''} · ${fmtAgo(d.updated_at)}`;
            left.appendChild(nameRow);
            left.appendChild(subRow);
            sum.appendChild(left);

            card.addEventListener('toggle', () => {
              nameRow.textContent = `${card.open ? '▾' : '▸'} ${d.device_name || 'Device'} (${d.browser || 'browser'})${isSelf ? ' · This' : ''}`;
            });

            if (!isSelf) {
              const delBtn = document.createElement('button');
              delBtn.type = 'button';
              delBtn.textContent = 'Remove';
              delBtn.style.cssText = 'font-size:9.5px;padding:2px 6px;border-radius:6px;background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.35);color:#fca5a5;cursor:pointer;flex-shrink:0;';
              delBtn.onclick = async (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                delBtn.disabled = true;
                delBtn.textContent = '...';
                const r = await m.deleteDevice(d.instance_id);
                if (r && r.ok) refreshView();
              };
              sum.appendChild(delBtn);
            }
            card.appendChild(sum);

            const bodyWrap = document.createElement('div');
            bodyWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-top:8px;';

            const tabTime = (t) => Date.parse((t && (t.lastActiveAt || t.updatedAt)) || '') || 0;
            const sortedTabs = tabsArr.slice().sort((a, b) => tabTime(b) - tabTime(a));

            const groupedTabIds = new Set();
            groupsArr.forEach(g => {
              const gTabs = sortedTabs.filter(t => t.groupId && String(t.groupId) === String(g.id));
              if (gTabs.length === 0) return;
              gTabs.forEach(t => groupedTabIds.add(t.id || t.url));
              const gColor = GROUP_COLORS[g.color] || '#94a3b8';

              const gBox = document.createElement('div');
              gBox.style.cssText = `padding:6px 6px 6px 8px;border-radius:8px;background:rgba(30,41,59,0.55);border:1px solid rgba(148,163,184,0.18);border-left:3px solid ${gColor};display:flex;flex-direction:column;gap:4px;`;
              const gHdr = document.createElement('div');
              gHdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;padding-bottom:3px;border-bottom:1px solid rgba(148,163,184,0.12);';
              const gTitle = document.createElement('div');
              gTitle.style.cssText = 'display:flex;align-items:center;gap:5px;font-size:11px;font-weight:700;color:#e2e8f0;min-width:0;cursor:pointer;flex:1;';
              const dot = document.createElement('span');
              dot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${gColor};flex-shrink:0;`;
              const txt = document.createElement('span');
              txt.textContent = `${g.title || 'Tab Group'} (${gTabs.length})`;
              txt.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
              gTitle.appendChild(dot);
              gTitle.appendChild(txt);

              const openAllInGroup = async () => {
                await m.openGroup(g.title, g.color, gTabs.map(t => t.url));
              };
              gTitle.onclick = openAllInGroup;
              gHdr.appendChild(gTitle);

              const openGrpBtn = document.createElement('button');
              openGrpBtn.type = 'button';
              openGrpBtn.textContent = `Open (${gTabs.length})`;
              openGrpBtn.style.cssText = 'font-size:9.5px;padding:2px 7px;border-radius:6px;background:rgba(56,189,248,0.18);border:1px solid rgba(56,189,248,0.4);color:#38bdf8;cursor:pointer;white-space:nowrap;font-weight:600;';
              openGrpBtn.onclick = openAllInGroup;
              gHdr.appendChild(openGrpBtn);
              gBox.appendChild(gHdr);

              gTabs.slice(0, 25).forEach(t => {
                let host = '';
                try { host = new URL(t.url).hostname; } catch (e) {}
                const ago = t.lastActiveAt ? ` · ${fmtAgo(t.lastActiveAt)}` : '';
                gBox.appendChild(makeLinkRow(t.url, t.title || host, `${host}${ago}`));
              });
              bodyWrap.appendChild(gBox);
            });

            const ungrouped = sortedTabs.filter(t => !groupedTabIds.has(t.id || t.url));
            if (ungrouped.length > 0) {
              const uWrap = document.createElement('div');
              uWrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
              ungrouped.slice(0, 25).forEach(t => {
                let host = '';
                try { host = new URL(t.url).hostname; } catch (e) {}
                const badge = t.active ? '● ' : '';
                const ago = t.lastActiveAt ? ` · ${fmtAgo(t.lastActiveAt)}` : '';
                uWrap.appendChild(makeLinkRow(t.url, t.title || host, `${badge}${host}${ago}`));
              });
              if (ungrouped.length > 25) {
                const more = document.createElement('div');
                more.style.cssText = 'font-size:10px;color:#64748b;text-align:center;';
                more.textContent = `+${ungrouped.length - 25} more tabs`;
                uWrap.appendChild(more);
              }
              bodyWrap.appendChild(uWrap);
            }

            if (closedArr.length > 0) {
              const det = document.createElement('details');
              det.style.cssText = 'margin-top:2px;';
              const cSum = document.createElement('summary');
              cSum.style.cssText = 'font-size:10px;color:#94a3b8;cursor:pointer;user-select:none;';
              cSum.textContent = `Recently Closed (${closedArr.length})`;
              det.appendChild(cSum);
              const cWrap = document.createElement('div');
              cWrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;margin-top:4px;';
              closedArr.slice(0, 15).forEach(c => {
                cWrap.appendChild(makeLinkRow(c.url, c.title || c.url, `Closed ${fmtAgo(c.closedAt)}`));
              });
              det.appendChild(cWrap);
              bodyWrap.appendChild(det);
            }

            card.appendChild(bodyWrap);
            list.appendChild(card);
          });
        };

        const renderHistory = (state) => {
          const list = el('#bsync-history-list');
          if (!list) return;
          while (list.firstChild) list.removeChild(list.firstChild);
          const allHist = (state && state.cache && state.cache.history) || [];
          const q = (el('#bsync-hist-search')?.value || '').trim().toLowerCase();
          const devFilter = el('#bsync-hist-filter')?.value || 'all';
          const filtered = allHist.filter(h => {
            if (devFilter !== 'all' && h.instance_id !== devFilter) return false;
            if (!q) return true;
            return (h.title || '').toLowerCase().includes(q) || (h.url || '').toLowerCase().includes(q) || (h.host || '').toLowerCase().includes(q);
          });
          if (filtered.length === 0) {
            const p = document.createElement('p');
            p.style.cssText = 'font-size:11px;color:#94a3b8;margin:4px 0;';
            p.textContent = q ? 'No matches.' : 'No synced history yet.';
            list.appendChild(p);
            return;
          }
          filtered.slice(0, 80).forEach(h => {
            const visitsNote = (h.visitCount && h.visitCount > 1) ? ` ×${h.visitCount}` : '';
            const sub = `${h.device_name || 'Device'} (${h.browser || '?'}) · ${h.host || ''} · ${fmtAgo(h.visitedAt)}${visitsNote}`;
            list.appendChild(makeLinkRow(h.url, h.title || h.host || h.url, sub));
          });
        };

        const updateHeader = (state, overrideError = null) => {
          const dot = el('#bsync-status-dot');
          const lbl = el('#bsync-status-label');
          const metaLine = el('#bsync-meta-line');
          if (!state || !state.ok) {
            if (dot) dot.style.background = '#ef4444';
            if (lbl) lbl.textContent = 'Unavailable';
            if (metaLine) {
              metaLine.textContent = overrideError || ((state && state.error) ? state.error : 'Could not read state');
              metaLine.style.color = '#fca5a5';
            }
            return;
          }
          const c = state.cache || {};
          const isEnabled = this.storage.getScriptMode('browser-sync') === 'on';
          const errText = overrideError || c.lastError || null;
          if (dot) dot.style.background = errText ? '#ef4444' : (!isEnabled ? '#64748b' : (state.configured ? '#34d399' : '#f59e0b'));
          if (lbl) lbl.textContent = errText ? 'Sync Error' : (!isEnabled ? 'OFF' : (state.configured ? 'Linked' : 'Not Linked'));
          if (metaLine) {
            if (errText) {
              metaLine.textContent = errText;
              metaLine.style.color = '#fca5a5';
            } else if (!isEnabled) {
              metaLine.textContent = 'Sync History is OFF.';
              metaLine.style.color = '#94a3b8';
            } else if (state.configured) {
              const devCnt = (c.devices || []).length;
              metaLine.textContent = `${devCnt} device(s) · Pull ${fmtAgo(c.lastPullAt)} · Push ${fmtAgo(c.lastPushAt)}`;
              metaLine.style.color = '#94a3b8';
            } else {
              metaLine.textContent = 'Link Global Sync Link in Settings.';
              metaLine.style.color = '#fbbf24';
            }
          }
        };

        const refreshView = async (overrideError = null) => {
          if (typeof m.getState !== 'function') return;
          liveState = await m.getState();
          updateHeader(liveState, overrideError);
          populateFilters(liveState && liveState.cache ? liveState.cache.devices : []);
          renderDevices(liveState);
          renderHistory(liveState);
        };

        refreshView();

        const btnNow = el('#btn-bsync-now');
        if (btnNow) {
          btnNow.onclick = async () => {
            btnNow.disabled = true;
            btnNow.textContent = 'Syncing...';
            const r = await m.syncNow(false);
            btnNow.disabled = false;
            btnNow.textContent = 'Sync Now';
            const manualErr = (r && !r.ok) ? (r.error || 'Sync failed.') : null;
            await refreshView(manualErr);
          };
        }

        const histSearch = el('#bsync-hist-search');
        const histFilter = el('#bsync-hist-filter');
        if (histSearch) histSearch.oninput = () => renderHistory(liveState);
        if (histFilter) histFilter.onchange = () => renderHistory(liveState);

        const btnSavePrefs = el('#btn-bsync-save-prefs');
        const setupMsg = el('#bsync-setup-msg');
        if (btnSavePrefs) {
          btnSavePrefs.onclick = async () => {
            const fields = {
              excludeHosts: (el('#bsync-input-exclude')?.value || '').trim(),
              pullIntervalMinutes: Math.max(2, Math.min(120, parseInt(el('#bsync-input-pullmin')?.value, 10) || 10)),
              retentionDays: Math.max(1, Math.min(90, parseInt(el('#bsync-input-retention')?.value, 10) || 7)),
              pushEveryVisit: el('#chk-bsync-visit')?.checked !== false,
              importToNativeHistory: el('#chk-bsync-import')?.checked === true
            };
            await this.applyScriptConfig(m.id, fields);
            if (this.cloud.isConfigured()) {
              await m.setRetentionDays(fields.retentionDays);
              if (fields.importToNativeHistory && typeof m.isExtensionMode === 'function' && m.isExtensionMode()) {
                await m.syncNow(true);
              }
            }
            if (setupMsg) { setupMsg.textContent = 'Saved.'; setupMsg.style.color = '#34d399'; }
            await refreshView();
          };
        }
      } else if (m.id === 'settings-sync') {
        const el = (sel) => body.querySelector(sel);
        const fmtAgo = (ts) => {
          if (!ts) return 'never';
          const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
          if (sec < 60) return `${sec}s ago`;
          if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
          return `${Math.floor(sec / 3600)}h ago`;
        };

        const refreshSettingsSync = async (overrideError = null) => {
          if (typeof m.getStatus !== 'function') return;
          const st = await m.getStatus();
          const meta = (st && st.meta) || {};
          const isEnabled = this.storage.getScriptMode('settings-sync') === 'on';
          const errText = overrideError || meta.lastError || null;
          const dot = el('#ssync-dot');
          const lbl = el('#ssync-status-label');
          const metaLine = el('#ssync-meta-line');
          const logList = el('#ssync-log-list');
          if (dot) dot.style.background = errText ? '#ef4444' : (!isEnabled ? '#64748b' : (st.configured ? '#34d399' : '#f59e0b'));
          if (lbl) lbl.textContent = errText ? 'Sync Error' : (!isEnabled ? 'Sync OFF' : (st.configured ? 'Cloud Linked' : 'Not Linked'));
          if (metaLine) {
            if (errText) {
              metaLine.textContent = errText;
              metaLine.style.color = '#fca5a5';
            } else if (!isEnabled) {
              metaLine.textContent = 'Settings Sync is OFF. Turn it ON above to resume syncing.';
              metaLine.style.color = '#94a3b8';
            } else if (st.configured) {
              metaLine.textContent = `Last sync ${fmtAgo(meta.lastSyncAt)} · ${st.trackedKeys || 0} tracked key(s)`;
              metaLine.style.color = '#94a3b8';
            } else {
              metaLine.textContent = 'Configure your shared Sync Link in BESing Settings.';
              metaLine.style.color = '#fbbf24';
            }
          }
          if (logList) {
            while (logList.firstChild) logList.removeChild(logList.firstChild);
            const logs = Array.isArray(meta.recentLog) ? meta.recentLog : [];
            if (logs.length === 0) {
              const d = document.createElement('div');
              d.textContent = 'No remote updates applied yet.';
              logList.appendChild(d);
            } else {
              logs.forEach(line => {
                const d = document.createElement('div');
                d.textContent = line;
                d.style.cssText = 'padding:3px 6px;border-radius:5px;background:rgba(30,41,59,0.55);color:#cbd5e1;';
                logList.appendChild(d);
              });
            }
          }
        };
        refreshSettingsSync();

        const btnOpenCloud = el('#btn-ssync-open-cloud');
        if (btnOpenCloud) {
          btnOpenCloud.onclick = () => {
            this.currentView = 'settings';
            this.renderBody();
          };
        }

        const runSync = async (full) => {
          const b = el(full ? '#btn-ssync-full' : '#btn-ssync-now');
          if (b) { b.disabled = true; b.textContent = 'Syncing...'; }
          const r = await m.syncNow({ full, force: true });
          if (b) { b.disabled = false; b.textContent = full ? 'Full' : 'Sync Now'; }
          const manualErr = (r && !r.ok) ? (r.error || 'Settings sync failed.') : null;
          await refreshSettingsSync(manualErr);
        };
        if (el('#btn-ssync-now')) el('#btn-ssync-now').onclick = () => runSync(false);
        if (el('#btn-ssync-full')) el('#btn-ssync-full').onclick = () => runSync(true);

        const bindToggle = (sel, key) => {
          const c = el(sel);
          if (c) c.onchange = async () => { await this.applyScriptConfig(m.id, { [key]: c.checked }); };
        };
        bindToggle('#chk-ssync-modes', 'syncModes');
        bindToggle('#chk-ssync-configs', 'syncConfigs');
        bindToggle('#chk-ssync-sites', 'syncSites');
        bindToggle('#chk-ssync-theme', 'syncTheme');

        if (el('#btn-ssync-save')) {
          el('#btn-ssync-save').onclick = async () => {
            const mins = Math.max(2, Math.min(120, parseInt(el('#ssync-input-pullmin')?.value, 10) || 10));
            await this.applyScriptConfig(m.id, { pullIntervalMinutes: mins });
            const metaLine = el('#ssync-meta-line');
            if (metaLine) metaLine.textContent = `Saved auto-pull interval (${mins} min).`;
          };
        }
      } else if (m.id === 'quick-transfer') {
        const el = (sel) => body.querySelector(sel);
        const sendMsg = el('#qtx-send-msg');
        const listEl = el('#qtx-items-list');
        const previewBox = el('#qtx-preview-box');
        const countBadge = el('#qtx-count-badge');
        const titleInput = el('#qtx-input-title');
        const textInput = el('#qtx-input-text');
        const fileInput = el('#qtx-input-file');

        const fmtSize = (n) => {
          const v = Number(n) || 0;
          if (v < 1024) return `${v} B`;
          if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
          return `${(v / (1024 * 1024)).toFixed(2)} MB`;
        };

        const fmtExpires = (iso) => {
          const ms = Date.parse(iso || '') - Date.now();
          if (!Number.isFinite(ms) || ms <= 0) return 'expiring';
          const hrs = Math.ceil(ms / 3600000);
          return `expires in ${hrs}h`;
        };

        const setMsg = (txt, color = '#94a3b8') => {
          if (!sendMsg) return;
          sendMsg.textContent = txt;
          sendMsg.style.color = color;
        };

        const showPreview = (item) => {
          if (!previewBox) return;
          while (previewBox.firstChild) previewBox.removeChild(previewBox.firstChild);
          previewBox.style.display = 'block';
          const hdr = document.createElement('div');
          hdr.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;';
          const ttl = document.createElement('span');
          ttl.textContent = item.title || item.file_name || 'Preview';
          ttl.style.cssText = 'font-size:11px;font-weight:700;color:#e2e8f0;';
          const closeBtn = document.createElement('button');
          closeBtn.type = 'button';
          closeBtn.textContent = 'Close';
          closeBtn.style.cssText = 'font-size:10px;padding:2px 7px;border-radius:5px;background:rgba(148,163,184,0.18);border:none;color:#cbd5e1;cursor:pointer;';
          closeBtn.onclick = () => { previewBox.style.display = 'none'; };
          hdr.appendChild(ttl);
          hdr.appendChild(closeBtn);
          previewBox.appendChild(hdr);

          if (item.kind === 'image') {
            const img = document.createElement('img');
            img.src = `data:${item.mime_type || 'image/png'};base64,${item.content || ''}`;
            img.alt = item.title || 'Synced image';
            img.style.cssText = 'max-width:100%;max-height:240px;border-radius:6px;display:block;margin:0 auto;';
            previewBox.appendChild(img);
            const tip = document.createElement('div');
            tip.textContent = 'Tip: On iOS, tap Album or long-press image to save to Photos.';
            tip.style.cssText = 'font-size:9.5px;color:#94a3b8;text-align:center;margin-top:5px;';
            previewBox.appendChild(tip);
          } else if (item.kind === 'file') {
            const isTextLike = /^text\/|json|xml|javascript|csv|markdown/i.test(item.mime_type || '') || /\.(txt|md|json|csv|js|ts|py|html|css|xml|log|yaml|yml)$/i.test(item.file_name || '');
            if (isTextLike && item.content) {
              let decoded = '';
              try { decoded = atob(item.content).slice(0, 8000); } catch (e) { decoded = '[Binary file]'; }
              const ta = document.createElement('textarea');
              ta.readOnly = true;
              ta.rows = 6;
              ta.value = decoded;
              ta.style.cssText = 'width:100%;box-sizing:border-box;background:#0f172a;color:#e2e8f0;border:1px solid rgba(148,163,184,0.25);border-radius:6px;padding:6px;font-family:monospace;font-size:10.5px;';
              previewBox.appendChild(ta);
            } else {
              const info = document.createElement('div');
              info.style.cssText = 'font-size:11px;color:#cbd5e1;line-height:1.45;';
              info.textContent = `${item.file_name || item.title || 'File'} · ${item.mime_type || 'application/octet-stream'} · ${fmtSize(item.size_bytes)}`;
              previewBox.appendChild(info);
            }
          } else {
            const ta = document.createElement('textarea');
            ta.readOnly = true;
            ta.rows = 6;
            ta.value = item.content || '';
            ta.style.cssText = 'width:100%;box-sizing:border-box;background:#0f172a;color:#e2e8f0;border:1px solid rgba(148,163,184,0.25);border-radius:6px;padding:6px;font-family:monospace;font-size:10.5px;';
            previewBox.appendChild(ta);
            const copyFull = document.createElement('button');
            copyFull.type = 'button';
            copyFull.textContent = 'Copy Text';
            copyFull.style.cssText = 'margin-top:6px;font-size:10px;padding:4px 10px;border-radius:6px;background:rgba(56,189,248,0.2);border:1px solid rgba(56,189,248,0.45);color:#38bdf8;cursor:pointer;';
            copyFull.onclick = () => {
              copyTextToClipboard(item.content || '').then(ok => setMsg(ok ? 'Copied!' : 'Select and copy above.', ok ? '#34d399' : '#fbbf24'));
            };
            previewBox.appendChild(copyFull);
          }
        };

        const renderList = async () => {
          if (!listEl) return;
          if (!m.isConfigured()) {
            while (listEl.firstChild) listEl.removeChild(listEl.firstChild);
            const p = document.createElement('p');
            p.style.cssText = 'font-size:11px;color:#94a3b8;margin:4px 0;';
            p.textContent = 'Configure your shared Sync Link in BESing Settings to send & receive drops.';
            listEl.appendChild(p);
            if (countBadge) countBadge.textContent = '0';
            return;
          }
          const res = await m.listTransfers();
          while (listEl.firstChild) listEl.removeChild(listEl.firstChild);
          if (!res || !res.ok) {
            const p = document.createElement('p');
            p.style.cssText = 'font-size:11px;color:#fca5a5;margin:4px 0;';
            p.textContent = (res && res.error) || 'Failed to load transfers.';
            listEl.appendChild(p);
            return;
          }
          const items = res.items || [];
          if (countBadge) countBadge.textContent = `${items.length} active`;
          if (items.length === 0) {
            const p = document.createElement('p');
            p.style.cssText = 'font-size:11px;color:#94a3b8;margin:4px 0;';
            p.textContent = 'No active drops. Send text, paste a screenshot (Ctrl+V), or upload a file above.';
            listEl.appendChild(p);
            return;
          }

          items.forEach(item => {
            const card = document.createElement('div');
            card.style.cssText = 'padding:7px 8px;border-radius:8px;background:rgba(30,41,59,0.55);border:1px solid rgba(148,163,184,0.16);display:flex;flex-direction:column;gap:4px;';

            const top = document.createElement('div');
            top.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;';
            const left = document.createElement('div');
            left.style.cssText = 'min-width:0;flex:1;';
            const titleEl = document.createElement('div');
            titleEl.textContent = item.title || item.file_name || 'Untitled';
            titleEl.style.cssText = 'font-size:11.5px;font-weight:700;color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
            const metaEl = document.createElement('div');
            metaEl.textContent = `${(item.kind || 'text').toUpperCase()} · ${fmtSize(item.size_bytes)} · ${item.sender_name || 'Device'} · ${fmtExpires(item.expires_at)}`;
            metaEl.style.cssText = 'font-size:9.5px;color:#94a3b8;';
            left.appendChild(titleEl);
            left.appendChild(metaEl);
            top.appendChild(left);
            card.appendChild(top);

            if (item.preview_text) {
              const prev = document.createElement('div');
              prev.textContent = item.preview_text;
              prev.style.cssText = 'font-size:10px;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:rgba(15,23,42,0.5);padding:3px 6px;border-radius:5px;';
              card.appendChild(prev);
            }

            const actions = document.createElement('div');
            actions.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap;margin-top:2px;';
            const mkBtn = (label, colorCss, handler) => {
              const b = document.createElement('button');
              b.type = 'button';
              b.textContent = label;
              b.style.cssText = `font-size:10px;padding:3px 8px;border-radius:6px;cursor:pointer;${colorCss}`;
              b.onclick = handler;
              return b;
            };

            // Consistent button order: Preview first, then Copy / Download (+ Album for images), Delete last.
            if (item.kind === 'text') {
              actions.appendChild(mkBtn('Preview', 'background:rgba(168,85,247,0.2);border:1px solid rgba(168,85,247,0.45);color:#c084fc;font-weight:600;', async () => {
                if (item.inline_text !== null && item.inline_text !== undefined) {
                  showPreview(Object.assign({}, item, { content: item.inline_text }));
                } else {
                  setMsg('Loading...');
                  const full = await m.fetchTransfer(item.id);
                  if (full && full.ok) { setMsg(''); showPreview(full.item); }
                  else setMsg((full && full.error) || 'Failed', '#fca5a5');
                }
              }));
              actions.appendChild(mkBtn('Copy', 'background:rgba(56,189,248,0.2);border:1px solid rgba(56,189,248,0.45);color:#38bdf8;font-weight:600;', async () => {
                if (item.inline_text !== null && item.inline_text !== undefined) {
                  copyTextToClipboard(item.inline_text).then(ok => setMsg(ok ? 'Copied!' : 'Tap Preview to copy.', ok ? '#34d399' : '#fbbf24'));
                } else {
                  setMsg('Loading...');
                  const full = await m.fetchTransfer(item.id);
                  if (full && full.ok) {
                    copyTextToClipboard(full.item.content || '').then(ok => setMsg(ok ? 'Copied!' : 'Tap Preview to copy.', ok ? '#34d399' : '#fbbf24'));
                  } else setMsg((full && full.error) || 'Failed', '#fca5a5');
                }
              }));
              actions.appendChild(mkBtn('Download', 'background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.45);color:#34d399;', async () => {
                if (item.inline_text !== null && item.inline_text !== undefined) {
                  m.triggerDownload(Object.assign({}, item, { content: item.inline_text }));
                  setMsg('Downloaded!', '#34d399');
                } else {
                  setMsg('Downloading...');
                  const full = await m.fetchTransfer(item.id);
                  if (full && full.ok) { m.triggerDownload(full.item); setMsg('Downloaded!', '#34d399'); }
                  else setMsg((full && full.error) || 'Failed', '#fca5a5');
                }
              }));
            } else if (item.kind === 'image') {
              actions.appendChild(mkBtn('Preview', 'background:rgba(168,85,247,0.2);border:1px solid rgba(168,85,247,0.45);color:#c084fc;font-weight:600;', async () => {
                setMsg('Loading image...');
                const full = await m.fetchTransfer(item.id);
                if (full && full.ok) { setMsg(''); showPreview(full.item); }
                else setMsg((full && full.error) || 'Failed', '#fca5a5');
              }));
              actions.appendChild(mkBtn('Download', 'background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.45);color:#34d399;', async () => {
                setMsg('Downloading...');
                const full = await m.fetchTransfer(item.id);
                if (full && full.ok) { m.triggerDownload(full.item); setMsg('Downloaded!', '#34d399'); }
                else setMsg((full && full.error) || 'Failed', '#fca5a5');
              }));
              actions.appendChild(mkBtn('Album', 'background:rgba(236,72,153,0.18);border:1px solid rgba(236,72,153,0.42);color:#f472b6;', async () => {
                setMsg('Preparing photo...');
                const full = await m.fetchTransfer(item.id);
                if (!full || !full.ok) { setMsg((full && full.error) || 'Failed', '#fca5a5'); return; }
                const s = await m.saveToAlbum(full.item);
                if (s && s.ok) {
                  setMsg(s.cancelled ? '' : 'Choose Save Image to add to Photos.', '#34d399');
                } else {
                  showPreview(full.item);
                  setMsg((s && s.error) || 'Long-press preview image to save to Photos.', '#fbbf24');
                }
              }));
            } else {
              actions.appendChild(mkBtn('Preview', 'background:rgba(168,85,247,0.2);border:1px solid rgba(168,85,247,0.45);color:#c084fc;font-weight:600;', async () => {
                setMsg('Loading file...');
                const full = await m.fetchTransfer(item.id);
                if (full && full.ok) { setMsg(''); showPreview(full.item); }
                else setMsg((full && full.error) || 'Failed', '#fca5a5');
              }));
              actions.appendChild(mkBtn('Download', 'background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.45);color:#34d399;font-weight:600;', async () => {
                setMsg('Downloading...');
                const full = await m.fetchTransfer(item.id);
                if (full && full.ok) { m.triggerDownload(full.item); setMsg('Downloaded!', '#34d399'); }
                else setMsg((full && full.error) || 'Failed', '#fca5a5');
              }));
            }

            actions.appendChild(mkBtn('Delete', 'background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.35);color:#fca5a5;margin-left:auto;', async () => {
              const d = await m.deleteTransfer(item.id);
              if (d && d.ok) { setMsg('Deleted.'); renderList(); }
              else setMsg((d && d.error) || 'Delete failed', '#fca5a5');
            }));

            card.appendChild(actions);
            listEl.appendChild(card);
          });
        };

        renderList();

        if (el('#btn-qtx-open-cloud')) {
          el('#btn-qtx-open-cloud').onclick = () => {
            this.currentView = 'settings';
            this.renderBody();
          };
        }
        if (el('#btn-qtx-refresh')) el('#btn-qtx-refresh').onclick = () => renderList();

        // Direct Ctrl+V clipboard image capture right inside the text box!
        if (textInput) {
          textInput.addEventListener('paste', async (ev) => {
            const items = ev.clipboardData && ev.clipboardData.items ? Array.from(ev.clipboardData.items) : [];
            const imgItem = items.find(i => i.type && i.type.startsWith('image/'));
            if (!imgItem) return;
            ev.preventDefault();
            const blob = imgItem.getAsFile();
            if (!blob) return;
            setMsg('Uploading pasted image...', '#38bdf8');
            const res = await m.sendBlob(blob, { title: (titleInput?.value || '').trim() });
            if (res && res.ok) {
              if (titleInput) titleInput.value = '';
              setMsg(`Uploaded image "${res.item.title}" (${fmtSize(res.item.size_bytes)}).`, '#34d399');
              renderList();
            } else {
              setMsg((res && res.error) || 'Image upload failed', '#fca5a5');
            }
          });
        }

        if (el('#btn-qtx-send-text')) {
          el('#btn-qtx-send-text').onclick = async () => {
            const txt = textInput ? textInput.value : '';
            const ttl = titleInput ? titleInput.value : '';
            setMsg('Sending text...', '#38bdf8');
            const res = await m.sendText(txt, ttl);
            if (res && res.ok) {
              if (textInput) textInput.value = '';
              if (titleInput) titleInput.value = '';
              setMsg(`Sent "${res.item.title}" (${fmtSize(res.item.size_bytes)}). Expires in 48h.`, '#34d399');
              renderList();
            } else {
              setMsg((res && res.error) || 'Send failed', '#fca5a5');
            }
          };
        }

        if (el('#btn-qtx-paste-img')) {
          el('#btn-qtx-paste-img').onclick = async () => {
            setMsg('Reading clipboard image...', '#c084fc');
            const clip = await m.readClipboardImage();
            if (!clip || !clip.ok) {
              setMsg((clip && clip.error) || 'No image on clipboard', '#fbbf24');
              return;
            }
            setMsg('Uploading clipboard image...', '#38bdf8');
            const res = await m.sendBlob(clip.blob, { title: (titleInput?.value || '').trim() });
            if (res && res.ok) {
              if (titleInput) titleInput.value = '';
              setMsg(`Uploaded "${res.item.title}" (${fmtSize(res.item.size_bytes)}).`, '#34d399');
              renderList();
            } else {
              setMsg((res && res.error) || 'Upload failed', '#fca5a5');
            }
          };
        }

        const photoInput = el('#qtx-input-photo');
        const bindFileUpload = (inp) => {
          if (!inp) return;
          inp.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this._suppressOutsideCloseUntil = Date.now() + 1200;
          });
          inp.onchange = async () => {
            const file = inp.files && inp.files[0];
            inp.value = '';
            if (!file) return;
            setMsg(`Uploading ${file.name}...`, '#38bdf8');
            const res = await m.sendBlob(file, { title: (titleInput?.value || '').trim(), fileName: file.name });
            if (res && res.ok) {
              if (titleInput) titleInput.value = '';
              setMsg(`Uploaded "${res.item.title}" (${fmtSize(res.item.size_bytes)}).`, '#34d399');
              renderList();
            } else {
              setMsg((res && res.error) || 'Upload failed', '#fca5a5');
            }
          };
        };
        bindFileUpload(photoInput);
        bindFileUpload(fileInput);
      } else if (m.id === 'prevent-redirect') {
        const bindChoice = (groupSelector, attr, key) => {
          const group = body.querySelector(groupSelector);
          if (!group) return;
          group.querySelectorAll('.besing-segmented-btn').forEach(btn => {
            btn.onclick = async () => {
              group.querySelectorAll('.besing-segmented-btn').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              await this.applyScriptConfig(m.id, { [key]: btn.getAttribute(attr) });
            };
          });
        };
        bindChoice('#group-pr-gate', 'data-gate', 'blockScripts');
        bindChoice('#group-pr-late', 'data-late', 'lateStart');

        // Saved in the module's own normalized form, so the field shows exactly what the gate uses.
        const inAllow = body.querySelector('#input-pr-allowlist');
        const btnAllow = body.querySelector('#btn-save-pr-allowlist');
        if (inAllow && btnAllow) {
          btnAllow.onclick = async () => {
            const hosts = typeof m._normalizeConfig === 'function'
              ? m._normalizeConfig({ scriptAllowlist: inAllow.value }).scriptAllowlist
              : [];
            inAllow.value = hosts.join(', ');
            await this.applyScriptConfig(m.id, { scriptAllowlist: inAllow.value });
            btnAllow.textContent = 'Saved!';
            setTimeout(() => { btnAllow.textContent = 'Save Allowed Hosts'; }, 1500);
          };
        }
      }
    }

    closeModal() {
      this._searchRevealed = false;
      if (this.outsideClickHandler) {
        document.removeEventListener('click', this.outsideClickHandler, true);
        document.removeEventListener('click', this.outsideClickHandler, false);
        this.outsideClickHandler = null;
      }
      if (this.menuWrapperEl) {
        this.menuWrapperEl.remove();
        this.menuWrapperEl = null;
      }
      if (this.storage.isCurrentBlocked()) {
        this.teardown();
      }
    }

    injectStyles(shadow) {
      const cssText = `
        :host { all: initial; position: fixed !important; top: 0 !important; left: 0 !important; width: var(--besing-host-w, 0px) !important; height: var(--besing-host-h, 0px) !important; transform: var(--besing-host-transform, none) !important; transform-origin: 0 0 !important; z-index: 2147483647 !important; pointer-events: none !important; overflow: visible !important; display: block !important; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color-scheme: dark; }
        *, *::before, *::after { box-sizing: border-box !important; margin: 0; padding: 0; }
        svg { display: block !important; overflow: visible !important; flex-shrink: 0 !important; }
        svg:not(:root) { overflow: visible !important; }
        .besing-trigger { position: fixed; width: 48px; height: 48px; border-radius: 50%; background: linear-gradient(135deg, #1e1b4b 0%, #0f172a 100%); border: 1.5px solid rgba(129, 140, 248, 0.45); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45), 0 0 18px rgba(99, 102, 241, 0.3); display: flex; align-items: center; justify-content: center; color: #c7d2fe; cursor: grab; user-select: none; touch-action: none; z-index: 2147483647; pointer-events: auto; transition: transform 0.28s cubic-bezier(0.175, 0.885, 0.32, 1.275), box-shadow 0.2s ease, border-color 0.2s ease, opacity 0.2s ease; }
        @media (hover: hover) { .besing-trigger:hover { transform: scale(1.1); border-color: rgba(165, 180, 252, 0.85); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55), 0 0 26px rgba(99, 102, 241, 0.55); } }
        .besing-trigger:active { cursor: grabbing; transform: scale(0.95); }
        .besing-trigger.folded-left { transform: translateX(-24px) !important; opacity: 0.88; }
        .besing-trigger.folded-right { transform: translateX(24px) !important; opacity: 0.88; }
        .besing-trigger.folded-top { transform: translateY(-24px) !important; opacity: 0.88; }
        .besing-trigger.folded-bottom { transform: translateY(24px) !important; opacity: 0.88; }
        .besing-trigger.folded-top.folded-left { transform: translate(-24px, -24px) !important; opacity: 0.88; }
        .besing-trigger.folded-top.folded-right { transform: translate(24px, -24px) !important; opacity: 0.88; }
        .besing-trigger.folded-bottom.folded-left { transform: translate(-24px, 24px) !important; opacity: 0.88; }
        .besing-trigger.folded-bottom.folded-right { transform: translate(24px, 24px) !important; opacity: 0.88; }
        @media (hover: hover) { .besing-trigger.folded-right:hover, .besing-trigger.folded-left:hover, .besing-trigger.folded-top:hover, .besing-trigger.folded-bottom:hover { transform: translate(0, 0) scale(1.08) !important; opacity: 1 !important; } }
        .besing-trigger.folded-right::before { content: ""; position: absolute; left: 2px; top: 14px; bottom: 14px; width: 3px; background: #38bdf8; border-radius: 2px; box-shadow: 0 0 8px #38bdf8; z-index: 3; }
        .besing-trigger.folded-left::after { content: ""; position: absolute; right: 2px; top: 14px; bottom: 14px; width: 3px; background: #38bdf8; border-radius: 2px; box-shadow: 0 0 8px #38bdf8; z-index: 3; }
        .besing-trigger.folded-top:not(.folded-right)::before, .besing-trigger.folded-top.folded-right::after { content: ""; position: absolute; bottom: 2px; left: 14px; right: 14px; height: 3px; background: #38bdf8; border-radius: 2px; box-shadow: 0 0 8px #38bdf8; z-index: 3; }
        .besing-trigger.folded-bottom:not(.folded-left)::after, .besing-trigger.folded-bottom.folded-left::before { content: ""; position: absolute; top: 2px; left: 14px; right: 14px; height: 3px; background: #38bdf8; border-radius: 2px; box-shadow: 0 0 8px #38bdf8; z-index: 3; }
        .besing-trigger.redirect-alert { border-color: #ef4444 !important; box-shadow: 0 0 20px rgba(239, 68, 68, 0.9), 0 0 35px rgba(239, 68, 68, 0.6) !important; }
        .besing-trigger.redirect-alert::before, .besing-trigger.redirect-alert::after { background: #ef4444 !important; box-shadow: 0 0 16px #ef4444, 0 0 26px #ef4444 !important; animation: besingBarBlink 0.8s cubic-bezier(0.4, 0, 0.2, 1) infinite !important; }
        @keyframes besingBarBlink { 0%, 100% { opacity: 1; transform: scale(1.15); } 50% { opacity: 0.15; transform: scale(0.85); } }
        .besing-trigger.besing-pulse-alert { border-color: #38bdf8 !important; box-shadow: 0 0 25px rgba(56, 189, 248, 1), 0 0 50px rgba(99, 102, 241, 0.8) !important; animation: besingPulsePop 0.6s cubic-bezier(0.16, 1, 0.3, 1) 3 !important; }
        @keyframes besingPulsePop { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.35); } }
        .besing-badge-count { position: absolute; top: -2px; right: -2px; background: linear-gradient(135deg, #06b6d4, #3b82f6); color: #fff; font-size: 10px; font-weight: 700; height: 18px; min-width: 18px; border-radius: 9px; display: flex; align-items: center; justify-content: center; padding: 0 4px; border: 2px solid #0f172a; box-shadow: 0 2px 6px rgba(0,0,0,0.4); }
        .besing-badge-working { position: absolute; bottom: -2px; right: -2px; background: linear-gradient(135deg, #10b981, #059669); color: #fff; font-size: 9.5px; font-weight: 700; height: 17px; min-width: 17px; border-radius: 9px; display: none; align-items: center; justify-content: center; padding: 0 4px; border: 2px solid #0f172a; box-shadow: 0 2px 6px rgba(16, 185, 129, 0.45); }
        .besing-pet-eye { transform-origin: center; animation: petBlink 4.5s infinite; }
        @media (hover: hover) { .besing-pet-face:hover .besing-pet-eye { animation: none; transform: scaleY(0.2) translateY(1px); } }
        @keyframes petBlink { 0%, 93%, 100% { transform: scaleY(1); } 96% { transform: scaleY(0.1); } }
        .besing-bubble-wrapper { position: fixed; z-index: 2147483647; pointer-events: auto; animation: besingBubblePop 0.22s cubic-bezier(0.16, 1, 0.3, 1); }
        .besing-bubble-arrow { position: absolute; width: 14px; height: 14px; background: #0d1322; border: 1px solid rgba(255, 255, 255, 0.14); transform: rotate(45deg); z-index: 2; }
        .besing-bubble-arrow.arrow-bottom { bottom: -7px; border-top: none; border-left: none; }
        .besing-bubble-arrow.arrow-top { top: -7px; border-bottom: none; border-right: none; }
        .besing-bubble-panel { width: 390px !important; min-width: min(360px, calc(var(--besing-vw, 100vw) - 28px)) !important; max-width: calc(var(--besing-vw, 100vw) - 28px) !important; min-height: min(380px, calc(var(--besing-vh, 100vh) - 90px)) !important; max-height: min(520px, calc(var(--besing-vh, 100vh) - 90px)) !important; background: linear-gradient(180deg, rgba(16, 23, 38, 0.98) 0%, rgba(9, 13, 22, 0.99) 100%) !important; backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px); border: 1px solid rgba(255, 255, 255, 0.13) !important; border-radius: 18px !important; box-shadow: 0 20px 50px -10px rgba(0, 0, 0, 0.75), 0 0 30px rgba(99, 102, 241, 0.16) !important; display: flex !important; flex-direction: column !important; overflow: hidden !important; color: #e2e8f0 !important; transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1); }
        .besing-bubble-panel.is-expanded { width: 540px !important; min-height: min(500px, calc(var(--besing-vh, 100vh) - 28px)) !important; max-height: calc(var(--besing-vh, 100vh) * 0.8) !important; }
        .besing-header { min-height: 54px !important; height: 54px !important; padding: 14px 18px !important; display: flex !important; align-items: center !important; justify-content: space-between !important; border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important; background: rgba(255, 255, 255, 0.02) !important; flex-shrink: 0 !important; }
        .besing-logo-group { display: flex !important; align-items: center !important; gap: 10px !important; flex-shrink: 0 !important; }
        .besing-logo-icon { width: 28px !important; height: 28px !important; min-width: 28px !important; min-height: 28px !important; border-radius: 8px !important; background: linear-gradient(135deg, #6366f1, #3b82f6) !important; display: flex !important; align-items: center !important; justify-content: center !important; color: #ffffff !important; box-shadow: 0 2px 8px rgba(99, 102, 241, 0.4) !important; flex-shrink: 0 !important; }
        .besing-title { font-size: 14px; font-weight: 700; color: #f8fafc; }
        .besing-tag { font-size: 10px; font-weight: 600; background: rgba(99, 102, 241, 0.18); color: #a5b4fc; padding: 2px 6px; border-radius: 6px; border: 1px solid rgba(99, 102, 241, 0.3); }
        .besing-header-actions { display: flex !important; align-items: center !important; gap: 6px !important; flex-shrink: 0 !important; }
        .besing-btn-icon { background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.08); color: #cbd5e1; width: 30px; height: 30px; border-radius: 8px; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: all 0.15s ease; }
        .besing-btn-icon:hover { background: rgba(255, 255, 255, 0.12); border-color: rgba(255, 255, 255, 0.2); color: #ffffff; transform: translateY(-1px); }
        .besing-btn-icon.active { background: rgba(99, 102, 241, 0.35); border-color: rgba(129, 140, 248, 0.5); color: #c7d2fe; }
        .besing-body { padding: 14px 18px !important; overflow-y: auto !important; flex: 1 1 auto !important; min-height: 280px !important; display: flex !important; flex-direction: column !important; gap: 12px !important; }
        .besing-search-wrap { position: relative; display: flex; align-items: center; max-height: 44px; opacity: 1; overflow: hidden; transition: max-height 0.18s ease, opacity 0.18s ease, margin 0.18s ease; }
        .besing-search-wrap.is-collapsed { max-height: 0 !important; opacity: 0 !important; margin: -6px 0 !important; pointer-events: none; }
        .besing-upload-label { position: relative; overflow: hidden; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
        .besing-upload-label input[type="file"] { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; font-size: 16px; cursor: pointer; }
        .besing-search-icon { position: absolute; left: 12px; color: #64748b; pointer-events: none; }
        .besing-search-input { width: 100%; background: rgba(15, 23, 42, 0.65); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 10px; padding: 8px 12px 8px 34px; color: #f1f5f9; font-size: 13px; outline: none; transition: border-color 0.2s, background 0.2s; }
        .besing-search-input:focus { border-color: #6366f1; background: rgba(15, 23, 42, 0.9); box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.25); }
        .besing-search-input::placeholder { color: #64748b; }
        .besing-ext-list { display: flex; flex-direction: column; gap: 8px; }
        .besing-ext-card { background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.07); border-radius: 12px; padding: 12px; display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; transition: all 0.2s ease; }
        .besing-ext-card:hover { background: rgba(255, 255, 255, 0.05); border-color: rgba(255, 255, 255, 0.13); transform: translateY(-1px); }
        .besing-ext-info-group { display: flex; gap: 10px; align-items: flex-start; flex: 1; }
        .besing-ext-icon { width: 32px; height: 32px; border-radius: 8px; background: rgba(99, 102, 241, 0.12); color: #818cf8; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid rgba(99, 102, 241, 0.2); }
        .besing-ext-meta { display: flex; flex-direction: column; gap: 2px; }
        .besing-ext-title-row { display: flex; align-items: center; gap: 6px; }
        .besing-ext-name { font-size: 13px; font-weight: 600; color: #f1f5f9; }
        .besing-ext-ver { font-size: 10px; color: #64748b; background: rgba(255, 255, 255, 0.06); padding: 1px 5px; border-radius: 4px; }
        .besing-ext-desc { font-size: 11px; color: #94a3b8; line-height: 1.35; }
        .besing-switch { position: relative; display: inline-block; width: 40px; height: 22px; flex-shrink: 0; cursor: pointer; }
        .besing-switch input { opacity: 0; width: 0; height: 0; }
        .besing-slider { position: absolute; cursor: pointer; inset: 0; background-color: #334155; transition: 0.25s cubic-bezier(0.16, 1, 0.3, 1); border-radius: 22px; }
        .besing-slider::before { position: absolute; content: ""; height: 16px; width: 16px; left: 3px; bottom: 3px; background-color: #ffffff; transition: 0.25s cubic-bezier(0.16, 1, 0.3, 1); border-radius: 50%; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.3); }
        .besing-switch input:checked + .besing-slider { background-color: #10b981; box-shadow: 0 0 10px rgba(16, 185, 129, 0.35); }
        .besing-switch input:checked + .besing-slider::before { transform: translateX(18px); }
        .besing-settings-section { display: flex; flex-direction: column; gap: 14px; }
        .besing-theme-picker { background: rgba(255, 255, 255, 0.02); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
        .besing-section-title { font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.5px; }
        .besing-theme-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
        .besing-theme-btn { background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 8px; padding: 8px 4px; display: flex; flex-direction: column; align-items: center; gap: 4px; color: #cbd5e1; font-size: 11px; cursor: pointer; transition: all 0.15s ease; }
        .besing-theme-btn:hover { background: rgba(255, 255, 255, 0.08); border-color: rgba(99, 102, 241, 0.4); }
        .besing-theme-btn.active { background: rgba(99, 102, 241, 0.2); border-color: #818cf8; color: #f8fafc; box-shadow: 0 0 10px rgba(99, 102, 241, 0.25); }
        .besing-rotator-toggle { position: relative; width: 62px; height: 24px; border-radius: 12px; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; padding: 0; outline: none; transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1); flex-shrink: 0; box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.4); }
        .besing-rotator-toggle:hover { filter: brightness(1.1); transform: scale(1.02); }
        .besing-rotator-toggle.mode-off { background-color: #334155; }
        .besing-rotator-toggle.mode-off .besing-rotator-knob { position: absolute; left: 3px; width: 18px; height: 18px; border-radius: 50%; background-color: #ffffff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35); transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1); }
        .besing-rotator-toggle.mode-off .besing-rotator-text { display: none; }
        .besing-rotator-toggle.mode-on { background-color: #10b981; box-shadow: 0 0 10px rgba(16, 185, 129, 0.35), inset 0 1px 2px rgba(0, 0, 0, 0.2); }
        .besing-rotator-toggle.mode-on .besing-rotator-knob { position: absolute; left: 3px; transform: translateX(38px); width: 18px; height: 18px; border-radius: 50%; background-color: #ffffff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35); transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1); }
        .besing-rotator-toggle.mode-on .besing-rotator-text { display: none; }
        .besing-rotator-toggle.mode-site { background: linear-gradient(135deg, #0284c7, #2563eb); box-shadow: 0 0 10px rgba(56, 189, 248, 0.35), inset 0 1px 2px rgba(0, 0, 0, 0.2); }
        .besing-rotator-toggle.mode-site .besing-rotator-knob { display: none; }
        .besing-rotator-toggle.mode-site .besing-rotator-text { display: block; color: #ffffff; font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; user-select: none; pointer-events: none; }
        .besing-site-card { background: rgba(56, 189, 248, 0.05); border: 1px solid rgba(56, 189, 248, 0.2); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
        .besing-site-card-header { display: flex; align-items: center; justify-content: space-between; }
        .besing-current-domain { font-size: 12px; font-weight: 600; color: #38bdf8; font-family: monospace; }
        .besing-site-rules-wrap { display: flex; flex-direction: column; gap: 8px; }
        .besing-site-rules-list { display: flex; flex-direction: column; gap: 8px; }
        .besing-site-group { flex-shrink: 0; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 10px; overflow: hidden; }
        .besing-site-group-header { padding: 8px 12px; background: rgba(255, 255, 255, 0.03); border-bottom: 1px solid rgba(255, 255, 255, 0.06); display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; user-select: none; transition: background 0.15s ease; }
        .besing-site-group-header:hover { background: rgba(255, 255, 255, 0.06); }
        .besing-site-chevron { transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1); color: #94a3b8; flex-shrink: 0; }
        .besing-site-group.collapsed .besing-site-chevron { transform: rotate(-90deg); }
        .besing-site-group.collapsed .besing-site-subrules { display: none; }
        .besing-site-group.collapsed .besing-site-group-header { border-bottom: none; }
        .besing-site-rule-count { font-size: 10px; color: #38bdf8; background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.25); padding: 1px 6px; border-radius: 999px; font-weight: 600; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        .besing-site-group-title { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11px; font-weight: 700; color: #f1f5f9; font-family: monospace; }
        .besing-site-host { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .besing-site-rule-count, .besing-btn-del-site { flex-shrink: 0; white-space: nowrap; }
        .besing-btn-del-site { background: transparent; border: 1px solid rgba(239, 68, 68, 0.3); color: #fca5a5; font-size: 10px; font-weight: 600; padding: 2px 7px; border-radius: 5px; cursor: pointer; transition: all 0.15s ease; }
        .besing-btn-del-site:hover { background: rgba(239, 68, 68, 0.2); border-color: #ef4444; }
        .besing-site-subrules { display: flex; flex-direction: column; padding: 4px 10px; }
        .besing-site-rule-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.04); }
        .besing-site-rule-row:last-child { border-bottom: none; }
        .besing-site-rule-info { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; min-width: 0; }
        .besing-site-rule-name { font-size: 11px; font-weight: 500; color: #e2e8f0; }
        .besing-site-rule-tag { font-size: 9px; font-weight: 600; padding: 1px 5px; border-radius: 4px; }
        .besing-site-rule-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
        .besing-switch-sm { width: 32px; height: 18px; }
        .besing-switch-sm .besing-slider::before { height: 12px; width: 12px; left: 3px; bottom: 3px; }
        .besing-switch-sm input:checked + .besing-slider::before { transform: translateX(14px); }
        .besing-rule-remove { background: transparent; border: none; color: #94a3b8; font-size: 12px; cursor: pointer; padding: 2px 5px; border-radius: 4px; transition: all 0.15s ease; }
        .besing-rule-remove:hover { background: rgba(239, 68, 68, 0.2); color: #ef4444; }
        .besing-blocklist-header { display: flex; align-items: center; justify-content: space-between; }
        .besing-blocklist-title { font-size: 11px; font-weight: 700; color: #cbd5e1; text-transform: uppercase; letter-spacing: 0.5px; }
        .besing-blocklist-count { font-size: 10px; color: #64748b; background: rgba(255, 255, 255, 0.05); padding: 2px 6px; border-radius: 10px; }
        .besing-empty-state { text-align: center; padding: 18px 10px; color: #64748b; font-size: 12px; background: rgba(255, 255, 255, 0.02); border-radius: 8px; border: 1px dashed rgba(255, 255, 255, 0.08); }
        .besing-update-card { background: rgba(167, 139, 250, 0.06); border: 1px solid rgba(167, 139, 250, 0.25); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
        .besing-update-header { display: flex; align-items: center; justify-content: space-between; }
        .besing-update-actions { display: flex; gap: 8px; }
        .besing-btn-sync { background: rgba(56, 189, 248, 0.12); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 6px; padding: 6px 10px; font-size: 11px; font-weight: 600; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 5px; transition: all 0.15s ease; }
        .besing-btn-sync:hover { background: rgba(56, 189, 248, 0.25); color: #e0f2fe; }
        .besing-update-msg { font-size: 10px; color: #cbd5e1; min-height: 14px; line-height: 1.35; }
        @keyframes besingBubblePop { 0% { opacity: 0; transform: scale(0.92) translateY(6px); } 100% { opacity: 1; transform: scale(1) translateY(0); } }
        .besing-section-heading { display: flex; align-items: center; justify-content: space-between; font-size: 10px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.6px; margin: 4px 0 2px 0; }
        .besing-pill-count { background: rgba(255, 255, 255, 0.08); color: #cbd5e1; font-size: 10px; padding: 2px 7px; border-radius: 10px; font-weight: 600; }
        .besing-cat-badge { font-size: 9px; font-weight: 600; padding: 1px 6px; border-radius: 6px; background: rgba(99, 102, 241, 0.15); color: #a5b4fc; margin-left: 4px; }
        .besing-ext-right { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; flex-shrink: 0; }
        .besing-ext-actions { display: flex; align-items: center; gap: 8px; }
        .besing-card-stat { font-size: 9.5px; font-weight: 600; color: #94a3b8; line-height: 1.15; letter-spacing: 0.1px; max-width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right; }
        .besing-card-stat.is-error { color: #fca5a5; }
        .besing-sort-group { display: inline-flex; align-items: center; background: rgba(15, 23, 42, 0.7); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 7px; padding: 2px; gap: 2px; }
        .besing-sort-btn { background: transparent; border: none; color: #94a3b8; font-size: 9.5px; font-weight: 600; padding: 2px 7px; border-radius: 5px; cursor: pointer; text-transform: none; letter-spacing: 0.1px; transition: all 0.15s ease; }
        .besing-sort-btn:hover { color: #e2e8f0; background: rgba(255, 255, 255, 0.06); }
        .besing-sort-btn.active { background: rgba(99, 102, 241, 0.35); color: #e0e7ff; font-weight: 700; }
        .besing-tool-pill { background: rgba(56, 189, 248, 0.14); border: 1px solid rgba(56, 189, 248, 0.35); color: #38bdf8; font-size: 10.5px; font-weight: 700; height: 24px; min-width: 62px; padding: 0 12px; border-radius: 12px; cursor: pointer; transition: all 0.15s ease; }
        .besing-tool-pill:hover { background: rgba(56, 189, 248, 0.25); color: #e0f2fe; transform: scale(1.02); }
        .besing-tool-badge { font-size: 10px; font-weight: 700; color: #38bdf8; background: rgba(56, 189, 248, 0.14); border: 1px solid rgba(56, 189, 248, 0.35); padding: 4px 10px; border-radius: 8px; white-space: nowrap; }
        .besing-btn-script-gear { background: transparent; border: none; color: #64748b; width: 28px; height: 28px; border-radius: 6px; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: all 0.15s ease; }
        .besing-btn-script-gear:hover { background: rgba(255, 255, 255, 0.08); color: #cbd5e1; transform: rotate(30deg); }
        .besing-secondary-header { display: flex; flex-direction: column; gap: 10px; padding-bottom: 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
        .besing-secondary-top-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 8px; width: 100%; }
        .besing-btn-back { display: inline-flex; align-items: center; gap: 6px; background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1); color: #cbd5e1; padding: 5px 10px; border-radius: 8px; font-size: 11px; font-weight: 600; cursor: pointer; transition: all 0.15s ease; }
        .besing-btn-back:hover { background: rgba(99, 102, 241, 0.2); border-color: #818cf8; color: #fff; }
        .besing-tri-toggle { display: inline-flex; align-items: center; background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 8px; padding: 2px; gap: 2px; }
        .besing-tri-btn { background: transparent; border: 1px solid transparent; color: #94a3b8; font-size: 10px; font-weight: 600; padding: 4px 8px; border-radius: 6px; cursor: pointer; transition: all 0.15s ease; white-space: nowrap; line-height: 1.2; }
        .besing-tri-btn:hover { color: #f1f5f9; background: rgba(255, 255, 255, 0.06); }
        .besing-tri-btn.active.active-off { background: rgba(100, 116, 139, 0.35); color: #f1f5f9; font-weight: 700; border-color: rgba(148, 163, 184, 0.3); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3); }
        .besing-tri-btn.active.active-site { background: rgba(56, 189, 248, 0.22); color: #38bdf8; border-color: rgba(56, 189, 248, 0.45); font-weight: 700; box-shadow: 0 0 10px rgba(56, 189, 248, 0.25); }
        .besing-tri-btn.active.active-site-off { background: rgba(245, 158, 11, 0.22); color: #fbbf24; border-color: rgba(245, 158, 11, 0.45); font-weight: 700; box-shadow: 0 0 10px rgba(245, 158, 11, 0.25); }
        .besing-tri-btn.active.active-on { background: rgba(16, 185, 129, 0.22); color: #34d399; border-color: rgba(16, 185, 129, 0.45); font-weight: 700; box-shadow: 0 0 10px rgba(16, 185, 129, 0.25); }
        .besing-secondary-title-group { display: flex; align-items: center; gap: 10px; width: 100%; }
        .besing-ext-icon.sm { width: 28px; height: 28px; border-radius: 8px; font-size: 12px; }
        .besing-secondary-meta { display: flex; flex-direction: column; gap: 2px; overflow: hidden; }
        .besing-secondary-title { font-size: 13px; font-weight: 700; color: #f8fafc; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
        .besing-config-scope { font-size: 11px; line-height: 1.4; padding: 8px 10px; border-radius: 8px; display: flex; align-items: flex-start; gap: 8px; }
        .besing-config-scope.site { background: rgba(56, 189, 248, 0.08); border: 1px solid rgba(56, 189, 248, 0.25); color: #7dd3fc; }
        .besing-config-scope.global { background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.25); color: #6ee7b7; }
        .besing-config-scope.off { background: rgba(255, 255, 255, 0.03); border: 1px dashed rgba(255, 255, 255, 0.1); color: #94a3b8; }
        .besing-config-section { background: rgba(255, 255, 255, 0.02); border: 1px solid rgba(255, 255, 255, 0.07); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
        .besing-section-header-row { display: flex; align-items: center; justify-content: space-between; }
        .besing-brightness-badge { font-size: 10px; font-weight: 700; background: rgba(99, 102, 241, 0.2); color: #a5b4fc; padding: 2px 7px; border-radius: 10px; border: 1px solid rgba(99, 102, 241, 0.3); }
        .besing-zoom-hero { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 14px 10px; background: rgba(15, 23, 42, 0.55); border-radius: 10px; border: 1px solid rgba(255, 255, 255, 0.06); }
        .besing-zoom-val { font-size: 32px; font-weight: 800; color: #38bdf8; letter-spacing: -0.5px; text-shadow: 0 0 16px rgba(56, 189, 248, 0.4); }
        .besing-zoom-desc { font-size: 10px; color: #64748b; }
        .besing-zoom-slider-row { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
        .besing-stepper-btn { width: 28px; height: 28px; border-radius: 8px; background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.1); color: #f1f5f9; font-size: 16px; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.15s ease; }
        .besing-stepper-btn:hover { background: rgba(99, 102, 241, 0.3); border-color: #818cf8; }
        .besing-slider-range { flex: 1; accent-color: #38bdf8; cursor: pointer; height: 6px; border-radius: 3px; }
        .besing-slider-range.brightness-range { accent-color: #a78bfa; }
        .besing-slider-range.ac-level-range { accent-color: #ef4444; }
        .besing-preset-row { display: flex; flex-wrap: wrap; gap: 6px; }
        .besing-zoom-pill { background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.08); color: #cbd5e1; font-size: 11px; font-weight: 600; padding: 4px 8px; border-radius: 6px; cursor: pointer; transition: all 0.15s ease; }
        .besing-zoom-pill:hover { background: rgba(255, 255, 255, 0.08); color: #fff; }
        .besing-zoom-pill.active { background: rgba(56, 189, 248, 0.2); border-color: #38bdf8; color: #38bdf8; box-shadow: 0 0 8px rgba(56, 189, 248, 0.3); }
        .besing-brightness-labels { display: flex; justify-content: space-between; font-size: 10px; color: #94a3b8; }
        .besing-range-ticks { display: flex; justify-content: space-between; font-size: 9px; color: #64748b; margin-top: -2px; }
        .besing-preset-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
        .besing-preset-card { background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 8px; padding: 6px; display: flex; align-items: center; gap: 6px; cursor: pointer; transition: all 0.15s ease; color: #cbd5e1; }
        .besing-preset-card:hover { background: rgba(255, 255, 255, 0.07); }
        .besing-preset-card.active { background: rgba(99, 102, 241, 0.18); border-color: #818cf8; color: #fff; }
        .besing-preset-swatch { width: 14px; height: 14px; border-radius: 4px; border: 1.5px solid rgba(255, 255, 255, 0.2); flex-shrink: 0; }
        .besing-preset-label { font-size: 10px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .besing-custom-color-row { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
        .besing-custom-color-label { font-size: 10px; color: #94a3b8; }
        .besing-input-sm { background: rgba(15, 23, 42, 0.65); border: 1px solid rgba(255, 255, 255, 0.1); color: #fff; border-radius: 6px; padding: 3px 6px; font-size: 11px; font-family: monospace; width: 65px; }
        .besing-btn-sub-action { background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.1); color: #94a3b8; font-size: 10px; font-weight: 600; padding: 4px 8px; border-radius: 6px; cursor: pointer; transition: all 0.15s ease; }
        .besing-btn-sub-action:hover { background: rgba(255, 255, 255, 0.09); color: #f1f5f9; }
        .besing-unlocked-banner { display: flex; align-items: center; gap: 10px; background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.25); border-radius: 10px; padding: 10px; }
        .besing-toggle-row-list { display: flex; flex-direction: column; gap: 8px; }
        .besing-toggle-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.04); }
        .besing-toggle-row:last-child { border-bottom: none; }
        .besing-toggle-title { font-size: 11px; font-weight: 600; color: #f1f5f9; }
        .besing-toggle-desc { font-size: 10px; color: #64748b; }
        .besing-copy-test-box { margin-top: 10px; background: rgba(15, 23, 42, 0.65); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 8px; padding: 8px; }
        .besing-test-text { background: rgba(255, 255, 255, 0.04); border-radius: 6px; padding: 6px 8px; font-size: 11px; color: #38bdf8; margin-bottom: 6px; }
        .besing-test-input { width: 100%; background: rgba(0, 0, 0, 0.35); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 6px; padding: 6px 8px; font-size: 11px; color: #f1f5f9; outline: none; }
        .besing-test-input:focus { border-color: #10b981; }
        .besing-site-override-pill { display: inline-flex; align-items: center; gap: 3px; font-size: 10px; font-weight: 600; color: #38bdf8; background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.25); padding: 1px 6px; border-radius: 9999px; cursor: pointer; transition: all 0.15s ease; }
        .besing-site-override-pill:hover { background: rgba(56, 189, 248, 0.22); border-color: #38bdf8; color: #fff; }
        .besing-rotator-toggle.mode-site-off { background: rgba(245, 158, 11, 0.15); border-color: rgba(245, 158, 11, 0.4); color: #fbbf24; }
        .besing-rotator-toggle.mode-site-off .besing-rotator-knob { left: 20px; background: #f59e0b; box-shadow: 0 0 6px rgba(245, 158, 11, 0.6); }
        .besing-rotator-toggle.mode-site-off:hover { border-color: #f59e0b; }
        .besing-config-scope.site-off { background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.25); color: #fcd34d; }
        .besing-tri-btn.active.active-site-off { background: rgba(245, 158, 11, 0.25); color: #fbbf24; border-color: rgba(245, 158, 11, 0.5); box-shadow: 0 0 8px rgba(245, 158, 11, 0.3); }
        .besing-override-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 8px; background: rgba(15, 23, 42, 0.45); border: 1px solid rgba(255, 255, 255, 0.06); border-radius: 8px; margin-bottom: 5px; }
        .besing-override-host-group { display: flex; align-items: center; gap: 6px; overflow: hidden; }
        .besing-override-host { font-size: 11px; font-weight: 600; color: #f1f5f9; font-family: monospace; }
        .besing-override-tag { font-size: 9px; font-weight: 700; padding: 2px 5px; border-radius: 4px; }
        .besing-override-tag.tag-site { background: rgba(56, 189, 248, 0.15); color: #38bdf8; }
        .besing-override-tag.tag-site-off { background: rgba(245, 158, 11, 0.15); color: #fbbf24; }
        .besing-override-actions { display: flex; align-items: center; gap: 6px; }
        .besing-select-sm { background: rgba(15, 23, 42, 0.65); border: 1px solid rgba(255, 255, 255, 0.1); color: #f1f5f9; border-radius: 6px; padding: 3px 6px; font-size: 10px; outline: none; }
        .besing-zapper-hero-section { background: linear-gradient(135deg, rgba(239, 68, 68, 0.12), rgba(15, 23, 42, 0.65)); border: 1px solid rgba(239, 68, 68, 0.35); border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
        .besing-btn-zapper-launch { display: flex; align-items: center; justify-content: center; gap: 8px; background: linear-gradient(135deg, #ef4444, #dc2626); border: none; border-radius: 8px; color: #fff; font-size: 12px; font-weight: 700; padding: 9px 16px; cursor: pointer; box-shadow: 0 4px 14px rgba(239, 68, 68, 0.35); transition: all 0.18s ease; }
        .besing-btn-zapper-launch:hover { background: linear-gradient(135deg, #f87171, #ef4444); transform: translateY(-1px); box-shadow: 0 6px 18px rgba(239, 68, 68, 0.45); }
        .besing-shortcut-badge { background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.15); color: #fca5a5; font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 6px; font-family: monospace; }
        .besing-zapped-list { display: flex; flex-direction: column; gap: 6px; max-height: 160px; overflow-y: auto; padding-right: 4px; }
        .besing-zapped-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: rgba(15, 23, 42, 0.7); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 6px; padding: 6px 8px; }
        .besing-zapped-selector { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; color: #fca5a5; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; }
        .besing-btn-restore-zapped { background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.3); color: #fca5a5; font-size: 11px; font-weight: 700; width: 22px; height: 22px; border-radius: 4px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.15s ease; flex-shrink: 0; }
        .besing-btn-restore-zapped:hover { background: #ef4444; color: #fff; }
        .besing-zapped-empty { font-size: 11px; color: #64748b; text-align: center; padding: 12px 6px; font-style: italic; }
        .besing-segmented-group { display: flex; gap: 4px; background: rgba(15, 23, 42, 0.6); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 8px; padding: 3px; }
        .besing-segmented-btn { flex: 1; padding: 6px 8px; border: none; border-radius: 6px; background: transparent; color: #94a3b8; font-size: 11px; font-weight: 600; cursor: pointer; transition: all 0.15s ease; text-align: center; }
        .besing-segmented-btn:hover { color: #f1f5f9; background: rgba(255, 255, 255, 0.04); }
        .besing-segmented-btn.active { background: linear-gradient(135deg, #0284c7, #0369a1); color: #fff; box-shadow: 0 2px 8px rgba(2, 132, 199, 0.35); }
        .besing-stepper-row { display: flex; align-items: center; gap: 6px; }
        .besing-stepper-val { font-size: 13px; font-weight: 700; color: #38bdf8; min-width: 22px; text-align: center; font-family: monospace; }

        /* Rest Reminder Chat Box */
        .besing-rest-chat-box { position: fixed; z-index: 2147483647; width: 270px; background: linear-gradient(145deg, rgba(15, 23, 42, 0.98) 0%, rgba(30, 27, 75, 0.98) 100%); border: 1.5px solid rgba(129, 140, 248, 0.5); border-radius: 16px; box-shadow: 0 16px 40px rgba(0, 0, 0, 0.65), 0 0 25px rgba(99, 102, 241, 0.35); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); padding: 14px 16px; color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; pointer-events: auto !important; animation: besingRestPop 0.28s cubic-bezier(0.175, 0.885, 0.32, 1.275); user-select: none; }
        @keyframes besingRestPop { 0% { opacity: 0; transform: scale(0.85) translateY(8px); } 100% { opacity: 1; transform: scale(1) translateY(0); } }
        .besing-rest-arrow { position: absolute; width: 12px; height: 12px; background: #121829; border: 1.5px solid rgba(129, 140, 248, 0.5); transform: rotate(45deg); z-index: -1; }
        .besing-rest-arrow.arrow-bottom { bottom: -7px; border-top: none; border-left: none; }
        .besing-rest-arrow.arrow-top { top: -7px; border-bottom: none; border-right: none; }
        .besing-rest-header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
        .besing-rest-avatar { font-size: 16px; display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; background: rgba(99, 102, 241, 0.2); border-radius: 50%; border: 1px solid rgba(129, 140, 248, 0.4); }
        .besing-rest-title { font-size: 13px; font-weight: 700; color: #c7d2fe; flex: 1; }
        .besing-rest-badge { font-size: 10px; font-weight: 700; color: #38bdf8; background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.3); padding: 1px 6px; border-radius: 8px; }
        .besing-rest-msg { font-size: 12px; color: #cbd5e1; line-height: 1.45; margin-bottom: 12px; }
        .besing-rest-msg strong { color: #38bdf8; font-weight: 700; }
        .besing-rest-actions { display: flex; align-items: center; gap: 8px; }
        .besing-rest-btn-repeat { flex: 1; background: linear-gradient(135deg, #0284c7, #2563eb); color: #ffffff; border: none; border-radius: 8px; padding: 8px 12px; font-size: 12px; font-weight: 700; cursor: pointer; box-shadow: 0 4px 12px rgba(37, 99, 235, 0.35); transition: transform 0.15s ease, box-shadow 0.15s ease, background 0.15s ease; display: flex; align-items: center; justify-content: center; gap: 6px; }
        .besing-rest-btn-repeat:hover { background: linear-gradient(135deg, #0369a1, #1d4ed8); transform: translateY(-1px); box-shadow: 0 6px 16px rgba(37, 99, 235, 0.45); }
        .besing-rest-btn-repeat:active { transform: scale(0.97); }
        .besing-rest-btn-off { background: rgba(239, 68, 68, 0.12); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.35); border-radius: 8px; padding: 8px 14px; font-size: 12px; font-weight: 600; cursor: pointer; transition: background 0.15s ease, border-color 0.15s ease, transform 0.15s ease; }
        .besing-rest-btn-off:hover { background: rgba(239, 68, 68, 0.22); border-color: rgba(239, 68, 68, 0.55); transform: translateY(-1px); }
        .besing-rest-btn-off:active { transform: scale(0.97); }
      `;
      // Constructed adoptedStyleSheets bypass strict style-src CSP on Safari (LinkedIn, Reddit, etc.).
      let appliedAdopted = false;
      try {
        if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in shadow) {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(cssText);
          shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];
          appliedAdopted = true;
        }
      } catch (e) {
        appliedAdopted = false;
      }
      if (!appliedAdopted) {
        const style = document.createElement('style');
        style.textContent = cssText;
        shadow.appendChild(style);
      }
    }
  }

  // Single-instance guard. A second copy can arrive from the same script running twice, a second
  // install (Stable + Packed, GitHub + Greasy Fork), or the extension alongside a userscript.
  // 1. Same JS world: an instance created for this document wins, mounted or not.
  const existingApp = (typeof window !== 'undefined' && window.__BESING_INSTANCE__) ||
                      (typeof unsafeWindow !== 'undefined' && unsafeWindow.__BESING_INSTANCE__);
  if (existingApp && !existingApp.disposed && existingApp.bootDocument === document) {
    console.warn('[BESing] An instance already owns this page. Skipping duplicate initialization.');
    BESBootLog.record('skipped', { ...describeEnvironment(), reason: 'same-world instance exists' });
    return;
  }
  // An instance left over from a previous document (WebKit can keep the global across reloads) is shut down fully.
  let disposedStale = false;
  if (existingApp && !existingApp.disposed && typeof existingApp.dispose === 'function') {
    try { existingApp.dispose(); } catch (e) {}
    disposedStale = true;
  }
  // 2. Other JS worlds: ask whether a live owner exists. Dispatch is synchronous, so two copies
  // starting at the same moment still run one after the other and only the first claims the page.
  let claimedElsewhere = false;
  try {
    claimedElsewhere = !document.dispatchEvent(new CustomEvent(CLAIM_EVENT, { cancelable: true }));
  } catch (e) {}
  if (claimedElsewhere) {
    console.warn('[BESing] Another BESing copy (different script or extension) already owns this page. Skipping.');
    BESBootLog.record('skipped', { ...describeEnvironment(), reason: 'another world claimed the page' });
    return;
  }

  const app = new BESManagerApp();
  document.addEventListener(CLAIM_EVENT, (e) => {
    if (!app.disposed) e.preventDefault();
  });
  app.isPacked = !BESUpdater.isStableLoader();
  try {
    window.__BESING_INSTANCE__ = app;
    if (typeof unsafeWindow !== 'undefined') unsafeWindow.__BESING_INSTANCE__ = app;
  } catch (e) {}
  BESBootLog.record('start', describeEnvironment());
  if (disposedStale) BESBootLog.event('disposed instance left from a previous document');

  // Blocked redirects, so a late load shows whether protection still caught something.
  let blockedLogged = 0;
  window.addEventListener('besing:redirect-blocked', (e) => {
    if (++blockedLogged > 10) return;
    try {
      const d = (e && e.detail) || {};
      let where = String(d.url || '');
      try { where = new URL(where, location.href).host || where; } catch (x) {}
      BESBootLog.event(`blocked ${d.reason || '?'}: ${where.slice(0, 60)}`);
    } catch (err) {}
  });

  const hostOf = (url) => {
    let where = String(url || '');
    try { where = new URL(where, location.href).host || where; } catch (x) {}
    return where.slice(0, 60);
  };

  // Script gate (strict mode): counted from every JS world, the first few logged by host.
  window.addEventListener('besing:scripts-gated', (e) => {
    BESBootLog.gated++;
    if (BESBootLog.gated > 5) return;
    try { BESBootLog.event(`gated script: ${hostOf(e && e.detail && e.detail.url)}`); } catch (err) {}
  });

  // Off-site navigations the browser would not let Prevent Redirect cancel.
  let missedLogged = 0;
  window.addEventListener('besing:redirect-missed', (e) => {
    if (++missedLogged > 5) return;
    try {
      const d = (e && e.detail) || {};
      BESBootLog.event(`MISSED ${d.reason || 'redirect'}: ${hostOf(d.url)}`);
    } catch (err) {}
  });

  // Strict late-start handling. A timer purge also cancels the boot log's pending write, and a page
  // rebuild replaces <html>, so the DOM observer and the widget are re-attached to the new page.
  window.addEventListener('besing:late-start-handled', (e) => {
    const d = (e && e.detail) || {};
    BESBootLog.rearm();
    BESBootLog.event(`late start (${d.ready || '?'}): ${d.action}, timers up to id ${d.timersUpTo}${d.rebuilt ? ', page rebuilt without scripts' : ''}`);
    if (d.rebuilt) app.onPageRebuilt();
  });

  // 1. Synchronously arm security shields at document-start before yielding to event loop
  app.initPreemptiveShields();

  // 2. Initialize storage and load remaining active modules with resilient fallback
  app.init().catch(err => {
    console.error('[BESing] Storage init error:', err);
    BESBootLog.error('init', err);
  }).finally(() => {
    app.ensureMounted('init-finally');
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      BESBootLog.event('DOMContentLoaded');
      app.ensureMounted('DOMContentLoaded');
    });
  } else {
    app.ensureMounted('already-' + document.readyState);
  }

  window.addEventListener('load', () => {
    BESBootLog.event('load');
    app.ensureMounted('load');
    BESBootLog.check('after load');
  });

  // Mobile iPad / WebKit tab suspension and bfcache lifecycle recovery
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) BESBootLog.event('pageshow from back/forward cache');
    app.ensureMounted('pageshow');
  });

  window.addEventListener('pagehide', (e) => {
    BESBootLog.event(e.persisted ? 'pagehide into back/forward cache' : 'pagehide');
    BESBootLog.persist();
  });

  document.addEventListener('visibilitychange', () => {
    BESBootLog.event(`visibility ${document.visibilityState}`);
    if (document.visibilityState === 'visible') {
      app.ensureMounted('visible');
    }
  });

  window.addEventListener('orientationchange', () => {
    setTimeout(() => {
      app.clampWidgetPosition();
      app.ensureMounted('orientation');
    }, 200);
  });

  // Emergency 3-finger tap on mobile/tablet to pull up icon if lost
  window.addEventListener('touchstart', (e) => {
    if (e.touches && e.touches.length === 3) {
      console.log('[BESing] 3-finger tap detected: pulling up widget icon');
      BESBootLog.event('3-finger pull-up');
      app.pullUpIcon();
    }
  }, { passive: true });

  setTimeout(() => {
    app.ensureMounted('failsafe-1s');
  }, 1000);

  // What the user should be seeing a few seconds in: catches a widget that mounted but is hidden,
  // detached or off-screen, and modules whose page hooks went missing.
  setTimeout(() => BESBootLog.check('check@3s'), 3000);
  setTimeout(() => BESBootLog.check('check@10s'), 10000);
})();
