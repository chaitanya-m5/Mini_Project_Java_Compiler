/* editor.js - IDE-style code editor: line numbers, highlighting, error bands */
(function () {
  'use strict';
  var JC = window.JC, h = JC.h;
  var LH = 20, PAD = 10;

  function CodeEditor(host, opts) {
    this.opts = opts || {};
    this.markers = [];          // {id, line, column, len, severity}
    this.stale = false;
    this.currentId = null;
    this.lineCount = 0;
    this.build(host);
    this.render();
  }

  CodeEditor.prototype.build = function (host) {
    var self = this;
    this.gutterInner = h('div', { class: 'ed-gutter-inner' });
    this.gutter = h('div', { class: 'ed-gutter', 'aria-hidden': 'true' }, this.gutterInner);
    this.bands = h('div', { class: 'ed-layer ed-bands' });
    this.squiggles = h('div', { class: 'ed-layer', style: 'padding:0' });
    this.hl = h('pre', { class: 'ed-layer ed-hl', 'aria-hidden': 'true' });
    this.input = h('textarea', {
      class: 'ed-input', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', wrap: 'off',
      'aria-label': 'Java source code editor', placeholder: 'Write or load a Java program here...'
    });
    this.main = h('div', { class: 'ed-main' }, this.bands, this.hl, this.squiggles, this.input);
    this.el = h('div', { class: 'editor' }, this.gutter, this.main);
    host.appendChild(this.el);

    this.measure = h('span', { class: 'ed-hl', style: 'position:absolute;visibility:hidden;left:-9999px;top:0;padding:0', text: 'M'.repeat(100) });
    this.el.appendChild(this.measure);

    this.input.addEventListener('input', function () { self.render(); if (self.opts.onChange) self.opts.onChange(self.getValue()); });
    this.input.addEventListener('scroll', function () { self.syncScroll(); });
    this.input.addEventListener('keydown', function (e) { self.onKey(e); });
    this.gutterInner.addEventListener('click', function (e) {
      var t = e.target.closest('.ed-ln');
      if (t && t.dataset.line && self.opts.onGutterClick) self.opts.onGutterClick(+t.dataset.line);
    });
    this.gutter.addEventListener('wheel', function (e) { self.input.scrollTop += e.deltaY; e.preventDefault(); }, { passive: false });
  };

  CodeEditor.prototype.charWidth = function () {
    var w = this.measure.getBoundingClientRect().width / 100;
    return w || 7.8;
  };

  CodeEditor.prototype.getValue = function () { return this.input.value; };
  CodeEditor.prototype.setValue = function (text, silent) {
    this.input.value = text || '';
    this.input.scrollTop = 0; this.input.scrollLeft = 0;
    this.render();
    if (!silent && this.opts.onChange) this.opts.onChange(this.getValue());
  };
  CodeEditor.prototype.focus = function () { this.input.focus(); };

  CodeEditor.prototype.syncScroll = function () {
    var x = this.input.scrollLeft, y = this.input.scrollTop;
    this.hl.style.transform = 'translate(' + (-x) + 'px,' + (-y) + 'px)';
    this.squiggles.style.transform = 'translate(' + (-x) + 'px,' + (-y) + 'px)';
    this.bands.style.transform = 'translateY(' + (-y) + 'px)';
    this.gutterInner.style.transform = 'translateY(' + (-y) + 'px)';
  };

  CodeEditor.prototype.render = function () {
    var text = this.input.value;
    this.hl.innerHTML = JC.hl.java(text) + '\n';
    var n = text.split('\n').length;
    if (n !== this.lineCount) {
      this.lineCount = n;
      var frag = document.createDocumentFragment();
      for (var i = 1; i <= n; i++) frag.appendChild(h('div', { class: 'ed-ln', 'data-line': i, text: String(i) }));
      JC.clear(this.gutterInner).appendChild(frag);
    }
    this.paintMarkers();
    this.syncScroll();
  };

  /* markers: [{id,line,column,len,severity}] - only real compiler positions */
  CodeEditor.prototype.setMarkers = function (markers, stale) {
    this.markers = markers || [];
    this.stale = !!stale;
    if (!this.markers.some(function (m) { return m.id === this.currentId; }, this)) this.currentId = null;
    this.paintMarkers();
  };
  CodeEditor.prototype.clearMarkers = function () { this.setMarkers([], false); };
  CodeEditor.prototype.setStale = function (s) { if (this.stale !== !!s) { this.stale = !!s; this.paintMarkers(); } };
  CodeEditor.prototype.setCurrent = function (id) { this.currentId = id; this.paintMarkers(); };

  CodeEditor.prototype.paintMarkers = function () {
    var self = this, lines = this.input.value.split('\n');
    JC.$$('.ed-ln', this.gutterInner).forEach(function (el) { el.className = 'ed-ln'; });
    JC.clear(this.bands); JC.clear(this.squiggles);
    var cw = this.charWidth();
    var byLine = {};
    this.markers.forEach(function (m) {
      if (!m.line || m.line < 1 || m.line > lines.length) return;
      var cur = m.id === self.currentId;
      var prev = byLine[m.line];
      if (!prev) byLine[m.line] = { sev: m.severity, cur: cur }; else { if (m.severity === 'error') prev.sev = 'error'; prev.cur = prev.cur || cur; }

      if (m.column) {
        var text = lines[m.line - 1], vis = 0;
        for (var i = 0; i < m.column - 1 && i < text.length; i++) vis += text[i] === '\t' ? 4 - (vis % 4) : 1;
        var len = Math.max(1, Math.min(m.len || 1, 40));
        self.squiggles.appendChild(h('div', { class: 'ed-squiggle', style:
          'left:' + (14 + vis * cw) + 'px;top:' + (PAD + m.line * LH - 3) + 'px;width:' + (len * cw) + 'px' }));
      }
    });
    Object.keys(byLine).forEach(function (ln) {
      var b = byLine[ln], cls = 'ed-band' + (b.sev === 'warning' ? ' warn' : '') + (b.cur ? ' current' : '') + (self.stale ? ' stale' : '');
      self.bands.appendChild(h('div', { class: cls, style: 'top:' + (PAD + (ln - 1) * LH) + 'px' }));
      var g = self.gutterInner.children[ln - 1];
      if (g) g.className = 'ed-ln ' + (b.sev === 'warning' ? 'warn' : 'err') + (b.cur ? ' current' : '') + (self.stale ? ' stale' : '');
      if (g) g.title = 'Click to show the diagnostic for this line';
    });
  };

  CodeEditor.prototype.goToLine = function (line, column) {
    var lines = this.input.value.split('\n');
    line = Math.max(1, Math.min(line, lines.length));
    var viewH = this.input.clientHeight, top = PAD + (line - 1) * LH;
    if (top < this.input.scrollTop + LH || top > this.input.scrollTop + viewH - LH * 3)
      this.input.scrollTop = Math.max(0, top - viewH / 2);
    if (column) {
      var cw = this.charWidth(), x = 14 + (column - 1) * cw;
      if (x < this.input.scrollLeft || x > this.input.scrollLeft + this.input.clientWidth - 60) this.input.scrollLeft = Math.max(0, x - 80);
    }
    this.syncScroll();
  };

  /* Replace a line range / insert text - used only for explicit "apply fix" clicks */
  CodeEditor.prototype.replaceLine = function (line, newText) {
    var lines = this.input.value.split('\n');
    if (line < 1 || line > lines.length) return false;
    lines[line - 1] = newText;
    this.setValue(lines.join('\n'));
    return true;
  };

  CodeEditor.prototype.onKey = function (e) {
    var ta = this.input, s = ta.selectionStart, en = ta.selectionEnd, v = ta.value;
    if (e.key === 'Tab') {
      e.preventDefault();
      var ls = v.lastIndexOf('\n', s - 1) + 1;
      if (s !== en && v.slice(s, en).indexOf('\n') !== -1 || e.shiftKey) {
        var blockEnd = en, block = v.slice(ls, blockEnd), out;
        out = e.shiftKey ? block.replace(/^( {1,4}|\t)/gm, '') : block.replace(/^/gm, '    ');
        ta.setSelectionRange(ls, blockEnd);
        this.exec(out);
        ta.setSelectionRange(ls, ls + out.length);
      } else this.exec('    ');
    } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      var lineStart = v.lastIndexOf('\n', s - 1) + 1;
      var indent = /^[ \t]*/.exec(v.slice(lineStart, s))[0];
      var before = v.slice(0, s).replace(/\s+$/, '');
      if (before.slice(-1) === '{') indent += '    ';
      this.exec('\n' + indent);
    }
  };
  CodeEditor.prototype.exec = function (text) {
    var ta = this.input;
    ta.focus();
    var ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (x) { ok = false; }
    if (!ok) {
      var s = ta.selectionStart, e = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
      ta.setSelectionRange(s + text.length, s + text.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };

  JC.CodeEditor = CodeEditor;
})();
