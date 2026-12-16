import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  promoteExactMatch,
  parseYtmHistoryItems,
  barePlaylistId,
  findContinuationToken,
  trackTotal
} = require('../src/main/innertube-parsers.js');

test('promoteExactMatch promotes exact song hit and preserves non-song oldTop', () => {
  const artistTop = { kind: 'artist', id: 'UC123', title: 'DECO*27', top: true };
  const songExact = { kind: 'song', id: '4ZUPu4n_PYU', title: 'チェリーポップ', artistName: 'DECO*27' };
  const songOther = { kind: 'song', id: 'other123456', title: '別の曲', artistName: 'Other' };
  const data = {
    top: artistTop,
    groups: {
      songs: [songOther, songExact],
      videos: [],
      albums: [],
      artists: [],
      playlists: []
    }
  };

  promoteExactMatch('DECO*27 チェリーポップ', data);
  assert.equal(data.top.id, '4ZUPu4n_PYU');
  assert.equal(data.groups.artists[0].id, 'UC123');
  assert.deepEqual(data.groups.songs.map((i) => i.id), ['other123456']);
});

test('parseYtmHistoryItems reads fixedColumns duration and delete feedback token', () => {
  const raw = {
    contents: [{
      musicResponsiveListItemRenderer: {
        flexColumns: [
          {
            musicResponsiveListItemFlexColumnRenderer: {
              text: { runs: [{ text: 'Midnight Track', navigationEndpoint: { watchEndpoint: { videoId: 'vid12345678' } } }] }
            }
          },
          {
            musicResponsiveListItemFlexColumnRenderer: {
              text: { runs: [{ text: 'Singer', navigationEndpoint: { browseEndpoint: { browseId: 'UC0001' } } }] }
            }
          }
        ],
        fixedColumns: [
          {
            musicResponsiveListItemFixedColumnRenderer: {
              text: { runs: [{ text: '3:45' }] }
            }
          }
        ],
        menu: {
          menuRenderer: {
            items: [
              {
                menuServiceItemRenderer: {
                  icon: { iconType: 'DELETE' },
                  text: { runs: [{ text: '履歴から削除' }] },
                  serviceEndpoint: { feedbackEndpoint: { feedbackToken: 'tok-del-1' } }
                }
              }
            ]
          }
        }
      }
    }]
  };

  const items = parseYtmHistoryItems(raw);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, 'vid12345678');
  assert.equal(items[0].duration, '3:45');
  assert.equal(items[0].artistId, 'UC0001');
  assert.equal(items[0].deleteToken, 'tok-del-1');
});

test('barePlaylistId, findContinuationToken, and trackTotal handle edge cases', () => {
  assert.equal(barePlaylistId('VLPLxyz'), 'PLxyz');
  assert.equal(barePlaylistId('PLxyz'), 'PLxyz');

  assert.equal(
    findContinuationToken({ a: [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'cont-1' } } } }] }),
    'cont-1'
  );
  assert.equal(findContinuationToken({ a: [] }), '');

  assert.equal(trackTotal([{ duration: '3:30' }, { duration: '2:45' }]), '6:15');
  assert.equal(trackTotal([{ duration: '45:00' }, { duration: '20:05' }]), '1:05:05');
  assert.equal(trackTotal([]), '');
});
