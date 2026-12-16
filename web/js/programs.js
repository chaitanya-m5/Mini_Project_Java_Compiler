/* programs.js - program selection panel + parallel execution view */
(function () {
  'use strict';
  var JC = window.JC, h = JC.h;
  var MAX = 4;
  var filt = { q: '', group: 'all' }, searchEl = null;
  var GROUP_NAMES = { demo: 'Demo', samples: 'Samples', debug_samples: 'Debug (errors)' };

  function visible() {
    var q = filt.q.trim().toLowerCase();
    return JC.state.samples.filter(function (s) {
      if (filt.group !== 'all' && s.group !== filt.group) return false;
      return !q || (s.name + ' ' + s.title + ' ' + s.description).toLowerCase().indexOf(q) !== -1;
    });
  }

  JC.renderPrograms = function () {
    var host = JC.$('#programPanel'), S = JC.state, keepScroll = host.querySelector('.prog-list');
    var scroll = keepScroll ? keepScroll.scrollTop : 0, hadFocus = document.activeElement && document.activeElement.id === 'progSearch';
    var selStart = hadFocus ? searchEl.selectionStart : 0, selEnd = hadFocus ? searchEl.selectionEnd : 0;
    JC.clear(host);
    var panel = h('div', { class: 'card prog-panel' });
    var sels = S.selected, vis = visible(), full = sels.length >= MAX;

    panel.appendChild(h('div', { class: 'card-h' }, h('h2', { text: 'Programs' }), h('span', { class: 'faint small', text: S.samples.length + ' available' })));

    var search = searchEl || (searchEl = h('input', { class: 'input', id: 'progSearch', type: 'search', placeholder: 'Search programs\u2026', 'aria-label': 'Search programs',
      oninput: function () { filt.q = searchEl.value; JC.renderPrograms(); } }));
    if (search.value !== filt.q) search.value = filt.q;
    var chips = h('div', { class: 'prog-filters' });
    [['all', 'All']].concat(Object.keys(GROUP_NAMES).map(function (g) { return [g, GROUP_NAMES[g]]; })).forEach(function (g) {
      if (g[0] !== 'all' && !S.samples.some(function (s) { return s.group === g[0]; })) return;
      chips.appendChild(h('button', { class: 'chip', 'aria-pressed': String(filt.group === g[0]), text: g[1], onclick: function () { filt.group = g[0]; JC.renderPrograms(); } }));
    });

    var meter = h('div', { class: 'meter' });
    for (var i = 0; i < MAX; i++) meter.appendChild(h('i', { class: i < sels.length ? 'on' : '' }));
    var canSelectAll = vis.length > 0 && vis.length <= MAX && unionSize(sels, vis) <= MAX && vis.some(function (s) { return sels.indexOf(s.path) === -1; });
    var btns = h('div', { class: 'row tight' },
      canSelectAll ? h('button', { class: 'btn sm', text: 'Select all shown', onclick: function () { vis.forEach(function (s) { if (S.selected.indexOf(s.path) === -1) S.selected.push(s.path); }); JC.renderPrograms(); JC.renderParallelHeader && JC.renderParallelHeader(); } }) : null,
      h('button', { class: 'btn sm', disabled: !sels.length, text: 'Clear selection', onclick: function () { S.selected = []; JC.renderPrograms(); JC.renderParallelHeader && JC.renderParallelHeader(); } }));
    panel.appendChild(h('div', { class: 'prog-tools' }, search, chips,
      h('div', { class: 'prog-count' + (full ? ' full' : '') }, h('span', { text: sels.length + ' / ' + MAX + ' selected' }), meter, full ? h('span', { class: 'faint small', text: 'limit reached' }) : null), btns));

    var list = h('div', { class: 'prog-list', role: 'list' });
    if (!vis.length) list.appendChild(JC.emptyState(S.samples.length ? 'No matching programs' : 'No programs found', S.samples.length ? 'Try a different search or filter.' : 'The samples folders could not be read.', true));
    var lastGroup = null;
    vis.forEach(function (s) {
      if (s.group !== lastGroup) { lastGroup = s.group; list.appendChild(h('div', { class: 'prog-group-title', text: GROUP_NAMES[s.group] || s.group })); }
      var on = sels.indexOf(s.path) !== -1, locked = full && !on;
      var cb = h('input', { type: 'checkbox', checked: on, disabled: locked, 'aria-label': 'Select ' + s.name, title: locked ? 'Maximum of ' + MAX + ' programs can be selected' : '',
        onclick: function (e) { e.stopPropagation(); toggle(s.path, cb.checked); } });
      if (on) cb.checked = true;
      list.appendChild(h('div', { class: 'prog-item' + (on ? ' selected' : '') + (S.activePath === s.path ? ' active' : '') + (locked ? ' locked' : ''), role: 'listitem', title: locked ? 'Maximum of ' + MAX + ' programs can be selected' : s.name,
        onclick: function (e) { if (e.target === cb) return; JC.app.loadSample(s); } },
        cb,
        h('div', { class: 'grow' }, h('div', { class: 'name' }, s.name, S.activePath === s.path ? h('span', { class: 'tag', text: 'in editor' }) : null),
          h('div', { class: 'desc', text: [s.title, s.description].filter(Boolean).join(' \u2014 ') })),
        h('button', { class: 'btn sm ghost load', text: 'Load', 'aria-label': 'Load ' + s.name + ' into the editor', onclick: function (e) { e.stopPropagation(); JC.app.loadSample(s); } })));
    });
    panel.appendChild(list);

    var run = h('button', { class: 'btn primary', disabled: sels.length < 2 || S.busy || !S.backendUp, onclick: function () { JC.runParallel(); } }, JC.icon('play'), 'Run ' + (sels.length >= 2 ? sels.length + ' ' : '') + 'in parallel');
    panel.appendChild(h('div', { class: 'prog-foot' }, run,
      h('div', { class: 'hint', text: sels.length < 2 ? 'Tick 2\u2013' + MAX + ' programs to compile them at the same time.' : 'All selected programs compile concurrently on the existing backend.' })));
    host.appendChild(panel);
    var nl = host.querySelector('.prog-list'); if (nl) nl.scrollTop = scroll;
    if (hadFocus) { searchEl.focus(); try { searchEl.setSelectionRange(selStart, selEnd); } catch (e) { /* type=search may not allow */ } }
  };

  function unionSize(a, vis) { var set = {}; a.forEach(function (x) { set[x] = 1; }); vis.forEach(function (s) { set[s.path] = 1; }); return Object.keys(set).length; }

  function toggle(path, on) {
    var S = JC.state, i = S.selected.indexOf(path);
    if (on && i === -1) { if (S.selected.length >= MAX) { JC.toast('You can select at most ' + MAX + ' programs', 'err'); } else S.selected.push(path); }
    if (!on && i !== -1) S.selected.splice(i, 1);
    JC.renderPrograms(); if (JC.renderParallelHeader) JC.renderParallelHeader();
  }

  /* ==================== Parallel run ==================== */
  JC.runParallel = function () {
    var S = JC.state, files = S.selected.slice();
    if (files.length < 2 || S.busy) return;
    var pid = JC.uid(16), t0 = performance.now();
    S.busy = true; JC.app.beginRun();
    S.live = { kind: 'parallel', focus: files[0], programs: {} };
    files.forEach(function (f) { S.live.programs[f] = { current: null, reached: [], finished: false }; });
    S.parallelState = { running: true, files: files };
    JC.nav('parallel'); JC.renderParallel(); JC.renderPrograms();

    var stop = JC.api.trackProgress(pid, function (d) {
      if (!d.programs) return;
      Object.keys(d.programs).forEach(function (k) { if (S.live && S.live.programs[k]) S.live.programs[k] = d.programs[k]; });
      if (S.parallelState && S.parallelState.running) { updateLive(); }
    });
    JC.api.parallel({ files: files, progressId: pid }).then(function (batch) {
      stop();
      var entries = batch.results.map(function (r) { return { key: r.path, name: r.name, path: r.path, result: r, label: r.name }; });
      S.parallelState = { running: false, files: files, batch: { durationMs: batch.durationMs, count: batch.count, workers: batch.workers, clientMs: Math.round(performance.now() - t0) } };
      JC.app.finishRun(entries, { kind: 'parallel', batch: S.parallelState.batch });
    }, function (err) {
      stop(); S.parallelState = { running: false, files: files, error: err.message };
      JC.app.failRun(err);
    });
  };

  function updateLive() {
    var S = JC.state;
    (S.parallelState.files || []).forEach(function (f) {
      var el = JC.$('[data-live="' + CSS.escape(f) + '"]'); if (!el) return;
      var p = S.live && S.live.programs[f];
      el.textContent = !p ? 'Queued' : p.finished ? 'Finishing\u2026' : p.current ? 'Running: ' + JC.STAGE_LABELS[p.current] : p.reached.length ? 'Running\u2026' : 'Starting\u2026';
    });
  }

  /* ==================== Parallel view ==================== */
  JC.renderParallelHeader = function () { if (JC.state.view === 'parallel' && !(JC.state.parallelState && JC.state.parallelState.running)) JC.renderParallel(); };

  function stat(k, v, s, cls) { return h('div', { class: 'stat ' + (cls || '') }, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: v }), s ? h('div', { class: 's', text: s }) : null); }

  JC.renderParallel = function () {
    var host = JC.$('#view-parallel'), S = JC.state, P = S.parallelState;
    JC.clear(host);
    host.appendChild(h('div', { class: 'page-head' }, h('h2', { text: 'Parallel compilation' }),
      h('p', { text: 'Select 2\u2013' + MAX + ' programs in the left panel and run them concurrently through the existing backend.' })));

    var running = P && P.running;
    var latest = S.entries.length && S.lastRun && S.lastRun.kind === 'parallel';

    if (running) {
      var grid = h('div', { class: 'p-grid' });
      P.files.forEach(function (f) {
        var sm = S.samples.filter(function (s) { return s.path === f; })[0];
        grid.appendChild(h('article', { class: 'card p-card pending' }, h('div', { class: 'card-h' }, h('h3', { text: sm ? sm.name : f }), h('span', { class: 'badge info', text: 'RUNNING' })),
          h('div', { class: 'card-b' }, h('div', { class: 'p-live' }, h('div', { class: 'row' }, h('div', { class: 'spinner' }), h('b', { 'data-live': f, text: 'Starting\u2026' })),
            h('p', { class: 'faint small', text: 'Live stage reported by the compiler process.' })))));
      });
      host.appendChild(h('div', { class: 'stack' }, JC.runningBanner('Compiling ' + P.files.length + ' programs in parallel\u2026'), grid));
      updateLive(); return;
    }

    if (P && P.error) { host.appendChild(h('div', { class: 'banner err', style: 'margin:0 0 14px' }, h('div', { class: 'grow' }, h('b', { text: 'Parallel run failed. ' }), P.error))); }

    if (!latest) {
      var sels = S.selected;
      host.appendChild(h('div', { class: 'card' }, JC.emptyState('No parallel results yet',
        sels.length < 2 ? 'Tick between 2 and ' + MAX + ' programs in the left panel, then press "Run in parallel".' : sels.length + ' programs selected: ' + sels.map(function (x) { return x.split('/').pop(); }).join(', ') + '. Press "Run ' + sels.length + ' in parallel".')));
      return;
    }

    var results = S.entries, b = S.lastRun.batch || {};
    var pass = results.filter(function (e) { return e.result.status === 'PASS'; }).length, withDiag = results.filter(function (e) { return e.result.outcome === 'success_with_diagnostics'; }).length;
    var sum = results.reduce(function (a, e) { return a + (e.result.durationMs || 0); }, 0);
    host.appendChild(h('div', { class: 'stack' },
      h('div', { class: 'p-summary' },
        stat('Programs', String(results.length), 'selected and run'),
        stat('Compiled OK', String(pass), withDiag ? withDiag + ' with diagnostics' : 'PASS', 'ok'),
        stat('Failed', String(results.length - pass), 'FAIL', results.length - pass ? 'err' : ''),
        stat('Total parallel time', JC.fmtMs(b.durationMs), 'wall clock, whole batch'),
        stat('Sum of individual', JC.fmtMs(sum), 'not the same as total')),
      h('div', { class: 'note' }, 'The total parallel time is the wall-clock time of the whole batch. Programs overlap, so it is not the sum of the individual times: ' +
        results.map(function (e) { return e.name + ' ' + JC.fmtMs(e.result.durationMs); }).join(' \u00b7 ') + '.'),
      (function () { var g = h('div', { class: 'p-grid' }); results.forEach(function (e) { g.appendChild(resultCard(e)); }); return g; })()));
  };

  function timeBox(k, v, na) { return h('div', null, h('div', { class: 'k', text: k }), h('div', { class: 'v' + (v === JC.NA ? ' na' : ''), text: v })); }

  function resultCard(entry) {
    var r = entry.result, st = JC.entryStatus(entry), t = r.timings || {}, cnt = JC.diagCounts(r);
    var cls = r.status === 'PASS' ? (r.outcome === 'success_with_diagnostics' ? 'warn' : 'pass') : 'fail';
    var card = h('article', { class: 'card p-card ' + cls });
    card.appendChild(h('div', { class: 'card-h' }, h('h3', { text: entry.name }), h('span', { class: 'badge ' + (r.status === 'PASS' ? (cls === 'warn' ? 'warn' : 'ok') : 'err'), text: r.status === 'PASS' ? (cls === 'warn' ? 'PASS \u2022 diagnostics' : 'PASS') : 'FAIL' })));
    var b = h('div', { class: 'card-b' });
    b.appendChild(h('div', { class: 'row tight', style: 'margin-bottom:10px' }, JC.renderStageStrip(entry)));
    b.appendChild(h('div', { class: 'p-times' }, timeBox('Compile', t.available ? JC.fmtUs(t.compileUs) : JC.NA), timeBox('Execution', t.available ? JC.fmtUs(t.executionUs) : JC.NA), timeBox('Wall time', JC.fmtMs(r.durationMs))));

    var out = (r.runtimeOutput || '').trim();
    var lbl = h('div', { class: 'group-h', text: 'Program output' });
    b.appendChild(lbl);
    b.appendChild(h('pre', { class: 'outbox' + (out ? '' : ' empty-out') + (r.outcome === 'failed' && /Exception/.test(out) ? ' err' : ''), text: out || (r.outcome === 'failed' ? '(no output: the program did not run to completion)' : '(no output)') }));

    if (cnt.errors || cnt.warnings) {
      b.appendChild(h('div', { class: 'group-h', style: 'margin-top:12px', text: 'Errors \u00b7 ' + cnt.errors + (cnt.warnings ? ' \u00b7 ' + cnt.warnings + ' warnings' : '') }));
      b.appendChild(h('div', { class: 'card', style: 'box-shadow:none' }, JC.renderCompactDiags(entry, function (d) { JC.setFocus(entry.key, true); JC.app.goToDiag(entry, d); }, null)));
    }

    var sub = h('div', { class: 'p-sub' }), art = h('div', { class: 'accordion' });
    var wrap = h('section', { class: 'acc' }), built = false;
    wrap.appendChild(h('div', { class: 'acc-h', onclick: function () {
      wrap.classList.toggle('open');
      if (wrap.classList.contains('open') && !built) { built = true; JC.ARTIFACTS.forEach(function (d) { if (d.id !== 'diagnostics') art.appendChild(JC.artifactPanel(d, entry)); }); }
    } }, h('span', { class: 'chev', html: JC.icons.chev }), h('h3', { text: 'Compiler artifacts' }), h('span', { class: 'spacer' }), h('span', { class: 'faint small', text: 'tokens, AST, TAC, bytecode\u2026' })));
    wrap.appendChild(h('div', { class: 'acc-b', style: 'padding:10px' }, art));
    sub.appendChild(wrap);
    sub.appendChild(h('div', { class: 'row tight' },
      h('button', { class: 'btn sm', text: 'Pipeline', onclick: function () { JC.setFocus(entry.key, true); JC.nav('pipeline'); } }),
      h('button', { class: 'btn sm', text: 'Inspector', onclick: function () { JC.setFocus(entry.key, true); JC.nav('output'); } }),
      h('button', { class: 'btn sm', text: 'Debugger', onclick: function () { JC.setFocus(entry.key, true); JC.nav('debugger'); } }),
      h('button', { class: 'btn sm', text: 'Open in editor', onclick: function () { JC.app.openEntryInEditor(entry); } }),
      h('button', { class: 'btn sm ghost', text: 'Download', onclick: function () { JC.downloadArtifacts(r); } })));
    b.appendChild(sub); card.appendChild(b);
    return card;
  }
})();
