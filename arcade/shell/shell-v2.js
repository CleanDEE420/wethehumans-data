/* ============================================================
   WE THE HUMANS ARCADE — SHARED SHELL v1
   Founder's ruling Dec 31, 2026 15:36 CT: FULL shell v1 —
   streak, best score, five-verb sound kit, measurement, PLUS
   Spray Credits and ghost race, all in v1. Music beds added
   the same day (15:43 CT ruling): generated loops (no audio
   files), a menu bed + a per-game play bed, streamer mute +
   volume, and ducking under every SFX verb — see SH.music.

   v2 (Dec 31, 2026, founder's order after playing the games):
   the game-over SHARE button — when a run ends, H.end() mounts
   a share bar over the game's over-surface (shell-mounted DOM,
   the HUD-chip pattern): SHARE YOUR SCORE fires the Web Share
   API with "I scored X on <Title> — beat that:" + the game's
   URL, and falls back to copying that text + link to the
   clipboard ("LINK COPIED"). start()/reset() hide the bar.
   Everything else is v1, byte for byte in behavior.

   Shelf path: arcade/shell/shell-v2.js (versioned file name —
   games pin the version they were built against; v1 shipped
   as shell-v1.js and stays on the shelf for pinned pages). Games load it through the bootstrap in
   their own file: fetch this file's text from the shelf and
   inject it (raw.githubusercontent serves nosniff text, so a
   <script src> would be blocked; fetch+inject is the house
   shelf pattern, same as the game loader itself).

   What a game gets from window.WTHShell:
     SH.createGame({slug, onPause, onResume}) -> handle H
       H.start()          run begins: play_start beacon, streak
                          touch, run timer + input log reset,
                          seeded RNG armed
       H.pause()/resume() lifecycle; the shell also auto-pauses
                          on visibilitychange while playing
       H.end(score)       run over: play_end beacon, Spray
                          Credits award, ghost-run submit.
                          Returns {earned, balance, streak}
       H.report(score)    mid-run score note (local only)
       H.cleanup()        remove shell listeners
       H.input(code,arg)  append [elapsedMs, code, arg?] to the
                          run's replay log (capped at 300)
       H.rng()            the run's seeded RNG (mulberry32)
       H.seed             {day, seed} — canonical daily seed
       H.ghost            Promise<{day, ghosts:[{score, seed,
                          replay}]} | null> — yesterday's top-3
       H.state            'idle'|'playing'|'paused'|'over'
     SH.sound.<verb>(opts)  tap | click | coin | win | lose —
                          generated tones, no audio files;
                          opts.pitch multiplies frequency
     SH.best.get(slug)/set(slug, v) — localStorage, keyed by
                          the SAME keys the pre-shell games used,
                          so existing players keep their bests
     SH.streak.get()    {count, lastDay, playedToday}
     SH.credits         {balance(), earn(n, why), spend(n, why),
                          sync()} — local cache + offline queue,
                          syncs to the Worker when it answers
     SH.measure(e, g)   the measurement beacon (the contract
                          the games already shipped: POST
                          {e, g} to hits.wethehumans.cool/hit)

   Backend (measurement/worker.js, provisioned separately):
     POST /hit            first_visit | play_start | play_end
     GET  /seed?g=        {day, seed} canonical daily seed
     POST /run            submit a finished run (ghost pool)
     GET  /ghost?g=       yesterday's top-3 runs for the game
     POST /credits        apply earn/spend events (idempotent)
     GET  /credits        authoritative balance
   EVERY backend call degrades cleanly: no answer = local-only
   play, no ghost offered, credits stay in the offline queue.
   No names, no IPs anywhere — the player is the anonymous
   wth_pid server cookie and nothing else.
   ============================================================ */
(function () {
  "use strict";
  if (window.WTHShell) return; // idempotent: one shell per page

  var VERSION = "2.0.0";
  var API = "https://hits.wethehumans.cool";
  var BEST_KEYS = {
    "sky-high-stacker": "wth-stacker-best",
    "bank-it-or-bust": "wth-bankit-best",
    "three-lane-dash": "wth-dash-best"
  };
  // Spray Credits awarded at run end, by game (founder's shell;
  // the table lives here so every game pays by the same rules).
  var AWARDS = {
    "sky-high-stacker": function (s) { return Math.max(0, Math.floor(s)); },
    "bank-it-or-bust": function (s) { return Math.floor(Math.max(0, s) / 10); },
    "three-lane-dash": function (s) { return Math.floor(Math.max(0, s) / 10); }
  };
  var STREAK_BONUS = 5; // +5 on the first finished run of a new streak day
  // Display titles for the share text (same source as games.json;
  // the map pattern matches BEST_KEYS/AWARDS above).
  var TITLES = {
    "sky-high-stacker": "Sky-High Stacker",
    "bank-it-or-bust": "Bank It or Bust",
    "three-lane-dash": "Three-Lane Dash"
  };

  // ---------- tiny storage helpers (never throw) ----------
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function jGet(k, dflt) { try { var v = lsGet(k); return v ? JSON.parse(v) : dflt; } catch (e) { return dflt; } }
  function jSet(k, v) { lsSet(k, JSON.stringify(v)); }
  function localDay(d) {
    d = d || new Date();
    var m = String(d.getMonth() + 1), day = String(d.getDate());
    return d.getFullYear() + "-" + (m.length < 2 ? "0" + m : m) + "-" + (day.length < 2 ? "0" + day : day);
  }
  function hashStr(s) { // FNV-1a 32-bit
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function uid() {
    return "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }
  function api(path, opts) {
    // One fetch wrapper for the whole backend: credentials on
    // (the wth_pid cookie IS the player), text/plain bodies on
    // POSTs to stay a simple request like the shipped beacon.
    opts = opts || {};
    var init = { method: opts.method || "GET", credentials: "include", mode: "cors", keepalive: !!opts.keepalive };
    if (opts.body != null) {
      init.body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
      init.headers = { "Content-Type": "text/plain" };
    }
    return fetch(API + path, init).then(function (r) {
      if (!r.ok) throw new Error("api " + r.status);
      return opts.raw ? r : r.json().catch(function () { return {}; });
    });
  }

  // ---------- shared audio context ----------
  var AC = null;
  function ac() {
    try {
      if (!AC) { var Ctor = window.AudioContext || window.webkitAudioContext; if (!Ctor) return null; AC = new Ctor(); }
      if (AC.state === "suspended") AC.resume();
      return AC;
    } catch (e) { return null; }
  }

  // ---------- five-verb sound kit (generated tones only) ----------
  function tone(freq, dur, type, gain, when, slideTo) {
    var ctx = ac(); if (!ctx) return;
    try {
      var t = ctx.currentTime + (when || 0);
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type || "square";
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(gain || 0.05, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + dur);
    } catch (e) {}
  }
  var sound = {
    tap: function (o) { var p = (o && o.pitch) || 1; tone(440 * p, 0.06, "square", 0.045); music.duck(); },
    click: function (o) { var p = (o && o.pitch) || 1; tone(660 * p, 0.035, "square", 0.03); music.duck(); },
    coin: function (o) { var p = (o && o.pitch) || 1; tone(990 * p, 0.06, "square", 0.045); tone(1320 * p, 0.1, "square", 0.045, 0.055); music.duck(); },
    win: function (o) { var p = (o && o.pitch) || 1; tone(523 * p, 0.09, "square", 0.05); tone(659 * p, 0.09, "square", 0.05, 0.08); tone(784 * p, 0.14, "square", 0.05, 0.16); music.duck(); },
    lose: function () { tone(220, 0.32, "sawtooth", 0.055, 0, 110); music.duck(); }
  };

  // ---------- music beds (founder add, Dec 31 15:43 CT) ----------
  // Generated loops, no audio files: a step sequencer on the
  // AUDIO CLOCK with a lookahead scheduler — never rAF — so a
  // backgrounded/throttled tab cannot corrupt the loop timing
  // (the council's OBS failure-mode note). Beds start only
  // after the player's first interaction (autoplay rules).
  // Streamer controls: M key or click the HUD chip to mute,
  // SH.music.setVolume(0..1); both persist. Every SFX verb
  // ducks the bed (polish-card spec: duck music under sound).
  var BEDS = {
    // A minor, calm — the shared menu bed
    "menu": { bpm: 84,
      bass: [45, 0, 52, 0, 0, 0, 52, 0, 41, 0, 48, 0, 0, 0, 48, 0],
      pad: [[57, 60, 64], [53, 57, 60]],
      arp: { every: 4, notes: [69, 72, 76, 72, 65, 69, 72, 69], gain: 0.035 } },
    // C major lift — Sky-High Stacker play bed
    "stacker-climb": { bpm: 104,
      bass: [36, 0, 43, 0, 0, 36, 0, 43, 43, 0, 50, 0, 0, 43, 0, 50],
      pad: [[60, 64, 67], [59, 62, 67]],
      arp: { every: 2, notes: [60, 64, 67, 72, 67, 71, 74, 79], gain: 0.05 } },
    // F major lounge — Bank It or Bust play bed
    "bankit-lounge": { bpm: 92,
      bass: [41, 0, 45, 0, 46, 0, 48, 0, 41, 0, 45, 0, 46, 0, 48, 0],
      pad: [[53, 57, 60], [58, 62, 65]],
      arp: { every: 4, notes: [65, 69, 72, 69, 70, 74, 77, 74], gain: 0.04 } },
    // E minor drive — Three-Lane Dash play bed
    "dash-drive": { bpm: 128,
      bass: [40, 40, 0, 40, 40, 0, 40, 0, 43, 43, 0, 43, 45, 0, 43, 0],
      pad: [[52, 55, 59], [50, 55, 59]],
      arp: { every: 2, notes: [64, 67, 71, 76, 71, 67, 64, 67], gain: 0.045 } }
  };
  var PLAY_BEDS = { "sky-high-stacker": "stacker-climb", "bank-it-or-bust": "bankit-lounge", "three-lane-dash": "dash-drive" };
  var MUS_KEY = "wth-shell-music-v1";
  var musPrefs = jGet(MUS_KEY, { vol: 0.8, muted: false });
  if (typeof musPrefs.vol !== "number") musPrefs.vol = 0.8;
  var music = (function () {
    var bus = null, lp = null, timer = null, step = 0, nextT = 0;
    var current = null, desired = null, interacted = false;
    function busLevel() { return musPrefs.muted ? 0 : musPrefs.vol * 0.5; }
    function ensureNodes() {
      var ctx = ac(); if (!ctx) return false;
      if (!bus) {
        bus = ctx.createGain(); bus.gain.value = busLevel();
        lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1400;
        lp.connect(bus); bus.connect(ctx.destination);
      }
      return true;
    }
    function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
    function pluck(midi, t, dur, type, gain, dest) {
      var ctx = AC, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.value = mtof(midi);
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(dest);
      o.start(t); o.stop(t + dur);
    }
    function padChord(notes, t, dur) {
      var ctx = AC;
      notes.forEach(function (n) {
        [-4, 4].forEach(function (det) {
          var o = ctx.createOscillator(), g = ctx.createGain();
          o.type = "sine"; o.frequency.value = mtof(n); o.detune.value = det;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.028, t + dur * 0.3);
          g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
          o.connect(g); g.connect(lp);
          o.start(t); o.stop(t + dur);
        });
      });
    }
    function schedStep(s, t) {
      var bed = BEDS[current]; if (!bed) return;
      var i = s % 16, sd = 60 / bed.bpm / 2;
      if (bed.bass[i]) pluck(bed.bass[i], t, sd * 0.95, "triangle", 0.22, bus);
      if (i % 8 === 0) padChord(bed.pad[Math.floor(s / 8) % bed.pad.length], t, sd * 8);
      if (bed.arp && i % bed.arp.every === 0) {
        var n = bed.arp.notes[Math.floor(s / bed.arp.every) % bed.arp.notes.length];
        if (n) pluck(n, t, sd * 0.8, "sine", bed.arp.gain, bus);
      }
    }
    function tick() {
      var ctx = ac(); if (!ctx || !current) return;
      while (nextT < ctx.currentTime + 0.18) {
        schedStep(step, nextT);
        nextT += 60 / BEDS[current].bpm / 2;
        step++;
      }
    }
    function start(name) {
      if (!BEDS[name]) name = "menu";
      desired = name;
      if (!interacted || !ensureNodes()) return;
      if (current === name && timer) return;
      current = name; step = 0;
      nextT = AC.currentTime + 0.06;
      if (timer) clearInterval(timer);
      timer = setInterval(tick, 40);
      tick();
    }
    function applyGain() { if (bus && AC) bus.gain.setTargetAtTime(busLevel(), AC.currentTime, 0.03); renderChip(); }
    function savePrefs() { jSet(MUS_KEY, musPrefs); }
    // First interaction unlocks audio (autoplay policy) and
    // starts whatever bed is desired; later gestures just keep
    // the context resumed.
    function firstGesture() {
      interacted = true;
      var ctx = ac(); if (!ctx) return;
      if (desired && !timer) start(desired);
      else if (desired && current !== desired) start(desired);
    }
    window.addEventListener("pointerdown", firstGesture, true);
    window.addEventListener("keydown", firstGesture, true);
    window.addEventListener("keydown", function (e) {
      if (e.code === "KeyM" && !e.repeat) { api.toggleMute(); }
    }, true);
    var api = {
      play: start,
      stop: function () { desired = null; current = null; if (timer) { clearInterval(timer); timer = null; } },
      setVolume: function (v) { musPrefs.vol = Math.max(0, Math.min(1, Number(v) || 0)); savePrefs(); applyGain(); },
      volume: function () { return musPrefs.vol; },
      mute: function () { musPrefs.muted = true; savePrefs(); applyGain(); },
      unmute: function () { musPrefs.muted = false; savePrefs(); applyGain(); },
      toggleMute: function () { musPrefs.muted = !musPrefs.muted; savePrefs(); applyGain(); return musPrefs.muted; },
      muted: function () { return !!musPrefs.muted; },
      current: function () { return current; },
      duck: function () {
        if (!bus || !AC || musPrefs.muted) return;
        try {
          var t = AC.currentTime, target = busLevel();
          bus.gain.cancelScheduledValues(t);
          bus.gain.setTargetAtTime(target * 0.3, t, 0.02);
          bus.gain.setTargetAtTime(target, t + 0.18, 0.09);
        } catch (e) {}
      },
      _debug: function () {
        return { current: current, desired: desired, step: step, interacted: interacted,
                 audioNow: AC ? Math.round(AC.currentTime * 100) / 100 : null,
                 busGain: bus ? Math.round(bus.gain.value * 1000) / 1000 : null,
                 muted: !!musPrefs.muted, vol: musPrefs.vol };
      }
    };
    return api;
  })();

  // ---------- best score (legacy keys preserved) ----------
  var best = {
    key: function (slug) { return BEST_KEYS[slug] || ("wth-best-" + slug); },
    get: function (slug) { var v = parseInt(lsGet(best.key(slug)) || "0", 10); return isNaN(v) ? 0 : v; },
    set: function (slug, v) { lsSet(best.key(slug), String(Math.floor(v))); }
  };

  // ---------- streak (Arcade Flame) ----------
  var STREAK_KEY = "wth-shell-streak-v1";
  var streak = {
    get: function () {
      var s = jGet(STREAK_KEY, { count: 0, lastDay: "" });
      return { count: s.count || 0, lastDay: s.lastDay || "", playedToday: s.lastDay === localDay() };
    },
    // Call when a run starts. Returns {count, isNewDay}.
    touch: function () {
      var s = streak.get(), today = localDay();
      if (s.lastDay === today) return { count: s.count, isNewDay: false };
      var y = new Date(); y.setDate(y.getDate() - 1);
      var count = s.lastDay === localDay(y) ? s.count + 1 : 1;
      jSet(STREAK_KEY, { count: count, lastDay: today });
      return { count: count, isNewDay: true };
    }
  };

  // ---------- measurement (the shipped beacon contract) ----------
  function measure(e, g) {
    try {
      fetch(API + "/hit", {
        method: "POST", body: JSON.stringify({ e: e, g: g || "" }),
        headers: { "Content-Type": "text/plain" }, credentials: "include",
        keepalive: true, mode: "cors"
      }).catch(function () {});
    } catch (err) {}
  }
  (function firstVisit() {
    if (!lsGet("wth-arcade-seen")) {
      measure("first_visit", "");
      lsSet("wth-arcade-seen", "1");
    }
  })();

  // ---------- Spray Credits (local cache + offline queue) ----------
  var CRED_KEY = "wth-shell-credits-v1";
  var credCache = jGet(CRED_KEY, { server: 0, queue: [] });
  var credListeners = [];
  function credSave() { jSet(CRED_KEY, credCache); }
  function credDisplay() {
    var d = credCache.server;
    for (var i = 0; i < credCache.queue.length; i++) {
      var q = credCache.queue[i];
      d += q.kind === "earn" ? q.amount : -q.amount;
    }
    return Math.max(0, d);
  }
  function credNotify() {
    var b = credDisplay();
    for (var i = 0; i < credListeners.length; i++) { try { credListeners[i](b); } catch (e) {} }
    renderChip();
  }
  var flushing = false;
  function credFlush() {
    if (flushing || !credCache.queue.length) return Promise.resolve(credDisplay());
    flushing = true;
    var sent = credCache.queue.slice();
    return api("/credits", { method: "POST", body: { events: sent } }).then(function (res) {
      flushing = false;
      var done = {};
      (res.results || []).forEach(function (r) { done[r.id] = r.status; });
      credCache.queue = credCache.queue.filter(function (q) { return !done[q.id]; });
      if (typeof res.balance === "number") credCache.server = res.balance;
      credSave(); credNotify();
      return credDisplay();
    }).catch(function () {
      flushing = false; // backend absent: queue persists, play on
      return credDisplay();
    });
  }
  var credits = {
    balance: function () { return credDisplay(); },
    earn: function (n, why) {
      n = Math.floor(n); if (!(n > 0)) return credDisplay();
      credCache.queue.push({ id: uid(), kind: "earn", amount: n, g: why && why.game || "", r: (why && why.reason || "award").slice(0, 40) });
      credSave(); credNotify(); credFlush();
      return credDisplay();
    },
    spend: function (n, why) {
      n = Math.floor(n); if (!(n > 0) || credDisplay() < n) return false;
      credCache.queue.push({ id: uid(), kind: "spend", amount: n, g: why && why.game || "", r: (why && why.reason || "spend").slice(0, 40) });
      credSave(); credNotify(); credFlush();
      return true;
    },
    sync: function () {
      return api("/credits").then(function (res) {
        if (typeof res.balance === "number") { credCache.server = res.balance; credSave(); }
        return credFlush();
      }).catch(function () { return credDisplay(); });
    },
    onChange: function (fn) { credListeners.push(fn); }
  };

  // ---------- HUD chip (streak + credits, if the page has a topbar) ----------
  var chipEl = null;
  function renderChip() {
    if (!chipEl) return;
    var s = streak.get();
    chipEl.textContent = "STREAK " + s.count + "  ·  SPRAY CREDITS " + credDisplay() +
      "  ·  MUSIC " + (music.muted() ? "OFF" : "ON");
  }
  function mountChip() {
    var bar = document.querySelector(".topbar");
    if (!bar || chipEl) return;
    if (!document.getElementById("wth-shell-chip-style")) {
      var st = document.createElement("style");
      st.id = "wth-shell-chip-style";
      st.textContent = ".wth-shell-chip{max-width:520px;margin:2px auto 0;padding:0 16px;text-align:right;font-size:12.5px;font-weight:700;letter-spacing:.04em;color:#ffd23e;cursor:pointer}";
      document.head.appendChild(st);
    }
    chipEl = document.createElement("div");
    chipEl.className = "wth-shell-chip";
    chipEl.title = "Music: press M or click here to mute/unmute";
    chipEl.addEventListener("click", function () { music.toggleMute(); renderChip(); });
    bar.parentNode.insertBefore(chipEl, bar.nextSibling);
    renderChip();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountChip);
  else mountChip();

  // ---------- game-over share bar (v2) ----------
  // One shell-mounted bar, the HUD-chip pattern: it appears over
  // the game's over-surface when a run ends and hides when a new
  // run starts. The share itself is two lines of platform API —
  // navigator.share where the device offers it, clipboard copy
  // everywhere else — and it can never throw into the game.
  var shareBar = null, shareBtn = null;
  function shareText(slug, score) {
    return "I scored " + Math.floor(score) + " on " + (TITLES[slug] || slug) + " — beat that:";
  }
  function shareUrl(slug) { return "https://www.wethehumans.cool/arcade/" + slug + "/"; }
  function shareScore(slug, score) {
    var text = shareText(slug, score), url = shareUrl(slug);
    function copied() {
      if (!shareBtn) return;
      var old = shareBtn.textContent;
      shareBtn.textContent = "LINK COPIED";
      setTimeout(function () { if (shareBtn) shareBtn.textContent = old; }, 2000);
    }
    function copyFallback() {
      var payload = text + " " + url;
      function legacy() {
        try {
          var ta = document.createElement("textarea");
          ta.value = payload;
          ta.style.position = "fixed"; ta.style.opacity = "0";
          document.body.appendChild(ta); ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
          copied();
        } catch (e) {}
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(payload).then(copied, legacy);
      } else legacy();
    }
    try {
      if (navigator.share) {
        navigator.share({ title: (TITLES[slug] || "We The Humans Arcade"), text: text, url: url })
          .catch(function (e) { if (!e || e.name !== "AbortError") copyFallback(); });
        return;
      }
    } catch (e) {}
    copyFallback();
  }
  function mountShareBar() {
    if (shareBar) return shareBar;
    if (!document.getElementById("wth-shell-share-style")) {
      var st = document.createElement("style");
      st.id = "wth-shell-share-style";
      st.textContent = ".wth-shell-share{max-width:520px;margin:10px auto 0;padding:0 16px;text-align:center;display:none}"
        + ".wth-shell-share.on{display:block}"
        + ".wth-shell-share button{background:#39ff14;color:#061206;font:inherit;font-weight:800;font-size:16px;letter-spacing:.03em;border:0;border-radius:8px;padding:12px 26px;cursor:pointer;width:100%}"
        + ".wth-shell-share button:active{transform:translateY(1px)}";
      document.head.appendChild(st);
    }
    shareBar = document.createElement("div");
    shareBar.className = "wth-shell-share";
    shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.textContent = "SHARE YOUR SCORE";
    shareBar.appendChild(shareBtn);
    var stage = document.querySelector(".stage");
    var bar = document.querySelector(".topbar");
    if (stage && stage.parentNode) stage.parentNode.insertBefore(shareBar, stage);
    else if (bar && bar.parentNode) bar.parentNode.insertBefore(shareBar, bar.nextSibling);
    else if (document.body) document.body.insertBefore(shareBar, document.body.firstChild);
    return shareBar;
  }
  function showShare(slug, score) {
    try {
      mountShareBar();
      shareBtn.onclick = function () { shareScore(slug, score); };
      shareBar.classList.add("on");
    } catch (e) {}
  }
  function hideShare() { if (shareBar) shareBar.classList.remove("on"); }

  // ---------- per-game handle (the council lifecycle) ----------
  function createGame(cfg) {
    var slug = cfg.slug;
    var playBed = (cfg.music && cfg.music.play) || PLAY_BEDS[slug] || "menu";
    music.play("menu"); // menu bed is the resting state (starts at first gesture)
    var state = "idle";
    var runStart = 0, inputs = [], seedInfo = null;
    var ended = false, lastScore = 0, streakTouched = null;
    var runRng = Math.random; // replaced by the seeded RNG at start()

    // Canonical daily seed: the server's word wins; the local
    // date hash is the offline fallback (same derivation shape).
    var seedReady = api("/seed?g=" + encodeURIComponent(slug)).then(function (res) {
      if (res && res.seed) { seedInfo = { day: res.day, seed: String(res.seed) }; return seedInfo; }
      throw new Error("no seed");
    }).catch(function () {
      var day = localDay();
      seedInfo = { day: day, seed: String(hashStr(day + ":" + slug)) };
      return seedInfo;
    });
    // The one derivation every run + every ghost replay shares.
    function rngFor(seed) { return mulberry32(hashStr(String(seed) + ":" + slug)); }

    // Yesterday's top-3 ghost pool for this game (null = none /
    // backend absent — the game then offers no ghost, by design).
    var ghostReady = api("/ghost?g=" + encodeURIComponent(slug)).then(function (res) {
      if (res && res.ghosts && res.ghosts.length) return res;
      return null;
    }).catch(function () { return null; });

    function onVis() {
      if (document.hidden && state === "playing") H.pause();
      else if (!document.hidden && state === "paused") H.resume();
    }
    document.addEventListener("visibilitychange", onVis);

    var H = {
      slug: slug,
      get state() { return state; },
      seed: seedReady,       // Promise<{day, seed}>
      ghost: ghostReady,     // Promise<{day, ghosts} | null>
      credits: credits,
      sound: sound,
      best: {
        get: function () { return best.get(slug); },
        set: function (v) { best.set(slug, v); }
      },
      rng: function () { return runRng; },
      rngFor: rngFor, // rebuild any run's RNG from its stored seed
      start: function () {
        if (state === "playing") return;
        hideShare();
        state = "playing"; ended = false; lastScore = 0;
        runStart = performance.now(); inputs = [];
        streakTouched = streak.touch();
        renderChip();
        music.play(playBed);
        measure("play_start", slug);
        // Arm the run's seeded RNG. If the seed hasn't landed
        // yet, the run starts on Math.random and adopts the
        // seeded RNG the moment it arrives ONLY if no random
        // draws have been consumed — simplest honest rule: if
        // the seed is late, this run stays unseeded and its
        // ghost submit says so by carrying the fallback seed.
        if (seedInfo) runRng = rngFor(seedInfo.seed);
        else {
          runRng = Math.random;
          seedReady.then(function (s) {
            if (state === "playing" && !inputs.length) runRng = rngFor(s.seed);
          });
        }
      },
      pause: function () {
        if (state !== "playing") return;
        state = "paused";
        if (cfg.onPause) { try { cfg.onPause(); } catch (e) {} }
      },
      resume: function () {
        if (state !== "paused") return;
        state = "playing";
        if (cfg.onResume) { try { cfg.onResume(); } catch (e) {} }
      },
      reset: function () {
        hideShare();
        state = "idle"; ended = false; lastScore = 0; inputs = [];
        music.play("menu");
      },
      report: function (score) { lastScore = score; },
      input: function (code, arg) {
        if (state !== "playing" || inputs.length >= 300) return;
        var row = [Math.round(performance.now() - runStart), String(code)];
        if (arg != null) row.push(arg);
        inputs.push(row);
      },
      end: function (score) {
        if (ended) return { earned: 0, balance: credDisplay(), streak: streak.get().count };
        ended = true; state = "over"; lastScore = score;
        music.play("menu");
        measure("play_end", slug);
        // Spray Credits award (+ the new-streak-day bonus once,
        // on the day's first finished run).
        var awardFn = AWARDS[slug];
        var earned = awardFn ? awardFn(score) : 0;
        if (streakTouched && streakTouched.isNewDay) earned += STREAK_BONUS;
        if (earned > 0) credits.earn(earned, { game: slug, reason: "run" });
        // Ghost-pool submit: score + the day's seed + the tiny
        // input log. Fire-and-forget; absent backend = no-op.
        var payload = { g: slug, score: Math.floor(score), replay: inputs };
        if (seedInfo) payload.seed = seedInfo.seed;
        api("/run", { method: "POST", body: payload, keepalive: true }).catch(function () {});
        renderChip();
        showShare(slug, score);
        return { earned: earned, balance: credDisplay(), streak: streak.get().count };
      },
      cleanup: function () { document.removeEventListener("visibilitychange", onVis); }
    };
    return H;
  }

  // Opportunistic credits sync on load (adopts the server balance
  // when the backend answers; silent when it doesn't).
  credits.sync();

  window.WTHShell = {
    version: VERSION,
    sound: sound,
    music: music,
    best: best,
    streak: streak,
    credits: credits,
    measure: measure,
    share: shareScore,
    createGame: createGame,
    _hash: hashStr
  };
})();
