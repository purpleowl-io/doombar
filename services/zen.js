'use strict';
// Zen mode: plays the YouTube videos in config zen.videos in a WebContentsView
// laid over the Zen panel (which takes the place of zen.replaces while zen.on).
// The view lives in its own persistent session (partition "persist:zen"); the
// signIn action opens a Google sign-in window on that session, so a YouTube
// Premium account plays without ads. One video is loaded at a time through the
// embed player and probed once a second, which is how the next one starts.
const { Service } = require('./base');
const { parsePlaylist, embedUrl } = require('../main/zen-playlist');

const PARTITION = 'persist:zen';
const EMBED = 'https://www.youtube.com/embed/';
// The embed player refuses requests without a Referer (Error 153) and ones naming
// youtube.com itself (152); any other origin will do. zen.referrer overrides it.
const REFERRER = 'http://localhost/';
const PROBE = `(() => {
  const v = document.querySelector('video');
  const e = document.querySelector('.ytp-error');
  const r = v ? v.getBoundingClientRect() : null;
  // The player's error screens come in several builds; with nothing loaded, go by the words.
  const text = (document.body.innerText || '').replace(/\\s+/g, ' ').trim();
  const words = (!v || v.readyState === 0) && /\\bError \\d+|unavailable|has been disabled|configuration error|not a bot/i.test(text) ? text.slice(0, 160) : '';
  return {
    title: document.title,
    has: !!v,
    t: v ? v.currentTime : 0,
    d: v && isFinite(v.duration) ? v.duration : 0,
    paused: v ? v.paused : true,
    ended: v ? v.ended : false,
    ad: !!document.querySelector('.ad-showing'),
    err: e ? (e.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 160) : words,
    box: r ? [Math.round(r.width), Math.round(r.height), innerWidth, innerHeight] : null,
  };
})()`;
// zen.fit "cover": the picture fills the strip-shaped panel, cropped top and bottom.
const COVER_CSS = '.html5-video-container { width: 100% !important; height: 100% !important; }'
  + ' video.html5-main-video { width: 100% !important; height: 100% !important; left: 0 !important; top: 0 !important; object-fit: cover !important; }';

class ZenService extends Service {
  constructor(opts) {
    super('zen', opts);
    this.cfg = this.config.zen || {};
    this.getWindow = opts.getWindow || (() => null);
    this.saveConfig = opts.saveConfig || (() => { throw new Error('config is read-only here'); });
    this.entries = parsePlaylist(this.cfg.videos);
    this.index = 0;
    this.view = null;
    this.rect = null;        // where the renderer's Zen panel wants the video (window DIPs)
    this.blanked = false;
    this.signedIn = false;
    this.confirmed = null;   // true: the session is zen.account; false: it is not; null: unknown
    this.signInWin = null;
    this.title = '';
    this.playing = false;
    this.problem = null;
    this.failures = 0;       // videos in a row that would not play
    this.actions = {
      toggle: () => this.setOn(!this.cfg.on),
      on: () => this.setOn(true),
      off: () => this.setOn(false),
      next: () => this.go(1),
      prev: () => this.go(-1),
      playPause: () => this.playPause(),
      forward: (p) => this.forward(p && p.seconds),
      setBounds: (p) => this.setBounds(p),
      blanked: (p) => { this.blanked = !!p.blanked; this.place(); return { ok: true }; },
      signIn: () => this.signIn(),
    };
  }

  async onStart() {
    this.publish();
    this.apply();
    this.poll(() => this.probe(), 1000);
    this.checkSignIn().catch((e) => this.log.warn('sign-in check failed:', e.message));
  }

  async onStop() {
    this.closeView();
    if (this.signInWin && !this.signInWin.isDestroyed()) this.signInWin.close();
  }

  // main/index.js has already pointed this.cfg at the new zen section.
  onConfig() {
    const current = this.entries[this.index];
    this.entries = parsePlaylist(this.cfg.videos);
    const at = current ? this.entries.findIndex((e) => e.id === current.id && e.start === current.start) : -1;
    const moved = at < 0;
    this.index = moved ? Math.min(this.index, Math.max(0, this.entries.length - 1)) : at;
    this.failures = 0;
    this.apply(moved);
    if (this.view) this.view.webContents.setAudioMuted(!!this.cfg.muted);
    this.publish();
  }

  setOn(on) {
    this.saveConfig({ zen: { on: !!on } }); // comes back through onConfig
    this.log.info(on ? 'zen on' : 'zen off');
    return { ok: true, on: !!on };
  }

  publish() {
    const next = {
      on: !!this.cfg.on,
      count: this.entries.length,
      index: this.index,
      title: this.title,
      playing: this.playing,
      signedIn: this.signedIn,
      account: this.cfg.account || '',
      accountConfirmed: this.confirmed,
      signingIn: !!this.signInWin,
      problem: this.problem,
    };
    if (JSON.stringify(next) === this.published) return;
    this.published = JSON.stringify(next);
    this.setState(next);
  }

  // --- session and sign-in -------------------------------------------------

  session() {
    if (this.ses) return this.ses;
    const { session, app } = require('electron');
    const ses = session.fromPartition(PARTITION);
    // Google refuses sign-in to user agents that name an embedded browser.
    ses.setUserAgent(app.userAgentFallback.replace(/\s(Electron|doombar)\/\S+/gi, ''));
    ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
    this.ses = ses;
    return ses;
  }

  // Signed in: YouTube's login cookies exist. Which account: Google's own list of
  // the session's accounts, then YouTube's account page.
  async checkSignIn() {
    const ses = this.session();
    const cookies = await ses.cookies.get({ url: 'https://www.youtube.com' });
    const signedIn = cookies.some((c) => c.name === 'LOGIN_INFO' || c.name === 'SAPISID');
    const account = String(this.cfg.account || '').trim().toLowerCase();
    let confirmed = null;
    if (signedIn && account) {
      for (const url of ['https://accounts.google.com/ListAccounts?gpsia=1&source=ChromiumBrowser&json=standard', 'https://www.youtube.com/account']) {
        try {
          const res = await ses.fetch(url, { signal: AbortSignal.timeout(15000) });
          const text = (await res.text()).toLowerCase();
          if (text.includes(account)) { confirmed = true; break; }
          if (res.ok && confirmed === null) confirmed = false;
        } catch (e) { this.log.warn('account check failed:', e.message); }
      }
    }
    if (signedIn !== this.signedIn || confirmed !== this.confirmed) {
      this.log.info(signedIn ? `signed in to YouTube${confirmed ? ` as ${account}` : confirmed === false ? `, but not as ${account}` : ''}` : 'not signed in to YouTube');
    }
    this.signedIn = signedIn;
    this.confirmed = confirmed;
    this.publish();
    return signedIn;
  }

  // A plain window on the primary display (keyboard and mouse live there, not on
  // the strip). Signed in as someone other than zen.account: start clean, so the
  // new sign-in becomes the session's only account.
  async signIn() {
    if (this.signInWin && !this.signInWin.isDestroyed()) { this.signInWin.focus(); return { ok: true }; }
    const { BrowserWindow, screen } = require('electron');
    const ses = this.session();
    if (this.signedIn && this.confirmed === false) {
      await ses.clearStorageData();
      this.log.info('cleared the zen session to switch accounts');
    }
    const area = screen.getPrimaryDisplay().workArea;
    const width = Math.min(560, area.width); const height = Math.min(780, area.height);
    const win = new BrowserWindow({
      x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height,
      title: 'Doombar Zen: sign in to YouTube', autoHideMenuBar: true,
      webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    this.signInWin = win;
    const account = String(this.cfg.account || '').trim();
    const q = new URLSearchParams({ service: 'youtube', continue: 'https://www.youtube.com/', hl: 'en' });
    if (account) { q.set('Email', account); q.set('login_hint', account); }
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Back on youtube.com with the login cookies: done.
    win.webContents.on('did-navigate', async (_e, url) => {
      let host = '';
      try { host = new URL(url).hostname; } catch { /* ignore */ }
      if (host !== 'www.youtube.com') return;
      if (await this.checkSignIn().catch(() => false)) setTimeout(() => { if (!win.isDestroyed()) win.close(); }, 1500);
    });
    win.on('closed', () => {
      this.signInWin = null;
      this.publish();
      // Replay as the signed-in account.
      this.checkSignIn().catch(() => false).then((ok) => { if (ok && this.view) this.load(); });
    });
    win.loadURL(`https://accounts.google.com/ServiceLogin?${q}`).catch((e) => this.log.warn('sign-in page failed:', e.message));
    this.publish();
    return { ok: true };
  }

  // --- the video view ------------------------------------------------------

  apply(reload = false) {
    const want = !!this.cfg.on && this.entries.length > 0;
    if (!want) { this.closeView(); this.title = ''; this.playing = false; this.problem = null; this.publish(); return; }
    if (!this.view) this.openView();
    else if (reload) this.load();
  }

  openView() {
    const win = this.getWindow();
    if (!win || win.isDestroyed()) return; // probe() retries
    const { WebContentsView } = require('electron');
    const view = new WebContentsView({
      webPreferences: {
        session: this.session(), sandbox: true, contextIsolation: true, nodeIntegration: false,
        autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false, spellcheck: false,
      },
    });
    view.setBackgroundColor('#000000');
    const wc = view.webContents;
    wc.setAudioMuted(!!this.cfg.muted);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    // The player's "Watch on YouTube" links would walk the strip off into the site.
    wc.on('will-navigate', (e, url) => { if (!String(url).startsWith(EMBED)) e.preventDefault(); });
    wc.on('did-finish-load', () => {
      if (this.cfg.fit !== 'contain') wc.insertCSS(COVER_CSS).catch(() => {});
    });
    wc.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3: aborted by our own next load
      this.log.warn(`player failed to load: ${desc} (${code})`);
      this.problem = `YouTube did not load: ${desc}`;
      this.publish();
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => { if (this.view === view) this.load(); }, 15000);
    });
    wc.on('render-process-gone', (_e, details) => {
      this.log.warn('player process gone:', details.reason);
      if (this.view === view && details.reason !== 'clean-exit') setTimeout(() => { if (this.view === view) this.load(); }, 2000);
    });
    win.contentView.addChildView(view);
    this.view = view;
    this.place();
    this.load();
  }

  closeView() {
    clearTimeout(this.retryTimer);
    const view = this.view;
    if (!view) return;
    this.view = null;
    const win = this.getWindow();
    try { if (win && !win.isDestroyed()) win.contentView.removeChildView(view); } catch { /* window already gone */ }
    try { if (!view.webContents.isDestroyed()) view.webContents.close(); } catch { /* already closed */ }
  }

  // Shown only where the Zen panel says, and never over the blank overlay. The
  // sound keeps playing while hidden.
  place() {
    const view = this.view;
    if (!view || view.webContents.isDestroyed()) return;
    const r = this.rect;
    const show = !!r && !this.blanked;
    if (show) view.setBounds(r);
    view.setVisible(show);
  }

  setBounds(p) {
    const n = (v) => Math.round(Number(v));
    const r = p && !p.hidden ? { x: n(p.x), y: n(p.y), width: n(p.width), height: n(p.height) } : null;
    const ok = r && Object.values(r).every(Number.isFinite) && r.width >= 40 && r.height >= 40 && r.x >= 0 && r.y >= 0 && r.width <= 10000 && r.height <= 10000;
    this.rect = ok ? r : null;
    this.place();
    return { ok: true };
  }

  load() {
    const view = this.view;
    const entry = this.entries[this.index];
    if (!view || !entry || view.webContents.isDestroyed()) return;
    clearTimeout(this.retryTimer);
    this.loadedAt = Date.now();
    this.nudged = false;
    this.errPolls = 0;
    this.endPolls = 0;
    this.title = '';
    this.playing = false;
    this.problem = null;
    this.log.info(`loading ${this.index + 1}/${this.entries.length}: ${entry.id}${entry.start ? ` at ${entry.start}s` : ''}`);
    view.webContents.loadURL(embedUrl(entry), { httpReferrer: { url: this.cfg.referrer || REFERRER, policy: 'strict-origin-when-cross-origin' } }).catch(() => { /* did-fail-load reports it */ });
    this.publish();
  }

  go(delta) {
    const n = this.entries.length;
    if (!n) return { error: 'no videos in zen.videos' };
    this.index = (((this.index + delta) % n) + n) % n;
    if (this.view) this.load(); else this.publish();
    return { ok: true, index: this.index };
  }

  async playPause() {
    if (!this.view) return { error: 'zen is off' };
    await this.view.webContents.executeJavaScript(
      "(() => { const v = document.querySelector('video'); if (!v) { document.querySelector('.ytp-large-play-button')?.click(); return; } if (v.paused) v.play(); else v.pause(); })()", true);
    return { ok: true };
  }

  // Skips ahead by zen.forwardSeconds (60); past the end, the probe starts the next video.
  async forward(seconds) {
    if (!this.view) return { error: 'zen is off' };
    const n = Math.max(1, Number(seconds) || Number(this.cfg.forwardSeconds) || 60);
    await this.view.webContents.executeJavaScript(
      `(() => { const v = document.querySelector('video'); if (v && isFinite(v.duration)) v.currentTime = Math.min(v.duration, v.currentTime + ${n}); })()`, true);
    return { ok: true, seconds: n };
  }

  // Once a second: title and play state for the panel header, the end of the
  // video (next one), and videos that will not play (skipped, until all have failed).
  async probe() {
    if (this.cfg.on && this.entries.length && !this.view) this.openView();
    const view = this.view;
    if (!view || this.probing || view.webContents.isDestroyed() || view.webContents.isLoading()) return;
    this.probing = true;
    let s = null;
    try { s = await view.webContents.executeJavaScript(PROBE, true); } catch { /* mid-navigation */ } finally { this.probing = false; }
    if (!s || this.view !== view) return;
    if (process.env.DOOMBAR_ZEN_DEBUG) this.log.info('probe', JSON.stringify(s));
    this.title = String(s.title || '').replace(/\s*-\s*YouTube$/i, '').trim();
    if (this.title === 'YouTube') this.title = '';
    this.playing = s.has && !s.paused;
    if (s.t > 2 && !s.ad) this.failures = 0;

    if (s.err) {
      if (++this.errPolls >= 3) return this.skip(s.err);
    } else {
      this.errPolls = Math.min(this.errPolls, 0);
      const ended = !s.ad && (s.ended || (s.d > 0 && s.t > 0 && s.paused && s.t >= s.d - 0.4));
      this.endPolls = ended ? this.endPolls + 1 : 0;
      if (this.endPolls >= 2) { this.go(1); return; }
      // Autoplay did not take: press play once.
      if (!this.nudged && Date.now() - this.loadedAt > 4000 && (!s.has || (s.paused && s.t < 0.5))) {
        this.nudged = true;
        this.playPause().catch(() => {});
      }
    }
    this.publish();
  }

  skip(reason) {
    this.failures++;
    this.log.warn(`video ${this.entries[this.index].id} will not play: ${reason}`);
    if (this.failures >= this.entries.length) {
      this.problem = `None of the videos would play. Last error: ${reason}`;
      this.errPolls = -3600; // look again in an hour rather than spinning through the list
      this.failures = 0;
      this.publish();
      return;
    }
    this.go(1);
  }
}

module.exports = { ZenService, PARTITION };
