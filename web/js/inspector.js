/* inspector.js - artifact definitions, collapsible panels, Output Inspector view */
(function () {
  'use strict';
  var JC = window.JC, h = JC.h;

  /* One definition per compiler artifact. `text(r)` returns the raw text. */
  JC.ARTIFACTS = [
    { id: 'tokens', title: 'Token output', stage: 'lexical', help: 'token', ext: 'tokens', text: function (r) { return r.phases.tokens; }, empty: 'No tokens were produced.' },
    { id: 'ast', title: 'AST output', stage: 'syntax', help: 'ast', ext: 'ast', text: function (r) { return r.phases.ast; }, empty: 'No AST: parsing did not complete.' },
    { id: 'sem', title: 'Semantic analysis', stage: 'semantic', help: 'semantic', ext: 'sem', text: function (r) { return r.phases.sem; }, empty: 'Semantic analysis did not run.' },
    { id: 'ir', title: 'Original TAC', stage: 'ir', help: 'tac', ext: 'ir', text: function (r) { return r.phases.ir; }, empty: 'No three-address code was generated.' },
    { id: 'optIr', title: 'Optimized TAC', stage: 'optimization', help: 'optimization', ext: 'opt.ir', text: function (r) { return r.phases.optIr; }, empty: 'Optimization did not run.' },
    { id: 'tir', title: 'Typed IR', stage: 'bytecode', help: 'tir', ext: 'opt.tir', text: function (r) { return r.phases.tir; }, empty: 'No typed IR was exported.' },
    { id: 'bytecode', title: 'Bytecode', stage: 'bytecode', help: 'bytecode', ext: 'bytecode', text: function (r) { return r.phases.bytecode; }, empty: 'No bytecode was generated.' },
    { id: 'execution', title: 'Execution output', stage: 'jvm', help: 'jvm', ext: 'output', text: function (r) { return r.phases.output; }, empty: 'The program produced no output (it may not have run).' },
    { id: 'diagnostics', title: 'Compiler diagnostics', stage: null, special: 'diagnostics' },
    { id: 'bnf', title: 'BNF grammar rules applied', stage: 'syntax', help: 'bnf', ext: 'bnf', text: function (r) { return r.phases.bnf; }, empty: 'No grammar information available.', extra: true },
    { id: 'optReport', title: 'Optimization report', stage: 'optimization', help: 'folding', ext: 'opt_report.txt', text: function (r) { return r.phases.optReport; }, empty: 'No optimization report.', extra: true },
    { id: 'javap', title: 'javap disassembly', stage: 'bytecode', help: 'javap', ext: 'javap', text: function (r) { return r.phases.javap; }, empty: 'No disassembly available.', extra: true },
    { id: 'classes', title: 'Generated .class files', stage: 'bytecode', special: 'classes', extra: true },
    { id: 'log', title: 'Compiler log', stage: null, ext: 'log', text: function (r) { return r.log; }, empty: 'No log.', extra: true }
  ];
  JC.artifactById = function (id) { return JC.ARTIFACTS.filter(function (a) { return a.id === id; })[0]; };

  function hasContent(def, r) {
    if (def.special === 'diagnostics') return (r.diagnostics || []).length > 0;
    if (def.special === 'classes') return (r.classes || []).length > 0;
    return !!(def.text(r) || '').trim();
  }

  function formatText(def, text) {
    switch (def.id) {
      case 'ast': return JC.hl.ast(text);
      case 'sem': return JC.hl.sem(text);
      case 'ir': case 'optIr': return JC.hl.tac(text);
      case 'tir': return JC.hl.json(text);
      case 'bytecode': case 'javap': return JC.hl.bytecode(text);
      default: return JC.hl.plain(text);
    }
  }

  /* Build the body element of an artifact for one result. */
  JC.artifactBody = function (def, r, entry) {
    if (def.special === 'diagnostics') {
      if (!(r.diagnostics || []).length) return JC.emptyState('No diagnostics', r.outcome === 'failed' ? 'The compile failed without a structured diagnostic. Check the compiler log.' : 'The compiler reported no errors or warnings.', true);
      return JC.renderCompactDiags(entry || { result: r }, function (d) { if (entry) JC.app.goToDiag(entry, d); }, JC.state.currentDiag);
    }
    if (def.special === 'classes') {
      var cl = r.classes || [];
      if (!cl.length) return JC.emptyState('No class files', 'Bytecode generation did not complete.', true);
      var tbl = h('table', { class: 'tbl' }, h('thead', null, h('tr', null, h('th', { text: 'Class file' }), h('th', { text: 'Size' }), h('th', { text: '' }))));
      var tb = h('tbody');
      cl.forEach(function (c) {
        tb.appendChild(h('tr', null, h('td', { class: 'mono', text: c.file }), h('td', { class: 'num', text: JC.fmtBytes(c.size) }),
          h('td', null, h('button', { class: 'btn sm', text: 'Download', onclick: function () { JC.downloadBlob(c.file, new Blob([JC.b64bytes(c.base64)], { type: 'application/java-vm' })); } }))));
      });
      tbl.appendChild(tb); return h('div', { class: 'table-wrap' }, tbl);
    }
    var text = def.text(r) || '';
    if (!text.trim()) return JC.emptyState('Nothing to show', def.empty, true);

    if (def.id === 'tokens') {
      var grid = JC.hl.tokenGrid(text);
      if (grid) return h('div', { class: 'code', html: grid, style: 'padding:0' });
    }
    if (def.id === 'ast' && r.phases.astSvg) {
      var wrap = h('div'), mode = 'text';
      var tools = h('div', { class: 'row tight', style: 'padding:8px 12px;border-bottom:1px solid var(--border)' });
      var pre = h('pre', { class: 'code', html: formatText(def, text) });
      var box = h('div', { class: 'svg-box', hidden: true }, h('img', { alt: 'AST diagram', src: URL.createObjectURL(new Blob([r.phases.astSvg], { type: 'image/svg+xml' })) }));
      var seg = h('div', { class: 'seg' },
        h('button', { 'aria-pressed': 'true', text: 'Tree text', onclick: function (e) { sw('text'); } }),
        h('button', { 'aria-pressed': 'false', text: 'Diagram', onclick: function (e) { sw('svg'); } }));
      function sw(m) { pre.hidden = m !== 'text'; box.hidden = m !== 'svg'; seg.children[0].setAttribute('aria-pressed', String(m === 'text')); seg.children[1].setAttribute('aria-pressed', String(m === 'svg')); }
      tools.appendChild(seg); wrap.appendChild(tools); wrap.appendChild(pre); wrap.appendChild(box); return wrap;
    }
    var cls = 'code' + (def.id === 'execution' && r.outcome === 'failed' && /Exception/.test(text) ? ' errtxt' : '');
    return h('pre', { class: cls, html: formatText(def, text) });
  };

  function rawTextOf(def, r) {
    if (def.special === 'diagnostics') return (r.diagnostics || []).map(function (d) { return '[' + d.category + '] ' + (d.line ? 'line ' + d.line + (d.column ? ':' + d.column : '') + ' - ' : '') + d.message; }).join('\n');
    if (def.special === 'classes') return (r.classes || []).map(function (c) { return c.file + ' (' + c.size + ' bytes)'; }).join('\n');
    return def.text(r) || '';
  }

  /* Collapsible panel with copy / download / expand controls (body rendered lazily). */
  JC.artifactPanel = function (def, entry, o) {
    o = o || {};
    var r = entry.result, has = hasContent(def, r), body = h('div', { class: 'acc-b' }), rendered = false;
    var failed = def.stage && (r.stages || []).some(function (s) { return s.key === def.stage && s.status === 'failed'; });
    var diagBad = def.special === 'diagnostics' && (r.diagnostics || []).length;
    var panel = h('section', { class: 'acc' + (failed || diagBad ? ' failed' : ''), id: o.idPrefix ? o.idPrefix + def.id : null });

    function fill() { if (rendered) return; rendered = true; body.appendChild(JC.artifactBody(def, r, entry)); }
    function toggle(force) {
      var open = force == null ? !panel.classList.contains('open') : force;
      panel.classList.toggle('open', open);
      if (open) fill();
    }
    var raw = rawTextOf(def, r);
    var tools = h('div', { class: 'panel-tools', onclick: function (e) { e.stopPropagation(); } },
      h('button', { class: 'btn sm ghost icon', 'data-tip': 'Copy', 'aria-label': 'Copy ' + def.title, disabled: !raw, onclick: function () { JC.copy(raw, def.title); } }, JC.icon('copy')),
      def.ext ? h('button', { class: 'btn sm ghost icon', 'data-tip': 'Download', 'aria-label': 'Download ' + def.title, disabled: !raw, onclick: function () { JC.downloadBlob((r.outDir || 'program') + '.' + def.ext + '.txt', raw); } }, JC.icon('dl')) : null,
      h('button', { class: 'btn sm ghost icon', 'data-tip': 'Taller / shorter', 'aria-label': 'Toggle panel height', disabled: !has, onclick: function () { fill(); panel.classList.add('open'); JC.$$('.code', body).forEach(function (c) { c.classList.toggle('expanded'); }); } }, JC.icon('expand')));

    var status = failed ? h('span', { class: 'badge err', text: 'failed' }) : diagBad ? h('span', { class: 'badge err', text: String(diagBad) }) : has ? h('span', { class: 'badge ok', text: 'ready' }) : h('span', { class: 'badge', text: 'empty' });
    panel.appendChild(h('div', { class: 'acc-h', tabindex: '0', role: 'button', onclick: function () { toggle(); }, onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } } },
      h('span', { class: 'chev', html: JC.icons.chev }), h('h3', null, def.title, def.help ? JC.help(def.help) : null), h('span', { class: 'spacer' }), status, tools));
    panel.appendChild(body);
    panel._toggle = toggle;
    if (o.open) toggle(true);
    return panel;
  };

  /* ==================== Output Inspector view ==================== */
  var activeId = null;

  JC.renderInspector = function () {
    var host = JC.$('#view-output'), S = JC.state;
    JC.clear(host);
    var entry = JC.focusEntry();
    host.appendChild(h('div', { class: 'page-head' }, h('h2', { text: 'Output inspector' }),
      h('p', { text: 'Every artifact the compiler produced for the selected program.' }), h('span', { class: 'spacer' }),
      JC.programSwitcher(), entry ? h('button', { class: 'btn', onclick: function () { JC.downloadArtifacts(entry.result); } }, JC.icon('dl'), 'Download all artifacts (.zip)') : null));
    if (!entry) { host.appendChild(h('div', { class: 'card' }, JC.emptyState('No output yet', 'Compile a program to inspect its tokens, AST, TAC, bytecode and execution output.'))); return; }

    var r = entry.result, layout = h('div', { class: 'insp-layout' }), index = h('nav', { class: 'card insp-index', 'aria-label': 'Artifacts' }), list = h('div', { class: 'accordion' });
    var firstReady = null, panels = {};
    JC.ARTIFACTS.forEach(function (def) {
      var has = hasContent(def, r), failed = def.stage && (r.stages || []).some(function (s) { return s.key === def.stage && s.status === 'failed'; });
      var open = (def.id === 'diagnostics' && (r.diagnostics || []).length) || (def.id === 'execution' && has) || (activeId === def.id);
      var p = JC.artifactPanel(def, entry, { open: open, idPrefix: 'insp-' });
      panels[def.id] = p; list.appendChild(p);
      var a = h('a', { class: (has ? 'has ' : '') + (failed || (def.id === 'diagnostics' && has) ? 'bad' : ''), href: '#insp-' + def.id, onclick: function (e) {
          e.preventDefault(); activeId = def.id; p._toggle(true); p.scrollIntoView({ behavior: 'smooth', block: 'start' });
          JC.$$('a', index).forEach(function (x) { x.classList.remove('active'); }); a.classList.add('active'); } }, h('span', { class: 'd' }), def.title);
      index.appendChild(a);
    });
    layout.appendChild(index);
    layout.appendChild(h('div', { class: 'stack' },
      h('div', { class: 'row' }, h('button', { class: 'btn sm', text: 'Expand all', onclick: function () { JC.ARTIFACTS.forEach(function (d) { panels[d.id]._toggle(true); }); } }),
        h('button', { class: 'btn sm', text: 'Collapse all', onclick: function () { JC.ARTIFACTS.forEach(function (d) { panels[d.id]._toggle(false); }); } }),
        h('span', { class: 'faint small', text: 'Panels scroll independently. Use the toolbar on each panel to copy, download or enlarge it.' })), list));
    host.appendChild(layout);
    if (activeId && panels[activeId]) { var el = panels[activeId]; setTimeout(function () { el.scrollIntoView({ block: 'start' }); }, 0); }
  };

  /* Dropdown to choose which program (of a parallel run) the tab shows. */
  JC.programSwitcher = function () {
    var S = JC.state;
    if (S.entries.length < 2) return h('span');
    var sel = h('select', { class: 'select', 'aria-label': 'Program', onchange: function () { JC.setFocus(sel.value); } });
    S.entries.forEach(function (e) { sel.appendChild(h('option', { value: e.key, selected: e.key === S.focusKey, text: e.name })); });
    return h('label', { class: 'row tight small muted' }, 'Program', sel);
  };
})();
