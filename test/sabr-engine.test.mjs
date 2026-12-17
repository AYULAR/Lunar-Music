import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isValidVideoId, selectBestAudioFormat, extractTrackMeta } = require('../src/main/sabr-engine.js');

test('isValidVideoId validates 11-char YouTube IDs', () => {
  assert.equal(isValidVideoId('dQw4w9WgXcQ'), true);
  assert.equal(isValidVideoId('a_B-1234567'), true);
  assert.equal(isValidVideoId('short'), false);
  assert.equal(isValidVideoId('bad!char123'), false);
  assert.equal(isValidVideoId(''), false);
});

test('selectBestAudioFormat prefers Opus 251, then 250/249, then AAC 140', () => {
  const formats = [
    { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"' },
    { itag: 250, mimeType: 'audio/webm; codecs="opus"' },
    { itag: 251, mimeType: 'audio/webm; codecs="opus"' }
  ];
  assert.equal(selectBestAudioFormat(formats).itag, 251);

  assert.equal(
    selectBestAudioFormat([
      { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"' },
      { itag: 249, mimeType: 'audio/webm; codecs="opus"' }
    ]).itag,
    249
  );

  assert.equal(
    selectBestAudioFormat([
      { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"' }
    ]).itag,
    140
  );

  assert.equal(selectBestAudioFormat([]), null);
});

test('extractTrackMeta pulls loudnessDb, duration, title, artist, and mimeType', () => {
  const info = {
    basic_info: { duration: 213, title: 'Song Title', author: 'Artist Name' },
    streaming_data: {
      adaptive_formats: [
        { itag: 251, loudness_db: -3.25 },
        { itag: 140, loudness_db: -4.1 }
      ]
    },
    player_config: { audio_config: { loudness_db: -5.0 } }
  };
  const chosen = { itag: 251, mimeType: 'audio/webm; codecs="opus"', approxDurationMs: 213000 };
  const meta = extractTrackMeta(info, chosen);
  assert.deepEqual(meta, {
    duration: 213,
    loudnessDb: -3.25,
    title: 'Song Title',
    artist: 'Artist Name',
    mimeType: 'audio/webm; codecs="opus"',
    itag: 251
  });
});
