/* AutoDeploy — Settings view (General / Account / System + Self-Update / Audit Logs). */

window.AD = window.AD || {};
AD.views = AD.views || {};

(function (AD) {
  'use strict';

  const e = AD.escapeHtml;
  const a = AD.attr;
  const switchRow = AD.switchRow;
  const ICONS = AD.ICONS;

  // ======================================================================
  // Settings view
  // ======================================================================
  const SETTINGS_TABS = ['general', 'account', 'system', 'audit'];

  AD.views.settings = async function (container, route) {
    const [data, system, audit, sessions] = await Promise.all([
      AD.api.get('/api/settings'),
      AD.api.get('/api/system'),
      AD.api.get('/api/audit?limit=40'),
      AD.api.get('/api/sessions'),
    ]);
    AD.state.settings = data.settings;

    const initialTab = SETTINGS_TABS.includes(route?.sub) ? route.sub : 'general';
    let activeTab = initialTab;
    let generalDirty = false;
    let auditTimer = null;

    const clearAuditTimer = () => {
      if (auditTimer) { clearInterval(auditTimer); auditTimer = null; }
    };
    AD.registerCleanup(clearAuditTimer);

    container.innerHTML = `
      <div class="view-header"><h1>设置</h1></div>

      <div class="tabs" id="settings-tabs" role="tablist" aria-label="系统设置分类">
        <button type="button" class="tab" role="tab" data-tab="general" aria-selected="false">常规</button>
        <button type="button" class="tab" role="tab" data-tab="account" aria-selected="false">账号安全</button>
        <button type="button" class="tab" role="tab" data-tab="system" aria-selected="false">系统信息</button>
        <button type="button" class="tab" role="tab" data-tab="audit" aria-selected="false">操作日志</button>
      </div>

      <div id="settings-panel"></div>
    `;

    const panel = container.querySelector('#settings-panel');

    const confirmDiscardGeneral = async () => {
      if (!generalDirty) return true;
      return await AD.confirm({
        title: '放弃未保存的设置？',
        message: '常规设置中还有未保存的修改，切换或离开后会丢失。',
        confirmText: '放弃修改',
        cancelText: '继续编辑',
        danger: true,
      });
    };

    const showTab = async (tabName, updateHash = true) => {
      if (tabName !== activeTab && activeTab === 'general') {
        const ok = await confirmDiscardGeneral();
        if (!ok) return;
        generalDirty = false;
      }
      AD.stopUpdatePanel?.();
      clearAuditTimer();
      activeTab = tabName;

      container.querySelectorAll('#settings-tabs .tab').forEach((btn) => {
        const current = btn.dataset.tab === tabName;
        btn.classList.toggle('active', current);
        btn.setAttribute('aria-selected', String(current));
      });
      if (updateHash) {
        const hash = '#/settings/' + tabName;
        if (window.location.hash !== hash && typeof history.replaceState === 'function') {
          history.replaceState(null, '', hash);
        }
        AD.updateTopbarTitle?.('settings', tabName);
      }

      if (tabName === 'general') {
        AD.setBeforeLeave(confirmDiscardGeneral);
        renderGeneralPanel(panel, data, (dirty) => { generalDirty = dirty; }, async (fresh) => {
          if (fresh) {
            data.settings = fresh.settings || data.settings;
            data.proxy_description = fresh.proxy_description || data.proxy_description;
            AD.state.settings = data.settings;
          }
          generalDirty = false;
        });
      } else if (tabName === 'account') {
        AD.setBeforeLeave(null);
        renderAccountPanel(panel, sessions, async () => {
          const fresh = await AD.api.get('/api/sessions');
          sessions.sessions = fresh.sessions || [];
          renderAccountPanel(panel, sessions, () => showTab('account', false));
        });
      } else if (tabName === 'system') {
        AD.setBeforeLeave(null);
        renderSystemPanel(panel, system, data);
        AD.renderUpdatePanel(panel.querySelector('#update-panel'));
      } else if (tabName === 'audit') {
        AD.setBeforeLeave(null);
        auditTimer = renderAuditPanel(panel, audit);
      }
    };

    container.querySelectorAll('#settings-tabs .tab').forEach((tab) => {
      tab.addEventListener('click', () => showTab(tab.dataset.tab));
    });

    await showTab(activeTab, false);
    AD.updateTopbarTitle?.('settings', activeTab);
  };

  function renderGeneralPanel(panel, data, onDirtyChange, onSaved) {
    const s = data.settings;
    const num = (key, label, hint, min, max) => `
      <div class="field">
        <label for="s-${a(key)}">${e(label)}</label>
        <input type="number" id="s-${a(key)}" min="${min}" max="${max}" value="${a(s[key])}">
        <div class="hint">${e(hint)}（${min} ~ ${max}）</div>
      </div>`;

    panel.innerHTML = `
      <div class="grid cols-2">
        <div class="panel">
          <div class="panel-head"><h2>调度与并发</h2></div>
          ${num('poll_interval_seconds', '调度轮询间隔（秒）', '调度器检查到期任务的频率', 1, 300)}
          ${num('max_global_workers', '并发部署上限', '同时运行的部署数量，超出后排队', 1, 32)}
          ${switchRow('s-queue_while_running', s.queue_while_running,
            '任务运行中仍排队下一次触发',
            '不勾选时，任务运行期间到达的调度点会被跳过（推荐）')}
        </div>

        <div class="panel">
          <div class="panel-head"><h2>执行与超时</h2></div>
          ${num('default_timeout_seconds', '默认超时（秒）', '单个部署阶段的默认超时', 10, 86400)}
          ${num('git_timeout_seconds', 'Git 操作超时（秒）', '克隆与拉取的超时', 30, 86400)}
          ${num('kill_grace_seconds', '停止宽限期（秒）', 'SIGTERM 后等待多久强杀', 1, 300)}
        </div>
      </div>

      <div class="grid cols-2">
        <div class="panel">
          <div class="panel-head"><h2>数据保留</h2></div>
          ${num('run_retention_days', '运行记录保留天数', '0 表示不按时间清理', 0, 3650)}
          ${num('run_retention_count', '运行记录保留条数', '0 表示不按条数清理', 0, 1000000)}
          ${num('release_retention_count', '发布版本保留数', '每个任务保留的发布目录数量', 0, 1000)}
          ${num('artifact_retention_count', '打包产物保留数', '每个任务保留的压缩包数量', 0, 1000)}
          ${num('log_max_bytes', '单次运行日志上限（字节）', '超出后截断，避免占满磁盘', 100000, 1000000000)}
        </div>

        <div class="panel">
          <div class="panel-head"><h2>安全与通知</h2></div>
          ${num('session_ttl_hours', '登录有效期（小时）', '会话过期后需要重新登录', 1, 720)}
          ${num('login_max_attempts', '登录失败上限', '超过后临时锁定', 3, 50)}
          ${num('login_lockout_seconds', '锁定时长（秒）', '锁定期间拒绝登录', 10, 86400)}
          <div class="field">
            <label for="s-notify_webhook">全局通知 Webhook</label>
            <input type="text" id="s-notify_webhook" value="${a(s.notify_webhook || '')}"
                   placeholder="https://hooks.example.com/deploy">
            <div class="hint">任务未单独配置时使用；每次运行结束 POST 一条 JSON</div>
          </div>
          <div class="field">
            <label for="s-base_url">外网访问地址</label>
            <input type="text" id="s-base_url" value="${a(s.base_url || '')}"
                   placeholder="https://deploy.example.com">
            <div class="hint">Webhook 触发地址按它生成（含 http/https）。留空则按当前请求自动推断：
              直连时用请求地址，开启下面的「信任反向代理头」后改用 X-Forwarded-Proto / X-Forwarded-Host。
              反代已终止 TLS 却不透传这些头时，必须在这里填写 https 地址</div>
          </div>
          ${switchRow('s-trust_proxy_headers', s.trust_proxy_headers,
            '信任反向代理的 X-Forwarded-For',
            '仅在应用确实位于可信反向代理之后时开启，否则客户端可伪造来源 IP')}
          ${switchRow('s-secure_cookies', s.secure_cookies, '仅通过 HTTPS 发送会话 Cookie',
            '仅在使用 HTTPS 时勾选；纯 HTTP 环境开启后将无法登录')}
        </div>
      </div>

      <div class="grid cols-2">
        <div class="panel">
          <div class="panel-head"><h2>时间与展示</h2></div>
          <div class="field">
            <label for="s-timezone">展示时区</label>
            <input type="text" id="s-timezone" value="${a(s.timezone || 'Asia/Shanghai')}"
                   placeholder="Asia/Shanghai" spellcheck="false">
            <div class="hint">界面上的时间（运行记录、操作日志、下次执行）都按这个时区显示，
              默认 <span class="code-inline">Asia/Shanghai</span>（北京时间）。填
              <span class="code-inline">UTC</span> 可改回世界标准时间；留空则跟随服务器系统时区
              （容器内通常是 UTC）</div>
          </div>
          ${switchRow('s-ip_geo_enabled', s.ip_geo_enabled, '解析来源 IP 的归属地',
            '开启后，操作日志会把公网来源 IP 联网解析成「国家 省份 城市 · 运营商」；内网与 Docker 网桥地址只在本地标注，不会外发。关闭后不再发起任何查询')}
          <div class="divider"></div>
          <div class="row wrap">
            <span class="faint">定时自动备份与云端网盘同步已整合至「备份」页</span>
            <button type="button" class="sm" id="s-goto-backup-policy">前往备份策略</button>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>网络代理</h2>
            <div class="spacer"></div>
            <span class="faint" id="s-proxy-desc">当前：${e(data.proxy_description || '未启用')}</span>
          </div>
          ${switchRow('s-proxy_enabled', s.proxy_enabled, '为 Git 操作启用代理',
            '内网或跨境访问 GitHub 不稳定时启用。代理以环境变量下发给 git，不会写入进程命令行，日志中的密码亦会被脱敏')}
          <div id="s-proxy-fields" style="margin-top:8px">
            <div class="field">
              <label for="s-proxy_url">代理地址</label>
              <input type="text" id="s-proxy_url" value="${a(s.proxy_url || '')}"
                     placeholder="http://proxy.corp.local:8080 或 socks5://127.0.0.1:1080">
              <div class="hint">支持 http / https / socks5；来源 IP 归属地查询同样走这个代理</div>
            </div>
            <div class="field">
              <label for="s-proxy_no_proxy">不使用代理的地址（no_proxy）</label>
              <input type="text" id="s-proxy_no_proxy" value="${a(s.proxy_no_proxy || '')}"
                     placeholder="localhost,127.0.0.1,.corp.local">
              <div class="hint">逗号分隔；内网仓库应在此列出，否则会绕经代理而失败</div>
            </div>
            <div class="form-grid cols-2">
              <div class="field">
                <label for="s-proxy_username">代理用户名</label>
                <input type="text" id="s-proxy_username" value="${a(s.proxy_username || '')}" placeholder="可选">
              </div>
              <div class="field">
                <label for="s-proxy_password">代理密码</label>
                <input type="password" id="s-proxy_password" autocomplete="new-password"
                       placeholder="${s.proxy_password_set ? '已设置，留空表示不修改' : '可选'}">
              </div>
            </div>
            ${switchRow('s-proxy_for_scripts', s.proxy_for_scripts, '构建脚本也使用该代理',
              '开启后 prepare/deploy 脚本中的 npm、pip 等也能联网；内网构建源通常不需要')}
          </div>
        </div>
      </div>

      <div id="settings-result"></div>

      <div class="panel tight">
        <div class="row wrap">
          <span class="faint">配置文件：<span class="mono">${e(data.config_path)}</span></span>
          <div class="spacer"></div>
          <button type="button" class="sm" id="settings-reload">重新载入</button>
        </div>
      </div>

      <div class="sticky-save-bar hidden" id="settings-sticky-bar">
        <span class="badge warning" id="settings-dirty-count">有未保存的修改</span>
        <div class="spacer"></div>
        <button type="button" id="settings-discard">放弃改动</button>
        <button type="button" class="primary" id="settings-save">保存设置</button>
      </div>
    `;

    const stickyBar = panel.querySelector('#settings-sticky-bar');
    const dirtyBadge = panel.querySelector('#settings-dirty-count');
    const dirtyFields = new Set();

    const syncProxyMuting = () => {
      const enabled = panel.querySelector('#s-proxy_enabled')?.checked;
      panel.querySelector('#s-proxy-fields')?.classList.toggle('section-muted', !enabled);
    };
    syncProxyMuting();

    const markFieldDirty = (event) => {
      const id = event?.target?.id;
      if (id && id.startsWith('s-')) dirtyFields.add(id);
      syncProxyMuting();
      onDirtyChange(true);
      stickyBar?.classList.remove('hidden');
      if (dirtyBadge) {
        dirtyBadge.textContent = dirtyFields.size
          ? `已修改 ${dirtyFields.size} 项（未保存）`
          : '有未保存的修改';
      }
    };
    panel.addEventListener('input', markFieldDirty);
    panel.addEventListener('change', markFieldDirty);

    panel.querySelector('#s-goto-backup-policy')?.addEventListener('click', () => {
      AD.navigate('backups', { sub: 'policy' });
    });

    const saveHandler = async (button) => {
      const read = (id) => {
        const node = panel.querySelector(id);
        return node ? Number(node.value) : undefined;
      };
      const payload = {
        poll_interval_seconds: read('#s-poll_interval_seconds'),
        max_global_workers: read('#s-max_global_workers'),
        default_timeout_seconds: read('#s-default_timeout_seconds'),
        git_timeout_seconds: read('#s-git_timeout_seconds'),
        kill_grace_seconds: read('#s-kill_grace_seconds'),
        run_retention_days: read('#s-run_retention_days'),
        run_retention_count: read('#s-run_retention_count'),
        release_retention_count: read('#s-release_retention_count'),
        artifact_retention_count: read('#s-artifact_retention_count'),
        log_max_bytes: read('#s-log_max_bytes'),
        session_ttl_hours: read('#s-session_ttl_hours'),
        login_max_attempts: read('#s-login_max_attempts'),
        login_lockout_seconds: read('#s-login_lockout_seconds'),
        notify_webhook: panel.querySelector('#s-notify_webhook').value.trim(),
        base_url: panel.querySelector('#s-base_url').value.trim(),
        timezone: panel.querySelector('#s-timezone').value.trim(),
        ip_geo_enabled: panel.querySelector('#s-ip_geo_enabled').checked,
        queue_while_running: panel.querySelector('#s-queue_while_running').checked,
        trust_proxy_headers: panel.querySelector('#s-trust_proxy_headers').checked,
        secure_cookies: panel.querySelector('#s-secure_cookies').checked,
        proxy_enabled: panel.querySelector('#s-proxy_enabled').checked,
        proxy_url: panel.querySelector('#s-proxy_url').value.trim(),
        proxy_username: panel.querySelector('#s-proxy_username').value.trim(),
        proxy_no_proxy: panel.querySelector('#s-proxy_no_proxy').value.trim(),
        proxy_for_scripts: panel.querySelector('#s-proxy_for_scripts').checked,
      };
      const proxyPassword = panel.querySelector('#s-proxy_password').value;
      if (proxyPassword) payload.proxy_password = proxyPassword;
      Object.keys(payload).forEach((key) => { if (payload[key] === undefined) delete payload[key]; });

      AD.setBusy(button, true, '保存中…');
      try {
        const result = await AD.api.put('/api/settings', payload);
        dirtyFields.clear();
        onDirtyChange(false);
        stickyBar?.classList.add('hidden');
        await onSaved(result);
        const proxyDesc = panel.querySelector('#s-proxy-desc');
        if (proxyDesc && result.proxy_description) proxyDesc.textContent = '当前：' + result.proxy_description;
        if (typeof result.timezone_offset_minutes === 'number') {
          AD.applyTimezone(result.timezone_offset_minutes);
        }
        panel.querySelector('#settings-result').innerHTML = '<div class="alert success">设置已保存'
          + (result.restart_required ? '；部分设置需要重启服务后生效' : '') + '</div>';
        AD.toastSuccess('设置已保存');
      } catch (err) {
        panel.querySelector('#settings-result').innerHTML =
          '<div class="alert error">' + e(err.message) + '</div>';
      } finally {
        AD.setBusy(button, false);
      }
    };

    panel.querySelector('#settings-save').addEventListener('click', (ev) => saveHandler(ev.currentTarget));
    panel.querySelector('#settings-discard').addEventListener('click', () => {
      onDirtyChange(false);
      renderGeneralPanel(panel, data, onDirtyChange, onSaved);
    });
    panel.querySelector('#settings-reload').addEventListener('click', () => {
      onDirtyChange(false);
      AD.render('settings', { sub: 'general' });
    });
  }

  function renderAccountPanel(panel, sessions, onReloadAccount) {
    const list = sessions.sessions || [];
    panel.innerHTML = `
      <div class="grid cols-2">
        <div class="panel">
          <div class="panel-head"><h2>修改密码</h2></div>
          <div id="pwd-result"></div>
          <div class="field">
            <label for="pwd-current">当前密码</label>
            <input type="password" id="pwd-current" autocomplete="current-password">
          </div>
          <div class="field">
            <label for="pwd-new">新密码</label>
            <input type="password" id="pwd-new" autocomplete="new-password">
            <div class="hint">至少 8 位，需包含大小写字母、数字或符号中的两类</div>
          </div>
          <div class="field">
            <label for="pwd-confirm">确认新密码</label>
            <input type="password" id="pwd-confirm" autocomplete="new-password">
          </div>
          <button type="button" class="primary" id="pwd-save">更新密码</button>
          <div class="hint" style="margin-top:8px">修改后其他设备的登录会立即失效</div>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>登录会话</h2>
            <div class="spacer"></div>
            <button type="button" class="ghost sm" id="revoke-others">退出其他会话</button>
          </div>
          <ul class="release-list">${list.map((item) => `
            <li>
              <span class="mono">${e(item.ip || '未知地址')}</span>
              <span class="truncate faint" style="flex:1" title="${a(item.user_agent)}">${e(shortAgent(item.user_agent))}</span>
              ${item.is_current ? '<span class="badge on">当前</span>' : ''}
              <span class="faint nowrap">${e(AD.formatRelative(item.created_at))}</span>
            </li>`).join('')}
          </ul>
        </div>
      </div>
    `;

    panel.querySelector('#pwd-save').addEventListener('click', async (event) => {
      const body = {
        current_password: panel.querySelector('#pwd-current').value,
        new_password: panel.querySelector('#pwd-new').value,
        confirm_password: panel.querySelector('#pwd-confirm').value,
      };
      AD.setBusy(event.currentTarget, true, '更新中…');
      try {
        const result = await AD.api.post('/api/auth/password', body);
        panel.querySelector('#pwd-result').innerHTML =
          '<div class="alert success">' + e(result.message) + '</div>';
        panel.querySelector('#pwd-current').value = '';
        panel.querySelector('#pwd-new').value = '';
        panel.querySelector('#pwd-confirm').value = '';
        AD.toastSuccess('密码已更新，其他设备会话已失效');
        // 同步刷新右侧会话列表，即时体现其他设备已被注销。
        await onReloadAccount();
      } catch (err) {
        panel.querySelector('#pwd-result').innerHTML =
          '<div class="alert error">' + e(err.message) + '</div>';
      }
      AD.setBusy(event.currentTarget, false);
    });

    panel.querySelector('#revoke-others').addEventListener('click', async (event) => {
      AD.setBusy(event.currentTarget, true);
      try {
        const result = await AD.api.post('/api/sessions/revoke-others');
        AD.toastSuccess('已退出 ' + result.revoked + ' 个其他会话');
        // 原地刷新账号安全页，不再强制跳转回「常规」Tab。
        await onReloadAccount();
      } catch (err) {
        AD.toastError(err.message);
        AD.setBusy(event.currentTarget, false);
      }
    });
  }

  function shortAgent(agent) {
    const text = String(agent || '未知客户端');
    if (text.length <= 44) return text;
    return text.slice(0, 44) + '…';
  }

  function renderSystemPanel(panel, system, data) {
    const s = data.settings;
    panel.innerHTML = `
      <div class="panel" id="update-panel">
        <div class="panel-head"><h2>版本更新</h2>
          <div class="spacer"></div>
          <span class="faint">程序代码更新</span>
        </div>
        <div id="upd-body"></div>
      </div>

      <div class="grid cols-2">
        <div class="panel">
          <div class="panel-head"><h2>运行环境</h2></div>
          <dl class="kv">
            <dt>版本</dt><dd>${e(system.version)}</dd>
            <dt>Python</dt><dd>${e(system.python)}</dd>
            <dt>系统</dt><dd>${e(system.platform)}</dd>
            <dt>主机名</dt><dd>${e(system.hostname)}</dd>
            <dt>进程 ID</dt><dd class="mono">${system.pid}</dd>
            <dt>数据目录</dt><dd class="mono">${e(system.data_dir)}</dd>
            <dt>数据库</dt><dd class="mono">${e(system.db_path)}
              <span class="faint">（${e(AD.formatBytes(system.db_size))}）</span></dd>
          </dl>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>依赖命令</h2></div>
          <ul class="release-list">${Object.entries(system.binaries || {}).map(([name, path]) => `
            <li>
              <span class="mono" style="flex:1">${e(name)}</span>
              ${path ? `<span class="badge on">✓</span><span class="faint mono truncate" style="max-width:220px">${e(path)}</span>`
                     : '<span class="badge off">未安装</span>'}
            </li>`).join('')}
          </ul>
          <div class="hint" style="margin-top:10px">
            部署脚本、Docker、systemd、rsync 等能力取决于对应命令是否存在。
          </div>
        </div>
      </div>

      <div class="grid cols-2">
        <div class="panel">
          <div class="panel-head"><h2>磁盘与调度</h2>
            <div class="spacer"></div>
            <button type="button" class="ghost sm" id="sys-run-maintenance">立即清理过期数据</button>
          </div>
          <dl class="kv">
            <dt>磁盘总量</dt><dd>${e(AD.formatBytes(system.disk.total))}</dd>
            <dt>已使用</dt><dd>${e(AD.formatBytes(system.disk.used))}</dd>
            <dt>剩余</dt><dd>${e(AD.formatBytes(system.disk.free))}</dd>
            <dt>调度器</dt><dd>${system.scheduler.running ? '<span class="badge on">运行中</span>' : '<span class="badge failed">已停止</span>'}</dd>
            <dt>并发占用</dt><dd>${system.scheduler.active_runs} / ${system.scheduler.max_global_workers}</dd>
          </dl>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>服务器配置</h2></div>
          <dl class="kv">
            <dt>监听地址</dt><dd class="mono">${e(s.host)}:${e(s.port)}</dd>
            <dt>Shell</dt><dd class="mono">${e(s.shell)}</dd>
            <dt>时区</dt><dd>${e(s.timezone)}</dd>
            <dt>默认分支</dt><dd class="mono">${e(s.default_branch)}</dd>
          </dl>
          <div class="hint" style="margin-top:10px">
            监听地址与端口通过命令行参数 <span class="code-inline">--host/--port</span> 或环境变量
            <span class="code-inline">AUTODEPLOY_HOST/AUTODEPLOY_PORT</span> 配置。
          </div>
          <div class="divider"></div>
          <div class="row wrap">
            <button type="button" id="export-all">导出全部数据</button>
            <button type="button" id="export-audit">导出操作日志</button>
          </div>
        </div>
      </div>
    `;

    panel.querySelector('#export-all').addEventListener('click', () => { window.location.href = '/api/export'; });
    panel.querySelector('#export-audit').addEventListener('click', () => { window.location.href = '/api/audit/export'; });
    panel.querySelector('#sys-run-maintenance')?.addEventListener('click', async (event) => {
      const ok = await AD.confirm({
        title: '立即清理过期数据',
        message: '确定按当前保留策略执行一次数据清理吗？',
        detail: '将清理超期的运行记录、历史发布版本与过期会话。',
        confirmText: '开始清理',
      });
      if (!ok) return;
      AD.setBusy(event.currentTarget, true, '清理中…');
      try {
        const result = await AD.api.post('/api/maintenance/run');
        const r = result.report || {};
        AD.toastSuccess(`清理完成：${r.runs || 0} 条记录、${r.releases || 0} 个旧版本、${r.sessions || 0} 个会话`);
      } catch (err) {
        AD.toastError(err.message);
      } finally {
        AD.setBusy(event.currentTarget, false);
      }
    });
  }

  function renderAuditPanel(panel, audit) {
    let entries = audit.entries || [];
    let actionFilter = '';
    let searchKeyword = '';
    const ACTION_LABELS = {
      login_success: '登录成功', login_failed: '登录失败', login_locked: '登录被锁定',
      logout: '退出登录', password_changed: '修改密码', password_change_failed: '修改密码失败',
      admin_bootstrapped: '初始化管理员', task_created: '创建任务', task_updated: '更新任务',
      task_deleted: '删除任务', task_toggled: '启停任务', task_files_cleaned: '清理任务文件',
      run_triggered: '触发运行', run_dispatched: '调度运行', run_cancelled: '取消运行',
      webhook_rejected: 'Webhook 调用被拒（任务已暂停）', webhook_auth_failed: 'Webhook 鉴权失败',
      webhook_rate_limited: 'Webhook 触发被限流（并发已满）',
      run_deleted: '删除记录', run_interrupted: '运行中断', rollback: '回滚',
      settings_updated: '更新设置', maintenance_run: '执行清理', sessions_revoked: '撤销会话',
    };
    AD.applyTimezone(audit.timezone_offset_minutes);

    const uniqueActions = Array.from(new Set(entries.map((item) => item.action).filter(Boolean)));
    panel.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <h2>操作日志</h2>
          <span class="faint" id="audit-meta">最近 ${entries.length} 条 · 时间按 ${e(audit.timezone || '服务器时区')}</span>
          <div class="spacer"></div>
          <select id="audit-action-filter" class="filter-select" aria-label="按动作筛选" style="min-width:140px;padding:5px 8px;font-size:12.5px">
            <option value="">全部动作</option>
            ${uniqueActions.map((act) => `<option value="${a(act)}">${e(ACTION_LABELS[act] || act)}</option>`).join('')}
          </select>
          <input type="text" id="audit-search" class="filter-search" placeholder="搜索对象/详情/IP" aria-label="搜索操作日志" style="width:180px;padding:5px 8px;font-size:12.5px">
          <button type="button" class="sm" id="audit-refresh">刷新</button>
          <button type="button" class="sm" id="audit-export">导出 CSV</button>
        </div>
        <div id="audit-table-wrap"></div>
        ${audit.ip_geo_enabled === false ? `<div class="hint" style="margin-top:10px">
          来源 IP 归属地解析已关闭，可在「常规」页重新开启。</div>` : ''}
      </div>
    `;

    function auditLocationCell(entry) {
      const location = String(entry.ip_location || '');
      if (location) return e(location);
      if (!entry.ip) return '<span class="faint">—</span>';
      return audit.ip_geo_enabled === false
        ? '<span class="faint">未解析</span>'
        : '<span class="faint" title="正在查询归属地">解析中…</span>';
    }

    function auditRow(entry) {
      return `<tr data-audit-id="${entry.id}">
        <td class="dim nowrap" data-label="时间">${e(AD.formatTime(entry.ts, true))}</td>
        <td data-label="操作人">${e(entry.actor || '系统')}</td>
        <td data-label="动作">${e(ACTION_LABELS[entry.action] || entry.action)}</td>
        <td class="mono dim" data-label="对象">${e(entry.target || '—')}</td>
        <td class="truncate" style="max-width:280px" data-label="详情" title="${a(entry.detail)}">${e(entry.detail || '—')}</td>
        <td class="mono dim" data-label="来源 IP">${e(entry.ip || '—')}</td>
        <td class="dim truncate" style="max-width:220px" data-label="IP 归属地">${auditLocationCell(entry)}</td>
      </tr>`;
    }

    const paintTable = () => {
      const kw = searchKeyword.trim().toLowerCase();
      const filtered = entries.filter((entry) => {
        if (actionFilter && entry.action !== actionFilter) return false;
        if (!kw) return true;
        const hay = [entry.actor, entry.action, ACTION_LABELS[entry.action], entry.target, entry.detail, entry.ip, entry.ip_location]
          .filter(Boolean).join(' ').toLowerCase();
        return hay.includes(kw);
      });
      const wrap = panel.querySelector('#audit-table-wrap');
      if (wrap) {
        wrap.innerHTML = filtered.length
          ? `<div class="table-wrap"><table class="responsive-table">
              <thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>详情</th><th>来源 IP</th><th>IP 归属地</th></tr></thead>
              <tbody>${filtered.map(auditRow).join('')}</tbody>
            </table></div>`
          : '<div class="empty">没有匹配的操作记录</div>';
      }
      const meta = panel.querySelector('#audit-meta');
      if (meta) {
        meta.textContent = (actionFilter || kw)
          ? `筛选出 ${filtered.length} / ${entries.length} 条 · 时间按 ${audit.timezone || '服务器时区'}`
          : `最近 ${entries.length} 条 · 时间按 ${audit.timezone || '服务器时区'}`;
      }
    };
    paintTable();

    panel.querySelector('#audit-action-filter').addEventListener('change', (ev) => {
      actionFilter = ev.currentTarget.value;
      paintTable();
    });
    panel.querySelector('#audit-search').addEventListener('input', AD.debounce((ev) => {
      searchKeyword = ev.target.value;
      paintTable();
    }, 180));
    panel.querySelector('#audit-export').addEventListener('click', () => {
      window.location.href = '/api/audit/export';
    });
    panel.querySelector('#audit-refresh').addEventListener('click', async (ev) => {
      AD.setBusy(ev.currentTarget, true, '刷新中…');
      try {
        const fresh = await AD.api.get('/api/audit?limit=100');
        entries = fresh.entries || [];
        paintTable();
      } catch (err) {
        AD.toastError(err.message);
      } finally {
        AD.setBusy(ev.currentTarget, false);
      }
    });

    const pending = entries.filter((entry) => entry.ip && !entry.ip_location);
    if (pending.length && audit.ip_geo_enabled !== false) {
      let attempts = 0;
      const timer = setInterval(async () => {
        attempts += 1;
        if (!panel.isConnected || attempts > 12) { clearInterval(timer); return; }
        let fresh;
        try {
          fresh = await AD.api.get('/api/audit?limit=' + Math.max(entries.length, 40));
        } catch (err) { clearInterval(timer); return; }
        const byId = new Map((fresh.entries || []).map((row) => [String(row.id), row]));
        let remaining = 0;
        entries.forEach((entry) => {
          const row = byId.get(String(entry.id));
          if (!row || !row.ip_location || entry.ip_location) return;
          entry.ip_location = row.ip_location;
          const cell = panel.querySelector(`tr[data-audit-id="${entry.id}"] td:last-child`);
          if (cell) cell.textContent = row.ip_location;
        });
        entries.forEach((entry) => { if (entry.ip && !entry.ip_location) remaining += 1; });
        if (!remaining) clearInterval(timer);
      }, 4000);
      return timer;
    }
    return null;
  }

  // ======================================================================
  // 一键更新（受控自更新面板）
  // ======================================================================
  let updateSession = null;
  const versionText = (v) => 'v' + String(v || '').replace(/^[vV]+/, '');
  const bareVersion = (v) => String(v || '').replace(/^[vV]+/, '');

  // 读取本页前端聚合指纹（优先 <meta name="ad-frontend-fp">，兼容旧版 views.js?v=）。
  const pageViewsFingerprint = (() => {
    try {
      const meta = document.querySelector('meta[name="ad-frontend-fp"]');
      const metaVal = meta && meta.getAttribute('content');
      if (metaVal && /^[0-9a-f]{8,}$/i.test(metaVal)) return metaVal;
      const scripts = document.querySelectorAll('script[src]');
      for (const script of scripts) {
        const match = /\/assets\/views\.js\?v=([0-9a-f]+)/.exec(script.getAttribute('src'));
        if (match) return match[1];
      }
      return '';
    } catch (err) { return ''; }
  })();

  const UPD_STAGE_LABELS = {
    queued: '排队中', checking: '检查中', downloading: '下载中', backing_up: '备份代码',
    applying: '替换代码', dependencies: '更新依赖', pulling_image: '拉取镜像',
    recreating: '重建容器', restarting: '等待重启确认',
    preparing: '升级准备', prepared: '等待切换', switching: '切换版本',
    executing: '升级执行器运行中', verifying: '验证新版本',
    rolled_back: '已恢复旧版本', attention: '需要人工处理', recovery_required: '需要人工恢复',
    done: '已确认完成', failed: '失败', error: '失败', idle: '尚未更新',
    unverified: '历史操作未确认',
  };
  const UPD_STAGE_STEPS = {
    docker: ['pulling_image', 'executing', 'verifying'],
    docker_recreate: ['pulling_image', 'recreating', 'restarting'],
    bare: ['downloading', 'backing_up', 'applying', 'dependencies', 'restarting'],
  };

  AD.stopUpdatePanel = function () {
    if (!updateSession) return;
    updateSession.stopped = true;
    clearTimeout(updateSession.timer);
    if (updateSession.closeMenuListener) {
      document.removeEventListener?.('click', updateSession.closeMenuListener);
      document.removeEventListener?.('keydown', updateSession.closeMenuKey);
    }
    updateSession.controllers.forEach((controller) => controller.abort());
    updateSession = null;
  };
  window.addEventListener('pagehide', AD.stopUpdatePanel);

  AD.renderUpdatePanel = function (panel) {
    const previous = updateSession?.panel === panel ? updateSession : null;
    AD.stopUpdatePanel();
    if (!panel) return;
    const ctx = {
      panel, stopped: false, timer: null, failures: 0, polls: 0,
      deadline: Date.now() + 30 * 60 * 1000,
      state: previous?.state || null,
      check: previous?.check || null,
      checking: false,
      settings: previous?.settings || null,
      runMode: previous?.runMode || null,
      rollbackOpen: false,
      logView: previous?.logView || { top: 0, left: 0, follow: true },
      rowSig: null, progSig: null,
      controllers: new Set(),
    };
    updateSession = ctx;
    panel.querySelector('#upd-body').innerHTML =
      '<div class="upd-row" id="upd-row"></div>'
      + '<div id="upd-alerts"></div>'
      + '<div id="upd-progress"></div>';
    loadUpdateSettings(ctx);
    loadUpdateHistory(ctx);
    drawUpdateRow(ctx);
    drawUpdateProgress(ctx);
    pollUpdateStatus(ctx);
  };
  const updateAlive = (ctx) => !ctx.stopped && ctx.panel.isConnected;

  async function updateRequest(ctx, path, method = 'GET', payload, timeout = 10000) {
    const controller = new AbortController();
    ctx.controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store',
        signal: controller.signal, headers: { 'Content-Type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) {
        const err = new Error(response.status === 401 ? '登录已过期，请重新登录后打开更新卡片恢复状态' :
          (typeof data.detail === 'string' ? data.detail : '服务请求失败（HTTP ' + response.status + '）'));
        err.status = response.status;
        throw err;
      }
      return data;
    } finally { clearTimeout(timer); ctx.controllers.delete(controller); }
  }

  function updateError(ctx, message) {
    if (!updateAlive(ctx)) return;
    const box = ctx.panel.querySelector('#upd-alerts');
    box.innerHTML = '<div id="upd-error" class="alert error">' + e(message)
      + '<div><button id="upd-resume">重新读取状态</button></div></div>';
    box.querySelector('#upd-resume')?.addEventListener('click', () => AD.renderUpdatePanel(ctx.panel));
  }

  async function loadUpdateSettings(ctx) {
    try {
      const data = await updateRequest(ctx, '/api/settings');
      if (updateAlive(ctx)) ctx.settings = data;
    } catch (err) { /* ignore */ }
  }

  async function loadUpdateHistory(ctx) {
    try {
      const data = await updateRequest(ctx, '/api/system/self-update/history', 'GET', undefined, 20000);
      if (updateAlive(ctx)) { ctx.historyData = data; drawUpdateRow(ctx); }
    } catch (err) { /* ignore */ }
  }

  function updateConfirmed(state) {
    return state.stage === 'done' && state.confirmed_operation_id === state.operation_id && state.operation_id
      && state.confirmed_operation === state.operation && ['update', 'rollback'].includes(state.operation)
      && state.boot_id && state.boot_id !== state.before_boot_id
      && (!state.expected_version || (bareVersion(state.current_version) === state.expected_version
        && bareVersion(state.version) === state.expected_version));
  }

  function canSelfUpgrade(ctx) {
    return ctx.runMode !== 'docker_no_socket';
  }

  function drawUpdateRow(ctx) {
    const row = ctx.panel.querySelector('#upd-row');
    if (!row) return;
    const state = ctx.state || {};
    const current = state.current_version || (ctx.check && ctx.check.current) || '';
    const active = Boolean(state.active);
    const isAdmin = Boolean(AD.state.user && AD.state.user.is_admin);
    let latest;
    if (ctx.checking) {
      latest = '<span class="upd-latest dim">正在检查最新版本…</span>';
    } else if (!ctx.check) {
      latest = '<span class="upd-latest dim">尚未检查</span>';
    } else if (ctx.check.error) {
      latest = '<span class="upd-latest danger" title="' + a(ctx.check.error) + '">检查失败：'
        + e(ctx.check.error) + '</span><button class="ghost sm" id="upd-recheck">重试</button>';
    } else if (ctx.check.update_available) {
      const target = versionText(ctx.check.latest);
      if (!isAdmin) {
        latest = '<span class="upd-latest">最新版本 <strong class="mono">' + e(target) + '</strong></span>'
          + '<span class="dim">升级需要管理员登录</span>';
      } else if (!canSelfUpgrade(ctx)) {
        latest = '<span class="upd-latest">最新版本 <strong class="mono">' + e(target) + '</strong></span>'
          + '<span class="upd-hint-block danger" id="upd-hint">' + e(state.upgrade_hint || '当前环境不支持面板内升级，请使用服务器上的一键脚本升级。') + '</span>';
      } else {
        latest = '<span class="upd-latest">最新版本 <strong class="mono">' + e(target) + '</strong></span>'
          + '<button class="icon-btn run" id="upd-upgrade" title="一键升级到 ' + a(target) + '"'
          + (active ? ' disabled' : '') + ' aria-label="升级到 ' + a(target) + '">' + ICONS.upgrade + '</button>';
      }
    } else {
      latest = '<span class="upd-latest dim">当前已是最新版本</span>';
    }
    const signature = [current, active, ctx.checking, latest, ctx.rollbackOpen, isAdmin,
      Boolean(ctx.historyData)].join('|');
    if (signature === ctx.rowSig) return;
    ctx.rowSig = signature;
    row.innerHTML = '<span class="upd-item">当前版本 <strong class="mono">'
      + e(current ? versionText(current) : '未知') + '</strong></span>'
      + '<span class="upd-item" id="upd-latest">' + latest + '</span>'
      + '<div class="spacer"></div>'
      + (isAdmin ? '<div class="upd-rollback-wrap" id="upd-rollback-wrap"></div>' : '')
      + '<button class="sm" id="upd-history">升级日志</button>'
      + (isAdmin ? '<button class="sm" id="upd-config">配置</button>' : '');
    row.querySelector('#upd-recheck')?.addEventListener('click', () => runUpdateCheck(ctx, true));
    row.querySelector('#upd-upgrade')?.addEventListener('click',
      () => startUpdateOperation(ctx, 'update', ctx.check.latest));
    row.querySelector('#upd-history')?.addEventListener('click', () => openUpdateHistory(ctx));
    row.querySelector('#upd-config')?.addEventListener('click', () => openUpdateConfig(ctx));
    if (isAdmin) drawRollbackMenu(ctx, row.querySelector('#upd-rollback-wrap'), active);
  }

  function drawRollbackMenu(ctx, wrap, active) {
    if (!wrap) return;
    const targets = rollbackTargets(ctx);
    if (!targets.length) { wrap.innerHTML = ''; return; }
    // 修复：展开后不再禁用触发按钮，再次点击、点击外部或按 Escape 均可关闭菜单。
    wrap.innerHTML = '<button type="button" class="sm" id="upd-rollback" aria-haspopup="true" aria-expanded="'
      + (ctx.rollbackOpen ? 'true' : 'false') + '"'
      + (active ? ' disabled' : '') + '>回退 ▾</button>'
      + (ctx.rollbackOpen ? '<div class="upd-rollback-menu" id="upd-rollback-menu">'
        + '<div class="hint">回退到：</div>'
        + targets.map((item) => '<button type="button" class="sm menu-item" data-upd-rollback="'
          + a(item.value) + '" data-upd-rollback-kind="' + a(item.kind) + '">'
          + e(item.label) + '</button>').join('')
        + '</div>' : '');

    if (ctx.closeMenuListener) {
      document.removeEventListener?.('click', ctx.closeMenuListener);
      document.removeEventListener?.('keydown', ctx.closeMenuKey);
      ctx.closeMenuListener = null;
      ctx.closeMenuKey = null;
    }
    if (ctx.rollbackOpen && typeof document.addEventListener === 'function') {
      ctx.closeMenuListener = (ev) => {
        if (!updateAlive(ctx)) return;
        if (ev.target && ev.target.closest && ev.target.closest('#upd-rollback-wrap')) return;
        ctx.rollbackOpen = false;
        drawUpdateRow(ctx);
      };
      ctx.closeMenuKey = (ev) => {
        if (ev.key === 'Escape' && updateAlive(ctx) && ctx.rollbackOpen) {
          ctx.rollbackOpen = false;
          drawUpdateRow(ctx);
        }
      };
      document.addEventListener('click', ctx.closeMenuListener);
      document.addEventListener('keydown', ctx.closeMenuKey);
    }

    wrap.querySelector('#upd-rollback')?.addEventListener('click', () => {
      if (ctx.rollbackOpen) { ctx.rollbackOpen = false; drawUpdateRow(ctx); return; }
      updateRequest(ctx, '/api/system/self-update/history', 'GET', undefined, 20000)
        .then((data) => { if (updateAlive(ctx)) { ctx.historyData = data; ctx.rollbackOpen = true; drawUpdateRow(ctx); } })
        .catch(() => { if (updateAlive(ctx)) updateError(ctx, '读取可回退版本失败'); });
    });
    wrap.querySelectorAll('[data-upd-rollback]').forEach((button) => {
      button.addEventListener('click', () => {
        const kind = button.dataset.updRollbackKind;
        const val = button.dataset.updRollback;
        ctx.rollbackOpen = false;
        drawUpdateRow(ctx);
        startUpdateOperation(ctx, 'rollback', val, kind === 'image' ? { target_image: val } : {});
      });
    });
  }

  function rollbackTargets(ctx) {
    const data = ctx.historyData;
    if (!data) return [];
    const mode = ctx.runMode || data.run_mode || '';
    const current = data.current_version || (ctx.state && ctx.state.current_version) || '';
    const targets = [];
    if (mode === 'docker') {
      const seen = new Set();
      (data.entries || []).forEach((entry) => {
        const ref = String(entry.from_image || '');
        if (!ref || seen.has(ref)) return;
        seen.add(ref);
        const tag = ref.split(':').pop() || ref;
        if (tag && bareVersion(current) && tag === bareVersion(current)) return;
        targets.push({ kind: 'image', value: ref, label: versionText(tag) });
      });
    } else {
      (data.backups || []).forEach((item) => {
        if (bareVersion(item.version) === bareVersion(current)) return;
        targets.push({ kind: 'version', value: item.version, label: versionText(item.version) });
      });
    }
    return targets.slice(0, 5);
  }

  function drawUpdateProgress(ctx) {
    const box = ctx.panel.querySelector('#upd-progress');
    if (!box) return;
    const state = ctx.state;
    const view = ctx.logView;
    const previousLog = box.querySelector('#upd-log');
    if (previousLog && previousLog.clientHeight > 0) {
      view.top = previousLog.scrollTop;
      view.left = previousLog.scrollLeft;
      view.follow = previousLog.scrollHeight - previousLog.clientHeight - previousLog.scrollTop <= 32;
    }
    if (!state || (state.stage === 'idle' && !state.operation && !state.error)) {
      if (box.innerHTML) box.innerHTML = '';
      ctx.progSig = '';
      return;
    }
    const confirmed = updateConfirmed(state);
    const unverified = state.stage === 'unverified' || (state.stage === 'done' && !confirmed)
      || (state.stage === 'restarting' && !state.active);
    const failed = Boolean(state.error) || ['failed', 'error'].includes(state.stage);
    const stageTone = { attention: 'warning', recovery_required: 'error', rolled_back: 'warning' }[state.stage] || '';
    const tone = stageTone || (failed ? 'error' : unverified ? 'warning' : confirmed ? 'success'
      : state.active ? 'info' : 'neutral');
    const label = unverified ? '历史操作未确认' : UPD_STAGE_LABELS[state.stage] || state.stage || '状态未知';
    const logs = state.log || [];
    const steps = (state.restart === 'docker-recreate' ? UPD_STAGE_STEPS.docker_recreate
      : ctx.runMode === 'docker' ? UPD_STAGE_STEPS.docker : UPD_STAGE_STEPS.bare);
    const stepStage = steps.includes(state.stage) ? state.stage
      : ['preparing', 'prepared', 'switching'].includes(state.stage) && steps.includes('executing')
        ? 'executing' : null;
    const restoreRef = state.from_image_ref || '';
    const signature = [state.stage, state.active, tone, label, confirmed, unverified,
      state.target_version, state.version, state.error, state.notice, logs.length, logs[logs.length - 1],
      restoreRef].join('|');
    if (signature === ctx.progSig) return;
    ctx.progSig = signature;
    let html = '<div id="upd-operation" class="alert ' + tone + '" data-upd-stage="' + a(state.stage || '') + '">'
      + (state.active ? '当前操作状态：' : '上次操作状态：') + e(label)
      + (state.target_version ? ' · 目标版本 ' + e(versionText(state.target_version)) : '')
      + (state.error ? '<div class="upd-operation-error">' + e(state.error) + '</div>' : '') + '</div>';
    if (state.stage === 'attention') {
      html += '<div>'
        + (restoreRef ? '<button class="sm" id="upd-attention-restore">恢复到升级前版本</button>' : '')
        + '<button class="sm" id="upd-attention-wait">继续等待</button>'
        + '<button class="sm" id="upd-attention-resolve">我已手动处理</button></div>';
    } else if (state.stage === 'recovery_required') {
      html += '<div>'
        + (restoreRef ? '<button class="sm" id="upd-recovery-restore">恢复到升级前版本</button>' : '')
        + '<button class="sm" id="upd-recovery-resolve">我已手动处理</button></div>';
    } else if (state.stage === 'rolled_back') {
      html += '<div class="alert warning">升级失败，已自动恢复到升级前版本；旧容器继续提供服务</div>';
    }
    if (state.active && stepStage) {
      const index = steps.indexOf(stepStage);
      html += '<div class="upd-steps" id="upd-steps">' + steps.map((stage, i) => {
        const tone2 = i < index ? 'done' : i === index ? 'current' : 'todo';
        return '<span class="upd-step ' + tone2 + '"><span class="upd-step-dot"></span>'
          + e(UPD_STAGE_LABELS[stage] || stage) + '</span>';
      }).join('<span class="upd-step-line"></span>') + '</div>';
    }
    if (state.notice) {
      html += '<div class="alert warning">' + e(state.notice) + '</div>';
    } else if (unverified) {
      html += '<div class="alert warning">缺少目标版本及操作的完整确认，不能判定成功或自动刷新；可重新读取状态或检查更新。</div>';
    }
    const pageIsStale = !state.frontend_fingerprint || !pageViewsFingerprint
      || pageViewsFingerprint !== state.frontend_fingerprint;
    if (confirmed && pageIsStale) {
      html += '<div class="alert success" id="upd-done">版本已更新为 <strong class="mono">'
        + e(versionText(state.version || state.target_version)) + '</strong>，请刷新页面以加载新界面。'
        + '<div><button class="primary sm" id="upd-reload">刷新页面</button></div></div>';
    }
    if (failed && !stageTone && state.operation_id && state.operation === 'update') {
      html += '<div><button class="sm" id="upd-failed-rollback">回退到升级前版本</button></div>';
    }
    if (state.active || logs.length) {
      html += '<div class="upd-log-wrap"><div class="upd-log-head">升级过程日志'
        + '<span class="dim"> · ' + logs.length + ' 条</span></div>'
        + '<div id="upd-log" class="log-view" tabindex="0" aria-label="更新操作日志">'
        + (logs.length ? logs.map(e).join('\n') : '暂无日志') + '</div></div>';
    }
    box.innerHTML = html;
    const log = box.querySelector('#upd-log');
    if (log) {
      log.scrollTop = view.follow ? Math.max(0, log.scrollHeight - log.clientHeight) : view.top;
      log.scrollLeft = view.left;
      log.addEventListener('scroll', () => {
        if (!updateAlive(ctx) || ctx.panel.querySelector('#upd-log') !== log) return;
        view.top = log.scrollTop;
        view.left = log.scrollLeft;
        view.follow = log.scrollHeight - log.clientHeight - log.scrollTop <= 32;
      });
    }
    box.querySelector('#upd-reload')?.addEventListener('click', () => {
      AD.stopUpdatePanel();
      location.reload();
    });
    box.querySelector('#upd-failed-rollback')?.addEventListener('click', () => {
      const ref = ctx.state && (ctx.state.from_image_ref || ctx.state.from_image);
      if (ref) startUpdateOperation(ctx, 'rollback', ref.split(':').pop() || ref, { target_image: ref });
      else startUpdateOperation(ctx, 'rollback', '');
    });
    const restoreUpgrade = () => {
      const ref = ctx.state && ctx.state.from_image_ref;
      if (ref) startUpdateOperation(ctx, 'rollback', ref.split(':').pop() || ref, { target_image: ref });
      else startUpdateOperation(ctx, 'rollback', '');
    };
    box.querySelector('#upd-attention-restore')?.addEventListener('click', restoreUpgrade);
    box.querySelector('#upd-recovery-restore')?.addEventListener('click', restoreUpgrade);
    const attentionAction = (action) => async () => {
      try {
        const result = await updateRequest(ctx, '/api/system/self-update/attention', 'POST', { action }, 30000);
        if (!updateAlive(ctx)) return;
        ctx.state = { ...ctx.state, ...result.state };
        drawUpdateRow(ctx);
        drawUpdateProgress(ctx);
      } catch (err) {
        updateError(ctx, err.status ? err.message : err.message + '；请求可能已送达，可重新读取状态确认');
      }
    };
    box.querySelector('#upd-attention-wait')?.addEventListener('click', attentionAction('wait'));
    box.querySelector('#upd-attention-resolve')?.addEventListener('click', attentionAction('resolve'));
    box.querySelector('#upd-recovery-resolve')?.addEventListener('click', attentionAction('resolve'));
  }

  async function pollUpdateStatus(ctx) {
    if (!updateAlive(ctx)) return;
    if (++ctx.polls > 1200 || Date.now() > ctx.deadline) {
      updateError(ctx, '等待确认超时，未确认更新成功；请检查服务或重新读取状态'); return;
    }
    try {
      const state = await updateRequest(ctx, '/api/system/self-update/status');
      if (!updateAlive(ctx)) return;
      if (ctx.operationId && ctx.operationId !== state.operation_id) {
        updateError(ctx, '操作标识已变化，停止自动刷新，请重新读取状态'); return;
      }
      if (state.run_mode) ctx.runMode = state.run_mode;
      ctx.state = state;
      drawUpdateRow(ctx);
      drawUpdateProgress(ctx);
      if (updateConfirmed(state)) {
        runUpdateCheck(ctx, true);
        return;
      }
      if (!state.active) {
        runUpdateCheck(ctx, false);
        return;
      }
    } catch (err) {
      if (!updateAlive(ctx)) return;
      if (err.status && err.status !== 502 && err.status !== 503) { updateError(ctx, err.message || '状态查询失败'); return; }
      if (++ctx.failures >= 60) { updateError(ctx, '重连预算耗尽，请重新读取状态'); return; }
      const progress = ctx.panel.querySelector('#upd-progress');
      if (!ctx.state && progress && !progress.innerHTML) progress.textContent = '暂时失联，正在自动重连…';
      if (ctx.state && ctx.state.active && progress && !progress.querySelector('#upd-reconnect')) {
        progress.insertAdjacentHTML('beforeend',
          '<div class="alert info" id="upd-reconnect">服务正在重启，等待恢复…（若长时间未恢复请检查容器或服务状态）</div>');
      }
    }
    if (updateAlive(ctx)) ctx.timer = setTimeout(() => pollUpdateStatus(ctx), 1500);
  }

  async function runUpdateCheck(ctx, force) {
    if (ctx.checking || !updateAlive(ctx)) return;
    ctx.checking = true;
    drawUpdateRow(ctx);
    try {
      ctx.check = await updateRequest(
        ctx, '/api/system/update/check' + (force ? '?force=true' : ''), 'GET', undefined, 60000);
    } catch (err) {
      if (!updateAlive(ctx)) return;
      const current = (ctx.state && ctx.state.current_version) || '';
      ctx.check = { error: err.message || '检查失败', current, latest: '', update_available: false };
    } finally {
      ctx.checking = false;
      if (updateAlive(ctx)) drawUpdateRow(ctx);
    }
  }

  async function startUpdateOperation(ctx, operation, target, extraPayload) {
    if (ctx.submitting) return false;
    ctx.submitting = true;
    try {
      const settings = (ctx.settings && ctx.settings.settings) || {};
      const repo = settings.update_repo || '默认更新源（github.com/j9kkk/auto-deploy）';
      const proxy = (ctx.settings && ctx.settings.proxy_description) || '未启用';
      const isImage = extraPayload && extraPayload.target_image;
      let message;
      let detail;
      if (operation === 'update' && ctx.runMode === 'docker') {
        message = '将拉取新镜像 ' + e(versionText(target)) + ' 并重建容器（约 10 秒，期间面板短暂不可用）。';
        detail = '任务数据、配置与历史记录均保留（数据在独立卷中）；切换前会备份 .env 并记录旧镜像，'
          + '启动异常时自动恢复旧版本；恢复失败时界面会给出人工处理指引。'
          + '更新源：' + e(repo) + '；网络代理：' + e(proxy) + '。';
      } else if (isImage) {
        message = '将把镜像切回 ' + e(target) + ' 并重建容器（期间面板短暂不可用）。';
        detail = '数据卷不受影响，仅程序版本回退；回退后请确认任务运行正常。';
      } else if (operation === 'rollback') {
        message = target ? '将回滚到 ' + e(versionText(target)) + ' 并重启服务。'
          : '将回滚到最近一份可用备份并重启服务。';
        detail = '备份仅含代码，不回滚数据库或 Python 依赖，降级可能不兼容；'
          + '只有重启后确认目标版本运行才算成功。';
      } else {
        message = '将替换程序代码并重启服务；只有重启后确认目标版本运行才算成功。';
        detail = '更新源：' + e(repo) + '；网络代理：' + e(proxy)
          + '；备份仅含代码，不回滚数据库或 Python 依赖，降级可能不兼容。';
      }
      const confirmed = await AD.confirm({
        title: operation === 'update' ? '一键升级到 ' + versionText(target) : '版本回退',
        message,
        detail,
        confirmText: operation === 'update' ? '开始升级' : '确认回退',
        danger: operation === 'rollback',
      });
      if (!confirmed || !updateAlive(ctx)) return false;
      const path = '/api/system/self-update' + (operation === 'rollback' ? '/rollback' : '');
      const payload = { target_version: target, ...(extraPayload || {}) };
      const result = await updateRequest(ctx, path, 'POST', payload, 30000);
      if (!updateAlive(ctx)) return false;
      ctx.operationId = result.state.operation_id;
      ctx.deadline = Date.now() + 45 * 60 * 1000;
      ctx.polls = 0;
      ctx.failures = 0;
      ctx.state = { ...(ctx.state || {}), ...result.state, active: true };
      drawUpdateRow(ctx);
      drawUpdateProgress(ctx);
      pollUpdateStatus(ctx);
      return true;
    } catch (err) {
      updateError(ctx, err.status
        ? err.message
        : err.message + '；请求可能已送达，可重新读取状态确认');
      return false;
    } finally { ctx.submitting = false; }
  }

  function openUpdateConfig(ctx) {
    const settings = (ctx.settings && ctx.settings.settings) || {};
    const proxy = (ctx.settings && ctx.settings.proxy_description) || '未启用';
    AD.Modal.open({
      title: '更新源配置',
      size: 'narrow',
      body: '<div class="field"><label for="upd-repo">更新源（只使用可信仓库）</label>'
        + '<input id="upd-repo" type="url" value="' + a(settings.update_repo || '') + '" '
        + 'placeholder="https://github.com/组织/仓库">'
        + '<div class="hint">GitHub 仓库优先查 Releases，失败后回退到 git ls-remote；'
        + '也可填内网镜像或本地路径。保存后会立即强制检查一次。</div></div>'
        + '<dl class="kv"><dt>网络代理</dt><dd>' + e(proxy) + '</dd></dl>'
        + '<div id="upd-config-result"></div>',
      footer: '<button type="button" data-close>关闭</button><button type="button" class="primary" id="upd-config-save">保存并检查</button>',
      onMount(backdrop) {
        backdrop.querySelector('#upd-config-save').addEventListener('click', async (event) => {
          const result = backdrop.querySelector('#upd-config-result');
          const repo = backdrop.querySelector('#upd-repo').value.trim();
          AD.setBusy(event.currentTarget, true, '保存中…');
          try {
            const saved = await updateRequest(ctx, '/api/settings', 'PUT', { update_repo: repo }, 20000);
            if (!updateAlive(ctx)) return;
            ctx.settings = { ...(ctx.settings || {}), ...saved };
            ctx.check = await updateRequest(
              ctx, '/api/system/update/check?force=true', 'GET', undefined, 60000);
            if (!updateAlive(ctx)) return;
            drawUpdateRow(ctx);
            result.innerHTML = ctx.check.error
              ? '<div class="alert error">本次检查失败：' + e(ctx.check.error) + '</div>'
              : '<div class="alert success">更新源已保存：最新版本 ' + e(versionText(ctx.check.latest))
                + (ctx.check.update_available ? '，可升级' : '（当前已是最新）') + '</div>';
          } catch (err) {
            if (updateAlive(ctx)) result.innerHTML = '<div class="alert error">保存失败：' + e(err.message) + '</div>';
          } finally { AD.setBusy(event.currentTarget, false); }
        });
      },
    });
  }

  function stamp(seconds) {
    const value = Number(seconds);
    if (!value) return '时间未知';
    const two = (n) => String(n).padStart(2, '0');
    const date = AD.tzOffsetMinutes === null
      ? new Date(value * 1000)
      : new Date(value * 1000 + (AD.tzOffsetMinutes - new Date(value * 1000).getTimezoneOffset()) * 60000);
    return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate())
      + ' ' + two(date.getHours()) + ':' + two(date.getMinutes());
  }

  function restoreActionHtml(entry, current, backups) {
    const restore = String(entry.backup_version || '');
    if (!restore) return '<span class="faint">无备份版本</span>';
    if (bareVersion(restore) === bareVersion(current)) return '<span class="faint">已是当前版本</span>';
    const known = backups.some((item) => bareVersion(item.version) === bareVersion(restore));
    if (known) return '<button class="sm" data-upd-restore="' + a(restore) + '">回滚到 '
      + e(versionText(restore)) + '</button>';
    return '<button class="sm" disabled title="没有该版本通过校验的代码备份">回滚到 '
      + e(versionText(restore)) + '</button>';
  }

  function historyItemHtml(entry, current, backups) {
    const operation = entry.operation === 'rollback' ? '回滚' : '更新';
    const done = entry.stage === 'done';
    const tone = done ? 'success' : entry.error ? 'failed' : 'neutral';
    const label = done ? '已确认完成' : (UPD_STAGE_LABELS[entry.stage] || entry.stage || '未知');
    const logs = entry.log || [];
    return '<div class="upd-history-item">'
      + '<div class="upd-history-head">'
      + '<span class="badge ' + tone + '">' + e(label) + '</span>'
      + '<span>' + operation + '到 <strong class="mono">'
      + e(versionText(entry.target_version || entry.current_version)) + '</strong></span>'
      + '<span class="dim">原版本 ' + e(versionText(entry.previous_version) || '未知')
      + ' · ' + e(stamp(entry.finished_at || entry.started_at)) + '</span>'
      + '<div class="spacer"></div>'
      + '<span class="upd-history-actions" data-upd-actions>'
      + restoreActionHtml(entry, current, backups) + '</span>'
      + '</div>'
      + (entry.error ? '<div class="alert error">' + e(entry.error) + '</div>' : '')
      + '<div class="log-view upd-history-log">'
      + (logs.length ? logs.map(e).join('\n') : '暂无日志') + '</div>'
      + '</div>';
  }

  async function openUpdateHistory(ctx) {
    let data;
    try { data = await updateRequest(ctx, '/api/system/self-update/history', 'GET', undefined, 20000); }
    catch (err) { if (updateAlive(ctx)) updateError(ctx, '读取升级日志失败：' + err.message); return; }
    const entries = data.entries || [];
    const backups = data.backups || [];
    const current = data.current_version || '';
    AD.Modal.open({
      title: '升级日志',
      size: 'wide',
      body: (entries.length
          ? entries.map((entry) => historyItemHtml(entry, current, backups)).join('')
          : '<div class="empty">还没有升级记录</div>')
        + '<div class="upd-history-note">可回滚的版本：'
        + (backups.length
          ? e(backups.map((item) => versionText(item.version)).join('、')) + '（仅代码，数据库与依赖不回滚）'
          : '暂无通过校验的代码备份，无法自动回滚') + '</div>',
      onMount(backdrop) {
        const bindRestore = (slot, version) => {
          slot.innerHTML = '<button class="sm" data-upd-restore="' + a(version) + '">回滚到 '
            + e(versionText(version)) + '</button>';
          slot.querySelector('[data-upd-restore]').addEventListener('click', () => promptRestore(slot, version));
        };
        const promptRestore = (slot, version) => {
          slot.innerHTML = '<span class="dim">确认回滚到 ' + e(versionText(version)) + '？</span>'
            + '<button class="danger sm" data-upd-confirm>确认回滚</button>'
            + '<button class="ghost sm" data-upd-cancel>取消</button>';
          slot.querySelector('[data-upd-cancel]').addEventListener('click', () => bindRestore(slot, version));
          slot.querySelector('[data-upd-confirm]').addEventListener('click', async (event) => {
            AD.setBusy(event.currentTarget, true, '回滚中…');
            const accepted = await startUpdateOperation(ctx, 'rollback', version);
            if (accepted && updateAlive(ctx)) AD.Modal.close();
            else { AD.setBusy(event.currentTarget, false); bindRestore(slot, version); }
          });
        };
        backdrop.querySelectorAll('[data-upd-restore]').forEach((button) => {
          const version = button.dataset.updRestore;
          button.addEventListener('click', () => promptRestore(button.closest('[data-upd-actions]'), version));
        });
      },
    });
  }
})(window.AD);
