/* app.js - application state, navigation, compile flow */
(function () {
  'use strict';
  var JC = window.JC, h = JC.h;

  var S = JC.state = {
    view: 'workspace', samples: [], selected: [], activePath: null, loadedText: '',
    entries: [], focusKey: null, lastRun: null, currentDiag: null,
    busy: false, backendUp: false, health: null, live: null, parallelState: null
  };
  var editor, opts = { run: true, verbose: false };

  var VIEWS = [
    ['workspace', 'Workspace', 'code'], ['parallel', 'Parallel', 'grid'], ['pipeline', 'Pipeline', 'flow'],
    ['output', 'Output', 'file'], ['debugger', 'Debugger', 'bug'], ['performance', 'Performance', 'chart'], ['history', 'History', 'clock']
  ];
  var RENDER = {
    workspace: function () { renderResultArea(); }, parallel: function () { JC.renderParallel(); }, pipeline: function () { JC.renderPipeline(); },
    output: function () { JC.renderInspector(); }, debugger: function () { JC.renderDebugger(); }, performance: function () { JC.renderPerformance(); }, history: function () { JC.renderHistory(); }
  };

  JC.focusEntry = function () {
    return S.entries.filter(function (e) { return e.key === S.focusKey; })[0] || S.entries[0] || null;
  };
  JC.setFocus = function (key, silent) {
    S.focusKey = key; S.currentDiag = null;
    if (!silent) JC.renderCurrent();
  };
  JC.renderCurrent = function () { if (RENDER[S.view]) RENDER[S.view](); };
  JC.nav = function (view) {
    S.view = view; document.body.dataset.view = view;
    JC.$$('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + view); });
    JC.$$('.nav-btn').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.view === view)); });
    JC.renderCurrent();
    if (view === 'workspace' || view === 'parallel') JC.renderPrograms();
    window.scrollTo(0, 0);
  };

  /* ---------------- banners ---------------- */
  function setBanner(id, kind, content, dismissible) {
    var host = JC.$('#banners'), old = JC.$('#bn-' + id);
    if (old) old.parentNode.removeChild(old);
    if (!content) return;
    var el = h('div', { class: 'banner ' + kind, id: 'bn-' + id, role: kind === 'err' ? 'alert' : 'status' }, h('div', { class: 'grow' }, content),
      dismissible ? h('button', { class: 'btn sm ghost', text: 'Dismiss', onclick: function () { el.parentNode.removeChild(el); } }) : null);
    host.appendChild(el);
  }

  function applyHealth(hd, err) {
    var pill = JC.$('#backendPill');
    if (!hd) {
      S.backendUp = false;
      pill.className = 'status-pill down'; pill.innerHTML = '<span class="dot"></span><span class="lbl">Backend offline</span>';
      setBanner('down', 'err', [h('b', { text: 'Cannot reach the compiler server. ' }), 'Start it with ', h('code', { text: 'web\\start_web.bat' }), ' (or ', h('code', { text: 'python web\\server.py' }), ') and keep that window open. ',
        h('button', { class: 'btn sm', style: 'margin-left:8px', text: 'Retry', onclick: checkHealth })]);
    } else {
      S.backendUp = true; S.health = hd;
      pill.className = 'status-pill up'; pill.innerHTML = '<span class="dot"></span><span class="lbl">Backend online</span>';
      setBanner('down', 'err', null);
      setBanner('nocompiler', 'err', hd.compilerFound ? null : [h('b', { text: 'Compiler executable not found. ' }), 'Run ', h('code', { text: 'build.bat' }), ' in the project folder to build ', h('code', { text: hd.compiler }), '.']);
      setBanner('nojava', 'warn', hd.java ? null : [h('b', { text: 'Java was not found on PATH. ' }), 'Bytecode generation uses the JDK (ASM backend + javap). Install JDK 17 or newer and restart the server.'], true);
      var caps = hd.capabilities || {};
      setBanner('oldbuild', 'info', hd.compilerFound && (!caps.stageTimings || !caps.columns) ? [h('b', { text: 'Older compiler build detected. ' }),
        'Stage timings and column numbers are shown as N/A. Run ', h('code', { text: 'build.bat' }), ' once to rebuild ', h('code', { text: hd.compiler }), ' with them.'] : null, true);
    }
    JC.renderPrograms();
  }
  function checkHealth() { return JC.api.health().then(applyHealth, function () { applyHealth(null); }); }

  /* ---------------- editor / sources ---------------- */
  function isDirty() { var v = editor.getValue(); return v.trim() !== '' && v !== S.loadedText; }

  function guardReplace(what) {
    if (!isDirty()) return Promise.resolve(true);
    return JC.confirm({ title: 'Replace editor contents?', message: 'You have edited the code in the editor. ' + what + ' will replace it and your changes will be lost.', confirmText: 'Replace', danger: true });
  }

  function setEditorText(text, loaded) {
    editor.setValue(text, true);
    if (loaded !== false) S.loadedText = text;
    updateEditorUi();
  }

  function markersForEditor() {
    var e = JC.focusEntry();
    if (!e || S.lastRun && S.lastRun.kind === 'parallel' && e.result.source !== editor.getValue()) { editor.clearMarkers(); return; }
    if (e.result.source === editor.getValue()) editor.setMarkers(JC.markersFor(e.result), false);
    else editor.setMarkers(JC.markersFor(e.result), true);
  }

  function updateEditorUi() {
    var e = JC.focusEntry(), v = editor.getValue();
    var has = e && e.result.source === v;
    var stale = e && !has && (editor.markers || []).length;
    editor.setStale(!!stale);
    var tb = JC.$('#editorToolbar'); JC.clear(tb);
    var located = e && has ? (e.result.diagnostics || []).filter(function (d) { return d.line; }) : [];
    var idx = -1; located.forEach(function (d, i) { if (d.id === S.currentDiag) idx = i; });
    tb.appendChild(h('div', { class: 'err-nav', role: 'group', 'aria-label': 'Error navigation' },
      h('button', { class: 'btn sm ghost icon', disabled: !located.length, 'aria-label': 'Previous error', 'data-tip': 'Previous error', onclick: function () { JC.stepDiag(-1, e); } }, JC.icon('up')),
      h('span', { class: 'pos' + (located.length ? ' has' : ''), text: located.length ? (idx === -1 ? '\u2013' : idx + 1) + ' / ' + located.length : 'no errors' }),
      h('button', { class: 'btn sm ghost icon', disabled: !located.length, 'aria-label': 'Next error', 'data-tip': 'Next error', onclick: function () { JC.stepDiag(1, e); } }, JC.icon('down'))));
    if (stale) tb.appendChild(h('span', { class: 'stale-note', text: 'Code changed since the last compile \u2014 highlights show the compiled version. Recompile to refresh.' }));
    tb.appendChild(h('span', { class: 'spacer' }));
    tb.appendChild(h('span', { class: 'faint small', text: v.split('\n').length + ' lines \u00b7 ' + v.length + ' chars' }));
    tb.appendChild(h('button', { class: 'btn sm', onclick: function () { JC.copy(editor.getValue(), 'Source code'); } }, JC.icon('copy'), 'Copy code'));
    var ent = JC.$('#activeName'); ent.textContent = S.activePath ? '\u2014 ' + S.activePath.split('/').pop() : '';
    renderControls();
  }

  /* ---------------- compile controls ---------------- */
  function renderControls() {
    var c = JC.$('#compileControls'); JC.clear(c);
    var btn = h('button', { class: 'btn primary' + (S.busy ? ' busy' : ''), disabled: S.busy || !S.backendUp, onclick: compileSingle }, JC.icon('play'), opts.run ? 'Compile & Run' : 'Compile');
    btn.title = 'Ctrl+Enter';
    var run = h('input', { type: 'checkbox', onchange: function () { opts.run = run.checked; renderControls(); } }); run.checked = opts.run;
    var verb = h('input', { type: 'checkbox', onchange: function () { opts.verbose = verb.checked; } }); verb.checked = opts.verbose;
    var e = JC.focusEntry();
    c.appendChild(btn);
    c.appendChild(h('label', { class: 'check' }, run, 'Run on Mini JVM', JC.help('jvm')));
    c.appendChild(h('label', { class: 'check' }, verb, 'Verbose trace', h('span', { class: 'help', tabindex: '0', 'data-tip': 'Prints the full Mini JVM execution trace to the compiler log. Slower; affects execution timings.', text: '?' })));
    c.appendChild(h('span', { class: 'spacer' }));
    c.appendChild(h('button', { class: 'btn', disabled: !e || S.busy, onclick: function () { JC.downloadArtifacts(e.result); } }, JC.icon('dl'), 'Download artifacts'));
  }

  function compileSingle() {
    if (S.busy) return;
    var code = editor.getValue();
    if (!code.trim()) { JC.toast('The editor is empty', 'err'); return; }
    var pid = JC.uid(16);
    S.busy = true; JC.app.beginRun();
    S.live = { kind: 'single', focus: 'editor', programs: { editor: { current: null, reached: [], finished: false } } };
    renderResultArea(); renderControls(); JC.renderPrograms();
    var stop = JC.api.trackProgress(pid, function (d) {
      if (!d.programs) return;
      var k = Object.keys(d.programs)[0];
      if (k && S.live) { S.live.programs.editor = d.programs[k]; if (S.view === 'workspace') renderResultArea(); if (S.view === 'pipeline') JC.renderPipeline(); }
    });
    JC.api.compile({ code: code, run: opts.run, verbose: opts.verbose, progressId: pid }).then(function (r) {
      stop();
      var entry = { key: 'editor', name: r.sourceName || (r.className + '.java'), result: r };
      JC.app.finishRun([entry], { kind: 'single' });
    }, function (err) { stop(); JC.app.failRun(err); });
  }

  /* ---------------- result area (Workspace) ---------------- */
  function renderResultArea() {
    var host = JC.$('#resultArea'); JC.clear(host);
    if (S.busy && S.live && S.live.kind === 'single') {
      var p = S.live.programs.editor;
      host.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-b stack' },
        JC.runningBanner(p && p.current ? 'Running: ' + JC.STAGE_LABELS[p.current] : 'Compiling\u2026'), JC.renderStageStrip(null, p))));
      return;
    }
    var e = JC.focusEntry();
    if (S.lastRun && S.lastRun.kind === 'parallel') {
      host.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-b row' }, h('span', { text: 'The latest run was a parallel batch of ' + S.entries.length + ' programs.' }), h('span', { class: 'spacer' }),
        h('button', { class: 'btn', text: 'View parallel results', onclick: function () { JC.nav('parallel'); } }))));
      return;
    }
    if (!e) { host.appendChild(h('div', { class: 'card' }, JC.emptyState('Ready to compile', 'Write or load a program, then press Compile & Run. Results, diagnostics and the pipeline status appear here.'))); return; }

    var r = e.result, cnt = JC.diagCounts(r), body = h('div', { class: 'card-b stack' });
    body.appendChild(JC.resultBanner(e));
    body.appendChild(JC.renderStageStrip(e));
    var out = (r.phases.output || '').trim();
    if (r.ran && r.outcome !== 'failed') body.appendChild(h('div', null, h('div', { class: 'group-h', text: 'Program output' }), h('pre', { class: 'outbox' + (out ? '' : ' empty-out'), text: out || '(no output)' })));
    if (r.outcome === 'failed' && out && /Exception/.test(out)) body.appendChild(h('div', null, h('div', { class: 'group-h', text: 'Program output' }), h('pre', { class: 'outbox err', text: out })));
    if (r.diagnostics.length) {
      body.appendChild(h('div', null, h('div', { class: 'group-h', text: 'Diagnostics \u00b7 ' + JC.plural(cnt.errors, 'error') + (cnt.warnings ? ' \u00b7 ' + JC.plural(cnt.warnings, 'warning') : '') }),
        h('div', { class: 'card', style: 'box-shadow:none' }, JC.renderCompactDiags(e, function (d) { JC.app.goToDiag(e, d); }, S.currentDiag))));
    }
    body.appendChild(h('div', { class: 'row tight' },
      h('button', { class: 'btn sm', text: 'Pipeline', onclick: function () { JC.nav('pipeline'); } }), h('button', { class: 'btn sm', text: 'Output inspector', onclick: function () { JC.nav('output'); } }),
      h('button', { class: 'btn sm', text: 'Debugger', onclick: function () { JC.nav('debugger'); } }), h('button', { class: 'btn sm', text: 'Performance', onclick: function () { JC.nav('performance'); } })));
    host.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', { text: 'Result' }), h('span', { class: 'faint small', text: JC.fmtTime(Date.now()).slice(11) })), body));
  }

  function updateNavBadge() {
    var n = 0; S.entries.forEach(function (e) { n += JC.diagCounts(e.result).errors; });
    var b = JC.$('.nav-btn[data-view="debugger"] .count'); if (!b) return;
    b.textContent = String(n); b.hidden = n === 0;
  }

  /* ---------------- run lifecycle ---------------- */
  JC.app = {
    beginRun: function () {
      S.entries = []; S.focusKey = null; S.currentDiag = null; S.lastRun = null;
      editor.clearMarkers(); updateNavBadge(); updateEditorUi();
    },
    finishRun: function (entries, meta) {
      S.busy = false; S.live = null; S.entries = entries; S.focusKey = entries[0].key; S.lastRun = meta; S.currentDiag = null;
      var batch = meta.kind === 'parallel' ? { id: JC.uid(6), durationMs: meta.batch && meta.batch.durationMs } : null;
      entries.forEach(function (e) { JC.history.add(e, batch); });
      if (meta.kind === 'single') {
        markersForEditor();
        var first = (entries[0].result.diagnostics || []).filter(function (d) { return d.line; })[0];
        if (first) { S.currentDiag = first.id; editor.setCurrent(first.id); editor.goToLine(first.line, first.column); }
      } else markersForEditor();
      updateNavBadge(); updateEditorUi(); JC.renderPrograms(); JC.renderCurrent();
    },
    failRun: function (err) {
      S.busy = false; S.live = null;
      if (err.network) applyHealth(null);
      else JC.toast(err.message, 'err');
      var host = JC.$('#resultArea');
      if (S.view === 'workspace') { JC.clear(host); host.appendChild(h('div', { class: 'banner err', style: 'margin:0' }, h('div', { class: 'grow' }, h('b', { text: 'Request failed. ' }), err.message))); }
      updateEditorUi(); JC.renderPrograms(); JC.renderCurrent();
    },

    loadSample: function (s) {
      guardReplace('Loading ' + s.name).then(function (ok) {
        if (!ok) return;
        JC.api.source(s.path).then(function (d) {
          S.activePath = s.path; setEditorText(d.code, true); editor.clearMarkers(); S.currentDiag = null;
          JC.renderPrograms(); JC.nav('workspace'); renderResultArea();
          JC.toast('Loaded ' + s.name);
        }, function (err) { JC.toast(err.message, 'err'); if (err.network) applyHealth(null); });
      });
    },

    openEntryInEditor: function (entry) {
      return guardReplace('Opening ' + entry.name).then(function (ok) {
        if (!ok) return false;
        S.activePath = entry.path || null; setEditorText(entry.result.source, true); S.focusKey = entry.key;
        editor.setMarkers(JC.markersFor(entry.result), false);
        JC.renderPrograms(); JC.nav('workspace'); renderResultArea(); return true;
      });
    },

    goToDiag: function (entry, d, fromNav) {
      function go() {
        S.currentDiag = d.id; S.focusKey = entry.key;
        if (d.line) { editor.setCurrent(d.id); editor.goToLine(d.line, d.column); }
        if (S.view !== 'workspace' && !fromNav) JC.nav('workspace');
        else { JC.renderCurrent(); }
        updateEditorUi();
        if (S.view === 'workspace') renderResultArea();
        if (fromNav && S.view === 'debugger') { var el = JC.$('[data-diag="' + d.id + '"]'); if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      }
      if (!d.line) { S.currentDiag = d.id; JC.toast(d.category === 'runtime' ? 'Runtime errors have no source line: the Mini JVM runs bytecode, which carries no source positions.' : 'The compiler did not report a source location for this diagnostic.'); JC.renderCurrent(); return; }
      if (entry.result.source === editor.getValue()) { markersForEditor(); go(); }
      else JC.app.openEntryInEditor(entry).then(function (ok) { if (ok) go(); });
    },

    applyFix: function (entry, fix) {
      function apply() {
        if (editor.replaceLine(fix.line, fix.newText)) { editor.goToLine(fix.line); updateEditorUi(); JC.nav('workspace'); JC.toast('Fix applied to the editor. Recompile to verify.'); }
      }
      if (entry.result.source === editor.getValue()) apply();
      else JC.app.openEntryInEditor(entry).then(function (ok) { if (ok) apply(); });
    },

    reopen: function (rec) {
      guardReplace('Reopening ' + rec.name).then(function (ok) {
        if (!ok) return;
        var entry = { key: rec.key || 'editor', name: rec.name, result: rec.result, recordId: rec.id, path: rec.key && rec.key !== 'editor' ? rec.key : null };
        S.entries = [entry]; S.focusKey = entry.key; S.lastRun = { kind: 'history' }; S.currentDiag = null;
        S.activePath = entry.path; setEditorText(rec.source || '', true); markersForEditor();
        updateNavBadge(); updateEditorUi(); JC.renderPrograms(); JC.nav('workspace'); JC.toast('Reopened ' + rec.name + ' from ' + JC.fmtTime(rec.ts).slice(11));
      });
    }
  };

  /* ---------------- init ---------------- */
  function init() {
    var nav = JC.$('#nav');
    VIEWS.forEach(function (v) {
      nav.appendChild(h('button', { class: 'nav-btn', role: 'tab', 'data-view': v[0], 'aria-selected': String(v[0] === 'workspace'), onclick: function () { JC.nav(v[0]); } },
        h('span', { html: JC.icons[v[2]] }), h('span', { class: 't', text: v[1] }), v[0] === 'debugger' ? h('span', { class: 'count', hidden: true, text: '0' }) : null));
    });
    JC.$$('.nav-btn svg').forEach(function (s) { s.setAttribute('width', 16); s.setAttribute('height', 16); });

    editor = JC.editor = new JC.CodeEditor(JC.$('#editorHost'), {
      onChange: function () { updateEditorUi(); },
      onGutterClick: function (line) {
        var e = JC.focusEntry(); if (!e) return;
        var d = (e.result.diagnostics || []).filter(function (x) { return x.line === line; })[0];
        if (d) JC.app.goToDiag(e, d);
      }
    });
    editor.input.addEventListener('keydown', function (ev) { if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); compileSingle(); } });

    JC.$('#clearEditorBtn').addEventListener('click', function () {
      if (!editor.getValue().trim()) return;
      JC.confirm({ title: 'Clear the editor?', message: 'All code in the editor will be removed.', confirmText: 'Clear', danger: true }).then(function (ok) {
        if (!ok) return; setEditorText('', true); S.activePath = null; editor.clearMarkers(); S.currentDiag = null; JC.renderPrograms(); updateEditorUi(); editor.focus();
      });
    });

    updateEditorUi(); renderResultArea(); JC.renderPrograms();
    ['parallel', 'pipeline', 'output', 'debugger', 'performance', 'history'].forEach(function (v) { /* rendered on first visit */ });

    checkHealth();
    setInterval(function () { if (!S.busy) checkHealth(); }, 15000);

    JC.api.samples().then(function (list) {
      S.samples = list; JC.renderPrograms();
      var first = list.filter(function (s) { return s.group === 'samples'; })[0] || list[0];
      if (first && !editor.getValue()) JC.api.source(first.path).then(function (d) { S.activePath = first.path; setEditorText(d.code, true); JC.renderPrograms(); });
    }, function (err) { if (err.network) applyHealth(null); JC.renderPrograms(); });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
