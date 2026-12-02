'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { describe, pickPlace, timezoneCity, useFahrenheit, shape, extraPlaces } = require('../services/weather');

test('weather: also takes names or objects, drops junk, caps at four', () => {
  assert.deepEqual(extraPlaces(['Tel Aviv', { latitude: 1, longitude: 2, label: 'X' }, { label: 'no place' }, '', null, 7]),
    [{ location: 'Tel Aviv' }, { latitude: 1, longitude: 2, label: 'X' }]);
  assert.deepEqual(extraPlaces(undefined), []);
  assert.equal(extraPlaces(['a', 'b', 'c', 'd', 'e']).length, 4);
});

test('weather: WMO codes, night icons only where the sky shows', () => {
  assert.deepEqual(describe(0, true), { label: 'Clear', icon: '☀️' });
  assert.deepEqual(describe(0, false), { label: 'Clear', icon: '🌙' });
  assert.equal(describe(63, false).icon, '🌧️');
  assert.equal(describe(1234).label, 'Unknown');
});

test('weather: place hint picks the matching region, else the first result', () => {
  const results = [
    { name: 'Springfield', admin1: 'Missouri', country: 'United States', country_code: 'US' },
    { name: 'Springfield', admin1: 'Illinois', country: 'United States', country_code: 'US' },
  ];
  assert.equal(pickPlace(results, ' illinois').admin1, 'Illinois');
  assert.equal(pickPlace(results, 'Narnia').admin1, 'Missouri');
  assert.equal(pickPlace(results, '').admin1, 'Missouri');
  assert.equal(pickPlace([], 'x'), null);
});

test('weather: timezone city fallback and units', () => {
  assert.equal(timezoneCity('America/Los_Angeles'), 'Los Angeles');
  assert.equal(timezoneCity('America/Argentina/Buenos_Aires'), 'Buenos Aires');
  assert.equal(timezoneCity('UTC'), '');
  assert.equal(timezoneCity(undefined), '');
  assert.equal(useFahrenheit('auto', 'US'), true);
  assert.equal(useFahrenheit('auto', 'DE'), false);
  assert.equal(useFahrenheit('celsius', 'US'), false);
  assert.equal(useFahrenheit('fahrenheit', 'DE'), true);
});

test('weather: shape turns Open-Meteo columns into rows in ms', () => {
  const d = shape({
    timezone: 'America/Phoenix',
    current: { time: 100, temperature_2m: 57.8, apparent_temperature: 54.4, relative_humidity_2m: 54, weather_code: 0, wind_speed_10m: 2.2, wind_direction_10m: 195, is_day: 0 },
    hourly: { time: [100, 3700], temperature_2m: [57.3, 62.6], precipitation_probability: [0, 35], weather_code: [0, 61], is_day: [0, 1] },
    daily: { time: [0], weather_code: [2], temperature_2m_max: [85.3], temperature_2m_min: [55.4], precipitation_probability_max: [null], sunrise: [50], sunset: [90], uv_index_max: [5.1] },
  }, { name: 'Phoenix', region: 'Arizona' }, true);
  assert.equal(d.units, '°F');
  assert.equal(d.windUnit, 'mph');
  assert.deepEqual([d.current.temp, d.current.feels, d.current.time, d.current.icon], [58, 54, 100000, '🌙']);
  assert.deepEqual(d.hourly.map((x) => [x.time, x.temp, x.pop, x.icon]), [[100000, 57, 0, '🌙'], [3700000, 63, 35, '🌦️']]);
  assert.deepEqual(d.daily[0], { time: 0, hi: 85, lo: 55, pop: 0, sunrise: 50000, sunset: 90000, uv: 5.1, label: 'Partly cloudy', icon: '⛅' });
});
