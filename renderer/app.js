// The screens, shared by the desktop app and the Android app. Everything outside this window goes through
// `window.helper` (desktop: main/preload.js, Android: platform-android.js).
(function () {
  'use strict';
  const H = window.helper;
  const N = window.HelperNames;
  const S = window.HelperSession;
  const $ = (id) => document.getElementById(id);
  const isDesktop = H.platform === 'desktop';
  const DONATE_URL = 'https://www.paypal.com/donate/?business=section9agent%40hotmail.com&no_recurring=0&item_name=Lazy+Mixtape+Maker&currency_code=USD';
  const GITHUB_URL = 'https://github.com/section9agent/Lazy-Mixtape-Maker-Playlist-Helper';

  const state = {
    name: '',
    created: '',
    tracks: [],
    status: {},          // track id -> { cls, text }
    settings: {},
    lastBuild: null,     // { dir, playlistFile }
    building: false,
    project: null,       // the Lazy Mixtape Maker project being edited: { file, name, hash, uids }
  };

  // ---------- small helpers ----------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function log(msg, kind) {
    const line = el('div', kind || '', msg);
    $('log').appendChild(line);
    while ($('log').childNodes.length > 200) $('log').firstChild.remove();
    $('log').scrollTop = $('log').scrollHeight;
  }

  async function guard(fn, busyBtn) {
    if (busyBtn) busyBtn.disabled = true;
    try {
      return await fn();
    } catch (e) {
      log(e.message || String(e), 'err');
      return undefined;
    } finally {
      if (busyBtn) busyBtn.disabled = false;
    }
  }

  function session() {
    return { name: state.name || 'Untitled mixtape', created: state.created, tracks: state.tracks, settings: {}, project: state.project };
  }

  function saveDraft() {
    try {
      localStorage.setItem('lmmh-draft', S.serialize(session()));
    } catch (e) {
      // a draft that can't be saved is not worth an error
    }
  }

  function loadDraft() {
    try {
      const txt = localStorage.getItem('lmmh-draft');
      if (txt) setSession(S.parse(txt), true).catch(() => setSession(S.create('', []), true));
    } catch (e) {
      // ignore a broken draft
    }
  }

  async function setSession(s, quiet) {
    if (s.project && isDesktop) return openPlannedEdit(s, quiet);
    state.name = s.name === 'Untitled mixtape' ? '' : s.name;
    state.created = s.created;
    state.tracks = s.tracks.map((t) => ({ ...t }));
    state.status = {};
    state.lastBuild = null;
    state.project = s.project || null;
    $('mixName').value = state.name;
    showProjectMode();
    renderTracks();
    if (!quiet) log(`Opened "${s.name}" with ${s.tracks.length} songs.`, 'good');
  }

  // ---------- editing a Lazy Mixtape Maker project ----------
  function projectTracks(p) {
    return p.tracks.map((t) => S.cleanTrack({ ...t, id: S.newId() }));
  }

  function enterProject(p, tracks) {
    state.project = { file: p.file, name: p.name, hash: p.hash, uids: p.uids || p.tracks.map((t) => t.uid) };
    state.name = p.name;
    state.created = new Date().toISOString();
    state.tracks = tracks || projectTracks(p);
    state.status = {};
    state.lastBuild = null;
    $('mixName').value = state.name;
    for (const id of ['btnShowFolder', 'btnOpenLmm', 'btnOpenProject']) $(id).classList.add('hidden');
    showProjectMode();
    renderTracks();
    saveDraft();
  }

  function leaveProject() {
    state.project = null;
    state.tracks = [];
    state.name = '';
    state.status = {};
    $('mixName').value = '';
    $('btnOpenProject').classList.add('hidden');
    showProjectMode();
    renderTracks();
    saveDraft();
  }

  function showProjectMode() {
    const p = state.project;
    $('projectBar').classList.toggle('hidden', !p);
    $('mixName').readOnly = !!p;
    $('mixName').title = p ? 'The name of the Lazy Mixtape Maker project (rename it in Lazy Mixtape Maker)' : '';
    $('btnBuild').textContent = p ? 'Save to project' : 'Build mixtape folder';
    if (isDesktop) document.querySelector('.outdir').classList.toggle('hidden', !!p);
    if (p) {
      const t = $('projectText');
      t.textContent = '';
      const b = el('b', '', p.name || p.file);
      t.append('Editing the Lazy Mixtape Maker project ', b,
        isDesktop ? '. Add, remove or drag songs, then press "Save to project".' : '. Change the songs, then press "Send to desktop" to save them into the project there.');
    }
  }

  // What saving would change, counted from the project's tracks and the list in the window.
  function projectChanges() {
    const before = state.project.uids;
    const keep = state.tracks.filter((t) => t.source === 'lmm').map((t) => t.uid);
    const kept = new Set(keep);
    const removed = before.filter((u) => !kept.has(u)).length;
    const added = state.tracks.length - keep.length;
    const moved = before.filter((u) => kept.has(u)).join('|') !== keep.join('|');
    const parts = [];
    if (added) parts.push(`${added} song${added === 1 ? '' : 's'} added`);
    if (removed) parts.push(`${removed} song${removed === 1 ? '' : 's'} removed`);
    if (moved) parts.push('order changed');
    return { added, removed, moved, text: parts.join(' · ') };
  }

  // A session saved on the phone (or earlier here) that edits a project: find the project on this computer,
  // then lay the planned list over what the project holds now.
  async function openPlannedEdit(s, quiet) {
    const base = s.project.file.split(/[\\/]/).pop();
    let p = null;
    if (/[\\/]/.test(s.project.file)) p = await H.openProject({ file: s.project.file }).catch(() => null);
    if (!p) {
      if (quiet) throw new Error('The project file was not found');
      log(`This session changes the Lazy Mixtape Maker project "${base}". Show the helper where it is on this computer.`);
      p = await H.openProject({ name: base });
      if (!p) return;
    }
    const now = new Map(p.tracks.map((t) => [t.uid, t]));
    const planned = new Set(s.project.uids);
    const tracks = [];
    let gone = 0;
    for (const t of s.tracks) {
      if (t.source !== 'lmm') tracks.push({ ...t });
      else if (now.has(t.uid)) tracks.push(S.cleanTrack({ ...now.get(t.uid), id: t.id }));
      else gone++;
    }
    const newer = p.tracks.filter((t) => !planned.has(t.uid));
    for (const t of newer) tracks.push(S.cleanTrack({ ...t, id: S.newId() }));
    enterProject(p, tracks);
    if (gone) log(`${gone} song${gone === 1 ? ' is' : 's are'} no longer in the project, so ${gone === 1 ? 'it was' : 'they were'} left out.`, 'err');
    if (newer.length) log(`${newer.length} song${newer.length === 1 ? ' was' : 's were'} added to the project after this session was made. ${newer.length === 1 ? 'It is' : 'They are'} at the end of the list.`);
    if (!quiet) log(`Opened the planned changes to "${p.name}". Check the list, then press "Save to project".`, 'good');
  }

  $('btnCloseProject').addEventListener('click', () => {
    if (projectChanges().text && !confirm('Close the project without saving your changes?')) return;
    leaveProject();
  });

  function askToSave(changes) {
    return new Promise((resolve) => {
      const d = $('projectDlg');
      $('projectChanges').textContent = changes.text;
      const f = state.project.file.split(/[\\/]/).pop().replace(/\.lmm$/i, '');
      $('projectBackup').textContent = `${f}.backup-<date>.lmm`;
      d.returnValue = '';
      d.addEventListener('close', () => resolve(d.returnValue === 'save'), { once: true });
      d.showModal();
    });
  }

  async function saveToProject() {
    const changes = projectChanges();
    if (!changes.text) {
      log('Nothing has changed yet.');
      return;
    }
    if (state.tracks.length < 2) throw new Error('A mix needs at least two songs');
    if (state.tracks.some((t) => t.source === 'device')) throw new Error('Some phone songs haven\'t been found on this computer yet. Use "Find phone songs" first, or remove them.');
    if (!(await askToSave(changes))) return;
    setBuilding(true);
    log(`Saving to "${state.project.name}": ${changes.text}…`);
    try {
      const res = await H.saveProject({ file: state.project.file, hash: state.project.hash, items: state.tracks });
      if (!res.backup) {
        log('Nothing has changed yet.');
        return;
      }
      enterProject({ ...res.project, file: state.project.file, hash: res.hash });
      $('btnOpenProject').classList.remove('hidden');
      log(`Saved. The project now has ${res.project.tracks.length} songs. The old version is in ${res.backup.split(/[\\/]/).pop()}.`, 'good');
    } finally {
      setBuilding(false);
    }
  }

  if (isDesktop) {
    $('btnOpenProject').addEventListener('click', (e) => guard(async () => {
      await H.openProjectInLmm(state.project.file);
      log('Opening the project in Lazy Mixtape Maker.', 'good');
    }, e.currentTarget));
  }

  // ---------- adding songs ----------
  function key(t) {
    if (t.source === 'lmm') return `lmm|${t.uid}`;
    return `${t.source}|${t.videoId || t.url || t.path || (t.artist + t.title + t.filename)}`;
  }

  function addTracks(list) {
    const have = new Set(state.tracks.map(key));
    let added = 0;
    for (const t of list) {
      if (have.has(key(t))) continue;
      const clean = S.cleanTrack({ ...t, id: S.newId() });
      state.tracks.push(clean);
      have.add(key(clean));
      added++;
    }
    if (added) {
      renderTracks();
      saveDraft();
    }
    const skipped = list.length - added;
    if (list.length > 1 || skipped) log(`Added ${added} song${added === 1 ? '' : 's'}${skipped ? `, ${skipped} already on the list` : ''}.`);
    return added;
  }

  // ---------- YouTube Music ----------
  function renderResults(list) {
    const box = $('results');
    box.textContent = '';
    if (!list.length) {
      box.appendChild(el('p', 'hint', 'Nothing found. Try other words.'));
      return;
    }
    const have = new Set(state.tracks.map(key));
    for (const t of list) {
      const row = el('div', 'result');
      const img = el('img');
      img.alt = '';
      img.loading = 'lazy';
      if (/^https:\/\//.test(t.thumbnail)) img.src = t.thumbnail;
      const txt = el('div', 'info');
      txt.append(el('div', 'title', t.title || '(no title)'), el('div', 'sub', [N.cleanArtist(t.artist), t.album, t.kind === 'video' ? 'music video' : ''].filter(Boolean).join(' · ')));
      const add = el('button', 'add', have.has(key(t)) ? '✓' : '+');
      add.title = 'Add to the mixtape';
      if (have.has(key(t))) add.classList.add('added');
      add.addEventListener('click', () => {
        if (addTracks([t])) {
          add.textContent = '✓';
          add.classList.add('added');
        }
      });
      row.append(img, txt, el('span', 'dur', t.duration ? N.fmtTime(t.duration) : ''), playButton(t), add);
      box.appendChild(row);
    }
  }

  $('searchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('searchBox').value.trim();
    if (!q) return;
    const btn = e.submitter || $('searchForm').querySelector('button');
    $('results').textContent = '';
    $('results').appendChild(el('p', 'hint', 'Searching…'));
    guard(async () => renderResults(await H.search(q)), btn).then((r) => {
      if (r === undefined && !$('results').querySelector('.result')) {
        $('results').textContent = '';
        $('results').appendChild(el('p', 'hint', 'The search didn\'t work. If it keeps failing, open Settings and update the YouTube downloader.'));
      }
    });
  });

  $('linkForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = $('linkBox').value.trim();
    if (!url) return;
    const btn = e.submitter || $('linkForm').querySelector('button');
    guard(async () => {
      log('Reading the link…');
      const r = await H.resolve(url, (m, k) => log(m, k));
      const list = Array.isArray(r) ? r : (r && r.tracks) || [];
      ((r && r.notes) || []).forEach((n) => log(n));
      if (!list.length) throw new Error('No songs found at that link');
      addTracks(list);
      $('linkBox').value = '';
    }, btn);
  });

  // ---------- my files ----------
  $('btnAddFiles').addEventListener('click', (e) => guard(async () => addTracks(await H.pickFiles()), e.currentTarget));
  $('btnAddFolder').addEventListener('click', (e) => guard(async () => {
    log('Reading the folder…');
    addTracks(await H.pickFolder());
  }, e.currentTarget));

  const dz = $('dropZone');
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove('over')));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    if (!H.fromDropped) return;
    guard(async () => addTracks(await H.fromDropped(e.dataTransfer.files)));
  });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => e.preventDefault());

  // ---------- previews ----------
  // One small player under the tracklist. Desktop: your files play where they are, YouTube songs are fetched
  // as a small temporary copy. Phone: phone songs play from the phone, YouTube songs in YouTube's own player.
  const player = { token: 0, url: '' };

  function stopPreview() {
    player.token++;
    const box = $('playerMedia');
    box.querySelectorAll('video').forEach((v) => {
      v.pause();
      v.removeAttribute('src');
      v.load();
    });
    box.textContent = '';
    if (player.url && player.url.startsWith('blob:')) URL.revokeObjectURL(player.url);
    player.url = '';
    $('player').classList.add('hidden');
    document.querySelectorAll('button.play.on').forEach((b) => b.classList.remove('on'));
  }

  function playButton(t) {
    const b = el('button', 'play', '▶');
    b.title = 'Hear a preview';
    b.addEventListener('click', () => preview(t, b));
    return b;
  }

  async function preview(t, btn) {
    stopPreview();
    const tok = player.token;
    if (btn) btn.classList.add('on');
    $('player').classList.remove('hidden');
    $('playerTitle').textContent = N.displayName(t);
    $('playerOpen').classList.toggle('hidden', !(t.source === 'youtube' && t.url));
    $('playerOpen').onclick = () => H.openUrl(t.url);
    const note = $('playerNote');
    note.textContent = t.source === 'youtube' && isDesktop ? 'Fetching a short-lived copy from YouTube…' : 'Loading…';
    let m;
    try {
      m = await H.preview(t, state.project && state.project.file);
    } catch (e) {
      if (tok === player.token) note.textContent = e.message || String(e);
      return;
    }
    if (tok !== player.token) return;
    note.textContent = '';
    const box = $('playerMedia');
    if (m.embed) {
      const f = document.createElement('iframe');
      f.src = m.embed;
      f.allow = 'autoplay; encrypted-media; picture-in-picture';
      f.referrerPolicy = 'strict-origin-when-cross-origin';
      f.className = 'player-frame';
      box.appendChild(f);
      note.textContent = 'Playing in YouTube\'s own player. If it says the video can\'t be played here, use the YouTube Music button.';
      return;
    }
    player.url = m.url;
    const v = document.createElement('video');
    v.controls = true;
    v.autoplay = true;
    v.playsInline = true;
    v.className = 'player-video audio-only';
    v.addEventListener('loadedmetadata', () => v.classList.toggle('audio-only', !v.videoWidth));
    v.addEventListener('error', async () => {
      if (tok !== player.token) return;
      if (m.canConvert && !m.converted && H.preview) {
        note.textContent = 'This file type doesn\'t play here as it is; making a quick MP3 copy to listen to…';
        try {
          const c = await H.preview({ ...t, convert: true }, state.project && state.project.file);
          if (tok !== player.token) return;
          m = { ...c, converted: true };
          player.url = c.url;
          v.src = c.url;
          note.textContent = '';
        } catch (e) {
          if (tok === player.token) note.textContent = e.message || String(e);
        }
      } else note.textContent = 'This file can\'t be played here, but Lazy Mixtape Maker can still use it.';
    });
    v.src = m.url;
    box.appendChild(v);
  }

  $('playerClose').addEventListener('click', stopPreview);

  // ---------- tracklist ----------
  let dragFrom = -1;

  function renderTracks() {
    const ol = $('tracklist');
    ol.textContent = '';
    let total = 0;
    state.tracks.forEach((t, i) => {
      total += t.duration || 0;
      const li = el('li', 'track');
      li.draggable = isDesktop;
      li.dataset.index = i;
      const st = state.status[t.id] || (t.source === 'device' ? { cls: 'warn', text: 'on phone' } : state.project && t.source !== 'lmm' ? { cls: 'busy', text: 'new' } : null);
      const badgeText = { youtube: 'YT', local: 'FILE', device: 'PHONE', lmm: 'MIX' }[t.source];
      const info = el('div', 'info');
      const isVid = t.kind === 'video' || N.isVideo(t.path || t.filename || '');
      info.append(el('div', 'title', t.title || t.filename || '(no title)'),
        el('div', 'sub', [N.cleanArtist(t.artist) || t.filename || '', isVid ? 'video' : ''].filter(Boolean).join(' · ')));
      const rm = el('button', 'remove', '✕');
      rm.title = t.source === 'lmm' ? 'Take this song out of the mix' : 'Remove from the mixtape';
      rm.addEventListener('click', () => {
        state.tracks.splice(i, 1);
        renderTracks();
        saveDraft();
      });
      const stEl = el('span', 'state ' + (st ? st.cls : ''), st ? st.text : '');
      if (t.source === 'device' && isDesktop) {
        stEl.title = 'Click to pick this song\'s file yourself';
        stEl.classList.add('pick');
        stEl.addEventListener('click', () => guard(async () => {
          const f = await H.pickOneFile();
          if (f) {
            state.tracks[i] = { ...f, id: t.id };
            renderTracks();
            saveDraft();
          }
        }));
      }
      // Phones can't drag rows, so they get up and down buttons instead of the grip.
      let handle = el('span', 'grip', '⋮⋮');
      if (!isDesktop) {
        handle = el('span', 'mover');
        const move = (d) => {
          const j = i + d;
          if (j < 0 || j >= state.tracks.length) return;
          [state.tracks[i], state.tracks[j]] = [state.tracks[j], state.tracks[i]];
          renderTracks();
          saveDraft();
        };
        const up = el('button', '', '▲');
        const down = el('button', '', '▼');
        up.title = 'Move up';
        down.title = 'Move down';
        up.disabled = i === 0;
        down.disabled = i === state.tracks.length - 1;
        up.addEventListener('click', () => move(-1));
        down.addEventListener('click', () => move(1));
        handle.append(up, down);
      }
      li.append(handle, el('span', 'num', String(i + 1).padStart(2, '0')), el('span', 'badge ' + t.source, badgeText),
        playButton(t), info, el('span', 'dur', t.duration ? N.fmtTime(t.duration) : ''), stEl, rm);

      li.addEventListener('dragstart', (e) => {
        dragFrom = i;
        li.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(i));
      });
      li.addEventListener('dragend', () => li.classList.remove('dragging'));
      li.addEventListener('dragover', (e) => {
        if (dragFrom < 0) return;
        e.preventDefault();
        const below = e.offsetY > li.clientHeight / 2;
        li.classList.toggle('drop-below', below);
        li.classList.toggle('drop-above', !below);
      });
      li.addEventListener('dragleave', () => li.classList.remove('drop-above', 'drop-below'));
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (dragFrom < 0) return;
        let to = i + (li.classList.contains('drop-below') ? 1 : 0);
        const [moved] = state.tracks.splice(dragFrom, 1);
        if (dragFrom < to) to--;
        state.tracks.splice(to, 0, moved);
        dragFrom = -1;
        renderTracks();
        saveDraft();
      });
      ol.appendChild(li);
    });
    $('emptyTape').classList.toggle('hidden', state.tracks.length > 0);
    $('tapeStats').textContent = `${state.tracks.length} song${state.tracks.length === 1 ? '' : 's'} · ${N.fmtTime(total)}`;
    $('btnMatch').classList.toggle('hidden', !isDesktop || !state.tracks.some((t) => t.source === 'device'));
  }

  $('btnClear').addEventListener('click', () => {
    if (!state.tracks.length || !confirm('Remove every song from the tracklist?')) return;
    state.tracks = [];
    state.status = {};
    renderTracks();
    saveDraft();
  });

  // ---------- duplicates ----------
  function songLine(t, i) {
    return `${String(i + 1).padStart(2, '0')}  ${N.displayName(t)}${t.duration ? '  (' + N.fmtTime(t.duration) + ')' : ''}`;
  }

  // Where a copy comes from, so it's easy to pick the better one (a file you have over a YouTube download, say).
  function sourceLine(t) {
    const file = (t.filename || (t.path || '').split(/[\\/]/).pop() || '').trim();
    if (t.source === 'youtube') return 'YouTube';
    if (t.source === 'lmm') return 'already in the mix' + (file ? `: ${file}` : '');
    if (t.source === 'device') return 'on the phone' + (file ? `: ${file}` : '');
    return 'file' + (file ? `: ${file}` : '');
  }

  $('btnDupes').addEventListener('click', () => {
    const groups = window.HelperDuplicates.find(state.tracks);
    if (!groups.length) {
      log(`No duplicates in the ${state.tracks.length} song${state.tracks.length === 1 ? '' : 's'}.`, 'good');
      return;
    }
    const list = $('dupeList');
    list.textContent = '';
    const picks = [];   // per song: () => indexes to remove
    const btn = $('dupeRemove');
    const refresh = () => {
      const n = picks.reduce((k, f) => k + f().length, 0);
      btn.textContent = n ? `Remove ${n} cop${n === 1 ? 'y' : 'ies'}` : 'Keep them all';
    };
    groups.forEach((g, gi) => {
      const box = el('div', 'dupe-group');
      const members = [{ index: g.keep, first: true }, ...g.copies];
      const sure = g.copies.every((c) => c.strong);   // otherwise one may be another version: keep all at first
      const radios = [];
      const add = (label, value, checked) => {
        const row = el('label', 'check dupe-copy');
        const r = document.createElement('input');
        r.type = 'radio';
        r.name = `dupe-${gi}`;
        r.value = value;
        r.checked = checked;
        r.addEventListener('change', refresh);
        radios.push(r);
        row.append(r, label);
        box.append(row);
      };
      for (const m of members) {
        const t = state.tracks[m.index];
        const text = el('span', 'dupe-text');
        text.append(el('span', 'dupe-name', songLine(t, m.index)), el('span', 'dupe-src', sourceLine(t)));
        if (!m.first) {
          text.append(el('span', 'dupe-why', `${m.why} as ${String(g.keep + 1).padStart(2, '0')}${m.lengthNote ? ', but the ' + m.lengthNote : ''}`));
        }
        add(text, String(m.index), sure && m.first);
      }
      add(el('span', 'dupe-all', 'Keep them all'), 'all', !sure);
      const all = members.map((m) => m.index);
      picks.push(() => {
        const r = radios.find((x) => x.checked);
        return !r || r.value === 'all' ? [] : all.filter((i) => String(i) !== r.value);
      });
      list.append(box);
    });
    const count = groups.length;
    $('dupeTitle').textContent = `${count} song${count === 1 ? ' is' : 's are'} in the list more than once`;
    $('dupeProjectNote').classList.toggle('hidden', !state.project);
    refresh();
    const d = $('dupeDlg');
    d.returnValue = '';
    d.addEventListener('close', () => {
      if (d.returnValue !== 'remove') return;
      const drop = new Set(picks.flatMap((f) => f()));
      if (!drop.size) return;
      state.tracks = state.tracks.filter((_, i) => !drop.has(i));
      renderTracks();
      saveDraft();
      log(`Removed ${drop.size} duplicate${drop.size === 1 ? '' : 's'}.${state.project ? (isDesktop ? ' Press "Save to project" to change the mix.' : ' Press "Send to desktop" to save it into the project there.') : ''}`, 'good');
    }, { once: true });
    d.showModal();
  });

  $('mixName').addEventListener('input', () => {
    state.name = $('mixName').value.trim();
    saveDraft();
  });

  // ---------- sessions ----------
  $('btnNew').addEventListener('click', () => {
    if (state.tracks.length && !confirm('Start a new, empty mixtape? Save this one first if you want to keep it.')) return;
    state.project = null;
    setSession(S.create('', []), true);
    saveDraft();
  });
  $('btnSave').addEventListener('click', (e) => guard(async () => {
    if (!state.tracks.length) throw new Error('Add some songs first');
    const where = await H.saveSession(session(), (m, kind) => log(m, kind));
    if (where) log(`Session saved: ${where}`, 'good');
  }, e.currentTarget));
  $('btnOpen').addEventListener('click', (e) => guard(async () => {
    // One button opens all three: a session, a song pack from the phone, or a project made in Lazy Mixtape Maker.
    const r = await H.openSession();
    if (!r) return;
    if (r.type === 'project') {
      const p = r.project;
      if (state.tracks.length && !confirm(`Open the Lazy Mixtape Maker project "${p.name}" in place of this list? Save this one first if you want to keep it.`)) return;
      enterProject(p);
      log(`Opened the project "${p.name}" with ${p.tracks.length} songs. Add, remove or move songs, then ${isDesktop ? 'press "Save to project"' : 'press "Send to desktop" to save the changes into it on your computer'}.`, 'good');
      return;
    }
    const s = r.session;
    await setSession(s);
    saveDraft();
    if (s.tracks.some((t) => t.source === 'device') && isDesktop) log('This session has songs from the phone that weren\'t packed with it. Press "Find phone songs" to find them on this computer.');
  }, e.currentTarget));

  // ---------- phone songs ----------
  $('btnMatch').addEventListener('click', (e) => guard(async () => {
    if (!(state.settings.musicDirs || []).length) throw new Error('Add your music folders in Settings first');
    log('Looking for the phone\'s songs in your music folders…');
    const res = await H.matchDevice(state.tracks);
    let found = 0;
    state.tracks = state.tracks.map((t) => {
      const f = res.found[t.id];
      if (!f) return t;
      found++;
      state.status[t.id] = { cls: 'ok', text: 'found' };
      return { ...f, id: t.id };
    });
    for (const id of res.missing) state.status[id] = { cls: 'bad', text: 'not found' };
    renderTracks();
    saveDraft();
    log(`Found ${found} of ${found + res.missing.length} phone songs.${res.missing.length ? ' Click "not found" on a song to pick its file yourself, or remove it.' : ''}`, res.missing.length ? '' : 'good');
  }, e.currentTarget));

  // ---------- build ----------
  function setBuilding(on) {
    state.building = on;
    $('btnBuild').disabled = on;
    $('btnStop').classList.toggle('hidden', !on);
  }

  if (isDesktop) {
    H.onBuildEvent((ev) => {
      if (ev.type === 'stage') {
        log(ev.text);
        return;
      }
      const t = state.tracks[ev.index];
      if (!t) return;
      if (ev.type === 'progress') state.status[t.id] = { cls: 'busy', text: `${Math.round(ev.pct)}%` };
      else if (ev.type === 'track') {
        const map = { working: ['busy', '…'], kept: ['ok', 'ready'], downloaded: ['ok', 'downloaded'], copied: ['ok', 'copied'], converted: ['ok', 'converted'], analysing: ['busy', 'analysing'], added: ['ok', 'added'], failed: ['bad', 'failed'] };
        const [cls, text] = map[ev.state] || ['', ev.state];
        state.status[t.id] = { cls, text };
        if (ev.state === 'failed') log(`${ev.label}: ${ev.error}`, 'err');
      }
      const row = $('tracklist').children[ev.index];
      const stEl = row && row.querySelector('.state');
      if (stEl) {
        stEl.className = 'state ' + state.status[t.id].cls;
        stEl.textContent = state.status[t.id].text;
      }
    });
  }

  $('btnBuild').addEventListener('click', () => guard(async () => {
    if (state.project) return saveToProject();
    if (!state.tracks.length) throw new Error('Add some songs first');
    if (!state.settings.outputDir) {
      const d = await H.pickDir('Where should mixtape folders go?');
      if (!d) return;
      state.settings = await H.setSettings({ outputDir: d });
      showOutDir();
    }
    setBuilding(true);
    log(`Building "${state.name || 'Untitled mixtape'}"…`);
    try {
      const res = await H.build(session());
      state.lastBuild = res;
      $('btnShowFolder').classList.remove('hidden');
      $('btnOpenLmm').classList.remove('hidden');
      if (res.failed.length) log(`Done with problems: ${res.done} songs ready, ${res.failed.length} failed. Press Build again to retry the failed ones.`, 'err');
      else log(`Done: ${res.done} songs and the playlist are in ${res.dir}`, 'good');
    } finally {
      setBuilding(false);
    }
  }));
  $('btnStop').addEventListener('click', () => guard(() => H.stopBuild()));
  $('btnShowFolder').addEventListener('click', () => state.lastBuild && guard(() => H.openFolder(state.lastBuild.dir)));
  $('btnOpenLmm').addEventListener('click', (e) => guard(async () => {
    if (!state.lastBuild) return;
    await H.openInLmm(state.lastBuild.playlistFile);
    log('Opening Lazy Mixtape Maker with the playlist. It keeps the playlist\'s order.', 'good');
  }, e.currentTarget));

  // ---------- settings ----------
  function showOutDir() {
    $('outDir').textContent = state.settings.outputDir || '(not set)';
    $('outDir').title = state.settings.outputDir || '';
  }

  function renderDirs() {
    const ul = $('setMusicDirs');
    ul.textContent = '';
    for (const d of state.settings.musicDirs || []) {
      const li = el('li');
      const rm = el('button', 'small ghost', 'Remove');
      rm.type = 'button';
      rm.addEventListener('click', async () => {
        state.settings = await H.setSettings({ musicDirs: state.settings.musicDirs.filter((x) => x !== d) });
        renderDirs();
      });
      li.append(el('span', '', d), rm);
      ul.appendChild(li);
    }
    if (!(state.settings.musicDirs || []).length) ul.appendChild(el('li', 'hint', 'None yet'));
  }

  async function openSettings() {
    const s = state.settings;
    $('setOutDir').value = s.outputDir || '';
    $('setNumbered').checked = s.numbered !== false;
    $('setBitrate').value = String(s.bitrate || 320);
    $('setFormat').value = s.audioFormat === 'flac' ? 'flac' : 'mp3';
    $('setVideos').value = s.videos === 'audio' ? 'audio' : 'video';
    $('bitrateField').classList.toggle('hidden', !isDesktop || s.audioFormat === 'flac');
    $('setUpdates').checked = s.checkUpdates !== false;
    if (isDesktop) {
      $('setLmm').value = s.lmmPath || (await guard(() => H.findLmm())) || '';
      renderDirs();
      $('toolStatus').textContent = 'checking…';
      guard(async () => {
        const st = await H.toolsStatus();
        $('toolStatus').textContent = st.ytdlp ? `yt-dlp ${st.ytdlpVersion || '(not responding)'}${st.ffmpeg ? '' : ' · ffmpeg missing'}${st.deno ? '' : ' · Deno missing'}` : 'yt-dlp missing: press Update';
      });
    }
    $('settingsDlg').showModal();
  }

  $('btnSettings').addEventListener('click', openSettings);
  $('btnOutDir').addEventListener('click', () => guard(async () => {
    const d = await H.pickDir('Where should mixtape folders go?');
    if (d) {
      state.settings = await H.setSettings({ outputDir: d });
      showOutDir();
    }
  }));
  $('setOutDirBtn').addEventListener('click', () => guard(async () => {
    const d = await H.pickDir('Where should mixtape folders go?');
    if (d) {
      state.settings = await H.setSettings({ outputDir: d });
      $('setOutDir').value = d;
      showOutDir();
    }
  }));
  $('setLmmBtn').addEventListener('click', () => guard(async () => {
    const p = await H.pickLmm();
    if (p) {
      state.settings = await H.setSettings({ lmmPath: p });
      $('setLmm').value = p;
    }
  }));
  $('addMusicDir').addEventListener('click', () => guard(async () => {
    const d = await H.pickDir('Add a music folder');
    if (d && !(state.settings.musicDirs || []).includes(d)) {
      state.settings = await H.setSettings({ musicDirs: [...(state.settings.musicDirs || []), d] });
      renderDirs();
    }
  }));
  $('setNumbered').addEventListener('change', async (e) => { state.settings = await H.setSettings({ numbered: e.target.checked }); });
  $('setBitrate').addEventListener('change', async (e) => { state.settings = await H.setSettings({ bitrate: Number(e.target.value) }); });
  $('setUpdates').addEventListener('change', async (e) => { state.settings = await H.setSettings({ checkUpdates: e.target.checked }); });
  $('setFormat').addEventListener('change', async (e) => {
    state.settings = await H.setSettings({ audioFormat: e.target.value });
    $('bitrateField').classList.toggle('hidden', e.target.value === 'flac');
  });
  $('setVideos').addEventListener('change', async (e) => { state.settings = await H.setSettings({ videos: e.target.value }); });
  $('updYtdlp').addEventListener('click', (e) => guard(async () => {
    $('toolStatus').textContent = 'downloading the newest yt-dlp…';
    const v = await H.updateYtdlp();
    $('toolStatus').textContent = `yt-dlp ${v}`;
    log(`YouTube downloader updated to ${v}.`, 'good');
  }, e.currentTarget));

  // ---------- about + updates ----------
  $('btnAbout').addEventListener('click', async () => {
    const info = await guard(() => H.info());
    $('aboutVersion').textContent = info ? `v${info.version}` : '';
    $('aboutDlg').showModal();
  });
  $('btnDonate').addEventListener('click', () => H.openUrl(DONATE_URL));
  $('btnGithub').addEventListener('click', () => H.openUrl(GITHUB_URL));

  async function checkUpdates() {
    if (state.settings.checkUpdates === false || !H.checkUpdates) return;
    const u = await guard(() => H.checkUpdates());
    if (!u || !u.newer) return;
    const b = $('updateBanner');
    b.textContent = '';
    const go = el('button', 'small neon-pink', 'Get it');
    go.addEventListener('click', () => H.openUrl(u.url));
    const no = el('button', 'small ghost', 'Later');
    no.addEventListener('click', () => b.classList.add('hidden'));
    b.append(el('span', '', `Version ${u.latest} of the playlist helper is out.`), go, no);
    b.classList.remove('hidden');
  }

  // ---------- tabs + start ----------
  document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    $('page-yt').classList.toggle('hidden', tab.dataset.tab !== 'yt');
    $('page-files').classList.toggle('hidden', tab.dataset.tab !== 'files');
  }));

  async function start() {
    if (!isDesktop) {
      // The phone plans; the desktop builds.
      document.querySelectorAll('.desktop-only').forEach((x) => x.classList.add('hidden'));
      for (const id of ['btnBuild', 'btnStop', 'btnShowFolder', 'btnOpenLmm', 'btnMatch', 'btnAddFolder']) $(id).classList.add('hidden');
      document.querySelector('.outdir').classList.add('hidden');
      $('dropZone').classList.add('hidden');
      $('tabFiles').textContent = 'Phone songs';
      $('btnAddFiles').textContent = 'Add songs or videos from this phone';
      $('filesHint').textContent = 'Songs and music videos from this phone go to the computer in the song pack when you press "Send to desktop". MP3, WAV, FLAC, M4A and MP4, MKV, MOV, WEBM, AVI, M4V are used as they are.';
      document.querySelectorAll('.phone-only').forEach((x) => x.classList.remove('hidden'));
      $('btnSave').textContent = 'Send to desktop';
      log('Build your tracklist here, then press "Send to desktop" and open the session in the desktop app.');
    }
    state.settings = (await guard(() => H.getSettings())) || {};
    showOutDir();
    loadDraft();
    renderTracks();
    checkUpdates();
  }

  start();
})();
