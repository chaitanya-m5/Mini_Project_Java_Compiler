/* history.js - session compilation history + before/after comparison */
(function () {
  'use strict';
  var JC = window.JC, h = JC.h;
  var KEY = 'jc.history.v1', MAX_RECORDS = 40;
  var records = [], picked = [], cmp = null;

  try { records = JSON.parse(sessionStorage.getItem(KEY) || '[]') || []; } catch (e) { records = []; }

  function persist() {
    var list = records.slice();
    for (var i = 0; i < 6; i++) {
      try { sessionStorage.setItem(KEY, JSON.stringify(list)); return; }
      catch (e) { list = list.slice(Math.ceil(list.length / 2)); if (!list.length) return; }
    }
  }

  function summaryOf(r) {
    var c = JC.diagCounts(r), m = r.metrics || {};
    if (r.outcome === 'failed') {
      var f = (r.stages || []).filter(function (s) { return s.status === 'failed'; })[0];
      return 'Failed' + (f ? ' at ' + JC.STAGE_LABELS[f.key].toLowerCase() : '') + ' \u00b7 ' + JC.plural(c.errors, 'error');
    }
    var parts = [];
    if (m.initialTac != null && m.optimizedTac != null) parts.push('TAC ' + m.initialTac + '\u2192' + m.optimizedTac);
    if ((r.classes || []).length) parts.push(JC.plural(r.classes.length, 'class file'));
    var out = ((r.phases && r.phases.output) || '').trim().split('\n')[0];
    if (out) parts.push('output: ' + (out.length > 24 ? out.slice(0, 24) + '\u2026' : out));
    if (c.errors) parts.push(JC.plural(c.errors, 'diagnostic'));
    return (r.outcome === 'success_with_diagnostics' ? 'Completed with diagnostics' : 'Succeeded') + (parts.length ? ' \u00b7 ' + parts.join(' \u00b7 ') : '');
  }

  var H = JC.history = {
    add: function (entry, batch) {
      var r = entry.result, c = JC.diagCounts(r), t = r.timings || {};
      var rec = {
        id: JC.uid(8), ts: Date.now(), name: entry.name, key: entry.key,
        status: r.outcome === 'failed' ? 'FAIL' : r.outcome === 'success_with_diagnostics' ? 'PASS*' : 'PASS',
        wallMs: r.durationMs, compileUs: t.available ? t.compileUs : null, execUs: t.available ? t.executionUs : null,
        errors: c.errors, warnings: c.warnings, summary: summaryOf(r),
        batchId: batch ? batch.id : null, batchMs: batch ? batch.durationMs : null, source: r.source, result: r
      };
      records.unshift(rec);
      if (records.length > MAX_RECORDS) records.length = MAX_RECORDS;
      entry.recordId = rec.id;
      persist();
      return rec;
    },
    recent: function (n) { return records.slice(0, n); },
    byId: function (id) { return records.filter(function (r) { return r.id === id; })[0]; },
    previousOf: function (rec) {
      var i = records.indexOf(rec);
      for (var j = i + 1; j < records.length; j++) if (records[j].name === rec.name) return records[j];
      return null;
    },
    /* Card shown in the Debugger: what changed since the previous attempt of this program. */
    sinceLast: function (entry) {
      var rec = entry.recordId && H.byId(entry.recordId), prev = rec && H.previousOf(rec);
      if (!prev || prev.source === rec.source) return null;
      var rows = JC.diffLines(prev.source, rec.source), cmpd = JC.compareDiagnostics(prev.result, rec.result);
      var st = rows ? JC.diffStats(rows) : null;
      return h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', { text: 'Since previous attempt' })),
        h('div', { class: 'card-b' },
          st ? h('div', { class: 'kv' }, h('span', { text: 'Code changes' }), h('b', { text: '+' + st.added + ' / \u2212' + st.removed + ' / ~' + st.modified })) : null,
          h('div', { class: 'kv' }, h('span', { text: 'Resolved' }), h('b', { style: 'color:var(--ok)', text: String(cmpd.resolved.length) })),
          h('div', { class: 'kv' }, h('span', { text: 'Still present' }), h('b', { text: String(cmpd.same.length) })),
          h('div', { class: 'kv' }, h('span', { text: 'New' }), h('b', { style: cmpd.added.length ? 'color:var(--err)' : '', text: String(cmpd.added.length) })),
          cmpd.unchecked.length ? h('div', { class: 'kv' }, h('span', { text: 'Not re-checked' }), h('b', { text: String(cmpd.unchecked.length) })) : null,
          h('button', { class: 'btn sm', style: 'margin-top:10px', text: 'View full comparison', onclick: function () { picked = [prev.id, rec.id]; cmp = { a: prev.id, b: rec.id }; JC.nav('history'); } })));
    },
    clear: function () { records = []; picked = []; cmp = null; persist(); }
  };

  function statusBadge(s) { return h('span', { class: 'badge ' + (s === 'PASS' ? 'ok' : s === 'FAIL' ? 'err' : 'warn'), text: s }); }

  JC.renderHistory = function () {
    var host = JC.$('#view-history');
    JC.clear(host);
    host.appendChild(h('div', { class: 'page-head' }, h('h2', { text: 'Compilation history' }),
      h('p', { text: 'This browser session only. Cleared when you close the tab or press Clear history.' }), h('span', { class: 'spacer' }),
      h('button', { class: 'btn', disabled: picked.length !== 2, text: 'Compare selected (' + picked.length + '/2)', onclick: function () { cmp = { a: picked[0], b: picked[1] }; JC.renderHistory(); } }),
      h('button', { class: 'btn danger', disabled: !records.length, text: 'Clear history', onclick: function () {
        JC.confirm({ title: 'Clear compilation history?', message: 'All ' + records.length + ' records and their stored results will be removed from this session.', confirmText: 'Clear history', danger: true })
          .then(function (ok) { if (ok) { H.clear(); JC.renderHistory(); JC.toast('History cleared'); } }); } })));

    if (!records.length) { host.appendChild(h('div', { class: 'card' }, JC.emptyState('No compilations yet', 'Every compile and every program of a parallel run is recorded here.'))); return; }

    var tbl = h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['', 'Program', 'Date / time', 'Status', 'Compile', 'Execution', 'Errors', 'Warnings', 'Summary', ''].map(function (t) { return h('th', { text: t }); }))));
    var tb = h('tbody'), lastBatch = null;
    records.forEach(function (rec) {
      var on = picked.indexOf(rec.id) !== -1;
      var cb = h('input', { type: 'checkbox', 'aria-label': 'Select ' + rec.name + ' for comparison', onchange: function () {
        var i = picked.indexOf(rec.id);
        if (cb.checked && i === -1) { if (picked.length >= 2) picked.shift(); picked.push(rec.id); } else if (!cb.checked && i !== -1) picked.splice(i, 1);
        JC.renderHistory(); } });
      if (on) cb.checked = true;
      tb.appendChild(h('tr', { class: on ? 'picked' : '' },
        h('td', null, cb), h('td', null, h('b', { text: rec.name }), rec.batchId ? h('div', { class: 'faint small', text: 'parallel batch \u00b7 ' + JC.fmtMs(rec.batchMs) }) : null),
        h('td', { class: 'mono small', text: JC.fmtTime(rec.ts) }), h('td', null, statusBadge(rec.status)),
        h('td', { class: 'num', text: rec.compileUs != null ? JC.fmtUs(rec.compileUs) : JC.fmtMs(rec.wallMs) + ' (wall)' }),
        h('td', { class: 'num', text: rec.execUs != null ? JC.fmtUs(rec.execUs) : JC.NA }),
        h('td', { class: 'num', text: String(rec.errors) }), h('td', { class: 'num', text: String(rec.warnings) }),
        h('td', { class: 'sum small', text: rec.summary }),
        h('td', null, h('div', { class: 'row tight' },
          h('button', { class: 'btn sm', text: 'Reopen', onclick: function () { JC.app.reopen(rec); } }),
          H.previousOf(rec) ? h('button', { class: 'btn sm ghost', text: 'vs previous', onclick: function () { var p = H.previousOf(rec); picked = [p.id, rec.id]; cmp = { a: p.id, b: rec.id }; JC.renderHistory(); } }) : null))));
    });
    tbl.appendChild(tb);
    host.appendChild(h('div', { class: 'stack' }, h('div', { class: 'card' }, h('div', { class: 'card-b flush' }, h('div', { class: 'table-wrap' }, tbl))), cmp ? renderCompare() : null));
  };

  function renderCompare() {
    var a = H.byId(cmp.a), b = H.byId(cmp.b);
    if (!a || !b) return null;
    if (a.ts > b.ts) { var t = a; a = b; b = t; }
    var box = h('div', { class: 'card', id: 'cmpCard' }, h('div', { class: 'card-h' },
      h('h3', { text: 'Comparison: ' + a.name + ' (' + JC.fmtTime(a.ts).slice(11) + ') \u2192 ' + b.name + ' (' + JC.fmtTime(b.ts).slice(11) + ')' }),
      h('button', { class: 'btn sm ghost', text: 'Close', onclick: function () { cmp = null; JC.renderHistory(); } })));
    var body = h('div', { class: 'card-b stack' });
    var rows = JC.diffLines(a.source || '', b.source || '');
    if (!rows) body.appendChild(h('div', { class: 'note warn', text: 'Files are too large to diff here (limit 1500 lines).' }));
    else {
      var st = JC.diffStats(rows);
      if (a.source === b.source) body.appendChild(h('div', { class: 'note', text: 'The source code is identical in both attempts.' }));
      body.appendChild(h('div', { class: 'row' },
        h('span', { class: 'badge ok', text: '+' + st.added + ' added' }), h('span', { class: 'badge err', text: '\u2212' + st.removed + ' removed' }), h('span', { class: 'badge warn', text: '~' + st.modified + ' modified' }),
        h('span', { class: 'spacer' }),
        h('div', { class: 'diff-legend' }, h('span', null, h('i', { style: 'background:#d1fae5' }), 'added'), h('span', null, h('i', { style: 'background:#fee2e2' }), 'removed'), h('span', null, h('i', { style: 'background:#fef3c7' }), 'modified'))));
      body.appendChild(JC.renderDiff(rows, 'Previous \u00b7 ' + a.status + ' \u00b7 ' + JC.fmtTime(a.ts).slice(11), 'Latest \u00b7 ' + b.status + ' \u00b7 ' + JC.fmtTime(b.ts).slice(11)));
    }
    var c = JC.compareDiagnostics(a.result, b.result);
    function col(title, cls, items, fmt) {
      var d = h('div', { class: 'cmp-col' }, h('h3', null, title, h('span', { class: 'badge ' + cls, text: String(items.length) })));
      if (!items.length) d.appendChild(h('div', { class: 'faint small', text: 'None' }));
      items.forEach(function (x) { d.appendChild(fmt(x)); });
      return d;
    }
    function item(cls, d, extra) {
      return h('div', { class: 'cmp-item ' + cls }, h('span', { class: 'w', text: (JC.CAT_LABELS[d.category] || d.category) + (d.line ? ' \u00b7 line ' + d.line : '') + (extra || '') }), d.message);
    }
    body.appendChild(h('div', { class: 'cmp-cols' },
      col('Resolved', 'ok', c.resolved, function (d) { return item('resolved', d, ' \u00b7 not reported by the latest compile'); }),
      col('Still present', '', c.same, function (x) { return item('same', x.next, x.prev.line !== x.next.line ? ' \u00b7 was line ' + x.prev.line : ''); }),
      col('New errors', 'err', c.added, function (d) { return item('new', d); })));
    if (c.unchecked.length) {
      body.appendChild(h('div', { class: 'note warn' }, 'Not re-checked: ' + JC.plural(c.unchecked.length, 'earlier error') + ' could not be confirmed as fixed because the latest compile stopped before reaching that stage (' + c.unchecked.map(function (d) { return JC.CAT_LABELS[d.category]; }).filter(function (x, i, arr) { return arr.indexOf(x) === i; }).join(', ') + ').'));
    }
    box.appendChild(body);
    return box;
  }
})();
