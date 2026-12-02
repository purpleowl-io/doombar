'use strict';
// Weather from Open-Meteo (no key). The place is weather.latitude/longitude, else
// weather.location geocoded ("Phoenix" or "Springfield, Illinois"), else the
// city in display.timezone. Units 'auto' means °F/mph in the US, °C/km/h elsewhere.
// weather.also: more places ({ location | latitude+longitude, label }), each with
// the full forecast in the primary place's units; the panel shows them as rows
// that can be tapped to become the detailed one.
const { Service } = require('./base');

const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
const FAHRENHEIT_COUNTRIES = ['US', 'LR', 'MM', 'BS', 'BZ', 'KY', 'PW'];

// WMO weather interpretation codes (Open-Meteo `weather_code`).
const WMO = {
  0: ['Clear', '☀️', '🌙'], 1: ['Mostly clear', '🌤️', '🌙'], 2: ['Partly cloudy', '⛅', '☁️'], 3: ['Overcast', '☁️'],
  45: ['Fog', '🌫️'], 48: ['Freezing fog', '🌫️'],
  51: ['Light drizzle', '🌦️', '🌧️'], 53: ['Drizzle', '🌦️', '🌧️'], 55: ['Heavy drizzle', '🌧️'],
  56: ['Freezing drizzle', '🌧️'], 57: ['Freezing drizzle', '🌧️'],
  61: ['Light rain', '🌦️', '🌧️'], 63: ['Rain', '🌧️'], 65: ['Heavy rain', '🌧️'],
  66: ['Freezing rain', '🌧️'], 67: ['Freezing rain', '🌧️'],
  71: ['Light snow', '🌨️'], 73: ['Snow', '🌨️'], 75: ['Heavy snow', '❄️'], 77: ['Snow grains', '🌨️'],
  80: ['Showers', '🌦️', '🌧️'], 81: ['Showers', '🌧️'], 82: ['Violent showers', '🌧️'],
  85: ['Snow showers', '🌨️'], 86: ['Snow showers', '❄️'],
  95: ['Thunderstorm', '⛈️'], 96: ['Thunderstorm, hail', '⛈️'], 99: ['Thunderstorm, hail', '⛈️'],
};

function describe(code, isDay = true) {
  const [label, day, night] = WMO[code] || ['Unknown', '🌡️'];
  return { label, icon: isDay ? day : night || day };
}

// "Springfield, Illinois" -> search "Springfield", prefer a result whose region,
// country or country code matches "Illinois".
function pickPlace(results, hint) {
  if (!Array.isArray(results) || !results.length) return null;
  const want = String(hint || '').trim().toLowerCase();
  const match = want && results.find((r) => [r.admin1, r.country, r.country_code].some((v) => v && String(v).toLowerCase().startsWith(want)));
  return match || results[0];
}

function timezoneCity(tz) {
  const city = String(tz || '').split('/').pop();
  return city && city !== 'UTC' ? city.replace(/_/g, ' ') : '';
}

function useFahrenheit(units, countryCode) {
  if (units === 'fahrenheit' || units === 'imperial') return true;
  if (units === 'celsius' || units === 'metric') return false;
  const cc = countryCode || (Intl.DateTimeFormat().resolvedOptions().locale.split('-')[1] || '');
  return FAHRENHEIT_COUNTRIES.includes(cc.toUpperCase());
}

// Open-Meteo's column arrays -> rows the panel can draw. Times in ms.
function shape(json, place, fahrenheit) {
  const c = json.current || {};
  const hr = json.hourly || {};
  const dy = json.daily || {};
  const round = (v) => (v == null ? null : Math.round(v));
  return {
    place,
    units: fahrenheit ? '°F' : '°C',
    windUnit: fahrenheit ? 'mph' : 'km/h',
    timezone: json.timezone,
    current: {
      time: c.time * 1000,
      temp: round(c.temperature_2m),
      feels: round(c.apparent_temperature),
      humidity: round(c.relative_humidity_2m),
      wind: round(c.wind_speed_10m),
      windDir: round(c.wind_direction_10m),
      code: c.weather_code,
      isDay: c.is_day !== 0,
      ...describe(c.weather_code, c.is_day !== 0),
    },
    hourly: (hr.time || []).map((t, i) => ({
      time: t * 1000,
      temp: round(hr.temperature_2m[i]),
      pop: round(hr.precipitation_probability?.[i]) || 0,
      ...describe(hr.weather_code[i], hr.is_day?.[i] !== 0),
    })),
    daily: (dy.time || []).map((t, i) => ({
      time: t * 1000,
      hi: round(dy.temperature_2m_max[i]),
      lo: round(dy.temperature_2m_min[i]),
      pop: round(dy.precipitation_probability_max?.[i]) || 0,
      sunrise: dy.sunrise?.[i] * 1000 || null,
      sunset: dy.sunset?.[i] * 1000 || null,
      uv: dy.uv_index_max?.[i] ?? null,
      ...describe(dy.weather_code[i]),
    })),
  };
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${new URL(url).hostname}: HTTP ${res.status}`);
  return res.json();
}

// weather.also entries: a place name string or { location | latitude+longitude, label }.
function extraPlaces(also) {
  return (Array.isArray(also) ? also : [])
    .map((a) => (typeof a === 'string' ? { location: a } : a))
    .filter((a) => a && typeof a === 'object' && (String(a.location || '').trim() || (a.latitude != null && a.longitude != null)))
    .slice(0, 4);
}


class WeatherService extends Service {
  constructor(opts) {
    const cfg = (opts.config && opts.config.weather) || {};
    super('weather', { ...opts, pollMs: Math.max(5, Number(cfg.pollMinutes) || 15) * 60000 });
    this.cfg = cfg;
    this.places = new Map(); // place spec key -> resolved { name, region, latitude, longitude, countryCode }
  }

  async onStart() {
    this.poll(() => this.refresh(), this.pollMs);
  }

  // Hot reload: refetch at once if a place or the units changed.
  async onConfig() {
    if (this.running && this.wantedKey() !== this.lastKey) await this.refresh();
  }

  wantedKey() {
    const c = this.cfg;
    return JSON.stringify([c.latitude, c.longitude, c.location, c.units, c.also, this.config.display?.timezone]);
  }

  // spec: { location, latitude, longitude }; `fallback` is the name to geocode
  // when the spec has neither (the primary place uses the timezone's city).
  async resolvePlace(spec, fallback = '') {
    const lat = Number(spec.latitude); const lon = Number(spec.longitude);
    const coords = spec.latitude != null && spec.longitude != null && Number.isFinite(lat) && Number.isFinite(lon);
    const query = String(spec.location || '').trim() || fallback;
    const key = coords ? `${lat},${lon}` : query.toLowerCase();
    if (this.places.has(key)) return this.places.get(key);
    let place;
    if (coords) {
      place = { name: query || `${lat.toFixed(2)}, ${lon.toFixed(2)}`, region: '', latitude: lat, longitude: lon, countryCode: null };
    } else {
      if (!query) throw new Error('set weather.location in config.json');
      const [name, ...rest] = query.split(',');
      const json = await getJson(`${GEOCODE}?name=${encodeURIComponent(name.trim())}&count=10&language=en&format=json`);
      const r = pickPlace(json.results, rest.join(','));
      if (!r) throw new Error(`place not found: ${query}`);
      place = { name: r.name, region: r.admin1 || r.country || '', latitude: r.latitude, longitude: r.longitude, countryCode: r.country_code || null };
      this.log.info(`location: ${r.name}, ${place.region} (${r.latitude}, ${r.longitude})`);
    }
    this.places.set(key, place);
    return place;
  }

  async refresh() {
    const key = this.wantedKey();
    const place = await this.resolvePlace(this.cfg, timezoneCity(this.config.display?.timezone));
    const f = useFahrenheit(this.cfg.units, place.countryCode);
    // Every place gets the full forecast (any of them can be the detailed one on the panel).
    const forecast = async (p) => shape(await getJson(`${FORECAST}?${new URLSearchParams({
      latitude: p.latitude, longitude: p.longitude,
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,is_day',
      hourly: 'temperature_2m,precipitation_probability,weather_code,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max',
      temperature_unit: f ? 'fahrenheit' : 'celsius', wind_speed_unit: f ? 'mph' : 'kmh',
      timezone: 'auto', timeformat: 'unixtime', forecast_days: 7, forecast_hours: 24,
    })}`), { name: p.name, region: p.region }, f);
    // Extra places never fail the panel: a bad one becomes a row with its error.
    const [main, also] = await Promise.all([
      forecast(place),
      Promise.all(extraPlaces(this.cfg.also).map(async (spec) => {
        const name = spec.label || spec.location || 'place';
        try {
          return { ...(await forecast(await this.resolvePlace(spec))), name };
        } catch (e) {
          this.log.warn(`weather.also ${spec.location || `${spec.latitude},${spec.longitude}`}: ${e.message}`);
          return { name, error: e.message };
        }
      })),
    ]);
    this.lastKey = key;
    this.setState({ ...main, name: place.name, also });
  }
}

module.exports = { WeatherService, describe, pickPlace, timezoneCity, useFahrenheit, shape, extraPlaces };

if (require.main === module) {
  require('./standalone').runStandalone(WeatherService, { waitMs: 5000 });
}
