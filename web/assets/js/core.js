/* AutoDeploy — Core utilities: HTTP client, formatting, toasts, focus-trapped modals,
 * lifecycle cleanups, shared deploy constants & inline SVG icons.
 * Zero frameworks, zero external requests (works offline). */

window.AD = window.AD || {};
window.AD.views = window.AD.views || {};

(function (AD) {
  'use strict';

  // ------------------------------------------------------------------ state
  AD.state = Object.assign({
    user: null,
    settings: null,
    defaults: null,
    tasks: [],
    dashboard: null,
    currentRunId: null,
    liveTimer: null,
    pollTimer: null,
    currentView: null,
    currentSubRoute: '',
    routeQuery: {},
    viewRefresh: null,
  }, AD.state || {});

  // -------------------------------------------------------------- lifecycle
  const viewCleanups = [];
  let beforeLeaveGuard = null;

  /** 注册当前视图的清理回调（定时器、ResizeObserver 等），切页或登出时自动执行。 */
  AD.registerCleanup = function (fn) {
    if (typeof fn === 'function') viewCleanups.push(fn);
  };

  AD.runCleanups = function () {
    while (viewCleanups.length) {
      const fn = viewCleanups.pop();
      try { fn(); } catch (err) { /* ignore cleanup error */ }
    }
    beforeLeaveGuard = null;
  };

  /** 注册离页拦截器（如设置页有未保存修改）；返回 Promise<boolean> 表示是否允许离开。 */
  AD.setBeforeLeave = function (fn) {
    beforeLeaveGuard = typeof fn === 'function' ? fn : null;
  };

  AD.checkBeforeLeave = async function () {
    if (!beforeLeaveGuard) return true;
    try { return Boolean(await beforeLeaveGuard()); } catch (err) { return true; }
  };

  // -------------------------------------------------------------- http client
  async function request(method, path, body) {
    const options = { method, headers: {}, credentials: 'same-origin' };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    let response;
    try {
      response = await fetch(path, options);
    } catch (err) {
      const error = new Error('无法连接到服务，请确认服务仍在运行');
      error.status = 0;
      throw error;
    }

    if (response.status === 401) {
      const hadSession = Boolean(AD.state.user);
      AD.state.user = null;
      AD.showLogin?.(hadSession ? '登录状态已过期，请重新登录' : '');
      const error = new Error('未登录');
      error.status = 401;
      throw error;
    }

    const contentType = response.headers.get('content-type') || '';
    let payload = null;
    if (contentType.includes('application/json')) {
      try { payload = await response.json(); } catch (err) { payload = null; }
    } else {
      payload = await response.text();
    }

    if (!response.ok) {
      const error = new Error(extractMessage(payload, response.status));
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  }

  function extractMessage(payload, status) {
    if (payload && typeof payload === 'object') {
      const detail = payload.detail;
      if (typeof detail === 'string') return detail;
      if (detail && typeof detail === 'object') {
        if (detail.errors && typeof detail.errors === 'object') {
          const parts = Object.entries(detail.errors).map(([k, v]) => k + ': ' + v);
          if (parts.length) return parts.join('；');
        }
        if (typeof detail.message === 'string') return detail.message;
      }
      if (typeof payload.message === 'string') return payload.message;
      if (Array.isArray(payload.errors) && payload.errors.length) {
        return payload.errors.map((err) => err.msg || JSON.stringify(err)).join('；');
      }
    }
    if (typeof payload === 'string' && payload.trim()) return payload.slice(0, 300);
    const byStatus = {
      400: '请求无效', 401: '未登录', 403: '没有权限', 404: '资源不存在',
      409: '状态冲突', 422: '参数校验失败', 429: '请求过于频繁', 500: '服务器内部错误',
    };
    return byStatus[status] || ('请求失败（HTTP ' + status + '）');
  }

  AD.api = {
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body === undefined ? {} : body),
    put: (path, body) => request('PUT', path, body),
    patch: (path, body) => request('PATCH', path, body),
    del: (path) => request('DELETE', path),
  };

  // ------------------------------------------------------------- formatting
  function pad(value) { return String(value).padStart(2, '0'); }

  AD.tzOffsetMinutes = null;

  AD.applyTimezone = function (offsetMinutes) {
    if (typeof offsetMinutes === 'number') AD.tzOffsetMinutes = offsetMinutes;
  };

  function toUtcDate(isoOrDate) {
    if (isoOrDate instanceof Date) return isoOrDate;
    const raw = String(isoOrDate || '');
    if (!raw) return new Date(NaN);
    // 已含时区标记（Z 或 ±HH:MM）则直接解析，否则按 UTC 补 Z。
    const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
    return new Date(hasTz ? raw : raw + 'Z');
  }

  function applyOffset(date) {
    if (AD.tzOffsetMinutes === null) return date;
    const minutes = date.getTime() + date.getTimezoneOffset() * 60000 + AD.tzOffsetMinutes * 60000;
    return new Date(minutes);
  }
  AD.applyOffsetDate = function (isoOrDate) {
    return applyOffset(toUtcDate(isoOrDate));
  };

  AD.formatTime = function (isoString, withSeconds) {
    if (!isoString) return '—';
    const date = applyOffset(toUtcDate(isoString));
    if (Number.isNaN(date.getTime())) return '—';
    const base = date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
      + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    return withSeconds ? base + ':' + pad(date.getSeconds()) : base;
  };

  /** 按服务器展示时区格式化图表坐标与时钟：跨天用 MM-DD HH:mm，当天用 HH:mm:ss。 */
  AD.formatTimeClock = function (isoOrDate, withDate) {
    if (!isoOrDate) return '';
    const date = applyOffset(toUtcDate(isoOrDate));
    if (Number.isNaN(date.getTime())) return '';
    const hh = pad(date.getHours());
    const mm = pad(date.getMinutes());
    if (withDate) {
      return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + hh + ':' + mm;
    }
    return hh + ':' + mm + ':' + pad(date.getSeconds());
  };

  AD.formatRelative = function (isoString) {
    if (!isoString) return '—';
    const date = toUtcDate(isoString);
    if (Number.isNaN(date.getTime())) return '—';
    const diff = Math.floor((Date.now() - date.getTime()) / 1000);
    if (diff < 0) return AD.formatCountdown(-diff) + '后';
    if (diff < 60) return diff + ' 秒前';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    if (diff < 2592000) return Math.floor(diff / 86400) + ' 天前';
    return AD.formatTime(isoString);
  };

  AD.formatCountdown = function (seconds) {
    if (seconds <= 0) return '即将';
    if (seconds < 60) return seconds + ' 秒';
    if (seconds < 3600) return Math.floor(seconds / 60) + ' 分钟';
    if (seconds < 86400) {
      const hours = Math.floor(seconds / 3600);
      const minutes = Math.floor((seconds % 3600) / 60);
      return minutes ? hours + ' 小时 ' + minutes + ' 分' : hours + ' 小时';
    }
    return Math.floor(seconds / 86400) + ' 天';
  };

  AD.formatDuration = function (ms) {
    if (ms === null || ms === undefined || ms === 0) return '—';
    const seconds = ms / 1000;
    if (seconds < 1) return Math.round(ms) + 'ms';
    if (seconds < 60) return seconds.toFixed(1) + 's';
    const minutes = Math.floor(seconds / 60);
    const rest = Math.round(seconds % 60);
    if (minutes < 60) return minutes + 'm ' + rest + 's';
    const hours = Math.floor(minutes / 60);
    return hours + 'h ' + (minutes % 60) + 'm';
  };

  AD.formatBytes = function (bytes) {
    if (!bytes && bytes !== 0) return '—';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = Number(bytes);
    let index = 0;
    while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1; }
    return (index === 0 ? Math.round(value) : value.toFixed(1)) + ' ' + units[index];
  };

  AD.shortCommit = function (commit) {
    return commit ? String(commit).slice(0, 8) : '—';
  };

  AD.fmtNum = function (value) {
    return value === null || value === undefined ? '0' : String(value);
  };

  AD.escapeHtml = function (value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  AD.attr = function (value) { return AD.escapeHtml(value); };

  AD.statusLabel = function (status) {
    const map = {
      success: '成功', failed: '失败', running: '运行中',
      queued: '排队中', cancelled: '已取消', skipped: '已跳过',
    };
    return map[status] || status || '未知';
  };

  AD.triggerLabel = function (trigger) {
    return { manual: '手动', schedule: '定时', webhook: 'Webhook', rollback: '回滚', system: '系统' }[trigger] || trigger;
  };

  // ----------------------------------------------------- shared constants --
  AD.STAGE_LABELS = [
    ['artifact', '仅打包', '构建并打包产物，不发布到服务器'],
    ['script', '自定义脚本', '完全由部署脚本控制发布过程'],
    ['release', '发布目录 + 软链', '打包到 releases/N，并把 current 软链切换过去'],
    ['systemd', '发布 + systemd', '切换软链后重启 systemd 服务并校验状态'],
    ['docker', 'Docker 构建', '在发布目录构建镜像，可选执行容器启动命令'],
    ['docker_compose', 'Docker Compose', '执行 docker compose up -d --build'],
    ['compose_inline', 'Compose 内容直填', '直接编辑 compose 内容并启动，不拉取仓库'],
    ['rsync', 'rsync 同步', '把发布目录同步到远端或本地目标路径'],
  ];

  AD.methodLabel = function (method) {
    const found = AD.STAGE_LABELS.find((item) => item[0] === method);
    return found ? found[1] : (method || '');
  };

  AD.METHOD_FIELD_IDS = {
    artifact: [],
    script: ['deploy_script'],
    release: ['deploy_script'],
    systemd: ['service_name', 'deploy_script'],
    docker: ['docker_image', 'docker_command'],
    docker_compose: ['docker_compose_file'],
    compose_inline: ['compose_content'],
    rsync: ['rsync_target', 'rsync_options'],
  };
  AD.METHOD_FIELD_ALL = ['deploy_script', 'service_name', 'docker_image',
    'docker_compose_file', 'compose_content', 'docker_command', 'rsync_target', 'rsync_options'];
  AD.METHOD_REQUIRED = {
    script: ['deploy_script'],
    systemd: ['service_name'],
    docker: ['docker_image'],
    compose_inline: ['compose_content'],
    rsync: ['rsync_target'],
  };
  AD.REPO_FREE_METHODS = ['compose_inline'];
  AD.ROLLBACK_METHODS = ['release', 'systemd', 'script'];
  AD.METHOD_DESCRIPTIONS = {
    artifact: '拉取代码并按打包路径生成 .tar.gz 产物，不发布、不切换软链。',
    script: '在源码目录执行你提供的部署脚本，发布过程完全由脚本控制。',
    release: '打包到 releases/N 并把 current 软链切换到新版本，可在发布后执行脚本并支持一键回滚。',
    systemd: '切换软链后重启指定的 systemd 服务并校验状态，支持本机或远程主机并支持一键回滚。',
    docker: '在发布目录构建镜像；仅在填写启动命令时创建或更新容器（不支持软链回滚）。',
    docker_compose: '在发布目录执行 docker compose up -d --build 更新服务，任务环境变量会自动写入 .env。',
    compose_inline: '直接填写 docker-compose.yml 正文启动服务：不拉取仓库、不构建镜像，'
      + '每次部署先拉取最新镜像再 up；相对路径（如 ./data）持久化在固定目录，升级不会清空数据。',
    rsync: '把发布目录同步到目标路径；填写目标目录时同步更新本地 current 软链。',
  };

  AD.ICONS = {
    play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a.7.7 0 0 0 1.07.6l10.2-6.5a.7.7 0 0 0 0-1.2L9.07 4.9A.7.7 0 0 0 8 5.5z"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="1.6"/></svg>',
    scroll: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4.5h9.5a2 2 0 0 1 2 2v11a2 2 0 0 0 2 2H8.5a2 2 0 0 1-2-2z"/><path d="M8.5 20.5a2 2 0 0 1-2-2v-11a2 2 0 0 0-2-2"/><path d="M10.5 9h5M10.5 12.5h5"/></svg>',
    log: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 5.5h16M4 12h16M4 18.5h10"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4.5L19 9.5a2.1 2.1 0 0 0-3-3L5.5 17 4 20z"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4h-4"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/></svg>',
    exportIcon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4"/><path d="m7 9 5-5 5 5"/><path d="M5 20h14"/></svg>',
    rollback: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
    upgrade: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19.5V7"/><path d="m6.5 12.5 5.5-5.5 5.5 5.5"/><path d="M4.5 4.5h15"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7"/><path d="M6.5 7l.8 11.2A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.8L17.5 7"/><path d="M10.5 11v5M13.5 11v5"/></svg>',
  };

  AD.switchRow = function (id, checked, label, hint, attrs) {
    return `
      <div class="switch-row">
        <label class="switch-text" for="${id}">
          <span class="switch-label">${AD.escapeHtml(label)}</span>
          ${hint ? `<span class="switch-hint">${hint}</span>` : ''}
        </label>
        <label class="switch">
          <input type="checkbox" id="${id}"${checked ? ' checked' : ''}${attrs || ''}>
          <span class="switch-track" aria-hidden="true"></span>
        </label>
      </div>`;
  };

  AD.colorizeLog = function (line) {
    const escaped = AD.escapeHtml(line);
    if (/^\$ /.test(line)) return '<span class="l-cmd">' + escaped + '</span>';
    if (/^! /.test(line)) return '<span class="l-err">' + escaped + '</span>';
    if (/^✓ /.test(line)) return '<span class="l-ok">' + escaped + '</span>';
    if (/^--- /.test(line)) return '<span class="l-stage">' + escaped + '</span>';
    if (/^[=-]{10,}$/.test(line)) return '<span class="l-sep">' + escaped + '</span>';
    if (/^结果: /.test(line)) return '<span class="l-ok">' + escaped + '</span>';
    return escaped;
  };

  AD.runBadgeHtml = function (run) {
    const active = run.is_active !== undefined && run.is_active !== null
      ? Boolean(run.is_active)
      : (run.status === 'queued' || run.status === 'running');
    return `<span class="badge ${AD.escapeHtml(run.status)}">`
      + (active ? `<span class="dot ${AD.escapeHtml(run.status)}"></span>` : '')
      + `${AD.escapeHtml(AD.statusLabel(run.status))}</span>`;
  };

  AD.runActionsHtml = function (run) {
    return `<button class="sm" data-run-log="${run.id}">日志</button>`
      + (run.is_active ? `<button class="sm danger" data-run-cancel="${run.id}">取消</button>` : '');
  };

  /** 统一更新侧边栏「运行记录」旁的活跃计数徽标。 */
  AD.updateActiveRunBadge = function (count) {
    const navPill = document.getElementById('nav-active-count');
    if (!navPill) return;
    const n = Math.max(0, Number(count) || 0);
    navPill.textContent = String(n);
    navPill.classList.toggle('hidden', n <= 0);
  };

  // ------------------------------------------------------------------ toasts
  /** 弹出提示条并返回 { el, dismiss, remove } 句柄，长操作完成后可立即关闭。 */
  AD.toast = function (message, kind, timeout) {
    const root = document.getElementById('toasts');
    if (!root) return { el: null, dismiss() {}, remove() {} };
    const node = document.createElement('div');
    node.className = 'toast ' + (kind || 'info');
    node.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    node.textContent = message;
    root.appendChild(node);

    let gone = false;
    const life = timeout || (kind === 'error' ? 7000 : 3800);
    const dismiss = () => {
      if (gone) return;
      gone = true;
      clearTimeout(autoTimer);
      node.style.transition = 'opacity .22s';
      node.style.opacity = '0';
      setTimeout(() => node.remove(), 230);
    };
    const autoTimer = setTimeout(dismiss, life);
    return { el: node, dismiss, remove: dismiss };
  };

  AD.toastError = (message) => AD.toast(message, 'error');
  AD.toastSuccess = (message) => AD.toast(message, 'success');

  // ------------------------------------------------------------------ modals
  function listFocusable(container) {
    return Array.from(container.querySelectorAll('a, button, input, select, textarea, [tabindex]')).filter((el) => {
      if (el.disabled) return false;
      if (el.tagName === 'A' && !el.getAttribute('href')) return false;
      if (el.tagName === 'INPUT' && el.type === 'hidden') return false;
      const ti = el.getAttribute('tabindex');
      if (ti === '-1') return false;
      if (el.offsetParent === null && el.style?.display === 'none') return false;
      return !el.closest?.('.hidden');
    });
  }

  function trapTabIn(container, event) {
    if (event.key !== 'Tab') return;
    const nodes = listFocusable(container);
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
  AD.trapTabIn = trapTabIn;

  AD.Modal = {
    stack: [],
    open(options) {
      if (!options.stack) this.closeAll();
      const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';
      backdrop.innerHTML =
        '<div class="modal ' + (options.size || '') + '" role="dialog" aria-modal="true">'
        + '<div class="modal-head"><h2>' + AD.escapeHtml(options.title || '') + '</h2>'
        + '<div class="spacer"></div>'
        + (options.headExtra || '')
        + '<button type="button" class="ghost" data-close aria-label="关闭">✕</button></div>'
        + '<div class="modal-body">' + (options.body || '') + '</div>'
        + (options.footer === null ? ''
          : '<div class="modal-foot">'
            + (options.footerLeft || '<div class="left"></div>')
            + (options.footer || '<button type="button" data-close>关闭</button>')
            + '</div>')
        + '</div>';
      document.getElementById('modal-root').appendChild(backdrop);
      const entry = {
        backdrop,
        previousFocus,
        beforeClose: typeof options.beforeClose === 'function' ? options.beforeClose : null,
      };
      this.stack.push(entry);
      backdrop.addEventListener('click', (event) => {
        if (event.target === backdrop) this.requestClose();
        if (event.target.closest('[data-close]')) this.requestClose();
      });
      backdrop.addEventListener('keydown', (event) => {
        if (this.top() !== backdrop) return;
        trapTabIn(backdrop, event);
      });
      if (options.onMount) options.onMount(backdrop);
      // 自动聚焦弹窗内第一个可交互元素（不覆盖 onMount 已手动设定的焦点）。
      if (options.autoFocus !== false && !(typeof backdrop.contains === 'function' && backdrop.contains(document.activeElement))) {
        const dialog = backdrop.querySelector('.modal') || backdrop;
        const focusables = listFocusable(dialog);
        const preferred = focusables.find((el) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName))
          || focusables.find((el) => el.classList?.contains('primary'))
          || focusables[0];
        if (preferred && typeof preferred.focus === 'function') preferred.focus();
      }
      return backdrop;
    },
    top() {
      return this.stack.length ? this.stack[this.stack.length - 1].backdrop : null;
    },
    async requestClose() {
      const entry = this.stack[this.stack.length - 1];
      if (!entry || entry.closing) return;
      if (entry.beforeClose) {
        entry.closing = true;
        let allowed = false;
        try { allowed = await entry.beforeClose(); } catch (err) { allowed = false; }
        entry.closing = false;
        if (!allowed) return;
      }
      if (this.stack[this.stack.length - 1] === entry) this.close();
    },
    close() {
      const entry = this.stack.pop();
      if (entry) {
        entry.backdrop.remove();
        if (entry.previousFocus && entry.previousFocus.isConnected) {
          try { entry.previousFocus.focus(); } catch (err) { /* ignore */ }
        }
      } else {
        const root = document.getElementById('modal-root');
        if (root) root.innerHTML = '';
      }
    },
    remove(backdrop) {
      const index = this.stack.findIndex((entry) => entry.backdrop === backdrop);
      const entry = index >= 0 ? this.stack.splice(index, 1)[0] : null;
      backdrop.remove();
      if (entry && entry.previousFocus && entry.previousFocus.isConnected && !this.stack.length) {
        try { entry.previousFocus.focus(); } catch (err) { /* ignore */ }
      }
    },
    closeAll() {
      const firstEntry = this.stack[0] || null;
      this.stack = [];
      const root = document.getElementById('modal-root');
      if (root) root.innerHTML = '';
      if (firstEntry && firstEntry.previousFocus && firstEntry.previousFocus.isConnected) {
        try { firstEntry.previousFocus.focus(); } catch (err) { /* ignore */ }
      }
    },
  };

  AD.confirm = function (options) {
    return new Promise((resolve) => {
      let settled = false;
      let backdrop;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (backdrop) AD.Modal.remove(backdrop);
        resolve(value);
      };
      const cancelLabel = options.cancelText || '取消';
      backdrop = AD.Modal.open({
        title: options.title || '请确认',
        size: 'narrow',
        stack: true,
        body: '<p>' + AD.escapeHtml(options.message || '') + '</p>'
          + (options.detail ? '<p class="faint">' + AD.escapeHtml(options.detail) + '</p>' : ''),
        footer: '<button type="button" data-cancel>' + AD.escapeHtml(cancelLabel) + '</button>'
          + '<button type="button" class="' + (options.danger ? 'danger' : 'primary') + '" data-ok>'
          + AD.escapeHtml(options.confirmText || '确认') + '</button>',
        onMount(node) {
          node.querySelector('[data-ok]').addEventListener('click', () => finish(true));
          node.querySelector('[data-cancel]').addEventListener('click', () => finish(false));
        },
      });
      const observer = new MutationObserver(() => {
        if (!backdrop.isConnected) { finish(false); observer.disconnect(); }
      });
      observer.observe(document.getElementById('modal-root'), { childList: true });
    });
  };

  AD.prompt = function (options) {
    return new Promise((resolve) => {
      let settled = false;
      let backdrop;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (backdrop) AD.Modal.remove(backdrop);
        resolve(value);
      };
      backdrop = AD.Modal.open({
        title: options.title || '请输入',
        size: 'narrow',
        stack: true,
        body: '<div class="field"><label for="prompt-input">' + AD.escapeHtml(options.label || '值') + '</label>'
          + '<input type="' + (options.type || 'text') + '" id="prompt-input" '
          + 'value="' + AD.attr(options.value || '') + '" '
          + 'placeholder="' + AD.attr(options.placeholder || '') + '"></div>'
          + (options.hint ? '<p class="faint">' + AD.escapeHtml(options.hint) + '</p>' : ''),
        footer: '<button type="button" data-cancel>' + AD.escapeHtml(options.cancelText || '取消') + '</button>'
          + '<button type="button" class="primary" data-ok>' + AD.escapeHtml(options.confirmText || '确认') + '</button>',
        onMount(node) {
          const input = node.querySelector('#prompt-input');
          input.focus();
          input.select();
          input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') { event.preventDefault(); finish(input.value); }
          });
          node.querySelector('[data-ok]').addEventListener('click', () => finish(input.value));
          node.querySelector('[data-cancel]').addEventListener('click', () => finish(null));
        },
      });
      const observer = new MutationObserver(() => {
        if (!backdrop.isConnected) { finish(null); observer.disconnect(); }
      });
      observer.observe(document.getElementById('modal-root'), { childList: true });
    });
  };

  // ------------------------------------------------------------------ misc
  AD.debounce = function (fn, wait) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  };

  AD.copyToClipboard = async function (text) {
    try {
      await navigator.clipboard.writeText(text);
      AD.toastSuccess('已复制到剪贴板');
    } catch (err) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); AD.toastSuccess('已复制到剪贴板'); }
      catch (e2) { AD.toastError('复制失败，请手动选择文本'); }
      area.remove();
    }
  };

  AD.el = function (html) {
    const template = document.createElement('template');
    template.innerHTML = html.trim();
    return template.content.firstElementChild;
  };

  AD.setBusy = function (button, busy, busyText) {
    if (!button) return;
    if (busy) {
      if (!button.dataset.originalText) button.dataset.originalText = button.innerHTML;
      button.disabled = true;
      button.innerHTML = '<span class="spinner"></span> ' + (busyText || '处理中…');
    } else {
      button.disabled = false;
      if (button.dataset.originalText) {
        button.innerHTML = button.dataset.originalText;
        delete button.dataset.originalText;
      }
    }
  };
})(window.AD);
