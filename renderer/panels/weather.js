import { Panel, h, timeShort } from './base.js';

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = (deg) => (deg == null ? '' : DIRS[Math.round(deg / 45) % 8]);

// Hourly temperature curve, scaled to the window's own min/max.
function tempCurve(hours, w = 240, ht = 48) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${ht}`); svg.setAttribute('preserveAspectRatio', 'none'); svg.classList.add('spark', 'wx-curve');
  if (hours.length < 2) return svg;
  const temps = hours.map((x) => x.temp);
  const lo = Math.min(...temps); const span = Math.max(1, Math.max(...temps) - lo);
  const step = w / (hours.length - 1);
  const pts = temps.map((t, i) => `${(i * step).toFixed(1)},${(ht - 4 - ((t - lo) / span) * (ht - 8)).toFixed(1)}`);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', `M${pts.join(' L')}`); path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'var(--amber)'); path.setAttribute('stroke-width', '2'); path.setAttribute('vector-effect', 'non-scaling-stroke');
  const area = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  area.setAttribute('d', `M0,${ht} L${pts.join(' L')} L${w},${ht} Z`); area.setAttribute('fill', 'var(--amber)'); area.setAttribute('opacity', '0.12');
  svg.append(area, path);
  return svg;
}

// Any place can be the detailed one: tap a row under the forecast to switch to
// it (temperatures stay in the main place's units). It snaps back to the main
// place weather.snapBackSeconds (120) after the last tap on the panel.
export class WeatherPanel extends Panel {
  constructor(name, config) {
    super(name, config, 'Weather');
    this.selected = 0; // index into [main, ...also]
    this.body.addEventListener('pointerdown', () => { if (this.selected) this.armSnapBack(); });
  }

  select(i) {
    this.selected = i;
    if (i) this.armSnapBack(); else clearTimeout(this.snapTimer);
    if (this.state?.data) this.render(this.state.data);
  }

  armSnapBack() {
    clearTimeout(this.snapTimer);
    const secs = Number(this.config?.weather?.snapBackSeconds) > 0 ? Number(this.config.weather.snapBackSeconds) : 120;
    this.snapTimer = setTimeout(() => this.select(0), secs * 1000);
  }

  render(d) {
    if (!d.current) { this.showNotice('Waiting for the forecast…'); return; }
    const places = [d, ...(d.also || [])];
    if (!places[this.selected] || places[this.selected].error) this.selected = 0;
    const f = places[this.selected];
    const tz = f.timezone || this.tz;
    const deg = (v) => (v == null ? '–' : `${v}°`);
    const c = f.current;
    const today = f.daily[0] || {};
    this.clocks = [];
    const clock = (zone, cls = 'c') => { const el = h('span', { class: cls }); this.clocks.push([el, zone]); return el; };

    const hero = h('div', { class: 'wx-hero' },
      h('span', { class: 'wx-icon', text: c.icon }),
      h('div', { class: 'wx-now' },
        h('div', { class: 'wx-temp', text: deg(c.temp) }),
        h('div', { class: 'wx-label', text: c.label }),
        this.selected ? h('div', { class: 'wx-local' }, h('b', { text: f.name }), ' · ', clock(tz, 'c')) : null));

    const sun = Date.now() < (today.sunrise || 0) ? `↑ ${timeShort(today.sunrise, tz)}` : Date.now() < (today.sunset || 0) ? `↓ ${timeShort(today.sunset, tz)}` : '';
    const facts = h('div', { class: 'wx-facts' },
      h('span', { text: `Feels ${deg(c.feels)}` }),
      h('span', { text: `H ${deg(today.hi)} L ${deg(today.lo)}` }),
      h('span', { text: `💧 ${c.humidity}%` }),
      h('span', { text: `💨 ${c.wind} ${f.windUnit} ${compass(c.windDir)}` }),
      sun && h('span', { text: `☀ ${sun}` }),
      today.uv != null && h('span', { text: `UV ${Math.round(today.uv)}` }));

    // Next 18 hours: the curve, with a label every 3 hours under it (the place's local times).
    const hours = f.hourly.slice(0, 19);
    const ticks = hours.filter((_, i) => i % 3 === 0).slice(0, 6);
    const hourly = h('div', { class: 'wx-hourly' },
      tempCurve(hours),
      h('div', { class: 'wx-ticks' }, ...ticks.map((x, i) => h('div', { class: 'wx-tick' },
        h('span', { class: 'k', text: i === 0 ? 'Now' : timeShort(x.time, tz).replace(':00', '') }),
        h('span', { class: 'i', text: x.icon }),
        h('span', { class: 't', text: deg(x.temp) }),
        x.pop >= 20 && h('span', { class: 'p', text: `${x.pop}%` })))));

    // Week: each day's range as a bar on the week's overall scale.
    const lo = Math.min(...f.daily.map((x) => x.lo)); const hi = Math.max(...f.daily.map((x) => x.hi));
    const pos = (v) => `${(((v - lo) / Math.max(1, hi - lo)) * 100).toFixed(1)}%`;
    const day = (x, i) => i === 0 ? 'Today' : new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(new Date(x.time));
    const week = h('div', { class: 'wx-week' }, ...f.daily.map((x, i) => h('div', { class: 'wx-day' },
      h('span', { class: 'd', text: day(x, i) }),
      h('span', { class: 'i', text: x.icon }),
      h('span', { class: 'p', text: x.pop >= 20 ? `${x.pop}%` : '' }),
      h('span', { class: 'lo', text: deg(x.lo) }),
      h('span', { class: 'range' },
        h('i', { style: { left: pos(x.lo), right: `calc(100% - ${pos(x.hi)})` } }),
        i === 0 && c.temp != null && h('b', { style: { left: pos(Math.min(hi, Math.max(lo, c.temp))) } })),
      h('span', { class: 'hi', text: deg(x.hi) }))));

    // The other places, one tappable row each, with local time (kept current by onTick).
    const others = places.map((x, i) => [x, i]).filter(([, i]) => i !== this.selected);
    const also = others.length ? h('div', { class: 'wx-also' }, ...others.map(([x, i]) => {
      if (x.error) return h('div', { class: 'wx-other err' }, h('span', { class: 'n', text: x.name }), h('span', { class: 'e', text: '⚠ unavailable' }));
      const t = x.daily[0] || {};
      return h('div', { class: 'wx-other', onClick: () => this.select(i) },
        h('span', { class: 'n', text: x.name }),
        h('span', { class: 'i', text: x.current.icon }),
        h('span', { class: 't', text: deg(x.current.temp) }),
        h('span', { class: 's' }, clock(x.timezone), h('span', { class: 'r', text: `H ${deg(t.hi)} L ${deg(t.lo)}` })));
    })) : null;
    this.onTick();

    const place = h('div', { class: 'wx-place', text: [f.place?.name, f.place?.region].filter(Boolean).join(', ') });
    this.body.replaceChildren(h('div', { class: 'wx' }, hero, facts, hourly, week, also, place));
  }

  onTick() {
    for (const [el, tz] of this.clocks || []) el.textContent = timeShort(Date.now(), tz);
  }
}
