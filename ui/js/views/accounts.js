/* 账号与切换：查看当前登录账号、检测账号切换、引导跳转到迁移向导。 */
(function () {
  'use strict';

  var SW = (window.SW = window.SW || {});
  SW.views = SW.views || {};

  var view = {
    id: 'accounts',
    title: '账号与切换',
    subtitle: '查看当前登录账号，并在你于 WorkBuddy 内切换账号后引导迁移数据',
    icon: 'accounts'
  };

  var panelEl = null;
  var actionsEl = null;

  // 进程检测：null 表示尚未检测
  var runningNames = null;
  var checkingRunning = false;
  var launching = false;

  // 引导式切换监听
  var watch = {
    active: false,
    prevUid: null,
    state: null, // { state: 'starting'|'waiting'|'signedOut'|'changed'|'sameAccountReturned'|'timeout'|'cancelled'|'error', ... }
    starting: false
  };

  var listenersBound = false;

  function uidLabel(uid, nickname) {
    var name = nickname ? String(nickname).trim() : '';
    if (!uid) return '未知账号';
    return name ? name + '（' + SW.shortUid(uid) + '）' : uid;
  }

  function accountLabel(acc) {
    if (!acc) return '未知账号';
    var name = acc.nickname ? String(acc.nickname).trim() : '';
    return name ? name + '（' + SW.shortUid(acc.uid) + '）' : acc.uid;
  }

  // ---------------------------------------------------------------------------
  // 当前账号卡片
  // ---------------------------------------------------------------------------

  function renderRunningPill() {
    if (runningNames === null) {
      return '<span class="sw-pill sw-pill-neutral">' + (checkingRunning ? '正在检查进程…' : '进程状态未知') + '</span>';
    }
    if (runningNames.length) {
      return '<span class="sw-pill sw-pill-ok" title="' + SW.esc(runningNames.join('、')) + '">WorkBuddy 运行中</span>';
    }
    return '<span class="sw-pill sw-pill-neutral">WorkBuddy 未运行</span>';
  }

  function renderCurrentCard() {
    var scan = SW.store.scan;
    var scanning = SW.store.scanning;

    if (!scan) {
      if (SW.store.scanError) {
        var e = SW.store.scanError;
        return SW.errorHtml({
          title: '无法扫描账号数据',
          text: e.message,
          code: e.code,
          actionsHtml:
            '<button type="button" class="sw-btn sw-btn-primary sw-btn-sm" data-action="rescan">' + SW.icon('refresh', 14) + '重试</button>'
        });
      }
      return SW.skeletonRowsHtml(2);
    }

    var current = scan.current;
    if (!current) {
      return SW.emptyHtml({
        illustration: 'accounts',
        title: '未检测到当前登录账号',
        text: '请先在 WorkBuddy 中登录一个账号，然后重新扫描。',
        actionsHtml:
          '<button type="button" class="sw-btn sw-btn-primary sw-btn-sm" data-action="rescan"' + (scanning ? ' disabled' : '') + '>' +
          (scanning ? '<span class="sw-spin" aria-hidden="true"></span>' : SW.icon('refresh', 14)) + '重新扫描</button>' +
          '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="launch"' + (launching ? ' disabled' : '') + '>' +
          SW.icon('play', 14) + '启动 WorkBuddy</button>'
      });
    }

    var pills = '<span class="sw-pill sw-pill-accent">当前登录</span>';
    if (current.inferred) pills += '<span class="sw-pill sw-pill-warn">推断</span>';

    var meta = [];
    if (current.savedAt) meta.push('<span>快照保存于 ' + SW.esc(SW.fmtDateTime(current.savedAt)) + '</span>');
    else meta.push('<span>快照无保存时间</span>');
    if (current.inferred) meta.push('<span>账号快照缺失，当前账号依据最近活动推断</span>');
    else if (!current.snapshotExists) meta.push('<span>未找到 account-snapshot.json</span>');

    var html =
      '<div class="sw-card sw-current-card">' +
      SW.identityHtml(current, { large: true, pills: pills }) +
      '<div class="sw-current-side">' +
      renderRunningPill() +
      '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="launch"' + (launching ? ' disabled' : '') + '>' +
      SW.icon('play', 14) + '启动 WorkBuddy</button>' +
      '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="refresh-status"' + (checkingRunning ? ' disabled' : '') + '>' +
      (checkingRunning ? '<span class="sw-spin" aria-hidden="true"></span>' : SW.icon('refresh', 14)) + '刷新状态</button>' +
      '</div>' +
      '</div>';

    if (current.inferred || !current.snapshotExists) {
      html +=
        '<div class="sw-mt-12">' +
        SW.bannerHtml(
          'warn',
          '当前账号为推断结果',
          '未找到有效的账号快照，当前登录账号是根据最近活动时间推断的。请打开 WorkBuddy 确认登录状态后重新扫描。'
        ) +
        '</div>';
    }
    if (meta.length) {
      html += '<div class="sw-current-meta sw-mt-8">' + meta.join('') + '</div>';
    }
    return html;
  }

  // ---------------------------------------------------------------------------
  // 引导式切换卡片
  // ---------------------------------------------------------------------------

  function watchBoxClass(state) {
    if (state === 'waiting' || state === 'starting') return 'is-waiting';
    if (state === 'changed') return 'is-success';
    if (state === 'signedOut' || state === 'sameAccountReturned' || state === 'timeout') return 'is-warn';
    if (state === 'error') return 'is-danger';
    return '';
  }

  function watchIconHtml(state) {
    if (state === 'waiting' || state === 'starting') {
      return '<span class="sw-pulse" aria-hidden="true"><span class="sw-pulse-dot"></span></span>';
    }
    if (state === 'changed') return SW.icon('check', 16);
    if (state === 'signedOut' || state === 'sameAccountReturned' || state === 'timeout') return SW.icon('alert', 16);
    if (state === 'error') return SW.icon('x', 16);
    return SW.icon('swap', 16);
  }

  function watchContent() {
    var st = watch.state || { state: 'idle' };
    var prev = watch.prevUid;
    var prevLabel = uidLabel(prev, SW.state.getAccount(prev) && SW.state.getAccount(prev).nickname);

    if (st.state === 'starting') {
      return {
        cls: watchBoxClass('starting'),
        title: '正在启动检测…',
        desc: '正在读取当前账号快照。',
        actions: ''
      };
    }
    if (st.state === 'waiting') {
      return {
        cls: watchBoxClass('waiting'),
        title: '正在等待账号切换…',
        desc:
          '当前记录的账号：' + SW.esc(prevLabel) + '。请在 WorkBuddy 中退出当前账号并登录另一个账号，检测会自动继续。',
        actions:
          '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="watch-stop">' +
          SW.icon('stop', 14) + '停止检测</button>'
      };
    }
    if (st.state === 'signedOut') {
      return {
        cls: watchBoxClass('signedOut'),
        title: '已退出登录',
        desc: '检测到已退出之前的账号。请在 WorkBuddy 中登录另一个账号，检测会自动继续。',
        actions:
          '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="watch-stop">' +
          SW.icon('stop', 14) + '停止检测</button>'
      };
    }
    if (st.state === 'changed') {
      var newLabel = uidLabel(st.uid, st.nickname);
      return {
        cls: watchBoxClass('changed'),
        title: '检测到账号已切换',
        desc:
          '已从 ' + SW.esc(prevLabel) + ' 切换到 ' + SW.esc(newLabel) + '。你可以直接把之前账号的数据迁移到这个新账号。',
        actions:
          '<button type="button" class="sw-btn sw-btn-primary sw-btn-sm" data-action="goto-migrate">' +
          '去迁移这个账号的数据' + SW.icon('arrow-right', 14) + '</button>' +
          '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="rescan">' +
          SW.icon('refresh', 14) + '刷新账号列表</button>'
      };
    }
    if (st.state === 'sameAccountReturned') {
      return {
        cls: watchBoxClass('sameAccountReturned'),
        title: '重新登录了同一个账号',
        desc:
          '检测到重新登录的仍是 ' + SW.esc(prevLabel) + '。如果原本想切换账号，请退出后在 WorkBuddy 中登录另一个账号，然后重新开始检测。',
        actions:
          '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="watch-restart">' +
          SW.icon('refresh', 14) + '重新开始检测</button>'
      };
    }
    if (st.state === 'timeout') {
      return {
        cls: watchBoxClass('timeout'),
        title: '检测已超时',
        desc: '等待 5 分钟后仍未检测到新的登录账号，检测已自动结束。需要时可以重新开始检测。',
        actions:
          '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="watch-restart">' +
          SW.icon('refresh', 14) + '重新开始检测</button>'
      };
    }
    if (st.state === 'cancelled') {
      return {
        cls: watchBoxClass('cancelled'),
        title: '已停止检测',
        desc: '账号切换检测已停止，可以随时重新开始。',
        actions: ''
      };
    }
    if (st.state === 'error') {
      return {
        cls: watchBoxClass('error'),
        title: '无法开始检测',
        desc: st.message || '启动检测失败，请稍后重试。',
        actions:
          '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="watch-restart">' +
          SW.icon('refresh', 14) + '重试</button>'
      };
    }
    return {
      cls: '',
      title: '未开始检测',
      desc: '准备好在 WorkBuddy 中切换账号后，点击下方「开始检测切换」。检测只会观察账号快照中的当前账号 ID。',
      actions: ''
    };
  }

  function renderWatchCard() {
    var c = watchContent();
    var stState = watch.state ? watch.state.state : 'idle';
    var startDisabled = !SW.state.currentUid() || watch.starting || watch.active;
    var startBtn =
      '<button type="button" class="sw-btn sw-btn-primary sw-btn-sm" data-action="watch-start"' +
      (startDisabled ? ' disabled' : '') + '>' +
      (watch.starting ? '<span class="sw-spin" aria-hidden="true"></span>' : SW.icon('play', 14)) +
      '开始检测切换</button>';
    var stopBtn =
      '<button type="button" class="sw-btn sw-btn-secondary sw-btn-sm" data-action="watch-stop">' +
      SW.icon('stop', 14) + '停止检测</button>';

    var actionsHtml = '';
    if (watch.active) {
      actionsHtml = c.actions || stopBtn;
    } else if (stState === 'changed') {
      actionsHtml =
        (c.actions || '') +
        '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="watch-restart"' +
        (startDisabled ? ' disabled' : '') + '>' + SW.icon('refresh', 14) + '重新开始检测</button>';
    } else {
      actionsHtml = startBtn;
    }

    return (
      '<section class="sw-card" aria-label="引导式账号切换">' +
      '<h2 class="sw-card-title">引导式账号切换</h2>' +
      '<p class="sw-card-desc">在你切换 WorkBuddy 账号时帮你记住之前的账号，并引导把它的数据迁移到新账号。</p>' +
      '<ol class="sw-guide-list">' +
      '<li>点击「开始检测切换」，本工具会记录当前登录的账号并开始观察。</li>' +
      '<li>在 WorkBuddy 中退出当前账号，然后登录你想迁入数据的另一个账号。</li>' +
      '<li>检测到切换后，点击「去迁移这个账号的数据」，会自动带入源账号与目标账号生成迁移预览。</li>' +
      '</ol>' +
      '<div class="sw-watch-state ' + c.cls + ' sw-mt-12" data-role="watch-state">' +
      '<span class="sw-watch-ico" aria-hidden="true">' + watchIconHtml(stState) + '</span>' +
      '<div class="sw-watch-body">' +
      '<div class="sw-watch-title" aria-live="polite">' + SW.esc(c.title) + '</div>' +
      '<div class="sw-watch-desc">' + c.desc + '</div>' +
      (actionsHtml ? '<div class="sw-watch-actions">' + actionsHtml + '</div>' : '') +
      '</div>' +
      '</div>' +
      '<div class="sw-mt-12">' +
      SW.bannerHtml(
        'info',
        '只读检测，不改动登录信息',
        '切换检测只读取 <code>storage/skeleton/account-snapshot.json</code> 中的账号 ID，不会读取或修改任何登录凭据、令牌或密钥。请在 WorkBuddy 内正常退出并登录。'
      ) +
      '</div>' +
      '</section>'
    );
  }

  // 仅替换 watch 区域，避免整页重绘打断焦点
  function updateWatchArea() {
    if (!panelEl) return;
    var host = panelEl.querySelector('[data-role="watch-card"]');
    if (!host) {
      render();
      return;
    }
    host.innerHTML = renderWatchCard();
  }

  // ---------------------------------------------------------------------------
  // 账号列表
  // ---------------------------------------------------------------------------

  function renderAccountList() {
    var scan = SW.store.scan;
    var scanning = SW.store.scanning;

    if (!scan) {
      if (SW.store.scanError) {
        var e = SW.store.scanError;
        return SW.errorHtml({
          title: '无法扫描账号数据',
          text: e.message,
          code: e.code,
          actionsHtml:
            '<button type="button" class="sw-btn sw-btn-primary sw-btn-sm" data-action="rescan">' + SW.icon('refresh', 14) + '重试</button>'
        });
      }
      return SW.skeletonRowsHtml(2);
    }

    var html = '';
    var warnings = scan.warnings || [];
    if (warnings.length) {
      html +=
        '<div class="sw-mt-12">' +
        SW.bannerHtml('warn', '扫描提示（' + warnings.length + '）', '<ul class="sw-step-list-compact">' +
          warnings.map(function (w) { return '<li>' + SW.esc(w) + '</li>'; }).join('') + '</ul>') +
        '</div>';
    }

    var accounts = scan.accounts || [];
    if (!accounts.length) {
      html +=
        '<div class="sw-mt-12">' +
        SW.emptyHtml({
          illustration: 'accounts',
          title: '没有找到可迁移的账号',
          text: '数据目录中没有检测到账号记录。请确认选择的目录是否正确。'
        }) +
        '</div>';
    } else {
      html +=
        '<div class="sw-section-head sw-mt-12">' +
        '<div><h2 class="sw-section-title">检测到的账号</h2>' +
        '<p class="sw-section-sub">共 ' + SW.fmtNum(accounts.length) + ' 个账号，按最近活动排序。</p></div>' +
        '</div>' +
        SW.accountTableHtml(accounts, SW.state.currentUid());
    }
    return html;
  }

  function renderActions() {
    if (!actionsEl) return;
    var scanning = SW.store.scanning;
    actionsEl.innerHTML =
      '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-action="rescan"' + (scanning ? ' disabled' : '') + '>' +
      (scanning ? '<span class="sw-spin" aria-hidden="true"></span>' : SW.icon('refresh', 14)) + '重新扫描</button>';
  }

  function render() {
    if (!panelEl) return;
    panelEl.innerHTML =
      '<div class="sw-stack">' +
      '<div data-role="current-card">' + renderCurrentCard() + '</div>' +
      '<div data-role="watch-card">' + renderWatchCard() + '</div>' +
      '<div data-role="list-card">' + renderAccountList() + '</div>' +
      '</div>';
    renderActions();
  }

  // 只刷新当前账号卡片（进程状态变化时）
  function updateCurrentCard() {
    if (!panelEl) return;
    var host = panelEl.querySelector('[data-role="current-card"]');
    if (!host) {
      render();
      return;
    }
    host.innerHTML = renderCurrentCard();
  }

  // ---------------------------------------------------------------------------
  // 操作
  // ---------------------------------------------------------------------------

  function refreshRunning() {
    if (checkingRunning) return;
    checkingRunning = true;
    updateCurrentCard();
    SW.api
      .checkWorkbuddyRunning()
      .then(function (names) {
        runningNames = names || [];
      })
      .catch(function () {
        runningNames = null;
      })
      .then(function () {
        checkingRunning = false;
        updateCurrentCard();
      });
  }

  function doLaunch() {
    if (launching) return;
    launching = true;
    updateCurrentCard();
    SW.api
      .launchWorkbuddy()
      .then(function () {
        launching = false;
        SW.toast('已尝试启动 WorkBuddy', 'success');
        updateCurrentCard();
        setTimeout(refreshRunning, 1200);
      })
      .catch(function (err) {
        launching = false;
        updateCurrentCard();
        if (err && err.code === 'UNSUPPORTED') SW.toast(err.message || '当前平台不支持自动启动，请手动打开 WorkBuddy', 'warn');
        else SW.errToast(err);
      });
  }

  function startWatch() {
    if (watch.active || watch.starting) return;
    var uid = SW.state.currentUid();
    if (!uid) {
      SW.toast('尚未检测到当前登录账号，请先登录 WorkBuddy 后重新扫描', 'warn');
      return;
    }
    watch.prevUid = uid;
    watch.starting = true;
    watch.state = { state: 'starting' };
    updateWatchArea();
    SW.api
      .startAccountWatch(SW.store.dataDir, uid)
      .then(function () {
        watch.starting = false;
        watch.active = true;
        // 若尚未收到 waiting 事件，先展示等待态
        if (!watch.state || watch.state.state === 'starting') {
          watch.state = { state: 'waiting' };
        }
        updateWatchArea();
      })
      .catch(function (err) {
        watch.starting = false;
        watch.active = false;
        var e = SW.api.normalizeError(err);
        watch.state = { state: 'error', message: e.message };
        updateWatchArea();
      });
  }

  function stopWatch() {
    SW.api
      .cancelAccountWatch()
      .then(function (ok) {
        if (!ok) {
          watch.active = false;
          SW.toast('当前没有正在进行的检测', 'info');
          updateWatchArea();
        }
      })
      .catch(function (err) {
        SW.errToast(err);
      });
  }

  function gotoMigrate() {
    var st = watch.state;
    if (!st || st.state !== 'changed' || !st.uid) return;
    var prev = watch.prevUid;
    if (SW.views.migrate && typeof SW.views.migrate.presetAccounts === 'function') {
      SW.views.migrate.presetAccounts(prev, st.uid);
    }
    if (SW.switchTab) SW.switchTab('migrate');
  }

  function onSwitchState(payload) {
    if (!payload || typeof payload !== 'object') return;
    var state = payload.state;
    if (state === 'waiting') {
      watch.active = true;
      watch.state = { state: 'waiting' };
    } else if (state === 'signedOut') {
      watch.active = true;
      watch.state = { state: 'signedOut' };
    } else if (state === 'changed') {
      watch.active = false;
      watch.state = { state: 'changed', uid: payload.uid, nickname: payload.nickname || null };
      SW.state.loadScan();
    } else if (state === 'sameAccountReturned') {
      watch.active = false;
      watch.state = { state: 'sameAccountReturned', uid: payload.uid };
      SW.state.loadScan();
    } else if (state === 'timeout') {
      watch.active = false;
      watch.state = { state: 'timeout' };
    } else if (state === 'cancelled') {
      watch.active = false;
      watch.state = { state: 'cancelled' };
    } else {
      return;
    }
    updateWatchArea();
  }

  function onClick(e) {
    var btn = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!btn || btn.disabled) return;
    var action = btn.getAttribute('data-action');
    if (action === 'rescan') {
      SW.state.loadScan();
      refreshRunning();
    } else if (action === 'refresh-status') {
      refreshRunning();
      SW.state.loadScan();
    } else if (action === 'launch') {
      doLaunch();
    } else if (action === 'watch-start' || action === 'watch-restart') {
      startWatch();
    } else if (action === 'watch-stop') {
      stopWatch();
    } else if (action === 'goto-migrate') {
      gotoMigrate();
    }
  }

  function bindOnce() {
    if (listenersBound) return;
    listenersBound = true;
    SW.api.onSwitchState(onSwitchState);
    SW.bus.on('scan', function () {
      if (!panelEl) return;
      var cur = panelEl.querySelector('[data-role="current-card"]');
      if (cur) cur.innerHTML = renderCurrentCard();
      var list = panelEl.querySelector('[data-role="list-card"]');
      if (list) list.innerHTML = renderAccountList();
      // 当前账号变化时同步更新检测区的开始按钮可用性
      updateWatchArea();
      renderActions();
    });
  }

  view.init = function () {
    bindOnce();
  };

  view.mount = function (panel, actions) {
    panelEl = panel;
    actionsEl = actions;
    if (panelEl && !panelEl.__swAccountsBound) {
      panelEl.__swAccountsBound = true;
      panelEl.addEventListener('click', onClick);
    }
    if (actionsEl && !actionsEl.__swAccountsBound) {
      actionsEl.__swAccountsBound = true;
      actionsEl.addEventListener('click', onClick);
    }
    render();
  };

  view.onShow = function () {
    if (!panelEl) return;
    if (!SW.store.scan && !SW.store.scanning) SW.state.loadScan();
    else render();
    refreshRunning();
  };

  view.onDataDirChanged = function () {
    // 切换数据目录后，之前的检测状态失效
    if (watch.active) {
      SW.api.cancelAccountWatch().catch(function () {});
    }
    watch.active = false;
    watch.starting = false;
    watch.prevUid = null;
    watch.state = null;
    runningNames = null;
    render();
  };

  view.refresh = function () {
    render();
  };

  SW.views.accounts = view;
})();
