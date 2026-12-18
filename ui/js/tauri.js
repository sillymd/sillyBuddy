/* Tauri 运行时桥接。前端通过 withGlobalTauri 访问 window.__TAURI__。 */
(function () {
  'use strict';

  var SW = (window.SW = window.SW || {});

  function bridge() {
    return window.__TAURI__ || null;
  }

  SW.tauri = {
    available: function () {
      var t = bridge();
      return !!(t && t.core && typeof t.core.invoke === 'function');
    },

    invoke: function (cmd, args) {
      var t = bridge();
      if (!t || !t.core || typeof t.core.invoke !== 'function') {
        return Promise.reject({
          code: 'NO_TAURI',
          message: '当前不在桌面应用中运行，无法连接到后端。'
        });
      }
      return t.core.invoke(cmd, args || {});
    },

    listen: function (event, handler) {
      var t = bridge();
      if (!t || !t.event || typeof t.event.listen !== 'function') {
        return Promise.resolve(function () {});
      }
      return t.event.listen(event, function (e) {
        if (typeof handler === 'function') handler(e && e.payload);
      });
    }
  };
})();
