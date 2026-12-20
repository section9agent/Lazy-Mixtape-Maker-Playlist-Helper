// Opening a list planned on the phone over a project on this computer: the planned list wins.
const test = require('node:test');
const assert = require('node:assert');
const PE = require('../shared/plannededit');

const proj = (tracks) => ({ tracks: tracks.map(([uid, songId, artist, title, filename]) => ({ source: 'lmm', uid, songId, artist, title, filename })) });
const lmm = (uid, songId, artist, title, filename) => ({ source: 'lmm', uid, songId, artist, title, filename });

test('the same project: songs taken out on the phone stay out, the order is the phone\'s', () => {
  const p = proj([['u1', 's1', 'A', 'One', 'a.mp3'], ['u2', 's2', 'B', 'Two', 'b.mp3'], ['u3', 's3', 'C', 'Three', 'c.mp3']]);
  const r = PE.layOver(p, [lmm('u3', 's3', 'C', 'Three', 'c.mp3'), lmm('u1', 's1', 'A', 'One', 'a.mp3')], ['u1', 'u2', 'u3']);
  assert.deepStrictEqual(r.list.map((x) => x.match.uid), ['u3', 'u1']);
  assert.deepStrictEqual(r.removed.map((t) => t.uid), ['u2']);
  assert.strictEqual(r.notInPlan.length, 0);
  assert.strictEqual(r.unmatched.length, 0);
  assert.strictEqual(r.looksDifferent, false);
});

test('an older or remade copy of the project (other ids): matched by song and name, nothing dropped or put back', () => {
  // The phone's list (cleaned up: "Two" removed, "Four" added in LMM before it went to the phone)
  const planned = [lmm('p1', 's1', 'A', 'One', 'a.mp3'), lmm('p3', 's3', 'C', 'Three', 'c.mp3'), lmm('p4', 's4', 'D', 'Four', 'd.mp3'), { source: 'device', filename: 'phone.mp3', title: 'Phone' }];
  // An old copy on the computer with different ids, still holding "Two" and lacking "Four"
  const p = proj([['x1', 'q1', 'A', 'One', 'a.mp3'], ['x2', 'q2', 'B', 'Two', 'b.mp3'], ['x3', 'q3', 'c', 'three', 'C.MP3']]);
  const r = PE.layOver(p, planned, ['p1', 'p2', 'p3', 'p4']);
  assert.deepStrictEqual(r.list.map((x) => x.match && x.match.uid), ['x1', 'x3', null, null]);
  assert.deepStrictEqual(r.unmatched.map((t) => t.title), ['Four']);
  assert.deepStrictEqual(r.notInPlan.map((t) => t.title), ['Two']);   // asked about, never put back by itself
  assert.strictEqual(r.byOther, 2);
  assert.strictEqual(r.looksDifferent, true);
});

test('two plays of the same song each find their own track', () => {
  const p = proj([['u1', 's1', 'A', 'One', 'a.mp3'], ['u2', 's1', 'A', 'One', 'a.mp3']]);
  const r = PE.layOver(p, [lmm('z1', 's1', 'A', 'One', 'a.mp3'), lmm('u1', 's1', 'A', 'One', 'a.mp3')], ['u1', 'u2']);
  assert.deepStrictEqual(r.list.map((x) => x.match.uid), ['u2', 'u1']);
});
