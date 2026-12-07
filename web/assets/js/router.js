/* AutoDeploy — Application shell, collapsible sidebar, theme toggle, sub-routing & polling. */

(function (AD) {
  'use strict';

  const VIEWS = ['dashboard', 'tasks', 'runs', 'hosts', 'credentials', 'monitor', 'backups', 'settings'];
  const VIEW_TITLES = {
    dashboard: '总览',
    tasks: '任务',
    runs: '运行记录',
    hosts: '主机',
    credentials: '凭据',
    monitor: '监控',
    backups: '备份',
    settings: '设置',
  };
  const SUB_TITLES = {
    'backups:policy': '备份 / 自动备份与云同步',
    'settings:general': '设置 / 常规',
    'settings:account': '设置 / 账号安全',
    'settings:system': '设置 / 系统信息',
    'settings:audit': '设置 / 操作日志',
  };

  function parseHash(rawHash) {
    const clean = String(rawHash || '').replace(/^#\/?/, '');
    const [pathPart, queryPart] = clean.split('?');
    const segments = (pathPart || '').split('/').filter(Boolean);
    let view = segments[0] || 'dashboard';
    let sub = segments[1] || '';
    const query = {};
    if (queryPart) {
      new URLSearchParams(queryPart).forEach((v, k) => { query[k] = v; });
    }
    // 兼容旧路由 #/stats：合并入总览的 30 天趋势视图。
    if (view === 'stats') {
      view = 'dashboard';
      if (!query.days) query.days = '30';
    }
    if (!VIEWS.includes(view)) { view = 'dashboard'; sub = ''; }
    return { view, sub, query };
  }

  function buildHash(view, sub, query) {
    let hash = '#/' + view + (sub ? '/' + sub : '');
    if (query && typeof query === 'object') {
      const params = new URLSearchParams();
      Object.entries(query).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
      });
      const qs = params.toString();
      if (qs) hash += '?' + qs;
    }
    return hash;
  }

  AD.updateTopbarTitle = function (view, sub) {
    const titleEl = document.getElementById('topbar-title');
    if (!titleEl) return;
    const key = sub ? `${view}:${sub}` : '';
    titleEl.textContent = SUB_TITLES[key] || VIEW_TITLES[view] || '总览';
  };

  // ---------------------------------------------------------------- theme
  const THEME_KEY = 'ad.theme';
  const SIDEBAR_KEY = 'ad.sidebarCollapsed';

  const SUN_SVG = '<circle cx="12" cy="12" r="4"></circle>'
    + '<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path>';
  const MOON_SVG = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';

  function applyTheme(theme) {
    const resolved = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', resolved);
    const label = document.getElementById('theme-label');
    const icon = document.getElementById('theme-icon');
    const btn = document.getElementById('theme-toggle');
    if (label) label.textContent = resolved === 'light' ? '切换深色' : '切换浅色';
    if (icon) icon.innerHTML = resolved === 'light' ? MOON_SVG : SUN_SVG;
    if (btn) btn.title = resolved === 'light' ? '切换到深色主题' : '切换到浅色主题';
  }

  function applySidebarCollapsed(collapsed) {
    const shell = document.getElementById('app-view');
    const btn = document.getElementById('sidebar-collapse');
    const label = document.getElementById('sidebar-collapse-label');
    if (!shell) return;
    shell.classList.toggle('sidebar-collapsed', Boolean(collapsed));
    if (label) label.textContent = collapsed ? '展开导航' : '收起导航';
    if (btn) {
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      btn.setAttribute('aria-label', collapsed ? '展开侧边栏' : '折叠侧边栏');
      btn.title = collapsed ? '展开侧边栏' : '折叠侧边栏';
    }
  }

  function closeMobileSidebar() {
    document.getElementById('sidebar')?.classList.remove('mobile-open');
    document.getElementById('sidebar-backdrop')?.classList.remove('visible');
    document.getElementById('sidebar-mobile-btn')?.setAttribute('aria-expanded', 'false');
  }

  // ---------------------------------------------------------------- session
  AD.showLogin = function (message) {
    AD.stopUpdatePanel?.();
    AD.runCleanups?.();
    AD.closeTaskDrawer?.();
    AD.stopLiveLog?.();
    AD.stopAllInlineLogs?.();
    AD.stopPolling();
    closeMobileSidebar();
    document.getElementById('app-view').classList.add('hidden');
    document.getElementById('login-view').classList.remove('hidden');
    const errorBox = document.getElementById('login-error');
    if (message) {
      errorBox.textContent = message;
      errorBox.classList.remove('hidden');
    } else {
      errorBox.classList.add('hidden');
    }
    const input = document.getElementById('username');
    if (input) input.focus();
  };

  AD.showApp = function () {
    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('app-view').classList.remove('hidden');
    const user = AD.state.user || {};
    document.getElementById('user-name').textContent = user.display_name || user.username || '';
    document.getElementById('user-avatar').textContent =
      (user.display_name || user.username || 'A').charAt(0).toUpperCase();
    AD.startPolling();
  };

  async function checkSession() {
    try {
      const data = await AD.api.get('/api/auth/me');
      AD.state.user = data.user;
      AD.showApp();
      return true;
    } catch (err) {
      if (err.status !== 401) {
        AD.showLogin('无法连接服务：' + err.message);
      } else {
        AD.showLogin('');
      }
      return false;
    }
  }

  // ---------------------------------------------------------------- routing
  let lastCommittedHash = '';
  let revertingHash = false;

  AD.navigate = function (view, options) {
    const opts = options || {};
    if (view === 'stats') { view = 'dashboard'; opts.query = Object.assign({ days: '30' }, opts.query || {}); }
    if (!VIEWS.includes(view)) view = 'dashboard';
    const targetHash = buildHash(view, opts.sub || '', opts.query);
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    } else {
      AD.render(view, { sub: opts.sub || '', query: opts.query || {} });
    }
  };

  AD.render = async function (view, routeOpts) {
    const opts = routeOpts || {};
    const sub = opts.sub !== undefined ? opts.sub : (view === AD.state.currentView ? AD.state.currentSubRoute : '');
    const query = opts.query !== undefined ? opts.query : {};

    AD.stopUpdatePanel?.();
    AD.runCleanups?.();
    closeMobileSidebar();

    const container = document.getElementById('content');
    const previousView = AD.state.currentView;
    AD.state.currentView = view;
    AD.state.currentSubRoute = sub;
    AD.state.routeQuery = query;
    AD.state.viewRefresh = null;

    document.querySelectorAll('#nav .nav-item').forEach((item) => {
      const active = item.dataset.view === view;
      item.classList.toggle('active', active);
      if (active) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    AD.updateTopbarTitle(view, sub);

    AD.stopLiveLog?.();
    AD.closeTaskDrawer?.();
    if (AD.stopAllInlineLogs) {
      AD.stopAllInlineLogs();
      if (previousView !== 'tasks') AD.state.expandedTaskId = null;
      if (previousView !== 'tasks') AD.clearInlinePanelSync?.();
    }

    container.innerHTML = '<div class="loading-block"><span class="spinner"></span> 加载中…</div>';
    lastCommittedHash = window.location.hash || buildHash(view, sub, query);
    try {
      await AD.views[view](container, { sub, query });
    } catch (err) {
      if (err.status === 401) return;
      container.innerHTML =
        '<div class="panel"><div class="alert error">加载失败：' + AD.escapeHtml(err.message)
        + '</div><button id="view-retry">重试</button></div>';
      const retry = container.querySelector('#view-retry');
      if (retry) retry.addEventListener('click', () => AD.render(view, { sub, query }));
    }
  };

  window.addEventListener('hashchange', async () => {
    if (revertingHash) { revertingHash = false; return; }
    if (!AD.state.user) return;
    const allowed = await AD.checkBeforeLeave();
    if (!allowed) {
      revertingHash = true;
      window.location.hash = lastCommittedHash || '#/dashboard';
      return;
    }
    const parsed = parseHash(window.location.hash);
    AD.render(parsed.view, { sub: parsed.sub, query: parsed.query });
  });

  // ---------------------------------------------------------------- polling
  AD.startPolling = function () {
    AD.stopPolling();
    AD.state.pollTimer = setInterval(refreshStatus, 5000);
    refreshStatus();
  };

  AD.stopPolling = function () {
    if (AD.state.pollTimer) { clearInterval(AD.state.pollTimer); AD.state.pollTimer = null; }
  };

  async function refreshStatus() {
    if (document.hidden) return;
    const badge = document.getElementById('scheduler-status');
    try {
      const health = await AD.api.get('/api/health');
      AD.applyTimezone(health.timezone_offset_minutes);
      if (badge) {
        badge.className = 'badge ' + (health.scheduler_running ? 'success' : 'failed');
        badge.textContent = health.scheduler_running ? '调度运行中' : '调度已停止';
      }
    } catch (err) {
      if (badge) { badge.className = 'badge failed'; badge.textContent = '服务不可达'; }
      return;
    }
    AD.pollRunStates();
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && AD.state.pollTimer) refreshStatus();
  });

  let runPollBusy = false;
  AD.pollRunStates = async function () {
    if (runPollBusy || !AD.state.viewRefresh || !AD.state.user) return;
    if (document.hidden) return;
    runPollBusy = true;
    try {
      await AD.state.viewRefresh();
    } catch (err) { /* silent retry */ } finally {
      runPollBusy = false;
    }
  };

  // ------------------------------------------------------------------ boot
  function bindGlobalHandlers() {
    document.querySelectorAll('#nav .nav-item[data-view]').forEach((item) => {
      item.addEventListener('click', () => AD.navigate(item.dataset.view));
    });

    // 侧边栏折叠（桌面端）
    const collapseBtn = document.getElementById('sidebar-collapse');
    if (collapseBtn) {
      collapseBtn.addEventListener('click', () => {
        const shell = document.getElementById('app-view');
        const next = !shell.classList.contains('sidebar-collapsed');
        applySidebarCollapsed(next);
        try { localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0'); } catch (err) { /* ignore */ }
      });
    }

    // 侧边栏抽屉（移动端）
    const mobileBtn = document.getElementById('sidebar-mobile-btn');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (mobileBtn) {
      mobileBtn.addEventListener('click', () => {
        const sidebar = document.getElementById('sidebar');
        const opening = !sidebar.classList.contains('mobile-open');
        sidebar.classList.toggle('mobile-open', opening);
        backdrop?.classList.toggle('visible', opening);
        mobileBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
      });
    }
    backdrop?.addEventListener('click', closeMobileSidebar);

    // 浅色/深色主题切换
    const themeBtn = document.getElementById('theme-toggle');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const cur = document.documentElement.getAttribute('data-theme') || 'dark';
        const next = cur === 'light' ? 'dark' : 'light';
        applyTheme(next);
        try { localStorage.setItem(THEME_KEY, next); } catch (err) { /* ignore */ }
      });
    }

    // 登录密码可见切换
    const pwdToggle = document.getElementById('password-toggle');
    const pwdInput = document.getElementById('password');
    if (pwdToggle && pwdInput) {
      pwdToggle.addEventListener('click', () => {
        const show = pwdInput.type === 'password';
        pwdInput.type = show ? 'text' : 'password';
        pwdToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
        pwdToggle.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
        pwdToggle.title = show ? '隐藏密码' : '显示密码';
      });
    }

    // 顶栏点击头像/用户名直达账号安全页
    document.getElementById('user-profile-btn')?.addEventListener('click', () => {
      AD.navigate('settings', { sub: 'account' });
    });

    document.getElementById('logout-btn').addEventListener('click', async () => {
      const allowed = await AD.checkBeforeLeave();
      if (!allowed) return;
      try { await AD.api.post('/api/auth/logout'); } catch (err) { /* ignore */ }
      AD.state.user = null;
      AD.showLogin('已安全退出');
    });

    document.getElementById('login-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = document.getElementById('login-submit');
      const errorBox = document.getElementById('login-error');
      const infoBox = document.getElementById('login-info');
      errorBox.classList.add('hidden');
      infoBox.classList.add('hidden');

      AD.setBusy(button, true, '登录中…');
      try {
        const result = await AD.api.post('/api/auth/login', {
          username: document.getElementById('username').value.trim(),
          password: document.getElementById('password').value,
        });
        AD.state.user = result.user;
        document.getElementById('password').value = '';
        if (pwdInput) pwdInput.type = 'password';
        AD.showApp();
        if (result.user && result.user.display_name) {
          AD.toastSuccess('欢迎回来，' + (result.user.display_name || result.user.username));
        }
        const parsed = parseHash(window.location.hash);
        AD.navigate(parsed.view, { sub: parsed.sub, query: parsed.query });
      } catch (err) {
        errorBox.textContent = err.message;
        errorBox.classList.remove('hidden');
        document.getElementById('password').select();
      }
      AD.setBusy(button, false);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (AD.Modal.stack.length) {
        AD.Modal.requestClose();
        return;
      }
      closeMobileSidebar();
    });
  }

  async function boot() {
    try {
      applyTheme(localStorage.getItem(THEME_KEY) || 'dark');
      applySidebarCollapsed(localStorage.getItem(SIDEBAR_KEY) === '1');
    } catch (err) { /* ignore storage errors */ }

    bindGlobalHandlers();
    const authenticated = await checkSession();
    if (!authenticated) {
      setTimeout(async () => {
        if (!AD.state.user) {
          try {
            const data = await AD.api.get('/api/auth/me');
            AD.state.user = data.user;
            AD.showApp();
            const parsed = parseHash(window.location.hash);
            AD.navigate(parsed.view, { sub: parsed.sub, query: parsed.query });
          } catch (err) { /* still not available */ }
        }
      }, 5000);
      return;
    }
    const parsed = parseHash(window.location.hash);
    AD.render(parsed.view, { sub: parsed.sub, query: parsed.query });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window.AD);
