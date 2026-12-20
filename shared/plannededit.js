// Lays a list planned elsewhere (on the phone, say) over a Lazy Mixtape Maker project as it is on this computer.
//
// The planned list is what you decided, so it wins:
//   - each planned project song is found in the project by its track id, or failing that by its song, its file
//     name, or its artist and title (the project file here can be an older copy, or a mix made again in Lazy
//     Mixtape Maker, where the ids differ);
//   - a planned song the project doesn't have is never dropped: it comes back in `unmatched`, so it can be added
//     from the pack it came in;
//   - songs in the project that aren't in the planned list are not put back. The ones the plan started with were
//     removed on purpose (`removed`); the others (`notInPlan`) may have been added on the computer later, so the
//     caller asks before putting them back.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HelperPlannedEdit = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const norm = (x) => String(x || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\.[a-z0-9]{2,4}$/, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
  const nameKey = (t) => (t.title ? `${norm(t.artist)}|${norm(t.title)}` : '');

  // project: { tracks: [{ uid, songId, filename, title, artist, ... }] }
  // planned: [{ source, uid?, songId?, filename?, title?, artist?, ... }] in the planned order
  // baseUids: the project's track ids when the plan was made
  function layOver(project, planned, baseUids) {
    const now = new Map(project.tracks.map((t) => [String(t.uid), t]));
    const used = new Set();
    const index = (fn) => {
      const m = new Map();
      for (const t of project.tracks) {
        const k = fn(t);
        if (!k) continue;
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(t);
      }
      return m;
    };
    const bySong = index((t) => t.songId && String(t.songId));
    const byFile = index((t) => t.filename && norm(t.filename));
    const byName = index(nameKey);
    const free = (list) => (list || []).find((x) => !used.has(String(x.uid)));

    const out = [];   // { plan, match, how } in planned order (match null: not in the project here)
    // ids first, so a song matched by name can't take a track another planned song has by id
    const firstPass = planned.map((t) => {
      if (t.source !== 'lmm') return null;
      const m = t.uid != null && now.get(String(t.uid));
      if (m && !used.has(String(m.uid))) {
        used.add(String(m.uid));
        return m;
      }
      return null;
    });
    let byId = 0;
    let byOther = 0;
    const unmatched = [];
    planned.forEach((t, i) => {
      if (t.source !== 'lmm') {
        out.push({ plan: t, match: null, how: 'new' });
        return;
      }
      let m = firstPass[i];
      let how = 'id';
      if (!m) {
        m = free(bySong.get(t.songId && String(t.songId))) || free(byFile.get(t.filename && norm(t.filename))) || free(byName.get(nameKey(t)));
        how = m ? 'name' : 'none';
        if (m) used.add(String(m.uid));
      }
      if (m) {
        if (how === 'id') byId++;
        else byOther++;
      } else unmatched.push(t);
      out.push({ plan: t, match: m || null, how });
    });
    const base = new Set((baseUids || []).map(String));
    const left = project.tracks.filter((t) => !used.has(String(t.uid)));
    const plannedLmm = planned.filter((t) => t.source === 'lmm').length;
    return {
      list: out,
      unmatched,
      removed: left.filter((t) => base.has(String(t.uid))),
      notInPlan: left.filter((t) => !base.has(String(t.uid))),
      byId,
      byOther,
      plannedLmm,
      // most of the planned project songs aren't in this file by id: likely an older copy or another project
      looksDifferent: plannedLmm > 0 && byId < plannedLmm * 0.5,
    };
  }

  return { layOver, norm };
}));
