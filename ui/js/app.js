/* 应用入口：外壳、导航、主题、数据目录框、全局复制与视图调度。 */
(function () {
  'use strict';

  var SW = (window.SW = window.SW || {});
  var TABS = ['migrate', 'accounts', 'verify', 'backups'];
  var THEME_ICON = { system: 'monitor', light: 'sun', dark: 'moon' };
  var THEME_LABEL = { system: '跟随系统', light: '浅色', dark: '深色' };

  var els = {};
  var actionsGroups = {};
  var activeTab = null;
  var copyRevertTimers = [];

  function $(id) {
    return document.getElementById(id);
  }

  function cacheShell() {
    els.sidebar = document.querySelector('.sw-sidebar');
    els.nav = $('sw-nav');
    els.scroller = $('main-scroller');
    els.header = $('main-header');
    els.title = $('view-title');
    els.subtitle = $('view-subtitle');
    els.viewActions = $('view-actions');
    els.themeBtn = $('theme-btn');
    els.themeIco = $('theme-ico');
    els.themeLabel = $('theme-label');
    els.version = $('app-version');
    els.dirModePill = $('dir-mode-pill');
    els.dirPath = $('dir-path');
    els.dirPick = $('dir-pick');
    els.dirReset = $('dir-reset');
    els.dirOpen = $('dir-open');
  }

  // ---------------------------------------------------------------------------
  // 主题
  // ---------------------------------------------------------------------------

  function paintThemeButton() {
    var mode = SW.theme.get();
    if (els.themeIco) els.themeIco.innerHTML = SW.icon(THEME_ICON[mode] || 'monitor', 15);
    if (els.themeLabel) els.themeLabel.textContent = THEME_LABEL[mode] || '跟随系统';
    if (els.themeBtn) {
      els.themeBtn.title = '主题：' + (THEME_LABEL[mode] || '跟随系统') + '（点击切换）';
      els.themeBtn.setAttribute('aria-label', '切换主题，当前：' + (THEME_LABEL[mode] || '跟随系统'));
    }
  }

  function initThemeButton() {
    if (els.themeBtn) {
      els.themeBtn.addEventListener('click', function () {
        SW.theme.set(SW.theme.next());
        paintThemeButton();
      });
    }
    if (SW.theme.onChange) SW.theme.onChange(paintThemeButton);
    paintThemeButton();
  }

  // ---------------------------------------------------------------------------
  // 数据目录框
  // ---------------------------------------------------------------------------

  function renderVersion() {
    if (!els.version) return;
    var info = SW.store.appInfo;
    els.version.textContent = info && info.version ? 'v' + info.version + (info.platform ? ' · ' + info.platform : '') : 'v0.1.0';
  }

  function renderDirBox() {
    var manual = !!SW.store.dataDir;
    var path = SW.state.resolveDirPath();
    var info = SW.store.dataDirInfo;

    if (els.dirModePill) {
      els.dirModePill.textContent = manual ? '手动' : '自动';
      els.dirModePill.className = 'sw-pill ' + (manual ? 'sw-pill-warn' : 'sw-pill-ok');
    }
    if (els.dirPath) {
      if (path) {
        els.dirPath.textContent = path;
        els.dirPath.title = path;
        els.dirPath.classList.remove('is-missing');
      } else if (info && info.error) {
        els.dirPath.textContent = '无法检测数据目录';
        els.dirPath.removeAttribute('title');
        els.dirPath.classList.add('is-missing');
      } else if (info) {
        els.dirPath.textContent = '未找到数据目录';
        els.dirPath.removeAttribute('title');
        els.dirPath.classList.add('is-missing');
      } else {
        els.dirPath.textContent = '检测中…';
        els.dirPath.removeAttribute('title');
        els.dirPath.classList.remove('is-missing');
      }
    }
    if (els.dirReset) els.dirReset.disabled = !manual;
    if (els.dirOpen) els.dirOpen.disabled = !path;
  }

  function bindDirBox() {
    if (els.dirPick) {
      els.dirPick.addEventListener('click', function () {
        SW.bus.emit('request-pick-dir');
      });
    }
    if (els.dirReset) {
      els.dirReset.addEventListener('click', function () {
        if (!SW.store.dataDir) return;
        SW.state.setDataDir(null).then(function () {
          SW.toast('已恢复自动检测数据目录', 'success');
        });
      });
    }
    if (els.dirOpen) {
      els.dirOpen.addEventListener('click', function () {
        var p = SW.state.resolveDirPath();
        if (!p) {
          SW.toast('尚未检测到数据目录', 'warn');
          return;
        }
        SW.api.openPath(p, SW.store.dataDir).catch(SW.errToast);
      });
    }
  }

  function dispatchDataDirChanged() {
    TABS.forEach(function (t) {
      var view = SW.views[t];
      if (view && typeof view.onDataDirChanged === 'function') {
        try {
          view.onDataDirChanged();
        } catch (e) {
          if (window.console && console.error) console.error('[SW] onDataDirChanged error:', t, e);
        }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 视图与标签页
  // ---------------------------------------------------------------------------

  function mountViews() {
    if (!els.viewActions) return;
    TABS.forEach(function (t) {
      var view = SW.views[t];
      var panel = $('panel-' + t);
      if (!view || !panel) return;
      var grp = document.createElement('div');
      grp.className = 'sw-header-actions-group';
      grp.setAttribute('data-actions-for', t);
      grp.hidden = true;
      els.viewActions.appendChild(grp);
      actionsGroups[t] = grp;
      var navIcon = document.querySelector('#tab-' + t + ' .sw-nav-icon');
      if (navIcon) navIcon.innerHTML = SW.icon(view.icon || 'info', 20);
    });
    // 先初始化（绑定事件与总线订阅），再挂载渲染
    TABS.forEach(function (t) {
      var view = SW.views[t];
      if (!view) return;
      if (typeof view.init === 'function') {
        try {
          view.init();
        } catch (e) {
          if (window.console && console.error) console.error('[SW] view init error:', t, e);
        }
      }
    });
    TABS.forEach(function (t) {
      var view = SW.views[t];
      var panel = $('panel-' + t);
      if (!view || !panel || typeof view.mount !== 'function') return;
      try {
        view.mount(panel, actionsGroups[t]);
      } catch (e) {
        if (window.console && console.error) console.error('[SW] view mount error:', t, e);
      }
    });
  }

  function switchTab(tab) {
    if (TABS.indexOf(tab) < 0) tab = 'migrate';
    activeTab = tab;
    TABS.forEach(function (t) {
      var btn = $('tab-' + t);
      var panel = $('panel-' + t);
      var grp = actionsGroups[t];
      var on = t === tab;
      if (btn) {
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
        btn.setAttribute('tabindex', on ? '0' : '-1');
      }
      if (panel) {
        panel.hidden = !on;
        if (on) {
          panel.classList.remove('is-entering');
          // 触发重排以重新播放进入动画
          void panel.offsetWidth;
          panel.classList.add('is-entering');
        }
      }
      if (grp) grp.hidden = !on;
    });

    var view = SW.views[tab];
    if (view) {
      if (els.title) els.title.textContent = view.title || '';
      if (els.subtitle) els.subtitle.textContent = view.subtitle || '';
      document.title = (view.title || 'SillyWorkbuddy') + ' · SillyWorkbuddy';
    }
    SW.state.setTab(tab);
    if (els.scroller) els.scroller.scrollTop = 0;
    if (view && typeof view.onShow === 'function') {
      try {
        view.onShow();
      } catch (e) {
        if (window.console && console.error) console.error('[SW] view onShow error:', tab, e);
      }
    }
  }

  function bindNavigation() {
    if (!els.nav) return;
    els.nav.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-tab]') : null;
      if (!btn) return;
      switchTab(btn.getAttribute('data-tab'));
    });
    els.nav.addEventListener('keydown', function (e) {
      var btn = e.target.closest ? e.target.closest('.sw-nav-item') : null;
      if (!btn) return;
      var idx = TABS.indexOf(btn.getAttribute('data-tab'));
      if (idx < 0) return;
      var next = null;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = TABS[(idx + 1) % TABS.length];
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = TABS[(idx - 1 + TABS.length) % TABS.length];
      else if (e.key === 'Home') next = TABS[0];
      else if (e.key === 'End') next = TABS[TABS.length - 1];
      if (!next) return;
      e.preventDefault();
      switchTab(next);
      var nextBtn = $('tab-' + next);
      if (nextBtn) nextBtn.focus();
    });
  }

  function bindScroller() {
    if (!els.scroller || !els.header) return;
    var update = function () {
      els.header.classList.toggle('is-stuck', els.scroller.scrollTop > 4);
    };
    els.scroller.addEventListener('scroll', update, { passive: true });
    update();
  }

  // ---------------------------------------------------------------------------
  // 全局复制按钮
  // ---------------------------------------------------------------------------

  function bindCopyDelegation() {
    document.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-copy]') : null;
      if (!btn) return;
      var text = btn.getAttribute('data-copy');
      if (!text) return;
      SW.copyText(text).then(function (ok) {
        if (!ok) {
          SW.toast('复制失败，请手动复制账号 ID', 'warn');
          return;
        }
        btn.classList.add('is-copied');
        var span = btn.querySelector('span');
        if (span) span.textContent = '已复制';
        SW.toast('已复制完整账号 ID', 'success');
        var timer = setTimeout(function () {
          btn.classList.remove('is-copied');
          if (span) span.textContent = '复制';
          var i = copyRevertTimers.indexOf(timer);
          if (i >= 0) copyRevertTimers.splice(i, 1);
        }, 1500);
        copyRevertTimers.push(timer);
      });
    });
  }

  // ---------------------------------------------------------------------------
  // 启动
  // ---------------------------------------------------------------------------

  function boot() {
    if (!SW.theme || !SW.state || !SW.api) return;
    cacheShell();
    initThemeButton();
    mountViews();
    bindNavigation();
    bindDirBox();
    bindScroller();
    bindCopyDelegation();

    SW.bus.on('dirinfo', renderDirBox);
    SW.bus.on('scan', renderDirBox);
    SW.bus.on('appinfo', renderVersion);
    SW.bus.on('datadir', function () {
      renderDirBox();
      dispatchDataDirChanged();
    });

    if (SW.api.onCloseBlocked) {
      SW.api.onCloseBlocked(function () {
        SW.toast('后台操作仍在进行，请等待完成或先取消，再关闭窗口', 'warn');
      });
    }

    renderVersion();
    renderDirBox();

    if (!SW.tauri.available()) {
      SW.toast('当前不在桌面应用中运行，界面为预览模式', 'warn');
    }

    // 先启动数据加载，再切到初始标签页，避免重复扫描
    SW.state.init();
    var initial = TABS.indexOf(SW.store.tab) >= 0 ? SW.store.tab : 'migrate';
    switchTab(initial);
  }

  SW.switchTab = switchTab;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
