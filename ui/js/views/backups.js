/* 备份与恢复：列出自动备份，引导式确认后从备份恢复，并支持打开备份/数据目录。 */
(function () {
  'use strict';

  var SW = (window.SW = window.SW || {});
  SW.views = SW.views || {};

  var view = {
    id: 'backups',
    title: '备份与恢复',
    subtitle: '查看迁移与恢复前自动创建的备份，必要时可一键回滚',
    icon: 'backups'
  };

  var panelEl = null;
  var actionsEl = null;

  var backups = null; // null = 未加载；[] = 空
  var loading = false;
  var error = null;
  var restoring = null; // { backup, pp, opId, cancelRequested, startedAt }
  var restoreResult = null;
  var restoreError = null; // { error, backup }
  var listenersBound = false;
  var mounted = false;

  function kindInfo(kind) {
    if (kind === 'migrate') return { text: '迁移备份', cls: 'sw-pill sw-pill-accent' };
    if (kind === 'prerestore') return { text: '恢复前备份', cls: 'sw-pill sw-pill-neutral' };
    return { text: '未知备份', cls: 'sw-pill sw-pill-neutral' };
  }

  function backupByName(name) {
    if (!backups) return null;
    for (var i = 0; i < backups.length; i++) {
      if (backups[i].name === name) return backups[i];
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // 结构
  // ---------------------------------------------------------------------------

  function renderActions() {
    if (!actionsEl) return;
    actionsEl.innerHTML =
      '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="open-data">' +
      SW.icon('folder-open', 14) + '打开数据目录</button>' +
      '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="refresh"' +
      (loading ? ' disabled' : '') + '>' +
      (loading ? '<span class="sw-spin" aria-hidden="true"></span>刷新中…' : SW.icon('refresh', 14) + '刷新') +
      '</button>';
  }

  function renderResult() {
    var host = panelEl.querySelector('[data-role="result"]');
    if (!host) return;
    if (restoreError) {
      var e = restoreError.error;
      var b = restoreError.backup;
      host.innerHTML =
        SW.bannerHtml(
          'danger',
          '恢复失败：' + (e.message || '未知错误'),
          '错误代码：<code>' + SW.esc(e.code || 'UNKNOWN') + '</code>',
          '<span class="sw-actions-row">' +
            (b
              ? '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="restore" data-backup="' +
                SW.esc(b.name) + '">' + SW.icon('refresh', 14) + '重试恢复</button>'
              : '') +
            '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="dismiss-result">关闭</button>' +
          '</span>'
        );
      return;
    }
    if (!restoreResult) {
      host.innerHTML = '';
      return;
    }
    var r = restoreResult;
    var hasWarn = r.warnings && r.warnings.length;
    var ok = !!r.quickCheckOk;
    var warningsHtml = hasWarn
      ? '<div class="sw-stack sw-stack-sm sw-mt-12">' +
        r.warnings
          .map(function (w) {
            return SW.bannerHtml('warn', '', SW.esc(w));
          })
          .join('') +
        '</div>'
      : '';
    host.innerHTML =
      '<section class="sw-card" aria-label="恢复结果">' +
      '<div class="sw-result-hero">' +
      '<span class="sw-result-badge' + (ok ? '' : ' is-warn') + '">' +
      SW.icon(ok ? 'check' : 'alert', 22) + '</span>' +
      '<div>' +
      '<div class="sw-result-title">备份已恢复</div>' +
      '<div class="sw-result-sub">数据库与所选文件已从备份写回数据目录' +
      (r.quickCheckOk ? '，数据库快速检查通过。' : '，但数据库快速检查未通过，请留意下方提示。') +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="sw-file-list sw-mt-12">' +
      '<div class="sw-file-row"><span class="sw-pill ' + (r.restoredDb ? 'sw-pill-ok' : 'sw-pill-neutral') + '">' +
      (r.restoredDb ? '已恢复' : '未恢复') + '</span><span class="sw-file-path">workbuddy.db 数据库</span></div>' +
      '<div class="sw-file-row"><span class="sw-pill ' +
      (r.restoredPersonal > 0 ? 'sw-pill-ok' : 'sw-pill-neutral') + '">' +
      (r.restoredPersonal > 0 ? SW.fmtNum(r.restoredPersonal) + ' 个文件' : '未恢复') +
      '</span><span class="sw-file-path">账号个人目录文件</span></div>' +
      '<div class="sw-file-row"><span class="sw-pill ' +
      (r.restoredSettings ? 'sw-pill-ok' : 'sw-pill-neutral') + '">' +
      (r.restoredSettings ? '已恢复' : '未恢复') + '</span><span class="sw-file-path">设置文件（user-settings.json）</span></div>' +
      '<div class="sw-file-row"><span class="sw-pill ' +
      (r.quickCheckOk ? 'sw-pill-ok' : 'sw-pill-warn') + '">' +
      (r.quickCheckOk ? '通过' : '异常') + '</span><span class="sw-file-path">数据库快速检查（quick_check）</span></div>' +
      '</div>' +
      (r.preRestoreBackup
        ? '<div class="sw-current-meta sw-mt-12"><span>恢复前自动备份：</span><code class="sw-code">' +
          SW.esc(r.preRestoreBackup) + '</code>' +
          '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="open-backup" data-path="' +
          SW.esc(r.preRestoreBackup) + '">' + SW.icon('folder-open', 14) + '打开目录</button></div>'
        : '') +
      warningsHtml +
      '<div class="sw-actions-row sw-mt-12">' +
      '<button type="button" class="sw-btn sw-btn-primary" data-action="go-verify">' + SW.icon('shield', 15) + '前往校验</button>' +
      '<button type="button" class="sw-btn sw-btn-secondary" data-action="dismiss-result">返回备份列表</button>' +
      '</div>' +
      '</section>';
  }

  function renderProgress() {
    var host = panelEl.querySelector('[data-role="progress"]');
    if (!host) return;
    host.innerHTML = '';
    if (restoring && restoring.pp) host.appendChild(restoring.pp.root);
  }

  function renderList() {
    var host = panelEl.querySelector('[data-role="list"]');
    if (!host) return;
    if (loading && backups === null) {
      host.innerHTML = SW.skeletonRowsHtml(3);
      return;
    }
    if (error && backups === null) {
      host.innerHTML = SW.errorHtml({
        title: '无法读取备份列表',
        text: error.message || '读取备份目录时出错。',
        code: error.code,
        actionsHtml:
          '<button type="button" class="sw-btn sw-btn-primary" data-action="refresh">' +
          SW.icon('refresh', 15) + '重试</button>'
      });
      return;
    }
    if (!backups || !backups.length) {
      host.innerHTML = SW.emptyHtml({
        illustration: 'backups',
        title: '还没有备份',
        text: '执行一次迁移或恢复前，应用会自动在数据目录的 backups 文件夹中创建完整备份。',
        actionsHtml:
          '<button type="button" class="sw-btn sw-btn-primary" data-action="refresh">' +
          SW.icon('refresh', 15) + '刷新</button>'
      });
      return;
    }

    var rows = backups
      .map(function (b) {
        var k = kindInfo(b.kind);
        var meta = ['<span class="' + k.cls + '">' + SW.esc(k.text) + '</span>'];
        meta.push('<span>' + SW.esc(SW.fmtDate(b.createdAt)) + '</span>');
        if (b.hasWal) meta.push('<span>含 WAL</span>');
        if (b.hasSettings) meta.push('<span>含设置</span>');
        if (b.oldUid && b.newUid) {
          meta.push('<span>' + SW.esc(SW.shortUid(b.oldUid)) + ' → ' + SW.esc(SW.shortUid(b.newUid)) + '</span>');
        }
        return (
          '<div class="sw-backup-row">' +
          '<div class="sw-backup-main">' +
          '<div class="sw-backup-name">' + SW.esc(b.name) + '</div>' +
          '<div class="sw-backup-meta">' + meta.join('') + '</div>' +
          '</div>' +
          '<div class="sw-backup-side">' +
          '<span class="sw-backup-size">' + SW.esc(SW.fmtBytes(b.sizeBytes)) + '</span>' +
          '<div class="sw-restore-actions">' +
          '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="open-backup" data-path="' +
          SW.esc(b.path) + '" title="打开此备份所在文件夹">' + SW.icon('folder-open', 14) + '目录</button>' +
          '<button type="button" class="sw-btn sw-btn-danger-soft sw-btn-sm" data-action="restore" data-backup="' +
          SW.esc(b.name) + '"' + (restoring ? ' disabled' : '') + '>' + SW.icon('restore', 14) + '恢复此备份</button>' +
          '</div>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    host.innerHTML =
      '<div class="sw-section-head"><div><h2 class="sw-section-title">可用备份</h2>' +
      '<p class="sw-section-sub">共 ' + backups.length + ' 个备份，按创建时间从新到旧排序。恢复前会自动为当前数据再创建一份备份。</p></div></div>' +
      '<div class="sw-backup-list">' + rows + '</div>';
  }

  function renderGuide() {
    var host = panelEl.querySelector('[data-role="guide"]');
    if (!host) return;
    host.innerHTML =
      '<section class="sw-card">' +
      '<h2 class="sw-card-title">手动恢复（高级）</h2>' +
      '<p class="sw-card-desc">如果应用无法运行，也可以退出 WorkBuddy 后按以下步骤把备份手动复制回数据目录：</p>' +
      '<ol class="sw-step-list-compact sw-mt-12">' +
      '<li>完全退出 WorkBuddy（包括托盘与后台进程）。</li>' +
      '<li>先删除数据目录中的 <code class="sw-code">workbuddy.db-wal</code> 与 <code class="sw-code">workbuddy.db-shm</code>（如有），再把备份目录中的 <code class="sw-code">workbuddy.db</code> 复制回去；若备份里同时有 <code class="sw-code">workbuddy.db-wal</code>，也一并复制（不要复制 <code class="sw-code">-shm</code>，它会在启动时自动重建）。</li>' +
      '<li>需要时再用备份中的 <code class="sw-code">user-*-personal</code> 与 <code class="sw-code">storage/user-*-personal</code> 目录覆盖回数据目录中的对应位置。</li>' +
      '<li>重新打开 WorkBuddy 检查账号与数据。</li>' +
      '</ol>' +
      '<div class="sw-actions-row sw-mt-12">' +
      '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="open-data">' +
      SW.icon('folder-open', 14) + '打开数据目录</button>' +
      '</div>' +
      '</section>';
  }

  function render() {
    if (!panelEl) return;
    var progressHost = panelEl.querySelector('[data-role="progress"]');
    if (!progressHost) {
      // 首次挂载：建立稳定的分区容器，之后只更新对应区域，避免重绘打断进度面板
      panelEl.innerHTML =
        '<div class="sw-stack">' +
        '<div data-role="result"></div>' +
        '<div data-role="progress"></div>' +
        '<div data-role="list"></div>' +
        '<div data-role="guide"></div>' +
        '</div>';
    }
    renderResult();
    renderProgress();
    renderList();
    renderGuide();
    renderActions();
  }

  // ---------------------------------------------------------------------------
  // 数据加载
  // ---------------------------------------------------------------------------

  function loadBackups(silent) {
    if (loading) return Promise.resolve();
    loading = true;
    error = null;
    if (!silent) render();
    renderActions();
    return SW.api
      .listBackups(SW.store.dataDir)
      .then(function (list) {
        loading = false;
        backups = Array.isArray(list) ? list : [];
        error = null;
        render();
      })
      .catch(function (err) {
        loading = false;
        error = SW.api.normalizeError(err);
        render();
      });
  }

  // ---------------------------------------------------------------------------
  // 恢复流程
  // ---------------------------------------------------------------------------

  function openRestoreModal(backup) {
    if (!backup || restoring) return;
    var hasSettings = !!backup.hasSettings;
    var k = kindInfo(backup.kind);
    var bodyHtml =
      '<div class="sw-modal-backup-info">' +
      '<div>备份：<strong>' + SW.esc(backup.name) + '</strong></div>' +
      '<div class="sw-mt-8">类型：' + SW.esc(k.text) + ' · 创建于 ' + SW.esc(SW.fmtDate(backup.createdAt)) +
      ' · 大小 ' + SW.esc(SW.fmtBytes(backup.sizeBytes)) + '</div>' +
      '</div>' +
      '<div class="sw-field sw-mt-12">' +
      '<span class="sw-label">恢复内容</span>' +
      '<div class="sw-stack sw-stack-sm sw-restore-type">' +
      '<label class="sw-check"><input type="checkbox" data-role="restore-personal" checked>' +
      '<span class="sw-check-box" aria-hidden="true">' + SW.icon('check', 13) + '</span>' +
      '<span class="sw-check-text"><span class="sw-check-title">数据库与个人目录</span>' +
      '<span class="sw-check-desc">恢复备份中的 workbuddy.db（含 WAL/SHM）以及账号的个人目录文件。</span></span></label>' +
      '<label class="sw-check' + (hasSettings ? '' : ' is-disabled') + '"><input type="checkbox" data-role="restore-settings"' +
      (hasSettings ? '' : ' disabled') + '>' +
      '<span class="sw-check-box" aria-hidden="true">' + SW.icon('check', 13) + '</span>' +
      '<span class="sw-check-text"><span class="sw-check-title">同时恢复设置文件</span>' +
      '<span class="sw-check-desc">' +
      (hasSettings ? '把备份中的 user-settings.json 一并写回数据目录。' : '此备份不包含设置文件，无法恢复设置。') +
      '</span></span></label>' +
      '</div>' +
      '</div>' +
      '<div class="sw-mt-12">' +
      SW.bannerHtml('info', '', '恢复前会自动为当前数据创建一份「恢复前备份」，如果恢复结果不符合预期，可以再次从该备份恢复回来。') +
      '</div>' +
      '<div class="sw-field sw-mt-12">' +
      '<span class="sw-label">确认退出 WorkBuddy</span>' +
      '<div class="sw-check-list">' +
      '<label class="sw-check"><input type="checkbox" data-role="restore-confirm">' +
      '<span class="sw-check-box" aria-hidden="true">' + SW.icon('check', 13) + '</span>' +
      '<span class="sw-check-text"><span class="sw-check-title">我已完全退出 WorkBuddy（包括托盘与后台进程）</span>' +
      '<span class="sw-check-desc">恢复期间如果 WorkBuddy 正在运行，可能造成数据库写入冲突或数据损坏。</span></span></label>' +
      '</div>' +
      '</div>' +
      '<div class="sw-field sw-mt-12">' +
      '<label class="sw-label" for="restore-phrase">输入 RESTORE 以确认</label>' +
      '<input type="text" class="sw-input sw-input-mono" id="restore-phrase" data-role="restore-phrase" placeholder="RESTORE" autocomplete="off" spellcheck="false">' +
      '</div>';

    var modalRef = null;
    var checking = false;

    function refreshConfirmState() {
      if (!modalRef) return;
      var confirmEl = modalRef.body.querySelector('[data-role="restore-confirm"]');
      var phraseEl = modalRef.body.querySelector('[data-role="restore-phrase"]');
      var ok =
        !!(confirmEl && confirmEl.checked) &&
        !!(phraseEl && String(phraseEl.value || '').trim().toUpperCase() === 'RESTORE');
      modalRef.setDisabled('restore-go', !ok);
    }

    modalRef = SW.modal({
      title: '恢复备份？',
      body: bodyHtml,
      actions: [
        { id: 'cancel', label: '取消', className: 'sw-btn sw-btn-secondary' },
        {
          id: 'restore-go',
          label: '恢复备份',
          className: 'sw-btn sw-btn-danger',
          disabled: true,
          onClick: function (ctx) {
            var personalEl = ctx.body.querySelector('[data-role="restore-personal"]');
            var settingsEl = ctx.body.querySelector('[data-role="restore-settings"]');
            var opts = {
              backupDir: backup.path,
              restorePersonal: personalEl ? !!personalEl.checked : true,
              restoreSettings: !!(settingsEl && !settingsEl.disabled && settingsEl.checked)
            };
            if (!opts.restorePersonal && !opts.restoreSettings) {
              SW.toast('请至少选择一项要恢复的内容', 'warn');
              return false;
            }
            ctx.close();
            startRestore(backup, opts);
          }
        }
      ],
      onMount: function (ctx) {
        modalRef = ctx;
        ctx.body.addEventListener('change', refreshConfirmState);
        ctx.body.addEventListener('input', refreshConfirmState);
        refreshConfirmState();
      },
      onClose: function () {
        modalRef = null;
      }
    });
  }

  function startRestore(backup, options) {
    if (restoring) return;
    restoreResult = null;
    restoreError = null;

    var pp = SW.createProgressPanel({
      title: '正在恢复备份…',
      stages: SW.RESTORE_STAGES,
      readyText: '正在准备恢复…'
    });
    pp.actionsEl.innerHTML =
      '<button type="button" class="sw-btn sw-btn-secondary" data-action="cancel-op" data-role="cancel-btn">' +
      SW.icon('stop', 14) + '<span data-role="cancel-text">取消恢复</span></button>' +
      '<span class="sw-muted sw-small">恢复期间请不要打开或退出 WorkBuddy。</span>';

    restoring = {
      backup: backup,
      pp: pp,
      opId: null,
      cancelRequested: false,
      startedAt: Date.now()
    };
    SW.state.setBusy(true);
    render();

    var optsForBackend = {
      backupDir: options.backupDir,
      restorePersonal: !!options.restorePersonal,
      restoreSettings: !!options.restoreSettings
    };

    SW.api
      .restoreBackup(SW.store.dataDir, optsForBackend)
      .then(function (res) {
        SW.state.setBusy(false);
        if (!restoring) return;
        var done = restoring;
        restoring = null;
        restoreResult = res;
        restoreError = null;
        done.pp.finish('done');
        done.pp.setProgress(100, '恢复完成', 'done');
        done.pp.pushLog('恢复完成，用时 ' + SW.fmtDuration(Date.now() - done.startedAt), 'ok');
        done.pp.actionsEl.innerHTML = '';
        SW.toast('备份已恢复', 'success');
        SW.state.loadScan();
        loadBackups(true);
        render();
      })
      .catch(function (err) {
        SW.state.setBusy(false);
        var e = SW.api.normalizeError(err);
        if (!restoring) return;
        var cur = restoring;
        if (e.code === 'CANCELLED') {
          restoring = null;
          cur.pp.finish('cancelled');
          cur.pp.els.msg.textContent = '恢复已取消';
          cur.pp.actionsEl.innerHTML = '';
          SW.toast('已取消恢复', 'info');
          render();
          return;
        }
        if (cur.pp) cur.pp.pushLog('恢复失败：' + e.message, 'error');
        restoring = null;
        restoreError = { error: e, backup: cur.backup };
        render();
      });
  }

  function doCancel() {
    if (!restoring || restoring.cancelRequested) return;
    restoring.cancelRequested = true;
    var pp = restoring.pp;
    if (pp) {
      pp.pushLog('正在请求取消恢复…');
      var btns = pp.actionsEl.querySelectorAll('button');
      Array.prototype.forEach.call(btns, function (b) {
        b.disabled = true;
      });
      var t = pp.actionsEl.querySelector('[data-role="cancel-text"]');
      if (t) t.textContent = '正在取消…';
    }
    SW.api.cancelOperation().catch(function () {
      /* 取消失败时等待后端自然结束 */
    });
  }

  // ---------------------------------------------------------------------------
  // 事件
  // ---------------------------------------------------------------------------

  function openPath(path, dataDir) {
    if (!path) return;
    SW.api.openPath(path, dataDir).catch(function (err) {
      SW.errToast(err);
    });
  }

  function onClick(e) {
    var btn = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!btn || btn.disabled) return;
    var action = btn.getAttribute('data-action');
    if (action === 'refresh') {
      backups = null;
      error = null;
      render();
      loadBackups(false);
    } else if (action === 'open-data') {
      openPath(SW.state.resolveDirPath(), SW.store.dataDir);
    } else if (action === 'open-backup') {
      openPath(btn.getAttribute('data-path'), SW.store.dataDir);
    } else if (action === 'restore') {
      var name = btn.getAttribute('data-backup');
      var b = backupByName(name) || (restoreError && restoreError.backup && restoreError.backup.name === name ? restoreError.backup : null);
      if (!b) {
        SW.toast('未找到该备份，请刷新后重试', 'warn');
        return;
      }
      openRestoreModal(b);
    } else if (action === 'cancel-op') {
      doCancel();
    } else if (action === 'dismiss-result') {
      restoreResult = null;
      restoreError = null;
      render();
    } else if (action === 'go-verify') {
      if (SW.switchTab) SW.switchTab('verify');
    }
  }

  function bindOnce() {
    if (listenersBound) return;
    listenersBound = true;
    SW.api.onRestoreProgress(function (p) {
      if (!restoring || !restoring.pp || !p) return;
      if (!restoring.opId && p.operationId) restoring.opId = p.operationId;
      else if (restoring.opId && p.operationId && p.operationId !== restoring.opId) return;
      restoring.pp.setProgress(p.percent, p.message, p.stage);
      restoring.pp.pushLog((p.stage ? '[' + p.stage + '] ' : '') + (p.message || ''));
    });
  }

  view.init = function () {
    bindOnce();
  };

  view.mount = function (panel, actions) {
    panelEl = panel;
    actionsEl = actions;
    mounted = true;
    if (panelEl && !panelEl.__swBackupsBound) {
      panelEl.__swBackupsBound = true;
      panelEl.addEventListener('click', onClick);
    }
    if (actionsEl && !actionsEl.__swBackupsBound) {
      actionsEl.__swBackupsBound = true;
      actionsEl.addEventListener('click', onClick);
    }
    render();
  };

  view.onShow = function () {
    if (!panelEl) return;
    if (restoring) {
      // 恢复进行中不重新加载列表
      render();
      return;
    }
    render();
    if (!loading) loadBackups(false);
  };

  view.onDataDirChanged = function () {
    if (restoring) {
      restoring = null;
      SW.state.setBusy(false);
    }
    backups = null;
    error = null;
    restoreResult = null;
    restoreError = null;
    if (mounted) {
      render();
      loadBackups(false);
    }
  };

  view.refresh = function () {
    render();
    if (!restoring) loadBackups(false);
  };

  SW.views.backups = view;
})();
