/* 应用状态与事件总线：数据目录、扫描结果、最近一次迁移记录。 */
(function () {
  'use strict';

  var SW = (window.SW = window.SW || {});

  var KEY_DATA_DIR = 'sw.dataDir';
  var KEY_TAB = 'sw.lastTab';
  var KEY_LAST_MIGRATION = 'sw.lastMigration';

  function readLS(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function writeLS(key, value) {
    try {
      if (value === null || value === undefined) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch (e) {
      /* 忽略存储失败 */
    }
  }

  function readJSON(key) {
    var raw = readLS(key);
    if (!raw) return null;
    try {
      var v = JSON.parse(raw);
      return v && typeof v === 'object' ? v : null;
    } catch (e) {
      return null;
    }
  }

  // 事件总线
  var handlers = {};

  SW.bus = {
    on: function (event, fn) {
      if (!handlers[event]) handlers[event] = [];
      handlers[event].push(fn);
      return function () {
        SW.bus.off(event, fn);
      };
    },
    off: function (event, fn) {
      var list = handlers[event];
      if (!list) return;
      var idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    emit: function (event, payload) {
      var list = handlers[event];
      if (!list) return;
      list.slice().forEach(function (fn) {
        try {
          fn(payload);
        } catch (e) {
          if (window.console && console.error) console.error('[SW] bus handler error:', event, e);
        }
      });
    }
  };

  var store = {
    dataDir: readLS(KEY_DATA_DIR) || null,
    tab: readLS(KEY_TAB) || 'migrate',
    lastMigration: readJSON(KEY_LAST_MIGRATION),
    scan: null,
    scanError: null,
    scanning: false,
    dataDirInfo: null,
    appInfo: null,
    busy: false
  };

  var scanSeq = 0;

  SW.store = store;

  SW.state = {
    init: function () {
      return Promise.all([SW.state.loadAppInfo(), SW.state.loadDirInfo(), SW.state.loadScan()]);
    },

    loadAppInfo: function () {
      if (!SW.tauri.available()) return Promise.resolve(null);
      return SW.api
        .getAppInfo()
        .then(function (info) {
          store.appInfo = info;
          SW.bus.emit('appinfo', info);
          return info;
        })
        .catch(function () {
          return null;
        });
    },

    loadDirInfo: function () {
      if (!SW.tauri.available()) return Promise.resolve(null);
      return SW.api
        .getDefaultDataDir()
        .then(function (info) {
          store.dataDirInfo = info;
          SW.bus.emit('dirinfo', info);
          return info;
        })
        .catch(function (err) {
          store.dataDirInfo = { path: null, candidates: [] };
          SW.bus.emit('dirinfo', { error: SW.api.normalizeError(err) });
          return store.dataDirInfo;
        });
    },

    loadScan: function () {
      if (!SW.tauri.available()) {
        store.scanError = { code: 'NO_TAURI', message: '当前不在桌面应用中运行，无法连接到后端。' };
        SW.bus.emit('scan');
        return Promise.resolve(null);
      }
      var seq = ++scanSeq;
      store.scanning = true;
      store.scanError = null;
      SW.bus.emit('scan');
      return SW.api
        .scanAccounts(store.dataDir)
        .then(function (result) {
          if (seq !== scanSeq) return store.scan;
          store.scan = result;
          store.scanError = null;
          store.scanning = false;
          SW.bus.emit('scan');
          return result;
        })
        .catch(function (err) {
          if (seq !== scanSeq) return store.scan;
          store.scanError = SW.api.normalizeError(err);
          store.scanning = false;
          SW.bus.emit('scan');
          return null;
        });
    },

    setDataDir: function (path) {
      var next = path || null;
      store.dataDir = next;
      writeLS(KEY_DATA_DIR, next);
      store.scan = null;
      store.scanError = null;
      SW.bus.emit('datadir', next);
      SW.state.loadDirInfo();
      return SW.state.loadScan().then(function () {
        SW.bus.emit('datadir-ready', next);
        return next;
      });
    },

    resolveDirPath: function () {
      if (store.dataDir) return store.dataDir;
      if (store.dataDirInfo && store.dataDirInfo.path) return store.dataDirInfo.path;
      if (store.scan && store.scan.dataDir) return store.scan.dataDir;
      return null;
    },

    setTab: function (tab) {
      store.tab = tab;
      writeLS(KEY_TAB, tab);
    },

    setLastMigration: function (record) {
      store.lastMigration = record || null;
      writeLS(KEY_LAST_MIGRATION, record ? JSON.stringify(record) : null);
      SW.bus.emit('last-migration', store.lastMigration);
    },

    setBusy: function (flag) {
      var next = !!flag;
      if (store.busy === next) return;
      store.busy = next;
      SW.bus.emit('busy', next);
    },

    getAccount: function (uid) {
      if (!uid || !store.scan || !store.scan.accounts) return null;
      for (var i = 0; i < store.scan.accounts.length; i++) {
        if (store.scan.accounts[i].uid === uid) return store.scan.accounts[i];
      }
      return null;
    },

    currentUid: function () {
      if (store.scan && store.scan.current && store.scan.current.uid) return store.scan.current.uid;
      return null;
    }
  };
})();
