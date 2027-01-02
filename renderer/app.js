// The screens, shared by the desktop app and the Android app. Everything outside this window goes through
// `window.helper` (desktop: main/preload.js, Android: platform-android.js).
(function () {
  'use strict';
  const H = window.helper;
  const N = window.HelperNames;
  const S = window.HelperSession;
  const Pr = window.HelperProblems;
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
    project: null,       // the Lazy Mixtape Maker project being edited: { file, name, hash, uids, info }
    covers: {},          // cover pictures chosen in Song info: key -> small JPEG (base64), as Lazy Mixtape Maker keeps them
    shaders: {},         // visuals of your own that songs use, as they came in a session, pack or project (id -> visual)
  };

  // ---------- small helpers ----------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  const recent = [];   // what was said during a job, for its "finished" notification
  let said = 0;
  function log(msg, kind) {
    recent.push({ msg: String(msg), kind: kind || '', n: said++ });
    if (recent.length > 60) recent.shift();
    const line = el('div', kind || '', msg);
    $('log').appendChild(line);
    while ($('log').childNodes.length > 200) $('log').firstChild.remove();
    $('log').scrollTop = $('log').scrollHeight;
  }

  // doing: what the button does, for a problem the app didn't word itself ("save the pack").
  async function guard(fn, busyBtn, doing) {
    if (busyBtn) busyBtn.disabled = true;
    const before = popup.bg;
    const from = said;
    let failed = false;
    try {
      return await fn();
    } catch (e) {
      failed = true;
      popup.close();
      log(Pr.forLog(e, doing, isDesktop ? 'computer' : 'phone'), 'err');
      return undefined;
    } finally {
      if (busyBtn) busyBtn.disabled = false;
      const job = popup.bg;
      if (job && job !== before) {
        popup.bg = null;
        finishedNote(job, recent.filter((l) => l.n >= from), failed);
      }
    }
  }

  // The phone's "finished" notification for a job: how it went, naming the song or file when something went wrong.
  function finishedNote(job, said, failed) {
    const B = H.background;
    if (!B) return;
    const lines = said.filter((l) => l.msg && !/^(Packing|Reading|Getting|Keeping the song files)/.test(l.msg));
    const errs = lines.filter((l) => l.kind === 'err');
    const good = lines.filter((l) => l.kind === 'good');
    const done = job.doneTitle || `${job.title}: done`;
    const short = (t) => (t.length > 400 ? `${t.slice(0, 397)}…` : t);
    if (failed) B.end(job, `${job.title} stopped`, short(errs.length ? errs[errs.length - 1].msg : 'Open the app to see what happened.'), true, true);
    else if (errs.length) {
      const more = errs.length > 1 ? ` (and ${errs.length - 1} more problem${errs.length === 2 ? '' : 's'}: open the app to see them)` : '';
      B.end(job, `${done}, with ${errs.length === 1 ? 'a problem' : 'problems'}`, short(errs[0].msg + more), true);
    } else B.end(job, done, short((good[good.length - 1] || lines[lines.length - 1] || { msg: 'Open the app to carry on.' }).msg), false);
  }

  // ---------- the phone's progress popup ----------
  // Shows the whole job's progress, the step it's on and the song or file it's busy with. A job that ends within
  // a moment never shows it. Only the phone uses it; the computer shows progress in its log and song list.
  const popup = (() => {
    let steps = [];
    let at = 0;
    let frac = 0;
    let timer = null;
    let job = null;
    const dlg = () => $('progDlg');
    function draw() {
      if (!job) return;
      const n = Math.max(steps.length, 1);
      const pct = Math.min(100, Math.floor(((at + Math.min(frac, 1)) / n) * 100));
      $('progBar').style.width = `${pct}%`;
      $('progPct').textContent = `${pct}%`;
      $('progStep').textContent = steps.length > 1 ? `Step ${at + 1} of ${steps.length}: ${steps[at] || ''}` : steps[0] || '';
      if (popup.bg && H.background) {
        const detail = $('progDetail').textContent;
        H.background.progress(popup.bg, pct, `${$('progStep').textContent}${detail ? `\n${detail}` : ''}`);
      }
    }
    function show() {
      timer = null;
      if (job && dlg() && !dlg().open) dlg().showModal();
    }
    return {
      // Starts a job. hideable: a "Keep working" button lets the rest go on in the background.
      // done: the title of the "finished" notification ("Pack saved").
      start(title, stepNames, { hideable = false, done = '' } = {}) {
        if (isDesktop) return { step() {}, set() {}, done() {} };
        job = {};
        // The background part starts with the work itself, not while a file picker is open.
        const ensureBg = () => {
          // The popup shows once the work starts, never while a file picker is still open.
          if (job === me && !timer && !(dlg() && dlg().open)) timer = setTimeout(show, 350);
          if (H.background && !popup.bg && job === me) {
            popup.bg = H.background.begin(title, stepNames[0] || '');
            popup.bg.doneTitle = done;
            handle.bg = popup.bg;
          }
        };
        steps = stepNames;
        at = 0;
        frac = 0;
        $('progTitle').textContent = title;
        $('progDetail').textContent = '';
        $('progStepBar').style.width = '0%';
        $('progStepBar').parentElement.classList.remove('busy');
        $('progHide').classList.toggle('hidden', !hideable);
        draw();
        clearTimeout(timer);
        timer = null;
        const me = job;
        const handle = {
          step(i) {
            ensureBg();
            if (job !== me || i === at && frac) return;
            if (i !== at) {
              at = Math.max(0, Math.min(i, steps.length - 1));
              frac = 0;
              $('progStepBar').style.width = '0%';
              $('progDetail').textContent = '';
            }
            draw();
          },
          // done of total in this step (total 0: no count yet), and the song or file being worked on
          set(done, total, detail) {
            ensureBg();
            if (job !== me) return;
            const bar = $('progStepBar');
            bar.parentElement.classList.toggle('busy', !total);
            frac = total ? done / total : 0;
            bar.style.width = `${Math.floor(frac * 100)}%`;
            if (detail != null) $('progDetail').textContent = detail;
            draw();
          },
          done() {
            ensureBg();
            if (job !== me) return;
            at = steps.length - 1;
            frac = 1;
            draw();
          },
        };
        $('progHide').onclick = () => {
          if (handle.onHide) handle.onHide();
          popup.close();
        };
        return handle;
      },
      close() {
        job = null;
        clearTimeout(timer);
        timer = null;
        if (dlg() && dlg().open) dlg().close();
      },
    };
  })();
  // The computer's progress window: the same window, driven by what the computer reports while it works (each song
  // as it's downloaded, copied, packed or analysed, and what step it's on). It opens once the work itself starts (so
  // never over a file dialog) and only when the work takes more than a moment. Jobs that can be stopped get a Stop.
  const deskJob = (() => {
    let cur = null;
    let timer = null;
    const dlg = () => $('progDlg');
    const WORDS = { working: 'working on it', downloaded: 'downloaded', copied: 'copied', moved: 'moved in', converted: 'converted',
      tagged: 'song info written in', kept: 'ready', analysing: 'being analysed by Lazy Mixtape Maker', added: 'added', failed: "couldn't be done", packed: 'packed' };
    function show() {
      timer = null;
      if (cur && dlg() && !dlg().open) dlg().showModal();
    }
    function draw() {
      if (!cur) return;
      const n = cur.total;
      const done = Math.min(cur.done.size, n);
      // songs gone through count for most of it; a final step with its own count (packing) for the rest
      let pct = n ? Math.floor((done / n) * 100) : 0;
      if (cur.part != null) pct = Math.floor(cur.part * 100);
      $('progBar').parentElement.classList.toggle('busy', !n && cur.part == null);
      $('progBar').style.width = `${pct}%`;
      $('progPct').textContent = n || cur.part != null ? `${pct}%` : '';
      $('progStep').textContent = cur.stage || (n ? `${done} of ${n} song${n === 1 ? '' : 's'} done` : 'Working…');
      if (cur.part == null && n && cur.stage) $('progStep').textContent = `${cur.stage} (${done} of ${n} songs done)`;
    }
    return {
      // total: how many songs the job goes through (0: no count); stoppable: show Stop (H.stopBuild)
      arm(title, { total = 0, stoppable = false, now = false } = {}) {
        if (!isDesktop) return;
        clearTimeout(timer);
        timer = null;
        cur = { total, done: new Set(), stage: '', part: null };
        $('progTitle').textContent = title;
        $('progDetail').textContent = '';
        $('progStepBar').style.width = '0%';
        $('progStepBar').parentElement.classList.add('busy');
        $('progHide').classList.add('hidden');
        const stop = $('progStop');
        stop.classList.toggle('hidden', !stoppable);
        stop.disabled = false;
        stop.textContent = 'Stop';
        stop.onclick = () => {
          stop.disabled = true;
          stop.textContent = 'Stopping…';
          guard(() => H.stopBuild());
        };
        draw();
        if (now) timer = setTimeout(show, 350);
      },
      event(ev) {
        if (!cur) return;
        if (!timer && !(dlg() && dlg().open)) timer = setTimeout(show, 350);
        const bar = $('progStepBar');
        if (ev.type === 'stage') {
          cur.stage = String(ev.text || '').slice(0, 200);
          bar.parentElement.classList.add('busy');
          $('progDetail').textContent = '';
        } else if (ev.type === 'progress') {
          bar.parentElement.classList.remove('busy');
          bar.style.width = `${Math.max(0, Math.min(100, Math.round(ev.pct || 0)))}%`;
        } else if (ev.type === 'job') {
          // a step with its own count (packing, unpacking): the bars follow it
          cur.stage = String(ev.step || '').slice(0, 200);
          cur.part = ev.total ? Math.max(0, Math.min(1, ev.done / ev.total)) : null;
          bar.parentElement.classList.toggle('busy', cur.part === null);
          bar.style.width = `${Math.round((cur.part || 0) * 100)}%`;
          $('progDetail').textContent = '';
        } else if (ev.type === 'track') {
          if (ev.total && !cur.total) cur.total = ev.total;
          const label = ev.label || (state.tracks[ev.index] && N.displayName(state.tracks[ev.index])) || '';
          if (ev.state === 'working' || ev.state === 'analysing') {
            bar.parentElement.classList.add('busy');
            bar.style.width = '0%';
          } else if (Number.isInteger(ev.index)) cur.done.add(ev.index);
          if (label) $('progDetail').textContent = `${label}: ${WORDS[ev.state] || ev.state}`;
          cur.stage = '';
        }
        draw();
      },
      end() {
        cur = null;
        clearTimeout(timer);
        timer = null;
        if (dlg() && dlg().open) dlg().close();
      },
    };
  })();
  // Escape (or the phone's back gesture) can't close it while a job runs.
  if ($('progDlg')) $('progDlg').addEventListener('cancel', (e) => e.preventDefault());

  function session() {
    return { name: state.name || 'Untitled mixtape', created: state.created, tracks: state.tracks, settings: {}, project: state.project, covers: state.covers,
      shaders: usedShaders() };
  }

  // ---------- auto save ----------
  // Every change is saved on its own a moment later (and at once when the app is put away), in the app's own storage
  // as a file, so a long list with cover pictures fits (the browser's small storage could run out and lose it).
  // Opening the app again carries on from it.
  // On the phone the cover pictures are kept as files of their own, each written once, and the auto save holds only
  // their names: saving the whole list with every cover in it each time (12 MB or more for a long list) made the app
  // use a lot of memory at the very moment it was put away, which is when Android picks apps to close.
  const auto = { timer: null, saving: null, again: false, last: '', covers: new Set() };
  const splitCovers = () => !!(H.autosaveCovers && H.autoloadCovers);
  function saveDraft(now) {
    clearTimeout(auto.timer);
    auto.timer = setTimeout(() => autoSaveNow(), now === true ? 0 : 1200);
  }
  async function autoSaveNow() {
    if (auto.saving) {
      auto.again = true;
      return auto.saving;
    }
    auto.saving = (async () => {
      let text;
      let same;
      let newCovers = null;
      try {
        const ses = session();
        if (splitCovers()) {
          // (each cover stands in as a tiny placeholder: a song whose picture is missing loses its cover link)
          const real = ses.covers || {};
          const stub = {};
          for (const k of Object.keys(real)) if (typeof real[k] === 'string' && real[k]) stub[k] = 'AAAA';
          const doc = JSON.parse(S.serialize({ ...ses, covers: stub }));
          doc.coverFiles = Object.keys(doc.covers || {});
          delete doc.covers;
          newCovers = {};
          for (const k of doc.coverFiles) if (!auto.covers.has(k)) newCovers[k] = real[k];
          const saved = doc.saved;
          delete doc.saved;
          same = JSON.stringify(doc);
          doc.saved = saved;
          text = JSON.stringify(doc, null, 1);
        } else {
          text = S.serialize(ses);
          same = text.replace(/"saved": "[^"]*"/, '');
        }
      } catch (e) {
        return;
      }
      if (same === auto.last) return;
      let ok = false;
      if (newCovers && Object.keys(newCovers).length > 12 && document.visibilityState === 'hidden') {
        // put away with many covers not yet written as files (a pack just opened, or the first save after an
        // update): the whole list in one file this once, as before, rather than hundreds of small writes while
        // Android may be closing the app
        newCovers = null;
        try {
          text = S.serialize(session());
        } catch (e) {
          return;
        }
      }
      if (newCovers && Object.keys(newCovers).length) {
        // the pictures first, so the list never names one that isn't there
        const done = await H.autosaveCovers(newCovers).catch(() => []);
        for (const k of done || []) auto.covers.add(k);
        if (Object.keys(newCovers).some((k) => !auto.covers.has(k))) text = null;
      }
      if (text && H.autosave) ok = await H.autosave(text).catch(() => false);
      try {
        // (a long list with covers is only kept in the file: the browser's own storage is small and slow)
        // (on the phone the file is enough: big writes to the browser's storage can hold up the app's other notes there)
        if ((!text || text.length > 2e6 || !isDesktop) && (ok || !text)) localStorage.removeItem('lmmh-draft');
        else {
          localStorage.setItem('lmmh-draft', text);
          ok = true;
        }
      } catch (e) {
        localStorage.removeItem('lmmh-draft');   // too big for the browser's storage: the file has it
      }
      if (ok) auto.last = same;
      const st = $('saveState');
      st.classList.toggle('bad', !ok);
      st.textContent = ok ? `Saved automatically at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
        : `Couldn't save automatically on this ${isDesktop ? 'computer' : 'phone'}. Use ${isDesktop ? 'Save session' : 'Save progress'} to keep your work.`;
    })();
    try {
      await auto.saving;
    } finally {
      auto.saving = null;
      if (auto.again) {
        auto.again = false;
        saveDraft();
      }
    }
    return undefined;
  }

  async function loadDraft() {
    let txt = '';
    if (H.autoload) txt = await H.autoload().catch(() => '');
    if (!txt) {
      try {
        txt = localStorage.getItem('lmmh-draft') || '';
      } catch (e) {
        txt = '';
      }
    }
    if (!txt) return;
    try {
      let doc = null;
      try {
        doc = JSON.parse(txt);
      } catch (e) { /* S.parse says what's wrong */ }
      if (doc && Array.isArray(doc.coverFiles) && H.autoloadCovers) {
        // the phone's auto save: its cover pictures are files of their own
        const covers = await H.autoloadCovers(doc.coverFiles).catch(() => ({}));
        for (const k of Object.keys(covers)) auto.covers.add(k);
        doc.covers = { ...(doc.covers || {}), ...covers };
        delete doc.coverFiles;
        txt = JSON.stringify(doc);
        auto.tidy = true;   // (after the undo history is back, so covers it can bring back stay)
      } else if (splitCovers() && H.listAutosaveCovers) {
        // the whole list in one file (from before 0.8.6, or saved that way when put away): the covers already
        // written as files needn't be written again, and the rest are written now, while the app is in use
        for (const k of await H.listAutosaveCovers().catch(() => [])) auto.covers.add(k);
        auto.migrate = true;
      }
      await setSession(S.parse(txt), true);
      if (state.tracks.length || state.name) {
        $('saveState').textContent = 'Carried on from where you were (saved automatically)';
        log(`Carried on with "${state.name || 'Untitled mixtape'}" (${state.tracks.length} song${state.tracks.length === 1 ? '' : 's'}) from where you left off.`);
      }
    } catch (e) {
      await setSession(S.create('', []), true).catch(() => {});
    }
  }

  // ---------- saved to a file or not ----------
  // The list as it was last opened from or saved to a file, to tell whether opening another file would lose changes.
  // (Auto save keeps the work in the app either way; this is about the file you'd send or open again.)
  function listSig() {
    let text = '';
    try {
      const o = JSON.parse(S.serialize(session()));
      delete o.created;   // (times change on every save)
      delete o.saved;
      text = JSON.stringify(o);
    } catch (e) {
      return '';
    }
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return `${text.length}:${h.toString(36)}`;
  }
  function markSaved() {
    try {
      localStorage.setItem('lmmh-file-sig', listSig());
    } catch (e) { /* only a hint */ }
  }
  function unsavedChanges() {
    if (!state.tracks.length) return false;
    let was = null;
    try {
      was = localStorage.getItem('lmmh-file-sig');
    } catch (e) { /* treat as unsaved */ }
    return was !== listSig();
  }

  async function setSession(s, quiet) {
    if (s.project && isDesktop) return openPlannedEdit(s, quiet);
    state.name = s.name === 'Untitled mixtape' ? '' : s.name;
    state.created = s.created;
    state.tracks = s.tracks.map((t) => ({ ...t }));
    undoClear();   // (another mix: its own history)
    state.status = {};
    state.lastBuild = null;
    state.project = s.project || null;
    state.covers = { ...(s.covers || {}) };
    state.shaders = { ...(s.shaders || {}) };
    $('mixName').value = state.name;
    showProjectMode();
    renderTracks();
    if (!quiet) log(`Opened "${s.name}" with ${s.tracks.length} songs.`, 'good');
  }

  // ---------- editing a Lazy Mixtape Maker project ----------
  function projectTracks(p) {
    return p.tracks.map((t) => S.cleanTrack({ ...t, id: S.newId() }));
  }

  // What a project track's song info is, to tell whether it was changed here.
  function infoSig(t) {
    return [t.title, t.artist, t.cover === undefined ? '*' : t.cover, t.noVocals ? 1 : 0].join('\u0001');
  }

  // What a project track's visual is, to tell whether it was changed here.
  function visualSig(t) {
    return [t.visual || '', t.visual === '@clip' && t.clip ? `${t.clip.path || t.clip.filename}|${t.clip.size || 0}` : ''].join('\u0001');
  }

  function enterProject(p, tracks, covers, shaders) {
    state.project = { file: p.file, name: p.name, hash: p.hash, uids: p.uids || p.tracks.map((t) => t.uid),
      info: Object.fromEntries(p.tracks.map((t) => [t.uid, infoSig(S.cleanTrack({ ...t, id: 'x' }))])),
      visuals: Object.fromEntries(p.tracks.map((t) => [t.uid, visualSig(S.cleanTrack({ ...t, id: 'x' }))])) };
    state.covers = { ...(p.covers || {}), ...(covers || {}) };
    state.shaders = { ...(p.shaders || {}), ...(shaders || {}) };
    state.name = p.name;
    state.created = new Date().toISOString();
    state.tracks = tracks || projectTracks(p);
    undoClear();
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
    undoClear();
    state.covers = {};
    state.shaders = {};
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
        isDesktop ? '. Add, remove or drag songs, then press "Save to project".' : '. Change the songs, then press "Save pack" and open the pack on your computer to save them into the project.');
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
    const base = state.project.info || {};
    const info = state.tracks.filter((t) => t.source === 'lmm' && base[t.uid] !== undefined && base[t.uid] !== infoSig(t)).length;
    const vbase = state.project.visuals || {};
    const visuals = state.tracks.filter((t) => t.source === 'lmm' ? (vbase[t.uid] || visualSig({})) !== visualSig(t) : !!t.visual).length;
    const parts = [];
    if (added) parts.push(`${added} song${added === 1 ? '' : 's'} added`);
    if (removed) parts.push(`${removed} song${removed === 1 ? '' : 's'} removed`);
    if (moved) parts.push('order changed');
    if (info) parts.push(`song info changed on ${info} song${info === 1 ? '' : 's'}`);
    if (visuals) parts.push(`video visual chosen for ${visuals} song${visuals === 1 ? '' : 's'}`);
    return { added, removed, moved, info, visuals, text: parts.join(' · ') };
  }

  // A session saved on the phone (or earlier here) that edits a project: find the project on this computer,
  // then lay the planned list over what the project holds now. The planned list wins (see shared/plannededit.js):
  // nothing planned is dropped, and songs that aren't in the plan are only put back if you say so.
  async function openPlannedEdit(s, quiet) {
    const base = s.project.file.split(/[\\/]/).pop();
    let p = null;
    if (/[\\/]/.test(s.project.file)) p = await H.openProject({ file: s.project.file }).catch(() => null);
    const pick = async (why) => {
      if (why) log(why, 'err');
      log(`This session changes the Lazy Mixtape Maker project "${base}". Show the helper where it is on this computer.`);
      return H.openProject({ name: base });
    };
    if (!p) {
      if (quiet) throw new Error('The project file was not found');
      p = await pick('');
      if (!p) throw new Error(`The project "${base}" wasn't picked, so nothing was opened`);
    }
    const PE = window.HelperPlannedEdit;
    let lay = PE.layOver(p, s.tracks, s.project.uids);
    if (!quiet) {
      // An old backup, or a project these songs mostly aren't in: say so before anything is laid over it.
      for (let tries = 0; tries < 2; tries++) {
        const fileName = String(p.file).split(/[\\/]/).pop();
        const isBackup = /\.backup-[\dT-]+\.lmm$/i.test(fileName);
        if (!isBackup && !lay.looksDifferent) break;
        const why = isBackup
          ? `"${fileName}" is a backup the helper made before an earlier save, not the project itself.`
          : `Only ${lay.byId} of the ${lay.plannedLmm} project songs in this list are in "${fileName}" as they were when the list was made, so it looks like an older copy of the project or a different one.`;
        if (confirm(`${why}\n\nUse it anyway? Your list stays as it is either way: songs the file doesn't have are added from the pack, and nothing you removed comes back.\n\nOK uses this file. Cancel lets you pick another one.`)) break;
        const again = await pick(`${why} Pick the project you want these changes saved into.`);
        if (!again) throw new Error('No project was picked, so nothing was opened. The list on screen is still the one from before');
        p = again;
        lay = PE.layOver(p, s.tracks, s.project.uids);
      }
    }
    const tracks = [];
    const missing = [];
    let fromPack = 0;
    for (const { plan: t, match } of lay.list) {
      if (t.source !== 'lmm') {
        tracks.push({ ...t });
        continue;
      }
      if (match) {
        // the project as it is now, with the song info planned in the session on top
        const mine = t.infoEdited ? { infoEdited: true, title: t.title, artist: t.artist, cover: t.cover } : {};
        // the visual planned in the session (on the phone, say) wins over the project's
        mine.visual = t.visual || '';
        mine.clip = t.visual === '@clip' ? t.clip : undefined;
        if (!t.visual && s.keepProjectVisuals) Object.assign(mine, { visual: match.visual, clip: match.clip });
        const noVocals = s.keepProjectVocals ? !!match.noVocals : !!t.noVocals;
        tracks.push(S.cleanTrack({ ...match, ...mine, noVocals, id: t.id }));
        continue;
      }
      // Not in this project file: added as a new song, from the copy the pack carried when there is one.
      let got = null;
      if (t.packRef && H.extractPackSong) got = await H.extractPackSong({ ...t.packRef, projectFile: p.file, filename: t.filename }).catch(() => null);
      const info = { title: t.title, artist: t.artist, album: t.album, duration: t.duration, infoEdited: true, cover: t.cover, noVocals: t.noVocals, visual: t.visual, clip: t.clip };
      if (got) {
        fromPack++;
        tracks.push(S.cleanTrack({ ...info, id: t.id, source: 'local', path: got.path, filename: got.filename, size: got.size, fromPack: true }));
      } else {
        missing.push(t);
        tracks.push(S.cleanTrack({ ...info, id: t.id, source: 'device', filename: t.filename || `${t.artist ? `${t.artist} - ` : ''}${t.title || 'song'}` }));
      }
    }
    let putBack = [];
    if (lay.notInPlan.length) {
      if (quiet) putBack = lay.notInPlan;   // this computer's own unsaved list: songs added in the project since
      else {
        const names = lay.notInPlan.slice(0, 8).map((t) => `"${[t.artist, t.title].filter(Boolean).join(' - ') || t.filename}"`).join(', ');
        const n = lay.notInPlan.length;
        if (confirm(`"${p.name}" on this computer has ${n} song${n === 1 ? '' : 's'} that ${n === 1 ? "isn't" : "aren't"} in the list you opened: ${names}${n > 8 ? `, and ${n - 8} more` : ''}.\n\nThey were either added here after the list was made, or taken out where the list was made. Put them back at the end of the list?\n\nCancel leaves them out (your list wins).`)) putBack = lay.notInPlan;
      }
    }
    for (const t of putBack) tracks.push(S.cleanTrack({ ...t, id: S.newId() }));
    enterProject(p, tracks, s.covers, s.shaders);
    if (missing.length) {
      missing.forEach((t) => { state.status[t.id] = { cls: 'bad', text: 'not found' }; });
      renderTracks();
    }
    if (quiet) return;
    log(`Opened the planned changes to "${p.name}" (${p.file}).`, 'good');
    if (lay.byOther) log(`${lay.byOther} song${lay.byOther === 1 ? " wasn't" : "s weren't"} in this project file under ${lay.byOther === 1 ? 'its' : 'their'} own track id, so ${lay.byOther === 1 ? 'it was' : 'they were'} matched by song and name instead.`);
    if (fromPack) log(`${fromPack} song${fromPack === 1 ? " isn't" : "s aren't"} in this project file, so ${fromPack === 1 ? "it's" : "they're"} added from the pack (into the project's songs folder) when you save.`);
    if (missing.length) log(`Not in this project file and not in the pack, so ${missing.length === 1 ? 'its file is' : 'their files are'} needed: ${missing.slice(0, 8).map((t) => Pr.songText({ ...t, source: 'device' }, 'phone')).join('; ')}${missing.length > 8 ? '; …' : ''}. They stay in your list marked "not found": use "Find phone songs", or remove them.`, 'err');
    if (lay.removed.length) log(`${lay.removed.length} song${lay.removed.length === 1 ? '' : 's'} you took out stay${lay.removed.length === 1 ? 's' : ''} out.`);
    if (putBack.length) log(`${putBack.length} song${putBack.length === 1 ? '' : 's'} from the project on this computer put back at the end of the list, as you asked.`);
    else if (lay.notInPlan.length) log(`${lay.notInPlan.length} song${lay.notInPlan.length === 1 ? '' : 's'} in the project on this computer but not in your list left out.`);
    log('Check the list, then press "Save to project". The project is backed up beside itself before it changes, and the pack you opened is never changed.');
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
      deskJob.arm(`Saving into "${state.project.name}"`, { total: state.tracks.filter((t) => t.source !== 'lmm').length, stoppable: true, now: true });
      let res;
      try {
        res = await H.saveProject({ file: state.project.file, hash: state.project.hash, items: state.tracks, covers: state.covers, shaders: usedShaders() });
      } finally {
        deskJob.end();
      }
      if (!res.backup) {
        log('Nothing has changed yet.');
        return;
      }
      enterProject({ ...res.project, file: state.project.file, hash: res.hash });
      markSaved();
      $('btnOpenProject').classList.remove('hidden');
      log(`Saved. The project now has ${res.project.tracks.length} songs. The old version is in ${res.backup.split(/[\\/]/).pop()}.`, 'good');
      return true;
    } finally {
      setBuilding(false);
    }
  }

  if (isDesktop) {
    $('btnOpenProject').addEventListener('click', (e) => guard(async () => {
      await H.openProjectInLmm(state.project.file);
      log('Opening the project in Lazy Mixtape Maker.', 'good');
    }, e.currentTarget, 'open the project'));
  }

  // ---------- adding songs ----------
  function key(t) {
    if (t.source === 'lmm') return `lmm|${t.uid}`;
    return `${t.source}|${t.videoId || t.url || t.path || (t.artist + t.title + t.filename)}`;
  }

  function addTracks(list) {
    const have = new Set(state.tracks.map(key));
    const mark = undoMark();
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
    if (added) undoCommit(mark, `added ${added} song${added === 1 ? '' : 's'}`);
    const skipped = list.length - added;
    if (list.length > 1 || skipped) log(`Added ${added} song${added === 1 ? '' : 's'}${skipped ? `, ${skipped} already on the list` : ''}.`);
    else if (added && !isDesktop) log(`Added "${[list[0].artist, list[0].title].filter(Boolean).join(' - ') || list[0].filename || 'the song'}".`);
    return added;
  }

  // ---------- YouTube Music ----------
  let lastResults = null;   // (put back on the phone after Android closed the app)
  function renderResults(list) {
    const box = $('results');
    lastResults = list;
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
      const prog = popup.start('Reading the link', ['Reading the list', 'Finding the songs on YouTube Music'], { done: 'Songs from the link added' });
      let r;
      try {
        deskJob.arm('Getting the songs from the link', { now: true });
        try {
          r = await H.resolve(url, (m, k) => log(m, k), ...(isDesktop ? [] : [prog]));
        } finally {
          deskJob.end();
        }
      } finally {
        popup.close();
      }
      const list = Array.isArray(r) ? r : (r && r.tracks) || [];
      ((r && r.notes) || []).forEach((n) => log(n));
      if (!list.length) throw new Error('No songs found at that link');
      addTracks(list);
      $('linkBox').value = '';
    }, btn, `read the link ${url}`);
  });

  // ---------- my files ----------
  async function addPhoneSongs(given) {
    const prog = popup.start('Adding songs from this phone', ['Reading the songs', 'Copying them into the app, so they keep playing after you switch apps'], { hideable: true, done: 'Songs added' });
    try {
      addTracks(await H.pickFiles(prog, given));
    } finally {
      popup.close();
    }
  }
  $('btnAddFiles').addEventListener('click', (e) => guard(async () => {
    if (isDesktop) return addTracks(await H.pickFiles());
    return addPhoneSongs();
  }, e.currentTarget, 'add the songs'));
  $('btnAddFolder').addEventListener('click', (e) => guard(async () => {
    log('Reading the folder…');
    addTracks(await H.pickFolder());
  }, e.currentTarget, 'add the folder'));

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

  // Play/pause, a seek bar and the time, always showing and always under the picture (a video's own controls go
  // over it and hide after a few seconds, so there was nothing to seek with while it played).
  function mediaBar(m, opts = {}) {
    const bar = el('div', 'media-bar');
    const btn = el('button', 'mb-play', '❚❚');
    btn.type = 'button';
    btn.title = 'Pause';
    const now = el('span', 'mb-time', '0:00');
    const seek = document.createElement('input');
    seek.type = 'range';
    seek.className = 'mb-seek';
    seek.min = '0';
    seek.max = '0';
    seek.step = 'any';
    seek.value = '0';
    seek.setAttribute('aria-label', 'Seek');
    const len = el('span', 'mb-time', '0:00');
    let dragging = false;
    const fmt = (x) => N.fmtTime(Math.max(0, Math.floor(x || 0)));
    const draw = () => {
      const d = Number.isFinite(m.duration) ? m.duration : 0;
      if (String(d) !== seek.max) seek.max = String(d);
      if (!dragging) seek.value = String(m.currentTime || 0);
      now.textContent = fmt(dragging ? Number(seek.value) : m.currentTime);
      len.textContent = d ? fmt(d) : '–:––';
      const pct = d ? (Number(seek.value) / d) * 100 : 0;
      seek.style.setProperty('--done', `${pct}%`);
      const playing = !m.paused && !m.ended;
      btn.textContent = playing ? '❚❚' : '▶';
      btn.title = playing ? 'Pause' : 'Play';
    };
    btn.addEventListener('click', () => {
      if (m.paused || m.ended) {
        if (opts.onPlay) opts.onPlay();
        else m.play().catch(() => {});
      } else m.pause();
    });
    seek.addEventListener('input', () => {
      dragging = true;
      draw();
    });
    seek.addEventListener('change', () => {
      dragging = false;
      if (Number.isFinite(m.duration)) m.currentTime = Number(seek.value);
      draw();
    });
    for (const ev of ['timeupdate', 'durationchange', 'loadedmetadata', 'play', 'pause', 'ended', 'seeked']) m.addEventListener(ev, draw);
    bar.append(btn, now, seek, len);
    draw();
    return bar;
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
    v.controls = false;   // (the bar under it instead: always there, never over the picture)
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
      } else {
        const code = v.error ? v.error.code : 0;
        const ext = (/\.([A-Za-z0-9]{1,5})$/.exec(t.filename || t.path || '') || ['', ''])[1].toUpperCase();
        const why = { 2: "the file couldn't be read", 3: "the video in it couldn't be decoded (it may use a codec like HEVC or AV1)", 4: `this player can't play ${ext ? `${ext} files like this one` : 'this kind of file'}` }[code];
        note.textContent = `This file can't be played here${why ? `: ${why}` : ''}, but Lazy Mixtape Maker can still use it.`;
      }
    });
    v.src = m.url;
    box.append(v, mediaBar(v));
  }

  $('playerClose').addEventListener('click', stopPreview);

  // ---------- undo ----------
  // Every change to the song list can be undone, and redone: adding, removing, moving and clearing songs, saving a
  // song's info box, removing duplicates, renaming the mix. Each step keeps the list as it was (the songs
  // themselves are shared, so a step costs next to nothing) and the covers it used. On the phone the history is
  // also kept in a file when the app is put away, so it's still there if Android closes the app.
  const undo = { past: [], future: [], max: 50, nameBefore: undefined, toastTimer: null };
  const songName = (t) => (t ? `"${[N.cleanArtist(t.artist), t.title].filter(Boolean).join(' - ') || t.filename || 'a song'}"` : 'a song');
  function undoMark() {
    const covers = {};
    for (const t of state.tracks) if (t.cover && state.covers[t.cover]) covers[t.cover] = state.covers[t.cover];
    return { tracks: state.tracks.slice(), name: state.name, covers };
  }
  function undoCommit(mark, label) {
    undo.past.push({ ...mark, label });
    if (undo.past.length > undo.max) undo.past.shift();
    undo.future = [];
    undoButtons();
  }
  function undoPoint(label) {
    undoCommit(undoMark(), label);
  }
  function undoClear() {
    undo.past = [];
    undo.future = [];
    undoButtons();
  }
  // every song an undo or redo could bring back (the phone keeps their files until then)
  function undoTracks() {
    const seen = new Set();
    const out = [];
    for (const st of [...undo.past, ...undo.future]) for (const t of st.tracks) if (!seen.has(t)) { seen.add(t); out.push(t); }
    return out;
  }
  function undoButtons() {
    const u = $('btnUndo');
    const r = $('btnRedo');
    if (!u) return;
    const last = undo.past[undo.past.length - 1];
    const next = undo.future[undo.future.length - 1];
    u.disabled = !last;
    r.disabled = !next;
    u.title = last ? `Undo ${last.label}` : 'Nothing to undo';
    r.title = next ? `Redo ${next.label}` : 'Nothing to redo';
  }
  async function undoGo(back) {
    const from = back ? undo.past : undo.future;
    const to = back ? undo.future : undo.past;
    const step = from.pop();
    if (!step) return;
    to.push({ ...undoMark(), label: step.label });
    state.tracks = step.tracks.slice();
    state.name = step.name || '';
    $('mixName').value = state.name;
    Object.assign(state.covers, step.covers || {});
    // covers kept only as files (the phone, after Android closed the app)
    const missing = [...new Set(state.tracks.map((t) => t.cover).filter((k) => k && !state.covers[k]))];
    if (missing.length && H.autoloadCovers) Object.assign(state.covers, await H.autoloadCovers(missing).catch(() => ({})));
    renderTracks();
    saveDraft();
    undoButtons();
    hideUndoToast();
    log(`${back ? 'Undid' : 'Redid'} ${step.label}.`);
  }
  function undoToast(text) {
    const box = $('undoToast');
    $('undoToastText').textContent = text;
    box.classList.remove('hidden');
    clearTimeout(undo.toastTimer);
    undo.toastTimer = setTimeout(hideUndoToast, 7000);
  }
  function hideUndoToast() {
    clearTimeout(undo.toastTimer);
    $('undoToast').classList.add('hidden');
  }
  $('btnUndo').addEventListener('click', () => guard(() => undoGo(true), null, 'undo'));
  $('btnRedo').addEventListener('click', () => guard(() => undoGo(false), null, 'redo'));
  $('undoToastBtn').addEventListener('click', () => guard(() => undoGo(true), null, 'undo'));
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    const tgt = e.target;
    if (tgt && (tgt.isContentEditable || /^(input|textarea|select)$/i.test(tgt.tagName))) return;   // (their own undo)
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault();
    guard(() => undoGo(k === 'z' && !e.shiftKey), null, 'undo');
  });
  // The phone keeps the history in a file (written when the app is put away), as a pool of songs and, for each
  // step, which of them in which order, so a 300-song list doesn't take 300 songs per step.
  function undoPack() {
    const pool = [];
    const at = new Map();
    const ref = (t) => {
      if (!at.has(t)) {
        at.set(t, pool.length);
        pool.push(t);
      }
      return at.get(t);
    };
    const enc = (st) => ({ label: st.label, name: st.name || '', list: st.tracks.map(ref) });
    return { v: 1, now: state.tracks.map((t) => t.id).join(','), past: undo.past.slice(-20).map(enc), future: undo.future.slice(-20).map(enc), pool };
  }
  function undoUnpack(doc) {
    if (!doc || doc.v !== 1 || !Array.isArray(doc.pool) || doc.now !== state.tracks.map((t) => t.id).join(',')) return false;
    // (the songs on the list now are the same objects as in the history, so unchanged ones stay shared)
    const byId = new Map(state.tracks.map((t) => [t.id, t]));
    const pool = doc.pool.map((t) => {
      const cur = byId.get(t && t.id);
      return cur && JSON.stringify(cur) === JSON.stringify(t) ? cur : t;
    });
    const dec = (st) => ({ label: String(st.label || 'a change'), name: st.name || '', covers: {}, tracks: (st.list || []).map((i) => pool[i]).filter(Boolean) });
    undo.past = (doc.past || []).map(dec);
    undo.future = (doc.future || []).map(dec);
    undoButtons();
    return true;
  }
  async function keepUndo() {
    if (isDesktop || !H.keepUndo || !ui.ready) return;
    try {
      await H.keepUndo(JSON.stringify(undoPack()));
    } catch (e) { /* only a convenience */ }
  }
  async function restoreUndo() {
    if (isDesktop || !H.readUndo) return;
    try {
      const text = await H.readUndo();
      if (text) undoUnpack(JSON.parse(text));
    } catch (e) { /* starts afresh */ }
  }

  // ---------- tracklist ----------
  let dragFrom = -1;


  // ---------- song info: cover, title, artist, remove vocals (like Lazy Mixtape Maker's own Song info box) ----------
  function coverUrl(key) {
    return key && state.covers[key] ? `data:image/jpeg;base64,${state.covers[key]}` : '';
  }

  // The song list shows each cover as a small copy (128 pixels), made once when its row comes into view, so a long
  // list doesn't hold hundreds of full-size pictures (each about 1.4 MB once drawn), which on a phone made Android
  // close the app sooner while it was in the background.
  const small = { made: new Map(), want: new Map(), busy: false, seen: null };
  function smallCover(key, img) {
    const got = small.made.get(key);
    if (got) {
      img.src = got;
      return;
    }
    if (!small.seen && 'IntersectionObserver' in window) {
      small.seen = new IntersectionObserver((ents) => {
        for (const e of ents) {
          if (!e.isIntersecting) continue;
          small.seen.unobserve(e.target);
          const k = e.target.dataset.cover;
          if (!small.want.has(k)) small.want.set(k, []);
          small.want.get(k).push(e.target);
        }
        makeSmallCovers();
      }, { rootMargin: '600px 0px' });
    }
    img.dataset.cover = key;
    if (small.seen) small.seen.observe(img);
    else img.src = coverUrl(key);
  }
  async function makeSmallCovers() {
    if (small.busy) return;
    small.busy = true;
    try {
      while (small.want.size) {
        const [key, imgs] = small.want.entries().next().value;
        small.want.delete(key);
        let url = small.made.get(key);
        if (!url && state.covers[key]) {
          url = await shrinkCover(state.covers[key], 128).catch(() => '');
          if (!url) url = coverUrl(key);   // (couldn't be made smaller: the cover as it is)
          small.made.set(key, url);
        }
        for (const im of imgs) if (url && im.dataset.cover === key) im.src = url;
      }
    } finally {
      small.busy = false;
    }
  }
  async function shrinkCover(b64, size) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'image/jpeg' });
    const pic = await createImageBitmap(blob);
    const side = Math.min(pic.width, pic.height);   // the middle square, as the list shows it
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(pic, (pic.width - side) / 2, (pic.height - side) / 2, side, side, 0, 0, size, size);
    if (pic.close) pic.close();
    return c.toDataURL('image/jpeg', 0.85);
  }

  function coverThumb(t) {
    const box = el('span', 'cover-thumb');
    const mine = !!(t.cover && state.covers[t.cover]);
    const src = mine ? '' : t.cover ? coverUrl(t.cover) : t.cover === '' ? '' : t.thumbnail || '';
    if (src || mine) {
      const img = document.createElement('img');
      if (mine) smallCover(t.cover, img);
      else {
        img.src = src;
        img.loading = 'lazy';
      }
      img.alt = '';
      img.onerror = () => img.remove();
      box.appendChild(img);
    } else box.textContent = t.cover === '' ? '' : '♪';
    if (t.cover) box.classList.add('mine');
    return box;
  }

  // SHA-1, for the picture's key (the first 16 hex digits, as Lazy Mixtape Maker names them).
  async function sha1Hex(bytes) {
    if (window.crypto && crypto.subtle) {
      try {
        const h = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
        return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
      } catch (e) { /* fall through to the plain version */ }
    }
    const w = new Uint32Array(80);
    let [a0, b0, c0, d0, e0] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
    const len = bytes.length;
    const total = (((len + 8) >> 6) + 1) << 6;
    const m = new Uint8Array(total);
    m.set(bytes);
    m[len] = 0x80;
    const dv = new DataView(m.buffer);
    dv.setUint32(total - 4, (len * 8) >>> 0);
    dv.setUint32(total - 8, Math.floor((len * 8) / 0x100000000));
    const rol = (x, n) => (x << n) | (x >>> (32 - n));
    for (let o = 0; o < total; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
      let [a, b, c, d, e] = [a0, b0, c0, d0, e0];
      for (let i = 0; i < 80; i++) {
        const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
        const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
        const t = (rol(a, 5) + f + e + k + w[i]) >>> 0;
        [e, d, c, b, a] = [d, c, rol(b, 30) >>> 0, a, t];
      }
      a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0; e0 = (e0 + e) >>> 0;
    }
    return [a0, b0, c0, d0, e0].map((x) => x.toString(16).padStart(8, '0')).join('');
  }

  function b64OfBytes(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  // Any picture -> the small JPEG Lazy Mixtape Maker keeps (fits in 600 x 600, quality 88), with its key.
  function toCover(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const g = c.getContext('2d');
        g.fillStyle = '#000';
        g.fillRect(0, 0, c.width, c.height);   // see-through PNGs get a black background, as a JPEG can't be see-through
        g.drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(async (blob) => {
          if (!blob) return reject(new Error('That picture could not be turned into a cover'));
          const bytes = new Uint8Array(await blob.arrayBuffer());
          resolve({ key: (await sha1Hex(bytes)).slice(0, 16), b64: b64OfBytes(bytes) });
        }, 'image/jpeg', 0.88);
      };
      img.onerror = () => reject(new Error("That file isn't a picture the helper can read"));
      img.src = src;
    });
  }

  const info = { index: -1, cover: undefined, pending: {}, ownCover: null, token: 0, found: null, chosen: -1 };

  function showInfoCover() {
    const t = state.tracks[info.index];
    const img = $('infoCoverImg');
    const note = $('infoCoverNote');
    let src = '';
    let text = '';
    if (info.cover === '') text = 'No cover';
    else if (info.cover) src = info.pending[info.cover] ? `data:image/jpeg;base64,${info.pending[info.cover]}` : coverUrl(info.cover);
    else if (info.ownCover) src = `data:image/jpeg;base64,${info.ownCover}`;
    else if (t && t.source === 'youtube' && t.thumbnail) {
      src = t.thumbnail;
      text = "YouTube's picture";
    } else text = t && (t.source === 'device' || !isDesktop) ? 'The cover inside the song file' : 'This file has no cover';
    img.classList.toggle('hidden', !src);
    if (src) img.src = src;
    note.textContent = text;
    $('infoCoverBox').classList.toggle('empty', !src);
    $('infoNoCover').classList.toggle('active', info.cover === '');
    $('infoOwnCover').classList.toggle('active', info.cover === undefined);
  }

  // The song's own file, by the name it had where it came from (never the name of the app's private copy, which the
  // phone keeps under a made-up name): a song from a pack or a project keeps its original name too.
  function showFileName(t) {
    const box = $('infoFileName');
    box.textContent = '';
    let label = 'FILE';
    let text = t.filename || (t.path ? String(t.path).split(/[\\/]/).pop() : '');
    if (t.source === 'youtube') {
      label = 'YOUTUBE';
      text = t.url || (t.videoId ? `https://music.youtube.com/watch?v=${t.videoId}` : '');
    }
    if (!text) return;
    const where = { device: isDesktop ? 'on the phone' : 'on this phone', local: isDesktop ? '' : 'on the computer', lmm: 'in the Lazy Mixtape Maker project' }[t.source] || '';
    box.append(el('b', '', label), text);
    box.title = where ? `${text} (${where})` : text;
  }

  // ---------- "Make smaller": a re-encoded copy of a song's own video, or of a clip (0.9.2) ----------
  // The copy is made now; the song uses it once Save is pressed in the box (Cancel leaves the song as it was).
  // The original file is never changed.
  function shrinkableSong(t) {
    if (!H.shrinkVideo || !t || !isVideoSong(t)) return false;
    if (isDesktop) return (t.source === 'local' && !!t.path) || (t.source === 'device' && !!t.computerPath);
    return t.source === 'device';
  }
  function showShrink() {
    const t = state.tracks[info.index];
    $('infoShrinkRow').classList.toggle('hidden', !shrinkableSong(t));
    const c = vis.choice === '@clip' && vis.clip;
    $('visShrink').classList.toggle('hidden', !H.shrinkVideo || !c || !!c.youtube || (isDesktop && !c.path && !c.computerPath));
  }
  // what changes on the song when it uses the smaller copy
  function shrunkFields(t, f) {
    // (packed: the song's place in a pack it came from is the original's, not the copy's)
    const out = { filename: f.filename, size: f.size, packed: undefined };
    if (isDesktop && t.source === 'local') out.path = f.path;
    if (isDesktop && t.source === 'device') out.computerPath = f.path;
    return out;
  }
  const fmtSize = (n) => window.HelperSongPack.sizeText(n);
  async function shrinkNow(which) {
    const t = state.tracks[info.index];
    if (!t) return;
    const clip = which === 'clip';
    const src = clip ? vis.clip : { ...t, ...(info.file ? shrunkFields(t, info.file) : {}) };
    if (!src) return;
    const name = clip ? src.filename : (info.file ? info.file.filename : t.filename || songName(t));
    const arg = isDesktop
      ? { kind: which, file: clip ? src.path || src.computerPath : (src.source === 'device' ? src.computerPath : src.path) }
      : { kind: which, track: clip ? null : src, clip: clip ? src : null };
    const tok = info.token;
    let r;
    if (isDesktop) {
      deskJob.arm(`Making ${name} smaller`, { stoppable: true, now: true });
      try {
        r = await H.shrinkVideo(arg);
      } finally {
        deskJob.end();
      }
    } else {
      const prog = popup.start(`Making ${name} smaller`, ['Getting the video ready', 'Re-encoding the video'], { done: 'Video made smaller' });
      const stop = $('progStop');
      stop.classList.remove('hidden');
      stop.disabled = false;
      stop.textContent = 'Stop';
      stop.onclick = () => {
        stop.disabled = true;
        stop.textContent = 'Stopping…';
        guard(() => H.stopShrink());
      };
      try {
        r = await H.shrinkVideo(arg, prog);
      } finally {
        stop.classList.add('hidden');
        popup.close();
      }
    }
    if (!r) return;
    const noteBox = clip ? $('visNote') : $('infoShrinkNote');
    if (r.kept === 'original') {
      const why = r.after
        ? `Re-encoded, it came out ${fmtSize(r.after)}, and the original is ${fmtSize(r.before)}, so the original stays.`
        : `At ${fmtSize(r.before)} it's already packed about as tightly as a re-encode would make it, so making it smaller would mostly blur the picture. It stays as it is.`;
      log(`${name} is already about as small as it gets. ${why}`);
      noteBox.textContent = `Already about as small as it gets. ${why}`;
      return;
    }
    if (tok !== info.token) {
      log(`Made ${name} smaller (${fmtSize(r.before)} to ${fmtSize(r.size)}), but its song info box was closed meanwhile, so the song still uses the original. Press "Make smaller" again to use the copy: it's made already.`);
      return;
    }
    const what = `${fmtSize(r.before)} to ${fmtSize(r.size)} (${r.codec}${r.width && r.height ? `, ${Math.min(r.width, r.height)}p` : ''})`;
    if (clip) {
      const { computerPath, url, packed, ...rest } = vis.clip;
      vis.clip = { ...rest, filename: r.filename, size: r.size, ...(r.path ? { path: r.path } : {}), url: r.url || '' };
      await showVisual();
    } else {
      info.file = { filename: r.filename, size: r.size, path: r.path || '' };
      showFileName({ ...t, ...shrunkFields(t, info.file) });
    }
    noteBox.textContent = `Made smaller: ${what}. Press Save to use it; the original file isn't changed.`;
    log(`Made ${name} smaller: ${what}. The ${clip ? 'clip' : 'song'} uses the smaller copy once you press Save in its box; the original file isn't changed.${r.note ? ` ${r.note}` : ''}`, 'good');
  }
  $('infoShrink').addEventListener('click', (e) => guard(() => shrinkNow('song'), e.currentTarget, 'make the video smaller'));
  $('visShrink').addEventListener('click', (e) => guard(() => shrinkNow('clip'), e.currentTarget, 'make the clip smaller'));

  // (again: the box as it was when the phone app was put away and Android closed it, its changes still unsaved)
  async function openInfo(i, again) {
    const t = state.tracks[i];
    if (!t) return;
    Object.assign(info, { index: i, cover: t.cover, pending: {}, ownCover: null, token: info.token + 1, found: null, chosen: -1, file: null });
    $('infoShrinkNote').textContent = '';
    ytSearchToken++;   // an earlier song's music video search is left behind
    vis.ytFound = null;
    $('visYtFound').classList.add('hidden');
    $('visYtResults').textContent = '';
    const tok = info.token;
    $('infoTitle').value = t.title || '';
    $('infoArtist').value = t.artist || '';
    $('infoNoVocals').checked = !!t.noVocals;
    $('infoResults').textContent = '';
    $('infoFind').disabled = false;
    $('infoBack').classList.toggle('hidden', !again);
    showFileName(t);
    if (again) {
      $('infoTitle').value = again.title ?? $('infoTitle').value;
      $('infoArtist').value = again.artist ?? $('infoArtist').value;
      $('infoNoVocals').checked = !!again.noVocals;
      info.cover = again.cover === 'own' ? undefined : again.cover;
      info.pending = again.pending || {};
      if (Array.isArray(again.found)) showInfoMatches(again.found, tok, again.chosen);
    }
    $('infoOriginal').textContent = isDesktop
      ? (state.project ? 'Saved into the Lazy Mixtape Maker project with your other changes.' : 'Written into the song files in the mixtape folder (never into your own files).')
      : 'Carried to the computer in the song pack, cover pictures included.';
    showInfoCover();
    const d = $('infoDlg');
    d.returnValue = '';
    d.showModal();
    openVisual(t, again).catch((e) => log(e.message || String(e), 'err'));
    if (isDesktop && (t.source === 'local' || t.source === 'lmm')) {
      const b64 = await H.fileCover(t, state.project && state.project.file).catch(() => null);
      if (tok === info.token) {
        info.ownCover = b64;
        showInfoCover();
        showCard(t);
      }
    }
  }

  // (the phone uses Android's own picker, so the picture still arrives if Android closes the app meanwhile)
  async function useCoverFile(f) {
    if (!f) return;
    // read as a data: address (the window's safety rules don't let pictures load from blob: addresses)
    const url = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error("That picture couldn't be read"));
      r.readAsDataURL(f);
    });
    const c = await toCover(url);
    info.pending[c.key] = c.b64;
    info.cover = c.key;
    showInfoCover();
    uiSoon(0);
  }
  $('infoPick').addEventListener('click', () => {
    if (H.pickOne) {
      const t = state.tracks[info.index];
      guard(async () => useCoverFile(await H.pickOne('image/*', 'cover', { track: t && t.id })), null, 'use that picture');
      return;
    }
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.addEventListener('change', () => guard(() => useCoverFile(inp.files && inp.files[0])));
    inp.click();
  });
  $('infoNoCover').addEventListener('click', () => { info.cover = ''; showInfoCover(); showCard(state.tracks[info.index]); });
  $('infoOwnCover').addEventListener('click', () => { info.cover = undefined; showInfoCover(); showCard(state.tracks[info.index]); });

  $('infoFind').addEventListener('click', (e) => guard(async () => {
    const t = state.tracks[info.index];
    const box = $('infoResults');
    box.textContent = '';
    box.appendChild(el('p', 'hint', 'Looking it up…'));
    const tok = info.token;
    let found;
    try {
      found = await H.findSongInfo({ title: $('infoTitle').value, artist: $('infoArtist').value, duration: t ? t.duration : 0 });
    } catch (err) {
      if (tok === info.token) box.textContent = '';
      throw err;
    }
    if (tok !== info.token) return;
    showInfoMatches(found, tok, -1);
  }, e.currentTarget));

  function showInfoMatches(found, tok, chosen) {
    const box = $('infoResults');
    info.found = found;
    info.chosen = chosen;
    box.textContent = '';
    if (!found.length) {
      box.appendChild(el('p', 'hint', 'No matches. Try a shorter title, or fix the artist, and look again.'));
      return;
    }
    box.appendChild(el('p', 'hint', 'Pick the right one. Its title, artist and cover go into the boxes above; nothing is kept until you press Save.'));
    found.forEach((r, n) => {
      const row = el('div', 'info-match');
      const pic = el('span', 'cover-thumb');
      if (r.thumb) {
        const im = document.createElement('img');
        im.src = r.thumb;
        im.alt = '';
        im.loading = 'lazy';
        im.onerror = () => im.remove();
        pic.appendChild(im);
      }
      const txt = el('div', 'info');
      txt.append(el('div', 'title', r.title), el('div', 'sub', [r.artist, r.album, r.year, r.duration ? N.fmtTime(r.duration) : '', r.from].filter(Boolean).join(' · ')));
      const use = el('button', 'small', 'Use this');
      use.type = 'button';
      if (n === chosen) row.classList.add('chosen');
      use.addEventListener('click', () => guard(async () => {
        $('infoTitle').value = r.title;
        $('infoArtist').value = r.artist;
        box.querySelectorAll('.info-match').forEach((x) => x.classList.remove('chosen'));
        row.classList.add('chosen');
        info.chosen = n;
        if (r.cover) {
          use.textContent = 'Getting the cover…';
          try {
            const im = await H.coverImage(r.cover);
            const c = await toCover(`data:${im.type || 'image/jpeg'};base64,${im.b64}`);
            if (tok !== info.token) return;
            info.pending[c.key] = c.b64;
            info.cover = c.key;
            showInfoCover();
          } finally {
            use.textContent = 'Use this';
          }
        }
      }, use));
      row.append(pic, txt, use);
      box.appendChild(row);
    });
  }

  $('infoDlg').addEventListener('close', () => {
    const d = $('infoDlg');
    const t = state.tracks[info.index];
    info.token++;
    closeVisual();
    if (d.returnValue !== 'save' || !t) return;
    const title = $('infoTitle').value.trim() || t.title;   // like Lazy Mixtape Maker: an empty title keeps the old one
    const artist = $('infoArtist').value.trim();
    const next = { ...t, noVocals: $('infoNoVocals').checked };
    if (!next.noVocals) delete next.noVocals;
    // the smaller copy of the song's video made in this box ("Make this video smaller")
    if (info.file) Object.assign(next, shrunkFields(t, info.file));
    const changed = title !== t.title || artist !== (t.artist || '') || info.cover !== t.cover;
    if (changed || t.infoEdited) {
      Object.assign(next, { infoEdited: true, title, artist });
      if (info.cover === undefined) delete next.cover;
      else next.cover = info.cover;
      if (info.cover && info.pending[info.cover]) state.covers[info.cover] = info.pending[info.cover];
    }
    delete next.visual;
    delete next.clip;
    if (vis.choice === '@clip' && vis.clip) {
      next.visual = '@clip';
      const { url, ...clip } = vis.clip;
      next.clip = clip;
    } else if (vis.choice && vis.choice !== '@clip') next.visual = vis.choice;
    // a visual of your own travels with the session, so the phone, another computer and the mix have its code
    if (next.visual && !next.visual.startsWith('@') && vis.lib) {
      const own = V.embedFor([next], vis.lib);
      Object.assign(state.shaders, own);
    }
    if (H.keepClip && next.visual === '@clip') H.keepClip(next.clip);
    const flat = (o) => JSON.stringify(o, Object.keys(o).sort());
    if (flat(next) === flat(t) && JSON.stringify(next.clip || null) === JSON.stringify(t.clip || null)) return;   // (nothing changed: no undo step)
    undoPoint(`the song info for ${songName(t)}`);
    state.tracks[info.index] = next;
    renderTracks();
    saveDraft();
  });


  // ---------- the song's visual in Lazy Mixtape Maker's video ----------
  // Lazy Mixtape Maker shows a visual behind each song when it makes a video of the mix. Here you can pick it for a
  // song: a visual from its library (the built-in ones and the ones you added), the song's own video, or a video
  // clip of your own. Shadertoy visuals play live in the preview; MilkDrop and Jaguar CD ones need Lazy Mixtape
  // Maker's own engines, so the preview says so (and shows the Jaguar's still picture where it can).
  const V = window.HelperVisuals;
  const vis = { own: [], media: {}, loaded: false, lib: null, found: false, where: '', vlm: false, view: null,
    choice: '', clip: null, token: 0, audio: null, ctx: null, playing: false, ytFound: null };

  async function visualsLibrary(force) {
    if (!vis.loaded || force) {
      try {
        const r = H.visualsLibrary ? await H.visualsLibrary() : { shaders: [] };
        vis.own = r.shaders || [];
        vis.media = r.media || {};
        vis.found = !!r.found;
        vis.where = r.dataDir || r.from || '';
        vis.vlm = !!r.vlmThumbs;
      } catch (e) {
        vis.own = [];
      }
      vis.loaded = true;
    }
    vis.lib = V.library(vis.own, state.shaders, vis.media);
    return vis.lib;
  }

  // The visuals of your own that the songs use, to travel with the session (with whatever pictures are at hand).
  function usedShaders() {
    const lib = vis.lib || V.library([], state.shaders, {});
    return { ...state.shaders, ...V.embedFor(state.tracks, lib) };
  }

  function visualText(t) {
    if (!t.visual) return '';
    return V.rowLabel(t, vis.lib || V.library([], state.shaders, {}));
  }

  function isVideoSong(t) {
    return t.kind === 'video' || N.isVideo(t.path || t.filename || '');
  }

  function fillVisualSelect(t) {
    const sel = $('visSelect');
    sel.textContent = '';
    const opt = (value, text) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = text;
      return o;
    };
    sel.appendChild(opt('', 'Let Lazy Mixtape Maker choose'));
    if (isVideoSong(t) || vis.choice === '@video') sel.appendChild(opt('@video', "▶ This song's own video"));
    const yt = !!(vis.clip && vis.clip.youtube);
    sel.appendChild(opt('@clip', vis.clip && !yt ? `▶ Video clip: ${vis.clip.filename}` : '▶ A video clip of mine…'));
    sel.appendChild(opt('@yt', yt ? `▶ YouTube video: ${vis.clip.ytTitle || vis.clip.filename}` : '▶ A YouTube video…'));
    sel.appendChild(opt('@ytfind', '🔎 Find its music video on YouTube…'));
    const lib = vis.lib || V.library([], state.shaders, {});   // (built-ins only until the library is read)
    if (vis.choice && !vis.choice.startsWith('@') && !lib.get(vis.choice)) {
      sel.appendChild(opt(vis.choice, `${vis.choice} (not in Lazy Mixtape Maker on this ${isDesktop ? 'computer' : 'phone'})`));
    }
    for (const g of lib.groups()) {
      const og = document.createElement('optgroup');
      og.label = g.title;
      for (const sh of g.items) og.appendChild(opt(sh.id, V.label(sh)));
      sel.appendChild(og);
    }
    sel.value = vis.choice === '@clip' && yt ? '@yt' : vis.choice;
    updatePickButton();
    if (!$('visList').classList.contains('hidden')) renderVisList();
  }

  // ---------- small pictures of the visuals: the visual picker shows one beside each ----------
  // Lazy Mixtape Maker's built-in Shadertoy visuals and Jaguar CD effects come with the app (renderer/thumbs). Every
  // other visual (the MilkDrop presets, your own, ones you import) is drawn here once, as Lazy Mixtape Maker draws
  // its own pictures (the frame 4 seconds in), and kept, named by what decides its look, so a changed visual gets a
  // new picture.
  //
  // Drawing a picture is heavy work for the graphics chip (a MilkDrop preset is drawn for 4 seconds of music), and
  // while it draws, the window can't redraw itself. So pictures are drawn one at a time, only for the visuals that are
  // on screen in the list, with a pause after each one (longer after a slow one, and while you're scrolling or
  // clicking), and the rest are dropped when the list closes. A visual that can't be drawn is remembered, so it isn't
  // tried again every time the list opens.
  const thumbs = { mem: new Map(), queue: [], queued: new Set(), busy: false, view: null, milk: null, touched: 0, seen: null };
  const NONE_KEY = 'lmmh-thumb-none';
  const noPicture = (() => {
    let set;
    const load = () => {
      if (set) return set;
      try {
        set = new Set(JSON.parse(localStorage.getItem(NONE_KEY) || '[]'));
      } catch (e) {
        set = new Set();
      }
      return set;
    };
    return {
      has: (k) => load().has(k),
      add(k) {
        load().add(k);
        try {
          localStorage.setItem(NONE_KEY, JSON.stringify([...set].slice(-2000)));
        } catch (e) { /* only a hint */ }
      },
    };
  })();
  for (const ev of ['pointerdown', 'wheel', 'keydown', 'touchstart']) window.addEventListener(ev, () => { thumbs.touched = performance.now(); }, { passive: true, capture: true });
  // Pictures for the list's rows only once they're on screen.
  function watchThumb(box, sh) {
    if (!('IntersectionObserver' in window)) {
      wantThumb(sh);
      return;
    }
    if (!thumbs.seen) {
      thumbs.seen = new IntersectionObserver((list) => {
        for (const e of list) {
          if (!e.isIntersecting) continue;
          thumbs.seen.unobserve(e.target);
          const it = (vis.lib || V.library([], state.shaders, {})).get(e.target.dataset.id);
          if (it && e.target.isConnected) wantThumb(it);
        }
      }, { root: $('visItems'), rootMargin: '120px 0px' });
    }
    thumbs.seen.observe(box);
  }
  // The list closed: pictures not drawn yet are left for next time.
  function dropThumbQueue() {
    for (const sh of thumbs.queue) thumbs.queued.delete(thumbKey(sh));
    thumbs.queue.length = 0;
    if (thumbs.seen) thumbs.seen.disconnect();
  }
  function cyrb(str) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }
  function thumbKey(sh) {
    const own = !String(sh.id).startsWith('milk:');
    return cyrb(JSON.stringify([1, sh.kind || 'shadertoy', own ? '' : sh.id, own ? sh.source || '' : '', own ? sh.passes || [] : [],
      V.mediaInputs(sh).map((m) => m.base).sort()]));
  }
  // The picture's address when it's already known ('' when it isn't, null when it can't be drawn).
  function thumbNow(sh) {
    if (!sh) return null;
    if (/^(builtin|vlm):/.test(sh.id)) return `thumbs/${sh.id.replace(/[^A-Za-z0-9-]/g, '_')}.jpg`;
    if (sh.kind !== 'shadertoy' && sh.kind !== 'milkdrop') return null;
    const k = thumbKey(sh);
    if (thumbs.mem.has(k)) return thumbs.mem.get(k);
    return noPicture.has(k) ? null : '';
  }
  // Gets a picture that was drawn before, or has it drawn.
  async function wantThumb(sh) {
    const k = thumbKey(sh);
    if (thumbs.mem.has(k) || thumbs.queued.has(k)) return;
    thumbs.queued.add(k);
    // (Lazy Mixtape Maker's own picture of one of your presets first, then one the helper kept)
    const kept = (sh.kind === 'milkdrop' && H.thumbFromLmm ? await H.thumbFromLmm(sh.id).catch(() => '') : '')
      || (H.thumbGet ? await H.thumbGet(k).catch(() => '') : '');
    if (kept) {
      thumbs.queued.delete(k);
      thumbs.mem.set(k, kept);
      showThumb(sh.id, kept);
      return;
    }
    thumbs.queue.push(sh);
    pumpThumbs();
  }
  async function pumpThumbs() {
    if (thumbs.busy) return;
    thumbs.busy = true;
    try {
      while (thumbs.queue.length) {
        // (wait while you're scrolling or clicking, so the window answers you first)
        while (performance.now() - thumbs.touched < 600) await new Promise((r) => setTimeout(r, 200));
        const sh = thumbs.queue.shift();
        if (!sh) break;
        const k = thumbKey(sh);
        let url = '';
        const t1 = performance.now();
        if (sh.kind === 'milkdrop' && thumbs.milkOff) {
          // (this graphics chip struggled with one already: the rest show their label until the app starts again)
          thumbs.queued.delete(k);
          showThumb(sh.id, null);
          continue;
        }
        try {
          url = await drawThumb(sh);
        } catch (e) {
          url = '';
        }
        const took = performance.now() - t1;
        if (sh.kind === 'milkdrop' && took > 15000) thumbs.milkOff = true;
        thumbs.queued.delete(k);
        thumbs.mem.set(k, url || null);
        if (url && H.thumbPut) await H.thumbPut(k, url).catch(() => false);
        else if (!url) noPicture.add(k);
        showThumb(sh.id, url || null);
        // a pause as long as the picture took (at least a quarter second), so the window can catch up
        await new Promise((r) => setTimeout(r, Math.min(3000, Math.max(250, took))));
        if (window.requestIdleCallback) await new Promise((r) => requestIdleCallback(() => r(), { timeout: 1000 }));
      }
    } finally {
      thumbs.busy = false;
    }
  }
  async function drawThumb(sh) {
    if (sh.kind === 'milkdrop') {
      if (!window.MilkView) return '';
      if (!thumbs.milk) thumbs.milk = window.MilkView.create($('thumbMilk'));
      return thumbs.milk.snapshot(sh, { at: 4, w: 160, h: 90, maxMs: 1000 });
    }
    if (sh.kind && sh.kind !== 'shadertoy') return '';
    if (!window.ShaderView || !window.ShaderView.supported()) return '';
    if (thumbs.view && thumbs.view.lost) thumbs.view = null;
    if (!thumbs.view) thumbs.view = window.ShaderView.create(document.createElement('canvas'));
    let url;
    let free = () => {};
    if (sh._media && Object.keys(sh._media).length) {
      const made = {};
      for (const [n, b64] of Object.entries(sh._media)) {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        made[n.split(/[\\/]/).pop()] = URL.createObjectURL(new Blob([bytes], { type: /\.png$/i.test(n) ? 'image/png' : /\.(mp4|webm|mov|mkv|avi|ogv)$/i.test(n) ? 'video/mp4' : 'image/jpeg' }));
      }
      url = (name) => made[String(name).split(/[\\/]/).pop()] || '';
      free = () => Object.values(made).forEach((u) => URL.revokeObjectURL(u));
    } else url = await mediaResolver(sh);
    try {
      if (thumbs.view.load(sh, url)) return '';
      return await thumbs.view.snapshot({ at: 4, w: 160, h: 90, maxMs: 1500 });
    } finally {
      free();
    }
  }
  function thumbBox(value, inList) {
    const box = el('span', 'vt');
    box.dataset.id = value;
    const icon = { '': 'AUTO', '@video': '▶', '@clip': '▶', '@yt': 'YT' }[value];
    if (icon !== undefined) {
      box.classList.add('icon');
      box.textContent = icon;
      return box;
    }
    const sh = (vis.lib || V.library([], state.shaders, {})).get(value);
    const url = thumbNow(sh);
    if (url) {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = '';
      img.src = url;
      img.onerror = () => { box.textContent = '?'; };
      box.appendChild(img);
    } else if (url === null) {
      box.textContent = sh ? (sh.kind === 'milkdrop' ? 'MILK' : '◈') : '?';
    } else {
      box.classList.add('wait');
      if (inList) watchThumb(box, sh);
      else wantThumb(sh);
    }
    return box;
  }
  function showThumb(id, url) {
    for (const box of document.querySelectorAll('.vt[data-id]')) {
      if (box.dataset.id !== id) continue;
      box.classList.remove('wait');
      box.textContent = '';
      if (url) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = url;
        box.appendChild(img);
      } else box.textContent = '◈';
    }
  }

  // The visual picker: the hidden list of choices (visSelect) shown as rows with their pictures.
  function updatePickButton() {
    const sel = $('visSelect');
    const o = sel.options[sel.selectedIndex];
    const btn = $('visPick');
    const box = btn.querySelector('.vp-thumb');
    box.textContent = '';
    box.appendChild(thumbBox(sel.value));
    btn.querySelector('.vp-name').textContent = o ? o.textContent : '';
  }
  function renderVisList() {
    const sel = $('visSelect');
    const find = $('visFind').value.trim().toLowerCase();
    const items = $('visItems');
    if (thumbs.seen) thumbs.seen.disconnect();
    items.textContent = '';
    const row = (o) => {
      if (find && !o.textContent.toLowerCase().includes(find)) return null;
      const r = el('div', `vi${o.value === sel.value ? ' on' : ''}`);
      r.setAttribute('role', 'option');
      r.tabIndex = 0;
      r.dataset.value = o.value;
      r.append(thumbBox(o.value, true), el('span', 'vn', o.textContent));
      return r;
    };
    for (const c of sel.children) {
      if (c.tagName === 'OPTGROUP') {
        const rows = [...c.children].map(row).filter(Boolean);
        if (!rows.length) continue;
        items.appendChild(el('div', 'vg', c.label));
        rows.forEach((r) => items.appendChild(r));
      } else {
        const r = row(c);
        if (r) items.appendChild(r);
      }
    }
    if (!items.children.length) items.appendChild(el('div', 'hint', 'No visual by that name.'));
  }
  function openVisList(open) {
    $('visList').classList.toggle('hidden', !open);
    $('visPick').setAttribute('aria-expanded', String(!!open));
    if (!open) {
      dropThumbQueue();
      return;
    }
    $('visFind').value = '';
    renderVisList();
    const on = $('visItems').querySelector('.vi.on');
    if (on) on.scrollIntoView({ block: 'center' });
  }
  function chooseVis(value) {
    const sel = $('visSelect');
    openVisList(false);
    if (sel.value === value) return;
    sel.value = value;
    updatePickButton();
    sel.dispatchEvent(new Event('change'));
  }
  $('visPick').addEventListener('click', () => openVisList($('visList').classList.contains('hidden')));
  $('visFind').addEventListener('input', renderVisList);
  $('visItems').addEventListener('click', (e) => {
    const r = e.target.closest('.vi');
    if (r) chooseVis(r.dataset.value);
  });
  $('visItems').addEventListener('keydown', (e) => {
    const r = e.target.closest('.vi');
    if (r && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      chooseVis(r.dataset.value);
    }
  });
  $('visList').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      openVisList(false);
      $('visPick').focus();
    }
  });

  // A Shadertoy preview on a fresh canvas (a canvas whose graphics were taken away can't be drawn on again).
  function freshShaderView(id) {
    const old = $(id);
    const c = old.cloneNode(false);
    old.replaceWith(c);
    return window.ShaderView.create(c);
  }

  // When a preview has drawn frames that are all black, say so on screen with what the graphics reported, so a
  // phone that can't draw these visuals shows why instead of a black box.
  function blackNote(view) {
    if (!view || !view.diagnostics) return '';
    const d = view.diagnostics();
    if (d.lost) return `The ${isDesktop ? 'computer' : 'phone'} took the graphics away from the preview. Pick the visual again to bring it back.`;
    if (!d.probes || d.lit) return '';
    const bits = [`${d.frames} frame${d.frames === 1 ? '' : 's'} drawn`, `${d.size[0]}x${d.size[1]}`];
    if (d.renderer) bits.push(d.renderer);
    if (d.last && d.last.error) bits.push(`WebGL error ${d.last.error}`);
    if (d.error) bits.push(`WebGL error ${d.error}`);
    bits.push(d.floatBuffers ? 'float buffers' : 'no float buffers');
    return `The preview has drawn only black so far (${bits.join(', ')}). If this visual isn't meant to start black, a screenshot of this line helps me fix it.`;
  }

  function stageMode(mode, msg) {
    const st = $('visStage');
    st.classList.remove('shader', 'video', 'still', 'frame', 'milk', 'has-msg-full');
    if (mode) st.classList.add(mode);
    else st.classList.add('has-msg-full');
    $('visMsg').textContent = msg || '';
  }

  function stopStage() {
    if (vis.view) vis.view.stop();
    if (vis.milk) vis.milk.stop();
    const v = $('visVideo');
    v.pause();
    v.removeAttribute('src');
    v.load();
    $('visStill').removeAttribute('src');
    $('visFrame').removeAttribute('src');
  }

  function stopSong() {
    vis.songTok = (vis.songTok || 0) + 1;   // a song still being fetched is left behind, not played
    vis.loading = false;
    $('visBar').textContent = '';
    $('visBar').classList.add('hidden');
    if (vis.songEl && vis.songEl !== $('visVideo')) vis.songEl.pause();
    vis.songEl = null;
    vis.playing = false;
    $('visPlay').classList.remove('on');
    $('visPlay').textContent = '▶ Play the song with it';
    if (vis.audio) {
      vis.audio.pause();
      vis.audio.removeAttribute('src');
      vis.audio.load();
      vis.audio = null;
    }
    const v = $('visVideo');
    v.muted = true;
    if (vis.view) vis.view.setAnalyser(null);
    if (vis.milk) vis.milk.setAnalyser(null);
    runVisual(false);
  }

  // The visual and the song always go together: the visual shows a still frame until the song plays, moves while it
  // plays, and stops when it stops. vis.kind says what's on the stage.
  function runVisual(on) {
    const k = vis.kind;
    if (k === 'shader' && vis.view) {
      if (on) {
        vis.view.setAnalyser(vis.analyser || null);
        vis.view.start();
      } else vis.view.stop();
    } else if (k === 'milk' && vis.milk) {
      if (on) {
        vis.milk.setAnalyser(vis.analyser || null);
        vis.milk.start();
      } else vis.milk.stop();
    } else if (k === 'video' || k === 'own') {
      const v = $('visVideo');
      if (on) v.play().catch(() => {});
      else v.pause();
    } else if (k === 'frame') {
      const f = $('visFrame');
      if (f.contentWindow) f.contentWindow.postMessage(JSON.stringify({ event: 'command', func: on ? 'playVideo' : 'pauseVideo', args: [] }), '*');
    } else if (k === 'gif' && vis.gif) {
      $('visStill').src = on ? `${vis.gif}${vis.gif.includes('?') ? '&' : '?'}t=${Date.now()}` : (vis.gifStill || vis.gif);
    }
  }

  // A paused visual still shows something: the first frame.
  function stillFrame(tok) {
    if (vis.playing) return;
    if (vis.kind === 'shader' && vis.view) {
      vis.view.start();
      requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => {
        if (tok === vis.token && !vis.playing && vis.view) vis.view.stop();
      })));
    } else if (vis.kind === 'milk' && vis.milk) {
      // MilkDrop needs a moment to draw anything
      setTimeout(() => {
        if (tok === vis.token && !vis.playing && vis.milk) vis.milk.stop();
      }, 700);
    } else if (vis.kind === 'video' || vis.kind === 'own') {
      const v = $('visVideo');
      v.addEventListener('loadeddata', () => {
        if (tok === vis.token && !vis.playing) v.currentTime = Math.min(0.5, (v.duration || 1) / 4);
      }, { once: true });
    } else if (vis.kind === 'gif' && vis.gif) {
      const im = new Image();
      im.onload = () => {
        if (tok !== vis.token) return;
        try {
          const c = document.createElement('canvas');
          c.width = im.naturalWidth;
          c.height = im.naturalHeight;
          c.getContext('2d').drawImage(im, 0, 0);
          vis.gifStill = c.toDataURL('image/png');
          if (!vis.playing) $('visStill').src = vis.gifStill;
        } catch (e) {
          // a picture from elsewhere can't be copied: it just loops
        }
      };
      im.src = vis.gif;
    }
  }

  const STILL_NOTE = 'It moves only with the song: press ▶ Play the song with it.';

  // Where a picture or clip a visual uses can be seen (the computer's Lazy Mixtape Maker folder, or what a
  // backup, pack or session brought along).
  async function mediaResolver(sh) {
    const urls = {};
    for (const m of V.mediaInputs(sh)) {
      if (urls[m.base] !== undefined) continue;
      let u = '';
      if (H.visualMedia) u = await H.visualMedia(m.name).catch(() => '');
      if (!u) {
        const b64 = vis.lib.media(m.name);
        if (b64) {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          u = URL.createObjectURL(new Blob([bytes], { type: m.type === 'video' ? 'video/mp4' : /\.png$/i.test(m.base) ? 'image/png' : 'image/jpeg' }));
        }
      }
      urls[m.base] = u;
    }
    return (name) => urls[String(name).split(/[\\/]/).pop()] || '';
  }

  async function songMedia(t) {
    const m = await H.preview(t, state.project && state.project.file);
    return m.embed ? null : m.mediaUrl || m.url;
  }

  // Whether a picture that comes with the app is there (an older build may not have it).
  function imageLoads(url) {
    return new Promise((resolve) => {
      const im = new Image();
      im.onload = () => resolve(true);
      im.onerror = () => resolve(false);
      im.src = url;
    });
  }

  async function showVisual() {
    showShrink();
    vis.kind = '';
    vis.gif = '';
    vis.gifStill = '';
    vis.open = true;
    const tok = vis.token + 1;
    await showVisualNow();
    if (tok !== vis.token) return;
    $('visPlay').disabled = !vis.kind;
    if (!vis.kind) {
      if (vis.playing) stopSong();   // nothing here moves, so the song doesn't play on its own either
      return;
    }
    const songIsVideo = !!vis.playing && vis.songEl === $('visVideo');
    if (vis.playing && (vis.kind === 'own') !== songIsVideo) {
      // the song's own video carries the sound itself: start the song again in the right player
      stopSong();
      await startSong();
    } else if (vis.playing) runVisual(true);
    else {
      stillFrame(tok);
      if (!$('visNote').textContent.includes(STILL_NOTE)) $('visNote').textContent = `${$('visNote').textContent} ${STILL_NOTE}`.trim();
    }
  }

  async function showVisualNow() {
    const t = state.tracks[info.index];
    if (!t) return;
    const tok = ++vis.token;
    stopStage();
    const ytClip = vis.choice === '@clip' && vis.clip && vis.clip.youtube ? vis.clip : null;
    $('visClip').classList.toggle('hidden', vis.choice !== '@clip' || !!ytClip);
    $('visYtRow').classList.toggle('hidden', !ytClip && $('visSelect').value !== '@yt');
    if ($('visYtRow').classList.contains('hidden')) $('visYtFound').classList.add('hidden');
    $('visNote').textContent = '';
    const c = vis.choice;
    if (ytClip) {
      // the downloaded file when this computer (or phone) has one, otherwise YouTube's own player, muted
      let url = '';
      if (ytClip.path || ytClip.packed || ytClip.size) url = H.clipUrl ? await H.clipUrl(ytClip).catch(() => '') : '';
      if (tok !== vis.token) return;
      if (url) {
        const v = $('visVideo');
        v.muted = true;
        v.loop = true;
        v.src = url;
        vis.kind = 'video';
        stageMode('video', '');
      } else {
        const id = V.clipYoutubeId(ytClip);
        $('visFrame').src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=0&mute=1&loop=1&playlist=${id}&controls=0&playsinline=1&rel=0&modestbranding=1&enablejsapi=1`;
        vis.kind = 'frame';
        stageMode('frame', '');
      }
      $('visNote').textContent = isDesktop
        ? 'The video loops, silent, for as long as the song plays. The helper downloads it as an MP4 into the mix\'s "clips" folder when you build the mixtape or save the project.'
        : 'The video loops, silent, for as long as the song plays. The computer downloads it as an MP4 and keeps it with the mix when it builds the mixtape or saves the project.';
      return;
    }
    if (!c) {
      stageMode('', 'Lazy Mixtape Maker picks a visual for this song when it makes the video, leaning on how lively the song is.'
        + (isVideoSong(t) ? ' This song is a video, so it shows its own picture unless you choose something here.' : ''));
      if (!vis.found) {
        $('visNote').textContent = isDesktop
          ? "Only the built-in visuals are listed: Lazy Mixtape Maker's own folder of visuals wasn't found on this computer."
          : 'Only the built-in visuals are listed. For the ones you added to Lazy Mixtape Maker, export them there and open the .lmmshaders file with "Open session", or open a pack saved on your computer.';
      }
      return;
    }
    if (c === '@video' || c === '@clip') {
      const fname = c === '@clip' ? (vis.clip && vis.clip.filename) || 'the clip' : t.filename || (t.path ? String(t.path).split(/[\\/]/).pop() : '') || "the song's video";
      const fsize = c === '@clip' ? (vis.clip && vis.clip.size) || 0 : t.size || 0;
      const sizeText = fsize ? ` (${fsize >= 1e9 ? `${(fsize / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(fsize / 1e6))} MB`})` : '';
      // a big video from a pack takes a moment to get ready: say so rather than show a black box
      stageMode('', `Loading the video ${fname}${sizeText}…`);
      let url = '';
      let why = '';
      const getUrl = async () => (c === '@clip' ? (vis.clip ? (vis.clip.url || (H.clipUrl ? await H.clipUrl(vis.clip) : '')) : '') : songMedia(t));
      try {
        url = await getUrl();
      } catch (e) {
        url = '';
        why = e.message || String(e);
      }
      if (tok !== vis.token) return;
      if (!url) {
        stageMode('', why || (c === '@clip'
          ? (vis.clip ? `The clip "${vis.clip.filename}" isn't on this ${isDesktop ? 'computer' : 'phone'} right now, so it can't be shown. Choose it again to see it.` : 'Choose a video clip. It plays on a loop, without its sound, while this song plays.')
          : "The song's own video can't be shown here, but Lazy Mixtape Maker will use it."));
        return;
      }
      const v = $('visVideo');
      v.muted = true;
      v.loop = c === '@clip';
      v.preload = 'auto';
      v.src = url;
      vis.kind = c === '@clip' ? 'video' : 'own';
      const shown = () => { if (tok === vis.token && vis.kind) stageMode('video', ''); };
      if (v.readyState >= 2) shown();
      else v.addEventListener('loadeddata', shown, { once: true });
      let retried = false;
      v.onerror = async () => {
        if (tok !== vis.token) return;
        const code = v.error ? v.error.code : 0;
        // a read that broke off: get the file again, once
        if (!retried && (code === 2 || code === 1)) {
          retried = true;
          try {
            const again = await getUrl();
            if (tok === vis.token && again) {
              v.src = again;
              return;
            }
          } catch (e) { /* says why below */ }
        }
        if (tok !== vis.token) return;
        const ext = (/\.([A-Za-z0-9]{1,5})$/.exec(fname) || ['', ''])[1].toUpperCase();
        const reason = {
          2: `the ${isDesktop ? 'computer' : 'phone'} couldn't read the file`,
          3: `the ${isDesktop ? 'computer' : 'phone'} couldn't decode the video in it (it may use a codec this ${isDesktop ? 'computer' : 'phone'}'s player doesn't have, like HEVC or AV1)`,
          4: `this ${isDesktop ? 'computer' : 'phone'}'s player can't play ${ext ? `${ext} files` : 'this kind of file'}${/^(MKV|AVI|WMV|FLV|MOV)$/.test(ext) ? ' (an MP4 copy of it would play)' : ' with the codec this one uses (HEVC and AV1 often don\'t play on phones; an H.264 MP4 copy would)'}`,
        }[code] || 'the player stopped with no reason given';
        stageMode('', `${fname}${sizeText} can't be played in the preview: ${reason}${v.error && v.error.message ? ` [${v.error.message}]` : ''}. Lazy Mixtape Maker can still use it.`);
      };
      $('visNote').textContent = c === '@clip'
        ? 'The clip loops, silent, for as long as the song plays. It is saved with the mix (copied into its "clips" folder).'
        : "Lazy Mixtape Maker shows the song's own video, following its tempo changes.";
      return;
    }
    const sh = vis.lib.get(c);
    if (!sh) {
      stageMode('', "This visual isn't in Lazy Mixtape Maker's library here, so it can't be previewed. The mix keeps it if the computer that makes the video has it.");
      return;
    }
    if (V.family(sh) === 'jaguar') {
      // a short loop recorded from Lazy Mixtape Maker's own Jaguar engine (comes with the helper); the computer
      // falls back on Lazy Mixtape Maker's still picture
      const m = /^vlm:(\d+)-(\d+)$/.exec(sh.id);
      let url = m ? `jaguar/${m[1]}-${m[2]}.gif` : '';
      let loop = !!url;
      if (url && !(await imageLoads(url))) url = '';
      if (!url && H.vlmThumb) {
        url = await H.vlmThumb(sh.id).catch(() => '');
        loop = false;
      }
      if (tok !== vis.token) return;
      if (url) {
        $('visStill').src = url;
        if (loop) {
          vis.kind = 'gif';
          vis.gif = url;
        }
        stageMode('still', '');
        $('visNote').textContent = loop
          ? "A short loop of this effect, recorded from Lazy Mixtape Maker's own Jaguar engine playing a test beat. In the mix it follows the song."
          : 'A still picture: the Jaguar CD Virtual Light Machine only moves inside Lazy Mixtape Maker.';
      } else stageMode('', `${sh.name}: the Jaguar CD Virtual Light Machine runs in Lazy Mixtape Maker's own engine, so it can't be previewed here.`);
      return;
    }
    if (V.family(sh) === 'milkdrop') {
      if (!window.MilkView) {
        stageMode('', `${sh.name} is a MilkDrop preset. It can't be previewed here, but the mix will use it.`);
        return;
      }
      if (!vis.milk) vis.milk = window.MilkView.create($('visMilk'));
      stageMode('milk', 'Starting MilkDrop…');
      let err = '';
      try {
        err = await vis.milk.load(sh);
      } catch (e) {
        err = e.message || String(e);
      }
      if (tok !== vis.token) return;
      if (err) {
        vis.milk.stop();
        stageMode('', `${sh.name}: ${err}`);
        return;
      }
      $('visMsg').textContent = '';
      vis.kind = 'milk';
      $('visNote').textContent = "A close copy of how Lazy Mixtape Maker draws this preset (it uses a different MilkDrop engine, so details can differ).";
      return;
    }
    if (!V.canPreview(sh)) {
      stageMode('', `${sh.name} can't be previewed here, but the mix will use it.`);
      return;
    }
    if (!window.ShaderView.supported()) {
      stageMode('', "This screen can't draw visuals (WebGL 2 isn't available), but the mix will use it.");
      return;
    }
    if (vis.view && vis.view.lost) vis.view = null;
    if (!vis.view) vis.view = freshShaderView('visCanvas');
    const url = await mediaResolver(sh);
    if (tok !== vis.token) return;
    const err = vis.view.load(sh, url);
    if (err) {
      stageMode('', err);
      return;
    }
    stageMode('shader', '');
    vis.kind = 'shader';
    setTimeout(() => {
      if (tok !== vis.token || !vis.view) return;
      const lost = vis.view.missingMedia();
      if (lost.length) $('visMsg').textContent = `Couldn't find ${lost.join(', ')} for the preview, so ${lost.length === 1 ? 'it shows' : 'they show'} as noise here.`;
      const black = blackNote(vis.view);
      if (black) $('visMsg').textContent = black;
    }, 1500);
    $('visNote').textContent = vis.playing ? 'Moving to the song.' : '';
  }

  function showCard(t) {
    const box = $('visCardCover');
    box.textContent = '';
    const src = info.cover ? (info.pending[info.cover] ? `data:image/jpeg;base64,${info.pending[info.cover]}` : coverUrl(info.cover))
      : info.cover === '' ? '' : info.ownCover ? `data:image/jpeg;base64,${info.ownCover}` : t.thumbnail || '';
    if (src) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = '';
      box.appendChild(img);
    } else box.textContent = '♪';
    $('visCardTitle').textContent = $('infoTitle').value || t.title || t.filename || '';
    $('visCardArtist').textContent = N.cleanArtist($('infoArtist').value || '');
  }

  async function openVisual(t, again) {
    vis.choice = t.visual || '';
    vis.clip = t.visual === '@clip' && t.clip ? { ...t.clip } : null;
    if (again && typeof again.visChoice === 'string') {
      vis.choice = again.visChoice;
      vis.clip = again.visClip ? { ...again.visClip } : null;
    }
    if (vis.choice === '@clip' && !vis.clip) vis.choice = '';
    stopSong();
    fillVisualSelect(t);
    stageMode('', 'Loading the visuals…');
    await visualsLibrary(!vis.loaded || isDesktop);
    fillVisualSelect(t);
    showCard(t);
    await showVisual();
    if (!again) return;
    if (again.ytRow) {
      $('visYtRow').classList.remove('hidden');
      if (again.ytUrl) $('visYtUrl').value = again.ytUrl;
    }
    if (again.ytFound && Array.isArray(again.ytFound.found)) {
      $('visYtFound').classList.remove('hidden');
      $('visYtQuery').value = again.ytFound.query || '';
      showVideoHits(again.ytFound.found);
    } else if (again.ytQuery) {
      $('visYtFound').classList.remove('hidden');
      $('visYtQuery').value = again.ytQuery;
    }
    if (again.listOpen) {
      openVisList(true);
      if (again.visFind) {
        $('visFind').value = again.visFind;
        renderVisList();
      }
      if (again.listScroll) $('visItems').scrollTop = again.listScroll;
    }
  }

  $('visSelect').addEventListener('change', () => guard(async () => {
    const t = state.tracks[info.index];
    const before = vis.choice;
    if ($('visSelect').value === '@ytfind') {
      // search, and keep what the song has until a video is picked
      $('visYtRow').classList.remove('hidden');
      $('visSelect').value = vis.choice === '@clip' && vis.clip && vis.clip.youtube ? '@yt' : vis.choice;
      updatePickButton();
      await findMusicVideo(videoQuery());
      return;
    }
    if ($('visSelect').value === '@yt') {
      $('visYtRow').classList.remove('hidden');
      if (vis.clip && vis.clip.youtube) {
        $('visYtUrl').value = vis.clip.youtube;
        vis.choice = '@clip';
        await showVisual();
        await playAlong();
        return;
      }
      if (vis.playing) stopSong();
      vis.kind = '';
      $('visPlay').disabled = true;
      vis.token++;
      stopStage();
      $('visClip').classList.add('hidden');
      $('visYtUrl').value = '';
      stageMode('', 'Paste a link to a YouTube video, then press "Use this video". It plays on a loop, without its sound, while this song plays.');
      $('visNote').textContent = '';
      $('visYtUrl').focus();
      return;
    }
    vis.choice = $('visSelect').value;
    if (vis.choice === '@clip' && (!vis.clip || vis.clip.youtube)) {
      const had = vis.clip;
      const c = await H.pickClip(undefined, { track: t && t.id });
      if (c) vis.clip = c;
      else {
        vis.clip = had;
        vis.choice = before;   // no clip picked: back to what it was
      }
      fillVisualSelect(t);
    }
    await showVisual();
    await playAlong();
  }));
  // A YouTube video as the song's visual: kept as its link; the computer downloads it when it makes the mix.
  // (title: known already when it was picked from the search)
  async function useYoutube(url, knownTitle) {
    const t = state.tracks[info.index];
    const id = V.youtubeId(url);
    if (!id) throw new Error("That isn't a link to a YouTube video. Copy the link from the video's Share button and paste it here.");
    const watch = `https://www.youtube.com/watch?v=${id}`;
    $('visYtUrl').value = watch;
    let title = knownTitle || '';
    if (!title) {
      $('visNote').textContent = 'Looking the video up…';
      try {
        const found = await H.resolve(watch);
        title = (found && found[0] && found[0].title) || '';
      } catch (e) {
        // the link still works without its title
      }
    }
    vis.clip = V.youtubeClip(watch, title);
    vis.choice = '@clip';
    fillVisualSelect(t);
    await showVisual();
    await playAlong();
  }
  $('visYtUse').addEventListener('click', () => guard(() => useYoutube($('visYtUrl').value.trim())));

  // Finding the song's music video: YouTube is searched for its artist and title plus "music video", and picking
  // one of the videos found fills in its link as if it had been pasted.
  let ytSearchToken = 0;
  async function findMusicVideo(query) {
    const box = $('visYtResults');
    const tok = ++ytSearchToken;
    $('visYtFound').classList.remove('hidden');
    $('visYtQuery').value = query;
    box.textContent = '';
    box.appendChild(el('div', 'yt-msg', `Searching YouTube for "${query}"…`));
    let found;
    try {
      if (!H.searchVideos) throw new Error('This version of the app has no YouTube search');
      found = await H.searchVideos(query);
    } catch (e) {
      if (tok !== ytSearchToken) return;
      box.textContent = '';
      box.appendChild(el('div', 'yt-msg', `Couldn't search YouTube: ${String(e.message || e).replace(/\.?$/, '.')}`));
      return;
    }
    if (tok !== ytSearchToken) return;
    vis.ytFound = { query, found };
    showVideoHits(found);
  }
  function showVideoHits(found) {
    const box = $('visYtResults');
    box.textContent = '';
    if (!found.length) {
      box.appendChild(el('div', 'yt-msg', 'YouTube found no videos for that. Change the words above and search again, or paste a link.'));
      return;
    }
    const current = vis.clip && vis.clip.youtube ? V.youtubeId(vis.clip.youtube) : '';
    for (const v of found) {
      const b = el('button', `yt-hit${v.videoId === current ? ' chosen' : ''}`);
      b.type = 'button';
      b.setAttribute('role', 'listitem');
      b.title = `Use "${v.title}" as this song's video`;
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      // (no picture when offline: an empty dark box, not a broken-image mark)
      img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true });
      img.src = v.thumb;
      const text = el('span', 'yt-text');
      text.append(el('span', 'yt-title', v.title || v.videoId), el('span', 'yt-by', [v.channel, v.length, v.views].filter(Boolean).join(' · ')));
      b.append(img, text);
      b.addEventListener('click', () => guard(async () => {
        box.querySelectorAll('.yt-hit').forEach((x) => x.classList.toggle('chosen', x === b));
        await useYoutube(v.url, v.title);
      }));
      box.appendChild(b);
    }
  }
  // the artist and title as they stand in the box (edited or not)
  const videoQuery = () => window.HelperYtMusic.musicVideoQuery({ artist: $('infoArtist').value, title: $('infoTitle').value, ...(!$('infoTitle').value.trim() ? { filename: (state.tracks[info.index] || {}).filename } : {}) });
  $('visYtFind').addEventListener('click', () => guard(() => findMusicVideo(videoQuery())));
  const searchTyped = () => {
    const q = $('visYtQuery').value.trim();
    if (q) guard(() => findMusicVideo(q));
  };
  $('visYtSearch').addEventListener('click', searchTyped);
  $('visYtQuery').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();   // (Enter would close the song's box)
      searchTyped();
    }
  });
  $('visYtUrl').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('visYtUse').click();
    }
  });
  $('visClip').addEventListener('click', () => guard(async () => {
    const t0 = state.tracks[info.index];
    const c = await H.pickClip(undefined, { track: t0 && t0.id });
    if (!c) return;
    vis.clip = c;
    vis.choice = '@clip';
    fillVisualSelect(state.tracks[info.index]);
    await showVisual();
    await playAlong();
  }));
  // Plays the song in the box, with the visual moving to it.
  async function startSong() {
    const t = state.tracks[info.index];
    if (!t || vis.loading) return;   // (one song at a time: picking visuals while it loads used to start one copy each)
    const tok = (vis.songTok = (vis.songTok || 0) + 1);
    vis.loading = true;
    try {
      await startSongNow(t, tok);
    } finally {
      if (tok === vis.songTok) vis.loading = false;
    }
  }
  async function startSongNow(t, tok) {
    stopPreview();
    const note = $('visNote').textContent.replace(STILL_NOTE, '').trim();
    $('visNote').textContent = 'Getting the song…';
    let failed = '';
    const url = await songMedia(t).catch((err) => {
      failed = err.message || String(err);
      return null;
    });
    if (!vis.open || !vis.kind || tok !== vis.songTok) {
      // the box was closed, the song stopped, or there's nothing to move, while the song was fetched
      if ($('visNote').textContent === 'Getting the song…') $('visNote').textContent = note;
      return;
    }
    if (!url) {
      $('visNote').textContent = `${failed || "This song can't play inside the preview (YouTube's own player can't be listened to)."} The visual stays still, since it only moves with the song.`;
      return;
    }
    if (!vis.ctx) vis.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (vis.ctx.state === 'suspended') await vis.ctx.resume();
    if (tok !== vis.songTok || !vis.open) return;
    let el2;
    if (vis.kind === 'own') {
      el2 = $('visVideo');
      el2.muted = false;
      el2.loop = false;
      el2.currentTime = 0;   // the still frame was a moment in; the song starts at its start
    } else {
      el2 = new Audio();
      el2.crossOrigin = 'anonymous';
      el2.src = url;
      vis.audio = el2;
      const src = vis.ctx.createMediaElementSource(el2);
      vis.analyser = vis.ctx.createAnalyser();
      src.connect(vis.analyser);
      vis.analyser.connect(vis.ctx.destination);
    }
    vis.songEl = el2;
    el2.addEventListener('error', () => {
      if (vis.playing && el2 === vis.songEl) {
        stopSong();
        $('visNote').textContent = "This song's file can't be played in the preview, but Lazy Mixtape Maker can still use it. The visual stays still, since it only moves with the song.";
      }
    }, { once: true });
    // when the song ends, the visual stops with it
    el2.addEventListener('ended', () => {
      if (vis.playing && el2 === vis.songEl) {
        stopSong();
        $('visNote').textContent = `The song ended. ${STILL_NOTE}`;
      }
    }, { once: true });
    await el2.play().catch(() => {});
    if (tok !== vis.songTok || !vis.open) {
      // closed or stopped while it was starting
      if (el2 !== $('visVideo')) el2.pause();
      return;
    }
    vis.playing = true;
    runVisual(true);
    // its controls under the stage; pausing there holds the visual too
    el2.addEventListener('pause', () => { if (el2 === vis.songEl && vis.playing && !el2.ended) runVisual(false); });
    el2.addEventListener('play', () => { if (el2 === vis.songEl && vis.playing) runVisual(true); });
    const bar = $('visBar');
    bar.textContent = '';
    bar.appendChild(mediaBar(el2));
    bar.classList.remove('hidden');
    $('visPlay').classList.add('on');
    $('visPlay').textContent = '■ Stop the song';
    $('visNote').textContent = vis.kind === 'shader' || vis.kind === 'milk' ? 'Moving to the song.' : note;
  }

  // Picking a visual plays the song with it straight away (or keeps the song going with the new visual).
  async function playAlong() {
    if (!vis.playing && vis.kind) await startSong();
  }

  $('visPlay').addEventListener('click', (e) => guard(async () => {
    if (vis.playing) {
      stopSong();
      if (vis.kind) $('visNote').textContent = STILL_NOTE;
      return;
    }
    await startSong();
  }, e.currentTarget, 'play the song with its visual'));
  for (const id of ['infoTitle', 'infoArtist']) $(id).addEventListener('input', () => state.tracks[info.index] && showCard(state.tracks[info.index]));

  function closeVisual() {
    vis.open = false;
    vis.token++;
    stopSong();
    stopStage();
    if (!$('visList').classList.contains('hidden')) openVisList(false);   // (and pictures not drawn yet wait for next time)
  }

  $('btnApplyInfo').addEventListener('click', (e) => guard(async () => {
    deskJob.arm('Putting the song info into the mix');
    let r;
    try {
      r = await H.applyInfoToMix(session(), state.lastBuild && state.lastBuild.dir);
    } finally {
      deskJob.end();
    }
    if (!r) return;
    const name = r.file.split(/[\\/]/).pop();
    if (!r.changes) log(`"${name}" already has this song info and these visuals.`, 'good');
    else log(`Put the song info and visuals into "${name}" (${r.matched} song${r.matched === 1 ? '' : 's'} matched). The old version is in ${r.backup.split(/[\\/]/).pop()}. Open it again in Lazy Mixtape Maker to see it.`, 'good');
    if (r.missing.length) log(`Not in that mix, so left out: ${r.missing.join(', ')}.`, 'err');
  }, e.currentTarget, 'put the song info into the saved mix'));

  // Moving songs on a phone: touch the handle and drag, or touch and hold anywhere on a song (not its buttons).
  // The song follows the finger through the list, and the page scrolls when the finger is near the top or bottom
  // of the screen. Built for long lists: only the song under the finger is looked at as it moves.
  let touchDrag = null;
  function phoneDrag(li, grip, index) {
    const begin = (y) => {
      touchDrag = { li, from: index, y, raf: 0, ol: li.parentElement };
      li.classList.add('lifted');
      document.body.classList.add('drag-on');
      try {
        if (navigator.vibrate) navigator.vibrate(15);
      } catch (e) { /* no buzz, no matter */ }
      touchDrag.raf = requestAnimationFrame(dragTick);
    };
    grip.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      e.preventDefault();
      begin(e.touches[0].clientY);
    }, { passive: false });
    let hold = null;
    li.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || e.target.closest('button, .drag-handle, .state.pick')) return;
      const t0 = e.touches[0];
      hold = { x: t0.clientX, y: t0.clientY, cy: t0.clientY };
      hold.timer = setTimeout(() => {
        const y = hold ? hold.cy : t0.clientY;
        hold = null;
        begin(y);
      }, 450);
    }, { passive: true });
    li.addEventListener('touchmove', (e) => {
      if (!hold) return;
      const t1 = e.touches[0];
      hold.cy = t1.clientY;
      if (Math.hypot(t1.clientX - hold.x, t1.clientY - hold.y) > 10) {
        clearTimeout(hold.timer);
        hold = null;   // the finger moved first, so it's a scroll, not a hold
      }
    }, { passive: true });
    const cancelHold = () => {
      if (hold) clearTimeout(hold.timer);
      hold = null;
    };
    li.addEventListener('touchend', cancelHold);
    li.addEventListener('touchcancel', cancelHold);
    li.addEventListener('contextmenu', (e) => { if (touchDrag || hold) e.preventDefault(); });
  }

  // While dragging: put the song where the finger is, and scroll near the edges.
  function dragPlace() {
    const d = touchDrag;
    const r = d.ol.getBoundingClientRect();
    const under = document.elementFromPoint(r.left + r.width / 2, d.y);
    const row = under && under.closest('li.track');
    if (row && row !== d.li && row.parentElement === d.ol) {
      const rr = row.getBoundingClientRect();
      if (d.y < rr.top + rr.height / 2) d.ol.insertBefore(d.li, row);
      else d.ol.insertBefore(d.li, row.nextSibling);
    } else if (d.y < r.top) d.ol.insertBefore(d.li, d.ol.firstChild);
    else if (d.y > r.bottom) d.ol.appendChild(d.li);
  }
  // How much of the screen the phone's status bar and navigation bar cover (see --sat / --sab in styles.css).
  let safeProbe = null;
  function safeInsets() {
    if (!safeProbe) {
      safeProbe = el('div', 'safe-probe');
      document.body.appendChild(safeProbe);
    }
    const cs = getComputedStyle(safeProbe);
    return { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 };
  }

  function dragTick() {
    const d = touchDrag;
    if (!d) return;
    const edge = 90;
    const safe = safeInsets();   // the edges are where the phone's bars start, not the screen's edges
    const scroller = d.ol.scrollHeight > d.ol.clientHeight + 2 ? d.ol : null;
    const top = Math.max(safe.top, scroller ? scroller.getBoundingClientRect().top : 0);
    const bottom = Math.min(window.innerHeight - safe.bottom, scroller ? scroller.getBoundingClientRect().bottom : Infinity);
    let v = 0;
    if (d.y < top + edge) v = -Math.ceil(((top + edge - d.y) / edge) * 22);
    else if (d.y > bottom - edge) v = Math.ceil(((d.y - (bottom - edge)) / edge) * 22);
    // the longer the finger stays at the edge, the faster it goes (up to 3x), so a long list goes by quickly
    d.edgeFrames = v ? (d.edgeFrames || 0) + 1 : 0;
    v = Math.round(v * Math.min(3, 1 + d.edgeFrames / 90));
    if (v) {
      if (scroller) scroller.scrollTop += v;
      else window.scrollBy(0, v);
    }
    dragPlace();
    d.raf = requestAnimationFrame(dragTick);
  }
  document.addEventListener('touchmove', (e) => {
    if (!touchDrag) return;
    e.preventDefault();   // the finger moves the song, not the page
    touchDrag.y = e.touches[0].clientY;
  }, { passive: false });
  const dragEnd = (e) => {
    const d = touchDrag;
    if (!d) return;
    if (e && e.cancelable) e.preventDefault();
    touchDrag = null;
    cancelAnimationFrame(d.raf);
    document.body.classList.remove('drag-on');
    d.li.classList.remove('lifted');
    const to = Array.prototype.indexOf.call(d.ol.children, d.li);
    if (to >= 0 && to !== d.from) {
      undoPoint(`moving ${songName(state.tracks[d.from])}`);
      const [moved] = state.tracks.splice(d.from, 1);
      state.tracks.splice(to, 0, moved);
      saveDraft();
    }
    renderTracks();
  };
  document.addEventListener('touchend', dragEnd, { passive: false });
  document.addEventListener('touchcancel', dragEnd, { passive: false });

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
        el('div', 'sub', [N.cleanArtist(t.artist) || t.filename || '', isVid ? 'video' : '', t.noVocals ? 'no vocals' : ''].filter(Boolean).join(' · ')));
      // what the song's video shows, on its own line
      if (t.visual) {
        const line = el('div', 'vis-line', visualText(t));
        line.title = `In the video: ${V.describe(t, vis.lib || V.library([], state.shaders, {}))}`;
        info.append(line);
      }
      const edit = el('button', 'edit' + (S.hasInfo(t) || t.visual ? ' on' : ''), '✎');
      edit.title = 'Song info and video visual: cover, title, artist, remove vocals, what shows in the video';
      edit.addEventListener('click', () => openInfo(i));
      const rm = el('button', 'remove', '✕');
      rm.title = t.source === 'lmm' ? 'Take this song out of the mix' : 'Remove from the mixtape';
      rm.addEventListener('click', () => {
        const label = `removing ${songName(t)}`;
        undoPoint(label);
        state.tracks.splice(i, 1);
        renderTracks();
        saveDraft();
        undoToast(`Removed ${songName(t)}`);
      });
      const stEl = el('span', 'state ' + (st ? st.cls : ''), st ? st.text : '');
      if (t.source === 'device' && isDesktop) {
        stEl.title = 'Click to pick this song\'s file yourself';
        stEl.classList.add('pick');
        stEl.addEventListener('click', () => guard(async () => {
          const f = await H.pickOneFile();
          if (f) {
            undoPoint(`picking the file for ${songName(t)}`);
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
          undoPoint(`moving ${songName(t)}`);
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
      const num = el('span', 'num', String(i + 1).padStart(2, '0'));
      const badge = el('span', 'badge ' + t.source, badgeText);
      const dur = el('span', 'dur', t.duration ? N.fmtTime(t.duration) : '');
      if (isDesktop) li.append(handle, num, badge, playButton(t), coverThumb(t), info, dur, stEl, edit, rm);
      else {
        // Phone: a drag handle down the left, the cover and the whole title on top, the buttons underneath.
        li.classList.add('phone');
        const grip = el('span', 'drag-handle', '⠿');
        grip.title = 'Drag to move';
        const top = el('div', 'row-top');
        top.append(coverThumb(t), info);
        const bottom = el('div', 'row-bottom');
        bottom.append(num, badge, playButton(t), el('span', 'spacer'), dur, handle, edit, rm);
        const body = el('div', 'row-body');
        body.append(top, bottom);
        li.append(grip, body);
        phoneDrag(li, grip, i);
      }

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
        if (to === dragFrom || to === dragFrom + 1) {
          dragFrom = -1;
          renderTracks();
          return;
        }
        undoPoint(`moving ${songName(state.tracks[dragFrom])}`);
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
    $('btnApplyInfo').classList.toggle('hidden', !isDesktop || !!state.project || !state.tracks.some((t) => S.hasInfo(t) || t.visual)
      || !(state.lastBuild || state.tracks.some((t) => t.file)));
  }

  $('btnClear').addEventListener('click', () => {
    if (!state.tracks.length || !confirm('Remove every song from the tracklist? (Undo brings them back.)')) return;
    const n = state.tracks.length;
    undoPoint(`clearing ${n} song${n === 1 ? '' : 's'}`);
    state.tracks = [];
    state.status = {};
    renderTracks();
    saveDraft();
    undoToast(`Removed all ${n} song${n === 1 ? '' : 's'}`);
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
      undoPoint(`removing ${drop.size} duplicate${drop.size === 1 ? '' : 's'}`);
      state.tracks = state.tracks.filter((_, i) => !drop.has(i));
      setTimeout(() => undoToast(`Removed ${drop.size} duplicate${drop.size === 1 ? '' : 's'}`), 0);
      renderTracks();
      saveDraft();
      log(`Removed ${drop.size} duplicate${drop.size === 1 ? '' : 's'}.${state.project ? (isDesktop ? ' Press "Save to project" to change the mix.' : ' Press "Save pack" and open the pack on your computer to save it into the project.') : ''}`, 'good');
    }, { once: true });
    d.showModal();
  });

  $('mixName').addEventListener('focus', () => { undo.nameBefore = state.name; });
  $('mixName').addEventListener('input', () => {
    if (undo.nameBefore !== undefined && undo.nameBefore === state.name) undoPoint('renaming the mix');
    state.name = $('mixName').value.trim();
    saveDraft();
  });
  $('mixName').addEventListener('blur', () => { undo.nameBefore = undefined; });

  // ---------- sessions ----------
  $('btnNew').addEventListener('click', () => {
    if (state.tracks.length && !confirm('Start a new, empty mixtape? Save this one first if you want to keep it.')) return;
    state.project = null;
    setSession(S.create('', []), true).then(markSaved);
    saveDraft();
  });
  // The phone's Save progress: the session as it is, saved on the phone without packing any songs.
  $('btnSaveProgress').addEventListener('click', (e) => guard(async () => {
    if (!H.saveProgress) return;
    const where = await H.saveProgress(session());
    await autoSaveNow();
    if (where) {
      markSaved();
      log(`Progress saved: ${where}. The songs stay in the app, so they keep playing. Press "Save pack" when you're ready to send it to the computer.`, 'good');
      $('saveState').classList.remove('bad');
      $('saveState').textContent = `Progress saved at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    }
  }, e.currentTarget, 'save your progress'));

  $('btnSave').addEventListener('click', (e) => guard(async () => {
    if (!state.tracks.length) throw new Error('Add some songs first');
    let where;
    if (isDesktop) where = await H.saveSession(session(), (m, kind) => log(m, kind));
    else {
      const prog = popup.start('Saving the pack', ['Checking every song file can be read', 'Packing the songs', 'Saving the pack on this phone', "Clearing the app's song copies", 'Opening the share menu'], { done: 'Pack saved' });
      try {
        where = await H.saveSession(session(), (m, kind) => log(m, kind), prog);
      } finally {
        popup.close();
      }
      // the pack keeps only the songs on the list and the app deletes the rest to free the space, so songs taken
      // off before can't come back with Undo
      if (where && (undo.past.length || undo.future.length)) {
        undoClear();
        log('Undo starts afresh from this pack: songs taken off the list before were deleted from the app to free the space.');
      }
    }
    if (where) {
      markSaved();
      log(`Session saved: ${where}`, 'good');
    }
  }, e.currentTarget, isDesktop ? 'save the session' : 'save the pack'));
  $('btnSavePack').addEventListener('click', (e) => guard(async () => {
    if (!state.tracks.length) throw new Error('Add some songs first');
    if (state.building) throw new Error('Wait for the mixtape folder to finish building first');
    setBuilding(true);
    let r;
    try {
      deskJob.arm('Saving the song pack', { stoppable: true });
      try {
        r = await H.savePack(session());
      } finally {
        deskJob.end();
      }
    } finally {
      setBuilding(false);
    }
    if (!r) return;
    markSaved();
    const all = state.tracks.length;
    const list = (a) => a.slice(0, 10).join('; ') + (a.length > 10 ? `; and ${a.length - 10} more` : '');
    const nParts = (r.parts || []).length;
    if (nParts > 1) {
      log(`Song pack saved in ${nParts} parts, since it's over 4 GB (${r.packed} of ${all} song file${all === 1 ? '' : 's'}, ${window.HelperSongPack.sizeText(r.size)} in all): ${r.parts.map((f) => f.split(/[\\/]/).pop()).join(', ')}, in ${r.file.replace(/[\\/][^\\/]*$/, '')}. Copy all ${nParts} to the phone, then on the phone press "Open session" and pick all ${nParts} at once.`, r.packed === all ? 'good' : '');
    } else log(`Song pack saved: ${r.file} (${r.packed} of ${all} song file${all === 1 ? '' : 's'}, ${window.HelperSongPack.sizeText(r.size)}). Copy it to the phone and open it with "Open session".`, r.packed === all ? 'good' : '');
    if ((r.staleParts || []).length) log(`Removed ${r.staleParts.length} part${r.staleParts.length === 1 ? '' : 's'} left from an earlier, bigger save of this pack: ${r.staleParts.map((f) => f.split(/[\\/]/).pop()).join(', ')}.`);
    if (r.clips) log(`${r.clips} video clip${r.clips === 1 ? '' : 's'} picked for songs went in the pack too.`);
    if ((r.clipsMissing || []).length) log(`Video clip not found on this computer, so not in the pack: ${list(r.clipsMissing)}.`, 'err');
    if (r.downloaded) log(`${r.downloaded} YouTube song${r.downloaded === 1 ? ' was' : 's were'} downloaded for the pack.`);
    if (r.cleared) log(`Cleared ${r.cleared} downloaded song${r.cleared === 1 ? '' : 's'} the helper was keeping, since the pack has ${r.cleared === 1 ? 'it' : 'them'} now. Building the mixtape folder takes ${r.cleared === 1 ? 'it' : 'them'} out of the pack instead of downloading again, as long as the pack stays where you saved it.`);
    if (r.failed.length) {
      const why = [...new Set(r.failed.map((f) => f.error))];
      log(`${r.failed.length} YouTube song${r.failed.length === 1 ? " couldn't be downloaded, so it's" : "s couldn't be downloaded, so they're"} in the pack as ${r.failed.length === 1 ? 'a link' : 'links'} (the phone plays ${r.failed.length === 1 ? 'it' : 'them'} from YouTube when it's online): ${list(r.failed.map((f) => `"${f.title}" (a YouTube link${f.url ? `: ${f.url}` : ''})${why.length > 1 ? `: ${f.error}` : ''}`))}. ${why.length === 1 ? `Reason: ${why[0].replace(/\.?\s*$/, '.')}` : ''} Save the pack again to retry.`, 'err');
    }
    if (r.missing.length) log(`Not found on this computer, so not in the pack: ${list(r.missing)}. If the file moved, remove the song and add it again from its new place.`, 'err');
    if (r.left.length) log(`No file on this computer to send for: ${list(r.left)}. They're still listed, but the phone can't play them.`, 'err');
  }, e.currentTarget, 'save the pack'));
  // What an opened file turns into: a session, a song pack, a Lazy Mixtape Maker project, or visuals.
  // asked: the person already chose to put it in place of the list on screen.
  async function afterOpen(r, asked) {
    if (!r) return;
    if (r.type === 'visuals') {
      vis.loaded = false;
      log(r.count ? `Added ${r.count} visual${r.count === 1 ? '' : 's'} from Lazy Mixtape Maker. Pick one for a song in its ✎ box (${r.total} of your own in all).`
        : `Those visuals were already here (${r.total} of your own in all).`, 'good');
      return;
    }
    if (r.type === 'project') {
      const p = r.project;
      if (!asked && state.tracks.length && !confirm(`Open the Lazy Mixtape Maker project "${p.name}" in place of this list? Save this one first if you want to keep it.`)) return;
      enterProject(p);
      markSaved();
      log(`Opened the project "${p.name}" with ${p.tracks.length} songs. Add, remove or move songs, then ${isDesktop ? 'press "Save to project"' : 'press "Save pack" and open the pack on your computer to save the changes into it'}.`, 'good');
      return;
    }
    const s = r.session;
    vis.loaded = false;   // a pack can bring visuals along
    await setSession(s);
    markSaved();
    saveDraft();
    if (s.tracks.some((t) => t.source === 'device') && isDesktop) log('This session has songs from the phone that weren\'t packed with it. Press "Find phone songs" to find them on this computer.');
  }

  $('btnOpen').addEventListener('click', (e) => guard(async () => {
    // One button opens all three: a session, a song pack from the phone, or a project made in Lazy Mixtape Maker.
    let r;
    if (isDesktop) {
      deskJob.arm('Opening the file');
      try {
        r = await H.openSession();
      } finally {
        deskJob.end();
      }
    }
    else r = await openOnPhone();
    await afterOpen(r);
  }, e.currentTarget, 'open the file'));
  async function openOnPhone(given) {
    const prog = popup.start('Opening a file', ['Reading the file', 'Copying the songs into the app, so they keep playing after you switch apps'], { hideable: true, done: 'File opened' });
    try {
      return await H.openSession(prog, given);
    } finally {
      popup.close();
    }
  }

  // ---------- phone songs ----------
  $('btnMatch').addEventListener('click', (e) => guard(async () => {
    if (!(state.settings.musicDirs || []).length) throw new Error('Add your music folders in Settings first');
    log('Looking for the phone\'s songs in your music folders…');
    deskJob.arm('Looking for the phone songs in your music folders', { now: true });
    let res;
    try {
      res = await H.matchDevice(state.tracks);
    } finally {
      deskJob.end();
    }
    let found = 0;
    if (Object.keys(res.found).length) undoPoint('finding the phone songs');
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
  }, e.currentTarget, 'match the phone songs'));

  // ---------- build ----------
  function setBuilding(on) {
    state.building = on;
    $('btnBuild').disabled = on;
    $('btnStop').classList.toggle('hidden', !on);
  }

  if (isDesktop) {
    H.onBuildEvent((ev) => {
      deskJob.event(ev);
      if (ev.type === 'stage') {
        log(ev.text);
        return;
      }
      const t = state.tracks[ev.index];
      if (!t) return;
      if (ev.type === 'progress') state.status[t.id] = { cls: 'busy', text: `${Math.round(ev.pct)}%` };
      else if (ev.type === 'track') {
        const map = { tagged: ['ok', 'info added'], working: ['busy', '…'], kept: ['ok', 'ready'], downloaded: ['ok', 'downloaded'], copied: ['ok', 'copied'], moved: ['ok', 'moved in'], converted: ['ok', 'converted'], analysing: ['busy', 'analysing'], added: ['ok', 'added'], failed: ['bad', 'failed'] };
        const [cls, text] = map[ev.state] || ['', ev.state];
        state.status[t.id] = { cls, text };
        if (ev.state === 'failed') log(ev.line || Pr.songLine(t, 'get', ev.error, 'computer'), 'err');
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
      deskJob.arm(`Building "${state.name || 'Untitled mixtape'}"`, { total: state.tracks.length, stoppable: true, now: true });
      let res;
      try {
        res = await H.build(session());
      } finally {
        deskJob.end();
      }
      state.lastBuild = res;
      // Songs unpacked from a pack now live in the mixtape folder: the list follows them there.
      for (const m of res.moved || []) {
        const t = state.tracks.find((x) => x.id === m.id);
        if (t) Object.assign(t, { path: m.path, filename: m.filename });
      }
      // Clips picked for the video now sit in the mixtape's clips folder too.
      for (const m of res.clipMoves || []) {
        const t = state.tracks.find((x) => x.id === m.id);
        if (t && m.clip) t.clip = { ...m.clip };
      }
      if ((res.moved || []).length || (res.clipMoves || []).length) saveDraft();
      $('btnApplyInfo').classList.toggle('hidden', !state.tracks.some((t) => S.hasInfo(t) || t.visual));
      $('btnShowFolder').classList.remove('hidden');
      $('btnOpenLmm').classList.remove('hidden');
      if (res.failed.length) log(`Done with problems: ${res.done} song${res.done === 1 ? '' : 's'} ready, ${res.failed.length} failed. Press Build again to retry the failed ones.`, 'err');
      else log(`Done: ${res.done} songs and the playlist are in ${res.dir}`, 'good');
      if ((res.moved || []).length) log(`${res.moved.length} song${res.moved.length === 1 ? '' : 's'} from the song pack moved into the mixtape folder (moved, not copied, so there's only one copy).`);
      if (res.deleted) log(`Deleted ${res.deleted} leftover file${res.deleted === 1 ? '' : 's'}: songs taken off the list, or spare copies. Nothing you can't get back: YouTube songs download again, and your own songs are still where they always were.`);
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
  }, e.currentTarget, 'open Lazy Mixtape Maker'));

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
    $('setShrinkCodec').value = s.shrinkCodec === 'h264' ? 'h264' : 'h265';
    $('setShrinkSize').value = s.shrinkMaxSide === undefined ? '1080' : String(Number(s.shrinkMaxSide) || 0);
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

  // ---- which files open in the helper on a double-click (desktop) ----
  async function showFileTypes() {
    if (!isDesktop || !H.fileTypes) return;
    const ft = await H.fileTypes().catch(() => null);
    if (!ft) return;
    const box = $('setFileTypes');
    box.textContent = '';
    for (const t of ft.types) {
      const lab = el('label', 'check');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = t.ext;
      cb.checked = ft.chosen.includes(t.ext);
      lab.append(cb, ` .${t.ext}: ${t.name}${t.own ? '' : ' (adds the helper to "Open with" and leaves the app it opens in now as it is)'}`);
      box.appendChild(lab);
    }
    $('fileTypesNote').textContent = ft.note || (ft.platform === 'win32'
      ? 'Windows may ask once which app to use for a file type. Pick the helper there, or right-click a file, "Open with", and tick "Always".'
      : 'Registered for you on this computer (no admin rights needed). If the helper is moved, open it once from its new place.');
    $('setFileTypesBtn').disabled = ft.platform === 'darwin' || !!ft.note;
  }
  if (isDesktop) {
    $('setFileTypesBtn').addEventListener('click', (e) => guard(async () => {
      const chosen = [...document.querySelectorAll('#setFileTypes input:checked')].map((c) => c.value);
      await H.setFileTypes(chosen);
      await showFileTypes();
      log(chosen.length ? `These files now open in the helper on a double-click or from "Open with": ${chosen.map((x) => `.${x}`).join(', ')}.` : 'No files are set to open in the helper now.', 'good');
    }, e.currentTarget, 'set which files open in the helper'));
  }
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
  $('setShrinkCodec').addEventListener('change', async (e) => { state.settings = await H.setSettings({ shrinkCodec: e.target.value }); });
  $('setShrinkSize').addEventListener('change', async (e) => { state.settings = await H.setSettings({ shrinkMaxSide: Number(e.target.value) }); });
  $('updYtdlp').addEventListener('click', (e) => guard(async () => {
    $('toolStatus').textContent = 'downloading the newest yt-dlp…';
    const v = await H.updateYtdlp();
    $('toolStatus').textContent = `yt-dlp ${v}`;
    log(`YouTube downloader updated to ${v}.`, 'good');
  }, e.currentTarget, 'update yt-dlp'));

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

  // ---------- the Shaders tab: import visuals the way Lazy Mixtape Maker does ----------
  // On the computer they go straight into Lazy Mixtape Maker's own visuals library. On the phone they wait in the
  // app and travel in the next pack, and the computer adds them to Lazy Mixtape Maker's library when it opens it.
  const shTab = { view: null, items: [], showing: '', item: null };

  function shaderView() {
    if (!window.ShaderView || !window.ShaderView.supported()) return null;
    if (shTab.view && shTab.view.lost) shTab.view = null;
    if (!shTab.view) shTab.view = freshShaderView('shaderPrev');
    return shTab.view;
  }

  // Shadertoy code that won't compile is turned away with the reason, as Lazy Mixtape Maker does: every pass is
  // compiled the way Lazy Mixtape Maker wraps it (its song uniforms, cube and volume passes included). MilkDrop
  // presets aren't compiled (Lazy Mixtape Maker reads them with its own engine and doesn't either).
  function compileCheck(list) {
    const good = [];
    const bad = [];
    let unchecked = 0;
    for (const sh of list) {
      const err = window.ShaderView ? window.ShaderView.check(sh) : null;
      if (err === null) unchecked++;
      if (err) bad.push(`${sh.name}: its code doesn't compile (${err}).`);
      else good.push(sh);
    }
    if (unchecked) log(`This ${isDesktop ? 'computer' : 'phone'} can't compile shaders (no WebGL 2), so ${unchecked === 1 ? "one wasn't" : `${unchecked} weren't`} checked. Lazy Mixtape Maker checks ${unchecked === 1 ? 'it' : 'them'} when it draws ${unchecked === 1 ? 'it' : 'them'}.`);
    return { good, bad };
  }

  const KIND_LABEL = { shadertoy: 'Shadertoy', milkdrop: 'MilkDrop', jaguar: 'Jaguar' };

  async function addImported(got, from) {
    const { good, bad } = compileCheck(got.shaders || []);
    for (const p of got.problems || []) log(`Couldn't import ${p}`, 'err');
    for (const p of bad) log(`Couldn't import ${p}`, 'err');
    if (!good.length) {
      if (!(got.problems || []).length && !bad.length) log(`Found no Shadertoy shaders or MilkDrop presets in ${from}.`, 'err');
      return false;
    }
    const res = await H.shadersAdd(good);
    const added = res.filter((r) => r.status === 'added');
    const there = res.filter((r) => r.status !== 'added');
    if (added.length) {
      const names = added.map((r) => `${r.name} (${KIND_LABEL[r.kind] || r.kind})`).join(', ');
      log(isDesktop
        ? `Added ${added.length} visual${added.length === 1 ? '' : 's'} to Lazy Mixtape Maker's library: ${names}. If Lazy Mixtape Maker is open, close and open it again to see ${added.length === 1 ? 'it' : 'them'}.`
        : `Imported ${added.length} visual${added.length === 1 ? '' : 's'}: ${names}. ${added.length === 1 ? 'It goes' : 'They go'} to Lazy Mixtape Maker with your next pack, and you can pick ${added.length === 1 ? 'it' : 'them'} for songs now.`, 'good');
    }
    const names = (list) => [...new Set(list.map((r) => r.name))].join(', ');
    const twins = there.filter((r) => r.status === 'same');
    const again = there.filter((r) => r.status === 'there');
    if (twins.length) log(isDesktop ? `Already in Lazy Mixtape Maker's library (the same code), so not added again: ${names(twins)}.`
      : `Already imported or in Lazy Mixtape Maker (the same code), so not added again: ${names(twins)}.`);
    if (again.length) log(`Already imported: ${names(again)}.`);
    const addedIds = new Set(added.map((r) => r.id));
    for (const sh of good) if (addedIds.has(sh.id)) wantThumb(sh);   // its picture for the visual picker
    for (const m of (got.missing || []).filter((x) => !x.id || addedIds.has(x.id))) {
      log(`${m.name} uses ${m.files.join(', ')}, which ${m.files.length === 1 ? "wasn't" : "weren't"} in the import. ${m.files.length === 1 ? 'It shows' : 'They show'} as noise until Lazy Mixtape Maker has ${m.files.length === 1 ? 'it' : 'them'}.`, 'err');
    }
    vis.loaded = false;
    await refreshShaderList();
    return !bad.length;
  }

  async function refreshShaderList() {
    if (!H.shadersList) return;
    const r = await H.shadersList().catch(() => ({ items: [] }));
    shTab.items = r.items || [];
    if (isDesktop) {
      $('shadersWhere').textContent = r.found
        ? `They go straight into Lazy Mixtape Maker's visuals library (${r.folder}).`
        : `They go into Lazy Mixtape Maker's visuals library at ${r.folder || 'its data folder'} (Lazy Mixtape Maker hasn't made that folder yet, so the helper will).`;
    } else {
      $('shadersWhere').textContent = 'They travel in your next Save pack, and the computer adds them to Lazy Mixtape Maker\'s library when it opens the pack. You can pick them for songs straight away.';
    }
    const ul = $('shaderList');
    ul.textContent = '';
    if (!shTab.items.length) {
      ul.appendChild(el('li', 'hint', 'No imported visuals yet.'));
      return;
    }
    for (const it of [...shTab.items].reverse()) {
      const li = el('li');
      const info = el('div', 'sh-info');
      const name = el('span', 'sh-name', it.name);
      name.title = 'Play it here (tap again to close)';
      const badge = el('span', `badge ${it.kind || ''}`, KIND_LABEL[it.kind] || it.kind || '');
      const state = isDesktop
        ? el('span', `sh-state${it.inLmm ? ' in' : ''}`, it.inLmm ? "In Lazy Mixtape Maker's library" : "Not in Lazy Mixtape Maker's library any more")
        : el('span', `sh-state${it.inLmm ? ' in' : ''}`, it.inLmm ? 'In Lazy Mixtape Maker' : 'Goes to Lazy Mixtape Maker with your next pack');
      info.append(name, badge, state);
      const x = el('button', 'ghost small', '✕');
      x.title = isDesktop ? 'Take it off this list (it stays in Lazy Mixtape Maker)' : 'Take it off this list (it won\'t go in your next pack)';
      x.addEventListener('click', () => guard(async () => {
        await H.shadersForget(it.id);
        if (shTab.showing === it.id) {
          $('shaderPrevBox').classList.add('hidden');
          shTab.showing = '';
          shaderTabRun();
        }
        vis.loaded = false;
        await refreshShaderList();
      }, x, 'take the visual off the list'));
      li.append(info, x);
      li.addEventListener('click', (e) => {
        if (e.target === x) return;
        guard(() => showShaderStill(it), null, 'show the visual');
      });
      ul.appendChild(li);
    }
  }

  // The visual playing on the Shaders tab, with the stand-in music (with a song, in the song's ✎ box).
  async function showShaderStill(it) {
    const box = $('shaderPrevBox');
    if (shTab.showing === it.id) {
      box.classList.add('hidden');
      shTab.showing = '';
      shaderTabRun();
      return;
    }
    $('shaderPrevName').textContent = it.name;
    box.classList.remove('hidden');
    shTab.showing = it.id;
    $('shaderPrev').classList.toggle('hidden', it.kind !== 'shadertoy');
    if (it.kind !== 'shadertoy') {
      $('shaderPrevName').textContent = `${it.name}: MilkDrop presets move with the music, so pick it for a song and play the song in its ✎ box to see it.`;
      return;
    }
    const lib = await visualsLibrary(true);
    const sh = lib.get(it.id);
    const view = shaderView();
    if (!sh || !view) {
      $('shaderPrevName').textContent = `${it.name}: ${view ? "couldn't find it to show" : "this screen can't draw visuals (WebGL 2 isn't available)"}.`;
      return;
    }
    const url = await mediaResolver(sh);
    const err = view.load(sh, url);
    if (err) {
      $('shaderPrevName').textContent = `${it.name}: ${err}`;
      return;
    }
    $('shaderPrevName').textContent = it.name;
    shTab.item = it;
    shaderTabRun();
    // a couple of seconds in (trails and buffers built up), say so if it draws only black; it keeps playing
    setTimeout(() => {
      const black = shTab.showing === it.id && blackNote(view);
      if (black) $('shaderPrevName').textContent = `${it.name}: ${black}`;
    }, 2000);
  }

  // The Shaders tab's preview plays until you close it or pick another; it rests while the tab or the app is out of
  // sight, and picks up again when you come back.
  function shaderTabRun() {
    const v = shTab.view;
    if (!v || v.lost) return;
    const seen = !!shTab.showing && !$('page-shaders').classList.contains('hidden') && document.visibilityState !== 'hidden';
    if (seen) v.start();
    else v.stop();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' || !shTab.showing) return shaderTabRun();
    // Android can take the graphics away while the app is in the background: draw it again.
    setTimeout(() => {
      if (shTab.view && shTab.view.lost && shTab.item && shTab.showing === shTab.item.id) {
        const it = shTab.item;
        shTab.showing = '';
        guard(() => showShaderStill(it), null, 'show the visual again');
      } else shaderTabRun();
    }, 300);
  });

  async function importShaders(given) {
    const prog = popup.start('Importing visuals', ['Reading the files', 'Checking the code'], { done: 'Visuals imported' });
    try {
      const got = await H.shadersRead(prog, given);
      if (!got) return;
      prog.step(1);
      await addImported(got, 'those files');
    } finally {
      popup.close();
    }
  }
  $('btnImportShaders').addEventListener('click', () => guard(() => importShaders(), $('btnImportShaders'), 'import the visuals'));

  // ---- pasting: one box, or Lazy Mixtape Maker's "Multi-pass" (Common, Buffer A-D, Image, and each tab's inputs)
  const mp = { mode: 'one', pass: 'image', code: { common: '', A: '', B: '', C: '', D: '', image: '' },
    ins: { A: {}, B: {}, C: {}, D: {}, image: {} }, media: {} };
  const MP_LABEL = { common: 'Common', A: 'Buffer A', B: 'Buffer B', C: 'Buffer C', D: 'Buffer D', image: 'Image' };
  const CH_OPTIONS = [['noise', 'Nothing / noise texture'], ['audio', 'Music (audio)'], ['keyboard', 'Keyboard'],
    ['buffer:A', 'Buffer A'], ['buffer:B', 'Buffer B'], ['buffer:C', 'Buffer C'], ['buffer:D', 'Buffer D']];

  function mediaLabel(kind) {
    const m = /^(texture|video):(.+)$/.exec(kind);
    const n = m[2].replace(/^[0-9a-f]{8}_/, '');
    return `${m[1] === 'video' ? 'Video' : 'Picture'}: ${n}`;
  }

  function drawPassEditor() {
    document.querySelectorAll('#passTabs .pass-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.pass === mp.pass);
      b.classList.toggle('filled', !!mp.code[b.dataset.pass].trim());
    });
    $('passCode').value = mp.code[mp.pass];
    $('passCode').placeholder = mp.pass === 'image' ? 'Paste the Image tab code here (required)'
      : `Paste the ${MP_LABEL[mp.pass]} code here (leave empty if the shader has no ${MP_LABEL[mp.pass]} tab)`;
    const box = $('passChannels');
    box.textContent = '';
    if (mp.pass === 'common') return;
    const ins = mp.ins[mp.pass];
    for (let ch = 0; ch < 4; ch++) {
      const lab = el('label', '', `iChannel${ch}`);
      const sel = document.createElement('select');
      const cur = ins[ch] || 'noise';
      const opts = [...CH_OPTIONS];
      if (/^(texture|video):/.test(cur)) opts.push([cur, mediaLabel(cur)]);
      opts.push(['pick:texture', 'Picture…'], ['pick:video', 'Video clip…']);
      for (const [v, t] of opts) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = t;
        sel.appendChild(o);
      }
      sel.value = cur;
      sel.addEventListener('change', () => {
        const v = sel.value;
        if (v.startsWith('pick:')) {
          sel.value = cur;   // stays as it was unless a file is picked
          pickChannelFile(v.slice(5), mp.pass, ch);
          return;
        }
        if (v === 'noise') delete ins[ch];
        else ins[ch] = v;
        drawPassEditor();
      });
      lab.appendChild(sel);
      box.appendChild(lab);
    }
  }

  // A picture or clip for a channel, kept with the shader (named as Lazy Mixtape Maker names the files it keeps).
  function pickChannelFile(type, pass, ch) {
    const accept = type === 'video' ? 'video/*,.mp4,.webm,.mov,.mkv,.avi,.ogv' : 'image/*,.png,.jpg,.jpeg,.bmp,.gif,.webp';
    if (H.pickOne) {
      guard(async () => useChannelFile(await H.pickOne(accept, 'channel', { type, pass, ch }), type, pass, ch), null, 'use that file');
      return;
    }
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.addEventListener('change', () => guard(() => useChannelFile(inp.files && inp.files[0], type, pass, ch), null, 'use that file'));
    inp.click();
  }
  async function useChannelFile(f, type, pass, ch) {
    {
      if (!f) return;
      if (f.size >= 20 * 1024 * 1024) throw new Error(`${f.name} is 20 MB or more, and Lazy Mixtape Maker leaves files that big out of a mix. Pick a smaller ${type === 'video' ? 'clip' : 'picture'}.`);
      const bytes = new Uint8Array(await f.arrayBuffer());
      let h = '';
      try {
        const head = new Uint8Array(Math.min(bytes.length, 1 << 20) + String(f.size).length);
        head.set(bytes.subarray(0, 1 << 20));
        head.set(new TextEncoder().encode(String(f.size)), Math.min(bytes.length, 1 << 20));
        const d = new Uint8Array(await crypto.subtle.digest('SHA-1', head));
        h = Array.from(d.slice(0, 4), (x) => x.toString(16).padStart(2, '0')).join('');
      } catch (e) {
        h = Array.from(crypto.getRandomValues(new Uint8Array(4)), (x) => x.toString(16).padStart(2, '0')).join('');
      }
      const name = `${h}_${f.name.replace(/[^A-Za-z0-9._-]/g, '_')}`;
      mp.media[name] = bytes;
      mp.ins[pass][ch] = `${type}:${name}`;
      drawPassEditor();
    }
  }

  function setPasteMode(mode) {
    mp.mode = mode;
    $('pasteModeOne').classList.toggle('active', mode === 'one');
    $('pasteModeMulti').classList.toggle('active', mode === 'multi');
    $('shaderPaste').classList.toggle('hidden', mode !== 'one');
    $('multiPass').classList.toggle('hidden', mode !== 'multi');
    if (mode === 'multi') drawPassEditor();
  }
  $('pasteModeOne').addEventListener('click', () => setPasteMode('one'));
  $('pasteModeMulti').addEventListener('click', () => setPasteMode('multi'));
  document.querySelectorAll('#passTabs .pass-tab').forEach((b) => b.addEventListener('click', () => {
    mp.pass = b.dataset.pass;
    drawPassEditor();
  }));
  $('passCode').addEventListener('input', () => {
    mp.code[mp.pass] = $('passCode').value;
    const tab = document.querySelector(`#passTabs .pass-tab[data-pass="${mp.pass}"]`);
    if (tab) tab.classList.toggle('filled', !!mp.code[mp.pass].trim());
  });

  $('btnPasteShader').addEventListener('click', () => guard(async () => {
    const name = $('shaderPasteName').value.trim();
    let got;
    if (mp.mode === 'multi') {
      const buffers = {};
      for (const L of 'ABCD') buffers[L] = [mp.code[L], mp.ins[L]];
      got = window.HelperShaderImport.fromPasses(name, mp.code.common, buffers, [mp.code.image, mp.ins.image], mp.media);
    } else {
      const text = $('shaderPaste').value;
      if (!text.trim()) {
        log('Paste Shadertoy code, Shadertoy JSON or a MilkDrop preset into the box first.', 'err');
        return;
      }
      got = window.HelperShaderImport.fromText(text, name);
    }
    const added = await addImported(got, 'what you pasted');
    if (added) {
      $('shaderPaste').value = '';
      $('shaderPasteName').value = '';
      if (mp.mode === 'multi') {
        for (const k of Object.keys(mp.code)) mp.code[k] = '';
        for (const k of Object.keys(mp.ins)) mp.ins[k] = {};
        mp.media = {};
        mp.pass = 'image';
        drawPassEditor();
      }
    }
  }, $('btnPasteShader'), 'add the pasted visual'));

  // ---------- files opened from the system (double-click, "Open with") ----------
  // One at a time, in the order they came.
  let systemOpens = Promise.resolve();
  function showTab(name) {
    const tab = document.querySelector(`.tab[data-tab="${name}"]`);
    if (tab && !tab.classList.contains('active')) tab.click();
  }
  async function openFromSystem(file) {
    const name = String(file).split(/[\\/]/).pop();
    const ext = (/\.([^.\\/]+)$/.exec(name) || [])[1] || '';
    if (/^(milk|glsl|frag)$/i.test(ext)) {
      // a visual: into the Shaders tab, the same as importing it there
      showTab('shaders');
      log(`Importing "${name}" into Visuals…`);
      const got = await H.shadersReadFiles([file]);
      await addImported(got, `"${name}"`);
      return;
    }
    if (state.building) throw new Error(`Wait for the mixtape folder to finish building, then open "${name}" again`);
    if (unsavedChanges()) {
      const pick = await H.askBeforeOpening(file, state.name || 'Untitled mixtape');
      if (pick === 'cancel') {
        log(`Didn't open "${name}". The list on screen is as it was.`);
        return;
      }
      if (pick === 'save') {
        let saved;
        if (state.project) saved = await saveToProject();
        else {
          saved = await H.saveSession(session());
          if (saved) {
            markSaved();
            log(`Session saved: ${saved}`, 'good');
          }
        }
        if (!saved) {
          log(`"${state.name || 'This mixtape'}" wasn't saved, so "${name}" wasn't opened. Open it again when you're ready.`, 'err');
          return;
        }
      }
    }
    log(`Opening "${name}"…`);
    deskJob.arm(`Opening "${name}"`, { now: true });
    let opened;
    try {
      opened = await H.openSessionFile(file);
    } finally {
      deskJob.end();
    }
    await afterOpen(opened, true);
  }
  if (isDesktop && H.onOpenFile) {
    const queue = (f) => {
      systemOpens = systemOpens.then(() => guard(() => openFromSystem(f), null, `open "${String(f).split(/[\\/]/).pop()}"`)).catch(() => {});
    };
    H.onOpenFile(queue);
    window.addEventListener('lmmh-started', () => {
      H.pendingOpens().then((list) => list.forEach(queue)).catch(() => {});
    }, { once: true });
  }

  // ---------- tabs + start ----------
  document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.tabpage').forEach((pg) => pg.classList.toggle('hidden', pg.id !== `page-${tab.dataset.tab}`));
    shaderTabRun();
    if (tab.dataset.tab === 'shaders') guard(refreshShaderList, null, 'list the imported visuals');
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
      $('filesHint').textContent = 'Songs and music videos from this phone go to the computer in the song pack when you press "Save pack". MP3, WAV, FLAC, M4A and MP4, MKV, MOV, WEBM, AVI, M4V are used as they are.';
      document.querySelectorAll('.phone-only').forEach((x) => x.classList.remove('hidden'));
      $('btnSave').textContent = 'Save pack';
      $('btnSave').title = 'Pack the playlist, song info and phone songs into one file, save it on this phone, then share it to your computer';
      log('Build your tracklist here, then press "Save pack" and open the pack in the desktop app.');
    }
    state.settings = (await guard(() => H.getSettings())) || {};
    showOutDir();
    await loadDraft();
    await restoreUndo();
    if (auto.tidy && H.tidyAutosaveCovers) {
      // cover files no song uses, now or in what Undo can bring back
      const back = new Set(undoTracks().map((t) => t.cover).filter(Boolean));
      H.tidyAutosaveCovers({ has: (k) => auto.covers.has(k) || back.has(k) || state.tracks.some((t) => t.cover === k) }).catch(() => {});
    }
    if (auto.migrate) setTimeout(() => saveDraft(true), 2500);
    // the phone's clean-up of song copies goes by the list as it is from now on (not a saved copy of it)
    if (H.useList) H.useList(() => [...state.tracks, ...undoTracks()]);   // (songs Undo can bring back keep their files)
    // The phone app tells the log what it's doing in the background (keeping copies of songs).
    window.addEventListener('helper-note', (e) => { if (e.detail && e.detail.msg) log(e.detail.msg, e.detail.kind); });
    // Android may close the app while it's in the background, so save the mixtape whenever it's put away.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        saveDraft(true);
        return;
      }
      // Android can take the graphics away while the app is in the background: draw the preview again.
      setTimeout(() => {
        if (vis.open && vis.kind === 'shader' && vis.view && vis.view.lost) {
          guard(async () => {
            const wasPlaying = vis.playing;
            await showVisual();
            if (wasPlaying && vis.playing) runVisual(true);
          }, null, 'show the visual again');
        }
      }, 300);
    });
    window.addEventListener('pagehide', () => saveDraft(true));
    renderTracks();
    // the phone puts back the box, tab, searches and scrolling as they were if Android closed the app meanwhile
    await guard(() => restoreUi(), null, 'put back where you were');
    ui.ready = true;
    // files picked just before Android closed the app (the picker was open): finish what they were picked for
    if (H.onRestoredPick) H.onRestoredPick((r) => guard(() => finishRestoredPick(r), null, 'use the file you picked'));
    checkUpdates();
    showFileTypes();
    // files double-clicked before the window was ready can open now
    window.dispatchEvent(new Event('lmmh-started'));
  }

  // ---------- coming back to where you were (phone) ----------
  // Android closes an app that's in the background when it wants the memory (switching to Chrome to look a song up is
  // enough), and the app starts again from the top when you come back. The mix is in the auto save, but an open song
  // info box, what you'd typed in it, the tab, searches and where you'd scrolled to were lost. So the app notes where
  // you are whenever it's put away (and a moment after each change), and puts it all back when it starts again.
  // Changes in a box come back unsaved: Save keeps them, Cancel drops them, as before.
  const ui = { timer: null, ready: false, writing: null, again: false };
  const UI_MAX_AGE = 12 * 3600e3;
  function uiListKey() {
    return `${state.created || ''}|${state.tracks.length}`;
  }
  function uiScrolls() {
    const out = {};
    const page = document.scrollingElement;
    if (page && page.scrollTop) out.page = page.scrollTop;
    for (const id of ['tracklist', 'results', 'shaderList']) if ($(id) && $(id).scrollTop) out[id] = $(id).scrollTop;
    return out;
  }
  function uiSnapshot() {
    const snap = { v: 1, at: Date.now(), list: uiListKey(), tab: (document.querySelector('.tab.active') || {}).dataset?.tab || 'yt',
      inputs: {}, scroll: uiScrolls() };
    for (const id of ['searchBox', 'linkBox', 'shaderPaste', 'shaderPasteName']) if ($(id).value) snap.inputs[id] = $(id).value;
    if (lastResults && $('results').querySelector('.result')) snap.results = lastResults;
    if (mp.mode === 'multi' || Object.values(mp.code).some((c) => c.trim())) snap.paste = { mode: mp.mode, pass: mp.pass, code: mp.code, ins: mp.ins };
    const info0 = $('infoDlg');
    if (info0.open && state.tracks[info.index]) {
      const t = state.tracks[info.index];
      const d = { id: 'info', index: info.index, track: t.id, title: $('infoTitle').value, artist: $('infoArtist').value,
        noVocals: $('infoNoVocals').checked, cover: info.cover === undefined ? 'own' : info.cover, pending: {},
        visChoice: vis.choice, ytRow: !$('visYtRow').classList.contains('hidden'), ytUrl: $('visYtUrl').value,
        listOpen: !$('visList').classList.contains('hidden'), visFind: $('visFind').value, listScroll: $('visItems').scrollTop,
        scroll: info0.scrollTop || 0 };
      if (info.cover && info.pending[info.cover]) d.pending[info.cover] = info.pending[info.cover];
      if (vis.clip) {
        const { url, ...clip } = vis.clip;   // (a clip's address is made again when it's shown)
        d.visClip = clip;
      }
      if (info.found) {
        d.found = info.found;
        d.chosen = info.chosen;
      }
      if (!$('visYtFound').classList.contains('hidden')) {
        if (vis.ytFound) d.ytFound = vis.ytFound;
        else d.ytQuery = $('visYtQuery').value;
      }
      snap.dialog = d;
    } else if ($('dupeDlg').open) {
      snap.dialog = { id: 'dupe', picks: Object.fromEntries([...$('dupeList').querySelectorAll('input[type=radio]:checked')].map((r) => [r.name, r.value])),
        scroll: $('dupeDlg').scrollTop || 0 };
    } else if ($('settingsDlg').open) snap.dialog = { id: 'settings' };
    else if ($('aboutDlg').open) snap.dialog = { id: 'about' };
    return snap;
  }
  async function writeUi() {
    if (isDesktop || !ui.ready) return;
    if (ui.writing) {
      ui.again = true;
      return;
    }
    clearTimeout(ui.timer);
    ui.writing = (async () => {
      let text = '';
      try {
        text = JSON.stringify(uiSnapshot());
      } catch (e) {
        return;
      }
      if (H.keepUi) await H.keepUi(text).catch(() => {});
      else {
        try {
          localStorage.setItem('lmmh-ui', text);
        } catch (e) { /* only a convenience */ }
      }
    })();
    try {
      await ui.writing;
    } finally {
      ui.writing = null;
      if (ui.again) {
        ui.again = false;
        uiSoon();
      }
    }
  }
  function uiSoon(ms = 700) {
    if (isDesktop || !ui.ready) return;
    clearTimeout(ui.timer);
    ui.timer = setTimeout(writeUi, ms);
  }
  async function restoreUi() {
    if (isDesktop) return;
    let snap = null;
    try {
      const text = H.readUi ? await H.readUi() : localStorage.getItem('lmmh-ui');
      snap = text ? JSON.parse(text) : null;
    } catch (e) {
      snap = null;
    }
    if (!snap || snap.v !== 1 || !(Date.now() - snap.at < UI_MAX_AGE)) return;
    const back = [];
    const tab = document.querySelector(`.tab[data-tab="${snap.tab}"]`);
    if (tab && !tab.classList.contains('active')) {
      tab.click();
      back.push('the tab');
    }
    for (const [id, v] of Object.entries(snap.inputs || {})) if ($(id) && typeof v === 'string') $(id).value = v;
    if (Array.isArray(snap.results) && snap.results.length) renderResults(snap.results);
    if (snap.paste && snap.paste.code) {
      Object.assign(mp.code, snap.paste.code);
      // (a picture or clip picked for a channel isn't kept: that channel goes back to noise, to be picked again)
      for (const k of Object.keys(mp.ins)) {
        const got = (snap.paste.ins && snap.paste.ins[k]) || {};
        mp.ins[k] = Object.fromEntries(Object.entries(got).filter(([, v]) => typeof v === 'string' && !/^(texture|video):/.test(v)));
      }
      mp.pass = snap.paste.pass || 'image';
      setPasteMode(snap.paste.mode === 'multi' ? 'multi' : 'one');
    }
    const d = snap.dialog;
    const sameList = snap.list === uiListKey();
    if (d && d.id === 'info' && sameList) {
      let i = state.tracks[d.index] && state.tracks[d.index].id === d.track ? d.index : state.tracks.findIndex((t) => t.id === d.track);
      if (i >= 0) {
        await openInfo(i, d);
        const t = state.tracks[i];
        back.push(`the song info for "${[t.artist, t.title].filter(Boolean).join(' - ') || t.filename || `song ${i + 1}`}", with the changes you hadn't saved yet`);
        if (d.scroll) setTimeout(() => { $('infoDlg').scrollTop = d.scroll; }, 400);
      }
    } else if (d && d.id === 'dupe' && sameList) {
      $('btnDupes').click();
      if ($('dupeDlg').open) {
        for (const [name, value] of Object.entries(d.picks || {})) {
          const r = $('dupeList').querySelector(`input[type=radio][name="${CSS.escape(name)}"][value="${CSS.escape(value)}"]`);
          if (r && !r.checked) {
            r.checked = true;
            r.dispatchEvent(new Event('change'));
          }
        }
        if (d.scroll) $('dupeDlg').scrollTop = d.scroll;
        back.push('the duplicates you were going through');
      }
    } else if (d && d.id === 'settings') await openSettings();
    else if (d && d.id === 'about') $('btnAbout').click();
    // where the page and lists were scrolled to (once they've drawn)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const sc = snap.scroll || {};
    for (const [id, top] of Object.entries(sc)) {
      if (id === 'page' && document.scrollingElement) document.scrollingElement.scrollTop = top;
      else if ($(id)) $(id).scrollTop = top;
    }
    if (back.length) log(`Android closed the app while it was in the background, so it put back where you were: ${back.join(' and ')}.`);
  }
  async function finishRestoredPick({ purpose, ctx, files }) {
    const names = files.map((f) => `"${f.name}"`).join(', ');
    log(`Android closed the app while the file picker was open. The app is back, and ${files.length === 1 ? 'the file' : 'the files'} you picked (${names}) ${files.length === 1 ? 'is' : 'are'} being used now.`);
    const songBox = async () => {
      const i = state.tracks.findIndex((t) => t.id === (ctx && ctx.track));
      if (i < 0) throw new Error(`The song you picked ${names} for isn't on the list any more`);
      if (!($('infoDlg').open && info.index === i)) await openInfo(i);
      return state.tracks[i];
    };
    if (purpose === 'shaders') {
      const tab = document.querySelector('.tab[data-tab="shaders"]');
      if (tab && !tab.classList.contains('active')) tab.click();
      await importShaders(files);
    } else if (purpose === 'songs') await addPhoneSongs(files);
    else if (purpose === 'open') await afterOpen(await openOnPhone(files));
    else if (purpose === 'cover') {
      await songBox();
      await useCoverFile(await H.asFile(files[0]));
    } else if (purpose === 'clip') {
      const t = await songBox();
      const c = await H.pickClip(files.slice(0, 1));
      if (!c) return;
      vis.clip = c;
      vis.choice = '@clip';
      fillVisualSelect(t);
      await showVisual();
      uiSoon(0);
    } else if (purpose === 'channel' && ctx && mp.ins[ctx.pass]) {
      const tab = document.querySelector('.tab[data-tab="shaders"]');
      if (tab && !tab.classList.contains('active')) tab.click();
      setPasteMode('multi');
      mp.pass = ctx.pass;
      await useChannelFile(await H.asFile(files[0]), ctx.type === 'video' ? 'video' : 'texture', ctx.pass, Number(ctx.ch) || 0);
    }
  }

  if (!isDesktop) {
    // put away: note it straight away (Android may close the app at any moment after)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        writeUi();
        keepUndo();
      }
    });
    window.addEventListener('pagehide', () => {
      writeUi();
      keepUndo();
    });
    // and a moment after each change, in case the note when it's put away doesn't get written in time
    for (const ev of ['input', 'change', 'click', 'close']) document.addEventListener(ev, () => uiSoon(), true);
    document.addEventListener('scroll', () => uiSoon(1500), { capture: true, passive: true });
  }

  start();
})();
