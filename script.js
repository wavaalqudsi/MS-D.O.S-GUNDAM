/* =====================================================================
   G.U.N.D.A.M. M.O.S. — Simulasi DOS Kokpit Gundam (Kelas X SMK)
   ---------------------------------------------------------------------
   Modul di dalam file ini (berurutan):
     1. CONFIG & UTIL          6. Mission  (pelacak langkah & tahap)
     2. Sound  (audio manager) 7. Terminal / Explorer / Lamps / Help
     3. FS     (virtual FS)    8. Shell    (parser perintah DOS)
     4. STAGES (materi 5 tahap) 9. Cutscene
     5. Session (state)        10. Game    (state machine)
   Dibuat tanpa library; berjalan langsung dengan klik index.html.
   ===================================================================== */
(() => {
'use strict';

/* =====================================================================
   1. CONFIG & UTIL
   ===================================================================== */
const CONFIG = {
  video: { intro: 'assets/video/intro.mp4', outro: 'assets/video/outro.mp4' },
  audio: {
    menuBgm: 'assets/audio/menu_bgm.mp3',
    bgm:     'assets/audio/bgm.mp3',
    type:    'assets/audio/type.mp3',
    enter:   'assets/audio/enter.mp3',
    error:   'assets/audio/error.mp3',
    success: 'assets/audio/success.mp3',
  },
  bootMs: 2500,          // lama layar biru O.M.N.I.
  videoGuardMs: 9000,    // batas tunggu video yang tidak kunjung siap (koneksi lambat)
  finaleDelayMs: 3600,   // jeda sebelum outro setelah OS 100%
  lampMs: 2200,          // lama lampu indikator menyala
  totalStages: 5,
  maxLines: 900,         // batas baris riwayat terminal
};

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const padR = (s, n) => String(s).padEnd(n);
const padL = (s, n) => String(s).padStart(n);
const fmt = n => Number(n).toLocaleString('en-US');
const eq = (a, b) => String(a).toUpperCase() === String(b).toUpperCase();
const two = n => String(n).padStart(2, '0');
const NOW = new Date();
const DATE_STR = `${two(NOW.getDate())}-${two(NOW.getMonth() + 1)}-${NOW.getFullYear()}`;
const TIME_STR = `${two(NOW.getHours())}:${two(NOW.getMinutes())}`;

function lev(a, b) {            // jarak edit (untuk saran "mungkin maksudmu")
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

/* =====================================================================
   2. SOUND — file .mp3 bila ada, fallback Web Audio synthesizer
   ===================================================================== */
const Sound = (() => {
  const el = {}, ready = {}, failed = {};
  let ctx = null, master = null, bgmBus = null, bgmTimer = null;
  let muted = false, paused = false, bgmTrack = null, bgmPending = false, lastType = 0;

  try { muted = localStorage.getItem('gmos.muted') === '1'; } catch (e) { /* abaikan */ }

  function preload() {
    Object.entries(CONFIG.audio).forEach(([k, src]) => {
      const a = new window.Audio();
      ready[k] = false; failed[k] = false;
      a.preload = 'auto';
      a.addEventListener('canplay', () => { ready[k] = true; failed[k] = false; });
      a.addEventListener('error', () => { ready[k] = false; failed[k] = true; });
      a.src = src;
      el[k] = a;
    });
    ['bgm', 'menuBgm'].forEach(k => {
      if (!el[k]) return;
      el[k].loop = true;
      el[k].volume = k === 'menuBgm' ? 0.32 : 0.35;
      el[k].muted = muted;
    });
  }

  function unlock() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = muted ? 0 : 1;
        master.connect(ctx.destination);
      }
    }
    if (ctx && ctx.state === 'suspended' && !paused) {
      ctx.resume().then(() => { if (bgmTrack && bgmPending && !paused) startBgm(bgmTrack, true); }).catch(() => {});
    }
    if (bgmTrack && bgmPending && !paused) startBgm(bgmTrack, true);
  }

  function tone({ type = 'sine', f = 440, f2 = null, dur = 0.1, vol = 0.1, at = 0, bus = null }) {
    if (!ctx) return;
    const t0 = ctx.currentTime + at;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + Math.min(0.012, dur / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(bus || master);
    o.start(t0); o.stop(t0 + dur + 0.03);
  }

  function noise({ dur = 0.05, vol = 0.05, at = 0, hp = 1000 }) {
    if (!ctx) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
    const g = ctx.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(master);
    src.start(ctx.currentTime + at);
  }

  const synth = {
    type()    { noise({ dur: 0.03, vol: 0.05, hp: 2500 }); tone({ type: 'square', f: 1400 + Math.random() * 400, f2: 700, dur: 0.03, vol: 0.014 }); },
    enter()   { tone({ type: 'triangle', f: 320, f2: 120, dur: 0.14, vol: 0.16 }); noise({ dur: 0.05, vol: 0.05, hp: 800 }); },
    error()   { tone({ type: 'sawtooth', f: 240, f2: 150, dur: 0.22, vol: 0.09 }); tone({ type: 'sawtooth', f: 200, f2: 90, dur: 0.3, vol: 0.09, at: 0.2 }); },
    success() { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone({ type: 'triangle', f, dur: 0.22, vol: 0.12, at: i * 0.1 })); tone({ type: 'sine', f: 1568, dur: 0.55, vol: 0.06, at: 0.42 }); },
    boot()    { tone({ type: 'sawtooth', f: 60, f2: 420, dur: 1.3, vol: 0.07 }); [220, 277.18, 329.63, 440].forEach((f, i) => tone({ type: 'triangle', f, dur: 1.6, vol: 0.06, at: 1 + i * 0.08 })); },
    ignition(){ tone({ type: 'sawtooth', f: 45, f2: 28, dur: 0.9, vol: 0.2 }); noise({ dur: 0.5, vol: 0.08, hp: 200 }); tone({ type: 'square', f: 880, f2: 1760, dur: 0.12, vol: 0.05, at: 0.3 }); },
    click()   { tone({ type: 'square', f: 660, f2: 440, dur: 0.05, vol: 0.05 }); },
  };

  function play(name) {
    if (muted || paused) return;
    if (name === 'type') {                                  // batasi laju SFX ketikan
      const t = performance.now();
      if (t - lastType < 28) return;
      lastType = t;
    }
    if (ready[name] && el[name]) {
      try {
        const a = el[name].cloneNode();
        a.volume = name === 'type' ? 0.5 : 0.85;
        a.play().catch(() => synth[name] && synth[name]());
      } catch (e) { synth[name] && synth[name](); }
      return;
    }
    if (synth[name]) { unlock(); synth[name](); }
  }

  /* ---- BGM (menu & gameplay) ---- */
  function startSynthBgm(track = 'game') {
    if (!ctx) return;
    if (ctx.state === 'suspended') { bgmPending = true; return; }
    if (bgmTimer) return;
    bgmBus = ctx.createGain(); bgmBus.gain.value = track === 'menu' ? 0.45 : 0.55; bgmBus.connect(master);
    const prog = track === 'menu'
      ? [[130.81, 196.00, 246.94], [110.00, 164.81, 220.00], [87.31, 130.81, 196.00], [98.00, 146.83, 220.00]]
      : [[110, 164.81, 220], [87.31, 130.81, 174.61], [98, 146.83, 196], [82.41, 123.47, 164.81]];
    let step = 0;
    const bar = () => {
      const chord = prog[step++ % prog.length];
      chord.forEach(f => tone({ type: 'triangle', f, dur: 4.6, vol: 0.05, bus: bgmBus }));
      for (let i = 0; i < 8; i++) {
        const f = chord[i % 3] * (i % 4 === 3 ? 4 : 2);
        tone({ type: 'sine', f, dur: 0.45, vol: track === 'menu' ? 0.025 : 0.035, at: i * 0.5, bus: bgmBus });
      }
      tone({ type: 'sine', f: chord[0] / 2, dur: 3.8, vol: 0.07, bus: bgmBus });
    };
    bar();
    bgmTimer = setInterval(() => { if (!paused) bar(); }, 4000);
  }
  function stopSynthBgm() {
    if (bgmTimer) { clearInterval(bgmTimer); bgmTimer = null; }
    if (bgmBus && ctx) {
      const g = bgmBus.gain; g.cancelScheduledValues(ctx.currentTime);
      g.setTargetAtTime(0, ctx.currentTime, 0.4);
      bgmBus = null;
    }
  }

  function startBgm(track = 'game', force = false) {
    if (!force && bgmTrack === track && !bgmPending) return;   // lanjutkan loop tanpa restart
    if (bgmTrack && bgmTrack !== track) stopBgm();
    bgmTrack = track;
    bgmPending = false;
    const key = track === 'menu' ? 'menuBgm' : 'bgm';
    const audioEl = el[key];
    if (!audioEl || failed[key]) {
      if (ctx) { startSynthBgm(track); } else { bgmPending = true; }
      return;
    }
    if (!force) audioEl.currentTime = 0;
    const p = audioEl.play();
    if (p && p.catch) p.catch(err => {
      if (bgmTrack !== track) return;
      if (err && err.name === 'NotAllowedError') { bgmPending = true; return; }
      if (ctx) startSynthBgm(track); else bgmPending = true;
    });
  }
  function stopBgm() {
    bgmTrack = null;
    bgmPending = false;
    if (el.bgm) el.bgm.pause();
    if (el.menuBgm) el.menuBgm.pause();
    stopSynthBgm();
  }

  function setMuted(m) {
    muted = !!m;
    if (master) master.gain.value = muted ? 0 : 1;
    if (el.bgm) el.bgm.muted = muted;
    if (el.menuBgm) el.menuBgm.muted = muted;
    try { localStorage.setItem('gmos.muted', muted ? '1' : '0'); } catch (e) { /* abaikan */ }
  }
  function setPaused(p) {
    paused = !!p;
    const key = bgmTrack === 'menu' ? 'menuBgm' : 'bgm';
    if (p) {
      if (ctx) ctx.suspend().catch(() => {});
      if (el.bgm) el.bgm.pause();
      if (el.menuBgm) el.menuBgm.pause();
    } else {
      if (ctx) ctx.resume().catch(() => {});
      if (bgmTrack && ready[key] && el[key]) el[key].play().catch(() => {});
    }
  }

  return {
    preload, unlock, play, startBgm, stopBgm, setMuted, setPaused,
    isMuted: () => muted,
    toggleMute() { setMuted(!muted); return muted; },
  };
})();

/* =====================================================================
   3. VIRTUAL FILE SYSTEM (drive C:)
   ===================================================================== */
const F = (name, content = '', o = {}) => ({ name, type: 'file', parent: null, content, size: o.size ?? content.length, ...o });
const D = (name, o = {}) => ({ name, type: 'dir', parent: null, children: [], ...o });

const FS = (() => {
  let root = null, clock = 0;
  const isWild = s => /[*?]/.test(s);

  function wildRe(p) {
    if (p === '*.*' || p === '*') return /^.*$/;
    const re = p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp('^' + re + '$', 'i');
  }
  const child = (dir, name) => dir.children.find(c => eq(c.name, name)) || null;
  const match = (dir, pattern) => { const re = wildRe(pattern); return dir.children.filter(c => re.test(c.name)); };
  function pathOf(node) {
    const parts = [];
    for (let n = node; n && n.parent; n = n.parent) parts.unshift(n.name);
    return 'C:\\' + parts.join('\\');
  }
  const inside = (node, anc) => { for (let n = node; n; n = n.parent) if (n === anc) return true; return false; };
  function add(parent, node) { node.parent = parent; node.mtime = ++clock; parent.children.push(node); return node; }
  function remove(node) { const p = node.parent; if (p) p.children.splice(p.children.indexOf(node), 1); node.parent = null; }
  const sizeOf = n => (n.type === 'dir' ? 0 : n.size);
  const extOf = n => { const i = n.name.lastIndexOf('.'); return i < 0 ? '' : n.name.slice(i + 1).toUpperCase(); };

  /* Resolve jalur DOS (C:\a\b, ..\x, x\y). Hasil: {node,parent,name,trail} atau {err} */
  function resolve(str, cwd) {
    let s = String(str).replace(/\//g, '\\');
    let cur = cwd;
    const m = s.match(/^([A-Za-z]):(.*)$/);
    if (m) {
      if (m[1].toUpperCase() !== 'C') return { err: 'drive' };
      s = m[2];
    }
    if (s.startsWith('\\')) cur = root;
    const parts = s.split('\\').filter(p => p.length);
    const trail = [cur];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i], last = i === parts.length - 1;
      if (cur.type !== 'dir') return { err: 'path' };
      if (p === '.') continue;
      if (p === '..') { cur = cur.parent || cur; trail.push(cur); continue; }
      const c = child(cur, p);
      if (!c) return last ? { node: null, parent: cur, name: p, trail } : { err: 'path' };
      cur = c; trail.push(c);
    }
    return { node: cur, parent: cur.parent, name: cur.name, trail };
  }

  /* Pecah argumen berkas menjadi {dir, pattern} (mendukung wildcard) */
  function target(str, cwd) {
    const s = String(str).replace(/\//g, '\\');
    const idx = Math.max(s.lastIndexOf('\\'), s.lastIndexOf(':'));
    const dirPart = idx >= 0 ? s.slice(0, idx + 1) : '';
    const filePart = s.slice(idx + 1);
    if (isWild(filePart)) {
      const r = dirPart ? resolve(dirPart, cwd) : { node: cwd };
      if (r.err || !r.node || r.node.type !== 'dir') return { err: 'path' };
      return { dir: r.node, pattern: filePart, wild: true };
    }
    const r = resolve(s, cwd);
    if (r.err) return { err: r.err };
    if (!r.node) return { dir: r.parent, pattern: r.name, missing: true };
    if (r.node.type === 'dir') return { dir: r.node, pattern: '*.*', isDir: true, node: r.node };
    return { dir: r.node.parent, pattern: r.node.name, node: r.node };
  }

  function treeLines(dir) {
    const lines = [];
    (function walk(d, prefix) {
      const kids = d.children.filter(c => !c.hidden)
        .sort((a, b) => (b.type === 'dir') - (a.type === 'dir') || a.name.localeCompare(b.name));
      kids.forEach((k, i) => {
        const last = i === kids.length - 1;
        lines.push(prefix + (last ? '\u2514\u2500\u2500 ' : '\u251C\u2500\u2500 ') + k.name + (k.type === 'dir' ? '\\' : ''));
        if (k.type === 'dir') walk(k, prefix + (last ? '    ' : '\u2502   '));
      });
    })(dir, '');
    return lines;
  }

  function build() {
    clock = 0;
    root = D('C:', { lock: 'all' });
    const os = add(root, D('STRIKE_OS', { lock: 'all' }));
    STAGES.forEach((st, i) => {
      const d = add(os, D(st.folder, { lock: 'all', stageIndex: i }));
      st.seed(d);
    });
  }

  return {
    build, child, match, pathOf, inside, add, remove, resolve, target, treeLines, wildRe,
    isWild, sizeOf, extOf,
    get root() { return root; },
    byRel(rel) { const r = resolve('\\' + rel, root); return r.err ? null : r.node; },
  };
})();

/* =====================================================================
   4. STAGES — materi 5 tahap DOS
   ===================================================================== */
const BOOT_EXPECTED = ['CLS', 'ECHO OFF', 'ECHO PHASE SHIFT ARMOR: ONLINE', 'PAUSE'];
const batLines = node => node.content.split(/\r?\n/)
  .map(l => l.trim().replace(/^@/, '').trim().replace(/\s+/g, ' ').toUpperCase()).filter(Boolean);
const isBatValid = node => { const l = batLines(node); return l.length === BOOT_EXPECTED.length && l.every((x, i) => x === BOOT_EXPECTED[i]); };
const seed = (dir, nodes) => nodes.forEach(n => FS.add(dir, n));

const STAGES = [
  /* ---------------------------- TAHAP 1 ---------------------------- */
  {
    folder: '01_DIAGNOSTIC', title: 'DIAGNOSTIK SISTEM',
    topic: 'Perintah Internal vs Eksternal, TYPE, switch DIR',
    briefing: [
      'Sistem tempur G.U.N.D.A.M. perlu didiagnosis lebih dulu.',
      'Masuk ke folder 01_DIAGNOSTIC (perintah CD) lalu baca berkas INFO.TXT (perintah TYPE).',
    ],
    seed(d) {
      seed(d, [
        F('INFO.TXT', [
          '=============== INFO.TXT :: DIAGNOSTIK SISTEM ===============',
          'Pilot, sebelum OS dikalibrasi, pahami 2 jenis perintah DOS:',
          '',
          '1. PERINTAH INTERNAL  -> sudah tertanam di COMMAND.COM.',
          '   Contoh: DIR, CD, MD, RD, TYPE, COPY, REN, DEL, CLS, PROMPT',
          '   Selalu bisa dipakai tanpa berkas tambahan.',
          '',
          '2. PERINTAH EKSTERNAL -> butuh berkas program sendiri (.COM/.EXE/.BAT).',
          '   Contoh: TREE (TREE.COM), DELTREE (DELTREE.EXE), FORMAT, CHKDSK.',
          '   Jika berkasnya tidak ada: "Bad command or file name".',
          '',
          'TUGAS TAHAP 1:',
          '  DIR /a   -> tampilkan SEMUA berkas, termasuk yang HIDDEN (tersembunyi)',
          '  DIR /os  -> urutkan berkas menurut ukuran (size), kecil ke besar',
          '  TREE     -> perintah EKSTERNAL, tampilkan pohon direktori',
          '=============================================================',
        ].join('\n'), { lock: 'all', size: 1536 }),
        F('TREE.COM', 'MZ\u0002\u0000 [program eksternal TREE]', { lock: 'all', size: 1024, program: 'TREE' }),
        F('SYS.HID', '[BERKAS SISTEM TERSEMBUNYI]\nOMNI-KEY : 0xG-UNDAM-0079\nJangan dihapus! Berkas ini hanya tampak dengan DIR /a.', { lock: 'all', size: 256, hidden: true }),
      ]);
    },
    steps: [
      { label: 'Masuk ke folder 01_DIAGNOSTIC (perintah CD)', cmd: 'CD 01_DIAGNOSTIC', test: g => g.inDir('01_DIAGNOSTIC') },
      { label: 'Baca instruksi dengan TYPE INFO.TXT', cmd: 'TYPE INFO.TXT', test: g => g.flag('typed:INFO.TXT') },
      { label: 'Tampilkan berkas tersembunyi: DIR /a', cmd: 'DIR /a', test: g => g.flag('dirA') },
      { label: 'Urutkan berkas menurut ukuran: DIR /os', cmd: 'DIR /os', test: g => g.flag('dirOS') },
      { label: 'Jalankan perintah eksternal: TREE', cmd: 'TREE', test: g => g.flag('tree') },
    ],
    complete: [
      'ANALISIS: DIR /a membuka berkas HIDDEN (SYS.HID), DIR /os mengurutkan menurut ukuran.',
      'TREE adalah perintah EKSTERNAL: berhasil karena berkas TREE.COM ada di sistem.',
      'Perintah INTERNAL (DIR, TYPE, CD) tertanam di COMMAND.COM sehingga selalu tersedia.',
    ],
    help: {
      rows: [
        ['CD <folder>', 'Pindah direktori aktif (internal)', 'CD 01_DIAGNOSTIC'],
        ['TYPE <berkas>', 'Tampilkan isi berkas teks (internal)', 'TYPE INFO.TXT'],
        ['DIR /a', 'Tampilkan SEMUA berkas termasuk hidden', 'DIR /a'],
        ['DIR /o[n|e|s|d]', 'Urutkan: n=nama, e=ekstensi, s=ukuran, d=tanggal (tanda - = dibalik)', 'DIR /os'],
        ['DIR /w /p /s /b', 'Tampilan lebar / per-halaman / dengan sub-direktori / nama saja', 'DIR /w'],
        ['TREE', 'Pohon direktori (EKSTERNAL: butuh TREE.COM)', 'TREE'],
      ],
      notes: [
        '<b>Internal</b> = ada di COMMAND.COM (DIR, CD, TYPE, MD, RD, COPY, REN, DEL, PROMPT, CLS).',
        '<b>Eksternal</b> = butuh berkas .COM/.EXE/.BAT sendiri (TREE, DELTREE, FORMAT, CHKDSK). Tanpa berkasnya muncul <code>Bad command or file name</code>.',
      ],
    },
  },

  /* ---------------------------- TAHAP 2 ---------------------------- */
  {
    folder: '02_STRUKTUR', title: 'MANAJEMEN DIREKTORI',
    topic: 'MD, CD, CD .., RD (2 syarat mutlak RD)',
    briefing: [
      'Rapikan struktur direktori modul. Buat folder BACKUP dan buang folder CACHE.',
      'Baca GUIDE.TXT dulu. Awas: perintah RD punya 2 syarat mutlak!',
    ],
    seed(d) {
      const cache = D('CACHE');
      seed(cache, [F('OLD.TMP', 'sisa cache lama', { size: 512 })]);
      seed(d, [
        F('GUIDE.TXT', [
          '=============== GUIDE.TXT :: STRUKTUR DIREKTORI ===============',
          'MD <nama>     (MKDIR)  : membuat direktori baru.',
          'CD <nama>     (CHDIR)  : pindah ke direktori <nama>.',
          'CD ..                 : naik satu tingkat ke direktori induk.',
          'RD <nama>     (RMDIR)  : menghapus direktori.',
          '',
          'DUA SYARAT MUTLAK RD:',
          '  1. Direktori yang dihapus harus KOSONG (tanpa berkas/sub-direktori).',
          '  2. Posisi prompt harus DI LUAR direktori yang akan dihapus.',
          '',
          'TUGAS TAHAP 2:',
          '  a) Buat folder baru bernama BACKUP  -> MD BACKUP',
          '  b) Hapus folder CACHE (isinya OLD.TMP). Kosongkan dulu dengan DEL,',
          '     keluar dengan CD .., baru RD CACHE.',
          '===============================================================',
        ].join('\n'), { lock: 'all', size: 1280 }),
        cache,
      ]);
    },
    steps: [
      { label: 'Masuk ke folder 02_STRUKTUR (perintah CD)', cmd: 'CD ..\\02_STRUKTUR', test: g => g.inDir('02_STRUKTUR') },
      { label: 'Baca panduan: TYPE GUIDE.TXT', cmd: 'TYPE GUIDE.TXT', test: g => g.flag('typed:GUIDE.TXT') },
      { label: 'Buat folder baru: MD BACKUP', cmd: 'MD BACKUP', test: g => g.exists('02_STRUKTUR\\BACKUP') },
      { label: 'Hapus folder CACHE dengan RD (ingat 2 syarat RD!)', cmd: 'RD CACHE', test: g => !g.exists('02_STRUKTUR\\CACHE') },
    ],
    complete: [
      'ANALISIS: MD membuat folder, CD .. naik ke induk, RD hanya menghapus folder KOSONG',
      'dan hanya dari posisi DI LUAR folder itu. Untuk menghapus folder berisi sekaligus,',
      'DOS punya perintah eksternal DELTREE.',
    ],
    help: {
      rows: [
        ['MD <nama>', 'Membuat direktori baru (MKDIR)', 'MD BACKUP'],
        ['CD <nama>', 'Masuk ke direktori', 'CD CACHE'],
        ['CD ..', 'Naik satu tingkat (ke direktori induk)', 'CD ..'],
        ['DEL <berkas>', 'Menghapus berkas (untuk mengosongkan folder)', 'DEL OLD.TMP'],
        ['RD <nama>', 'Menghapus direktori KOSONG dari luar folder itu', 'RD CACHE'],
        ['TYPE <berkas>', 'Membaca berkas teks', 'TYPE GUIDE.TXT'],
      ],
      notes: [
        '<b>2 syarat mutlak RD:</b> (1) folder harus <u>kosong</u>, (2) prompt harus berada <u>di luar</u> folder tersebut.',
        'Urutan aman: <code>CD CACHE</code> &rarr; <code>DEL OLD.TMP</code> &rarr; <code>CD ..</code> &rarr; <code>RD CACHE</code>.',
      ],
    },
  },

  /* ---------------------------- TAHAP 3 ---------------------------- */
  {
    folder: '03_CLEANUP', title: 'PEMBERSIHAN BERKAS & WILDCARD',
    topic: 'DIR/DEL/COPY/REN dengan wildcard * dan ?',
    briefing: [
      'Virus terdeteksi! Bersihkan berkas .err dan trojan.exe dengan wildcard.',
      'Selamatkan core.bak ke folder BACKUP, lalu ganti namanya.',
    ],
    seed(d) {
      seed(d, [
        F('ALERT.TXT', [
          '=============== ALERT.TXT :: PERINGATAN VIRUS ===============',
          'Terdeteksi berkas berbahaya: a_bug.err, b_bug.err, bug.err, trojan.exe.',
          '',
          'WILDCARD:',
          '  *  = mewakili BANYAK karakter       (DEL *.err   -> semua berkas .err)',
          '  ?  = mewakili TEPAT 1 karakter       (DIR ?_bug.err -> a_bug.err, b_bug.err)',
          '',
          'TUGAS TAHAP 3 (urut):',
          '  1. Lihat dulu berkas yang cocok pola 1 karakter : DIR ?_bug.err',
          '  2. Hapus semua berkas .err                      : DEL *.err',
          '  3. Hapus virus                                  : DEL trojan.exe',
          '  4. Salin core.bak ke ..\\02_STRUKTUR\\BACKUP      : COPY core.bak ..\\02_STRUKTUR\\BACKUP',
          '  5. Ganti nama core.bak menjadi core.sys         : REN core.bak core.sys',
          '=============================================================',
        ].join('\n'), { lock: 'all', size: 1024 }),
        F('a_bug.err', 'ERR 0x01 : buffer overflow', { size: 128, danger: true }),
        F('b_bug.err', 'ERR 0x02 : stack corrupt', { size: 160, danger: true }),
        F('bug.err', 'ERR 0x03 : unknown fault', { size: 96, danger: true }),
        F('trojan.exe', 'MZ\u0090\u0000 [TROJAN]', { size: 8192, danger: true, malware: true }),
        F('core.bak', '[CORE BACKUP DATA] gundam-core v1', { lock: 'del', size: 4096 }),
      ]);
    },
    steps: [
      { label: 'Masuk ke folder 03_CLEANUP (perintah CD)', cmd: 'CD ..\\03_CLEANUP', test: g => g.inDir('03_CLEANUP') },
      { label: 'Baca peringatan: TYPE ALERT.TXT', cmd: 'TYPE ALERT.TXT', test: g => g.flag('typed:ALERT.TXT') },
      { label: 'Saring pola 1 karakter di awal: DIR ?_bug.err', cmd: 'DIR ?_bug.err', test: g => g.flag('dirWild') },
      { label: 'Hapus semua berkas .err: DEL *.err', cmd: 'DEL *.err', test: g => g.flag('dirWild') && g.count('03_CLEANUP', /\.err$/i) === 0 },
      { label: 'Hapus virus: DEL trojan.exe', cmd: 'DEL trojan.exe', test: g => !g.exists('03_CLEANUP\\trojan.exe') },
      { label: 'Salin core.bak ke ..\\02_STRUKTUR\\BACKUP dengan COPY', cmd: 'COPY core.bak ..\\02_STRUKTUR\\BACKUP', test: g => g.exists('02_STRUKTUR\\BACKUP\\core.bak') || g.exists('02_STRUKTUR\\BACKUP\\core.sys') },
      { label: 'Ganti nama core.bak menjadi core.sys: REN', cmd: 'REN core.bak core.sys', test: g => g.exists('03_CLEANUP\\core.sys') && !g.exists('03_CLEANUP\\core.bak') },
    ],
    complete: [
      'ANALISIS: ? = tepat 1 karakter, * = banyak karakter. Selalu cek dengan DIR sebelum DEL.',
      'COPY menggandakan berkas (asli tetap ada), REN hanya mengganti nama tanpa mengubah isi.',
      'Ancaman dinetralkan: lampu status besar berubah HIJAU.',
    ],
    help: {
      rows: [
        ['DIR ?_bug.err', '? = tepat 1 karakter di posisi itu', 'DIR ?_bug.err'],
        ['DEL *.err', '* = banyak karakter; hapus semua berkas .err', 'DEL *.err'],
        ['DEL <berkas>', 'Hapus satu berkas', 'DEL trojan.exe'],
        ['COPY <asal> <tujuan>', 'Salin berkas (asal tidak terhapus)', 'COPY core.bak ..\\02_STRUKTUR\\BACKUP'],
        ['REN <lama> <baru>', 'Ganti nama berkas', 'REN core.bak core.sys'],
        ['..\\', 'Naik 1 tingkat lalu turun ke folder lain', '..\\02_STRUKTUR'],
      ],
      notes: [
        'Contoh pola: <code>DIR ?_bug.err</code> cocok untuk <code>a_bug.err</code> &amp; <code>b_bug.err</code>, tetapi <b>tidak</b> untuk <code>bug.err</code> (tidak ada 1 karakter + garis bawah di depannya).',
        'Biasakan <code>DIR</code> dulu sebelum <code>DEL</code> dengan wildcard agar tidak salah hapus.',
      ],
    },
  },

  /* ---------------------------- TAHAP 4 ---------------------------- */
  {
    folder: '04_TERMINAL', title: 'KUSTOMISASI PROMPT',
    topic: 'PROMPT dan parameter $P $G $_',
    briefing: [
      'Atur tampilan HUD terminal. Baca HUD_CFG.TXT lalu ubah prompt menjadi 2 baris.',
    ],
    seed(d) {
      seed(d, [
        F('HUD_CFG.TXT', [
          '=============== HUD_CFG.TXT :: KONFIGURASI PROMPT ===============',
          'PROMPT <teks> <$parameter>  mengubah tampilan prompt.',
          '  $P = posisi direktori aktif   $G = karakter >      $L = karakter <',
          '  $N = drive aktif              $_ = pindah baris    $$ = karakter $',
          '  $D = tanggal   $T = jam       $V = versi DOS       $B = |   $Q = =',
          '  $H = backspace (hapus karakter sebelumnya)',
          '',
          'Contoh: PROMPT SMK$_$P$G  ->',
          '  SMK',
          '  D:\\TUGAS>',
          '',
          'TUGAS TAHAP 4: jadikan prompt 2 baris dengan teks STRIKE di baris atas:',
          '  PROMPT STRIKE$_$P$G',
          '(ketik PROMPT saja tanpa isi untuk mengembalikan ke bentuk standar $P$G)',
          '================================================================',
        ].join('\n'), { lock: 'all', size: 1280 }),
      ]);
    },
    steps: [
      { label: 'Masuk ke folder 04_TERMINAL (perintah CD)', cmd: 'CD ..\\04_TERMINAL', test: g => g.inDir('04_TERMINAL') },
      { label: 'Baca konfigurasi: TYPE HUD_CFG.TXT', cmd: 'TYPE HUD_CFG.TXT', test: g => g.flag('typed:HUD_CFG.TXT') },
      { label: 'Ubah prompt menjadi 2 baris: PROMPT STRIKE$_$P$G', cmd: 'PROMPT STRIKE$_$P$G', test: g => g.prompt().toUpperCase() === 'STRIKE$_$P$G' },
    ],
    complete: [
      'ANALISIS: STRIKE dicetak dulu, $_ pindah ke baris baru, $P mencetak direktori aktif,',
      'dan $G menutup dengan karakter ">". Jadi prompt tampil dalam 2 baris.',
    ],
    help: {
      rows: [
        ['PROMPT <teks>$<param>', 'Mengubah tampilan prompt', 'PROMPT STRIKE$_$P$G'],
        ['PROMPT', 'Tanpa isi: kembali ke prompt standar', 'PROMPT'],
        ['$P', 'Posisi direktori aktif (mis. C:\\STRIKE_OS)', 'PROMPT $P$G'],
        ['$G  /  $L', 'Karakter  >  /  <', 'PROMPT $P$L'],
        ['$_', 'Pindah baris (line feed)', 'PROMPT MISI$_$P$G'],
        ['$N  $D  $T  $V', 'Drive aktif, tanggal, jam, versi DOS', 'PROMPT $D$_$P$G'],
        ['$$  $B  $Q  $H', 'Karakter $, |, = dan backspace', 'PROMPT $$$G'],
      ],
      notes: [
        'Penjelasan <code>PROMPT STRIKE$_$P$G</code>: teks <code>STRIKE</code> &rarr; <code>$_</code> pindah baris &rarr; <code>$P</code> direktori aktif &rarr; <code>$G</code> tanda &gt;.',
      ],
    },
  },

  /* ---------------------------- TAHAP 5 ---------------------------- */
  {
    folder: '05_LAUNCH', title: 'BATCH FILE & LAUNCH',
    topic: 'COPY CON, Ctrl+Z, eksekusi BATCH file',
    briefing: [
      'Tahap terakhir: buat skrip BOOT.BAT untuk mengaktifkan Phase Shift Armor.',
      'Baca LAUNCH.TXT, buat BOOT.BAT dengan COPY CON, lalu jalankan.',
    ],
    seed(d) {
      seed(d, [
        F('LAUNCH.TXT', [
          '=============== LAUNCH.TXT :: PROSEDUR PELUNCURAN ===============',
          'BATCH FILE = berkas teks berisi daftar perintah DOS yang dijalankan berurutan.',
          '',
          'Membuat batch file langsung dari terminal:',
          '  1. Ketik  COPY CON BOOT.BAT   lalu tekan Enter.',
          '  2. Ketik isi skrip, satu perintah per baris (Enter di tiap baris):',
          '        CLS',
          '        ECHO OFF',
          '        ECHO PHASE SHIFT ARMOR: ONLINE',
          '        PAUSE',
          '  3. Simpan dengan tombol  Ctrl+Z  lalu Enter',
          '     (alternatif jika Ctrl+Z bentrok dengan browser: ketik  ^Z  lalu Enter).',
          '  4. Jalankan dengan mengetik  BOOT.BAT  (atau  BOOT).',
          '================================================================',
        ].join('\n'), { lock: 'all', size: 1536 }),
      ]);
    },
    steps: [
      { label: 'Masuk ke folder 05_LAUNCH (perintah CD)', cmd: 'CD ..\\05_LAUNCH', test: g => g.inDir('05_LAUNCH') },
      { label: 'Baca prosedur: TYPE LAUNCH.TXT', cmd: 'TYPE LAUNCH.TXT', test: g => g.flag('typed:LAUNCH.TXT') },
      { label: 'Buat BOOT.BAT dengan COPY CON BOOT.BAT (akhiri Ctrl+Z / ^Z + Enter)', cmd: 'COPY CON BOOT.BAT', test: g => g.batValid() },
      { label: 'Jalankan skrip: BOOT.BAT', cmd: 'BOOT.BAT', test: g => g.flag('bootRun') },
    ],
    complete: [
      'ANALISIS: batch file menjalankan perintah secara berurutan. CLS membersihkan layar,',
      'ECHO OFF menyembunyikan tampilan perintah, ECHO menampilkan teks, PAUSE menunggu tombol.',
    ],
    help: {
      rows: [
        ['COPY CON <nama>.BAT', 'Mulai menulis berkas dari keyboard', 'COPY CON BOOT.BAT'],
        ['Ctrl+Z  atau  ^Z + Enter', 'Menyimpan berkas dan mengakhiri penulisan', '^Z'],
        ['CLS', 'Membersihkan layar', 'CLS'],
        ['ECHO OFF', 'Menyembunyikan tampilan perintah batch', 'ECHO OFF'],
        ['ECHO <teks>', 'Menampilkan teks', 'ECHO PHASE SHIFT ARMOR: ONLINE'],
        ['PAUSE', 'Menunggu pengguna menekan sembarang tombol', 'PAUSE'],
        ['BOOT.BAT', 'Menjalankan batch file', 'BOOT.BAT'],
      ],
      notes: [
        'Isi <code>BOOT.BAT</code> (4 baris): <code>CLS</code>, <code>ECHO OFF</code>, <code>ECHO PHASE SHIFT ARMOR: ONLINE</code>, <code>PAUSE</code>.',
        'Jika Ctrl+Z tidak terbaca, ketik <code>^Z</code> pada baris baru lalu tekan Enter. Tekan <kbd>Ctrl+C</kbd> untuk membatalkan penulisan.',
      ],
    },
  },
];

// ====== (bagian 2 dilanjutkan di bawah) ======

/* =====================================================================
   5. SESSION — state satu sesi permainan
   ===================================================================== */
const Session = {
  cwd: null, promptTpl: '$P$G', flags: {}, stage: 0, done: [], finished: false, stats: {},
  reset() {
    FS.build();
    this.cwd = FS.byRel('STRIKE_OS');
    this.promptTpl = '$P$G';
    this.flags = {};
    this.stage = 0;
    this.finished = false;
    this.done = STAGES.map(s => s.steps.map(() => false));
    this.stats = { commands: 0, errors: 0, helpOpens: 0, startAt: 0, pausedMs: 0, endAt: 0 };
  },
};

function expandPrompt(tpl) {
  let out = '';
  for (let i = 0; i < tpl.length; i++) {
    const ch = tpl[i];
    if (ch !== '$') { out += ch; continue; }
    const c = tpl[++i] || '';
    switch (c.toUpperCase()) {
      case 'G': out += '>'; break;
      case 'L': out += '<'; break;
      case 'B': out += '|'; break;
      case 'Q': out += '='; break;
      case '$': out += '$'; break;
      case 'P': out += FS.pathOf(Session.cwd); break;
      case 'N': out += 'C'; break;
      case 'V': out += 'STRIKE MS-DOS Version 6.22'; break;
      case 'D': out += DATE_STR; break;
      case 'T': { const d = new Date(); out += `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; break; }
      case '_': out += '\n'; break;
      case 'H': out = out.slice(0, -1); break;
      case '': out += '$'; break;
      default: break;                 // $E, $A, dll: diabaikan
    }
  }
  return out;
}
const promptLines = () => expandPrompt(Session.promptTpl).split('\n');
const lastPromptLine = () => promptLines().slice(-1)[0];
const escHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* =====================================================================
   6. MISSION — pelacak langkah & kelulusan tahap
   ===================================================================== */
const Mission = (() => {
  const G = {
    flag: n => !!Session.flags[n],
    inDir: name => { const d = FS.byRel('STRIKE_OS\\' + name); return !!d && FS.inside(Session.cwd, d); },
    exists: rel => !!FS.byRel('STRIKE_OS\\' + rel),
    count: (rel, re) => { const d = FS.byRel('STRIKE_OS\\' + rel); return d ? d.children.filter(c => re.test(c.name)).length : 0; },
    prompt: () => Session.promptTpl,
    batValid: () => { const d = FS.byRel('STRIKE_OS\\05_LAUNCH'); const f = d && FS.child(d, 'BOOT.BAT'); return !!f && isBatValid(f); },
  };

  const current = () => STAGES[Session.stage] || null;
  function nextStep() {
    const st = current(); if (!st) return null;
    const i = Session.done[Session.stage].findIndex(d => !d);
    return i < 0 ? null : { i, ...st.steps[i] };
  }
  const nextLabel = () => { const n = nextStep(); return n ? n.label : ''; };

  function updateTicker() {
    const t = $('ticker');
    if (Session.finished) { t.textContent = 'SEMUA MISI SELESAI — KALIBRASI OS 100% — PHASE SHIFT ARMOR ONLINE'; return; }
    const st = current(); if (!st) return;
    const i = Session.done[Session.stage].filter(Boolean).length;
    const n = nextStep();
    t.textContent = `MISI ${Session.stage + 1}/${STAGES.length} · ${st.title} [${i}/${st.steps.length}]  ▸  ${n ? n.label : '...'}`;
  }

  function gotoCmd(folder) {
    const os = FS.byRel('STRIKE_OS');
    if (Session.cwd === os) return `CD ${folder}`;
    if (Session.cwd.parent === os) return `CD ..\\${folder}`;
    return `CD \\STRIKE_OS\\${folder}`;
  }

  function printBriefing(idx) {
    const st = STAGES[idx];
    T.print('');
    T.print(`=== MISI ${idx + 1}/${STAGES.length} :: ${st.title} ===`, 'banner');
    T.print(`Materi : ${st.topic}`, 'sys');
    st.briefing.forEach(l => T.print(l, 'sys'));
    T.print(`Tujuan : ${st.steps.length} langkah. Folder kerja: ${FS.pathOf(FS.byRel('STRIKE_OS\\' + st.folder))}`, 'sys');
    if (idx > 0) T.print(`Mulai dengan: ${gotoCmd(st.folder)}`, 'hint2');
    T.print('');
  }

  function evaluate() {
    const st = current(); if (!st || Session.finished) { updateTicker(); return; }
    const done = Session.done[Session.stage];
    st.steps.forEach((s, i) => {
      if (!done[i] && s.test(G)) {
        done[i] = true;
        T.print(`[LANGKAH ${i + 1}/${st.steps.length} OK] ${s.label}`, 'step');
      }
    });
    if (done.every(Boolean)) completeStage(); else updateTicker();
  }

  function completeStage() {
    const idx = Session.stage, st = STAGES[idx];
    Session.stage++;
    const pct = Session.stage * 20;
    T.print('');
    T.print(`========== MISI ${idx + 1}/${STAGES.length} SELESAI :: ${st.title} ==========`, 'banner');
    st.complete.forEach(l => T.print(l, 'info'));
    Lamps.setProgress(pct);
    if (idx === 2) Lamps.setSafe(true);
    T.print(`KALIBRASI OS: ${pct}%`, 'ok');
    Sound.play('success');
    if (Session.stage < STAGES.length) {
      const nx = STAGES[Session.stage];
      T.print(`>> AKSES TERBUKA: folder ${nx.folder}`, 'ok');
      printBriefing(Session.stage);
    } else {
      finale();
    }
    updateTicker();
    Explorer.render();
  }

  function finale() {
    Session.finished = true;
    Session.stats.endAt = performance.now();
    Lamps.setSafe(true); Lamps.setReady(true); Lamps.hold('operate', true);
    T.print('');
    T.print('############################################', 'ok');
    T.print('#  PHASE SHIFT ARMOR : ONLINE              #', 'ok');
    T.print('#  OPERATING SYSTEM  : 100% TERKALIBRASI   #', 'ok');
    T.print('############################################', 'ok');
    T.print('Seluruh modul DOS lulus uji. Memulai cutscene penutup...', 'sys');
    Game.finale();
  }

  return { evaluate, nextLabel, nextStep, updateTicker, printBriefing, current };
})();

/* =====================================================================
   7a. TERMINAL
   ===================================================================== */
const T = (() => {
  let out, scroller, wrap, pre, last, input, keyResolver = null;

  function init() {
    out = $('termOut'); scroller = $('termScroll'); wrap = $('promptWrap');
    pre = $('promptPre'); last = $('promptLast'); input = $('termInput');
    $('terminal').addEventListener('mousedown', e => {
      if (e.target === input) return;
      if (window.getSelection && String(window.getSelection())) return;   // izinkan menyalin teks
      setTimeout(focus, 0);
    });
  }
  const toBottom = () => { scroller.scrollTop = scroller.scrollHeight; };
  function line(text, cls = '') {
    const d = document.createElement('div');
    d.className = 'ln' + (cls ? ' ' + cls : '');
    d.textContent = text === '' ? '\u00a0' : text;
    out.appendChild(d);
    while (out.childElementCount > CONFIG.maxLines) out.removeChild(out.firstChild);
    toBottom();
    return d;
  }
  const print = (text, cls = '') => String(text).split('\n').forEach(l => line(l.replace(/\r/g, ''), cls));
  function echo(pLines, text) {
    const pl = pLines.slice();
    const lastP = pl.length ? pl.pop() : '';
    pl.forEach(l => line(l, 'prompt'));
    const d = line('', 'cmd'); d.textContent = '';
    const a = document.createElement('span'); a.className = 'prompt'; a.textContent = lastP;
    const b = document.createElement('span'); b.className = 'typed'; b.textContent = text;
    d.append(a, b);
  }
  function setPrompt(lines) {
    pre.textContent = '';
    lines.slice(0, -1).forEach(l => { const d = document.createElement('div'); d.textContent = l || '\u00a0'; pre.appendChild(d); });
    last.textContent = lines.length ? lines[lines.length - 1] : '';
  }
  function focus() { if (input) { input.focus({ preventScroll: true }); toBottom(); } }
  function busy(b) { wrap.classList.toggle('busy', b); if (!b) { focus(); toBottom(); requestAnimationFrame(toBottom); } }
  const clear = () => { out.textContent = ''; };
  function waitKey(msg) { line(msg); return new Promise(res => { keyResolver = res; }); }
  const isWaiting = () => !!keyResolver;
  function resolveKey() { const r = keyResolver; keyResolver = null; if (r) r(); }
  function reset() { clear(); keyResolver = null; input.value = ''; wrap.classList.remove('busy'); }

  return { init, line, print, echo, setPrompt, focus, busy, clear, waitKey, isWaiting, resolveKey, reset,
           get input() { return input; }, toBottom };
})();

/* =====================================================================
   7b. EXPLORER (cermin visual read-only)
   ===================================================================== */
const Explorer = (() => {
  let seen = new Set();

  function kindOf(n) {
    if (n.type === 'dir') {
      let cls = 'folder';
      if (n.stageIndex !== undefined) {
        cls += n.stageIndex < Session.stage ? ' done' : n.stageIndex === Session.stage ? ' active' : ' pending';
      }
      return cls;
    }
    const ext = FS.extOf(n).toLowerCase();
    let cls = 'file';
    if (ext === 'exe') cls += ' exe'; else if (ext === 'com') cls += ' com'; else if (ext === 'bat') cls += ' bat';
    else if (ext === 'hid') cls += ' hid'; else cls += ' txt';
    if (n.danger || ext === 'err' || /^trojan\.exe$/i.test(n.name)) cls += ' danger';
    return cls;
  }

  function render() {
    const dir = Session.cwd;
    $('expPath').textContent = FS.pathOf(dir);
    const grid = $('expGrid');
    grid.textContent = '';
    const items = dir.children.filter(n => !n.hidden || n.revealed)
      .sort((a, b) => (b.type === 'dir') - (a.type === 'dir') || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const keys = new Set();
    items.forEach(n => {
      const key = FS.pathOf(n);
      keys.add(key);
      const d = document.createElement('div');
      d.className = 'item ' + kindOf(n) + (seen.has(key) ? '' : ' pop');
      d.title = n.name;
      const ico = document.createElement('div'); ico.className = 'ico';
      const lbl = document.createElement('div'); lbl.className = 'lbl'; lbl.textContent = n.name;
      d.append(ico, lbl);
      grid.appendChild(d);
    });
    if (!items.length) {
      const e = document.createElement('div'); e.className = 'exp-empty'; e.textContent = '( folder kosong )';
      grid.appendChild(e);
    }
    seen = keys;
    $('expFoot').textContent = `${items.length} objek`;
  }
  const reset = () => { seen = new Set(); };
  return { render, reset };
})();

/* =====================================================================
   7c. LAMPS / indikator kokpit
   ===================================================================== */
const Lamps = (() => {
  const timers = {};
  let L = {};
  const SEG = 20;

  function init() {
    L = { alert: $('lampAlert'), test: $('lampTest'), select: $('lampSelect'), operate: $('lampOperate') };
    const seg = $('progSeg');
    for (let i = 0; i < SEG; i++) seg.appendChild(document.createElement('i'));
  }
  const power = on => $('cockpit').classList.toggle('powered', on);
  function flash(name, ms = CONFIG.lampMs) {
    const el = L[name]; if (!el) return;
    el.classList.remove('active'); void el.offsetWidth;        // restart animasi
    el.classList.add('active');
    clearTimeout(timers[name]);
    timers[name] = setTimeout(() => el.classList.remove('active'), ms);
  }
  function hold(name, on) {
    const el = L[name]; if (!el) return;
    clearTimeout(timers[name]);
    el.classList.toggle('active', on); el.classList.toggle('hold', on);
  }
  function setProgress(pct) {
    const segs = $('progSeg').children;
    const lit = Math.round(pct / (100 / SEG));
    for (let i = 0; i < segs.length; i++) {
      segs[i].style.transitionDelay = `${Math.max(0, i - 0) * 25}ms`;
      segs[i].classList.toggle('on', i < lit);
    }
    $('progLabel').textContent = pct + '%';
    $('progSeg').setAttribute('aria-valuenow', pct);
    $('knob').style.transform = `rotate(${-30 + pct * 1.5}deg)`;
  }
  const setSafe = on => $('bigLamp').classList.toggle('safe', on);
  const setReady = on => $('phaseShift').classList.toggle('ready', on);
  function reset() {
    Object.keys(L).forEach(k => { clearTimeout(timers[k]); L[k].classList.remove('active', 'hold'); });
    power(false); setSafe(false); setReady(false); setProgress(0);
  }
  return { init, power, flash, hold, setProgress, setSafe, setReady, reset };
})();

/* =====================================================================
   7d. HELP — Buku Saku Sintaks DOS
   ===================================================================== */
const Help = (() => {
  let open = false, viewing = 0;

  function renderTab(i) {
    viewing = i;
    const st = STAGES[i];
    const doneArr = i < Session.stage || Session.finished ? st.steps.map(() => true) : Session.done[i];
    const nextIdx = doneArr.findIndex(d => !d);
    const steps = st.steps.map((s, k) =>
      `<li class="${doneArr[k] ? 'ok' : k === nextIdx ? 'next' : ''}">${doneArr[k] ? '\u2714' : k === nextIdx ? '\u25B6' : '\u25CB'} ${escHtml(s.label)}</li>`).join('');
    const rows = st.help.rows.map(r => `<tr><td><code>${escHtml(r[0])}</code></td><td>${escHtml(r[1])}</td><td>${r[2] ? `<code>${escHtml(r[2])}</code>` : '&mdash;'}</td></tr>`).join('');
    $('helpBody').innerHTML =
      `<h3>TAHAP ${i + 1} — ${escHtml(st.title)}</h3>` +
      `<p class="topic">${escHtml(st.topic)} &middot; folder <code>${escHtml(st.folder)}</code></p>` +
      `<h4>Checklist misi</h4><ul>${steps}</ul>` +
      `<h4>Sintaks yang dipakai</h4><table class="help-table"><tr><th>Perintah</th><th>Fungsi</th><th>Contoh</th></tr>${rows}</table>` +
      `<div class="note-box">${st.help.notes.map(n => `<div>${n}</div>`).join('')}</div>`;
    [...$('helpTabs').children].forEach((b, k) => b.classList.toggle('cur', k === i));
    $('helpBody').scrollTop = 0;
  }

  function show() {
    if (open) return;
    open = true;
    Session.stats.helpOpens++;
    const maxTab = Math.min(Session.finished ? STAGES.length - 1 : Session.stage, STAGES.length - 1);
    const tabs = $('helpTabs'); tabs.textContent = '';
    for (let i = 0; i <= maxTab; i++) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'help-tab' + (i < Session.stage || Session.finished ? ' done' : '');
      b.textContent = `TAHAP ${i + 1}`;
      b.addEventListener('click', () => { Sound.play('click'); renderTab(i); });
      tabs.appendChild(b);
    }
    renderTab(maxTab);
    $('helpModal').hidden = false;
    $('helpClose').focus();
    Sound.play('click');
    if (T.input) T.input.blur();
  }
  function hide() {
    if (!open) return;
    open = false;
    $('helpModal').hidden = true;
    Sound.play('click');
    if (Game.state === 'GAMEPLAY') T.focus();
  }
  return { show, hide, isOpen: () => open };
})();

// ====== (bagian 3 dilanjutkan di bawah) ======

/* =====================================================================
   8. SHELL — parser perintah DOS (case-insensitive)
   ===================================================================== */
const Shell = (() => {
  const EXT_MISSING = {
    DELTREE: 'DELTREE.EXE', FORMAT: 'FORMAT.COM', CHKDSK: 'CHKDSK.EXE', LABEL: 'LABEL.EXE',
    XCOPY: 'XCOPY.EXE', ATTRIB: 'ATTRIB.EXE', FDISK: 'FDISK.EXE', SCANDISK: 'SCANDISK.EXE', MORE: 'MORE.COM',
  };
  const PATH_DIRS = ['C:\\STRIKE_OS\\01_DIAGNOSTIC'];
  let mode = 'normal';                // 'normal' | 'con' (COPY CON)
  let con = null;                     // { dir, name, lines }
  let history = [], hIdx = 0;

  /* ---------- util ---------- */
  function fail(ctx, msg, hints = [], opts = {}) {
    T.print(msg, 'err');
    (Array.isArray(hints) ? hints : [hints]).filter(Boolean).forEach(h => T.print('[HINT] ' + h, 'hint'));
    if (opts.next) { const n = Mission.nextLabel(); if (n) T.print('[MISI] Langkah berikutnya: ' + n, 'hint2'); }
    ctx.failed = true;
  }
  const tokenize = s => { const out = []; const re = /"([^"]*)"|(\S+)/g; let m; while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1] : m[2]); return out; };
  function splitArgs(args) {
    const sw = [];
    const rest = args.replace(/\/([^\s\/]*)/g, (m, s) => { sw.push(s); return ' '; });
    return { sw, tokens: rest.trim() ? tokenize(rest.trim()) : [] };
  }
  const badSwitch = (ctx, s, cmd, ok) => fail(ctx, `Invalid switch - /${s}`,
    [`Switch /${s} tidak dikenal oleh ${cmd}.`, ok].filter(Boolean), { next: true });

  /* ---------- DIR ---------- */
  function sorter(order) {
    const keys = []; let rev = false;
    for (const ch of order) { if (ch === '-') { rev = true; continue; } keys.push({ k: ch, rev }); rev = false; }
    return (a, b) => {
      for (const { k, rev: rv } of keys) {
        let r = 0;
        if (k === 'G') r = (b.type === 'dir') - (a.type === 'dir');
        else if (k === 'N') r = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        else if (k === 'S') r = FS.sizeOf(a) - FS.sizeOf(b);
        else if (k === 'E') r = FS.extOf(a).localeCompare(FS.extOf(b));
        else if (k === 'D') r = (a.mtime || 0) - (b.mtime || 0);
        if (rv) r = -r;
        if (r) return r;
      }
      return 0;
    };
  }

  function cmdDir(args, ctx) {
    const { sw, tokens } = splitArgs(args);
    const o = { hidden: false, onlyHidden: false, order: '', wide: false, bare: false, lower: false, recurse: false };
    const OKSW = 'Switch DIR yang tersedia: /a  /o[n|e|s|d]  /w  /b  /s  /l  /p.   Contoh: DIR /a   atau   DIR /os';
    for (const s of sw) {
      if (!s) continue;
      const u = s.toUpperCase(), c = u[0], val = u.slice(1).replace(/^:/, '');
      if (c === 'A') { if (!/^[-DHSRA]*$/.test(val)) return badSwitch(ctx, s, 'DIR', OKSW); o.hidden = true; if (val === 'H') o.onlyHidden = true; }
      else if (c === 'O') { if (!/^[-NESDG]*$/.test(val)) return badSwitch(ctx, s, 'DIR', OKSW); o.order = val || 'GN'; }
      else if (c === 'W' && !val) o.wide = true;
      else if (c === 'B' && !val) o.bare = true;
      else if (c === 'L' && !val) o.lower = true;
      else if (c === 'S' && !val) o.recurse = true;
      else if ((c === 'P' || c === 'C' || c === 'Q') && !val) { /* diabaikan */ }
      else return badSwitch(ctx, s, 'DIR', OKSW);
    }
    let tg;
    if (tokens.length) {
      tg = FS.target(tokens[0], Session.cwd);
      if (tg.err || !tg.dir) return fail(ctx, 'Invalid directory', [`Jalur "${tokens[0]}" tidak ditemukan.`, 'Ketik DIR untuk melihat nama folder yang ada, lalu cek ejaannya.'], { next: true });
    } else tg = { dir: Session.cwd, pattern: '*.*' };

    const allMatch = tg.pattern === '*.*' || tg.pattern === '*';
    const cmp = sorter(o.order || 'GN');
    const dirs = [tg.dir];
    if (o.recurse) (function walk(d) { d.children.filter(c => c.type === 'dir').forEach(c => { dirs.push(c); walk(c); }); })(tg.dir);

    const out = []; let nFiles = 0, nDirs = 0, bytes = 0, shownHidden = false;
    if (!o.bare) { out.push(' Volume in drive C is STRIKE_OS', ' Volume Serial Number is 5A7E-0001', ''); }
    dirs.forEach(d => {
      let list = FS.match(d, tg.pattern).filter(n => {
        if (o.onlyHidden) return !!n.hidden;
        return !n.hidden || o.hidden;
      });
      if (!list.length && o.recurse && d !== tg.dir) return;
      list = list.slice().sort(cmp);
      if (!o.bare) out.push(` Directory of ${FS.pathOf(d)}`, '');
      if (!o.bare && !o.recurse && allMatch && d !== FS.root && !o.onlyHidden) {
        out.push(`${padR('.', 18)}${padL('<DIR>', 10)}  ${DATE_STR}  ${TIME_STR}`);
        out.push(`${padR('..', 18)}${padL('<DIR>', 10)}  ${DATE_STR}  ${TIME_STR}`);
      }
      if (o.wide && !o.bare) {
        let row = '';
        list.forEach((n, i) => {
          const nm = (n.type === 'dir' ? `[${n.name}]` : n.name); row += padR(o.lower ? nm.toLowerCase() : nm, 20);
          if ((i + 1) % 3 === 0) { out.push(row); row = ''; }
        });
        if (row) out.push(row);
      } else {
        list.forEach(n => {
          const nm = o.lower ? n.name.toLowerCase() : n.name;
          if (o.bare) out.push(o.recurse ? FS.pathOf(n) : nm);
          else out.push(`${padR(nm, 18)}${n.type === 'dir' ? padL('<DIR>', 10) : padL(fmt(n.size), 10)}  ${DATE_STR}  ${TIME_STR}${n.hidden ? '  [H]' : ''}`);
        });
      }
      list.forEach(n => { if (n.type === 'dir') nDirs++; else { nFiles++; bytes += n.size; } if (n.hidden) shownHidden = true; });
    });
    const total = nFiles + nDirs;
    if (!total) {
      const hint = [`Tidak ada berkas yang cocok dengan pola "${tg.pattern}" di ${FS.pathOf(tg.dir)}.`,
        'Ingat: ? = tepat 1 karakter, * = banyak karakter. Cek ejaan atau jalankan DIR tanpa pola.'];
      return fail(ctx, 'File not found', hint, { next: true });
    }
    out.forEach(l => T.print(l));
    if (!o.bare) {
      T.print(`${padL(nFiles, 11)} file(s)${padL(fmt(bytes), 14)} bytes`);
      T.print(`${padL(nDirs + (allMatch && tg.dir !== FS.root && !o.recurse ? 2 : 0), 11)} dir(s)${padL('127,483,904', 14)} bytes free`);
    }
    ctx.lamp = 'test';
    // efek samping misi
    const dn = tg.dir.name;
    if (o.hidden && shownHidden) {
      tg.dir.children.forEach(n => { if (n.hidden) n.revealed = true; });
      T.print('[INFO] Atribut HIDDEN: berkas bertanda [H] tidak muncul pada DIR biasa; hanya terlihat dengan DIR /a.', 'info');
    }
    if (o.hidden && eq(dn, '01_DIAGNOSTIC')) Session.flags.dirA = true;
    if (/S/.test(o.order) && eq(dn, '01_DIAGNOSTIC')) Session.flags.dirOS = true;
    if (/\?/.test(tg.pattern) && eq(dn, '03_CLEANUP')) Session.flags.dirWild = true;
    if (/\?/.test(tg.pattern)) T.print('[INFO] Wildcard ? mewakili tepat 1 karakter, sedangkan * mewakili banyak karakter.', 'info');
    if (/S/.test(o.order)) T.print('[INFO] /OS = urutkan menurut ukuran (kecil -> besar). /O-S membalik urutannya.', 'info');
  }

  /* ---------- CD / MD / RD ---------- */
  function cmdCd(args, ctx) {
    const { tokens } = splitArgs(args);
    if (!tokens.length) { T.print(FS.pathOf(Session.cwd)); return; }
    if (tokens.length > 1) return fail(ctx, 'Too many parameters', ['CD hanya menerima satu nama folder.', 'Contoh: CD 01_DIAGNOSTIC'], { next: true });
    const r = FS.resolve(tokens[0], Session.cwd);
    if (r.err === 'drive') return fail(ctx, 'Invalid drive specification', ['Simulator ini hanya memiliki drive C:.']);
    if (r.err || !r.node || r.node.type !== 'dir') {
      return fail(ctx, 'Invalid directory', [`Folder "${tokens[0]}" tidak ditemukan di ${FS.pathOf(Session.cwd)}.`,
        'Ketik DIR untuk melihat nama folder yang ada, lalu cek ejaannya. Gunakan CD .. untuk naik satu tingkat.'], { next: true });
    }
    const locked = r.trail.find(n => n.stageIndex !== undefined && n.stageIndex > Session.stage);
    if (locked) return fail(ctx, `Access denied - folder ${locked.name} masih TERKUNCI`,
      [`Selesaikan MISI ${Session.stage + 1} dulu (lihat ticker di bawah layar atau tombol HELP).`]);
    Session.cwd = r.node;
    ctx.lamp = 'select';
  }

  function cmdMd(args, ctx) {
    const { sw, tokens } = splitArgs(args);
    if (sw.length) return badSwitch(ctx, sw[0], 'MD', 'Syntax: MD <namafolder>');
    if (!tokens.length) return fail(ctx, 'Required parameter missing', ['Syntax: MD <namafolder>', 'Contoh: MD BACKUP'], { next: true });
    for (const t of tokens) {
      const r = FS.resolve(t, Session.cwd);
      if (r.err || (!r.node && !r.parent)) return fail(ctx, 'Unable to create directory', [`Jalur "${t}" tidak valid.`]);
      if (r.node) return fail(ctx, `A subdirectory or file ${t} already exists`, ['Gunakan nama lain atau cek isi folder dengan DIR.']);
      if (/[*?"<>|:]/.test(r.name) || r.name.length > 40) return fail(ctx, 'Unable to create directory', ['Nama folder tidak boleh memuat karakter * ? " < > | : dan maksimal 40 karakter.']);
      const d = FS.add(r.parent, D(r.name.toUpperCase()));
      T.print(`Directory created: ${FS.pathOf(d)}`, 'dim');
    }
  }

  function cmdRd(args, ctx) {
    const { sw, tokens } = splitArgs(args);
    if (sw.some(s => s.toUpperCase() === 'S')) return fail(ctx, 'Invalid switch - /S',
      ['RD pada DOS klasik tidak punya /S.', 'Untuk menghapus folder berisi sekaligus dipakai perintah EKSTERNAL DELTREE (belum terpasang di sistem ini). Cara aman: kosongkan folder dengan DEL, keluar dengan CD .., lalu RD.'], { next: true });
    if (sw.length) return badSwitch(ctx, sw[0], 'RD', 'Syntax: RD <namafolder>');
    if (!tokens.length) return fail(ctx, 'Required parameter missing', ['Syntax: RD <namafolder>', 'Contoh: RD CACHE'], { next: true });
    if (tokens.length > 1) return fail(ctx, 'Too many parameters', ['RD menghapus satu folder per perintah.']);
    const arg = tokens[0];
    const r = FS.resolve(arg, Session.cwd);
    if (r.err === 'drive') return fail(ctx, 'Invalid drive specification', ['Hanya ada drive C:.']);
    let node = r.err ? null : r.node;
    if (!node && !r.err && eq(arg.replace(/\\+$/, ''), Session.cwd.name)) node = Session.cwd;   // RD <nama> dari DALAM folder yang sama
    if (!node) return fail(ctx, 'Invalid path, not directory, or directory not empty',
      [`Folder "${arg}" tidak ditemukan di ${FS.pathOf(Session.cwd)}.`, 'Cek nama dengan DIR. Ingat: RD dijalankan dari LUAR folder yang akan dihapus.'], { next: true });
    if (node.type !== 'dir') return fail(ctx, 'Invalid path, not directory, or directory not empty',
      [`"${node.name}" adalah berkas, bukan folder.`, 'Untuk menghapus berkas gunakan DEL.']);
    if (node.lock === 'all') return fail(ctx, 'Access denied', [`Folder ${node.name} dilindungi sistem dan tidak boleh dihapus.`]);

    const isInside = FS.inside(Session.cwd, node);
    const notEmpty = node.children.length > 0;
    if (isInside || notEmpty) {
      const hints = [];
      if (notEmpty) hints.push(`SYARAT 1 GAGAL: folder ${node.name} belum KOSONG (isi: ${node.children.map(c => c.name).join(', ')}). RD hanya menghapus folder kosong -> hapus isinya dulu dengan DEL.`);
      if (isInside) hints.push(`SYARAT 2 GAGAL: prompt masih berada DI DALAM ${node.name} (${FS.pathOf(Session.cwd)}). Posisi prompt harus di luar folder yang dihapus -> keluar dulu dengan CD ..`);
      hints.push(`Urutan benar: CD ${node.name} -> DEL <isi> -> CD .. -> RD ${node.name}`);
      return fail(ctx, 'Invalid path, not directory, or directory not empty', hints);
    }
    FS.remove(node);
    T.print(`Directory removed: ${FS.pathOf(node)}`, 'dim');
  }

  /* ---------- TYPE ---------- */
  function cmdType(args, ctx) {
    const { tokens } = splitArgs(args);
    if (!tokens.length) return fail(ctx, 'Required parameter missing', ['Syntax: TYPE <namaberkas>', 'Contoh: TYPE INFO.TXT'], { next: true });
    if (tokens.length > 1) return fail(ctx, 'Too many parameters', ['TYPE hanya menampilkan satu berkas teks.']);
    if (FS.isWild(tokens[0])) return fail(ctx, 'Syntax error', ['TYPE tidak menerima wildcard (* ?). Sebutkan satu nama berkas.', 'Gunakan DIR untuk melihat daftar berkas.']);
    const r = FS.resolve(tokens[0], Session.cwd);
    if (r.err || !r.node) return fail(ctx, `File not found - ${tokens[0].toUpperCase()}`,
      ['Periksa ejaan nama berkas dan pastikan Anda berada di folder yang benar (lihat prompt).', 'Ketik DIR untuk melihat daftar berkas.'], { next: true });
    const n = r.node;
    if (n.type === 'dir') return fail(ctx, 'Access denied', [`"${n.name}" adalah folder. TYPE hanya untuk berkas teks.`, 'Gunakan CD untuk masuk ke folder, atau DIR untuk melihat isinya.']);
    if (['COM', 'EXE'].includes(FS.extOf(n))) {
      const g = '\u00B6\u2663\u2666\u263A\u2560\u00A7\u2561\u00FF\u0192\u2593\u2592\u25A0';
      let s = 'MZ'; for (let i = 0; i < 46; i++) s += g[Math.floor(Math.random() * g.length)];
      T.print(s);
      T.print('[HINT] Ini berkas program (biner). TYPE hanya cocok untuk berkas teks seperti .TXT. Program dijalankan dengan mengetik namanya.', 'hint');
    } else T.print(n.content);
    Session.flags['typed:' + n.name.toUpperCase()] = true;
  }

  /* ---------- COPY / COPY CON ---------- */
  function cmdCopy(args, ctx) {
    const { tokens } = splitArgs(args);
    if (!tokens.length) return fail(ctx, 'Required parameter missing', ['Syntax: COPY <asal> <tujuan>', 'Contoh: COPY core.bak ..\\02_STRUKTUR\\BACKUP'], { next: true });
    if (eq(tokens[0], 'CON')) return copyCon(tokens[1], ctx);
    if (tokens.length < 2) return fail(ctx, 'Syntax error', ['COPY butuh DUA bagian: berkas asal dan tujuan.', 'Contoh: COPY core.bak ..\\02_STRUKTUR\\BACKUP'], { next: true });
    if (tokens.length > 2) return fail(ctx, 'Syntax error', ['COPY hanya menerima asal dan tujuan. Jika nama memuat spasi, apit dengan tanda kutip.']);
    const src = FS.target(tokens[0], Session.cwd);
    if (src.err || !src.dir) return fail(ctx, 'The system cannot find the path specified', [`Jalur asal "${tokens[0]}" tidak ditemukan.`], { next: true });
    const files = FS.match(src.dir, src.pattern).filter(n => n.type === 'file' && !n.hidden);
    if (!files.length) {
      const h = [`Berkas asal "${tokens[0]}" tidak ada di ${FS.pathOf(src.dir)}.`, 'Cek nama dengan DIR dan pastikan prompt berada di folder yang tepat.'];
      if (/core\.bak/i.test(tokens[0]) && FS.child(src.dir, 'core.sys')) h.unshift('core.bak sudah diganti nama menjadi core.sys. Salin berkas dengan nama barunya: COPY core.sys ..\\02_STRUKTUR\\BACKUP');
      return fail(ctx, `File not found - ${tokens[0].toUpperCase()}`, h, { next: true });
    }
    const dst = FS.resolve(tokens[1], Session.cwd);
    if (dst.err || (!dst.node && !dst.parent)) return fail(ctx, 'The system cannot find the path specified', [`Jalur tujuan "${tokens[1]}" tidak ditemukan.`, 'Pastikan setiap folder pada jalur tujuan sudah ada.'], { next: true });
    let destDir, destName = null;
    if (dst.node && dst.node.type === 'dir') destDir = dst.node;
    else if (dst.node) { destDir = dst.node.parent; destName = dst.node.name; }
    else {
      if (!dst.name.includes('.')) return fail(ctx, 'The system cannot find the path specified',
        [`Folder tujuan "${dst.name}" belum ada di ${FS.pathOf(dst.parent)}.`, `Buat dulu dengan MD ${dst.name.toUpperCase()} di folder tersebut (Tahap 2), atau beri nama berkas tujuan dengan ekstensi.`], { next: true });
      destDir = dst.parent; destName = dst.name;
    }
    if (files.length > 1 && destName) return fail(ctx, 'Syntax error', ['Beberapa berkas tidak bisa disalin ke satu nama berkas.', 'Gunakan nama folder sebagai tujuan.']);
    let count = 0;
    for (const f of files) {
      const nm = destName || f.name;
      if (destDir === f.parent && eq(nm, f.name)) return fail(ctx, 'File cannot be copied onto itself', ['Asal dan tujuan sama. Pilih folder tujuan yang berbeda.']);
      const ex = FS.child(destDir, nm);
      if (ex) {
        if (ex.type === 'dir' || ex.lock) return fail(ctx, 'Access denied', [`Tujuan ${nm} tidak dapat ditimpa.`]);
        FS.remove(ex);
      }
      FS.add(destDir, F(nm, f.content, { size: f.size, danger: f.danger, malware: f.malware }));
      if (files.length > 1) T.print(f.name);
      count++;
    }
    T.print(`        ${count} file(s) copied.`);
    T.print(`[INFO] COPY menggandakan berkas; berkas asal tetap ada. Tujuan: ${FS.pathOf(destDir)}`, 'info');
    ctx.lamp = 'select';
  }

  function copyCon(name, ctx) {
    if (!name) return fail(ctx, 'Required parameter missing', ['Syntax: COPY CON <namaberkas>', 'Contoh: COPY CON BOOT.BAT'], { next: true });
    if (FS.isWild(name) || /[<>|"]/.test(name)) return fail(ctx, 'Syntax error', ['Nama berkas tidak boleh memuat * ? < > | ".']);
    const r = FS.resolve(name, Session.cwd);
    if (r.err || (!r.node && !r.parent)) return fail(ctx, 'The system cannot find the path specified', [`Jalur "${name}" tidak ditemukan.`]);
    if (r.node && (r.node.type === 'dir' || r.node.lock)) return fail(ctx, 'Access denied', [`${r.node.name} tidak dapat ditimpa.`]);
    con = { dir: r.node ? r.node.parent : r.parent, name: (r.node ? r.node.name : r.name).toUpperCase(), lines: [] };
    mode = 'con';
    T.setPrompt(['']);
    T.print('(Mode tulis berkas: ketik isi, akhiri tiap baris dengan Enter. SIMPAN: Ctrl+Z, atau ketik ^Z lalu Enter. Batal: Ctrl+C)', 'dim');
  }

  function saveCon() {
    const { dir, name, lines } = con;
    con = null; mode = 'normal';
    const ex = FS.child(dir, name); if (ex) FS.remove(ex);
    const content = lines.join('\r\n');
    const node = FS.add(dir, F(name, content, { size: Math.max(2, content.length + 2) }));
    T.print('        1 file(s) copied.');
    const ctx = { failed: false, lamp: 'select' };
    if (eq(name, 'BOOT.BAT') && !isBatValid(node)) {
      fail(ctx, 'PERINGATAN: isi BOOT.BAT belum sesuai misi', [
        `Isi yang tersimpan: ${lines.length ? lines.join(' | ') : '(kosong)'}`,
        'Isi yang diminta (4 baris): CLS | ECHO OFF | ECHO PHASE SHIFT ARMOR: ONLINE | PAUSE',
        'Ulangi: COPY CON BOOT.BAT (berkas lama akan ditimpa).']);
    } else if (eq(name, 'BOOT.BAT')) T.print('[INFO] BOOT.BAT tersimpan. Jalankan dengan mengetik BOOT.BAT', 'info');
    finish(ctx);
  }
  function conLine(raw) {
    T.echo([], raw);
    const idx = raw.search(/\^z/i);
    let text = raw, fin = false;
    if (idx >= 0) { text = raw.slice(0, idx); fin = true; }
    if (!fin || text.length) con.lines.push(text);
    if (fin) saveCon();
  }
  function conCtrlZ() {
    const cur = T.input.value; T.input.value = '';
    T.echo([], cur + '^Z');
    if (cur.length) con.lines.push(cur);
    saveCon();
  }
  function conCancel() {
    T.echo([], T.input.value + '^C'); T.input.value = '';
    con = null; mode = 'normal';
    T.print('Penulisan dibatalkan. Berkas tidak disimpan.', 'dim');
    T.setPrompt(promptLines());
  }

  /* ---------- REN / DEL ---------- */
  function cmdRen(args, ctx) {
    const { tokens } = splitArgs(args);
    if (tokens.length < 2) return fail(ctx, 'Syntax error', ['Syntax: REN <nama_lama> <nama_baru>', 'Contoh: REN core.bak core.sys'], { next: true });
    if (tokens.length > 2) return fail(ctx, 'Too many parameters', ['REN hanya butuh nama lama dan nama baru.']);
    if (FS.isWild(tokens[0]) || FS.isWild(tokens[1])) return fail(ctx, 'Syntax error', ['Simulator ini hanya menerima REN untuk satu berkas tanpa wildcard.']);
    if (/[\\:]/.test(tokens[1])) return fail(ctx, 'Invalid parameter', ['Nama baru hanya berupa nama berkas, tanpa jalur (path).', 'REN <nama_lama> <nama_baru>']);
    const r = FS.resolve(tokens[0], Session.cwd);
    if (r.err || !r.node) {
      const h = [`Berkas "${tokens[0]}" tidak ada di ${FS.pathOf(Session.cwd)}.`, 'Cek nama dengan DIR.'];
      return fail(ctx, 'Duplicate file name or file not found', h, { next: true });
    }
    if (r.node.lock === 'all') return fail(ctx, 'Access denied', [`${r.node.name} dilindungi sistem dan tidak boleh diganti namanya.`]);
    const dup = FS.child(r.node.parent, tokens[1]);
    if (dup && dup !== r.node) return fail(ctx, 'Duplicate file name or file not found', [`Nama "${tokens[1]}" sudah dipakai berkas lain.`]);
    const old = r.node.name;
    r.node.name = tokens[1];
    T.print(`${old}  ->  ${tokens[1]}`, 'dim');
  }

  function cmdDel(args, ctx) {
    const { tokens } = splitArgs(args);
    if (!tokens.length) return fail(ctx, 'Required parameter missing', ['Syntax: DEL <berkas>  (boleh memakai wildcard * ?)', 'Contoh: DEL trojan.exe   atau   DEL *.err'], { next: true });
    let total = 0;
    const blocked = [];
    for (const t of tokens) {
      const tg = FS.target(t, Session.cwd);
      if (tg.err || !tg.dir) return fail(ctx, 'Invalid path', [`Jalur "${t}" tidak ditemukan.`], { next: true });
      if (tg.isDir) return fail(ctx, 'Access denied', [`"${tg.node.name}" adalah folder; DEL hanya menghapus berkas.`, 'Untuk menghapus folder gunakan RD (folder harus kosong dan prompt di luar folder itu).']);
      const files = FS.match(tg.dir, tg.pattern).filter(n => n.type === 'file' && (!n.hidden || !tg.wild));
      if (!files.length) return fail(ctx, `File not found - ${t.toUpperCase()}`,
        [`Tidak ada berkas yang cocok dengan "${t}" di ${FS.pathOf(tg.dir)}.`, 'Cek dulu dengan DIR (ingat: ? = 1 karakter, * = banyak karakter).'], { next: true });
      if (FS.isWild(t) && !Session.flags.dirWild && eq(tg.dir.name, '03_CLEANUP') && files.some(f => /\.err$/i.test(f.name))) {
        return fail(ctx, 'SAFETY LOCK: DEL dengan wildcard ditahan',
          ['Cek dulu berkas yang cocok dengan DIR sebelum menghapus massal (kebiasaan aman).', 'Jalankan lebih dulu: DIR ?_bug.err']);
      }
      for (const f of files) {
        if (f.lock) { blocked.push(f.name); continue; }
        FS.remove(f);
        T.print(`Deleted file - ${FS.pathOf(tg.dir)}\\${f.name}`, 'dim');
        total++;
      }
    }
    if (blocked.length) {
      T.print(`Access denied - ${blocked.join(', ')}`, 'err');
      T.print('[HINT] Berkas tersebut dilindungi sistem (instruksi misi / berkas inti). Gunakan COPY atau REN untuk berkas inti, bukan DEL.', 'hint');
      ctx.failed = true;
    }
    if (total > 1) T.print(`        ${total} file(s) deleted.`);
  }

  /* ---------- perintah sederhana ---------- */
  function cmdPrompt(args) {
    const t = args.replace(/^\s/, '').replace(/\s+$/, '');
    Session.promptTpl = t === '' ? '$P$G' : t;
  }
  function cmdEcho(args, ctx) {
    const raw = args.replace(/^[ \t]/, '');
    const t = raw.trim();
    if (t === '') { T.print('ECHO is ' + ((ctx.bat ? ctx.bat.echo : true) ? 'on' : 'off')); return; }
    if (/^off$/i.test(t)) { if (ctx.bat) ctx.bat.echo = false; else T.print('(ECHO OFF dicatat. Pada terminal interaktif simulator ini prompt tetap ditampilkan.)', 'dim'); return; }
    if (/^on$/i.test(t)) { if (ctx.bat) ctx.bat.echo = true; return; }
    T.print(raw);
  }
  async function cmdPause() { await T.waitKey('Press any key to continue . . .'); }
  const cmdCls = () => { T.clear(); };
  const cmdVer = () => { T.print('\nSTRIKE MS-DOS Version 6.22  (G.U.N.D.A.M. M.O.S. Edition)\n'); };
  const cmdVol = () => { T.print(' Volume in drive C is STRIKE_OS\n Volume Serial Number is 5A7E-0001'); };
  const cmdDate = () => { T.print(`Current date is ${DATE_STR}`); };
  const cmdTime = () => { const d = new Date(); T.print(`Current time is ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`); };
  const cmdPath = () => {
    T.print('PATH=' + PATH_DIRS.join(';'));
    T.print('[INFO] PATH = daftar folder tempat DOS mencari perintah EKSTERNAL (.COM/.EXE/.BAT) selain folder aktif.', 'info');
  };
  const cmdHelp = () => {
    T.print([
      'Perintah yang didukung simulator:',
      '  INTERNAL : CD  CLS  COPY  DATE  DEL  DIR  ECHO  MD  PATH  PAUSE  PROMPT  RD  REM  REN  TIME  TYPE  VER  VOL',
      '  EKSTERNAL: TREE (TREE.COM)  dan batch buatan sendiri (mis. BOOT.BAT)',
      'Contoh: DIR /a   TYPE INFO.TXT   MD BACKUP   COPY a.txt ..\\X   REN lama.txt baru.txt',
      'Klik tombol HELP (panel kanan) untuk Buku Saku Sintaks sesuai tahap aktif.',
    ].join('\n'), 'sys');
  };
  const cmdExit = () => { T.print('EXIT dinonaktifkan: Anda sedang berada di kokpit G.U.N.D.A.M. Selesaikan misi, Pilot!', 'dim'); };

  const COMMANDS = {
    DIR: cmdDir, CD: cmdCd, CHDIR: cmdCd, MD: cmdMd, MKDIR: cmdMd, RD: cmdRd, RMDIR: cmdRd,
    TYPE: cmdType, COPY: cmdCopy, REN: cmdRen, RENAME: cmdRen, DEL: cmdDel, ERASE: cmdDel,
    PROMPT: cmdPrompt, ECHO: cmdEcho, PAUSE: cmdPause, CLS: cmdCls, VER: cmdVer, VOL: cmdVol,
    DATE: cmdDate, TIME: cmdTime, PATH: cmdPath, HELP: cmdHelp, REM: () => {}, EXIT: cmdExit,
  };

  /* ---------- program eksternal ---------- */
  function findExecutable(word) {
    const hasExt = /\.[A-Za-z0-9]{1,3}$/.test(word);
    const hasPath = /[\\:]/.test(word);
    const exts = hasExt ? [''] : ['.COM', '.EXE', '.BAT'];
    const dirs = [];
    if (!hasPath) {
      dirs.push(Session.cwd);
      PATH_DIRS.forEach(p => { const r = FS.resolve(p, FS.root); if (r.node) dirs.push(r.node); });
    }
    for (const d of hasPath ? [null] : dirs) {
      for (const e of exts) {
        let n = null;
        if (hasPath) { const r = FS.resolve(word + e, Session.cwd); n = r.node && r.node.type === 'file' ? r.node : null; }
        else { const c = FS.child(d, word + e); n = c && c.type === 'file' ? c : null; }
        if (n && /\.(COM|EXE|BAT)$/i.test(n.name)) return n;
      }
    }
    return null;
  }

  function progTree(args, ctx, node) {
    const { tokens } = splitArgs(args);
    let dir = Session.cwd;
    if (tokens.length) {
      const r = FS.resolve(tokens[0], Session.cwd);
      if (r.err || !r.node || r.node.type !== 'dir') return fail(ctx, 'Invalid path', [`Folder "${tokens[0]}" tidak ditemukan.`, 'Syntax: TREE [folder]'], { next: true });
      dir = r.node;
    }
    T.print('Folder PATH listing for volume STRIKE_OS');
    T.print(FS.pathOf(dir));
    const lines = FS.treeLines(dir);
    if (!lines.length) T.print('No subfolders exist  (folder ini tidak berisi apa pun)');
    else lines.forEach(l => T.print(l));
    T.print('');
    T.print(`[INFO] TREE adalah perintah EKSTERNAL. Berhasil dijalankan karena berkas ${node.name} ada di sistem (${FS.pathOf(node.parent)}).`, 'info');
    T.print('[INFO] Perintah internal (DIR, CD, TYPE ...) tertanam di COMMAND.COM; perintah eksternal butuh berkas program sendiri.', 'info');
    Session.flags.tree = true;
    ctx.lamp = 'test';
  }

  async function runBatch(node, ctx) {
    if ((ctx.depth || 0) >= 3) return fail(ctx, 'Batch bersarang terlalu dalam', ['Batch file tidak boleh memanggil dirinya sendiri berulang kali.']);
    const bat = { echo: true };
    for (const raw of node.content.split(/\r?\n/)) {
      let line = raw.trim(); if (!line) continue;
      let quiet = false;
      if (line[0] === '@') { quiet = true; line = line.slice(1).trim(); }
      if (bat.echo && !quiet) T.print(lastPromptLine() + line, 'cmd');
      const sub = { failed: false, bat, depth: (ctx.depth || 0) + 1 };
      await dispatch(line, sub);
      if (sub.failed) ctx.failed = true;
    }
    if (!ctx.failed && eq(node.name, 'BOOT.BAT')) {
      if (isBatValid(node)) Session.flags.bootRun = true;
      else fail(ctx, 'BOOT.BAT berjalan, tetapi isinya belum sesuai misi',
        ['Isi yang diminta (4 baris): CLS | ECHO OFF | ECHO PHASE SHIFT ARMOR: ONLINE | PAUSE', 'Ulangi COPY CON BOOT.BAT lalu jalankan lagi.']);
    }
  }

  async function runExternal(word, args, ctx) {
    const up = word.toUpperCase();
    const node = findExecutable(word);
    if (node) {
      const ext = FS.extOf(node);
      if (ext === 'BAT') return runBatch(node, ctx);
      if (node.program === 'TREE') return progTree(args, ctx, node);
      if (node.malware) {
        return fail(ctx, '!! PERINGATAN: trojan.exe dieksekusi (SIMULASI) !!',
          ['Jangan menjalankan berkas tak dikenal! Hapus virus dengan DEL trojan.exe.', 'Pada simulasi ini tidak ada kerusakan nyata.'], { next: true });
      }
      return fail(ctx, 'Program tidak dapat dijalankan di simulator ini', [`${node.name} bukan bagian dari misi.`], { next: true });
    }
    if (EXT_MISSING[up]) {
      return fail(ctx, 'Bad command or file name',
        [`${up} adalah perintah EKSTERNAL. Berkas ${EXT_MISSING[up]} tidak ditemukan di folder aktif maupun PATH, jadi tidak bisa dijalankan.`,
         'Perintah eksternal hanya bekerja bila berkas programnya (.COM/.EXE/.BAT) ada di sistem.'], { next: true });
    }
    const names = [...Object.keys(COMMANDS), 'TREE', ...Object.keys(EXT_MISSING)];
    let best = null, bd = 99;
    names.forEach(n => { const d = lev(up, n); if (d < bd) { bd = d; best = n; } });
    const hints = [`"${word}" bukan perintah DOS yang dikenal dan tidak ada berkas programnya.`];
    if (bd < up.length && bd <= (up.length >= 5 ? 2 : 1)) hints.push(`Mungkin maksud Anda: ${best}`);
    const rr = FS.resolve(word, Session.cwd);
    if (!rr.err && rr.node && rr.node.type === 'file') hints.push(`"${rr.node.name}" adalah berkas. Untuk membaca isinya ketik: TYPE ${rr.node.name}`);
    else if (!rr.err && rr.node && rr.node.type === 'dir') hints.push(`"${rr.node.name}" adalah folder. Untuk masuk ketik: CD ${rr.node.name}`);
    hints.push('Periksa ejaan, atau klik tombol HELP untuk melihat sintaks.');
    fail(ctx, 'Bad command or file name', hints, { next: true });
  }

  /* ---------- dispatcher ---------- */
  async function dispatch(raw, ctx) {
    const line = raw.trim();
    if (!line) return;
    let word, args, m;
    if ((m = line.match(/^(cd|chdir)(\.\..*|\\.*)$/i))) { word = 'CD'; args = m[2]; }
    else if ((m = line.match(/^echo[.:;,](.*)$/i))) { word = 'ECHO'; args = ' ' + m[1]; }
    else if ((m = line.match(/^([^\s\/]+)([\s\S]*)$/))) { word = m[1]; args = m[2]; }
    else { word = line.split(/\s/)[0]; args = line.slice(word.length); }
    const h = COMMANDS[word.toUpperCase()];
    if (h) return h(args, ctx);
    return runExternal(word, args, ctx);
  }

  /* ---------- siklus perintah ---------- */
  async function submit(raw) {
    if (mode === 'con') { conLine(raw); return; }
    T.echo(promptLines(), raw);
    if (raw.trim()) { history.push(raw); Session.stats.commands++; }
    hIdx = history.length;
    T.busy(true);
    const ctx = { failed: false, lamp: null };
    try { await dispatch(raw, ctx); }
    catch (e) { console.error(e); T.print('Internal error: ' + e.message, 'err'); ctx.failed = true; }
    finish(ctx);
  }

  function finish(ctx) {
    if (ctx.failed) { Session.stats.errors++; Lamps.flash('alert'); Sound.play('error'); }
    else if (ctx.lamp) Lamps.flash(ctx.lamp);
    Mission.evaluate();
    T.setPrompt(mode === 'con' ? [''] : promptLines());
    Explorer.render();
    T.busy(Session.finished);
  }

  function tabComplete() {
    const v = T.input.value;
    const m = v.match(/^([\s\S]*?)(\S*)$/);
    const head = m[1], word = m[2];
    const idx = Math.max(word.lastIndexOf('\\'), word.lastIndexOf('/'));
    const dirPart = word.slice(0, idx + 1), part = word.slice(idx + 1);
    let dir = Session.cwd;
    if (dirPart) { const r = FS.resolve(dirPart, Session.cwd); if (r.err || !r.node || r.node.type !== 'dir') return; dir = r.node; }
    const c = dir.children.filter(n => (!n.hidden || n.revealed) && n.name.toUpperCase().startsWith(part.toUpperCase()));
    if (!c.length) return;
    let comp;
    if (c.length === 1) comp = c[0].name + (c[0].type === 'dir' ? '\\' : '');
    else {
      let p = c[0].name;
      c.forEach(n => { while (!n.name.toUpperCase().startsWith(p.toUpperCase())) p = p.slice(0, -1); });
      if (p.length <= part.length) return;
      comp = p;
    }
    T.input.value = head + dirPart + comp;
  }

  function onKeyDown(e) {
    const input = T.input;
    if (Game.inputLocked) { e.preventDefault(); return; }
    const k = e.key;
    if (e.ctrlKey && !e.altKey && (k === 'z' || k === 'Z')) { e.preventDefault(); if (mode === 'con') conCtrlZ(); return; }
    if (e.ctrlKey && (k === 'c' || k === 'C') && input.selectionStart === input.selectionEnd) {
      e.preventDefault();
      if (mode === 'con') conCancel(); else input.value = '';
      return;
    }
    if (k === 'Enter') { e.preventDefault(); Sound.play('enter'); const v = input.value; input.value = ''; submit(v); return; }
    if (k === 'ArrowUp') { e.preventDefault(); if (mode === 'normal' && history.length) { hIdx = Math.max(0, hIdx - 1); input.value = history[hIdx] || ''; } return; }
    if (k === 'ArrowDown') { e.preventDefault(); if (mode === 'normal' && history.length) { hIdx = Math.min(history.length, hIdx + 1); input.value = history[hIdx] || ''; } return; }
    if (k === 'Tab') { e.preventDefault(); if (mode === 'normal') tabComplete(); return; }
    if (k.length === 1 || k === 'Backspace' || k === 'Delete') Sound.play('type');
  }

  function reset() { mode = 'normal'; con = null; history = []; hIdx = 0; }

  return { submit, onKeyDown, reset, isCon: () => mode === 'con' };
})();

/* =====================================================================
   9. CUTSCENE — pemutar video + preloader RAM (tanpa jeda di Vercel)
   ===================================================================== */
const Cutscene = (() => {
  const blobCache = {};               // src -> Blob URL siap putar (0ms jeda)
  const inflight = {};                // src -> AbortController saat sedang diunduh
  const canFetch = /^https?:$/i.test(window.location.protocol);
  let finishFn = null, guard = null;

  /* Unduh video di latar belakang ke Blob URL (khusus http/https seperti Vercel) */
  function preload(src) {
    if (!src || !canFetch || blobCache[src] || inflight[src]) return;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    inflight[src] = ctrl || true;
    fetch(src, ctrl ? { signal: ctrl.signal } : undefined)
      .then(res => (res.ok ? res.blob() : null))
      .then(blob => {
        if (blob && blob.size > 0) blobCache[src] = URL.createObjectURL(blob);
      })
      .catch(() => { /* abaikan bila dibatalkan / offline / file belum ada */ })
      .finally(() => { delete inflight[src]; });
  }

  function play(src, done) {
    const ov = $('cutscene'), v = $('cutVideo'), skip = $('btnSkip');
    let finished = false;
    const cleanup = () => {
      v.onended = v.onerror = v.onplaying = null; skip.onclick = null;
      try { v.pause(); } catch (e) { /* abaikan */ }
      v.removeAttribute('src'); v.load();
      finishFn = null;
    };
    const finish = () => {
      if (finished) return;
      finished = true; clearTimeout(guard);
      cleanup();
      ov.classList.remove('show');
      done();
    };
    finishFn = finish;

    // Jika preload belum selesai saat tombol dipencet, hentikan fetch agar bandwidth penuh untuk streaming <video>
    if (!blobCache[src] && inflight[src] && typeof inflight[src].abort === 'function') {
      try { inflight[src].abort(); } catch (e) { /* abaikan */ }
      delete inflight[src];
    }

    v.muted = Sound.isMuted();
    v.volume = 1;
    v.onended = finish;
    v.onerror = finish;                               // file tidak ada / rusak -> lanjut
    v.onplaying = () => ov.classList.add('show');
    skip.onclick = finish;
    v.src = blobCache[src] || src;
    guard = setTimeout(() => { if (v.readyState === 0) finish(); }, CONFIG.videoGuardMs);
    const p = v.play();
    if (p && p.catch) p.catch(err => {
      if (err && err.name === 'NotAllowedError') { v.muted = true; v.play().catch(finish); } else finish();
    });
  }
  return { preload, play, skipNow() { if (finishFn) finishFn(); }, abort() { clearTimeout(guard); finishFn = null; } };
})();

/* =====================================================================
   9b. DATA TUTORIAL & MATERIAL
   ===================================================================== */
const TUTORIAL_STEPS = [
  { sel: null, title: 'Selamat datang di kokpit, Pilot!',
    html: '<p>Tutorial singkat ini mengenalkan bagian-bagian kokpit dan tombol yang bisa dipakai.</p><p>Tekan <kbd>Enter</kbd> / <kbd>&rarr;</kbd> untuk lanjut, <kbd>&larr;</kbd> untuk kembali, dan <kbd>Esc</kbd> untuk melewati.</p>' },
  { sel: '#explorer', title: 'Layar Atas — File Explorer (Read-Only)',
    html: '<p>Cermin visual folder tempat kamu berada. <b>Tidak bisa diklik mouse</b> &mdash; hanya berubah ketika kamu mengetik perintah di terminal bawah.</p><ul><li>Teks merah di atas = <b>direktori aktif</b> (mis. <code>C:\\STRIKE_OS</code>).</li><li>Folder <b>bingkai biru menyala</b> = tahap aktif, <b>hijau</b> = selesai, <b>putih/kuning</b> 🔒 = belum terbuka.</li><li>Berkas <b>merah</b> = berbahaya (<code>trojan.exe</code>, <code>.err</code>).</li><li>Ikon baru muncul dengan animasi saat kamu memakai <code>MD</code>, <code>COPY</code>, <code>DIR /a</code>.</li></ul>' },
  { sel: '#terminal', title: 'Konsol Terminal DOS (kotak hitam)',
    html: '<p>Tempat kamu <b>mengetik perintah DOS</b>. Prompt (mis. <code>C:\\STRIKE_OS&gt;</code>) menunjukkan lokasimu; tekan <kbd>Enter</kbd> untuk menjalankan.</p><ul><li>Huruf besar/kecil bebas (<code>dir</code> = <code>DIR</code>).</li><li><kbd>&uarr;</kbd>/<kbd>&darr;</kbd> = riwayat perintah, <kbd>Tab</kbd> = lengkapi nama berkas.</li><li>Teks <b style="color:#ff6b5a">merah</b> = error, diikuti <b style="color:#ffd166">[HINT]</b> berisi petunjuk perbaikan.</li></ul>' },
  { sel: '#ticker', title: 'Bilah Misi',
    html: '<p>Menampilkan <b>misi yang sedang aktif</b> dan <b>langkah berikutnya</b>. Kalau bingung harus mengetik apa, lihat bilah ini atau buka tombol HELP.</p>' },
  { sel: '.lamps', title: 'Lampu Indikator Kiri',
    html: '<ul><li><b style="color:#ff9b4a">ALERT</b> &mdash; menyala saat perintahmu salah.</li><li><b style="color:#ffe94d">TEST</b> &mdash; menyala saat memakai <code>DIR</code> / <code>TREE</code>.</li><li><b style="color:#7aa2ff">SELECT</b> &mdash; menyala saat memakai <code>CD</code> / <code>COPY</code>.</li><li><b style="color:#7aa2ff">OPERATE</b> &mdash; menyala terang saat OS 100%.</li></ul>' },
  { sel: '#progSeg', title: 'Bar Kalibrasi OS',
    html: '<p>Bar kuning bersegmen ini terisi <b>20% setiap satu misi selesai</b>. Saat mencapai 100%, sistem siap dan cutscene penutup diputar.</p>' },
  { sel: ['#phaseShift', '.statblock'], title: 'PHASE SHIFT & Lampu Status',
    html: '<p><b>PHASE SHIFT</b> menyala terang saat sistem siap. Lampu besar di bawahnya <b style="color:#ff6b5a">merah</b> selama ada ancaman, dan berubah <b style="color:#5dff8f">hijau</b> setelah virus berhasil dibersihkan.</p>' },
  { sel: '#btnHelp', title: 'Tombol HELP',
    html: '<p>Membuka <b>Buku Saku Sintaks DOS</b> sesuai tahap aktif: checklist misi, daftar perintah, dan contoh. Dari sana kamu juga bisa mengulang tutorial ini.</p>' },
  { sel: '#btnMute', title: 'Tombol SND (Suara)',
    html: '<p>Menyalakan / mematikan <b>seluruh suara</b> (musik latar dan efek). Pilihanmu diingat browser.</p>' },
  { sel: '#btnFs', title: 'Tombol FULL (Layar Penuh)',
    html: '<p>Masuk atau keluar dari <b>mode layar penuh</b>. Keluar fullscreen juga bisa dengan menekan <kbd>Esc</kbd> (aturan browser).</p>' },
  { sel: '#btnPause', title: 'Tombol Pause ( || )',
    html: '<p>Menahan permainan sementara. Tekan juga <kbd>Esc</kbd> untuk pause. Dari menu pause kamu bisa <b>Resume</b>, <b>Restart Misi</b>, atau kembali ke <b>Menu Utama</b>.</p>' },
  { sel: null, title: 'Siap bertugas!',
    html: '<p>Mulai dari <b>Misi 1</b>: ketik <code>CD 01_DIAGNOSTIC</code> lalu tekan <kbd>Enter</kbd>.</p><p>Semua perintah juga ada di menu <b>MATERIAL</b> pada layar utama. Selamat belajar!</p>' },
];

const MATERIAL_EXTRA = {
  title: 'TAMBAHAN', topic: 'Perintah pendukung dan konsep dasar',
  rows: [
    ['VER', 'Menampilkan versi DOS', 'VER'],
    ['DATE  /  TIME', 'Menampilkan tanggal / jam sistem', 'DATE'],
    ['VOL', 'Menampilkan label dan nomor seri drive', 'VOL'],
    ['PATH', 'Daftar folder tempat DOS mencari perintah eksternal', 'PATH'],
    ['HELP', 'Daftar perintah yang didukung simulator', 'HELP'],
    ['DELTREE <folder>', 'EKSTERNAL: hapus folder beserta seluruh isinya sekaligus (tidak terpasang di game)', 'DELTREE LATDOS'],
    ['FORMAT / CHKDSK / LABEL', 'Contoh perintah EKSTERNAL lain: butuh berkas .COM/.EXE-nya', 'CHKDSK'],
    ['.. dan \\', '.. = folder induk, \\ = akar drive; dipakai pada jalur (path)', 'CD ..\\02_STRUKTUR'],
  ],
  notes: [
    '<b>Internal</b> (DIR, CD, MD, RD, TYPE, COPY, REN, DEL, CLS, PROMPT, VER, DATE, TIME) tertanam di <code>COMMAND.COM</code>. <b>Eksternal</b> (TREE, DELTREE, FORMAT, CHKDSK, LABEL) butuh berkas program sendiri.',
    'Di game ini <code>PATH</code> berisi <code>C:\\STRIKE_OS\\01_DIAGNOSTIC</code>, sehingga <code>TREE</code> (<code>TREE.COM</code>) dapat dijalankan dari folder mana pun.',
  ],
};

/* =====================================================================
   9c. MATERIAL — pustaka perintah (layar utama)
   ===================================================================== */
const Material = (() => {
  let cur = 'ALL', q = '';
  const TABS = [{ id: 'ALL', label: 'SEMUA' },
    ...STAGES.map((s, i) => ({ id: 'S' + i, label: `TAHAP ${i + 1}` })),
    { id: 'EXTRA', label: 'TAMBAHAN' }, { id: 'GUIDE', label: 'PANDUAN GAME' }];

  const tableHtml = (rows, tag) =>
    `<table class="help-table"><tr><th>Perintah</th><th>Fungsi</th><th>Contoh singkat (klik untuk salin)</th>${tag ? '<th>Tahap</th>' : ''}</tr>` +
    rows.map(r => `<tr><td><code>${escHtml(r[0])}</code></td><td>${escHtml(r[1])}</td><td>${r[2] ? `<code class="ex" title="Klik untuk menyalin">${escHtml(r[2])}</code>` : '&mdash;'}</td>${tag ? `<td>${escHtml(r.tag)}</td>` : ''}</tr>`).join('') +
    '</table>';
  const groupHtml = (title, topic, rows, notes) =>
    `<div class="mat-group"><h3>${escHtml(title)}</h3><p class="topic">${escHtml(topic)}</p>${tableHtml(rows)}` +
    (notes && notes.length ? `<div class="note-box">${notes.map(n => `<div>${n}</div>`).join('')}</div>` : '') + '</div>';
  const stageGroup = i => { const s = STAGES[i]; return groupHtml(`TAHAP ${i + 1} — ${s.title}`, `${s.topic} · folder ${s.folder}`, s.help.rows, s.help.notes); };
  const allRows = () => {
    const out = [];
    STAGES.forEach((s, i) => s.help.rows.forEach(r => out.push(Object.assign(r.slice(), { tag: `Tahap ${i + 1}` }))));
    MATERIAL_EXTRA.rows.forEach(r => out.push(Object.assign(r.slice(), { tag: 'Tambahan' })));
    return out;
  };

  function render() {
    const body = $('matBody');
    [...$('matTabs').children].forEach(b => b.classList.toggle('cur', !q.trim() && b.dataset.id === cur));
    const query = q.trim().toLowerCase();
    let html = '';
    if (query) {
      const hit = allRows().filter(r => (r[0] + ' ' + r[1] + ' ' + r[2]).toLowerCase().includes(query));
      html = hit.length
        ? `<p class="mat-hint">${hit.length} hasil untuk &ldquo;${escHtml(q.trim())}&rdquo;</p>${tableHtml(hit, true)}`
        : `<div class="mat-empty">Tidak ada perintah yang cocok dengan &ldquo;${escHtml(q.trim())}&rdquo;.</div>`;
    } else if (cur === 'ALL') {
      html = '<p class="mat-hint">Ringkasan seluruh perintah DOS di game ini. Klik contoh untuk menyalinnya, lalu tempel di terminal saat bermain.</p>' +
        STAGES.map((s, i) => stageGroup(i)).join('') + groupHtml(MATERIAL_EXTRA.title, MATERIAL_EXTRA.topic, MATERIAL_EXTRA.rows, MATERIAL_EXTRA.notes);
    } else if (cur === 'EXTRA') {
      html = groupHtml(MATERIAL_EXTRA.title, MATERIAL_EXTRA.topic, MATERIAL_EXTRA.rows, MATERIAL_EXTRA.notes);
    } else if (cur === 'GUIDE') {
      html = '<p class="mat-hint">Panduan bagian-bagian kokpit dan tombol yang tampil pada tutorial saat masuk game.</p><div class="guide-grid">' +
        TUTORIAL_STEPS.filter(s => s.sel).map(s => `<div class="guide-item"><h4>${escHtml(s.title)}</h4>${s.html}</div>`).join('') + '</div>';
    } else {
      html = stageGroup(Number(cur.slice(1)));
    }
    body.innerHTML = html;
    body.scrollTop = 0;
  }

  function init() {
    const tabs = $('matTabs'); tabs.textContent = '';
    TABS.forEach(t => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'help-tab'; b.dataset.id = t.id; b.textContent = t.label;
      b.addEventListener('click', () => { Sound.play('click'); cur = t.id; q = ''; $('matSearch').value = ''; render(); });
      tabs.appendChild(b);
    });
    $('matSearch').addEventListener('input', e => { q = e.target.value; render(); });
    $('matBody').addEventListener('click', e => {
      const c = e.target.closest && e.target.closest('.ex');
      if (!c) return;
      const txt = c.textContent;
      try { navigator.clipboard.writeText(txt).catch(() => {}); } catch (err) { /* abaikan */ }
      c.classList.add('copied'); Sound.play('click');
      setTimeout(() => c.classList.remove('copied'), 700);
    });
    render();
  }
  function onEnter() { cur = 'ALL'; q = ''; $('matSearch').value = ''; render(); }
  return { init, onEnter, render };
})();

/* =====================================================================
   9d. TUTORIAL — popup coachmark saat masuk game
   ===================================================================== */
const Tutorial = (() => {
  const KEY = 'gmos.tutorialSkip';
  let open = false, idx = 0;
  const N = TUTORIAL_STEPS.length;
  const getSkip = () => { try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } };
  const setSkip = v => { try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (e) { /* abaikan */ } };

  function targets(step) {
    return (step.sel ? [].concat(step.sel) : []).map(s => document.querySelector(s)).filter(Boolean);
  }

  function place() {
    if (!open) return;
    const root = $('tutorial'), spot = $('tutSpot'), card = $('tutCard');
    const sr = $('stage').getBoundingClientRect();
    const tg = targets(TUTORIAL_STEPS[idx]);
    const cw = card.offsetWidth, ch = card.offsetHeight, W = sr.width, H = sr.height;
    if (!tg.length) {
      spot.style.display = 'none'; root.classList.add('no-target');
      card.style.left = ((W - cw) / 2) + 'px'; card.style.top = ((H - ch) / 2) + 'px';
      return;
    }
    root.classList.remove('no-target');
    let l = 1e9, t = 1e9, r = -1e9, b = -1e9;
    tg.forEach(e => { const q = e.getBoundingClientRect(); l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); });
    const pad = Math.max(4, W * 0.005);
    const Tg = { left: l - sr.left - pad, top: t - sr.top - pad, right: r - sr.left + pad, bottom: b - sr.top + pad };
    spot.style.display = 'block';
    spot.style.left = Tg.left + 'px'; spot.style.top = Tg.top + 'px';
    spot.style.width = (Tg.right - Tg.left) + 'px'; spot.style.height = (Tg.bottom - Tg.top) + 'px';

    const m = Math.max(8, W * 0.012);
    const cx = (Tg.left + Tg.right) / 2 - cw / 2, cy = (Tg.top + Tg.bottom) / 2 - ch / 2;
    const clX = x => Math.min(Math.max(m, x), W - cw - m), clY = y => Math.min(Math.max(m, y), H - ch - m);
    const cands = [
      { x: Tg.right + m, y: cy }, { x: Tg.left - cw - m, y: cy },
      { x: cx, y: Tg.bottom + m }, { x: cx, y: Tg.top - ch - m },
      { x: W - cw - m, y: H - ch - m }, { x: m, y: H - ch - m }, { x: W - cw - m, y: m }, { x: m, y: m },
    ];
    let best = null, bs = Infinity;
    cands.forEach((c, i) => {
      const x = clX(c.x), y = clY(c.y);
      const ox = Math.max(0, Math.min(x + cw, Tg.right) - Math.max(x, Tg.left));
      const oy = Math.max(0, Math.min(y + ch, Tg.bottom) - Math.max(y, Tg.top));
      const score = ox * oy * 10 + Math.abs(x - c.x) + Math.abs(y - c.y) + i * 0.5;
      if (score < bs) { bs = score; best = { x, y }; }
    });
    card.style.left = best.x + 'px'; card.style.top = best.y + 'px';
  }

  function renderStep() {
    const s = TUTORIAL_STEPS[idx];
    $('tutStep').textContent = `LANGKAH ${idx + 1} / ${N}`;
    $('tutTitle').textContent = s.title;
    $('tutText').innerHTML = s.html;
    const dots = $('tutDots'); dots.textContent = '';
    for (let i = 0; i < N; i++) { const d = document.createElement('i'); d.className = i === idx ? 'on' : i < idx ? 'done' : ''; dots.appendChild(d); }
    $('tutPrev').disabled = idx === 0;
    $('tutNext').innerHTML = idx === N - 1 ? 'MULAI MISI &rsaquo;' : 'BERIKUTNYA &rsaquo;';
    place();
    $('tutNext').focus({ preventScroll: true });
  }

  function show() {
    if (open) return;
    open = true; idx = 0;
    $('tutNever').checked = getSkip();
    $('tutorial').hidden = false;
    $('tutSpot').classList.add('first'); $('tutCard').classList.add('first');
    Game.hold(true);
    if (T.input) T.input.blur();
    renderStep();
    requestAnimationFrame(() => requestAnimationFrame(() => { $('tutSpot').classList.remove('first'); $('tutCard').classList.remove('first'); }));
  }
  function hide(silent) {
    if (!open) return;
    open = false;
    if (!silent) setSkip($('tutNever').checked);
    $('tutorial').hidden = true;
    Game.hold(false);
    if (!silent && Game.state === 'GAMEPLAY') T.focus();
  }
  function next() { if (idx >= N - 1) { Sound.play('click'); hide(); return; } idx++; Sound.play('click'); renderStep(); }
  function prev() { if (idx > 0) { idx--; Sound.play('click'); renderStep(); } }

  function key(e) {
    const k = e.key;
    if (k === 'Escape') { hide(); return true; }
    const ae = document.activeElement;
    const onBtn = ae && ae.tagName === 'BUTTON' && ae.closest && ae.closest('#tutorial');
    if ((k === 'Enter' || k === ' ') && (onBtn || (ae && ae.id === 'tutNever'))) return false;   // biarkan aksi native
    if (k === 'Enter' || k === 'ArrowRight') { next(); return true; }
    if (k === 'ArrowLeft') { prev(); return true; }
    return false;
  }

  function init() {
    $('tutNext').addEventListener('click', next);
    $('tutPrev').addEventListener('click', prev);
    $('tutSkip').addEventListener('click', () => { Sound.play('click'); hide(); });
    window.addEventListener('resize', () => { if (open) requestAnimationFrame(place); });
  }
  return { init, show, hide, key, place, isOpen: () => open, shouldAuto: () => !getSkip() };
})();

/* =====================================================================
   10. GAME — state machine
   HOME <-> MATERIAL / LEVEL_SELECT -> POWER_OFF -> INTRO_CUTSCENE
        -> BOOT_SPLASH -> GAMEPLAY -> OUTRO_CUTSCENE (+ ringkasan)
   ===================================================================== */
const Game = (() => {
  const ALLOWED = {
    TITLE: ['HOME'],
    HOME: ['MATERIAL', 'LEVEL_SELECT'],
    MATERIAL: ['HOME'],
    LEVEL_SELECT: ['HOME', 'POWER_OFF'],
    POWER_OFF: ['INTRO_CUTSCENE'],
    INTRO_CUTSCENE: ['BOOT_SPLASH'],
    BOOT_SPLASH: ['GAMEPLAY'],
    GAMEPLAY: ['OUTRO_CUTSCENE'],
    OUTRO_CUTSCENE: ['POWER_OFF'],
  };
  let state = 'TITLE', paused = false, pausedAt = 0, bootTimer = null, finaleTimer = null, holdAt = 0, holdCount = 0;
  const api = {
    inputLocked: false,
    get state() { return state; },
    get paused() { return paused; },
  };
  const focusEl = id => { const e = $(id); if (e) { try { e.focus({ preventScroll: true }); } catch (err) { /* abaikan */ } } };
  const FOCUS = {
    HOME: () => focusEl('btnStart'),
    LEVEL_SELECT: () => focusEl('modeTutorial'),
    MATERIAL: () => focusEl('matSearch'),
    POWER_OFF: () => focusEl('btnPower'),
  };

  function resetAll() {
    clearTimeout(bootTimer); clearTimeout(finaleTimer);
    Session.reset();
    Lamps.reset(); Explorer.reset(); T.reset(); Shell.reset(); Sound.stopBgm();
    api.inputLocked = false;
    paused = false; Sound.setPaused(false);
    holdCount = 0;
    $('pauseOverlay').hidden = true; $('helpModal').hidden = true; $('summary').hidden = true;
    $('tutorial').hidden = true; $('exitScreen').hidden = true;
    $('lockHint').classList.remove('show');
    $('cutscene').classList.remove('show');
    $('btnPause').disabled = true; $('btnHelp').disabled = true;
    $('ticker').textContent = 'STANDBY — nyalakan kokpit dengan tombol IGNITION';
    T.setPrompt(promptLines());
  }

  /* kembali ke state tertentu tanpa melewati aturan transisi (restart / menu) */
  function forceReset(target = 'POWER_OFF') {
    Cutscene.abort();
    Tutorial.hide(true);
    Help.hide();
    state = target;
    $('stage').dataset.state = state;
    const v = $('cutVideo'); v.onended = v.onerror = v.onplaying = null;
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) { /* abaikan */ }
    resetAll();
    if (target === 'HOME' || target === 'LEVEL_SELECT' || target === 'MATERIAL') Sound.startBgm('menu');
    if (FOCUS[target]) FOCUS[target]();
  }

  const ENTER = {
    TITLE() {},
    HOME() { Sound.startBgm('menu'); FOCUS.HOME(); },
    MATERIAL() { Sound.startBgm('menu'); Material.onEnter(); FOCUS.MATERIAL(); },
    LEVEL_SELECT() { Sound.startBgm('menu'); $('lockHint').classList.remove('show'); FOCUS.LEVEL_SELECT(); },
    POWER_OFF() { resetAll(); FOCUS.POWER_OFF(); },
    INTRO_CUTSCENE() { Cutscene.play(CONFIG.video.intro, () => go('BOOT_SPLASH')); },
    BOOT_SPLASH() {
      Lamps.power(true);
      Sound.play('boot');
      $('ticker').textContent = 'BOOT SEQUENCE — memuat G.U.N.D.A.M. M.O.S. ...';
      bootTimer = setTimeout(() => go('GAMEPLAY'), CONFIG.bootMs);
    },
    GAMEPLAY() {
      Session.stats.startAt = performance.now();
      $('btnPause').disabled = false; $('btnHelp').disabled = false;
      Sound.startBgm();
      Cutscene.preload(CONFIG.video.outro);           // preload outro diam-diam selama gameplay
      T.print('G.U.N.D.A.M. M.O.S. [Version 6.22 - STRIKE EDITION]', 'banner');
      T.print('(C) O.M.N.I. Defense Systems. Seluruh hak cipta dilindungi.', 'dim');
      T.print('');
      T.print('Selamat datang, Pilot! Ketik perintah DOS lalu tekan ENTER (huruf besar/kecil bebas).', 'sys');
      T.print('Klik tombol HELP di panel kanan untuk membuka Buku Saku Sintaks. Esc = Pause.', 'sys');
      Mission.printBriefing(0);
      T.setPrompt(promptLines());
      Explorer.render();
      Mission.updateTicker();
      T.busy(false);
      T.focus();
      if (Tutorial.shouldAuto()) setTimeout(() => { if (state === 'GAMEPLAY' && !paused) Tutorial.show(); }, 350);
    },
    OUTRO_CUTSCENE() {
      if (paused) setPause(false);
      Sound.stopBgm();
      $('btnPause').disabled = true; $('btnHelp').disabled = true;
      Help.hide();
      Tutorial.hide(true);
      Cutscene.play(CONFIG.video.outro, showSummary);
    },
  };

  function go(next) {
    if (!ALLOWED[state].includes(next)) { console.warn('Transisi tidak valid:', state, '->', next); return; }
    state = next;
    $('stage').dataset.state = state;
    ENTER[next]();
  }

  function setPause(p) {
    if (state !== 'GAMEPLAY' || p === paused) return;
    if (p && (api.inputLocked || Tutorial.isOpen())) return;
    paused = p;
    $('pauseOverlay').hidden = !p;
    Sound.setPaused(p);
    if (p) { pausedAt = performance.now(); T.input.blur(); $('btnResume').focus(); }
    else { Session.stats.pausedMs += performance.now() - pausedAt; T.focus(); }
  }

  /* waktu tutorial tidak dihitung dalam durasi misi */
  api.hold = function (on) {
    if (on) { if (!holdCount) holdAt = performance.now(); holdCount++; }
    else if (holdCount) { holdCount--; if (!holdCount) Session.stats.pausedMs += performance.now() - holdAt; }
  };

  api.finale = function () {
    api.inputLocked = true;
    finaleTimer = setTimeout(() => { if (state === 'GAMEPLAY') go('OUTRO_CUTSCENE'); }, CONFIG.finaleDelayMs);
  };

  function showSummary() {
    const s = Session.stats;
    const secs = Math.max(1, Math.round(((s.endAt || performance.now()) - s.startAt - s.pausedMs) / 1000));
    const rank = s.errors <= 3 ? 'S' : s.errors <= 8 ? 'A' : s.errors <= 15 ? 'B' : 'C';
    $('sumRank').textContent = rank;
    $('sumStats').innerHTML = [
      [`${two(Math.floor(secs / 60))}:${two(secs % 60)}`, 'Waktu misi'],
      [s.commands, 'Perintah diketik'],
      [s.errors, 'Kesalahan (ALERT)'],
      [s.helpOpens, 'Buka HELP'],
    ].map(([v, l]) => `<div class="sum-stat"><b>${v}</b><span>${l}</span></div>`).join('');
    $('sumList').innerHTML = STAGES.map((st, i) => `<li><b>Tahap ${i + 1} — ${escHtml(st.title)}</b><br><small>${escHtml(st.topic)}</small></li>`).join('');
    $('summary').hidden = false;
    Sound.play('success');
    $('btnAgain').focus();
  }

  /* ---------- fullscreen ---------- */
  const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  function enterFullscreen() {
    if (isFullscreen()) return;
    const root = document.documentElement;
    const fn = root.requestFullscreen || root.webkitRequestFullscreen;
    if (fn) { try { const p = fn.call(root); if (p && p.catch) p.catch(() => {}); } catch (e) { /* abaikan */ } }
  }
  function exitFullscreen() {
    if (!isFullscreen()) return;
    const fn = document.exitFullscreen || document.webkitExitFullscreen;
    if (fn) { try { const p = fn.call(document); if (p && p.catch) p.catch(() => {}); } catch (e) { /* abaikan */ } }
  }
  function syncFs() {
    const on = isFullscreen();
    document.querySelectorAll('.js-fs').forEach(b => {
      b.setAttribute('aria-pressed', String(on));
      const l = b.querySelector('.lbl-txt'); if (l) l.textContent = on ? 'EXIT' : 'FULL';
    });
  }
  function syncSnd() {
    const m = Sound.isMuted();
    document.querySelectorAll('.js-snd').forEach(b => {
      b.setAttribute('aria-pressed', String(m));
      const l = b.querySelector('.lbl-txt'); if (l) l.textContent = m ? 'SND OFF' : 'SND ON';
    });
  }

  /* ---------- menu ---------- */
  function lockFeedback() {
    const c = $('modeAdvance'), h = $('lockHint');
    Sound.play('error');
    c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
    h.classList.add('show');
    clearTimeout(lockFeedback.t);
    lockFeedback.t = setTimeout(() => h.classList.remove('show'), 3200);
  }
  function doExit() {
    try { window.close(); } catch (e) { /* abaikan */ }
    $('exitScreen').hidden = false;
    focusEl('btnExitBack');
  }
  function menuKey(e) {
    if (!$('exitScreen').hidden) {
      if (e.key === 'Escape') { $('exitScreen').hidden = true; FOCUS.HOME(); }
      return;
    }
    if (e.key === 'Escape') {
      if (state === 'MATERIAL' || state === 'LEVEL_SELECT') { Sound.play('click'); go('HOME'); e.preventDefault(); }
      else if (state === 'POWER_OFF') { Sound.play('click'); forceReset('LEVEL_SELECT'); e.preventDefault(); }
      return;
    }
    let list = [];
    if (state === 'HOME') list = ['btnStart', 'btnMaterial', 'btnExit'];
    else if (state === 'LEVEL_SELECT') list = ['modeTutorial', 'modeAdvance', 'btnLevelBack'];
    else return;
    const dir = (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : (e.key === 'ArrowUp' || e.key === 'ArrowLeft') ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const i = list.indexOf(document.activeElement && document.activeElement.id);
    focusEl(list[i < 0 ? 0 : (i + dir + list.length) % list.length]);
    Sound.play('click');
  }

  /* ---------- binding UI ---------- */
  function bind() {
    const on = (id, fn) => $(id).addEventListener('click', fn);
    const unlockOnce = () => Sound.unlock();
    document.addEventListener('pointerdown', unlockOnce, { once: true });
    document.addEventListener('keydown', unlockOnce, { once: true });

    // layar pembuka (klik di mana saja / tekan tombol untuk buka audio & masuk menu)
    const enterFromTitle = () => {
      if (state !== 'TITLE') return;
      Sound.unlock();
      Sound.play('click');
      go('HOME');
    };
    on('titleScreen', enterFromTitle);

    // menu utama
    on('btnStart', () => { Sound.unlock(); Sound.play('click'); enterFullscreen(); go('LEVEL_SELECT'); });
    on('btnMaterial', () => { Sound.unlock(); Sound.play('click'); go('MATERIAL'); });
    on('btnExit', () => { Sound.play('click'); doExit(); });
    on('btnExitBack', () => { $('exitScreen').hidden = true; FOCUS.HOME(); });
    // level stage
    on('modeTutorial', () => { Sound.play('click'); go('POWER_OFF'); });
    on('modeAdvance', lockFeedback);
    on('btnLevelBack', () => { Sound.play('click'); go('HOME'); });
    on('btnMatBack', () => { Sound.play('click'); go('HOME'); });
    on('btnBackMenu', () => { Sound.play('click'); forceReset('LEVEL_SELECT'); });

    // kokpit
    on('btnPower', () => {
      if (state !== 'POWER_OFF') return;
      Sound.unlock();               // klik pengguna -> izin autoplay audio & video
      Sound.play('ignition');
      go('INTRO_CUTSCENE');
    });
    on('btnPause', () => setPause(true));
    on('btnResume', () => setPause(false));
    on('btnRestart', () => { Sound.play('click'); forceReset('POWER_OFF'); });
    on('btnPauseMenu', () => { Sound.play('click'); forceReset('HOME'); });
    on('btnAgain', () => { Sound.play('click'); forceReset('POWER_OFF'); });
    on('btnSumMenu', () => { Sound.play('click'); forceReset('HOME'); });
    on('btnHelp', () => { if (state === 'GAMEPLAY' && !paused && !Tutorial.isOpen()) Help.show(); });
    on('helpClose', () => Help.hide());
    on('btnReTut', () => { Help.hide(); Tutorial.show(); });
    $('helpModal').addEventListener('mousedown', e => { if (e.target === $('helpModal')) Help.hide(); });

    // suara & layar penuh (kokpit + menu)
    document.querySelectorAll('.js-snd').forEach(b => b.addEventListener('click', () => {
      const m = Sound.toggleMute();
      $('cutVideo').muted = m;
      syncSnd();
      if (!m) Sound.play('click');
      if (state === 'GAMEPLAY' && !paused && !Tutorial.isOpen()) T.focus();
    }));
    document.querySelectorAll('.js-fs').forEach(b => b.addEventListener('click', () => {
      Sound.play('click');
      if (isFullscreen()) exitFullscreen(); else enterFullscreen();
      if (state === 'GAMEPLAY' && !paused && !Tutorial.isOpen()) T.focus();
    }));
    document.addEventListener('fullscreenchange', () => { syncFs(); setTimeout(Tutorial.place, 200); });
    document.addEventListener('webkitfullscreenchange', () => { syncFs(); setTimeout(Tutorial.place, 200); });
    syncFs(); syncSnd();

    document.addEventListener('keydown', e => {
      if (state === 'TITLE') {
        if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
        e.preventDefault(); enterFromTitle(); return;
      }
      if (Tutorial.isOpen()) { if (Tutorial.key(e)) { e.preventDefault(); e.stopPropagation(); } return; }
      if (state === 'HOME' || state === 'LEVEL_SELECT' || state === 'MATERIAL' || state === 'POWER_OFF') { menuKey(e); return; }
      if (e.key === 'Escape') {
        if (Help.isOpen()) { Help.hide(); e.preventDefault(); return; }
        if (state === 'INTRO_CUTSCENE' || state === 'OUTRO_CUTSCENE') { Cutscene.skipNow(); return; }
        if (state === 'GAMEPLAY') { setPause(!paused); e.preventDefault(); return; }
      }
      if (state !== 'GAMEPLAY' || paused || Help.isOpen()) return;
      if (T.isWaiting()) {
        if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
        e.preventDefault(); Sound.play('enter'); T.resolveKey(); return;
      }
      if (api.inputLocked) { e.preventDefault(); return; }
      if (document.activeElement !== T.input) T.focus();
      Shell.onKeyDown(e);
    }, true);
  }

  api.init = function () {
    Sound.preload();
    Cutscene.preload(CONFIG.video.intro);             // preload intro sejak layar TITLE
    T.init(); Lamps.init(); Material.init(); Tutorial.init();
    bind();
    forceReset('TITLE');
  };
  api.go = go;
  api.forceReset = forceReset;
  return api;
})();

/* ---------- start ---------- */
Game.init();

// Hook kecil untuk pengujian/otomasi (tidak dipakai oleh game itu sendiri)
window.GMOS = {
  get state() { return Game.state; },
  session: Session,
  exec: async line => { T.input.value = ''; await Shell.submit(line); },
  skipCutscene: () => Cutscene.skipNow(),
};

})();
