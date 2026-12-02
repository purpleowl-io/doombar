'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseVideo, parsePlaylist, embedUrl, seconds } = require('../main/zen-playlist');

test('zen: watch links lose radio/playlist parameters and keep the start time', () => {
  assert.deepEqual(parseVideo('https://www.youtube.com/watch?v=M8UdxpCgLys&list=RDM8UdxpCgLys&start_radio=1'), { id: 'M8UdxpCgLys', start: 0 });
  assert.deepEqual(parseVideo('https://www.youtube.com/watch?v=M8UdxpCgLys&t=16214s&pp=0gcJCUoMAYcqIYzv'), { id: 'M8UdxpCgLys', start: 16214 });
  assert.deepEqual(parseVideo('https://www.youtube.com/watch?v=0-LsW8Twpc0'), { id: '0-LsW8Twpc0', start: 0 });
});

test('zen: other link forms and bare ids', () => {
  assert.deepEqual(parseVideo('https://youtu.be/KrqUvB77mNM?t=1h2m3s'), { id: 'KrqUvB77mNM', start: 3723 });
  assert.deepEqual(parseVideo('youtube.com/embed/srOHzkuxTBs?start=90'), { id: 'srOHzkuxTBs', start: 90 });
  assert.deepEqual(parseVideo('https://m.youtube.com/live/zjhjKuGpeHc'), { id: 'zjhjKuGpeHc', start: 0 });
  assert.deepEqual(parseVideo(' f_Ptd18o2A4 '), { id: 'f_Ptd18o2A4', start: 0 });
});

test('zen: junk and other sites are rejected', () => {
  for (const bad of ['', null, 42, 'https://example.com/watch?v=M8UdxpCgLys', 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/playlist?list=PL123', 'javascript:alert(1)']) {
    assert.equal(parseVideo(bad), null, String(bad));
  }
});

test('zen: playlist keeps order, drops exact repeats, keeps a second bookmark', () => {
  const list = parsePlaylist([
    'https://www.youtube.com/watch?v=M8UdxpCgLys&list=RDM8UdxpCgLys&start_radio=1',
    'nonsense',
    'https://www.youtube.com/watch?v=KrqUvB77mNM',
    'https://youtu.be/KrqUvB77mNM',
    'https://www.youtube.com/watch?v=M8UdxpCgLys&t=16214s',
  ]);
  assert.deepEqual(list, [{ id: 'M8UdxpCgLys', start: 0 }, { id: 'KrqUvB77mNM', start: 0 }, { id: 'M8UdxpCgLys', start: 16214 }]);
  assert.deepEqual(parsePlaylist(undefined), []);
});

test('zen: times and player url', () => {
  assert.equal(seconds('2m'), 120);
  assert.equal(seconds('abc'), 0);
  assert.match(embedUrl({ id: 'M8UdxpCgLys', start: 16214 }), /^https:\/\/www\.youtube\.com\/embed\/M8UdxpCgLys\?.*autoplay=1.*start=16214/);
  assert.doesNotMatch(embedUrl({ id: 'M8UdxpCgLys', start: 0 }), /start=/);
});
