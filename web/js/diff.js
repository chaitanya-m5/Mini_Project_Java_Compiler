/* diff.js - line diff for source comparison + diagnostic resolution tracking */
(function () {
  'use strict';
  var JC = window.JC, h = JC.h;
  var MAX_LINES = 1500;

  /* Returns rows: {type: eq|add|del|mod, ai, bi, at, bt} (ai/bi are 1-based or null) */
  JC.diffLines = function (aText, bText) {
    var a = aText.replace(/\r\n/g, '\n').split('\n'), b = bText.replace(/\r\n/g, '\n').split('\n');
    if (a.length > MAX_LINES || b.length > MAX_LINES) return null;
    var n = a.length, m = b.length, w = m + 1, i, j;
    var L = new Uint16Array((n + 1) * w);
    for (i = n - 1; i >= 0; i--)
      for (j = m - 1; j >= 0; j--)
        L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);

    var ops = [];
    i = 0; j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { ops.push({ t: 'eq', i: i, j: j }); i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) { ops.push({ t: 'del', i: i }); i++; }
      else { ops.push({ t: 'add', j: j }); j++; }
    }
    while (i < n) ops.push({ t: 'del', i: i++ });
    while (j < m) ops.push({ t: 'add', j: j++ });

    var rows = [], k = 0;
    while (k < ops.length) {
      if (ops[k].t === 'eq') { rows.push({ type: 'eq', ai: ops[k].i + 1, bi: ops[k].j + 1, at: a[ops[k].i], bt: b[ops[k].j] }); k++; continue; }
      var dels = [], adds = [];
      while (k < ops.length && ops[k].t !== 'eq') { (ops[k].t === 'del' ? dels : adds).push(ops[k]); k++; }
      var pair = Math.min(dels.length, adds.length);
      for (var p = 0; p < pair; p++)
        rows.push({ type: 'mod', ai: dels[p].i + 1, bi: adds[p].j + 1, at: a[dels[p].i], bt: b[adds[p].j] });
      for (var d = pair; d < dels.length; d++) rows.push({ type: 'del', ai: dels[d].i + 1, bi: null, at: a[dels[d].i], bt: '' });
      for (var x = pair; x < adds.length; x++) rows.push({ type: 'add', ai: null, bi: adds[x].j + 1, at: '', bt: b[adds[x].j] });
    }
    return rows;
  };

  JC.diffStats = function (rows) {
    var s = { added: 0, removed: 0, modified: 0 };
    rows.forEach(function (r) { if (r.type === 'add') s.added++; else if (r.type === 'del') s.removed++; else if (r.type === 'mod') s.modified++; });
    return s;
  };

  function dl(cls, n, text) {
    return h('div', { class: 'dl ' + cls }, h('span', { class: 'n', text: n == null ? '' : String(n) }), h('span', { class: 't', text: text }));
  }

  JC.renderDiff = function (rows, leftTitle, rightTitle) {
    var L = h('div', { class: 'diff-col' }, h('div', { class: 'diff-h', text: leftTitle }));
    var R = h('div', { class: 'diff-col' }, h('div', { class: 'diff-h', text: rightTitle }));
    var CTX = 3, i = 0;
    while (i < rows.length) {
      if (rows[i].type === 'eq') {
        var j = i; while (j < rows.length && rows[j].type === 'eq') j++;
        var run = j - i, head = i === 0 ? 0 : CTX, tail = j === rows.length ? 0 : CTX;
        if (run > head + tail + 2) {
          for (var a = i; a < i + head; a++) { L.appendChild(dl('', rows[a].ai, rows[a].at)); R.appendChild(dl('', rows[a].bi, rows[a].bt)); }
          var msg = '\u2026 ' + (run - head - tail) + ' unchanged lines';
          L.appendChild(dl('fold', '', msg)); R.appendChild(dl('fold', '', msg));
          for (var b = j - tail; b < j; b++) { L.appendChild(dl('', rows[b].ai, rows[b].at)); R.appendChild(dl('', rows[b].bi, rows[b].bt)); }
        } else for (var c = i; c < j; c++) { L.appendChild(dl('', rows[c].ai, rows[c].at)); R.appendChild(dl('', rows[c].bi, rows[c].bt)); }
        i = j; continue;
      }
      var r = rows[i];
      if (r.type === 'mod') { L.appendChild(dl('mod', r.ai, r.at)); R.appendChild(dl('mod', r.bi, r.bt)); }
      else if (r.type === 'del') { L.appendChild(dl('del', r.ai, r.at)); R.appendChild(dl('gap', '', '')); }
      else { L.appendChild(dl('gap', '', '')); R.appendChild(dl('add', r.bi, r.bt)); }
      i++;
    }
    return h('div', { class: 'diff' }, L, R);
  };

  /* ---- diagnostic resolution --------------------------------------------
     An error counts as RESOLVED only if the newer compile actually reached the
     stage that reported it and no longer reports it. Otherwise it is
     "not re-checked" (e.g. the new compile now stops earlier on a syntax error). */
  var CAT_STAGE = { lexical: 'lexical', syntax: 'syntax', semantic: 'semantic', runtime: 'jvm', bytecode: 'bytecode', internal: null };

  function key(d) { return d.category + '|' + d.message; }
  function reached(result, stageKey) {
    if (!stageKey) return true;
    var st = (result.stages || []).filter(function (s) { return s.key === stageKey; })[0];
    return !!st && st.status !== 'skipped';
  }

  JC.compareDiagnostics = function (prev, next) {
    var pd = (prev.diagnostics || []).filter(function (d) { return d.severity !== 'info'; });
    var nd = (next.diagnostics || []);
    var nkeys = {}, pkeys = {};
    nd.forEach(function (d) { nkeys[key(d)] = d; });
    pd.forEach(function (d) { pkeys[key(d)] = d; });
    var out = { resolved: [], unchecked: [], same: [], added: [] };
    pd.forEach(function (d) {
      if (nkeys[key(d)]) out.same.push({ prev: d, next: nkeys[key(d)] });
      else if (reached(next, CAT_STAGE[d.category])) out.resolved.push(d);
      else out.unchecked.push(d);
    });
    nd.forEach(function (d) { if (!pkeys[key(d)]) out.added.push(d); });
    return out;
  };
})();
