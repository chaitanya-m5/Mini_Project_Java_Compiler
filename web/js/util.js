/* util.js - shared helpers (DOM, formatting, dialogs, glossary) */
(function () {
  'use strict';
  var JC = window.JC = window.JC || {};

  JC.$ = function (sel, root) { return (root || document).querySelector(sel); };
  JC.$$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  JC.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  /* h('div', {class:'x', onclick:fn, html:'<b>'}, child, [children]) */
  JC.h = function (tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'dataset') Object.keys(v).forEach(function (d) { el.dataset[d] = v[d]; });
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
      });
    }
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  };
  function append(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { append(el, x); });
    else if (c.nodeType) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
  JC.clear = function (el) { while (el.firstChild) el.removeChild(el.firstChild); return el; };

  /* ---- tiny pub/sub ---- */
  var handlers = {};
  JC.bus = {
    on: function (e, fn) { (handlers[e] = handlers[e] || []).push(fn); },
    emit: function (e, d) { (handlers[e] || []).forEach(function (fn) { try { fn(d); } catch (x) { console.error(e, x); } }); }
  };

  /* ---- formatting ---- */
  JC.NA = 'N/A';
  JC.fmtUs = function (us) {
    if (us == null || isNaN(us) || us < 0) return JC.NA;
    if (us < 1000) return Math.round(us) + ' \u00b5s';
    var ms = us / 1000;
    if (ms < 10) return ms.toFixed(2) + ' ms';
    if (ms < 1000) return ms.toFixed(1) + ' ms';
    return (ms / 1000).toFixed(2) + ' s';
  };
  JC.fmtMs = function (ms) { return ms == null ? JC.NA : JC.fmtUs(ms * 1000); };
  JC.fmtBytes = function (n) {
    if (n == null) return JC.NA;
    return n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KB';
  };
  JC.fmtNum = function (n) { return n == null || n === '' ? JC.NA : String(n); };
  JC.fmtTime = function (ts) {
    var d = new Date(ts);
    function p(x) { return (x < 10 ? '0' : '') + x; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  };
  JC.plural = function (n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); };

  /* ---- clipboard / download ---- */
  JC.copy = function (text, label) {
    function done() { JC.toast((label || 'Text') + ' copied'); }
    function fallback() {
      var a = document.createElement('textarea');
      a.value = text; a.style.position = 'fixed'; a.style.opacity = '0';
      document.body.appendChild(a); a.select();
      try { document.execCommand('copy'); done(); } catch (e) { JC.toast('Copy failed', 'err'); }
      document.body.removeChild(a);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  };
  JC.downloadBlob = function (name, data, mime) {
    var blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  };

  /* ---- toast / confirm ---- */
  JC.toast = function (msg, tone) {
    var host = document.getElementById('toasts');
    var t = JC.h('div', { class: 'toast' + (tone === 'err' ? ' err' : ''), text: msg });
    host.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2400);
  };

  JC.confirm = function (o) {
    return new Promise(function (resolve) {
      var prev = document.activeElement;
      function close(v) { document.body.removeChild(bg); document.removeEventListener('keydown', key, true); if (prev && prev.focus) prev.focus(); resolve(v); }
      function key(e) { if (e.key === 'Escape') { e.stopPropagation(); close(false); } }
      var ok = JC.h('button', { class: 'btn ' + (o.danger ? 'danger solid' : 'primary'), text: o.confirmText || 'Confirm', onclick: function () { close(true); } });
      var bg = JC.h('div', { class: 'modal-bg', role: 'dialog', 'aria-modal': 'true', onclick: function (e) { if (e.target === bg) close(false); } },
        JC.h('div', { class: 'modal' },
          JC.h('h3', { text: o.title || 'Are you sure?' }),
          JC.h('p', { text: o.message || '' }),
          JC.h('div', { class: 'actions' },
            JC.h('button', { class: 'btn', text: 'Cancel', onclick: function () { close(false); } }), ok)));
      document.body.appendChild(bg);
      document.addEventListener('keydown', key, true);
      ok.focus();
    });
  };

  /* ---- misc ---- */
  JC.lev = function (a, b) {
    var m = a.length, n = b.length, d = [], i, j;
    for (i = 0; i <= m; i++) { d[i] = [i]; }
    for (j = 1; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) for (j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  };
  JC.debounce = function (fn, ms) { var t; return function () { var a = arguments, s = this; clearTimeout(t); t = setTimeout(function () { fn.apply(s, a); }, ms); }; };
  JC.uid = function (n) { var s = ''; var c = 'abcdefghijklmnopqrstuvwxyz0123456789'; for (var i = 0; i < (n || 10); i++) s += c[Math.floor(Math.random() * c.length)]; return s; };

  JC.GLOSSARY = {
    token: 'A token is the smallest meaningful unit of source code: a keyword, name, number, string or symbol.',
    lexical: 'Lexical analysis (scanning) splits the source text into tokens. Built with Flex.',
    syntax: 'Syntax analysis (parsing) checks that tokens follow the grammar and builds the AST. Built with Bison.',
    ast: 'Abstract Syntax Tree: a tree showing the structure of the program (classes, methods, statements, expressions).',
    bnf: 'BNF (Backus-Naur Form) is the notation for the 53 grammar rules the parser implements.',
    semantic: 'Semantic analysis checks meaning: declared variables, matching types, valid use of break, and so on.',
    tac: 'Three-Address Code: simple instructions with at most three operands, e.g. t0 = a + b.',
    ir: 'Intermediate code generation turns the AST into Three-Address Code (TAC).',
    optimization: 'Optimization rewrites TAC to be smaller or faster without changing what the program does.',
    folding: 'Constant folding computes constant expressions at compile time (3 + 5 becomes 8).',
    dce: 'Dead code elimination removes instructions whose results are never used or that can never run.',
    tir: 'Typed IR: the optimized TAC with a type attached to every operand. It is the input of the ASM bytecode backend.',
    bytecode: 'JVM bytecode: the compact instructions stored in a .class file and executed by a JVM.',
    jvm: 'Mini JVM: this project\'s own C++ bytecode interpreter that executes the generated .class file.',
    javap: 'javap is the JDK disassembler used to print the bytecode as readable text. It is timed separately.',
    stack: 'Operand stack: where the JVM keeps intermediate values while executing an instruction.'
  };
  JC.help = function (key) {
    return JC.h('span', { class: 'help', tabindex: '0', 'data-tip': JC.GLOSSARY[key] || key, 'aria-label': JC.GLOSSARY[key] || key, text: '?' });
  };

  JC.icons = {
    code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
    flow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/><path d="M7 12h3M14 12h3"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>',
    bug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="7" width="8" height="12" rx="4"/><path d="M12 7V4M4 13h4M16 13h4M5 7l3 3M19 7l-3 3M5 19l3-3M19 19l-3-3"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20V4M4 20h16M8 16v-5M13 16V8M18 16v-3"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z"/></svg>',
    chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 012-2h9"/></svg>',
    dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg>',
    expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'
  };
  JC.icon = function (n) { var s = document.createElement('span'); s.style.display = 'inline-flex'; s.innerHTML = JC.icons[n] || ''; var svg = s.firstChild; if (svg) { svg.setAttribute('width', 16); svg.setAttribute('height', 16); } return s.firstChild || s; };

  JC.emptyState = function (title, text, compact) {
    return JC.h('div', { class: 'empty' + (compact ? ' compact' : '') },
      JC.h('img', { src: 'assets/empty.svg', alt: '' }), JC.h('h3', { text: title }), text ? JC.h('p', { text: text }) : null);
  };

  JC.STAGE_LABELS = {
    lexical: 'Lexical Analysis', syntax: 'Syntax Analysis', semantic: 'Semantic Analysis',
    ir: 'Intermediate Code Generation', optimization: 'Code Optimization',
    bytecode: 'Bytecode Generation', jvm: 'Mini JVM Execution'
  };
  JC.STAGE_ORDER = ['lexical', 'syntax', 'semantic', 'ir', 'optimization', 'bytecode', 'jvm'];
  JC.CAT_LABELS = { lexical: 'Lexical', syntax: 'Syntax', semantic: 'Semantic', runtime: 'Runtime', bytecode: 'Bytecode', internal: 'Internal' };
})();
