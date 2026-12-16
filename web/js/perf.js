/* perf.js - performance dashboard (only measured values; N/A otherwise) */
(function () {
  'use strict';
  var JC = window.JC, h = JC.h;
  var scale = 'linear';

  function metric(k, v, sub, cls, help) {
    var na = v === JC.NA;
    return h('div', { class: 'metric ' + (cls || '') }, h('div', { class: 'k' }, k, help ? JC.help(help) : null), h('div', { class: 'v' + (na ? ' na' : ''), text: v }), sub ? h('div', { class: 's', text: sub }) : null);
  }
  function width(v, max) {
    if (v == null || !max) return 0;
    if (scale === 'log') return Math.max(2, 100 * Math.log10(1 + v) / Math.log10(1 + max));
    return Math.max(v > 0 ? 1.5 : 0, 100 * v / max);
  }
  function bar(label, sub, v, max, fmt, cls) {
    return h('div', { class: 'bar-row' + (v == null ? ' na' : '') },
      h('div', { class: 'lbl' }, label, sub ? h('small', { text: sub }) : null),
      h('div', { class: 'bar-track' }, v == null ? null : h('div', { class: 'bar-fill ' + (cls || ''), style: 'width:' + width(v, max) + '%' })),
      h('div', { class: 'val', text: v == null ? JC.NA : fmt(v) }));
  }
  function card(title, body, tools, help) {
    return h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, title, help ? JC.help(help) : null), tools || null), h('div', { class: 'card-b' }, body));
  }

  JC.renderPerformance = function () {
    var host = JC.$('#view-performance'), S = JC.state;
    JC.clear(host);
    var entry = JC.focusEntry();
    host.appendChild(h('div', { class: 'page-head' }, h('h2', { text: 'Performance dashboard' }),
      h('p', { text: 'Measured by the compiler itself with a monotonic clock. Unavailable metrics show N/A.' }), h('span', { class: 'spacer' }), JC.programSwitcher()));
    if (!entry) { host.appendChild(h('div', { class: 'card' }, JC.emptyState('No measurements yet', 'Compile a program to see stage timings, optimization statistics and parallel comparisons.'))); return; }

    var r = entry.result, t = r.timings || {}, m = r.metrics || {}, o = r.optimization, stack = h('div', { class: 'stack' });
    var avail = !!t.available;
    var classBytes = (r.classes || []).length ? r.classes.reduce(function (a, c) { return a + c.size; }, 0) : null;
    var pct = m.initialTac > 0 && m.optimizedTac != null ? (100 * (m.initialTac - m.optimizedTac) / m.initialTac) : null;
    var optPct = o && o.reductionPercent != null ? o.reductionPercent : pct;

    if (!avail) stack.appendChild(h('div', { class: 'note warn', text: 'This javacc.exe predates stage timing support. Per-stage, compile and execution times are N/A. Run build.bat once to rebuild it; everything else on this page is real data.' }));
    if (r.verbose) stack.appendChild(h('div', { class: 'note', text: 'This run used the verbose Mini JVM trace, so execution time includes logging overhead. Untick "Verbose trace" for cleaner timings.' }));

    /* metric cards */
    var grid = h('div', { class: 'metric-grid' });
    grid.appendChild(metric('Compilation time', avail ? JC.fmtUs(t.compileUs) : JC.NA, 'compiler stages 1\u20136 + javap disassembly', 'accent', 'javap'));
    grid.appendChild(metric('Execution time', avail && t.executionUs != null ? JC.fmtUs(t.executionUs) : JC.NA, 'Mini JVM running the program', 'purple', 'jvm'));
    grid.appendChild(metric('Request wall time', JC.fmtMs(r.durationMs), 'includes process start-up and file I/O'));
    grid.appendChild(metric('Tokens', JC.fmtNum(m.tokens), 'lexical analysis', '', 'token'));
    grid.appendChild(metric('AST nodes', JC.fmtNum(m.astNodes), 'lines of the AST dump', '', 'ast'));
    grid.appendChild(metric('TAC before optimization', JC.fmtNum(m.initialTac), 'instructions', '', 'tac'));
    grid.appendChild(metric('TAC after optimization', JC.fmtNum(m.optimizedTac), 'instructions'));
    grid.appendChild(metric('Optimization', optPct != null ? optPct.toFixed(1) + '%' : JC.NA, optPct != null && optPct === 0 ? 'nothing to remove in this program' : 'fewer TAC instructions', '', 'optimization'));
    grid.appendChild(metric('Bytecode size', classBytes != null ? JC.fmtBytes(classBytes) : JC.NA, (r.classes || []).length ? JC.plural(r.classes.length, 'class file') : 'no class file'));
    stack.appendChild(card('Summary \u2014 ' + entry.name, grid));

    /* stage timings */
    var seg = h('div', { class: 'seg' },
      h('button', { 'aria-pressed': String(scale === 'linear'), text: 'Linear', onclick: function () { scale = 'linear'; JC.renderPerformance(); } }),
      h('button', { 'aria-pressed': String(scale === 'log'), text: 'Log scale', onclick: function () { scale = 'log'; JC.renderPerformance(); } }));
    var rows = h('div', { class: 'bars' });
    var vals = r.stages.map(function (s) { return s.us; }), d = t.details || {};
    var max = Math.max.apply(null, vals.filter(function (v) { return v != null; }).concat([1]));
    var javapOff = d.javapDisassemblyUs > max;
    r.stages.forEach(function (s, i) {
      rows.appendChild(bar((i + 1) + '. ' + s.label, s.status === 'skipped' ? 'skipped' : s.status === 'failed' ? 'failed' : '', s.us, max, JC.fmtUs, s.status === 'failed' ? 'red' : ''));
      if (s.key === 'bytecode' && avail) {
        if (d.tirExportUs >= 0) rows.appendChild(bar('   \u21b3 Typed IR export', 'part of stage 6', d.tirExportUs, max, JC.fmtUs, 'alt'));
        if (d.asmBackendUs >= 0) rows.appendChild(bar('   \u21b3 ASM backend', 'part of stage 6 (starts a JVM)', d.asmBackendUs, max, JC.fmtUs, 'alt'));
      }
    });
    if (avail) rows.appendChild(bar('javap disassembly', javapOff ? 'JDK tool, not a compiler stage \u00b7 bar capped (longer than the scale)' : 'JDK tool, not a compiler stage', d.javapDisassemblyUs >= 0 ? d.javapDisassemblyUs : null, max, JC.fmtUs, 'amber'));
    stack.appendChild(card('Stage-wise timing', h('div', { class: 'stack' }, rows,
      h('p', { class: 'faint small', text: 'Stage times include writing that stage\u2019s artifact files. The parser pulls tokens from the scanner on demand, so lexical time is measured inside the scanner and syntax time is the remainder of parsing.' })), seg, 'lexical'));

    /* optimization */
    var ob = h('div', { class: 'bars' });
    var tmax = Math.max(m.initialTac || 0, m.optimizedTac || 0, 1);
    ob.appendChild(bar('TAC instructions before', 'original TAC', m.initialTac != null ? m.initialTac : null, tmax, String, 'alt'));
    ob.appendChild(bar('TAC instructions after', 'optimized TAC', m.optimizedTac != null ? m.optimizedTac : null, tmax, String, 'green'));
    if (o) {
      var items = [['Constant folding', o.constantFolding], ['Constant propagation', o.constantPropagation], ['Copy propagation', o.copyPropagation], ['Common subexpressions', o.commonSubexpr],
        ['Dead branches removed', o.deadBranches], ['Unreachable code removed', o.unreachable], ['Dead stores removed', o.deadStores], ['Labels pruned', o.labelsPruned]];
      var omax = Math.max.apply(null, items.map(function (x) { return x[1] || 0; }).concat([1]));
      ob.appendChild(h('div', { class: 'group-h', style: 'margin-top:8px', text: 'Optimizer actions' }));
      items.forEach(function (x) { ob.appendChild(bar(x[0], '', x[1], omax, String, '')); });
    }
    stack.appendChild(card('Optimization statistics', ob, null, 'folding'));

    /* parallel comparison */
    var run = S.lastRun;
    if (run && run.kind === 'parallel' && S.entries.length > 1) {
      var ents = S.entries, b = run.batch || {}, sum = ents.reduce(function (a, e) { return a + (e.result.durationMs || 0); }, 0);
      var pmax = Math.max.apply(null, ents.map(function (e) { var tt = e.result.timings || {}; return Math.max(e.result.durationMs * 1000 || 0, tt.compileUs || 0, tt.executionUs || 0); }).concat([b.durationMs * 1000 || 0, 1]));
      var g = h('div', { class: 'gchart' });
      ents.forEach(function (e) {
        var tt = e.result.timings || {};
        g.appendChild(h('div', { class: 'gchart-group' }, h('div', { class: 'nm', text: e.name }),
          h('div', { class: 'gchart-bars' },
            line('Wall', e.result.durationMs != null ? e.result.durationMs * 1000 : null, pmax, 'alt'),
            line('Compile', tt.available ? tt.compileUs : null, pmax, ''),
            line('Execute', tt.available ? tt.executionUs : null, pmax, 'green'))));
      });
      var legend = h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:#94a3b8' }), 'Wall time (per program)'), h('span', null, h('i', { style: 'background:#4f46e5' }), 'Compile time'), h('span', null, h('i', { style: 'background:#22c55e' }), 'Execution time'));
      stack.appendChild(card('Parallel execution comparison', h('div', { class: 'stack' },
        h('div', { class: 'p-summary' },
          h('div', { class: 'stat' }, h('div', { class: 'k', text: 'Total parallel time' }), h('div', { class: 'v', text: JC.fmtMs(b.durationMs) }), h('div', { class: 's', text: 'wall clock for the whole batch' })),
          h('div', { class: 'stat' }, h('div', { class: 'k', text: 'Sum of individual' }), h('div', { class: 'v', text: JC.fmtMs(sum) }), h('div', { class: 's', text: 'each program\u2019s own wall time' })),
          h('div', { class: 'stat' }, h('div', { class: 'k', text: 'Overlap ratio' }), h('div', { class: 'v', text: b.durationMs ? (sum / b.durationMs).toFixed(2) + '\u00d7' : JC.NA }), h('div', { class: 's', text: 'sum \u00f7 total; above 1 means overlap' }))),
        legend, g, h('p', { class: 'faint small', text: 'Individual times are measured while the other programs run, so they include contention for CPU and disk.' }))));
    }

    /* history trend */
    var recent = (JC.history && JC.history.recent) ? JC.history.recent(10) : [];
    if (recent.length > 1) {
      var hm = Math.max.apply(null, recent.map(function (x) { return x.compileUs != null ? x.compileUs : (x.wallMs || 0) * 1000; }).concat([1]));
      var tb = h('div', { class: 'bars' });
      recent.slice().reverse().forEach(function (x) { tb.appendChild(bar(x.name, JC.fmtTime(x.ts).slice(11), x.compileUs != null ? x.compileUs : null, hm, JC.fmtUs, x.status === 'FAIL' ? 'red' : '')); });
      stack.appendChild(card('Recent compilations (compile time)', tb));
    }
    host.appendChild(stack);
  };

  function line(lbl, v, max, cls) {
    return h('div', { class: 'gline' }, h('span', { text: lbl }), h('div', { class: 'bar-track', style: 'height:11px' }, v == null ? null : h('div', { class: 'bar-fill ' + cls, style: 'width:' + width(v, max) + '%' })), h('span', { class: 'mono', text: v == null ? JC.NA : JC.fmtUs(v) }));
  }
})();
