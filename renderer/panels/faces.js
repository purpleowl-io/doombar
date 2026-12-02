import { Panel, h } from './base.js';

// A panel with other panels on its back (config faces.<panel>, e.g. system:
// ['weather']). A header tap flips to the next face (views.<panel>: 'normal' for
// the front, then each face's name), like audio <-> ACE. Each face is an ordinary
// panel subscribed to its own service; its body moves in here and the header shows
// whichever face is up: its title, status dot and "updated". Faces should not
// need header taps of their own (views) or the unread tint, which stay on the
// face's own, unmounted element.
export class FacesPanel extends Panel {
  // faces: [[name, Ctor], ...], the front first.
  constructor(name, config, faces) {
    super(name, config);
    this.faces = faces.map(([n, Ctor]) => {
      const panel = new Ctor(n, config);
      return { name: n, panel, el: h('div', { class: 'face' }, panel.body) };
    });
    this.body.replaceChildren(...this.faces.map((f) => f.el));
    const backs = this.faces.slice(1);
    for (const f of backs) this.el.classList.add(`panel-${f.name}`); // face styles scoped by panel class still apply
    this.enableViews({}, ['normal', ...backs.map((f) => f.name)]);
    this.viewPill.hidden = true;
    this.unsubscribers = backs.map((f) => window.dashboard.subscribe(f.name, (s) => {
      try { f.panel.receive(s); } catch (e) { console.error(f.name, e); f.panel.showError(e.message); }
      this.syncHead();
    }));
    this.applyFace();
  }

  get current() { return this.faces.find((f) => f.name === this.view) || this.faces[0]; }

  // app.js subscribes this panel to the front's service.
  receive(state) {
    this.state = state;
    this.faces[0].panel.receive(state);
    this.applyFace();
  }

  showNotice(text) { this.faces[0].panel.showNotice(text); }
  showError(text) { this.faces[0].panel.showError(text); }

  applyFace() {
    this.renderedView = this.view;
    this.el.dataset.view = this.view;
    const cur = this.current;
    for (const f of this.faces) f.el.hidden = f !== cur;
    this.syncHead();
  }

  syncHead() {
    const p = this.current.panel;
    this.title.textContent = p.title.textContent;
    this.dot.className = p.dot.className;
    this.updated.textContent = p.updated.textContent;
  }

  configChanged() {
    for (const f of this.faces) { f.panel.config = this.config; f.panel.configChanged(); }
    super.configChanged();
  }

  tick() {
    for (const f of this.faces) f.panel.tick();
    this.syncHead();
  }

  destroy() { for (const u of this.unsubscribers) u(); }
}
