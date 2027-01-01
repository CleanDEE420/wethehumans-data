/* ============================================================
   WE THE HUMANS ARCADE — LEADERBOARD MODULE v1
   Arcade round 2, part B (founder's order Dec 31, 2026 17:18 CT:
   "a leader board system"). Companion to shell-v1.js — a
   SEPARATE shelf module on purpose: the shell stays untouched,
   this file is fetched + injected by the bootstrap right after
   the shell (see shell/leaderboard-bootstrap-snippet.html for
   the exact merge point), and it wraps WTHShell.createGame so
   every game's end() grows a board panel with ZERO game edits.

   What it does:
     - After a run ends: YOUR SCORE, your board position
       ("#3 of 12 today"), the top-5 board, a Daily | All-time
       toggle, and your display tag with a change-tag flow.
     - Classic arcade INITIALS entry (v1.1.0, founder's order
       Dec 31, 2026 18:26 CT: "input your name like a classic
       arcade style"): 3 slots cycling A-Z then 0-9 — up/down
       buttons, tap a slot to select it and cycle it, keyboard
       arrows + type-to-jump, blinking active slot, ENTER posts
       the 3 chars through the SAME /handle path as the tag
       editor (server validation + profanity filter unchanged),
       SKIP keeps the current tag. Live mode only, like every
       other control here; the full-tag editor stays.
     - mount(el, slug): the same board as a standalone block —
       the arcade index uses it (see the index hook snippet).
     - Handles: anonymous. A player is the wth_pid cookie and
       nothing else; the tag is self-picked (server-validated,
       profanity-filtered) or the generated TAG-XXXXXX default
       the server derives. No accounts, no names, no sign-up.

   Backend (measurement/worker.js, provisioned with everything
   else by measurement/provision.py):
     GET  /board?g=<slug>&view=daily|all
     GET  /handle          POST /handle {handle}
     Scores reach the board ONLY through the shell's existing
     POST /run at run end — there is no other submit path.

   Degradation contract (same as credits/ghosts): while the
   backend is absent NOTHING here errors and NOTHING renders a
   dead control — the panel shows the score and a plain
   "leaderboard lights up soon" line, no buttons at all.
   ============================================================ */
(function () {
  "use strict";
  if (window.WTHBoard) return; // idempotent: one board module per page

  var VERSION = "1.1.0";
  var API = "https://hits.wethehumans.cool";
  var HANDLE_KEY = "wth-shell-handle-v1";

  // ---------- tiny storage helpers (never throw) ----------
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || "GET", credentials: "include", mode: "cors" };
    if (opts.body != null) {
      init.body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
      init.headers = { "Content-Type": "text/plain" };
    }
    return fetch(API + path, init).then(function (r) {
      if (!r.ok) {
        return r.json().catch(function () { return {}; }).then(function (b) {
          var err = new Error("api " + r.status);
          err.body = b;
          throw err;
        });
      }
      return r.json().catch(function () { return {}; });
    });
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  // ---------- backend calls (null = backend absent, by design) ----------
  function fetchBoard(slug, view) {
    return api("/board?g=" + encodeURIComponent(slug) + "&view=" + (view === "all" ? "all" : "daily"))
      .then(function (b) { return b && Array.isArray(b.entries) ? b : null; })
      .catch(function () { return null; });
  }
  function fetchHandle() {
    return api("/handle").then(function (b) { return b && b.handle ? String(b.handle) : null; })
      .catch(function () { return null; });
  }
  function postHandle(h) {
    return api("/handle", { method: "POST", body: { handle: h } }).then(
      function (b) { return { ok: !!(b && b.ok), handle: b && b.handle, error: b && b.error }; },
      function (err) { return { ok: false, error: (err.body && err.body.error) || "could not save the tag" }; }
    );
  }

  // ---------- styles (injected once) ----------
  var CSS = [
    ".wth-board-panel{max-width:520px;margin:10px auto 0;padding:10px 14px;border:1px solid #3a3f4a;border-radius:10px;background:#14161c;color:#e8eaf0;font-size:14px;line-height:1.45}",
    ".wth-board-panel .wb-score{font-size:17px;font-weight:800;letter-spacing:.02em;color:#ffd23e}",
    ".wth-board-panel .wb-pos{margin-top:2px;font-weight:700}",
    ".wth-board-panel .wb-note{margin-top:2px;color:#9aa3b2}",
    ".wth-board-panel table{width:100%;border-collapse:collapse;margin-top:8px}",
    ".wth-board-panel td{padding:2px 4px;border-top:1px solid #262a33}",
    ".wth-board-panel td.r{text-align:right;font-variant-numeric:tabular-nums}",
    ".wth-board-panel tr.you td{color:#ffd23e;font-weight:700}",
    ".wth-board-panel .wb-controls{margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}",
    ".wth-board-panel button{background:#23262f;color:#e8eaf0;border:1px solid #3a3f4a;border-radius:6px;padding:4px 10px;font-size:13px;font-weight:700;cursor:pointer}",
    ".wth-board-panel button.on{background:#ffd23e;color:#14161c;border-color:#ffd23e}",
    ".wth-board-panel .wb-tag{margin-top:8px;color:#9aa3b2;font-size:13px}",
    ".wth-board-panel .wb-tag b{color:#e8eaf0}",
    ".wth-board-panel input.wb-input{background:#0e1013;color:#e8eaf0;border:1px solid #3a3f4a;border-radius:6px;padding:4px 8px;font-size:13px;width:150px}",
    ".wth-board-panel .wb-err{color:#ff7a7a;font-size:13px;margin-top:4px}",
    ".wth-board-panel .wb-ini{margin-top:8px;display:flex;gap:10px;align-items:center}",
    ".wth-board-panel .wb-ini-slot{display:flex;flex-direction:column;align-items:center;gap:2px}",
    ".wth-board-panel .wb-ini-slot button{padding:0 9px;font-size:11px;line-height:1.7}",
    ".wth-board-panel .wb-ini-ch{width:36px;height:44px;display:flex;align-items:center;justify-content:center;font-size:25px;font-weight:800;background:#0e1013;border:1px solid #3a3f4a;border-radius:6px;color:#e8eaf0;cursor:pointer;user-select:none;-webkit-user-select:none}",
    ".wth-board-panel .wb-ini-ch.on{border-color:#ffd23e;color:#ffd23e;animation:wth-ini-blink 1.05s steps(2,start) infinite}",
    "@keyframes wth-ini-blink{50%{border-color:#3a3f4a;color:#8a93a5}}",
    ".wth-board-panel .wb-ini-actions{display:flex;flex-direction:column;gap:6px;margin-left:2px}",
    ".wth-board-block{margin-top:8px}"
  ].join("\n");
  function injectStyle() {
    if (document.getElementById("wth-board-style")) return;
    var st = document.createElement("style");
    st.id = "wth-board-style";
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function rowsHTML(board, limit) {
    var out = "<table>";
    board.entries.slice(0, limit || 5).forEach(function (e) {
      out += "<tr" + (e.you ? " class=\"you\"" : "") + "><td>#" + e.rank + "</td><td>" +
        esc(e.handle) + "</td><td class=\"r\">" + e.score + "</td></tr>";
    });
    return out + "</table>";
  }

  // ---------- game-over panel (one per game page) ----------
  function makePanel() {
    injectStyle();
    var el = document.createElement("div");
    el.className = "wth-board-panel";
    el.style.display = "none";
    var anchor = document.querySelector(".wth-shell-chip") || document.querySelector(".topbar");
    try {
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor.nextSibling);
      else document.body.appendChild(el);
    } catch (e) {
      try { document.body.appendChild(el); } catch (e2) {}
    }
    return el;
  }

  // Panel state per attached game handle.
  function attachToHandle(H) {
    if (!H || H.__boardAttached) return;
    H.__boardAttached = true;
    var slug = H.slug;
    var panel = null;
    var view = "daily";
    var lastScore = 0;
    var editingTag = false;
    var tagError = "";
    var lastHandle = "";
    // Classic initials entry state (live mode only).
    var iniOpen = false;
    var iniChars = ["A", "A", "A"];
    var iniActive = 0;
    var INI_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    function iniPrefill(handle) {
      var src = String(handle || "").toUpperCase();
      var out = [];
      for (var i = 0; i < 3; i++) {
        var c = src.charAt(i);
        out.push(c && INI_CHARS.indexOf(c) >= 0 ? c : "A");
      }
      return out;
    }
    function cycleIni(slot, dir) {
      var idx = INI_CHARS.indexOf(iniChars[slot]);
      iniChars[slot] = INI_CHARS.charAt((idx + dir + INI_CHARS.length) % INI_CHARS.length);
    }
    function iniHTML() {
      var html = "<div class=\"wb-ini\" role=\"group\" aria-label=\"Enter your initials\">";
      for (var i = 0; i < 3; i++) {
        html += "<div class=\"wb-ini-slot\">" +
          "<button type=\"button\" data-act=\"ini-up\" data-slot=\"" + i + "\" aria-label=\"letter up\">▲</button>" +
          "<div class=\"wb-ini-ch" + (i === iniActive ? " on" : "") + "\" data-act=\"ini-slot\" data-slot=\"" + i + "\">" + iniChars[i] + "</div>" +
          "<button type=\"button\" data-act=\"ini-down\" data-slot=\"" + i + "\" aria-label=\"letter down\">▼</button></div>";
      }
      html += "<div class=\"wb-ini-actions\">" +
        "<button type=\"button\" data-act=\"ini-enter\">ENTER</button>" +
        "<button type=\"button\" data-act=\"ini-skip\">Skip</button></div></div>";
      if (tagError) html += "<div class=\"wb-err\">" + esc(tagError) + "</div>";
      return html;
    }

    function render(html) {
      if (!panel) panel = makePanel();
      panel.style.display = "";
      panel.innerHTML = html;
    }
    function headHTML(score) {
      return "<div class=\"wb-score\">YOUR SCORE " + score + "</div>";
    }
    function renderDegraded(score) {
      render(headHTML(score) +
        "<div class=\"wb-note\">The leaderboard lights up soon — your best score is saved on this device.</div>");
    }
    function renderLive(board, score) {
      if (board.handle) lastHandle = board.handle;
      var html = headHTML(score);
      if (board.you) {
        html += "<div class=\"wb-pos\">#" + board.you.rank + " of " + board.total +
          (board.view === "daily" ? " today" : " all-time") + "</div>";
      } else {
        html += "<div class=\"wb-pos\">Not on the " + (board.view === "daily" ? "daily" : "all-time") +
          " board yet — this run did not place.</div>";
      }
      if (board.entries.length) html += rowsHTML(board, 5);
      else html += "<div class=\"wb-note\">No scores on this board yet — yours could be the first.</div>";
      html += "<div class=\"wb-controls\">" +
        "<button type=\"button\" data-act=\"daily\"" + (board.view === "daily" ? " class=\"on\"" : "") + ">Today</button>" +
        "<button type=\"button\" data-act=\"all\"" + (board.view === "all" ? " class=\"on\"" : "") + ">All-time</button></div>";
      if (editingTag) {
        html += "<div class=\"wb-tag\">Your tag: <input class=\"wb-input\" maxlength=\"16\" value=\"" +
          esc(lsGet(HANDLE_KEY) || board.handle || "") + "\"> " +
          "<button type=\"button\" data-act=\"tag-save\">Save tag</button> " +
          "<button type=\"button\" data-act=\"tag-cancel\">Cancel</button></div>";
        if (tagError) html += "<div class=\"wb-err\">" + esc(tagError) + "</div>";
      } else {
        html += "<div class=\"wb-tag\">Your tag: <b>" + esc(board.handle || "") + "</b> " +
          "<button type=\"button\" data-act=\"tag-change\">Change tag</button> " +
          "<button type=\"button\" data-act=\"ini-open\">Enter initials</button></div>";
      }
      if (iniOpen) html += iniHTML();
      render(html);
    }
    function loadBoard(score, attempt) {
      fetchBoard(slug, view).then(function (board) {
        if (!board) { renderDegraded(score); return; }
        // The shell's /run submit is fire-and-forget; if this
        // run has not landed in the board yet, wait once and
        // re-read before showing a stale position. (The /board
        // response's you-object carries the best as `score`.)
        var stale = board.you && board.you.score < score;
        var missing = !board.you && score > 0;
        if ((stale || missing) && attempt < 1) {
          setTimeout(function () { loadBoard(score, attempt + 1); }, 1600);
          return;
        }
        renderLive(board, score);
      });
    }
    function onGameOver(score) {
      lastScore = score;
      editingTag = false; tagError = "";
      iniOpen = false;
      render(headHTML(score) + "<div class=\"wb-note\">Checking the board…</div>");
      setTimeout(function () { loadBoard(score, 0); }, 650);
    }
    function refreshLive() {
      fetchBoard(slug, view).then(function (b) { if (b) renderLive(b, lastScore); });
    }
    function confirmIni() {
      postHandle(iniChars.join("")).then(function (res) {
        if (res.ok) {
          lsSet(HANDLE_KEY, res.handle);
          iniOpen = false; tagError = "";
        } else {
          tagError = res.error || "could not save the tag";
        }
        refreshLive();
      });
    }
    function skipIni() {
      iniOpen = false; tagError = "";
      refreshLive();
    }
    // Delegated controls — bound once, live-mode buttons only
    // (degraded renders contain no buttons at all).
    document.addEventListener("click", function (e) {
      if (!panel || !e.target || !e.target.dataset) return;
      var act = e.target.dataset.act;
      if (!act) return;
      var node = e.target;
      var inside = false;
      while (node) { if (node === panel) { inside = true; break; } node = node.parentNode; }
      if (!inside) return;
      if (act === "daily" || act === "all") {
        view = act;
        render(headHTML(lastScore) + "<div class=\"wb-note\">Checking the board…</div>");
        loadBoard(lastScore, 1);
      } else if (act === "ini-open") {
        iniOpen = true; editingTag = false; tagError = "";
        iniChars = iniPrefill(lastHandle || lsGet(HANDLE_KEY) || "");
        iniActive = 0;
        refreshLive();
      } else if (act === "ini-up" || act === "ini-down" || act === "ini-slot") {
        var slot = parseInt(e.target.dataset.slot, 10);
        if (!(slot >= 0 && slot <= 2)) return;
        iniActive = slot;
        if (act === "ini-up") cycleIni(slot, 1);
        else if (act === "ini-down") cycleIni(slot, -1);
        else cycleIni(slot, 1); // tap on the slot itself: select + cycle
        refreshLive();
      } else if (act === "ini-enter") {
        confirmIni();
      } else if (act === "ini-skip") {
        skipIni();
      } else if (act === "tag-change") {
        editingTag = true; tagError = ""; iniOpen = false;
        fetchBoard(slug, view).then(function (b) { if (b) renderLive(b, lastScore); });
      } else if (act === "tag-cancel") {
        editingTag = false; tagError = "";
        fetchBoard(slug, view).then(function (b) { if (b) renderLive(b, lastScore); });
      } else if (act === "tag-save") {
        var input = panel.querySelector("input.wb-input");
        var val = input ? input.value : "";
        postHandle(val).then(function (res) {
          if (res.ok) {
            lsSet(HANDLE_KEY, res.handle);
            editingTag = false; tagError = "";
            fetchBoard(slug, view).then(function (b) { if (b) renderLive(b, lastScore); });
          } else {
            tagError = res.error || "could not save the tag";
            fetchBoard(slug, view).then(function (b) { if (b) renderLive(b, lastScore); });
          }
        });
      }
    });

    // Keyboard control for the initials entry — live only while
    // the entry is open (game-over state; the game is not taking
    // input then), and never while the player is typing in the
    // full-tag editor.
    document.addEventListener("keydown", function (e) {
      if (!iniOpen || !panel || panel.style.display === "none") return;
      var t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      var k = e.key;
      if (k === "ArrowUp") cycleIni(iniActive, 1);
      else if (k === "ArrowDown") cycleIni(iniActive, -1);
      else if (k === "ArrowLeft") iniActive = (iniActive + 2) % 3;
      else if (k === "ArrowRight") iniActive = (iniActive + 1) % 3;
      else if (k === "Enter") { if (e.preventDefault) e.preventDefault(); confirmIni(); return; }
      else if (k === "Escape") { skipIni(); return; }
      else if (k && k.length === 1 && /[a-z0-9]/i.test(k)) {
        iniChars[iniActive] = k.toUpperCase();
        iniActive = Math.min(2, iniActive + 1);
      } else return;
      if (e.preventDefault) e.preventDefault();
      refreshLive();
    });

    var origEnd = H.end;
    H.end = function (score) {
      var out = origEnd.apply(H, arguments);
      try { onGameOver(Math.floor(Number(score) || 0)); } catch (e) {}
      return out;
    };
    H.board = { refresh: function () { loadBoard(lastScore, 1); } };
  }

  // Wrap a shell (real or fallback): every handle it creates
  // grows the board panel. Called by the bootstrap snippet
  // right after injection, before any game boots.
  function wrapShell(SH) {
    if (!SH || SH.__boardWrapped || typeof SH.createGame !== "function") return;
    var orig = SH.createGame;
    SH.createGame = function (cfg) {
      var H = orig.apply(SH, arguments);
      try { attachToHandle(H); } catch (e) {}
      return H;
    };
    SH.__boardWrapped = true;
  }

  // ---------- standalone board block (arcade index) ----------
  function mount(el, slug) {
    if (!el) return;
    injectStyle();
    var view = "daily";
    function draw(board) {
      if (!board) {
        el.innerHTML = "<div class=\"wb-note\">The leaderboard lights up soon.</div>";
        return;
      }
      var html = "";
      if (board.entries.length) html += rowsHTML(board, 10);
      else html += "<div class=\"wb-note\">No scores yet — be the first.</div>";
      html += "<div class=\"wb-controls\">" +
        "<button type=\"button\" data-bview=\"daily\"" + (board.view === "daily" ? " class=\"on\"" : "") + ">Today</button>" +
        "<button type=\"button\" data-bview=\"all\"" + (board.view === "all" ? " class=\"on\"" : "") + ">All-time</button></div>";
      el.innerHTML = html;
    }
    function load() { fetchBoard(slug, view).then(draw); }
    el.addEventListener("click", function (e) {
      var v = e.target && e.target.dataset ? e.target.dataset.bview : null;
      if (v === "daily" || v === "all") { view = v; load(); }
    });
    if (!el.className) el.className = "wth-board-panel wth-board-block";
    load();
    return { refresh: load };
  }

  window.WTHBoard = {
    version: VERSION,
    fetchBoard: fetchBoard,
    fetchHandle: fetchHandle,
    setHandle: postHandle,
    mount: mount,
    _wrapShell: wrapShell,
    _attachToHandle: attachToHandle
  };
  // If the shell beat us here, wrap it now; the normal path is
  // the bootstrap snippet calling _wrapShell after injection.
  if (window.WTHShell) wrapShell(window.WTHShell);
})();
