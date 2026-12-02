'use strict';
// Zen mode playlist: turns the YouTube links in config zen.videos into
// { id, start } entries and player URLs. Electron-free for tests.

const ID = /^[A-Za-z0-9_-]{11}$/;

// "16214s", "1h2m3s", "90" -> seconds.
function seconds(v) {
  const s = String(v || '').trim().toLowerCase();
  if (/^\d+s?$/.test(s)) return parseInt(s, 10);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
  if (!m || !s) return 0;
  return (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0);
}

// A watch / youtu.be / embed / shorts / live link, or a bare video id. Playlist
// and radio parameters (list, start_radio, pp) are dropped: Zen plays its own list.
function parseVideo(input) {
  const raw = String(input == null ? '' : input).trim();
  if (ID.test(raw)) return { id: raw, start: 0 };
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') id = u.searchParams.get('v');
    else if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) id = parts[1];
  }
  if (!id || !ID.test(id)) return null;
  return { id, start: seconds(u.searchParams.get('t') || u.searchParams.get('start')) };
}

// Valid entries in order. The same video twice is kept when the start differs
// (a long stream bookmarked at two places); exact repeats are dropped.
function parsePlaylist(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const v = parseVideo(item);
    if (v && !out.some((o) => o.id === v.id && o.start === v.start)) out.push(v);
  }
  return out;
}

function embedUrl(entry) {
  const q = new URLSearchParams({ autoplay: '1', rel: '0', iv_load_policy: '3', fs: '0', playsinline: '1' });
  if (entry.start > 0) q.set('start', String(entry.start));
  return `https://www.youtube.com/embed/${entry.id}?${q}`;
}

module.exports = { parseVideo, parsePlaylist, embedUrl, seconds };
