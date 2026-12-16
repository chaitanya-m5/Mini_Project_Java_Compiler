/* highlight.js - lightweight syntax-aware formatting (no external libraries) */
(function () {
  'use strict';
  var JC = window.JC, esc = JC.esc;

  var KEYWORDS = /^(abstract|assert|break|case|catch|class|continue|default|do|else|enum|extends|final|finally|for|if|implements|import|instanceof|interface|new|package|private|protected|public|return|static|super|switch|this|throw|throws|try|volatile|while)$/;
  var TYPES = /^(int|boolean|char|float|double|long|short|byte|void|String|Integer|Object)$/;
  var LITERALS = /^(true|false|null)$/;
  var BUILTIN = /^(System|out|println|print|Math)$/;

  var JAVA_RE = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]|\\.)*"?)|('(?:[^'\\\n]|\\.)*'?)|(\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[fFlL]?\b)|(\b[A-Za-z_$][\w$]*\b)|([+\-*\/%=<>!&|^~?:]+)|([\s\S])/g;

  function java(text) {
    var out = '', m;
    JAVA_RE.lastIndex = 0;
    while ((m = JAVA_RE.exec(text)) !== null) {
      if (m[1] !== undefined) out += '<span class="tk-c">' + esc(m[1]) + '</span>';
      else if (m[2] !== undefined || m[3] !== undefined) out += '<span class="tk-s">' + esc(m[0]) + '</span>';
      else if (m[4] !== undefined) out += '<span class="tk-n">' + esc(m[4]) + '</span>';
      else if (m[5] !== undefined) {
        var w = m[5], cls = '';
        if (KEYWORDS.test(w)) cls = 'tk-k';
        else if (TYPES.test(w)) cls = 'tk-t';
        else if (LITERALS.test(w)) cls = 'tk-l';
        else if (BUILTIN.test(w)) cls = 'tk-b';
        else if (/^[A-Z]/.test(w)) cls = 'tk-t';
        out += cls ? '<span class="' + cls + '">' + esc(w) + '</span>' : esc(w);
      }
      else if (m[6] !== undefined) out += '<span class="tk-o">' + esc(m[6]) + '</span>';
      else out += esc(m[7]);
      if (m[0] === '') JAVA_RE.lastIndex++;
    }
    return out;
  }

  function lines(text, fn) { return text.split('\n').map(fn).join('\n'); }

  function tac(text) {
    return lines(text, function (ln) {
      var e = esc(ln);
      if (/^\s*(\/\/|#|=)/.test(ln)) return '<span class="tk-c">' + e + '</span>';
      e = e.replace(/\b(L\d+)\b/g, '<span class="tk-lbl">$1</span>')
           .replace(/\b(goto|ifFalse|ifTrue|if|return|println|print|call|param|label|\.class|\.method|\.field)\b/g, '<span class="tk-k">$1</span>')
           .replace(/\b(t\d+)\b/g, '<span class="tk-tmp">$1</span>')
           .replace(/(\s)(\d+(?:\.\d+)?)(?=\s|$|[,)])/g, '$1<span class="tk-n">$2</span>');
      return e;
    });
  }

  function bytecode(text) {
    return lines(text, function (ln) {
      if (/^\s*(\/\/|=)/.test(ln)) return '<span class="tk-c">' + esc(ln) + '</span>';
      var m = /^(\s*)(\d+:)(\s+)([a-z_0-9]+)(.*)$/.exec(ln);
      if (m) {
        var rest = esc(m[5]).replace(/(#\d+)/g, '<span class="tk-n">$1</span>').replace(/(\/\/.*)$/, '<span class="tk-c">$1</span>');
        return m[1] + '<span class="tk-o">' + m[2] + '</span>' + m[3] + '<span class="tk-k">' + esc(m[4]) + '</span>' + rest;
      }
      return esc(ln).replace(/\b(public|static|final|class|void|int|boolean|float|char|String)\b/g, '<span class="tk-t">$1</span>')
                    .replace(/(\/\/.*)$/, '<span class="tk-c">$1</span>');
    });
  }

  function json(text) {
    return esc(text).replace(/(&quot;[^&]*?&quot;)(\s*:)/g, '<span class="tk-key">$1</span>$2')
      .replace(/: (&quot;.*?&quot;)/g, ': <span class="tk-s">$1</span>')
      .replace(/\b(-?\d+(?:\.\d+)?)\b(?=[,\s\]}]|$)/g, '<span class="tk-n">$1</span>')
      .replace(/\b(true|false|null)\b/g, '<span class="tk-l">$1</span>');
  }

  function ast(text) {
    return lines(text, function (ln) {
      var m = /^([\s│├└─|`+\-\\]*)(\w[\w.]*)(.*)$/.exec(ln);
      if (!m) return esc(ln);
      return '<span class="tk-o">' + esc(m[1]) + '</span><span class="tk-k">' + esc(m[2]) + '</span>' +
        esc(m[3]).replace(/(&quot;.*?&quot;|'[^']*')/g, '<span class="tk-s">$1</span>');
    });
  }

  function sem(text) {
    return lines(text, function (ln) {
      var e = esc(ln);
      if (/ERROR/.test(ln)) return '<span class="tk-e">' + e + '</span>';
      if (/WARNING/.test(ln)) return '<span style="color:var(--warn);font-weight:600">' + e + '</span>';
      if (/PASSED|No semantic errors|OK/i.test(ln)) return '<span class="tk-ok">' + e + '</span>';
      return e;
    });
  }

  function execution(text) { return esc(text); }

  /* Token dump -> grid. Lines look like:  [Line 3] PUBLIC : public */
  function tokenGrid(text) {
    var rows = '<div class="hd ln">Line</div><div class="hd">Token type</div><div class="hd">Lexeme</div>';
    var n = 0;
    text.split('\n').forEach(function (ln) {
      var m = /^\[Line\s+(\d+)\]\s+(\S+)\s*:\s?(.*)$/.exec(ln);
      if (!m) return;
      n++;
      var type = m[2], cls = 'tk-o';
      if (/^(INT_LIT|FLOAT_LIT|NUMBER)/.test(type)) cls = 'tk-n';
      else if (/STRING|CHAR_LIT/.test(type)) cls = 'tk-s';
      else if (/IDENT|ID$/.test(type)) cls = 'tk-b';
      else if (/COMMENT/.test(type)) cls = 'tk-c';
      else if (/^[A-Z_]+$/.test(type) && /^[a-z]/.test(m[3]) && m[3].length > 1) cls = 'tk-k';
      rows += '<div class="ln">' + m[1] + '</div><div class="' + cls + '">' + esc(type) + '</div><div>' + esc(m[3]) + '</div>';
    });
    return n ? '<div class="tok-grid">' + rows + '</div>' : null;
  }

  JC.hl = { java: java, tac: tac, bytecode: bytecode, json: json, ast: ast, sem: sem, execution: execution, tokenGrid: tokenGrid, plain: esc };
})();
