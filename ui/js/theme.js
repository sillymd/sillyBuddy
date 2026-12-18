/* 主题：跟随系统 / 浅色 / 深色。同步加载于 <head>，避免首屏闪烁。 */
(function () {
  'use strict';

  var KEY = 'sw.theme';
  var MODES = ['system', 'light', 'dark'];

  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function read() {
    try {
      var v = window.localStorage.getItem(KEY);
      if (v === 'light' || v === 'dark' || v === 'system') return v;
    } catch (e) {
      /* localStorage 不可用时按系统处理 */
    }
    return 'system';
  }

  function resolve(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return mq && mq.matches ? 'dark' : 'light';
  }

  function apply(mode) {
    var resolved = resolve(mode);
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.setAttribute('data-theme-mode', mode);
    return resolved;
  }

  window.SW = window.SW || {};
  window.SW.theme = {
    MODES: MODES,
    get: read,
    resolve: function () {
      return resolve(read());
    },
    apply: function () {
      return apply(read());
    },
    set: function (mode) {
      try {
        window.localStorage.setItem(KEY, mode);
      } catch (e) {
        /* 忽略写入失败 */
      }
      return apply(mode);
    },
    next: function () {
      var cur = read();
      var idx = MODES.indexOf(cur);
      return MODES[(idx + 1) % MODES.length];
    },
    onChange: function (cb) {
      if (!mq) return;
      var handler = function () {
        if (read() === 'system') {
          apply('system');
          if (typeof cb === 'function') cb();
        }
      };
      if (mq.addEventListener) mq.addEventListener('change', handler);
      else if (mq.addListener) mq.addListener(handler);
    }
  };

  apply(read());
})();
