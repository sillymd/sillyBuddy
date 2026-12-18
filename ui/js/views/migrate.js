/* 迁移向导：选择账号 → 预览确认 → 执行迁移 → 迁移完成。 */
(function () {
  'use strict';

  var SW = (window.SW = window.SW || {});
  SW.views = SW.views || {};

  var STEPS = ['选择账号', '预览确认', '执行迁移', '迁移完成'];
  var PHASE_INDEX = { select: 0, preview: 1, running: 2, done: 3 };

  var view = {
    id: 'migrate',
    title: '数据迁移',
    subtitle: '把其他账号的本地任务与会话归属迁移到当前登录的账号',
    icon: 'migrate'
  };

  var panelEl = null;
  var actionsEl = null;

  var phase = 'select';
  var oldUid = null;
  var newUid = null;
  var building = false;
  var buildError = null;
  var plan = null;
  var previewError = null;
  var confirmedQuit = false;
  var confirmedCheck = false;
  var result = null;
  var progressPanel = null;
  var running = null;
  var listenersBound = false;

  function accountLabel(acc) {
    if (!acc) return '';
    var name = acc.nickname ? String(acc.nickname).trim() : '';
    var tag = '（' + SW.shortUid(acc.uid) + '）';
    return name ? name + ' ' + tag : acc.uid;
  }

  function accountCountsLine(acc) {
    if (!acc) return '';
    var c = acc.counts || {};
    return (
      '本地会话 ' + SW.fmtNum(c.sessionsLocal || 0) +
      ' · 云端会话 ' + SW.fmtNum(c.sessionsCloud || 0) +
      ' · 空间 ' + SW.fmtNum(c.spaces || 0) +
      ' · 自动化 ' + SW.fmtNum(c.automations || 0)
    );
  }

  function ensureSelection() {
    var scan = SW.store.scan;
    var accounts = scan && scan.accounts ? scan.accounts : [];
    var uids = accounts.map(function (a) { return a.uid; });
    var current = SW.state.currentUid();

    if (newUid && uids.indexOf(newUid) < 0) newUid = null;
    if (oldUid && uids.indexOf(oldUid) < 0) oldUid = null;

    if (!newUid) {
      if (current && uids.indexOf(current) >= 0) newUid = current;
      else if (uids.length === 1) newUid = uids[0];
    }
    if (!oldUid || oldUid === newUid) {
      var last = SW.store.lastMigration;
      var candidate = null;
      if (last && last.oldUid && last.oldUid !== newUid && uids.indexOf(last.oldUid) >= 0) {
        candidate = last.oldUid;
      }
      if (!candidate) {
        for (var i = 0; i < accounts.length; i++) {
          if (accounts[i].uid !== newUid) {
            candidate = accounts[i].uid;
            break;
          }
        }
      }
      oldUid = candidate;
    }
  }

  function resetToSelect(opts) {
    opts = opts || {};
    phase = 'select';
    plan = null;
    previewError = null;
    buildError = null;
    building = false;
    confirmedQuit = false;
    confirmedCheck = false;
    result = null;
    running = null;
    if (opts.keepSelection !== true) {
      oldUid = null;
      newUid = null;
    }
    render();
  }

  // ---------------------------------------------------------------------------
  // 渲染：选择账号
  // ---------------------------------------------------------------------------

  function renderSelect() {
    var store = SW.store;
    var scan = store.scan;
    var busy = store.scanning;

    if (busy && !scan) {
      return SW.skeletonRowsHtml(3);
    }
    if (!scan) {
      var err = store.scanError;
      return SW.errorHtml({
        title: '无法读取账号数据',
        text: err && err.message ? err.message : '扫描 WorkBuddy 数据目录失败。',
        code: err && err.code,
        actionsHtml:
          '<button type="button" class="sw-btn sw-btn-primary" data-action="rescan">' + SW.icon('refresh', 16) + '重试</button>' +
          '<button type="button" class="sw-btn sw-btn-secondary" data-action="pick-dir">' + SW.icon('folder', 16) + '选择数据目录</button>'
      });
    }

    var html = '';

    if (!scan.dbPresent) {
      html +=
        '<section class="sw-card">' +
        SW.emptyHtml({
          illustration: 'db',
          title: '未找到 WorkBuddy 数据库',
          text: '数据目录中没有 workbuddy.db。请确认目录是否正确，或先打开 WorkBuddy 登录一个账号。当前目录：' + scan.dataDir,
          actionsHtml:
            '<button type="button" class="sw-btn sw-btn-primary" data-action="pick-dir">' + SW.icon('folder', 16) + '选择数据目录</button>' +
            '<button type="button" class="sw-btn sw-btn-secondary" data-action="rescan">' + SW.icon('refresh', 16) + '重新扫描</button>'
        }) +
        '</section>';
      return html;
    }

    if (scan.warnings && scan.warnings.length) {
      html += SW.bannerHtml(
        'warn',
        '扫描提示',
        scan.warnings.map(function (w) { return '<div>' + SW.esc(w) + '</div>'; }).join('')
      );
    }

    var accounts = scan.accounts || [];
    if (!accounts.length) {
      html +=
        '<section class="sw-card">' +
        SW.emptyHtml({
          illustration: 'accounts',
          title: '数据库里还没有账号数据',
          text: '请先在 WorkBuddy 中登录并完成一次同步，然后再回来扫描。',
          actionsHtml:
            '<button type="button" class="sw-btn sw-btn-primary" data-action="rescan">' + SW.icon('refresh', 16) + '重新扫描</button>'
        }) +
        '</section>';
      return html;
    }

    ensureSelection();

    var total = { local: 0, cloud: 0, spaces: 0, auto: 0 };
    accounts.forEach(function (a) {
      var c = a.counts || {};
      total.local += c.sessionsLocal || 0;
      total.cloud += c.sessionsCloud || 0;
      total.spaces += c.spaces || 0;
      total.auto += c.automations || 0;
    });

    // KPI
    html +=
      '<section class="sw-kpi-grid" aria-label="账号数据概览">' +
      '<div class="sw-kpi"><div class="sw-kpi-label">检测到的账号</div><div class="sw-kpi-value">' + SW.fmtNum(accounts.length) + '</div>' +
      '<div class="sw-kpi-sub">' + (scan.current ? '当前登录：' + SW.esc(scan.current.nickname || SW.shortUid(scan.current.uid)) : '未检测到当前登录账号') + '</div></div>' +
      '<div class="sw-kpi"><div class="sw-kpi-label">本地会话</div><div class="sw-kpi-value">' + SW.fmtNum(total.local) + '</div><div class="sw-kpi-sub">可迁移的本地任务</div></div>' +
      '<div class="sw-kpi"><div class="sw-kpi-label">云端会话</div><div class="sw-kpi-value">' + SW.fmtNum(total.cloud) + '</div><div class="sw-kpi-sub">随账号云端保留</div></div>' +
      '<div class="sw-kpi"><div class="sw-kpi-label">空间 / 自动化</div><div class="sw-kpi-value">' + SW.fmtNum(total.spaces) + ' / ' + SW.fmtNum(total.auto) + '</div><div class="sw-kpi-sub">将归属到目标账号</div></div>' +
      '</section>';

    // 账号表
    html +=
      '<section class="sw-card">' +
      '<div class="sw-card-head"><div><h2 class="sw-card-title">账号列表</h2>' +
      '<p class="sw-card-desc">数据目录：<span class="sw-code">' + SW.esc(scan.dataDir) + '</span></p></div>' +
      '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="rescan"' + (busy ? ' disabled' : '') + '>' +
      (busy ? '<span class="sw-spin" aria-hidden="true"></span>' : SW.icon('refresh', 14)) + '重新扫描</button></div>' +
      SW.accountTableHtml(accounts, scan.current ? scan.current.uid : null) +
      '</section>';

    // 选择源/目标
    var oldAcc = SW.state.getAccount(oldUid);
    var newAcc = SW.state.getAccount(newUid);
    var currentUid = scan.current ? scan.current.uid : null;

    var sourceOptions = accounts
      .map(function (a) {
        return '<option value="' + SW.esc(a.uid) + '"' + (a.uid === oldUid ? ' selected' : '') + '>' + SW.esc(accountLabel(a)) + '</option>';
      })
      .join('');
    var targetOptions = accounts
      .map(function (a) {
        var dis = a.uid === oldUid ? ' disabled' : '';
        return '<option value="' + SW.esc(a.uid) + '"' + (a.uid === newUid ? ' selected' : '') + dis + '>' + SW.esc(accountLabel(a)) + '</option>';
      })
      .join('');

    var sameUid = !oldUid || !newUid || oldUid === newUid;

    html +=
      '<section class="sw-card">' +
      '<div class="sw-section-head"><div><div class="sw-section-title">选择迁出与迁入账号</div>' +
      '<div class="sw-section-sub">把「源账号」的本地会话、空间与自动化记录迁移到「目标账号」，通常选择当前登录的账号作为目标。</div></div></div>' +
      '<div class="sw-select-grid">' +
      '<div class="sw-select-card">' +
      '<div class="sw-select-card-head"><span class="sw-select-card-title">' + SW.icon('arrow-left', 15) + '源账号（迁出）</span></div>' +
      '<select class="sw-select" data-role="source" aria-label="源账号">' + sourceOptions + '</select>' +
      '<div class="sw-select-hint" data-role="source-hint">' + SW.esc(oldAcc ? accountCountsLine(oldAcc) : '请选择要迁出的账号') + '</div>' +
      '</div>' +
      '<div class="sw-select-arrow" aria-hidden="true"><button type="button" class="sw-swap-btn" data-action="swap" title="交换源账号与目标账号" aria-label="交换源账号与目标账号">' + SW.icon('swap', 16) + '</button></div>' +
      '<div class="sw-select-card is-target">' +
      '<div class="sw-select-card-head"><span class="sw-select-card-title">' + SW.icon('arrow-right', 15) + '目标账号（迁入）</span>' +
      (newUid && newUid === currentUid ? '<span class="sw-pill sw-pill-accent">当前登录</span>' : '') + '</div>' +
      '<select class="sw-select" data-role="target" aria-label="目标账号">' + targetOptions + '</select>' +
      '<div class="sw-select-hint" data-role="target-hint">' + SW.esc(newAcc ? accountCountsLine(newAcc) : '请选择接收数据的账号') + '</div>' +
      '</div>' +
      '</div>' +
      (sameUid && oldUid && newUid
        ? '<div class="sw-banner sw-banner-warn sw-mt-12"><span class="sw-banner-ico">' + SW.icon('alert', 16) + '</span><div class="sw-banner-body"><div class="sw-banner-text">源账号与目标账号不能相同。</div></div></div>'
        : '') +
      (buildError
        ? '<div class="sw-mt-12">' + SW.bannerHtml('danger', '无法生成迁移预览', SW.esc(buildError.message) + (buildError.code ? ' <span class="sw-faint">(' + SW.esc(buildError.code) + ')</span>' : '')) + '</div>'
        : '') +
      '<div class="sw-actions-row sw-mt-12">' +
      '<button type="button" class="sw-btn sw-btn-primary sw-btn-lg" data-action="build-plan"' + (sameUid || building ? ' disabled' : '') + '>' +
      (building ? '<span class="sw-spin" aria-hidden="true"></span>正在生成预览…' : SW.icon('play', 15) + '生成迁移预览') + '</button>' +
      '<span class="sw-spacer"></span>' +
      '<button type="button" class="sw-btn sw-btn-secondary" data-action="open-data">' + SW.icon('folder-open', 15) + '打开数据目录</button>' +
      '</div>' +
      '</section>';

    // 说明
    html += SW.bannerHtml(
      'info',
      '迁移只处理本地任务归属',
      '不会修改或读取 WorkBuddy 的登录凭据、令牌与密钥文件；云端会话随原账号保留，不会被迁移。迁移前会自动创建完整备份，可随时恢复。'
    );

    return html;
  }

  // ---------------------------------------------------------------------------
  // 渲染：预览
  // ---------------------------------------------------------------------------

  function renderPreview() {
    if (!plan) return renderSelect();
    var oldAcc = SW.state.getAccount(plan.oldUid) || { uid: plan.oldUid };
    var newAcc = SW.state.getAccount(plan.newUid) || { uid: plan.newUid };
    var currentUid = SW.state.currentUid();
    var exp = plan.expected || {};
    var html = '';

    if (previewError) {
      var hint =
        previewError.code === 'PLAN_CHANGED'
          ? '数据在生成预览后发生了变化。请返回上一步重新扫描并生成新的预览，再执行迁移。'
          : previewError.message;
      html += SW.bannerHtml(
        'danger',
        previewError.code === 'PLAN_CHANGED' ? '数据已发生变化' : '上次迁移未完成',
        SW.esc(hint) + (previewError.code ? ' <span class="sw-faint">(' + SW.esc(previewError.code) + ')</span>' : '')
      );
    }

    // 路线
    html +=
      '<section class="sw-card">' +
      '<div class="sw-card-head"><div><h2 class="sw-card-title">迁移路线</h2>' +
      '<p class="sw-card-desc">请再次确认源账号与目标账号是否选择正确。</p></div>' +
      '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="rescan-preview">' + SW.icon('refresh', 14) + '重新扫描</button></div>' +
      '<div class="sw-route">' +
      SW.identityHtml(oldAcc) +
      '<span class="sw-route-arrow" aria-hidden="true">' + SW.icon('arrow-right', 20) + '</span>' +
      SW.identityHtml(newAcc, { pills: newAcc.uid === currentUid ? '<span class="sw-pill sw-pill-accent">当前登录</span>' : '' }) +
      '</div>' +
      '</section>';

    // 预计迁移
    function stat(label, value, sub) {
      return (
        '<div class="sw-stat"><div class="sw-stat-label">' + SW.esc(label) + '</div>' +
        '<div class="sw-stat-value">' + SW.fmtNum(value || 0) + '</div>' +
        (sub ? '<div class="sw-stat-sub">' + SW.esc(sub) + '</div>' : '') + '</div>'
      );
    }

    html +=
      '<section class="sw-card">' +
      '<div class="sw-card-head"><div><h2 class="sw-card-title">预计迁移的记录</h2>' +
      '<p class="sw-card-desc">以下为即将变动归属的数据量；云端会话保留在原账号，不在此列。</p></div></div>' +
      '<div class="sw-stat-grid">' +
      stat('本地会话', exp.sessionsLocal, '归属改为目标账号') +
      stat('云端会话（保留）', exp.sessionsCloudStay, '不迁移') +
      stat('空间', exp.spaces, '归属改为目标账号') +
      stat('自动化', exp.automations, '归属改为目标账号') +
      stat('自动化投递队列', exp.automationDeliveryOutbox) +
      stat('模型切换事件', exp.sessionModelSwitchEvents) +
      '</div>' +
      '</section>';

    // 文件动作
    if (plan.fileActions && plan.fileActions.length) {
      html +=
        '<section class="sw-card">' +
        '<div class="sw-card-head"><div><h2 class="sw-card-title">个人目录文件处理</h2>' +
        '<p class="sw-card-desc">目标账号个人目录中不存在同名文件时复制；可合并的文件会合并；冲突文件按标记保留目标版本。</p></div></div>' +
        SW.fileActionsHtml(plan.fileActions) +
        (plan.fileConflicts
          ? '<div class="sw-muted sw-small sw-mt-8">检测到 ' + SW.fmtNum(plan.fileConflicts) + ' 个同名冲突文件，处理方式见上方标记。</div>'
          : '') +
        '</section>';
    }

    // 警告
    if (plan.warnings && plan.warnings.length) {
      html += plan.warnings
        .map(function (w) {
          return SW.bannerHtml(
            'warn',
            w.message || '提示',
            w.code ? '<span class="sw-faint sw-small">' + SW.esc(w.code) + '</span>' : ''
          );
        })
        .join('');
    }

    // 确认勾选
    html +=
      '<section class="sw-card">' +
      '<div class="sw-card-head"><div><h2 class="sw-card-title">执行前确认</h2>' +
      '<p class="sw-card-desc">迁移期间会短暂修改 WorkBuddy 数据文件，请先退出 WorkBuddy。</p></div></div>' +
      '<div class="sw-check-list">' +
      '<label class="sw-check"><input type="checkbox" data-role="check-quit"' + (confirmedQuit ? ' checked' : '') + '>' +
      '<span class="sw-check-box" aria-hidden="true">' + SW.icon('check', 13) + '</span>' +
      '<span class="sw-check-text"><span class="sw-check-title">我已完全退出 WorkBuddy（包括托盘与后台进程）</span>' +
      '<span class="sw-check-desc">迁移期间如果 WorkBuddy 正在运行，可能造成数据库写入冲突。</span></span></label>' +
      '<label class="sw-check"><input type="checkbox" data-role="check-confirm"' + (confirmedCheck ? ' checked' : '') + '>' +
      '<span class="sw-check-box" aria-hidden="true">' + SW.icon('check', 13) + '</span>' +
      '<span class="sw-check-text"><span class="sw-check-title">我已确认源账号与目标账号选择正确</span>' +
      '<span class="sw-check-desc">理解云端会话不会迁移，且迁移前会自动创建完整备份。</span></span></label>' +
      '</div>' +
      '<div class="sw-actions-row sw-mt-12">' +
      '<button type="button" class="sw-btn sw-btn-secondary" data-action="back-to-select">' + SW.icon('arrow-left', 15) + '返回修改</button>' +
      '<span class="sw-spacer"></span>' +
      '<button type="button" class="sw-btn sw-btn-primary sw-btn-lg" data-action="confirm-migrate"' + (confirmedQuit && confirmedCheck ? '' : ' disabled') + '>' +
      SW.icon('play', 15) + '确认迁移</button>' +
      '</div>' +
      '</section>';

    return html;
  }

  // ---------------------------------------------------------------------------
  // 渲染：执行中 / 完成
  // ---------------------------------------------------------------------------

  function renderDone() {
    if (!result) return renderSelect();
    var res = result;
    var oldAcc = SW.state.getAccount(plan ? plan.oldUid : null) || { uid: plan ? plan.oldUid : '', nickname: null };
    var newAcc = SW.state.getAccount(plan ? plan.newUid : null) || { uid: plan ? plan.newUid : '', nickname: null };
    var hasUnexpected = (res.leftover || []).some(function (r) { return !r.expected; });
    var hasErrors = res.partialErrors && res.partialErrors.length > 0;
    var warn = hasUnexpected || hasErrors;
    var html = '';

    html +=
      '<section class="sw-card">' +
      '<div class="sw-result-hero">' +
      '<span class="sw-result-badge' + (warn ? ' is-warn' : '') + '" aria-hidden="true">' + SW.icon(warn ? 'alert' : 'check', 22) + '</span>' +
      '<div><div class="sw-result-title">' + (warn ? '迁移完成，但有需要注意的事项' : '迁移完成') + '</div>' +
      '<div class="sw-result-sub">' + SW.esc((oldAcc.nickname || SW.shortUid(oldAcc.uid || '')) + ' → ' + (newAcc.nickname || SW.shortUid(newAcc.uid || ''))) +
      ' · 用时 ' + SW.esc(SW.fmtDuration(res.durationMs)) + '</div></div>' +
      '</div>' +
      '<div class="sw-muted sw-small sw-mt-12">备份位置：<span class="sw-code">' + SW.esc(res.backupDir) + '</span></div>' +
      '</section>';

    if (hasErrors) {
      html += SW.bannerHtml(
        'danger',
        '部分步骤出现错误',
        res.partialErrors.map(function (e) { return '<div>' + SW.esc(e) + '</div>'; }).join('')
      );
    }

    if (res.warnings && res.warnings.length) {
      html += SW.bannerHtml(
        'warn',
        '迁移提示',
        res.warnings.map(function (w) { return '<div>' + SW.esc(w) + '</div>'; }).join('')
      );
    }

    // 数据库行数
    var dbKeys = res.dbRows ? Object.keys(res.dbRows) : [];
    html +=
      '<section class="sw-card">' +
      '<div class="sw-card-head"><div><h2 class="sw-card-title">数据库记录变更</h2>' +
      '<p class="sw-card-desc">归属改为目标账号的记录数量。</p></div></div>';
    if (dbKeys.length) {
      html +=
        '<div class="sw-stat-grid">' +
        dbKeys
          .map(function (k) {
            return (
              '<div class="sw-stat"><div class="sw-stat-label sw-file-path">' + SW.esc(k) + '</div>' +
              '<div class="sw-stat-value">' + SW.fmtNum(res.dbRows[k]) + '</div></div>'
            );
          })
          .join('') +
        '</div>';
    } else {
      html += '<div class="sw-muted sw-small">没有需要变更归属的数据库记录。</div>';
    }
    html += '</section>';

    // 迁移前后账号计数
    function countsRow(label, c, highlight) {
      c = c || {};
      return (
        '<tr' + (highlight ? ' class="is-current"' : '') + '>' +
        '<td>' + SW.esc(label) + '</td>' +
        '<td class="sw-num">' + SW.fmtNum(c.sessionsLocal || 0) + '</td>' +
        '<td class="sw-num">' + SW.fmtNum(c.sessionsCloud || 0) + '</td>' +
        '<td class="sw-num">' + SW.fmtNum(c.spaces || 0) + '</td>' +
        '<td class="sw-num">' + SW.fmtNum(c.automations || 0) + '</td>' +
        '<td class="sw-num">' + SW.fmtNum(c.automationDeliveryOutbox || 0) + '</td>' +
        '<td class="sw-num">' + SW.fmtNum(c.sessionModelSwitchEvents || 0) + '</td>' +
        '</tr>'
      );
    }

    html +=
      '<section class="sw-card">' +
      '<div class="sw-card-head"><div><h2 class="sw-card-title">迁移后账号数据量</h2>' +
      '<p class="sw-card-desc">确认源账号本地记录已转出、目标账号已接收。</p></div></div>' +
      '<div class="sw-table-wrap"><table class="sw-table"><thead><tr>' +
      '<th>账号</th><th class="sw-num">本地会话</th><th class="sw-num">云端会话</th>' +
      '<th class="sw-num">空间</th><th class="sw-num">自动化</th><th class="sw-num">投递队列</th><th class="sw-num">模型切换事件</th>' +
      '</tr></thead><tbody>' +
      countsRow('源账号 ' + (oldAcc.nickname || SW.shortUid(oldAcc.uid || '')), res.oldCounts, false) +
      countsRow('目标账号 ' + (newAcc.nickname || SW.shortUid(newAcc.uid || '')), res.newCounts, true) +
      '</tbody></table></div>' +
      '</section>';

    // 文件动作
    if (res.fileActions && res.fileActions.length) {
      html +=
        '<section class="sw-card">' +
        '<div class="sw-card-head"><div><h2 class="sw-card-title">个人目录文件处理结果</h2></div></div>' +
        SW.fileActionsHtml(res.fileActions) +
        '</section>';
    }

    // 残留检查
    if (res.leftover && res.leftover.length) {
      var leftoverRows = res.leftover
        .map(function (r) {
          var cls = r.expected ? '' : ' class="is-unexpected"';
          return (
            '<tr' + cls + '>' +
            '<td><code class="sw-code">' + SW.esc(r.table) + '</code></td>' +
            '<td><code class="sw-code">' + SW.esc(r.column) + '</code></td>' +
            '<td class="sw-num">' + SW.fmtNum(r.count) + '</td>' +
            '<td class="sw-muted">' + (r.expected ? '预期内（保留项）' : '意外残留，请关注') + '</td>' +
            '</tr>'
          );
        })
        .join('');
      html +=
        '<section class="sw-card">' +
        '<div class="sw-card-head"><div><h2 class="sw-card-title">残留检查</h2>' +
        '<p class="sw-card-desc">仍指向源账号的记录（例如云端会话属于预期保留）。</p></div></div>' +
        '<div class="sw-table-wrap"><table class="sw-table sw-leftover-table"><thead><tr>' +
        '<th>数据表</th><th>字段</th><th class="sw-num">数量</th><th>说明</th>' +
        '</tr></thead><tbody>' + leftoverRows + '</tbody></table></div>' +
        '</section>';
    }

    html +=
      '<div class="sw-actions-row">' +
      '<button type="button" class="sw-btn sw-btn-primary" data-action="go-verify">' + SW.icon('verify', 15) + '前往校验</button>' +
      '<button type="button" class="sw-btn sw-btn-secondary" data-action="go-backups">' + SW.icon('backups', 15) + '查看备份</button>' +
      '<button type="button" class="sw-btn sw-btn-secondary" data-action="open-backup">' + SW.icon('folder-open', 15) + '打开备份目录</button>' +
      '<span class="sw-spacer"></span>' +
      '<button type="button" class="sw-btn sw-btn-ghost" data-action="again">再迁移一个账号</button>' +
      '</div>';

    return html;
  }

  function ensureProgressPanel() {
    if (progressPanel) return progressPanel;
    progressPanel = SW.createProgressPanel({
      title: '正在迁移账号数据…',
      stages: SW.MIGRATE_STAGES,
      readyText: '正在准备迁移…'
    });
    return progressPanel;
  }

  // ---------------------------------------------------------------------------
  // 总渲染
  // ---------------------------------------------------------------------------

  function renderActions() {
    if (!actionsEl) return;
    var scanning = SW.store.scanning;
    var html = '';
    if (phase === 'select') {
      html =
        '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="pick-dir">' + SW.icon('folder', 14) + '选择数据目录</button>' +
        '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="rescan"' + (scanning ? ' disabled' : '') + '>' +
        (scanning ? '<span class="sw-spin" aria-hidden="true"></span>' : SW.icon('refresh', 14)) + '重新扫描</button>';
    } else if (phase === 'preview') {
      html = '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="cancel-preview">重新选择账号</button>';
    } else if (phase === 'running') {
      html =
        '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="cancel-op" data-role="header-cancel">' + SW.icon('stop', 14) + '取消迁移</button>';
    } else if (phase === 'done') {
      html = '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="again">' + SW.icon('refresh', 14) + '再迁移一个</button>';
    }
    actionsEl.innerHTML = html;
  }

  function render() {
    if (!panelEl) return;
    var idx = PHASE_INDEX[phase] || 0;
    var body = '';
    if (phase === 'select') body = renderSelect();
    else if (phase === 'preview') body = renderPreview();
    else if (phase === 'running') {
      body = '';
    } else if (phase === 'done') body = renderDone();

    panelEl.innerHTML = SW.stepperHtml(STEPS, idx) + '<div class="sw-stack" data-role="body"></div>';
    var host = panelEl.querySelector('[data-role="body"]');

    if (phase === 'running') {
      var pp = ensureProgressPanel();
      host.appendChild(pp.root);
    } else {
      host.innerHTML = body;
    }
    renderActions();
  }

  // ---------------------------------------------------------------------------
  // 操作
  // ---------------------------------------------------------------------------

  function doBuildPlan() {
    if (building) return;
    ensureSelection();
    if (!oldUid || !newUid || oldUid === newUid) {
      SW.toast('请选择不同的源账号与目标账号', 'warn');
      return;
    }
    building = true;
    buildError = null;
    render();
    SW.api
      .buildPlan(SW.store.dataDir, oldUid, newUid)
      .then(function (p) {
        building = false;
        plan = p;
        previewError = null;
        confirmedQuit = false;
        confirmedCheck = false;
        phase = 'preview';
        render();
        scrollPanelTop();
      })
      .catch(function (err) {
        building = false;
        buildError = SW.api.normalizeError(err);
        render();
      });
  }

  function startMigration() {
    if (phase === 'running') return;
    plan.oldUid = oldUid;
    plan.newUid = newUid;
    phase = 'running';
    previewError = null;
    running = { opId: null, cancelRequested: false, startedAt: Date.now() };
    var pp = ensureProgressPanel();
    pp.reset('正在迁移账号数据…');
    pp.setProgress(0, '正在准备迁移…');
    pp.actionsEl.innerHTML =
      '<button type="button" class="sw-btn sw-btn-secondary" data-action="cancel-op" data-role="cancel-btn">' +
      SW.icon('stop', 14) + '<span data-role="cancel-text">取消迁移</span></button>' +
      '<span class="sw-muted sw-small">迁移期间请不要打开或退出 WorkBuddy。</span>';
    render();
    SW.state.setBusy(true);

    SW.api
      .applyMigration(plan)
      .then(function (res) {
        SW.state.setBusy(false);
        if (!running) return;
        running = null;
        result = res;
        phase = 'done';
        pp.finish('done');
        pp.setProgress(100, '迁移完成', 'done');
        pp.pushLog('迁移完成，用时 ' + SW.fmtDuration(res.durationMs), 'ok');
        if (res.partialErrors && res.partialErrors.length) {
          res.partialErrors.forEach(function (e) {
            pp.pushLog('部分错误：' + e, 'error');
          });
        }
        pp.actionsEl.innerHTML = '';
        SW.state.setLastMigration({
          oldUid: plan.oldUid,
          newUid: plan.newUid,
          at: Date.now()
        });
        SW.toast('迁移完成，已自动创建备份', 'success');
        SW.state.loadScan();
        render();
        scrollPanelTop();
      })
      .catch(function (err) {
        SW.state.setBusy(false);
        var e = SW.api.normalizeError(err);
        if (running) pp.pushLog('迁移失败：' + e.message, 'error');
        running = null;
        if (e.code === 'CANCELLED') {
          pp.finish('cancelled');
          pp.els.msg.textContent = '迁移已取消';
          pp.actionsEl.innerHTML = '';
          phase = 'preview';
          previewError = null;
          confirmedQuit = false;
          confirmedCheck = false;
          SW.toast('迁移已取消', 'info');
          SW.state.loadScan();
          render();
          return;
        }
        pp.finish('error');
        pp.els.msg.textContent = e.message || '迁移失败';
        pp.actionsEl.innerHTML = '';
        phase = 'preview';
        previewError = e;
        SW.state.loadScan();
        render();
        scrollPanelTop();
      });
  }

  function openConfirmModal() {
    if (!plan || phase !== 'preview') return;
    var oldAcc = SW.state.getAccount(oldUid) || { uid: oldUid };
    var newAcc = SW.state.getAccount(newUid) || { uid: newUid };
    var exp = plan.expected || {};
    var body =
      '<div class="sw-stack sw-stack-sm">' +
      '<div class="sw-route">' + SW.identityHtml(oldAcc, { small: true, copy: false }) +
      '<span class="sw-route-arrow" aria-hidden="true">' + SW.icon('arrow-right', 16) + '</span>' +
      SW.identityHtml(newAcc, { small: true, copy: false }) + '</div>' +
      '<div class="sw-muted sw-small">将迁出本地会话 ' + SW.fmtNum(exp.sessionsLocal || 0) +
      ' 条、空间 ' + SW.fmtNum(exp.spaces || 0) + ' 个、自动化 ' + SW.fmtNum(exp.automations || 0) + ' 条。云端会话保留在原账号。</div>' +
      '<ol class="sw-step-list-compact">' +
      '<li>自动创建完整备份（数据库与个人目录）。</li>' +
      '<li>迁移数据库记录的账号归属。</li>' +
      '<li>按规则复制或合并个人目录文件。</li>' +
      '<li>完成后自动复核并给出校验入口。</li>' +
      '</ol>' +
      '<div class="sw-banner sw-banner-warn"><span class="sw-banner-ico">' + SW.icon('alert', 16) + '</span>' +
      '<div class="sw-banner-body"><div class="sw-banner-text">开始后请不要打开或退出 WorkBuddy，直到迁移结束。</div></div></div>' +
      '</div>';
    SW.modal({
      title: '确认开始迁移？',
      body: body,
      dismissible: true,
      actions: [
        { id: 'cancel', label: '取消', className: 'sw-btn sw-btn-secondary' },
        {
          id: 'start',
          label: '开始迁移',
          className: 'sw-btn sw-btn-primary',
          autofocus: true,
          onClick: function (ctx) {
            ctx.close();
            startMigration();
          }
        }
      ]
    });
  }

  function doCancel() {
    if (!running) return;
    if (running.cancelRequested) return;
    running.cancelRequested = true;
    var pp = ensureProgressPanel();
    pp.pushLog('正在请求取消…');
    var btns = panelEl.querySelectorAll('[data-action="cancel-op"]');
    Array.prototype.forEach.call(btns, function (b) {
      b.disabled = true;
    });
    var cancelText = panelEl.querySelector('[data-role="cancel-text"]');
    if (cancelText) cancelText.textContent = '正在取消…';
    SW.api
      .cancelOperation()
      .then(function (ok) {
        if (!ok) {
          if (running) running.cancelRequested = false;
          SW.toast('当前没有可取消的操作', 'info');
        } else {
          pp.els.msg.textContent = '正在取消…';
        }
      })
      .catch(function (err) {
        if (running) running.cancelRequested = false;
        SW.errToast(err);
      })
      .then(function () {
        if (running && running.cancelRequested) {
          // 仍等待后端结束并返回结果
        }
      });
  }

  function scrollPanelTop() {
    var scroller = document.querySelector('.sw-main-inner');
    if (scroller) scroller.scrollTop = 0;
  }

  function onPanelClick(e) {
    var btn = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!btn || btn.disabled) return;
    var action = btn.getAttribute('data-action');
    if (action === 'rescan') {
      SW.state.loadScan();
    } else if (action === 'rescan-preview' || action === 'cancel-preview') {
      if (phase === 'running') return;
      resetToSelect({ keepSelection: action === 'rescan-preview' });
      SW.state.loadScan();
    } else if (action === 'pick-dir') {
      if (SW.bus.emit) SW.bus.emit('request-pick-dir');
    } else if (action === 'open-data') {
      var dir = SW.state.resolveDirPath();
      if (!dir) {
        SW.toast('尚未找到数据目录', 'warn');
        return;
      }
      SW.api.openPath(dir, SW.store.dataDir).catch(function (err) {
        SW.errToast(err);
      });
    } else if (action === 'swap') {
      if (!oldUid || !newUid) return;
      var t = oldUid;
      oldUid = newUid;
      newUid = t;
      buildError = null;
      render();
    } else if (action === 'build-plan') {
      doBuildPlan();
    } else if (action === 'back-to-select') {
      resetToSelect({ keepSelection: true });
      SW.state.loadScan();
    } else if (action === 'confirm-migrate') {
      if (!confirmedQuit || !confirmedCheck) return;
      openConfirmModal();
    } else if (action === 'cancel-op') {
      doCancel();
    } else if (action === 'go-verify') {
      if (SW.switchTab) SW.switchTab('verify');
    } else if (action === 'go-backups') {
      if (SW.switchTab) SW.switchTab('backups');
    } else if (action === 'open-backup') {
      if (result && result.backupDir) {
        SW.api.openPath(result.backupDir, SW.store.dataDir).catch(function (err) {
          SW.errToast(err);
        });
      }
    } else if (action === 'again') {
      resetToSelect();
      SW.state.loadScan();
      scrollPanelTop();
    }
  }

  function onPanelChange(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var role = t.getAttribute('data-role');
    if (role === 'source') {
      oldUid = t.value;
      if (newUid === oldUid) {
        // 自动为源账号之外另选一个目标
        var list = (SW.store.scan && SW.store.scan.accounts) || [];
        newUid = null;
        for (var i = 0; i < list.length; i++) {
          if (list[i].uid !== oldUid) {
            newUid = list[i].uid;
            break;
          }
        }
      }
      buildError = null;
      render();
    } else if (role === 'target') {
      newUid = t.value;
      if (oldUid === newUid) oldUid = null;
      buildError = null;
      render();
    } else if (role === 'check-quit') {
      confirmedQuit = !!t.checked;
      updateConfirmButton();
    } else if (role === 'check-confirm') {
      confirmedCheck = !!t.checked;
      updateConfirmButton();
    }
  }

  function updateConfirmButton() {
    var btn = panelEl && panelEl.querySelector('[data-action="confirm-migrate"]');
    if (btn) btn.disabled = !(confirmedQuit && confirmedCheck);
  }

  function bindOnce() {
    if (listenersBound) return;
    listenersBound = true;
    SW.api.onMigrationProgress(function (p) {
      if (phase !== 'running' || !running || !p) return;
      if (!running.opId && p.operationId) running.opId = p.operationId;
      else if (running.opId && p.operationId && p.operationId !== running.opId) return;
      var pp = ensureProgressPanel();
      pp.setProgress(p.percent, p.message, p.stage);
      var text = (p.stage ? '[' + p.stage + '] ' : '') + (p.message || '');
      pp.pushLog(text);
    });
    SW.bus.on('scan', function () {
      if (phase === 'select') render();
    });
    SW.bus.on('request-pick-dir', function () {
      handlePickDir();
    });
  }

  function handlePickDir() {
    if (!SW.state) return;
    SW.api
      .pickFolder()
      .then(function (folder) {
        if (!folder) return;
        return SW.state.setDataDir(folder);
      })
      .catch(function (err) {
        SW.errToast(err);
      });
  }

  view.init = function () {
    bindOnce();
  };

  view.mount = function (panel, actions) {
    panelEl = panel;
    actionsEl = actions;
    if (panelEl && !panelEl.__swMigrateBound) {
      panelEl.__swMigrateBound = true;
      panelEl.addEventListener('click', onPanelClick);
      panelEl.addEventListener('change', onPanelChange);
    }
    if (actionsEl && !actionsEl.__swMigrateBound) {
      actionsEl.__swMigrateBound = true;
      actionsEl.addEventListener('click', onPanelClick);
    }
    render();
  };

  view.onShow = function () {
    if (!panelEl) return;
    if (!SW.store.scan && !SW.store.scanning) {
      SW.state.loadScan();
    } else {
      render();
    }
  };

  view.onDataDirChanged = function () {
    if (phase !== 'running') {
      resetToSelect();
    }
  };

  view.refresh = function () {
    render();
  };

  // 供账号页跳转：预设源/目标并进入预览
  view.presetAccounts = function (old_uid, new_uid) {
    oldUid = old_uid || null;
    newUid = new_uid || null;
    phase = 'select';
    plan = null;
    result = null;
    buildError = null;
    previewError = null;
    confirmedQuit = false;
    confirmedCheck = false;
    SW.state.loadScan().then(function () {
      ensureSelection();
      render();
      if (oldUid && newUid && oldUid !== newUid) {
        // 自动生成预览
        setTimeout(function () { doBuildPlan(); }, 0);
      }
    });
  };

  SW.views.migrate = view;
})();
