/* 后端命令封装：统一错误结构 { code, message }。 */
(function () {
  'use strict';

  var SW = (window.SW = window.SW || {});

  function normalizeError(err) {
    if (err && typeof err === 'object' && typeof err.message === 'string') {
      return {
        code: typeof err.code === 'string' && err.code ? err.code : 'UNKNOWN',
        message: err.message
      };
    }
    if (typeof err === 'string') {
      return { code: 'UNKNOWN', message: err };
    }
    return { code: 'UNKNOWN', message: '发生未知错误' };
  }

  function call(cmd, args) {
    return SW.tauri.invoke(cmd, args || {}).catch(function (err) {
      throw normalizeError(err);
    });
  }

  SW.api = {
    normalizeError: normalizeError,

    getDefaultDataDir: function () {
      return call('get_default_data_dir');
    },
    getAppInfo: function () {
      return call('get_app_info');
    },
    scanAccounts: function (dataDir) {
      return call('scan_accounts', { dataDir: dataDir || null });
    },
    buildPlan: function (dataDir, oldUid, newUid) {
      return call('build_plan', { dataDir: dataDir || null, oldUid: oldUid, newUid: newUid });
    },
    applyMigration: function (plan) {
      return call('apply_migration', { plan: plan });
    },
    cancelOperation: function () {
      return call('cancel_operation');
    },
    verifyMigration: function (dataDir, oldUid, newUid) {
      return call('verify_migration', { dataDir: dataDir || null, oldUid: oldUid, newUid: newUid });
    },
    listBackups: function (dataDir) {
      return call('list_backups', { dataDir: dataDir || null });
    },
    restoreBackup: function (dataDir, options) {
      return call('restore_backup', { dataDir: dataDir || null, options: options });
    },
    currentAccount: function (dataDir) {
      return call('current_account', { dataDir: dataDir || null });
    },
    checkWorkbuddyRunning: function () {
      return call('check_workbuddy_running');
    },
    launchWorkbuddy: function () {
      return call('launch_workbuddy');
    },
    startAccountWatch: function (dataDir, initialUid) {
      return call('start_account_watch', {
        dataDir: dataDir || null,
        initialUid: initialUid || null
      });
    },
    cancelAccountWatch: function () {
      return call('cancel_account_watch');
    },
    pickFolder: function () {
      return call('pick_folder');
    },
    openPath: function (path, dataDir) {
      return call('open_path', { path: path, dataDir: dataDir || null });
    },

    onMigrationProgress: function (handler) {
      return SW.tauri.listen('migration-progress', handler);
    },
    onRestoreProgress: function (handler) {
      return SW.tauri.listen('restore-progress', handler);
    },
    onSwitchState: function (handler) {
      return SW.tauri.listen('switch-state', handler);
    },
    onCloseBlocked: function (handler) {
      return SW.tauri.listen('close-blocked', handler);
    }
  };
})();
