/* api.js - backend communication, health check, live progress */
(function () {
  'use strict';
  var JC = window.JC;

  function fail(message, network) { var e = new Error(message); e.network = !!network; return e; }

  function request(path, opts) {
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return { error: 'The server sent an invalid response.' }; })
        .then(function (data) {
          if (!r.ok) throw fail(data.error || ('Server error ' + r.status), false);
          return data;
        });
    }, function () {
      throw fail('Cannot reach the compiler server. Is web\\start_web.bat still running?', true);
    });
  }
  function post(path, body) {
    return request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  JC.api = {
    health: function () { return request('/api/health', { cache: 'no-store' }); },
    samples: function () { return request('/api/samples', { cache: 'no-store' }); },
    source: function (path) { return request('/api/source?file=' + encodeURIComponent(path), { cache: 'no-store' }); },
    compile: function (body) { return post('/api/compile', body); },
    parallel: function (body) { return post('/api/parallel-selected', body); },
    batch: function (mode) { return post('/api/batch-run', { mode: mode }); },

    /* Poll /api/progress while a request is in flight. Returns stop(). */
    trackProgress: function (id, onUpdate) {
      var stopped = false, timer;
      function tick() {
        if (stopped) return;
        fetch('/api/progress?id=' + encodeURIComponent(id), { cache: 'no-store' })
          .then(function (r) { return r.json(); })
          .then(function (d) { if (!stopped) onUpdate(d); })
          .catch(function () { /* ignore: the main request reports failures */ })
          .then(function () { if (!stopped) timer = setTimeout(tick, 120); });
      }
      tick();
      return function () { stopped = true; clearTimeout(timer); };
    }
  };
})();
