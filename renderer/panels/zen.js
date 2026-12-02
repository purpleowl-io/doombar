// Zen panel: the column that stands in for config zen.replaces while zen.on.
// The video itself is not in this page: main (services/zen.js) lays a
// WebContentsView over the stage, so this panel only reports where the stage is
// and carries the header controls. What the stage shows is what is under the
// video: a loading line, or why nothing plays.
import { Panel, h } from './base.js';

export class ZenPanel extends Panel {
  constructor(name, config) {
    super(name, config, 'Zen');
    this.el.classList.add('zen');
    const act = (action) => (e) => {
      e.stopPropagation();
      if (this.el.closest('.grid.editing')) return;
      window.dashboard.action('zen', action).then((r) => { if (r && r.error) console.warn(`zen ${action}:`, r.error); });
    };
    this.track = h('span', { class: 'zen-track' });
    this.signBtn = h('button', { class: 'btn zen-sign', hidden: true, onClick: act('signIn') });
    this.playBtn = h('button', { class: 'btn ghost', 'aria-label': 'Play or pause', text: '▶', onClick: act('playPause') });
    this.title.after(this.track, this.signBtn,
      h('button', { class: 'btn ghost', 'aria-label': 'Previous video', text: '⏮', onClick: act('prev') }),
      this.playBtn,
      h('button', { class: 'btn ghost', 'aria-label': 'Next video', text: '⏭', onClick: act('next') }),
      h('button', { class: 'btn ghost', 'aria-label': 'Leave zen mode', text: '✕', onClick: act('off') }));
    this.note = h('div', { class: 'zen-note' });
    this.stage = h('div', { class: 'zen-stage' }, this.note);
    this.body.append(this.stage);
    this.covered = false;
    this.sent = '';
    this.observer = new ResizeObserver(() => this.report());
    this.observer.observe(this.stage);
  }

  hasContent() { return true; } // keep the stage through service errors

  // Tell main where the video goes; `covered` (layout editing) hides it so the
  // edit bar is not under it.
  report() {
    const r = this.stage.getBoundingClientRect();
    const rect = this.covered || !this.stage.isConnected || r.width < 40 || r.height < 40
      ? { hidden: true }
      : { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
    const key = JSON.stringify(rect);
    if (key === this.sent) return;
    this.sent = key;
    window.dashboard.action('zen', 'setBounds', rect);
  }

  setCovered(on) { this.covered = !!on; this.report(); }
  configChanged() { this.report(); }
  onTick() { this.report(); } // the panel can move without changing size

  render(d) {
    this.track.textContent = d.count ? `${d.index + 1}/${d.count}${d.title ? ` · ${d.title}` : ''}` : '';
    this.playBtn.textContent = d.playing ? '❚❚' : '▶';
    const wrong = d.signedIn && d.accountConfirmed === false;
    this.signBtn.hidden = !(d.count && (!d.signedIn || wrong));
    this.signBtn.textContent = d.signingIn ? 'Signing in…' : wrong ? 'Switch account' : 'Sign in';
    this.note.className = `zen-note${d.problem ? ' error' : ''}`;
    this.note.textContent = d.problem
      || (!d.count ? 'No videos yet. Add YouTube links to zen.videos in config.json.'
        : !d.signedIn ? `Not signed in to YouTube, so videos play with ads. Tap Sign in: a window opens on the main display${d.account ? ` for ${d.account}` : ''}.`
          : 'Loading…');
  }

  destroy() {
    this.observer.disconnect();
    window.dashboard.action('zen', 'setBounds', { hidden: true });
  }
}
