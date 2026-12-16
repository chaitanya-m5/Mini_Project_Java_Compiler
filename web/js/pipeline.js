/* pipeline.js - compiler pipeline visualization */
(function () {
  'use strict';
  var JC = window.JC, h = JC.h;

  var STAGE_ARTIFACTS = {
    lexical: ['tokens'], syntax: ['ast', 'bnf'], semantic: ['sem'], ir: ['ir'],
    optimization: ['optIr', 'optReport'], bytecode: ['tir', 'bytecode', 'javap', 'classes'], jvm: ['execution']
  };
  var HELP = { lexical: 'lexical', syntax: 'syntax', semantic: 'semantic', ir: 'ir', optimization: 'optimization', bytecode: 'bytecode', jvm: 'jvm' };
  var STATUS_TEXT = { success: 'Success', failed: 'Failed', error: 'Done with errors', skipped: 'Skipped', running: 'Running\u2026', pending: 'Waiting', done: 'Done' };
  var STATUS_ICON = { success: '\u2713', failed: '\u2715', error: '!', skipped: '\u2013', running: '\u25cf', pending: '\u25cb', done: '\u2713' };
  var sel = { mode: 'single', stage: null, picked: false };

  function summary(key, r) {
    var m = r.metrics || {}, p = r.phases || {};
    switch (key) {
      case 'lexical': return m.tokens != null ? m.tokens + ' tokens' : '';
      case 'syntax': return (m.astNodes != null ? m.astNodes + ' AST nodes' : '') + (m.bnfRules != null ? ' \u00b7 ' + m.bnfRules + '/' + m.bnfTotal + ' BNF rules' : '');
      case 'semantic': return m.semantic && m.semantic !== 'UNKNOWN' ? m.semantic : '';
      case 'ir': return m.initialTac != null ? m.initialTac + ' TAC instructions' : '';
      case 'optimization': return m.initialTac != null && m.optimizedTac != null ? m.initialTac + ' \u2192 ' + m.optimizedTac + ' instructions' : '';
      case 'bytecode': return (r.classes || []).length ? JC.plural(r.classes.length, 'class file') + ' \u00b7 ' + JC.fmtBytes(r.classes.reduce(function (a, c) { return a + c.size; }, 0)) : '';
      case 'jvm': var o = (p.output || '').trim().split('\n')[0]; return o ? (o.length > 40 ? o.slice(0, 40) + '\u2026' : o) : '';
    }
    return '';
  }

  /* Build the 7 card view-models from a finished entry, or from live progress. */
  function model(entry, live) {
    if (entry) {
      return entry.result.stages.map(function (s) {
        return { key: s.key, label: s.label, status: s.status, us: s.us, note: s.note, summary: summary(s.key, entry.result) };
      });
    }
    var cur = live && live.current, reached = (live && live.reached) || [];
    return JC.STAGE_ORDER.map(function (k) {
      var st = k === cur ? 'running' : reached.indexOf(k) !== -1 ? 'done' : 'pending';
      return { key: k, label: JC.STAGE_LABELS[k], status: st, us: null, note: '', summary: '' };
    });
  }

  JC.renderPipeline = function () {
    var host = JC.$('#view-pipeline'), S = JC.state;
    JC.clear(host);
    var entry = JC.focusEntry(), live = S.live ? (S.live.programs[S.live.focus] || null) : null;
    host.appendChild(h('div', { class: 'page-head' }, h('h2', { text: 'Compiler pipeline' }),
      h('p', { text: 'Seven stages from source text to Mini JVM execution. Click a stage to inspect what it produced.' }), h('span', { class: 'spacer' }),
      JC.programSwitcher(),
      h('div', { class: 'seg' },
        h('button', { 'aria-pressed': String(sel.mode === 'single'), text: 'Single stage', onclick: function () { sel.mode = 'single'; JC.renderPipeline(); } }),
        h('button', { 'aria-pressed': String(sel.mode === 'full'), text: 'Full pipeline', onclick: function () { sel.mode = 'full'; JC.renderPipeline(); } }))));

    if (!entry && !live) {
      host.appendChild(h('div', { class: 'card' }, JC.emptyState('Pipeline not run yet', 'Compile a program to see each stage light up with its real status, timing and output.')));
      // show the structure anyway so users learn the stages
      var flow0 = h('div', { class: 'pipe-flow', style: 'margin-top:16px' });
      model(null, null).forEach(function (st, i) { flow0.appendChild(card(st, i, false)); });
      host.appendChild(flow0);
      return;
    }

    var stages = model(entry, live);
    if (!sel.picked || !stages.some(function (s) { return s.key === sel.stage; })) {
      var bad = stages.filter(function (s) { return s.status === 'failed'; })[0];
      sel.stage = bad ? bad.key : 'lexical'; sel.picked = false;
    }

    var flow = h('div', { class: 'pipe-flow', role: 'list' });
    stages.forEach(function (st, i) { flow.appendChild(card(st, i, sel.mode === 'single' && st.key === sel.stage)); });
    host.appendChild(flow);

    if (!entry) { host.appendChild(h('div', { style: 'margin-top:14px' }, JC.runningBanner('Running ' + (live && live.current ? JC.STAGE_LABELS[live.current] : 'pipeline') + '\u2026'))); return; }

    if (entry.result.timings && !entry.result.timings.available)
      host.appendChild(h('div', { class: 'note warn', style: 'margin-top:12px', text: 'This compiler build does not report stage timings, so times show N/A. Run build.bat once to rebuild javacc.exe with timing support.' }));

    var detail = h('div', { style: 'margin-top:14px' });
    if (sel.mode === 'single') detail.appendChild(stageDetail(sel.stage, stages, entry));
    else {
      var acc = h('div', { class: 'accordion' });
      stages.forEach(function (st) {
        var sec = h('section', { class: 'acc open' + (st.status === 'failed' ? ' failed' : '') });
        sec.appendChild(h('div', { class: 'acc-h', onclick: function () { sec.classList.toggle('open'); } }, h('span', { class: 'chev', html: JC.icons.chev }),
          h('h3', null, st.label, JC.help(HELP[st.key])), h('span', { class: 'spacer' }), h('span', { class: 'mono small muted', text: JC.fmtUs(st.us) }), statusBadge(st)));
        sec.appendChild(h('div', { class: 'acc-b', style: 'padding:12px' }, stageBody(st, entry)));
        acc.appendChild(sec);
      });
      detail.appendChild(acc);
    }
    host.appendChild(detail);
  };

  function statusBadge(st) {
    var cls = st.status === 'success' || st.status === 'done' ? 'ok' : st.status === 'failed' ? 'err' : st.status === 'error' ? 'warn' : st.status === 'running' ? 'info' : '';
    return h('span', { class: 'badge ' + cls, text: STATUS_TEXT[st.status] || st.status });
  }

  function card(st, i, selected) {
    var el = h('button', { class: 'stage-card ' + st.status + (selected ? ' selected' : ''), role: 'listitem', 'aria-label': st.label + ': ' + (STATUS_TEXT[st.status] || st.status),
      onclick: function () { sel.stage = st.key; sel.picked = true; if (sel.mode === 'full') sel.mode = 'single'; JC.renderPipeline(); } },
      h('span', { class: 'no', text: 'STAGE ' + (i + 1) }),
      h('span', { class: 'nm' }, st.label, JC.help(HELP[st.key])),
      h('span', { class: 'st' }, h('span', { class: 'ico', text: STATUS_ICON[st.status] || '' }), STATUS_TEXT[st.status] || st.status),
      h('span', { class: 'tm', text: JC.fmtUs(st.us) }),
      h('span', { class: 'sm', text: st.note || st.summary || '\u00a0' }));
    return el;
  }

  function stageBody(st, entry) {
    var r = entry.result, box = h('div', { class: 'stack' });
    var ds = (r.diagnostics || []).filter(function (d) { return d.stage === st.key; });
    if (st.status === 'skipped') box.appendChild(h('div', { class: 'note', text: st.note || 'This stage did not run.' }));
    if (ds.length) {
      box.appendChild(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', { text: JC.plural(ds.length, 'diagnostic') + ' in this stage' })),
        JC.renderCompactDiags({ result: { diagnostics: ds }, key: entry.key, name: entry.name, result2: r }, function (d) { JC.app.goToDiag(entry, d); }, JC.state.currentDiag)));
    }
    if (st.key === 'optimization' && r.optimization) box.appendChild(optStats(r));
    (STAGE_ARTIFACTS[st.key] || []).forEach(function (id) {
      box.appendChild(JC.artifactPanel(JC.artifactById(id), entry, { open: id !== 'javap' && id !== 'bnf' && id !== 'classes' && st.status !== 'skipped' }));
    });
    return box;
  }

  function optStats(r) {
    var o = r.optimization, m = r.metrics, rows = [['Constant folding', o.constantFolding], ['Constant propagation', o.constantPropagation], ['Copy propagation', o.copyPropagation],
      ['Common subexpressions', o.commonSubexpr], ['Dead branches', o.deadBranches], ['Unreachable code', o.unreachable], ['Dead stores', o.deadStores]];
    var g = h('div', { class: 'p-summary' });
    g.appendChild(h('div', { class: 'stat' }, h('div', { class: 'k', text: 'TAC instructions' }), h('div', { class: 'v', text: m.initialTac != null && m.optimizedTac != null ? m.initialTac + ' \u2192 ' + m.optimizedTac : JC.NA })));
    g.appendChild(h('div', { class: 'stat' }, h('div', { class: 'k', text: 'Size reduction' }), h('div', { class: 'v', text: o.reductionPercent != null ? o.reductionPercent.toFixed(1) + '%' : JC.NA })));
    rows.forEach(function (x) { g.appendChild(h('div', { class: 'stat' }, h('div', { class: 'k', text: x[0] }), h('div', { class: 'v', text: JC.fmtNum(x[1]) }))); });
    return g;
  }

  function stageDetail(key, stages, entry) {
    var st = stages.filter(function (s) { return s.key === key; })[0];
    return h('div', { class: 'card' },
      h('div', { class: 'card-h' }, h('h3', null, st.label, JC.help(HELP[key])), statusBadge(st), h('span', { class: 'mono small muted', text: JC.fmtUs(st.us) }),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn sm', text: 'Open in Output inspector', onclick: function () { JC.nav('output'); } })),
      h('div', { class: 'card-b' }, stageBody(st, entry)));
  }

  /* compact strip for the Workspace tab */
  JC.renderStageStrip = function (entry, live) {
    var strip = h('div', { class: 'strip', role: 'list' });
    model(entry, live).forEach(function (st) {
      strip.appendChild(h('button', { class: 'strip-item ' + st.status, role: 'listitem', title: st.label + ': ' + (STATUS_TEXT[st.status] || st.status) + (st.us != null ? ' (' + JC.fmtUs(st.us) + ')' : ''),
        onclick: function () { sel.stage = st.key; sel.picked = true; sel.mode = 'single'; JC.nav('pipeline'); } }, h('i'), st.label));
    });
    return strip;
  };
})();
