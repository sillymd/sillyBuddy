/* 迁移校验：对比源账号与目标账号的数据数量、检查遗留记录，生成校验报告。 */
(function () {
  'use strict';

  var SW = (window.SW = window.SW || {});
  SW.views = SW.views || {};

  var view = {
    id: 'verify',
    title: '迁移校验',
    subtitle: '检查最近一次迁移后两个账号的数据归属是否一致',
    icon: 'verify'
  };

  var panelEl = null;
  var actionsEl = null;

  var oldUid = null;
  var newUid = null;
  var loading = false;
  var report = null;
  var error = null;
  var lastAutoKey = null;
  var listenersBound = false;

  function accountLabel(acc) {
    if (!acc) return '';
    var name = acc.nickname ? String(acc.nickname).trim() : '';
    return name ? name + '（' + SW.shortUid(acc.uid) + '）' : acc.uid;
  }

  function uidLabel(uid) {
    var acc = SW.state.getAccount(uid);
    if (acc) return accountLabel(acc);
    return uid;
  }

  function accountOptions(selected) {
    var scan = SW.store.scan;
    var accounts = (scan && scan.accounts) || [];
    var seen = {};
    var opts = [];
    accounts.forEach(function (a) {
      seen[a.uid] = true;
      opts.push({ uid: a.uid, label: accountLabel(a) });
    });
    // 若已选账号不在扫描列表中（例如手工数据），仍保留为选项
    if (selected && !seen[selected]) {
      opts.push({ uid: selected, label: selected });
    }
    return opts
      .map(function (o) {
        return (
          '<option value="' + SW.esc(o.uid) + '"' + (o.uid === selected ? ' selected' : '') + '>' +
          SW.esc(o.label) + '</option>'
        );
      })
      .join('');
  }

  function ensureSelection() {
    var scan = SW.store.scan;
    var accounts = (scan && scan.accounts) || [];
    var uids = accounts.map(function (a) { return a.uid; });
    var last = SW.store.lastMigration;
    var current = SW.state.currentUid();

    if (newUid && uids.length && uids.indexOf(newUid) < 0) newUid = null;
    if (oldUid && uids.length && uids.indexOf(oldUid) < 0) oldUid = null;

    if (!newUid) {
      if (last && last.newUid && (!uids.length || uids.indexOf(last.newUid) >= 0)) newUid = last.newUid;
      else if (current && uids.indexOf(current) >= 0) newUid = current;
    }
    if (!oldUid) {
      if (last && last.oldUid && last.oldUid !== newUid && (!uids.length || uids.indexOf(last.oldUid) >= 0)) {
        oldUid = last.oldUid;
      } else {
        for (var i = 0; i < accounts.length; i++) {
          if (accounts[i].uid !== newUid) {
            oldUid = accounts[i].uid;
            break;
          }
        }
      }
    }
    if (oldUid && oldUid === newUid) {
      oldUid = null;
      for (var j = 0; j < accounts.length; j++) {
        if (accounts[j].uid !== newUid) {
          oldUid = accounts[j].uid;
          break;
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 渲染
  // ---------------------------------------------------------------------------

  function renderForm() {
    ensureSelection();
    var canRun = !!oldUid && !!newUid && oldUid !== newUid && !loading;
    var last = SW.store.lastMigration;
    var lastNote = '';
    if (last && last.oldUid && last.newUid) {
      lastNote =
        '<p class="sw-card-desc sw-mt-8">最近一次迁移：' + SW.esc(uidLabel(last.oldUid)) + ' → ' +
        SW.esc(uidLabel(last.newUid)) +
        (last.at ? '（' + SW.esc(SW.fmtDateTime(last.at)) + '）' : '') + '</p>';
    }
    return (
      '<section class="sw-card" aria-label="校验范围">' +
      '<h2 class="sw-card-title">选择要校验的账号</h2>' +
      '<p class="sw-card-desc">校验只读取数据，不会修改任何内容。通常在迁移完成后立即校验一次。</p>' +
      '<div class="sw-form-row sw-mt-12">' +
      '<div class="sw-field">' +
      '<label class="sw-label" for="verify-old">源账号（迁出方）</label>' +
      '<select class="sw-select" id="verify-old" data-role="verify-old"' + (loading ? ' disabled' : '') + '>' +
      (oldUid ? '' : '<option value="">请选择源账号</option>') +
      accountOptions(oldUid) +
      '</select>' +
      '</div>' +
      '<div class="sw-field">' +
      '<label class="sw-label" for="verify-new">目标账号（迁入方）</label>' +
      '<select class="sw-select" id="verify-new" data-role="verify-new"' + (loading ? ' disabled' : '') + '>' +
      (newUid ? '' : '<option value="">请选择目标账号</option>') +
      accountOptions(newUid) +
      '</select>' +
      '</div>' +
      '<button type="button" class="sw-btn sw-btn-primary" data-action="run-verify"' + (canRun ? '' : ' disabled') + '>' +
      (loading ? '<span class="sw-spin" aria-hidden="true"></span>正在校验…' : SW.icon('shield', 15) + '开始校验') +
      '</button>' +
      '</div>' +
      (oldUid && newUid && oldUid === newUid
        ? '<div class="sw-mt-12">' + SW.bannerHtml('warn', '', '源账号与目标账号不能相同，请重新选择。') + '</div>'
        : '') +
      lastNote +
      '</section>'
    );
  }

  function statusInfo(status) {
    if (status === 'pass') return { text: '通过', cls: 'sw-status-pass', icon: 'check' };
    if (status === 'warn') return { text: '警告', cls: 'sw-status-warn', icon: 'alert' };
    return { text: '失败', cls: 'sw-status-fail', icon: 'x' };
  }

  function countsKvHtml(c) {
    c = c || {};
    function row(label, value) {
      return '<dt>' + SW.esc(label) + '</dt><dd>' + SW.esc(value) + '</dd>';
    }
    return (
      '<dl class="sw-kv">' +
      row('本地会话', SW.fmtNum(c.sessionsLocal || 0)) +
      row('云端会话', SW.fmtNum(c.sessionsCloud || 0)) +
      row('其他会话', SW.fmtNum(c.sessionsOther || 0)) +
      row('空间', SW.fmtNum(c.spaces || 0)) +
      row('自动化', SW.fmtNum(c.automations || 0)) +
      row('自动化投递队列', SW.fmtNum(c.automationDeliveryOutbox || 0)) +
      row('模型切换事件', SW.fmtNum(c.sessionModelSwitchEvents || 0)) +
      row('个人目录', c.personalDir ? '存在' : '无') +
      row('storage 个人目录', c.storagePersonalDir ? '存在' : '无') +
      row('侧栏快照', c.sidebarSnapshot ? '存在' : '无') +
      '</dl>'
    );
  }

  function renderReportBody() {
    if (loading) {
      return (
        '<div class="sw-card sw-current-card">' +
        '<div class="sw-identity"><span class="sw-spin" aria-hidden="true"></span></div>' +
        '<div class="sw-identity-text"><div class="sw-identity-name">正在校验迁移结果…</div>' +
        '<div class="sw-faint sw-small">正在对比两个账号的数据记录与文件状态。</div></div>' +
        '</div>'
      );
    }
    if (error) {
      return (
        SW.bannerHtml(
          'danger',
          '校验失败：' + error.message,
          '错误代码：<code>' + SW.esc(error.code || 'UNKNOWN') + '</code>',
          '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="run-verify">' + SW.icon('refresh', 14) + '重试</button>'
        )
      );
    }
    if (!report) {
      return (
        '<div class="sw-report-placeholder">' +
        '<strong>尚未生成校验报告</strong>' +
        '<span>选择源账号与目标账号后点击「开始校验」。校验会检查两个账号当前的数据数量、遗留记录以及关键一致性项。</span>' +
        '</div>'
      );
    }

    var items = report.items || [];
    var failCount = items.filter(function (it) { return it.status === 'fail'; }).length;
    var warnCount = items.filter(function (it) { return it.status === 'warn'; }).length;
    var bannerKind = report.ok ? 'success' : failCount > 0 ? 'danger' : 'warn';
    var bannerTitle = report.ok ? '校验通过' : failCount > 0 ? '校验未通过' : '校验完成，存在警告';

    var html = '';
    html +=
      '<section class="sw-card" aria-label="校验结论">' +
      '<div class="sw-verify-summary">' +
      '<div class="sw-banner sw-banner-' + bannerKind + '">' +
      '<span class="sw-banner-ico">' + SW.icon(bannerKind === 'success' ? 'check' : 'alert', 16) + '</span>' +
      '<div class="sw-banner-body">' +
      '<div class="sw-banner-title">' + SW.esc(bannerTitle) + '</div>' +
      '<div class="sw-banner-text">' + SW.esc(report.summary || '') +
      (failCount || warnCount
        ? '（通过 ' + (items.length - failCount - warnCount) + ' 项，警告 ' + warnCount + ' 项，失败 ' + failCount + ' 项）'
        : '') +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="sw-current-meta sw-mt-12">' +
      '<span>源账号：' + SW.esc(uidLabel(report.oldUid)) + '</span>' +
      '<span>目标账号：' + SW.esc(uidLabel(report.newUid)) + '</span>' +
      '<span>生成时间：' + SW.esc(SW.fmtDateTime(report.generatedAt)) + '</span>' +
      '</div>' +
      '<div class="sw-actions-row sw-mt-12">' +
      '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="copy-report">' + SW.icon('copy', 14) + '复制报告</button>' +
      '</div>' +
      '</section>';

    // 一致性检查项
    html += '<div class="sw-section-head"><div><h2 class="sw-section-title">检查项</h2>' +
      '<p class="sw-section-sub">共 ' + items.length + ' 项检查。</p></div></div>';
    html +=
      '<div class="sw-card">' +
      '<div class="sw-table-wrap sw-table-wrap-plain">' +
      '<table class="sw-table sw-verify-table">' +
      '<thead><tr><th>检查项</th><th>状态</th><th>说明</th></tr></thead><tbody>' +
      items
        .map(function (it) {
          var s = statusInfo(it.status);
          return (
            '<tr>' +
            '<td><div>' + SW.esc(it.label || it.key) + '</div><span class="sw-verify-item-key">' + SW.esc(it.key) + '</span></td>' +
            '<td class="sw-status-cell"><span class="sw-status ' + s.cls + '">' + SW.icon(s.icon, 14) + SW.esc(s.text) + '</span></td>' +
            '<td class="sw-verify-detail">' + SW.esc(it.detail || '—') + '</td>' +
            '</tr>'
          );
        })
        .join('') +
      '</tbody></table>' +
      '</div>' +
      '</div>';

    // 数量对比
    var oldAcc = SW.state.getAccount(report.oldUid) || { uid: report.oldUid };
    var newAcc = SW.state.getAccount(report.newUid) || { uid: report.newUid };
    html += '<div class="sw-section-head"><div><h2 class="sw-section-title">数据数量对比</h2>' +
      '<p class="sw-section-sub">迁移完成后，源账号的相关数据应已归入目标账号。</p></div></div>';
    html +=
      '<div class="sw-verify-counts">' +
      '<div class="sw-card">' +
      SW.identityHtml(oldAcc, { small: true, pills: '<span class="sw-pill sw-pill-neutral">源账号</span>' }) +
      '<div class="sw-mt-12">' + countsKvHtml(report.oldCounts) + '</div>' +
      '</div>' +
      '<div class="sw-card">' +
      SW.identityHtml(newAcc, { small: true, pills: '<span class="sw-pill sw-pill-accent">目标账号</span>' }) +
      '<div class="sw-mt-12">' + countsKvHtml(report.newCounts) + '</div>' +
      '</div>' +
      '</div>';

    // 遗留记录
    var leftover = report.leftover || [];
    html += '<div class="sw-section-head"><div><h2 class="sw-section-title">遗留记录检查</h2>' +
      '<p class="sw-section-sub">仍属于源账号的数据行，以及它们是否符合预期（例如云端会话通常保留在源账号）。</p></div></div>';
    if (!leftover.length) {
      html += SW.emptyHtml({
        illustration: 'db',
        title: '没有遗留记录',
        text: '源账号名下已没有需要关注的本地数据记录。'
      });
    } else {
      html +=
        '<div class="sw-card">' +
        '<div class="sw-table-wrap sw-table-wrap-plain">' +
        '<table class="sw-table sw-leftover-table">' +
        '<thead><tr><th>数据表</th><th>列</th><th class="sw-num">剩余行数</th><th>判定</th></tr></thead><tbody>' +
        leftover
          .map(function (r) {
            return (
              '<tr' + (r.expected ? '' : ' class="is-unexpected"') + '>' +
              '<td><code>' + SW.esc(r.table) + '</code></td>' +
              '<td><code>' + SW.esc(r.column) + '</code></td>' +
              '<td class="sw-num">' + SW.fmtNum(r.count) + '</td>' +
              '<td>' +
              (r.expected
                ? '<span class="sw-pill sw-pill-ok">预期</span>'
                : '<span class="sw-pill sw-pill-warn">非预期</span>') +
              '</td>' +
              '</tr>'
            );
          })
          .join('') +
        '</tbody></table>' +
        '</div>' +
        '</div>';
    }

    return html;
  }

  function renderActions() {
    if (!actionsEl) return;
    actionsEl.innerHTML =
      '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="run-verify"' +
      (!loading && oldUid && newUid && oldUid !== newUid ? '' : ' disabled') + '>' +
      (loading ? '<span class="sw-spin" aria-hidden="true"></span>正在校验…' : SW.icon('shield', 14) + '重新校验') + '</button>';
  }

  function render() {
    if (!panelEl) return;
    panelEl.innerHTML = renderForm() + '<div class="sw-stack" data-role="report">' + renderReportBody() + '</div>';
    renderActions();
  }

  // ---------------------------------------------------------------------------
  // 操作
  // ---------------------------------------------------------------------------

  function runVerify() {
    if (loading) return;
    ensureSelection();
    if (!oldUid || !newUid) {
      SW.toast('请选择源账号与目标账号', 'warn');
      return;
    }
    if (oldUid === newUid) {
      SW.toast('源账号与目标账号不能相同', 'warn');
      return;
    }
    loading = true;
    error = null;
    render();
    SW.api
      .verifyMigration(SW.store.dataDir, oldUid, newUid)
      .then(function (rep) {
        loading = false;
        report = rep;
        error = null;
        render();
      })
      .catch(function (err) {
        loading = false;
        error = SW.api.normalizeError(err);
        render();
      });
  }

  function reportText() {
    if (!report) return '';
    var lines = [];
    lines.push('SillyWorkbuddy 迁移校验报告');
    lines.push('生成时间：' + SW.fmtDateTime(report.generatedAt));
    lines.push('源账号：' + report.oldUid);
    lines.push('目标账号：' + report.newUid);
    lines.push('结论：' + (report.ok ? '通过' : '未通过') + ' — ' + (report.summary || ''));
    lines.push('');
    lines.push('[检查项]');
    (report.items || []).forEach(function (it) {
      var s = statusInfo(it.status);
      lines.push('- [' + s.text + '] ' + (it.label || it.key) + ' (' + it.key + ')：' + (it.detail || ''));
    });
    lines.push('');
    lines.push('[遗留记录]');
    (report.leftover || []).forEach(function (r) {
      lines.push('- ' + r.table + '.' + r.column + '：' + r.count + ' 行（' + (r.expected ? '预期' : '非预期') + '）');
    });
    return lines.join('\n');
  }

  function copyReport() {
    if (!report) return;
    SW.copyText(reportText()).then(function (ok) {
      if (ok) SW.toast('校验报告已复制到剪贴板', 'success');
      else SW.toast('复制失败，请手动选择文本复制', 'warn');
    });
  }

  function onChange(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var role = t.getAttribute('data-role');
    if (role === 'verify-old') {
      oldUid = t.value || null;
      error = null;
      render();
    } else if (role === 'verify-new') {
      newUid = t.value || null;
      error = null;
      render();
    }
  }

  function onClick(e) {
    var btn = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!btn || btn.disabled) return;
    var action = btn.getAttribute('data-action');
    if (action === 'run-verify') runVerify();
    else if (action === 'copy-report') copyReport();
  }

  function maybeAutoRun() {
    var last = SW.store.lastMigration;
    if (!last || !last.oldUid || !last.newUid || last.oldUid === last.newUid) return;
    var key = last.oldUid + '->' + last.newUid + '@' + (last.at || 0);
    if (lastAutoKey === key) return;
    lastAutoKey = key;
    oldUid = last.oldUid;
    newUid = last.newUid;
    report = null;
    error = null;
    runVerify();
  }

  function bindOnce() {
    if (listenersBound) return;
    listenersBound = true;
    SW.bus.on('scan', function () {
      if (!panelEl) return;
      // 扫描结果更新后刷新下拉选项；若正在展示报告则不打断
      if (!loading) {
        render();
        if (SW.store.scan && !SW.store.scanning) maybeAutoRun();
      }
    });
    SW.bus.on('last-migration', function () {
      if (!panelEl) return;
      render();
    });
  }

  view.init = function () {
    bindOnce();
  };

  view.mount = function (panel, actions) {
    panelEl = panel;
    actionsEl = actions;
    if (panelEl && !panelEl.__swVerifyBound) {
      panelEl.__swVerifyBound = true;
      panelEl.addEventListener('click', onClick);
      panelEl.addEventListener('change', onChange);
    }
    if (actionsEl && !actionsEl.__swVerifyBound) {
      actionsEl.__swVerifyBound = true;
      actionsEl.addEventListener('click', onClick);
    }
    render();
  };

  view.onShow = function () {
    if (!panelEl) return;
    if (!SW.store.scan && !SW.store.scanning) {
      SW.state.loadScan().then(function () {
        render();
        maybeAutoRun();
      });
    } else {
      render();
      maybeAutoRun();
    }
  };

  view.onDataDirChanged = function () {
    report = null;
    error = null;
    oldUid = null;
    newUid = null;
    lastAutoKey = null;
    render();
  };

  view.refresh = function () {
    render();
  };

  SW.views.verify = view;
})();
