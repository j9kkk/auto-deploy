/* AutoDeploy — Tasks list, inline detail/live-log panel, in-place state sync & task deletion. */

window.AD = window.AD || {};
AD.views = AD.views || {};

(function (AD) {
  'use strict';

  const e = AD.escapeHtml;
  const a = AD.attr;
  const ICONS = AD.ICONS;
  const methodLabel = AD.methodLabel;
  const REPO_FREE_METHODS = AD.REPO_FREE_METHODS;
  const colorize = AD.colorizeLog;
  const runBadgeHtml = AD.runBadgeHtml;
  const runActionsHtml = AD.runActionsHtml;

  // ======================================================================
  // Tasks list
  // ======================================================================
  AD.views.tasks = async function (container) {
    const data = await AD.api.get('/api/tasks');
    AD.state.tasks = data.tasks || [];
    AD.updateActiveRunBadge?.(AD.state.tasks.filter((t) => Boolean(t.active_run)).length);
    let stateFilter = 'all';

    container.innerHTML = `
      <div class="view-header">
        <h1>任务</h1>
        <span class="badge neutral" id="task-total-badge">${AD.state.tasks.length} 个</span>
        <div class="pill-group" id="task-state-filter" role="group" aria-label="按状态筛选任务">
          <button type="button" class="sm active" data-tfilter="all">全部</button>
          <button type="button" class="sm" data-tfilter="enabled">已启用</button>
          <button type="button" class="sm" data-tfilter="paused">已暂停</button>
          <button type="button" class="sm" data-tfilter="failed">最近失败</button>
        </div>
        <div class="spacer"></div>
        <input type="text" id="task-search" class="filter-search" placeholder="搜索任务名或仓库地址" aria-label="搜索任务名或仓库地址">
        <button class="primary" id="task-new">+ 新建任务</button>
      </div>
      <div id="tasks-body"></div>
    `;

    const render = (filter) => {
      const body = container.querySelector('#tasks-body');
      const keyword = (filter || '').trim().toLowerCase();
      let tasks = AD.state.tasks;
      if (stateFilter === 'enabled') tasks = tasks.filter((task) => Boolean(task.enabled));
      else if (stateFilter === 'paused') tasks = tasks.filter((task) => !task.enabled);
      else if (stateFilter === 'failed') tasks = tasks.filter((task) => task.last_status === 'failed');
      if (keyword) {
        tasks = tasks.filter((task) =>
          (task.name || '').toLowerCase().includes(keyword)
          || (task.description || '').toLowerCase().includes(keyword)
          || (task.repo_url || '').toLowerCase().includes(keyword));
      }
      AD.stopAllInlineLogs();
      body.innerHTML = renderTaskTable(tasks, keyword || stateFilter !== 'all');
      bindTaskActions(container);
      if (AD.state.expandedTaskId && tasks.some((task) => task.id === AD.state.expandedTaskId)) {
        AD.toggleTaskExpand(AD.state.expandedTaskId, { forceOpen: true });
      }
    };
    render('');

    const search = container.querySelector('#task-search');
    search.addEventListener('input', AD.debounce(() => render(search.value), 180));
    container.querySelectorAll('#task-state-filter button').forEach((btn) => {
      btn.addEventListener('click', () => {
        stateFilter = btn.dataset.tfilter;
        container.querySelectorAll('#task-state-filter button').forEach((b) => {
          b.classList.toggle('active', b.dataset.tfilter === stateFilter);
        });
        render(search.value);
      });
    });
    container.querySelector('#task-new').addEventListener('click', () => AD.openTaskForm(null));

    AD.state.viewRefresh = async () => {
      await refreshTaskRowsInPlace();
    };
  };

  // ======================================================================
  // 删除任务
  // ======================================================================
  function deleteConsequences(task) {
    const items = ['停止并移除该任务部署的容器', '删除工作目录与发布产物', '删除全部运行记录与日志'];
    const method = String(task.deploy_method || '');
    if (method === 'compose_inline') {
      items[0] = '按 compose 项目标签停止并移除容器与网络';
    } else if (method === 'docker_compose') items[0] = '执行 docker compose down，停止并移除该项目容器与网络';
    else if (method === 'docker') items[0] = '执行回滚脚本停止容器（未配置回滚脚本时需手动确认）';
    else if (method === 'systemd') items[0] = '不会停止 systemd 服务，如需停止请手动执行 systemctl stop';
    else if (method === 'rsync') items[0] = '不会同步远端，远端文件保持原样';
    else items[0] = '该部署方式没有需要停止的容器';
    if (method === 'compose_inline') {
      items.push('容器挂载的业务数据（persistent/）默认保留，不会被删除');
    }
    items.push('目标目录（target_dir）本身不会被删除');
    return items;
  }

  AD.deleteTask = async function (taskId, taskOverride) {
    const task = taskOverride
      || (AD.state.tasks || []).find((item) => item.id === taskId);
    if (!task) { AD.toastError('任务不存在或已被删除'); return false; }
    if (task.active_run) {
      AD.toastError(`任务正在运行（#${task.active_run.id}），请先取消后再删除`);
      return false;
    }

    const first = await AD.confirm({
      title: '删除任务',
      message: `确定要删除「${task.name}」吗？`,
      detail: '将删除该任务配置、运行记录与发布产物，并停止它部署的容器。此操作不可撤销。'
        + '影响范围：' + deleteConsequences(task).join('；') + '。',
      confirmText: '继续',
      danger: true,
    });
    if (!first) return false;

    const isComposeInline = String(task.deploy_method || '') === 'compose_inline';
    const typed = await AD.prompt({
      title: '最后确认',
      label: `请输入任务名「${task.name}」以确认删除`,
      placeholder: task.name,
      value: '',
      hint: isComposeInline
        ? '删除后无法恢复：工作目录、发布产物与运行日志都会被清理。'
          + '容器挂载的业务数据（persistent/）会保留在磁盘上，可手动取用或删除。'
        : '删除后无法恢复：工作目录、发布产物与运行日志都会被清理。',
    });
    if (typed === null) return false;
    if (String(typed).trim() !== String(task.name)) {
      AD.toastError('输入的任务名不匹配，已取消删除');
      return false;
    }
    try {
      const result = await AD.api.del(`/api/tasks/${taskId}`);
      const removed = (result.purged || []).length;
      const stopped = (result.containers || []).length;
      const keptData = (result.kept || []).find((item) => String(item).includes('持久化数据'));
      AD.toastSuccess(`任务已删除（清理 ${removed} 项${stopped ? `，停止容器 ${stopped} 个` : ''}）`
        + (keptData ? '；容器业务数据已保留' : ''));
      if (keptData) AD.toastError(keptData);
      AD.render('tasks');
      return true;
    } catch (err) {
      AD.toastError(err.message);
      return false;
    }
  };

  function repoSubtitleHtml(task) {
    if (REPO_FREE_METHODS.includes(task.deploy_method)) {
      return '<span class="dim">不拉取仓库（Compose 内容直填）</span>';
    }
    return `${e(task.repo_url)}<span class="dim"> @${e(task.repo_branch)}</span>`;
  }

  function renderTaskTable(tasks, keyword) {
    if (!tasks.length) {
      return `<div class="panel"><div class="empty">
        <div class="big">＋</div>
        <h3>${keyword ? '没有匹配的任务' : '还没有任务'}</h3>
        <p class="faint">${keyword ? '换个关键字试试' : '创建第一个任务，配置仓库地址、拉取频率与部署脚本'}</p>
        ${keyword ? '' : '<button class="primary" id="task-new-empty">+ 新建任务</button>'}
      </div></div>`;
    }

    return `<div class="panel">
      <div class="table-wrap"><table class="task-table">
        <thead><tr>
          <th>启用</th><th>任务</th><th>状态</th><th>调度</th><th>部署方式</th>
          <th>最近运行</th><th>下次执行</th><th class="right">操作</th>
        </tr></thead>
        <tbody>${tasks.map(taskRow).join('')}</tbody>
      </table></div>
    </div>`;
  }

  function taskRow(task) {
    const active = task.active_run;
    const lastStatus = task.last_status;
    const statusBadge = active
      ? `<span class="badge ${e(active.status)}"><span class="dot ${e(active.status)}"></span>${e(AD.statusLabel(active.status))}</span>`
      : task.enabled
        ? '<span class="badge on">已启用</span>'
        : '<span class="badge off">已暂停</span>';

    const stats = task.run_count
      ? `<span class="faint">${task.success_count} 成功 / ${task.failure_count} 失败</span>`
      : '<span class="faint">尚未运行</span>';

    const lastRun = lastStatus
      ? `<span class="badge ${e(lastStatus)}">${e(AD.statusLabel(lastStatus))}</span>
         <div class="faint">${e(AD.formatRelative(task.last_run_at))}</div>`
      : '<span class="faint">—</span>';

    const nextRun = nextRunCellHtml(task);

    const runButton = active
      ? `<button class="icon-btn stop" data-task-cancel="${task.id}" title="停止当前运行" aria-label="停止当前运行">${ICONS.stop}</button>`
      : `<button class="icon-btn run" data-task-run="${task.id}" title="立即运行" aria-label="立即运行">${ICONS.play}</button>`;

    const expanded = AD.state.expandedTaskId === task.id;
    const enabledSwitch = `<label class="switch" title="${task.enabled ? '任务已启用，点击暂停' : '任务已暂停，点击启用'}">
      <input type="checkbox" data-task-toggle="${task.id}"${task.enabled ? ' checked' : ''}
             aria-label="${task.enabled ? '暂停任务' : '启用任务'}">
      <span class="switch-track" aria-hidden="true"></span>
    </label>`;

    const repoTitle = REPO_FREE_METHODS.includes(task.deploy_method) ? 'Compose 内容直填' : (task.repo_url || '');

    return `<tr data-task-row="${task.id}" class="${task.enabled ? '' : 'row-disabled'}">
      <td data-label="启用">${enabledSwitch}</td>
      <td class="task-name-cell" data-label="任务">
        <button type="button" class="task-name-link" data-task-edit="${task.id}"
                title="点击编辑任务">${e(task.name)}</button>
        ${task.description ? `<div class="faint truncate" data-task-desc title="${a(task.description)}">${e(task.description)}</div>` : ''}
        <div class="faint truncate" data-task-repo style="max-width:280px" title="${a(repoTitle)}">
          ${repoSubtitleHtml(task)}
        </div>
      </td>
      <td data-label="状态">${statusBadge}<div class="faint" style="margin-top:3px">${stats}</div></td>
      <td class="mono" data-label="调度" style="font-size:11.5px">${scheduleCellHtml(task)}</td>
      <td data-label="部署方式">
        <span class="badge neutral">${e(methodLabel(task.deploy_method))}</span>
        <div data-task-host class="faint truncate${task.host_id ? '' : ' hidden'}" style="margin-top:3px;max-width:160px"
             title="${a(task.host_target || task.host_label)}">🖥 ${e(task.host_label)}</div>
      </td>
      <td class="nowrap" data-label="最近运行">${lastRun}</td>
      <td class="nowrap" data-label="下次执行">${nextRun}</td>
      <td data-label="操作">
        <div class="table-actions row-actions">
          <button class="icon-btn scroll-btn${expanded ? ' active' : ''}" data-task-log="${task.id}"
                  title="${expanded ? '收起日志' : '展开最近日志'}"
                  aria-label="${expanded ? '收起日志' : '展开最近日志'}"
                  aria-expanded="${expanded ? 'true' : 'false'}">${ICONS.scroll}</button>
          ${runButton}
          <button class="icon-btn" data-task-edit="${task.id}" title="编辑任务配置" aria-label="编辑任务配置">${ICONS.edit}</button>
          <button class="icon-btn danger${active ? ' is-disabled' : ''}" data-task-delete="${task.id}"
                  ${active ? 'aria-disabled="true" ' : ''}title="${active ? '任务运行中，需先取消才能删除' : '删除任务'}"
                  aria-label="${active ? '任务运行中，需先取消才能删除' : '删除任务'}">${ICONS.trash}</button>
        </div>
      </td>
    </tr>`;
  }

  AD.scheduleText = function (task) {
    if (task.schedule_description) return task.schedule_description;
    if (task.schedule_type === 'interval') return '间隔 ' + task.schedule_expression;
    if (task.schedule_type === 'cron') return 'cron ' + task.schedule_expression;
    return '仅手动';
  };

  AD.scheduleActive = function (task) {
    return Boolean(task && task.enabled) && task.schedule_enabled !== false;
  };

  function scheduleCellHtml(task) {
    const off = task.enabled && task.schedule_enabled === false;
    return `${e(task.schedule_expression || '—')}${off
      ? '<div data-schedule-off class="badge off" style="margin-top:3px">定时已关</div>' : ''}`;
  }

  function nextRunCellHtml(task) {
    if (AD.scheduleActive(task) && task.next_run_at) {
      return `${e(AD.formatTime(task.next_run_at))}<div class="faint">${e(AD.scheduleText(task))}</div>`;
    }
    const reason = !task.enabled ? '任务已暂停'
      : (task.schedule_enabled === false ? '定时已停用' : '仅手动触发');
    return `<span class="faint">${e(reason)}</span>`;
  }
  AD.nextRunCellHtml = nextRunCellHtml;

  function bindTaskActions(container) {
    if (container.dataset.taskActionsBound) return;
    container.dataset.taskActionsBound = '1';

    const handle = async (button, fn) => {
      AD.setBusy(button, true);
      try { await fn(); } catch (err) { AD.toastError(err.message); } finally { AD.setBusy(button, false); }
    };

    container.addEventListener('click', (event) => {
      const run = event.target.closest('[data-task-run]');
      if (run) {
        const taskId = Number(run.dataset.taskRun);
        const task = (AD.state.tasks || []).find((item) => item.id === taskId) || {};
        AD.confirm({
          title: '确认运行部署',
          message: `将立即对「${task.name || '该任务'}」执行一次部署。`,
          detail: '部署会拉取最新代码并更新线上服务，请确认当前不是发布冻结期。',
          confirmText: '开始运行',
        }).then((ok) => {
          if (!ok) return;
          return handle(run, async () => {
            const result = await AD.api.post(`/api/tasks/${taskId}/run`);
            AD.toastSuccess('已开始运行 #' + result.run_id);
            await AD.refreshTaskRowsInPlace();
            AD.toggleTaskExpand(taskId, { forceOpen: true, runId: result.run_id });
          });
        });
        return;
      }
      const cancel = event.target.closest('[data-task-cancel]');
      if (cancel) {
        const taskId = Number(cancel.dataset.taskCancel);
        const task = (AD.state.tasks || []).find((item) => item.id === taskId) || {};
        AD.confirm({
          title: '停止当前运行',
          message: `确定要中止「${task.name || '该任务'}」正在进行的部署吗？`,
          detail: '将向当前执行进程组发送终止信号，正在执行的构建或发布步骤会被中断。',
          confirmText: '停止运行',
          danger: true,
        }).then((ok) => {
          if (!ok) return;
          return handle(cancel, async () => {
            const result = await AD.api.post(`/api/tasks/${taskId}/cancel`);
            AD.toastSuccess(result.message || '已请求取消当前运行');
            AD.pollRunStates();
          });
        });
        return;
      }
      const logBtn = event.target.closest('[data-task-log]');
      if (logBtn) {
        AD.toggleTaskExpand(Number(logBtn.dataset.taskLog));
        return;
      }
      const edit = event.target.closest('[data-task-edit]');
      if (edit) {
        AD.openTaskForm(Number(edit.dataset.taskEdit));
        return;
      }
      const toggle = event.target.closest('[data-task-toggle]');
      if (toggle) {
        if (toggle.disabled) return;
        const input = toggle;
        const previous = input.checked;
        input.disabled = true;
        (async () => {
          try {
            const result = await AD.api.post(`/api/tasks/${input.dataset.taskToggle}/toggle`);
            const enabled = Boolean(result.enabled);
            syncToggleInput(input, enabled);
            AD.toastSuccess(enabled ? '任务已启用' : '任务已暂停');
            await AD.refreshTaskRowsInPlace();
          } catch (err) {
            syncToggleInput(input, previous);
            AD.toastError(err.message);
          } finally {
            input.disabled = false;
          }
        })();
        return;
      }
      const remove = event.target.closest('[data-task-delete]');
      if (remove) {
        if (remove.disabled) return;
        handle(remove, () => AD.deleteTask(Number(remove.dataset.taskDelete)));
        return;
      }
      const emptyNew = event.target.closest('#task-new-empty');
      if (emptyNew) AD.openTaskForm(null);
    });
  }
  AD.bindTaskActions = bindTaskActions;

  // ======================================================================
  // 行内展开：详情 + 发布版本 + 实时日志（唯一主控制台，吸收旧详情弹窗能力）
  // ======================================================================
  function syncScrollButton(button, expanded) {
    if (!button) return;
    button.classList.toggle('active', Boolean(expanded));
    button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    const label = expanded ? '收起日志' : '展开最近日志';
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  AD.toggleTaskExpand = async function (taskId, options) {
    const options_ = options || {};
    const row = document.querySelector(`tr[data-task-row="${taskId}"]`);
    if (!row) { AD.stopInlineLog(taskId); AD.state.expandedTaskId = null; return; }

    const existing = document.getElementById(`task-expand-${taskId}`);
    const scrollBtn = row.querySelector('.scroll-btn');
    if (existing && !options_.forceOpen) {
      existing.remove();
      AD.stopInlineLog(taskId);
      AD.clearInlinePanelSync();
      AD.state.expandedTaskId = null;
      delete AD.state.inlineRunSelection[taskId];
      syncScrollButton(scrollBtn, false);
      return;
    }

    document.querySelectorAll('.expand-row').forEach((node) => node.remove());
    document.querySelectorAll('.scroll-btn.active').forEach((node) => syncScrollButton(node, false));
    AD.stopAllInlineLogs();
    AD.clearInlinePanelSync();
    AD.state.expandedTaskId = taskId;
    syncScrollButton(scrollBtn, true);

    const placeholder = document.createElement('tr');
    placeholder.className = 'expand-row';
    placeholder.id = `task-expand-${taskId}`;
    placeholder.innerHTML = `<td colspan="8"><div class="task-expand">
      <div class="loading-block" style="padding:22px"><span class="spinner"></span> 加载中…</div>
    </div></td>`;
    row.after(placeholder);

    let data;
    try { data = await AD.api.get(`/api/tasks/${taskId}`); }
    catch (err) {
      if (document.getElementById(`task-expand-${taskId}`) !== placeholder) return;
      placeholder.remove();
      AD.state.expandedTaskId = null;
      syncScrollButton(scrollBtn, false);
      AD.toastError(err.message);
      return;
    }
    if (document.getElementById(`task-expand-${taskId}`) !== placeholder) return;

    const t = data.task;
    const runs = data.runs || [];
    const releases = data.releases || [];
    const checks = data.preflight || [];
    const repoFree = REPO_FREE_METHODS.includes(t.deploy_method);
    const activeRunOf = () => runs.find((run) => run.status === 'queued' || run.status === 'running');
    const activeRun = activeRunOf();
    const lastRun = runs[0];

    const releasesSummaryHtml = repoFree
      ? ''
      : data.releases_remote
        ? `<div class="faint" style="margin-top:8px">${e(data.releases_note || '发布版本位于目标主机上')}</div>`
        : releases.length
          ? `<details class="adv-details" style="margin-top:12px">
              <summary>发布版本目录（共 ${releases.length} 个）</summary>
              <ul class="release-list">${releases.map((r) => `
                <li>
                  <span class="mono truncate" style="flex:1">${e(r.name)}</span>
                  ${r.is_current ? '<span class="badge on">当前</span>' : ''}
                  <span class="faint">${e(AD.formatBytes(r.size))}</span>
                  <span class="faint">${e(AD.formatRelative(r.modified_at))}</span>
                </li>`).join('')}</ul>
            </details>`
          : '';

    placeholder.querySelector('td > .task-expand').innerHTML = `
      <div class="expand-toolbar">
        <span class="badge ${t.enabled ? 'on' : 'off'}" data-inline-state>${t.enabled ? '已启用' : '已暂停'}</span>
        <span data-inline-triggers>${inlineTriggerBadgeInner(t)}</span>
        <span class="badge neutral">${e(methodLabel(t.deploy_method))}</span>
        <span class="faint" data-inline-schedule>${dedupeIn([AD.scheduleText(t), nextRunInlineText(t)]).map((text) =>
          e(text)).join(' · ')}</span>
        <div class="spacer"></div>
        <button class="sm" data-inline-run="${t.id}"${activeRun ? ' disabled' : ''}>${ICONS.play}<span>立即运行</span></button>
        <button class="sm" data-inline-edit="${t.id}">${ICONS.edit}<span>编辑</span></button>
        ${repoFree ? '' : `
        <button class="sm" data-inline-rollback="${t.id}">${ICONS.rollback}<span>回滚上一版本</span></button>
        <button class="sm" data-inline-rollback-selected disabled aria-describedby="inline-rollback-reason-${t.id}">${ICONS.rollback}<span>回滚到这个版本</span></button>
        <button class="sm" data-inline-artifacts="${t.id}">${ICONS.download}<span>产物</span></button>`}
        <button class="sm" data-inline-export="${t.id}">${ICONS.exportIcon || ICONS.download}<span>导出配置</span></button>
        <span data-inline-cancel-slot>${activeRun ? `<button class="sm danger" data-inline-cancel="${activeRun.id}">取消 #${activeRun.id}</button>` : ''}</span>
      </div>
      <div class="hint inline-rollback-reason" id="inline-rollback-reason-${t.id}" data-inline-rollback-reason aria-live="polite"></div>
      ${t.workspace_error ? `<div class="alert warning">工作目录：${e(t.workspace_error)}</div>` : ''}

      <dl class="kv">
        <dt>仓库</dt><dd class="mono">${repoFree
          ? '<span class="faint">不拉取仓库（compose 内容直填）</span>'
          : `${e(t.repo_url)} <span class="dim">@${e(t.repo_branch)}</span>${t.repo_subdir ? ' / ' + e(t.repo_subdir) : ''}`}</dd>
        <dt>发布目录</dt><dd class="mono truncate" title="${a(t.releases_root || '')}">${e(t.releases_root || '—')}</dd>
        <dt>环境检查</dt><dd>${checks.map((c) =>
          `<span class="badge ${c.ok ? 'on' : 'failed'}" title="${a(c.message)}">${c.ok ? '✓' : '✗'} ${e(c.name)}</span>`).join(' ') || '<span class="faint">—</span>'}</dd>
      </dl>
      ${releasesSummaryHtml}

      <div class="expand-log-head">
        <strong style="font-size:13px">执行日志</strong>
        <span class="faint" data-inline-logmeta></span>
        <div class="spacer"></div>
        <a class="faint" data-inline-download hidden>下载日志</a>
      </div>
      <div class="log-view" data-inline-log><span class="log-empty">${lastRun ? '加载中…' : '该任务还没有运行记录'}</span></div>

      <div class="section-title">最近运行</div>
      <div class="mini-runs" data-inline-runs>${renderInlineRuns(runs, taskId)}</div>
    `;

    const root = placeholder.querySelector('.task-expand');
    const busyGuard = async (button, fn) => {
      AD.setBusy(button, true);
      try { await fn(); } catch (err) { AD.toastError(err.message); } finally { AD.setBusy(button, false); }
    };
    root.addEventListener('click', async (event) => {
      const cancelButton = event.target.closest('[data-inline-cancel]');
      if (cancelButton) {
        const ok = await AD.confirm({
          title: '取消运行',
          message: `确定要取消运行 #${cancelButton.dataset.inlineCancel} 吗？`,
          detail: '将终止当前正在执行的进程组。',
          confirmText: '确认取消',
          danger: true,
        });
        if (!ok) return;
        await busyGuard(cancelButton, async () => {
          const result = await AD.api.post(`/api/runs/${cancelButton.dataset.inlineCancel}/cancel`);
          AD.toastSuccess(result.message || '已请求取消');
        });
        AD.pollRunStates();
        return;
      }
      const runBtn = event.target.closest('[data-inline-run]');
      if (runBtn && !runBtn.disabled) {
        const ok = await AD.confirm({
          title: '确认运行部署',
          message: `将立即对「${t.name}」执行一次部署。`,
          detail: '部署会拉取最新代码并更新线上服务，请确认当前不是发布冻结期。',
          confirmText: '开始运行',
        });
        if (!ok) return;
        await busyGuard(runBtn, async () => {
          const result = await AD.api.post(`/api/tasks/${taskId}/run`);
          AD.toastSuccess('已开始运行 #' + result.run_id);
          await AD.refreshTaskRowsInPlace();
          AD.toggleTaskExpand(taskId, { forceOpen: true, runId: result.run_id });
        });
        return;
      }
      const editBtn = event.target.closest('[data-inline-edit]');
      if (editBtn) { AD.openTaskForm(taskId); return; }
      const allRunsBtn = event.target.closest('[data-inline-all-runs]');
      if (allRunsBtn) { AD.navigate('runs', { query: { task_id: taskId } }); }
    });

    root.querySelector('[data-inline-export]')?.addEventListener('click', () => {
      window.location.href = `/api/tasks/${taskId}/export`;
    });

    let selectedRun = null;
    let rollbackBusy = false;
    const previousButton = root.querySelector('[data-inline-rollback]');
    const selectedButton = root.querySelector('[data-inline-rollback-selected]');
    const rollbackReason = root.querySelector('[data-inline-rollback-reason]');
    const updateRollbackControls = () => {
      const active = runs.some((run) => ['queued', 'running'].includes(run.status));
      if (previousButton) previousButton.disabled = rollbackBusy || active;
      if (selectedButton) {
        selectedButton.disabled = rollbackBusy || active || !selectedRun
          || selectedRun.status !== 'success' || !selectedRun.release_dir;
      }
      if (!rollbackReason) return;
      rollbackReason.textContent = active ? '任务正在运行或排队，暂不能回滚。'
        : !selectedRun ? '选择一条成功的执行记录后可回滚到对应版本。'
        : selectedRun.status !== 'success' || !selectedRun.release_dir
          ? `当前查看运行 #${selectedRun.id}，只有部署成功且保留发布目录的记录才可回滚。`
          : `回滚目标：运行 #${selectedRun.id}${selectedRun.commit_after ? ' · ' + AD.shortCommit(selectedRun.commit_after) : ''}。执行前会校验发布目录是否仍可用。`;
    };
    const requestRollback = async (button, run) => {
      if (button.disabled || rollbackBusy) return;
      rollbackBusy = true;
      updateRollbackControls();
      try {
        const ok = await AD.confirm({
          title: run ? `回滚到运行 #${run.id}` : '回滚到上一版本',
          message: run ? `将把 current 切换到运行 #${run.id} 的发布目录。` : '将把 current 切换到上一发布版本。',
          detail: '使用任务当前配置执行回滚脚本，systemd 方式还会重启服务。Docker / Compose 容器和 rsync 远端不会自动重新部署，需由回滚脚本处理；数据库不会自动恢复。',
          confirmText: '确认回滚',
          danger: true,
        });
        if (!ok || !root.isConnected) return;
        AD.setBusy(button, true);
        const result = await AD.api.post(`/api/tasks/${taskId}/rollback`, run ? { run_id: run.id } : undefined);
        AD.toastSuccess(result.message || `已开始回滚（运行 #${result.run_id}）`);
        AD.openRunDetail(result.run_id);
      } catch (err) { AD.toastError(err.message); }
      finally {
        AD.setBusy(button, false);
        rollbackBusy = false;
        updateRollbackControls();
      }
    };
    previousButton?.addEventListener('click', () => requestRollback(previousButton, null));
    selectedButton?.addEventListener('click', () => requestRollback(selectedButton, selectedRun ? { ...selectedRun } : null));
    root.querySelector('[data-inline-artifacts]')?.addEventListener('click', async () => {
      try {
        const artifacts = await AD.api.get(`/api/tasks/${taskId}/artifacts`);
        if (!artifacts.artifacts.length) { AD.toast('暂无打包产物', 'info'); return; }
        const list = artifacts.artifacts.map((item) =>
          `<li><a href="${a(item.url)}" download>${e(item.name)}</a>
           <span class="faint">${e(AD.formatBytes(item.size))} · ${e(AD.formatRelative(item.modified_at))}</span></li>`).join('');
        AD.Modal.open({
          title: '打包产物',
          size: 'narrow',
          body: `<ul class="release-list">${list}</ul>`,
          footer: '<button data-close>关闭</button>',
        });
      } catch (err) { AD.toastError(err.message); }
    });

    const logEl = root.querySelector('[data-inline-log]');
    const metaEl = root.querySelector('[data-inline-logmeta]');
    const download = root.querySelector('[data-inline-download]');
    const selectRun = (runId, scroll = false) => {
      selectedRun = runs.find((run) => run.id === runId) || null;
      AD.state.inlineRunSelection[taskId] = runId;
      download.hidden = !runId;
      if (runId) download.href = `/api/runs/${runId}/log?download=true`;
      root.querySelectorAll('[data-inline-run-log]').forEach((button) => {
        const current = Number(button.dataset.inlineRunLog) === runId;
        button.classList.toggle('active', current);
        button.setAttribute('aria-pressed', String(current));
        button.textContent = current ? '正在查看' : '详情';
      });
      updateRollbackControls();
      startInlineLog(taskId, runId, logEl, metaEl, (detail) => {
        if (AD.state.inlineRunSelection[taskId] !== runId) return;
        selectedRun = { ...selectedRun, ...detail };
        const r = runs.find((run) => run.id === runId);
        if (r) Object.assign(r, detail);
        updateRollbackControls();
      });
      if (scroll) logEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    root.addEventListener('click', (event) => {
      const logButton = event.target.closest('[data-inline-run-log]');
      if (logButton) selectRun(Number(logButton.dataset.inlineRunLog), true);
    });

    const cancelSlot = root.querySelector('[data-inline-cancel-slot]');
    const renderCancelSlot = () => {
      const active = activeRunOf();
      cancelSlot.innerHTML = active
        ? `<button class="sm danger" data-inline-cancel="${active.id}">取消 #${active.id}</button>` : '';
    };
    AD.setInlinePanelSync({
      taskId,
      applyRun(run) {
        if (!root.isConnected) return;
        const known = runs.find((item) => item.id === run.id);
        if (known) Object.assign(known, run);
        else runs.unshift(run);
        renderCancelSlot();
        updateRollbackControls();
        let rowEl = root.querySelector(`[data-inline-run-row="${run.id}"]`);
        if (!rowEl) {
          const runsBox = root.querySelector('[data-inline-runs]');
          const tbody = runsBox?.querySelector('tbody');
          if (tbody) {
            tbody.insertAdjacentHTML('afterbegin', renderInlineRunRow(run));
            rowEl = tbody.querySelector(`[data-inline-run-row="${run.id}"]`);
          } else if (runsBox) {
            runsBox.innerHTML = renderInlineRuns(runs, taskId);
            rowEl = runsBox.querySelector(`[data-inline-run-row="${run.id}"]`);
          }
          const countEl = root.querySelector('[data-inline-run-count]');
          if (countEl) countEl.textContent = `共 ${runs.length} 条记录`;
          if (rowEl) rowEl.classList.add('row-flash');
        }
        if (rowEl) {
          const statusCell = rowEl.querySelector('[data-inline-run-status]');
          if (statusCell) statusCell.innerHTML = runBadgeHtml(run);
          const durationCell = rowEl.querySelector('[data-inline-run-duration]');
          if (durationCell) durationCell.textContent = AD.formatDuration(run.duration_ms);
        }
      },
      applyTask(task) {
        if (!root.isConnected) return;
        const stateBadge = root.querySelector('[data-inline-state]');
        if (stateBadge) {
          stateBadge.className = 'badge ' + (task.enabled ? 'on' : 'off');
          stateBadge.textContent = task.enabled ? '已启用' : '已暂停';
        }
        const badgeSlot = root.querySelector('[data-inline-triggers]');
        if (badgeSlot) badgeSlot.innerHTML = inlineTriggerBadgeInner(task);
        const schedule = root.querySelector('[data-inline-schedule]');
        if (schedule) {
          schedule.textContent = dedupeIn([
            AD.scheduleText(task), nextRunInlineText(task),
          ]).join(' · ');
        }
        if (task.active_run) {
          this.applyRun(task.active_run);
        } else {
          const stale = runs.filter((item) => item.status === 'queued' || item.status === 'running');
          for (const item of stale) {
            AD.api.get(`/api/runs/${item.id}`)
              .then((detail) => { if (root.isConnected && detail.run) this.applyRun(detail.run); })
              .catch(() => {});
          }
        }
      },
    });

    const requested = options_.runId || (options_.forceOpen ? AD.state.inlineRunSelection[taskId] : null);
    const targetRunId = runs.some((run) => run.id === requested) ? requested
      : (activeRun ? activeRun.id : (lastRun ? lastRun.id : null));
    selectRun(targetRunId);
  };

  /** 收敛旧弹窗入口：直接跳到任务页并展开该任务行内面板，统一交互路径。 */
  AD.openTaskDetail = function (taskId) {
    AD.state.expandedTaskId = Number(taskId);
    if (AD.state.currentView === 'tasks' && document.querySelector(`tr[data-task-row="${taskId}"]`)) {
      AD.toggleTaskExpand(Number(taskId), { forceOpen: true });
      document.querySelector(`tr[data-task-row="${taskId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    AD.navigate('tasks');
  };

  function nextRunInlineText(task) {
    if (!task.enabled) return '任务已暂停，定时与 Webhook 均不触发';
    if (task.schedule_enabled === false) return '定时已停用';
    if (!task.next_run_at) return '仅手动触发';
    const when = new Date(String(task.next_run_at).endsWith('Z') ? task.next_run_at : task.next_run_at + 'Z');
    const seconds = Math.max(0, Math.round((when.getTime() - Date.now()) / 1000));
    return `下次：${AD.formatTime(task.next_run_at)}（${AD.formatCountdown(seconds)}后）`;
  }

  function inlineTriggerBadgeInner(task) {
    const badges = [];
    if (task.enabled && task.schedule_enabled === false) {
      badges.push('<span class="badge off">定时已关</span>');
    }
    if (task.enabled && task.webhook_enabled === false) {
      badges.push('<span class="badge off">Webhook 已关</span>');
    }
    return badges.join(' ');
  }

  function dedupeIn(items) {
    const seen = new Set();
    const out = [];
    items.forEach((item) => {
      const text = (item || '').trim();
      if (!text || seen.has(text)) return;
      seen.add(text);
      out.push(text);
    });
    return out;
  }

  function renderInlineRunRow(run) {
    return `<tr data-inline-run-row="${run.id}">
        <td class="mono dim">${run.id}</td>
        <td data-inline-run-status>${runBadgeHtml(run)}</td>
        <td class="mono dim truncate" style="max-width:200px" title="${a(run.commit_message || '')}">${run.commit_after ? e(AD.shortCommit(run.commit_after)) + ' ' + e(run.commit_message || '') : '—'}</td>
        <td class="dim">${e(AD.triggerLabel(run.trigger))}</td>
        <td class="dim nowrap" data-inline-run-duration>${e(AD.formatDuration(run.duration_ms))}</td>
        <td class="dim nowrap">${e(AD.formatRelative(run.queued_at))}</td>
        <td class="right"><button class="sm" data-inline-run-log="${run.id}" aria-pressed="false">详情</button></td>
      </tr>`;
  }

  function renderInlineRuns(runs, taskId) {
    if (!runs.length) return '<p class="faint">还没有运行记录；点击上方「立即运行」开始第一次部署。</p>';
    return `<table><thead><tr>
        <th>#</th><th>状态</th><th>提交</th><th>触发</th><th>耗时</th><th>时间</th><th></th>
      </tr></thead><tbody>${runs.slice(0, 8).map(renderInlineRunRow).join('')}</tbody></table>
      <div class="row wrap" style="margin-top:6px">
        <span class="faint" data-inline-run-count>共 ${runs.length} 条记录</span>
        <div class="spacer"></div>
        <button type="button" class="ghost sm" data-inline-all-runs="${taskId}">查看该任务全部运行 →</button>
      </div>`;
  }

  // --------------------------------------------------- inline log polling --
  AD.state.inlineLogTimers = {};
  AD.state.inlineRunSelection = {};
  const inlineLogSessions = {};

  AD.stopInlineLog = function (taskId) {
    const timer = AD.state.inlineLogTimers[taskId];
    if (timer) clearTimeout(timer);
    delete AD.state.inlineLogTimers[taskId];
    delete inlineLogSessions[taskId];
  };

  AD.stopAllInlineLogs = function () {
    Object.keys(inlineLogSessions).forEach((key) => AD.stopInlineLog(Number(key)));
  };

  function startInlineLog(taskId, runId, logEl, metaEl, onRun) {
    AD.stopInlineLog(taskId);
    const crossfade = (fill) => {
      logEl.classList.remove('log-swap-in');
      logEl.classList.add('log-swap-out');
      fill();
      void logEl.offsetHeight;
      logEl.classList.remove('log-swap-out');
      logEl.classList.add('log-swap-in');
    };
    if (runId) crossfade(() => { logEl.innerHTML = '<span class="log-empty">加载中…</span>'; });
    else logEl.innerHTML = '<span class="log-empty">该任务还没有运行记录</span>';
    metaEl.textContent = runId ? `运行 #${runId} · 加载中…` : '';
    if (!runId) return;
    const session = {};
    inlineLogSessions[taskId] = session;
    const alive = () => inlineLogSessions[taskId] === session && logEl.isConnected;
    let lineCount = 0;

    const paint = (lines, reset) => {
      const follow = reset || logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight <= 32;
      if (reset || logEl.querySelector('.log-empty')) {
        logEl.innerHTML = '';
        logEl.classList.remove('log-swap-out');
        logEl.classList.add('log-swap-in');
      }
      logEl.insertAdjacentHTML('beforeend',
        lines.map((line) => `<div class="log-line">${colorize(line)}</div>`).join(''));
      while (logEl.childElementCount > 800) logEl.removeChild(logEl.firstChild);
      if (!logEl.childElementCount) logEl.innerHTML = '<span class="log-empty">暂无日志输出</span>';
      metaEl.textContent = `运行 #${runId} · 已读取 ${lineCount} 行（最多显示最近 800 行）`;
      if (follow) logEl.scrollTop = logEl.scrollHeight;
    };
    const fail = (err) => {
      if (!alive()) return;
      metaEl.textContent = `运行 #${runId} · 日志读取失败：${err.message}，点击详情重试`;
      if (!lineCount) logEl.innerHTML = '<span class="log-empty">日志读取失败，请点击该运行的详情重试。</span>';
      AD.stopInlineLog(taskId);
    };
    const schedule = () => {
      if (alive()) AD.state.inlineLogTimers[taskId] = setTimeout(poll, 1200);
    };
    const poll = async () => {
      if (!alive()) return;
      try {
        const result = await AD.api.get(`/api/runs/${runId}/tail?after=${lineCount}`);
        if (!alive()) return;
        lineCount = result.total;
        paint(result.lines || [], Boolean(result.reset));
        if (result.active) schedule();
        else {
          const detail = await AD.api.get(`/api/runs/${runId}`);
          if (!alive()) return;
          onRun(detail.run);
          AD.stopInlineLog(taskId);
          AD.syncRunInPlace(detail.run, taskId);
        }
      } catch (err) { fail(err); }
    };
    (async () => {
      try {
        const detail = await AD.api.get(`/api/runs/${runId}`);
        if (!alive()) return;
        lineCount = (detail.run.log_tail || []).length;
        paint(detail.run.log_tail || [], true);
        onRun(detail.run);
        if (detail.run.is_active) schedule();
        else {
          AD.stopInlineLog(taskId);
          AD.syncRunInPlace(detail.run, taskId);
        }
      } catch (err) { fail(err); }
    })();
  }

  // ------------------------------------------------ in-place row/panel sync
  function refreshTaskRowInPlace(taskId, task) {
    const applyTask = (found) => {
      const row = document.querySelector(`tr[data-task-row="${taskId}"]`);
      if (!found || !row) return;
      const active = found.active_run;

      const cell = row.querySelector('.table-actions');
      if (cell) {
        const runButton = active
          ? `<button class="icon-btn stop" data-task-cancel="${found.id}" title="停止当前运行" aria-label="停止当前运行">${ICONS.stop}</button>`
          : `<button class="icon-btn run" data-task-run="${found.id}" title="立即运行" aria-label="立即运行">${ICONS.play}</button>`;
        const control = cell.querySelector('[data-task-run], [data-task-cancel]');
        if (control) control.outerHTML = runButton;
        const delBtn = cell.querySelector('[data-task-delete]');
        if (delBtn) {
          delBtn.classList.toggle('is-disabled', Boolean(active));
          if (active) delBtn.setAttribute('aria-disabled', 'true');
          else delBtn.removeAttribute?.('aria-disabled');
          const delTitle = active ? '任务运行中，需先取消才能删除' : '删除任务';
          delBtn.title = delTitle;
          delBtn.setAttribute('aria-label', delTitle);
        }
      }

      const statusCell = row.querySelector('td[data-label="状态"]');
      if (statusCell) {
        const statusBadge = active
          ? `<span class="badge ${e(active.status)}"><span class="dot ${e(active.status)}"></span>${e(AD.statusLabel(active.status))}</span>`
          : found.enabled
            ? '<span class="badge on">已启用</span>'
            : '<span class="badge off">已暂停</span>';
        const stats = found.run_count
          ? `<span class="faint">${found.success_count} 成功 / ${found.failure_count} 失败</span>`
          : '<span class="faint">尚未运行</span>';
        statusCell.innerHTML = `${statusBadge}<div class="faint" style="margin-top:3px">${stats}</div>`;
      }

      const lastRunCell = row.querySelector('td[data-label="最近运行"]');
      if (lastRunCell) {
        lastRunCell.innerHTML = found.last_status
          ? `<span class="badge ${e(found.last_status)}">${e(AD.statusLabel(found.last_status))}</span>
             <div class="faint">${e(AD.formatRelative(found.last_run_at))}</div>`
          : '<span class="faint">—</span>';
      }

      const toggleInput = row.querySelector('[data-task-toggle]');
      if (toggleInput) syncToggleInput(toggleInput, Boolean(found.enabled));

      const nameLink = row.querySelector('[data-task-edit]');
      if (nameLink) nameLink.textContent = found.name || '';
      const nameCell = row.querySelector('td[data-label="任务"]');
      if (nameCell) {
        const descNode = nameCell.querySelector('[data-task-desc]');
        if (found.description) {
          if (descNode) {
            descNode.textContent = found.description;
            descNode.title = found.description;
          } else if (nameLink && nameLink.parentNode) {
            const node = document.createElement('div');
            node.className = 'faint truncate';
            node.dataset.taskDesc = '';
            node.textContent = found.description;
            node.title = found.description;
            nameLink.after(node);
          }
        } else if (descNode) {
          descNode.remove();
        }
        const repoNode = nameCell.querySelector('[data-task-repo]');
        if (repoNode) {
          if (REPO_FREE_METHODS.includes(found.deploy_method)) {
            repoNode.innerHTML = '<span class="dim">不拉取仓库（Compose 内容直填）</span>';
            repoNode.title = 'Compose 内容直填';
          } else {
            repoNode.innerHTML = `${e(found.repo_url || '')}<span class="dim"> @${e(found.repo_branch || '')}</span>`;
            repoNode.title = found.repo_url || '';
          }
        }
      }
      const scheduleCell = row.querySelector('td[data-label="调度"]');
      if (scheduleCell) scheduleCell.innerHTML = scheduleCellHtml(found);
      const nextCell = row.querySelector('td[data-label="下次执行"]');
      if (nextCell) nextCell.innerHTML = nextRunCellHtml(found);
      const methodCell = row.querySelector('td[data-label="部署方式"]');
      if (methodCell) {
        const badge = methodCell.querySelector('.badge');
        if (badge) badge.textContent = methodLabel(found.deploy_method);
        const hostNode = methodCell.querySelector('[data-task-host]');
        if (hostNode) {
          hostNode.classList.toggle('hidden', !found.host_id);
          if (found.host_id) {
            hostNode.textContent = '🖥 ' + (found.host_label || '');
            hostNode.title = found.host_target || found.host_label || '';
          }
        }
      }

      row.classList.toggle('row-disabled', !found.enabled);
    };

    if (task) { applyTask(task); return; }
    if (!document.querySelector(`tr[data-task-row="${taskId}"]`)) return;
    AD.api.get('/api/tasks')
      .then((data) => applyTask((data.tasks || []).find((item) => item.id === taskId)))
      .catch(() => {});
  }
  AD.refreshTaskRowInPlace = refreshTaskRowInPlace;

  function syncToggleInput(input, enabled) {
    if (!input) return;
    input.checked = Boolean(enabled);
    input.setAttribute('aria-label', enabled ? '暂停任务' : '启用任务');
    const label = input.closest('.switch');
    if (label) label.title = enabled ? '任务已启用，点击暂停' : '任务已暂停，点击启用';
  }
  AD.syncToggleInput = syncToggleInput;

  async function refreshTaskRowsInPlace() {
    const data = await AD.api.get('/api/tasks');
    AD.state.tasks = data.tasks || [];
    AD.updateActiveRunBadge?.(AD.state.tasks.filter((t) => Boolean(t.active_run)).length);
    for (const task of AD.state.tasks) {
      refreshTaskRowInPlace(task.id, task);
      AD.syncInlinePanelTask(task);
    }
  }
  AD.refreshTaskRowsInPlace = refreshTaskRowsInPlace;

  AD.refreshTaskListAfterSave = async function () {
    const hasRows = Boolean(document.querySelector('tr[data-task-row]'));
    if (hasRows) { await refreshTaskRowsInPlace(); return; }
    AD.state.tasks = (await AD.api.get('/api/tasks')).tasks || [];
    if (document.getElementById('tasks-body') && AD.state.currentView === 'tasks') {
      await AD.render('tasks');
    }
  };

  let inlinePanelSync = null;
  AD.setInlinePanelSync = (sync) => { inlinePanelSync = sync; };
  AD.clearInlinePanelSync = () => { inlinePanelSync = null; };
  AD.syncInlinePanelRun = (taskId, run) => {
    if (inlinePanelSync && inlinePanelSync.taskId === Number(taskId)) inlinePanelSync.applyRun(run);
  };
  AD.syncInlinePanelTask = (task) => {
    if (inlinePanelSync && inlinePanelSync.taskId === Number(task.id)) inlinePanelSync.applyTask(task);
  };

  AD.syncRunInPlace = function (run, taskId) {
    if (!run || run.id === null || run.id === undefined) return;
    const runId = Number(run.id);

    const row = document.querySelector(`tr[data-run-row="${runId}"]`);
    if (row) {
      const statusCell = row.querySelector('[data-run-status]');
      if (statusCell) statusCell.innerHTML = runBadgeHtml(run);
      const durationCell = row.querySelector('[data-run-duration]');
      if (durationCell && run.duration_ms !== undefined) {
        durationCell.textContent = AD.formatDuration(run.duration_ms);
      }
      const actions = row.querySelector('[data-run-actions]');
      if (actions) actions.innerHTML = runActionsHtml(run);
    }

    const owner = taskId === undefined || taskId === null ? run.task_id : taskId;
    if (owner !== null && owner !== undefined) {
      AD.refreshTaskRowInPlace(Number(owner));
      AD.syncInlinePanelRun(owner, run);
    }
  };

  AD.refreshRunAfterFinish = async function (runId) {
    let run;
    try { run = (await AD.api.get(`/api/runs/${runId}`)).run; }
    catch (err) { return; }
    if (!run) return;
    AD.syncRunInPlace(run);
  };
})(window.AD);
