/* 通用 UI 构件：图标、提示、模态框、进度面板、格式化与片段模板。 */
(function () {
  'use strict';

  var SW = (window.SW = window.SW || {});

  // -------------------------------------------------------------------------
  // 基础工具
  // -------------------------------------------------------------------------

  SW.esc = function (value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  SW.pad2 = function (n) {
    return n < 10 ? '0' + n : String(n);
  };

  SW.fmtNum = function (n) {
    if (n === null || n === undefined || isNaN(Number(n))) return '—';
    var s = String(Math.trunc(Number(n)));
    var neg = s.charAt(0) === '-';
    if (neg) s = s.slice(1);
    var out = '';
    while (s.length > 3) {
      out = ',' + s.slice(-3) + out;
      s = s.slice(0, -3);
    }
    return (neg ? '-' : '') + s + out;
  };

  SW.fmtDate = function (ms) {
    if (!ms || !isFinite(ms)) return '—';
    var d = new Date(Number(ms));
    if (isNaN(d.getTime())) return '—';
    return (
      d.getFullYear() + '-' + SW.pad2(d.getMonth() + 1) + '-' + SW.pad2(d.getDate()) +
      ' ' + SW.pad2(d.getHours()) + ':' + SW.pad2(d.getMinutes())
    );
  };

  SW.fmtDateTime = function (ms) {
    if (!ms || !isFinite(ms)) return '—';
    var d = new Date(Number(ms));
    if (isNaN(d.getTime())) return '—';
    return SW.fmtDate(ms) + ':' + SW.pad2(d.getSeconds());
  };

  SW.fmtClock = function (ms) {
    var d = ms === undefined || ms === null ? new Date() : new Date(Number(ms));
    if (isNaN(d.getTime())) d = new Date();
    return SW.pad2(d.getHours()) + ':' + SW.pad2(d.getMinutes()) + ':' + SW.pad2(d.getSeconds());
  };

  SW.fmtBytes = function (n) {
    if (n === null || n === undefined || isNaN(Number(n))) return '—';
    var v = Number(n);
    if (v < 1024) return v + ' B';
    var units = ['KB', 'MB', 'GB', 'TB'];
    var i = -1;
    do {
      v /= 1024;
      i++;
    } while (v >= 1024 && i < units.length - 1);
    return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + ' ' + units[i];
  };

  SW.fmtDuration = function (ms) {
    if (ms === null || ms === undefined || isNaN(Number(ms))) return '—';
    var v = Number(ms);
    if (v < 1000) return Math.round(v) + ' 毫秒';
    if (v < 60000) return (v / 1000).toFixed(1) + ' 秒';
    var m = Math.floor(v / 60000);
    var s = Math.round((v % 60000) / 1000);
    return m + ' 分 ' + s + ' 秒';
  };

  SW.shortUid = function (uid) {
    if (!uid) return '—';
    var s = String(uid);
    if (s.length <= 14) return s;
    return s.slice(0, 6) + '…' + s.slice(-4);
  };

  SW.initialOf = function (acc) {
    var name = acc && acc.nickname ? String(acc.nickname).trim() : '';
    var src = name || (acc && acc.uid ? String(acc.uid) : '');
    if (!src) return '?';
    var first = Array.from ? Array.from(src)[0] : src.charAt(0);
    return first ? first.toUpperCase() : '?';
  };

  SW.avatarClass = function (seed) {
    var s = String(seed || '?');
    var h = 0;
    for (var i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) >>> 0;
    }
    return 'sw-av-' + (h % 12);
  };

  SW.copyText = function (text) {
    var value = String(text === null || text === undefined ? '' : text);
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (e) {
        ok = false;
      }
      document.body.removeChild(ta);
      return ok;
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(value).then(
        function () { return true; },
        function () { return fallback(); }
      );
    }
    return Promise.resolve(fallback());
  };

  // -------------------------------------------------------------------------
  // 图标（内联 SVG，24 视图框，1.5 描边）
  // -------------------------------------------------------------------------

  var ICON_PATHS = {
    migrate: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
    accounts: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    verify: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    backups: '<rect x="2" y="4" width="20" height="5" rx="2"/><path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9"/><path d="M10 13h4"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
    folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>',
    'folder-open': '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    'chevron-right': '<path d="m9 18 6-6-6-6"/>',
    'chevron-up': '<path d="m18 15-6-6-6 6"/>',
    play: '<path d="m6 3 14 9-14 9V3z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    'arrow-left': '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    swap: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    restore: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>'
  };

  SW.icon = function (name, size, extraClass) {
    var paths = ICON_PATHS[name] || ICON_PATHS.info;
    var s = size || 16;
    return (
      '<svg class="sw-ico' + (extraClass ? ' ' + extraClass : '') + '" width="' + s + '" height="' + s +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
      paths + '</svg>'
    );
  };

  // -------------------------------------------------------------------------
  // 空状态插画
  // -------------------------------------------------------------------------

  SW.illustrations = {
    accounts: function () {
      return (
        '<svg class="sw-illus" viewBox="0 0 152 112" aria-hidden="true" focusable="false">' +
        '<ellipse class="sw-illus-muted" cx="76" cy="98" rx="52" ry="7"/>' +
        '<rect class="sw-illus-soft" x="26" y="20" width="56" height="50" rx="12"/>' +
        '<rect class="sw-illus-line" x="26" y="20" width="56" height="50" rx="12"/>' +
        '<circle class="sw-illus-line" cx="43" cy="38" r="7"/>' +
        '<path class="sw-illus-line" d="M33 57c1.6-5.4 5.6-8.4 10-8.4s8.4 3 10 8.4"/>' +
        '<rect class="sw-illus-bg" x="64" y="42" width="60" height="52" rx="12" transform="rotate(5 94 68)"/>' +
        '<rect class="sw-illus-line" x="64" y="42" width="60" height="52" rx="12" transform="rotate(5 94 68)"/>' +
        '<circle class="sw-illus-line" cx="82" cy="62" r="7"/>' +
        '<path class="sw-illus-line" d="M72 81c1.6-5.4 5.6-8.4 10-8.4s8.4 3 10 8.4"/>' +
        '<circle class="sw-illus-dot" cx="118" cy="26" r="4"/>' +
        '<circle class="sw-illus-dot" cx="18" cy="54" r="2.5"/>' +
        '</svg>'
      );
    },
    db: function () {
      return (
        '<svg class="sw-illus" viewBox="0 0 152 112" aria-hidden="true" focusable="false">' +
        '<ellipse class="sw-illus-muted" cx="76" cy="98" rx="52" ry="7"/>' +
        '<path class="sw-illus-soft" d="M40 28v42c0 6.5 16 11 36 11s36-4.5 36-11V28"/>' +
        '<ellipse class="sw-illus-soft" cx="76" cy="28" rx="36" ry="11"/>' +
        '<ellipse class="sw-illus-line" cx="76" cy="28" rx="36" ry="11"/>' +
        '<path class="sw-illus-line" d="M40 42c0 6.5 16 11 36 11s36-4.5 36-11"/>' +
        '<path class="sw-illus-line" d="M40 56c0 6.5 16 11 36 11s36-4.5 36-11"/>' +
        '<circle class="sw-illus-bg" cx="110" cy="70" r="17"/>' +
        '<circle class="sw-illus-line" cx="110" cy="70" r="12"/>' +
        '<path class="sw-illus-line" d="m119 79 9 9"/>' +
        '<path class="sw-illus-line" d="m106 66 8 8m0-8-8 8"/>' +
        '<circle class="sw-illus-dot" cx="26" cy="24" r="4"/>' +
        '</svg>'
      );
    },
    backups: function () {
      return (
        '<svg class="sw-illus" viewBox="0 0 152 112" aria-hidden="true" focusable="false">' +
        '<ellipse class="sw-illus-muted" cx="76" cy="98" rx="50" ry="7"/>' +
        '<rect class="sw-illus-soft" x="34" y="34" width="84" height="56" rx="12"/>' +
        '<rect class="sw-illus-line" x="34" y="34" width="84" height="56" rx="12"/>' +
        '<path class="sw-illus-line" d="M34 52h84"/>' +
        '<rect class="sw-illus-muted" x="62" y="42" width="28" height="9" rx="3"/>' +
        '<circle class="sw-illus-bg" cx="76" cy="72" r="14"/>' +
        '<circle class="sw-illus-line" cx="76" cy="72" r="13"/>' +
        '<path class="sw-illus-line" d="M76 65v7l4.5 3"/>' +
        '<circle class="sw-illus-dot" cx="124" cy="24" r="4"/>' +
        '<circle class="sw-illus-dot" cx="24" cy="30" r="2.5"/>' +
        '</svg>'
      );
    }
  };

  // -------------------------------------------------------------------------
  // Toast
  // -------------------------------------------------------------------------

  var TOAST_ICONS = { info: 'info', success: 'check', warn: 'alert', error: 'alert' };

  SW.toast = function (message, kind, opts) {
    kind = kind || 'info';
    if (kind === 'danger') kind = 'error';
    opts = opts || {};
    var container = document.getElementById('toasts');
    if (!container) return;
    while (container.children.length >= 4) {
      container.removeChild(container.firstChild);
    }
    var el = document.createElement('div');
    el.className = 'sw-toast sw-toast-' + kind;
    el.setAttribute('role', kind === 'error' || kind === 'warn' ? 'alert' : 'status');
    el.innerHTML =
      '<span class="sw-toast-ico">' + SW.icon(TOAST_ICONS[kind] || 'info', 16) + '</span>' +
      '<span class="sw-toast-text"></span>' +
      '<button type="button" class="sw-toast-close" aria-label="关闭提示">' + SW.icon('x', 14) + '</button>';
    el.querySelector('.sw-toast-text').textContent = String(message === null || message === undefined ? '' : message);
    container.appendChild(el);

    var duration = opts.duration || (kind === 'error' ? 5000 : 3200);
    var timer = null;
    var closed = false;

    function close() {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      el.classList.add('is-leaving');
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 170);
    }

    function arm() {
      if (duration > 0) timer = setTimeout(close, duration);
    }

    el.querySelector('.sw-toast-close').addEventListener('click', close);
    el.addEventListener('mouseenter', function () {
      if (timer) clearTimeout(timer);
      timer = null;
    });
    el.addEventListener('mouseleave', function () {
      if (!closed) arm();
    });
    arm();
    return close;
  };

  SW.errToast = function (err) {
    var e = SW.api && SW.api.normalizeError ? SW.api.normalizeError(err) : err;
    var msg = e && e.message ? e.message : '操作失败';
    SW.toast(msg, 'error');
  };

  // -------------------------------------------------------------------------
  // 模态框
  // -------------------------------------------------------------------------

  var modalSeq = 0;

  SW.modal = function (opts) {
    opts = opts || {};
    var root = document.getElementById('modal-root') || document.body;
    var prevFocus = document.activeElement;
    var dismissible = opts.dismissible !== false;
    var backdrop = document.createElement('div');
    backdrop.className = 'sw-modal-backdrop';
    var titleId = 'sw-modal-title-' + (++modalSeq);

    var actions = opts.actions || [];
    var actionsHtml = actions
      .map(function (a, i) {
        var id = a.id || String(i);
        return (
          '<button type="button" class="' + (a.className || 'sw-btn sw-btn-secondary') + '" data-modal-action="' +
          SW.esc(id) + '"' + (a.autofocus ? ' data-autofocus="1"' : '') + (a.disabled ? ' disabled' : '') + '>' +
          SW.esc(a.label) + '</button>'
        );
      })
      .join('');

    backdrop.innerHTML =
      '<div class="sw-modal" role="dialog" aria-modal="true" aria-labelledby="' + titleId + '" tabindex="-1">' +
      '<div class="sw-modal-head">' +
      '<h2 class="sw-modal-title" id="' + titleId + '">' + SW.esc(opts.title || '') + '</h2>' +
      (dismissible
        ? '<button type="button" class="sw-icon-btn" data-modal-close aria-label="关闭" title="关闭">' + SW.icon('x', 18) + '</button>'
        : '') +
      '</div>' +
      '<div class="sw-modal-body"></div>' +
      (actionsHtml ? '<div class="sw-modal-foot">' + actionsHtml + '</div>' : '') +
      '</div>';

    var modalEl = backdrop.querySelector('.sw-modal');
    var bodyEl = backdrop.querySelector('.sw-modal-body');
    if (typeof opts.body === 'string') {
      bodyEl.innerHTML = opts.body;
    } else if (opts.body && opts.body.nodeType) {
      bodyEl.appendChild(opts.body);
    }

    var closed = false;
    var actionMap = {};
    actions.forEach(function (a, i) {
      actionMap[a.id || String(i)] = a;
    });

    function setActionDisabled(id, flag) {
      var btn = modalEl.querySelector('[data-modal-action="' + id + '"]');
      if (btn) btn.disabled = !!flag;
    }

    function setActionLabel(id, label) {
      var btn = modalEl.querySelector('[data-modal-action="' + id + '"]');
      if (btn) btn.textContent = label;
    }

    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKeyDown, true);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      if (prevFocus && typeof prevFocus.focus === 'function') {
        try {
          prevFocus.focus();
        } catch (e) {
          /* 元素可能已被移除 */
        }
      }
      if (typeof opts.onClose === 'function') opts.onClose();
    }

    function focusables() {
      var nodes = modalEl.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      return Array.prototype.slice.call(nodes).filter(function (n) {
        return n.offsetParent !== null || n === document.activeElement;
      });
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        if (dismissible) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
        return;
      }
      if (e.key === 'Tab') {
        var list = focusables();
        if (!list.length) {
          e.preventDefault();
          modalEl.focus();
          return;
        }
        var first = list[0];
        var last = list[list.length - 1];
        var active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !modalEl.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !modalEl.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    backdrop.addEventListener('mousedown', function (e) {
      if (e.target === backdrop && dismissible) close();
    });

    var closeBtn = backdrop.querySelector('[data-modal-close]');
    if (closeBtn) closeBtn.addEventListener('click', close);

    modalEl.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-modal-action]') : null;
      if (!btn || btn.disabled) return;
      var id = btn.getAttribute('data-modal-action');
      var action = actionMap[id];
      if (!action || typeof action.onClick !== 'function') return;
      var ret = action.onClick({
        close: close,
        el: modalEl,
        body: bodyEl,
        btn: btn,
        setDisabled: setActionDisabled,
        setLabel: setActionLabel
      });
      if (ret === false) return;
    });

    document.addEventListener('keydown', onKeyDown, true);
    root.appendChild(backdrop);

    setTimeout(function () {
      if (closed) return;
      var target = modalEl.querySelector('[data-autofocus="1"]:not([disabled])');
      if (!target && opts.initialFocus) target = modalEl.querySelector(opts.initialFocus);
      if (!target) {
        var list = focusables();
        target = list[0] || modalEl;
      }
      try {
        target.focus();
      } catch (e) {
        /* 忽略聚焦失败 */
      }
    }, 0);

    if (typeof opts.onMount === 'function') opts.onMount({ el: modalEl, body: bodyEl, close: close, setDisabled: setActionDisabled, setLabel: setActionLabel });

    return {
      el: modalEl,
      body: bodyEl,
      close: close,
      setDisabled: setActionDisabled,
      setLabel: setActionLabel
    };
  };

  // -------------------------------------------------------------------------
  // 展示片段
  // -------------------------------------------------------------------------

  SW.identityHtml = function (acc, opts) {
    opts = opts || {};
    acc = acc || {};
    var uid = acc.uid || '';
    var nickname = acc.nickname ? String(acc.nickname).trim() : '';
    var name = nickname || '未命名账号';
    var initial = SW.initialOf(acc);
    var avClass = SW.avatarClass(uid || nickname || '?');
    var sizeClass = opts.large ? ' sw-avatar-lg' : opts.small ? ' sw-avatar-sm' : '';
    var uidHtml = '';
    if (uid) {
      uidHtml =
        '<code class="sw-uid" title="' + SW.esc(uid) + '">' + SW.esc(opts.fullUid ? uid : SW.shortUid(uid)) + '</code>' +
        (opts.copy === false
          ? ''
          : '<button type="button" class="sw-copy" data-copy="' + SW.esc(uid) + '" aria-label="复制完整账号 ID" title="复制完整账号 ID">' +
            SW.icon('copy', 12) + '<span>复制</span></button>');
    }
    return (
      '<div class="sw-identity' + (opts.large ? ' is-large' : '') + '">' +
      '<span class="sw-avatar' + sizeClass + ' ' + avClass + '" aria-hidden="true">' + SW.esc(initial) + '</span>' +
      '<div class="sw-identity-text">' +
      '<div class="sw-identity-name"><span class="sw-identity-plain">' + SW.esc(name) + '</span>' + (opts.pills || '') + '</div>' +
      (uidHtml ? '<div class="sw-identity-uid">' + uidHtml + '</div>' : '') +
      '</div>' +
      '</div>'
    );
  };

  SW.accountTableHtml = function (accounts, currentUid) {
    var rows = (accounts || [])
      .map(function (acc) {
        var c = acc.counts || {};
        var isCurrent = !!currentUid && acc.uid === currentUid;
        var status = '';
        if (isCurrent) {
          status = '<span class="sw-pill sw-pill-accent">当前登录</span>';
        } else if (acc.likelyCurrent) {
          status = '<span class="sw-pill sw-pill-warn">可能当前</span>';
        } else {
          status = '<span class="sw-faint">—</span>';
        }
        return (
          '<tr' + (isCurrent ? ' class="is-current"' : '') + '>' +
          '<td class="sw-cell-account">' + SW.identityHtml(acc, { small: true }) + '</td>' +
          '<td>' + status + '</td>' +
          '<td class="sw-num">' + SW.fmtNum(c.sessionsLocal || 0) + '</td>' +
          '<td class="sw-num">' + SW.fmtNum(c.sessionsCloud || 0) + '</td>' +
          '<td class="sw-num">' + SW.fmtNum(c.spaces || 0) + '</td>' +
          '<td class="sw-num">' + SW.fmtNum(c.automations || 0) + '</td>' +
          '<td class="sw-nowrap sw-muted">' + SW.esc(SW.fmtDate(acc.lastActivity)) + '</td>' +
          '</tr>'
        );
      })
      .join('');
    return (
      '<div class="sw-table-wrap is-sticky-first">' +
      '<table class="sw-table">' +
      '<thead><tr>' +
      '<th>账号</th><th>状态</th>' +
      '<th class="sw-num">本地会话</th><th class="sw-num">云端会话</th>' +
      '<th class="sw-num">空间</th><th class="sw-num">自动化</th>' +
      '<th>最近活动</th>' +
      '</tr></thead>' +
      '<tbody>' + rows + '</tbody>' +
      '</table>' +
      '</div>'
    );
  };

  SW.stepperHtml = function (steps, currentIndex) {
    var html = (steps || [])
      .map(function (label, i) {
        var cls = i < currentIndex ? 'is-done' : i === currentIndex ? 'is-active' : '';
        var dot = i < currentIndex ? SW.icon('check', 14) : String(i + 1);
        return (
          '<li class="sw-step ' + cls + '"' + (i === currentIndex ? ' aria-current="step"' : '') + '>' +
          '<span class="sw-step-dot" aria-hidden="true">' + dot + '</span>' +
          '<span class="sw-step-label">' + SW.esc(label) + '</span>' +
          (i < steps.length - 1
            ? '<span class="sw-step-line' + (i < currentIndex ? ' is-done' : '') + '" aria-hidden="true"></span>'
            : '') +
          '</li>'
        );
      })
      .join('');
    return '<ol class="sw-stepper" aria-label="步骤">' + html + '</ol>';
  };

  SW.emptyHtml = function (opts) {
    opts = opts || {};
    var illus = opts.illustration && SW.illustrations[opts.illustration] ? SW.illustrations[opts.illustration]() : '';
    return (
      '<div class="sw-empty">' + illus +
      '<div class="sw-empty-title">' + SW.esc(opts.title || '') + '</div>' +
      (opts.text ? '<div class="sw-empty-text">' + SW.esc(opts.text) + '</div>' : '') +
      (opts.actionsHtml ? '<div class="sw-empty-actions">' + opts.actionsHtml + '</div>' : '') +
      '</div>'
    );
  };

  SW.errorHtml = function (opts) {
    opts = opts || {};
    return (
      '<div class="sw-errorstate" role="alert">' +
      '<span class="sw-errorstate-icon" aria-hidden="true">' + SW.icon('alert', 22) + '</span>' +
      '<div class="sw-errorstate-title">' + SW.esc(opts.title || '出错了') + '</div>' +
      (opts.text ? '<div class="sw-errorstate-text">' + SW.esc(opts.text) + '</div>' : '') +
      (opts.code ? '<div class="sw-faint sw-small">错误代码：' + SW.esc(opts.code) + '</div>' : '') +
      (opts.actionsHtml ? '<div class="sw-errorstate-actions">' + opts.actionsHtml + '</div>' : '') +
      '</div>'
    );
  };

  SW.bannerHtml = function (kind, title, text, actionsHtml) {
    kind = kind || 'info';
    var iconName = kind === 'warn' || kind === 'danger' ? 'alert' : kind === 'success' ? 'check' : 'info';
    return (
      '<div class="sw-banner sw-banner-' + kind + '">' +
      '<span class="sw-banner-ico">' + SW.icon(iconName, 16) + '</span>' +
      '<div class="sw-banner-body">' +
      (title ? '<div class="sw-banner-title">' + SW.esc(title) + '</div>' : '') +
      (text ? '<div class="sw-banner-text">' + text + '</div>' : '') +
      (actionsHtml ? '<div class="sw-banner-actions">' + actionsHtml + '</div>' : '') +
      '</div>' +
      '</div>'
    );
  };

  SW.skeletonRowsHtml = function (count) {
    var n = count || 3;
    var out = '';
    for (var i = 0; i < n; i++) {
      out +=
        '<div class="sw-card sw-skel-card"><div class="sw-skel sw-skel-title"></div>' +
        '<div class="sw-skel sw-skel-line"></div></div>';
    }
    return '<div class="sw-stack">' + out + '</div>';
  };

  // -------------------------------------------------------------------------
  // 文件动作标签
  // -------------------------------------------------------------------------

  SW.fileActionLabel = function (kind) {
    if (kind === 'copied') return { text: '复制', cls: 'sw-pill-accent' };
    if (kind === 'merged') return { text: '合并', cls: 'sw-pill-ok' };
    if (kind === 'keptTargetSidecar') return { text: '保留目标', cls: 'sw-pill-warn' };
    return { text: String(kind || '—'), cls: 'sw-pill-neutral' };
  };

  SW.fileActionsHtml = function (actions) {
    if (!actions || !actions.length) return '';
    return (
      '<div class="sw-file-list">' +
      actions
        .map(function (a) {
          var info = SW.fileActionLabel(a.action);
          return (
            '<div class="sw-file-row">' +
            '<span class="sw-pill ' + info.cls + '">' + SW.esc(info.text) + '</span>' +
            '<span class="sw-file-path">' + SW.esc(a.path) + '</span>' +
            '</div>'
          );
        })
        .join('') +
      '</div>'
    );
  };

  // -------------------------------------------------------------------------
  // 进度面板
  // -------------------------------------------------------------------------

  SW.createProgressPanel = function (opts) {
    opts = opts || {};
    var stages = opts.stages || [];
    var root = document.createElement('section');
    root.className = 'sw-card sw-progress-card';
    root.setAttribute('aria-label', opts.title || '执行进度');

    root.innerHTML =
      '<div class="sw-progress-head">' +
      '<div class="sw-progress-titlewrap">' +
      '<span class="sw-progress-icon" data-role="icon"><span class="sw-spin" aria-hidden="true"></span></span>' +
      '<div><h2 class="sw-card-title" data-role="title"></h2>' +
      '<p class="sw-progress-msg" data-role="msg" aria-live="polite"></p></div>' +
      '</div>' +
      '<div class="sw-progress-num" aria-hidden="true"><span data-role="percent">0</span><span class="sw-progress-pct">%</span></div>' +
      '</div>' +
      '<progress class="sw-progress" data-role="bar" max="100" value="0" aria-label="' + SW.esc(opts.title || '执行进度') + '"></progress>' +
      '<div class="sw-progress-foot">' +
      '<div class="sw-progress-stages" data-role="stages"></div>' +
      '<div class="sw-progress-tools">' +
      '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-role="pause" aria-pressed="false" title="暂停或恢复日志自动滚动">暂停滚动</button>' +
      '<button type="button" class="sw-btn sw-btn-ghost sw-btn-sm" data-role="collapse" aria-expanded="true">收起日志</button>' +
      '</div>' +
      '</div>' +
      '<div class="sw-logbox" data-role="logbox">' +
      '<div class="sw-log" data-role="log" role="log" aria-label="执行日志"></div>' +
      '</div>' +
      '<div class="sw-actions-row" data-role="actions"></div>';

    var els = {};
    ['icon', 'title', 'msg', 'percent', 'bar', 'stages', 'pause', 'collapse', 'logbox', 'log', 'actions'].forEach(function (k) {
      els[k] = root.querySelector('[data-role="' + k + '"]');
    });

    els.title.textContent = opts.title || '';
    els.msg.textContent = opts.readyText || '准备中…';

    var stageEls = {};
    if (stages.length) {
      els.stages.innerHTML = stages
        .map(function (s) {
          return (
            '<span class="sw-stage" data-stage="' + SW.esc(s.key) + '">' +
            '<span class="sw-stage-dot" aria-hidden="true">' + SW.icon('check', 10) + '</span>' +
            SW.esc(s.label) + '</span>'
          );
        })
        .join('');
      stages.forEach(function (s) {
        stageEls[s.key] = els.stages.querySelector('[data-stage="' + s.key + '"]');
      });
    } else {
      els.stages.hidden = true;
    }

    var paused = false;
    var collapsed = false;
    var activeStage = null;
    var lineCount = 0;
    var MAX_LINES = 500;

    function setStage(stageKey) {
      if (!stageKey || stageKey === activeStage) return;
      var idx = -1;
      for (var i = 0; i < stages.length; i++) {
        if (stages[i].key === stageKey) {
          idx = i;
          break;
        }
      }
      if (idx < 0) return;
      activeStage = stageKey;
      stages.forEach(function (s, i) {
        var el = stageEls[s.key];
        if (!el) return;
        el.classList.toggle('is-done', i < idx);
        el.classList.toggle('is-active', i === idx);
      });
    }

    function allStagesDone() {
      stages.forEach(function (s) {
        var el = stageEls[s.key];
        if (el) {
          el.classList.remove('is-active');
          el.classList.add('is-done');
        }
      });
      activeStage = null;
    }

    function resetStageClasses() {
      stages.forEach(function (s) {
        var el = stageEls[s.key];
        if (el) el.classList.remove('is-active', 'is-done');
      });
      activeStage = null;
    }

    function setProgress(percent, message, stageKey) {
      var v = Number(percent);
      if (isNaN(v)) v = 0;
      v = Math.max(0, Math.min(100, Math.round(v)));
      els.bar.value = v;
      els.bar.setAttribute('aria-valuetext', v + '%');
      els.percent.textContent = String(v);
      if (message) els.msg.textContent = message;
      if (stageKey) setStage(stageKey);
    }

    function pushLog(text, kind) {
      var line = document.createElement('div');
      line.className = 'sw-log-line' + (kind === 'error' ? ' is-error' : kind === 'ok' ? ' is-ok' : '');
      var time = document.createElement('span');
      time.className = 'sw-log-time';
      time.textContent = SW.fmtClock();
      var body = document.createElement('span');
      body.className = 'sw-log-text';
      body.textContent = String(text === null || text === undefined ? '' : text);
      line.appendChild(time);
      line.appendChild(body);
      els.log.appendChild(line);
      lineCount++;
      while (lineCount > MAX_LINES && els.log.firstChild) {
        els.log.removeChild(els.log.firstChild);
        lineCount--;
      }
      if (!paused) els.log.scrollTop = els.log.scrollHeight;
    }

    function setPaused(flag) {
      paused = !!flag;
      els.pause.setAttribute('aria-pressed', String(paused));
      els.pause.textContent = paused ? '恢复滚动' : '暂停滚动';
      if (!paused) els.log.scrollTop = els.log.scrollHeight;
    }

    function setCollapsed(flag) {
      collapsed = !!flag;
      els.logbox.hidden = collapsed;
      els.collapse.setAttribute('aria-expanded', String(!collapsed));
      els.collapse.textContent = collapsed ? '展开日志' : '收起日志';
    }

    els.pause.addEventListener('click', function () {
      setPaused(!paused);
    });
    els.collapse.addEventListener('click', function () {
      setCollapsed(!collapsed);
    });

    function reset(title) {
      root.classList.remove('is-done', 'is-error', 'is-cancelled');
      els.icon.innerHTML = '<span class="sw-spin" aria-hidden="true"></span>';
      if (title !== undefined) els.title.textContent = title;
      els.msg.textContent = opts.readyText || '准备中…';
      setProgress(0, '', null);
      resetStageClasses();
      els.log.innerHTML = '';
      lineCount = 0;
      setPaused(false);
      setCollapsed(false);
    }

    function setTitle(text) {
      els.title.textContent = text;
    }

    function finish(kind) {
      root.classList.remove('is-done', 'is-error', 'is-cancelled');
      if (kind === 'done') {
        root.classList.add('is-done');
        els.icon.innerHTML = SW.icon('check', 18);
        setProgress(100);
        allStagesDone();
      } else if (kind === 'error') {
        root.classList.add('is-error');
        els.icon.innerHTML = SW.icon('alert', 18);
      } else {
        root.classList.add('is-cancelled');
        els.icon.innerHTML = SW.icon('x', 18);
      }
    }

    return {
      root: root,
      els: els,
      actionsEl: els.actions,
      reset: reset,
      setTitle: setTitle,
      setProgress: setProgress,
      setStage: setStage,
      pushLog: pushLog,
      finish: finish,
      setPaused: setPaused,
      setCollapsed: setCollapsed
    };
  };

  // 阶段定义（与 core 中 migrate.rs / restore.rs 的 stage 字段一致）
  SW.MIGRATE_STAGES = [
    { key: 'preflight', label: '检查与准备' },
    { key: 'backup', label: '创建备份' },
    { key: 'database', label: '迁移数据库记录' },
    { key: 'files', label: '合并个人目录文件' },
    { key: 'finalize', label: '收尾与复核' },
    { key: 'done', label: '完成' }
  ];

  SW.RESTORE_STAGES = [
    { key: 'preflight', label: '检查与准备' },
    { key: 'backup', label: '创建恢复前备份' },
    { key: 'database', label: '恢复数据库' },
    { key: 'files', label: '恢复个人目录' },
    { key: 'finalize', label: '收尾与复核' },
    { key: 'done', label: '完成' }
  ];
})();
