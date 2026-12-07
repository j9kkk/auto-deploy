/* AutoDeploy — Runs list (focus-preserving search, status=active support) & live run detail modal. */

window.AD = window.AD || {};
AD.views = AD.views || {};

(function (AD) {
  'use strict';

  const e = AD.escapeHtml;
  const a = AD.attr;
  const colorize = AD.colorizeLog;
  const runBadgeHtml = AD.runBadgeHtml;
  const runActionsHtml = AD.runActionsHtml;

  const RUNS_PAGE_SIZE = 60;
  const runFilter = { status: '', task_id: '', search: '', page: 1 };

  function runsQueryParams() {
    const params = new URLSearchParams({
      limit: String(RUNS_PAGE_SIZE),
      offset: String((runFilter.page - 1) * RUNS_PAGE_SIZE),
    });
    if (runFilter.status) params.set('status', runFilter.status);
    if (runFilter.task_id) params.set('task_id', runFilter.task_id);
    if (runFilter.search) params.set('search', runFilter.search);
    return params;
  }

  function renderRunsTableHtml(runs) {
    if (!runs.length) {
      return `<div class="empty"><div class="big">📋</div><h3>没有匹配的运行记录</h3>
        <p class="faint">调整筛选条件，或先在任务页面手动运行一次</p></div>`;
    }
    return `<div class="table-wrap"><table class="responsive-table">
      <thead><tr>
        <th>#</th><th>任务</th><th>状态</th><th>触发</th><th>提交</th>
        <th>变更</th><th>耗时</th><th>时间</th><th class="right">操作</th>
      </tr></thead>
      <tbody>${runs.map((run) => `<tr data-run-row="${run.id}">
        <td class="mono dim" data-label="编号">${run.id}</td>
        <td class="truncate" style="max-width:170px" data-label="任务" title="${a(run.task_name)}">${e(run.task_name)}
          ${run.host_name ? `<div class="faint truncate" title="${a(run.host_name)}">🖥 ${e(run.host_name)}</div>` : ''}
        </td>
        <td data-run-status data-label="状态">${runBadgeHtml(run)}</td>
        <td class="dim nowrap" data-label="触发">${e(AD.triggerLabel(run.trigger))}</td>
        <td class="mono dim truncate" style="max-width:230px" data-label="提交" title="${a(run.commit_message || '')}">
          ${run.commit_after ? e(AD.shortCommit(run.commit_after)) + ' ' + e(run.commit_message || '') : '<span class="faint">—</span>'}
        </td>
        <td class="dim nowrap" data-label="变更">${run.changed_files ? run.changed_files + ' 个文件' : (run.changes_detected ? '—' : '无变化')}</td>
        <td class="dim nowrap" data-run-duration data-label="耗时">${e(AD.formatDuration(run.duration_ms))}</td>
        <td class="dim nowrap" data-label="时间" title="${a(AD.formatTime(run.queued_at, true))}">${e(AD.formatRelative(run.queued_at))}</td>
        <td data-label="操作">
          <div class="table-actions" data-run-actions>${runActionsHtml(run)}</div>
        </td>
      </tr>`).join('')}</tbody>
    </table></div>`;
  }

  function renderPagerHtml(total, totalPages) {
    if (totalPages <= 1) return '';
    return `<div class="pager" id="runs-pager">
      <button type="button" class="ghost sm"${runFilter.page <= 1 ? ' disabled' : ''} data-run-page="1">首页</button>
      <button type="button" class="ghost sm"${runFilter.page <= 1 ? ' disabled' : ''} data-run-page="${runFilter.page - 1}">上一页</button>
      <span class="pager-info">第 ${runFilter.page} / ${totalPages} 页 · 共 ${total} 条</span>
      <button type="button" class="ghost sm"${runFilter.page >= totalPages ? ' disabled' : ''} data-run-page="${runFilter.page + 1}">下一页</button>
      <button type="button" class="ghost sm"${runFilter.page >= totalPages ? ' disabled' : ''} data-run-page="${totalPages}">末页</button>
    </div>`;
  }

  AD.views.runs = async function (container, route) {
    const q = route && route.query ? route.query : null;
    if (q && (q.status !== undefined || q.task_id !== undefined)) {
      runFilter.status = q.status || '';
      runFilter.task_id = q.task_id || '';
      runFilter.page = 1;
    }

    const data = await AD.api.get('/api/runs?' + runsQueryParams().toString());
    const totalPages = Math.max(1, Math.ceil((data.total || 0) / RUNS_PAGE_SIZE));
    if (runFilter.page > totalPages) {
      runFilter.page = totalPages;
      return AD.views.runs(container);
    }

    if (!AD.state.tasks.length) {
      try { AD.state.tasks = (await AD.api.get('/api/tasks')).tasks || []; } catch (err) { /* ignore */ }
    }

    const statusOptions = [
      { value: '', label: '全部' },
      { value: 'active', label: '进行中' },
    ].concat(data.statuses || []);

    container.innerHTML = `
      <div class="view-header">
        <h1>运行记录</h1>
        <span class="badge neutral" id="runs-total-badge">${data.total} 条</span>
        <div class="spacer"></div>
        <button type="button" class="ghost sm" id="runs-refresh">刷新</button>
      </div>

      <div class="panel tight" style="margin-bottom:14px">
        <div class="row wrap">
          <div class="pill-group" id="status-filter" role="group" aria-label="按状态筛选">
            ${statusOptions.map((item) =>
              `<button type="button" class="sm${runFilter.status === item.value ? ' active' : ''}" data-status="${a(item.value)}">${e(item.label)}</button>`).join('')}
          </div>
          <select id="task-filter" class="filter-select" aria-label="按任务筛选">
            <option value="">全部任务</option>
            ${AD.state.tasks.map((task) =>
              `<option value="${task.id}"${String(runFilter.task_id) === String(task.id) ? ' selected' : ''}>${e(task.name)}</option>`).join('')}
          </select>
          <input type="text" id="run-search" class="filter-search" placeholder="搜索提交信息或错误"
                 aria-label="搜索提交信息或错误" value="${a(runFilter.search)}">
          <button type="button" class="ghost sm${(runFilter.status || runFilter.task_id || runFilter.search) ? '' : ' hidden'}" id="runs-clear">清除筛选</button>
        </div>
      </div>

      <div class="panel" id="runs-table">${renderRunsTableHtml(data.runs || [])}</div>
      <div id="runs-pager-slot">${renderPagerHtml(data.total || 0, totalPages)}</div>
    `;

    let lastTopRunId = (data.runs && data.runs[0]) ? data.runs[0].id : 0;

    // 局部刷新列表与分页：搜索框打字防抖触发时不再重绘整页，彻底保留输入框焦点与光标位置。
    const reloadRunsBody = async () => {
      const fresh = await AD.api.get('/api/runs?' + runsQueryParams().toString());
      const pages = Math.max(1, Math.ceil((fresh.total || 0) / RUNS_PAGE_SIZE));
      if (runFilter.page > pages) {
        runFilter.page = pages;
        return reloadRunsBody();
      }
      lastTopRunId = (fresh.runs && fresh.runs[0]) ? fresh.runs[0].id : 0;
      const badge = container.querySelector('#runs-total-badge');
      if (badge) badge.textContent = `${fresh.total} 条`;
      const tableBox = container.querySelector('#runs-table');
      if (tableBox) tableBox.innerHTML = renderRunsTableHtml(fresh.runs || []);
      const pagerSlot = container.querySelector('#runs-pager-slot');
      if (pagerSlot) pagerSlot.innerHTML = renderPagerHtml(fresh.total || 0, pages);
      const clearBtn = container.querySelector('#runs-clear');
      if (clearBtn) clearBtn.classList.toggle('hidden', !(runFilter.status || runFilter.task_id || runFilter.search));
      container.querySelectorAll('#status-filter button').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.status === runFilter.status);
      });
    };

    container.querySelector('#runs-refresh').addEventListener('click', () => reloadRunsBody().catch((err) => AD.toastError(err.message)));

    container.querySelector('#runs-pager-slot').addEventListener('click', (event) => {
      const button = event.target.closest('[data-run-page]');
      if (!button || button.disabled) return;
      runFilter.page = Number(button.dataset.runPage);
      reloadRunsBody().catch((err) => AD.toastError(err.message));
    });

    container.querySelectorAll('#status-filter button').forEach((button) => {
      button.addEventListener('click', () => {
        runFilter.status = button.dataset.status; runFilter.page = 1;
        reloadRunsBody().catch((err) => AD.toastError(err.message));
      });
    });

    const taskFilter = container.querySelector('#task-filter');
    taskFilter.addEventListener('change', () => {
      runFilter.task_id = taskFilter.value; runFilter.page = 1;
      reloadRunsBody().catch((err) => AD.toastError(err.message));
    });

    const search = container.querySelector('#run-search');
    search.addEventListener('input', AD.debounce(() => {
      runFilter.search = search.value; runFilter.page = 1;
      reloadRunsBody().catch((err) => AD.toastError(err.message));
    }, 300));

    const clear = container.querySelector('#runs-clear');
    clear.addEventListener('click', () => {
      runFilter.status = ''; runFilter.task_id = ''; runFilter.search = ''; runFilter.page = 1;
      taskFilter.value = '';
      search.value = '';
      reloadRunsBody().catch((err) => AD.toastError(err.message));
    });

    const tablePanel = container.querySelector('#runs-table');
    tablePanel.addEventListener('click', async (event) => {
      const logButton = event.target.closest('[data-run-log]');
      if (logButton) { AD.openRunDetail(Number(logButton.dataset.runLog), { onDeleted: () => reloadRunsBody() }); return; }
      const cancelButton = event.target.closest('[data-run-cancel]');
      if (!cancelButton) return;
      const ok = await AD.confirm({
        title: '取消运行',
        message: `确定要取消运行 #${cancelButton.dataset.runCancel} 吗？`,
        detail: '将终止当前正在执行的进程组。',
        confirmText: '确认取消',
        danger: true,
      });
      if (!ok) return;
      AD.setBusy(cancelButton, true);
      try {
        const result = await AD.api.post(`/api/runs/${cancelButton.dataset.runCancel}/cancel`);
        AD.toastSuccess(result.message || '已请求取消');
      } catch (err) {
        AD.toastError(err.message);
        AD.setBusy(cancelButton, false);
      }
      AD.pollRunStates();
    });

    AD.state.viewRefresh = async () => {
      const hasActive = Boolean(container.querySelector('[data-run-cancel]'));
      // 第 1 页无搜索关键词时，定期检测是否有新触发的运行，同时同步活跃行状态。
      if (!hasActive && (runFilter.page !== 1 || runFilter.search)) return;
      const fresh = await AD.api.get('/api/runs?' + runsQueryParams().toString());
      const freshRuns = fresh.runs || [];
      const topId = freshRuns[0] ? freshRuns[0].id : 0;
      if (topId !== lastTopRunId) {
        lastTopRunId = topId;
        const pages = Math.max(1, Math.ceil((fresh.total || 0) / RUNS_PAGE_SIZE));
        const badge = container.querySelector('#runs-total-badge');
        if (badge) badge.textContent = `${fresh.total} 条`;
        const tableBox = container.querySelector('#runs-table');
        if (tableBox) tableBox.innerHTML = renderRunsTableHtml(freshRuns);
        const pagerSlot = container.querySelector('#runs-pager-slot');
        if (pagerSlot) pagerSlot.innerHTML = renderPagerHtml(fresh.total || 0, pages);
        return;
      }
      for (const run of freshRuns) AD.syncRunInPlace(run);
    };
  };

  // ======================================================================
  // Run detail with live log
  // ======================================================================
  AD.openRunDetail = async function (runId, options) {
    const opts = options || {};
    AD.stopLiveLog();
    let data;
    try { data = await AD.api.get(`/api/runs/${runId}`); }
    catch (err) { AD.toastError(err.message); return; }
    const run = data.run;

    const body = `
      <div class="grid cols-4" style="margin-bottom:14px">
        <div class="stat"><span class="label">状态</span>
          <span class="value" style="font-size:18px" id="rd-status">${e(AD.statusLabel(run.status))}</span>
          <span class="sub" id="rd-active">${run.is_active ? '进行中…' : '已结束'}</span></div>
        <div class="stat"><span class="label">耗时</span>
          <span class="value" style="font-size:18px" id="rd-duration">${e(AD.formatDuration(run.duration_ms))}</span>
          <span class="sub" id="rd-exit">退出码 ${run.exit_code === null || run.exit_code === undefined ? '—' : run.exit_code}</span></div>
        <div class="stat"><span class="label">提交</span>
          <span class="value mono" style="font-size:15px">${e(AD.shortCommit(run.commit_after))}</span>
          <span class="sub">${e(run.branch || '')}</span></div>
        <div class="stat"><span class="label">触发方式</span>
          <span class="value" style="font-size:18px">${e(AD.triggerLabel(run.trigger))}</span>
          <span class="sub">${e(AD.formatTime(run.queued_at))}</span></div>
      </div>

      ${run.error ? `<div class="alert error"><strong>失败原因：</strong>${e(run.error)}</div>` : ''}

      <div class="panel tight" style="margin-bottom:14px">
        <div class="row wrap" style="gap:16px;font-size:12.5px">
          <span><span class="dim">开始：</span>${e(AD.formatTime(run.started_at, true) || '—')}</span>
          <span><span class="dim">结束：</span>${e(AD.formatTime(run.finished_at, true) || '—')}</span>
          <span><span class="dim">作者：</span>${e(run.commit_author || '—')}</span>
          <span><span class="dim">变更文件：</span>${run.changed_files || 0}</span>
          <span><span class="dim">目标主机：</span>${e(run.host_name || '本机')}</span>
        </div>
        ${run.commit_message ? `<div class="faint" style="margin-top:8px">提交信息：${e(run.commit_message)}</div>` : ''}
        ${run.release_dir ? `<div class="faint mono" style="margin-top:6px">发布目录：${e(run.release_dir)}</div>` : ''}
      </div>

      <div class="row wrap" style="margin-bottom:8px">
        <strong style="font-size:13px">执行日志</strong>
        <span class="faint" id="rd-log-meta"></span>
        <div class="spacer"></div>
        <input type="text" id="rd-filter" placeholder="过滤日志关键字" aria-label="过滤日志关键字" style="width:160px;padding:4px 8px;font-size:12px">
        <label class="switch" title="自动换行 / 横向滚动">
          <input type="checkbox" id="rd-wrap" checked aria-label="自动换行">
          <span class="switch-track" aria-hidden="true"></span>
        </label>
        <label for="rd-wrap" class="faint" style="font-size:12px;cursor:pointer">换行</label>
        <label class="switch" title="日志滚动时自动跟随最新输出">
          <input type="checkbox" id="rd-follow" checked aria-label="自动滚动">
          <span class="switch-track" aria-hidden="true"></span>
        </label>
        <label for="rd-follow" class="faint" style="font-size:12px;cursor:pointer">跟随</label>
        <button type="button" class="ghost sm" id="rd-copy">复制</button>
        <button type="button" class="ghost sm" id="rd-download">下载</button>
      </div>
      <div class="log-view" id="rd-log"><span class="log-empty">加载中…</span></div>
    `;

    const backdrop = AD.Modal.open({
      title: run.task_name + ' · 运行 #' + run.id,
      size: 'wide',
      body,
      footerLeft: run.is_active
        ? '<button type="button" class="danger" data-cancel-run>取消本次运行</button>'
        : '<button type="button" class="danger" data-delete-run>删除记录</button>',
      footer: '<button type="button" data-close>关闭</button>'
        + '<button type="button" data-task-edit-run>编辑任务</button>'
        + '<button type="button" data-task-detail>在任务页查看</button>'
        + (run.is_active ? '' : '<button type="button" class="primary" data-rerun-task>重新运行</button>'),
    });

    const logEl = backdrop.querySelector('#rd-log');
    const followEl = backdrop.querySelector('#rd-follow');
    const wrapEl = backdrop.querySelector('#rd-wrap');
    const filterEl = backdrop.querySelector('#rd-filter');
    const metaEl = backdrop.querySelector('#rd-log-meta');
    let lineCount = 0;
    let buffer = [];
    let filterKeyword = '';
    const LOG_DOM_LIMIT = 800;

    const renderFilteredBuffer = () => {
      const kw = filterKeyword.trim().toLowerCase();
      const visible = kw ? buffer.filter((line) => line.toLowerCase().includes(kw)) : buffer;
      if (!visible.length) {
        logEl.innerHTML = `<span class="log-empty">${kw ? '没有匹配该关键字的日志行' : '暂无日志输出'}</span>`;
        return;
      }
      logEl.innerHTML = visible.map((line) => `<div class="log-line">${colorize(line)}</div>`).join('');
      if (followEl.checked) logEl.scrollTop = logEl.scrollHeight;
    };

    const paint = (lines, reset) => {
      if (reset) { buffer = []; logEl.innerHTML = ''; }
      if (!lines.length && !buffer.length) {
        logEl.innerHTML = '<span class="log-empty">暂无日志输出</span>';
        return;
      }
      buffer = buffer.concat(lines);
      if (buffer.length > LOG_DOM_LIMIT) buffer = buffer.slice(-LOG_DOM_LIMIT);
      metaEl.textContent = '共 ' + lineCount + ' 行（显示最近 ' + buffer.length + ' 行）';
      if (filterKeyword.trim()) {
        renderFilteredBuffer();
        return;
      }
      const atBottom = followEl.checked;
      const html = lines.map((line) => `<div class="log-line">${colorize(line)}</div>`).join('');
      logEl.insertAdjacentHTML('beforeend', html);
      while (logEl.childElementCount > LOG_DOM_LIMIT) logEl.removeChild(logEl.firstElementChild);
      if (atBottom) logEl.scrollTop = logEl.scrollHeight;
    };

    wrapEl?.addEventListener('change', () => {
      logEl.classList.toggle('nowrap-log', !wrapEl.checked);
    });
    filterEl?.addEventListener('input', AD.debounce(() => {
      filterKeyword = filterEl.value;
      renderFilteredBuffer();
    }, 150));

    lineCount = (run.log_tail || []).length;
    paint(run.log_tail || [], true);

    const poll = async () => {
      try {
        const result = await AD.api.get(`/api/runs/${runId}/tail?after=${lineCount}`);
        if (result.reset) {
          lineCount = 0;
          paint(result.lines || [], true);
          lineCount = (result.lines || []).length;
          return;
        }
        if (result.lines && result.lines.length) {
          paint(result.lines, false);
          lineCount = result.total;
        }
        const statusEl = backdrop.querySelector('#rd-status');
        if (statusEl) statusEl.textContent = result.status_label;
        const exitEl = backdrop.querySelector('#rd-exit');
        if (exitEl) exitEl.textContent = '退出码 ' + (result.exit_code === null || result.exit_code === undefined ? '—' : result.exit_code);
        const durationEl = backdrop.querySelector('#rd-duration');
        if (durationEl) durationEl.textContent = AD.formatDuration(result.duration_ms);
        const activeEl = backdrop.querySelector('#rd-active');
        if (activeEl) activeEl.textContent = result.active ? '进行中…' : '已结束';

        if (!result.active) {
          AD.stopLiveLog();
          const badge = backdrop.querySelector('#rd-status');
          if (badge) badge.style.color = result.status === 'success' ? 'var(--success)'
            : result.status === 'failed' ? 'var(--danger)' : '';
          cancelButton?.remove();
          await AD.refreshRunAfterFinish(runId);
        }
      } catch (err) {
        AD.stopLiveLog();
      }
    };

    AD.state.currentRunId = runId;
    AD.state.liveTimer = setInterval(poll, 1200);
    const kickoff = setTimeout(() => {
      if (AD.state.liveTimer) poll();
    }, 250);
    AD.stopLiveLog = function () {
      if (AD.state.liveTimer) { clearInterval(AD.state.liveTimer); AD.state.liveTimer = null; }
      clearTimeout(kickoff);
      AD.state.currentRunId = null;
    };

    backdrop.querySelector('#rd-copy').addEventListener('click', () => AD.copyToClipboard(buffer.join('\n')));
    backdrop.querySelector('#rd-download').addEventListener('click', () => {
      window.location.href = `/api/runs/${runId}/log?download=true`;
    });
    backdrop.querySelector('[data-task-detail]').addEventListener('click', () => {
      AD.stopLiveLog();
      AD.Modal.close();
      AD.openTaskDetail(run.task_id);
    });
    backdrop.querySelector('[data-task-edit-run]')?.addEventListener('click', () => {
      AD.stopLiveLog();
      AD.Modal.close();
      AD.openTaskForm(run.task_id);
    });
    backdrop.querySelector('[data-rerun-task]')?.addEventListener('click', async (event) => {
      const ok = await AD.confirm({
        title: '重新运行任务',
        message: `将立即再次执行「${run.task_name}」。`,
        detail: '会拉取最新代码并重新执行部署流程。',
        confirmText: '开始运行',
      });
      if (!ok) return;
      AD.setBusy(event.currentTarget, true, '启动中…');
      try {
        const result = await AD.api.post(`/api/tasks/${run.task_id}/run`);
        AD.toastSuccess('已开始运行 #' + result.run_id);
        AD.stopLiveLog();
        AD.Modal.close();
        AD.openRunDetail(result.run_id);
      } catch (err) {
        AD.toastError(err.message);
        AD.setBusy(event.currentTarget, false);
      }
    });
    const cancelButton = backdrop.querySelector('[data-cancel-run]');
    if (cancelButton) {
      cancelButton.addEventListener('click', async () => {
        const ok = await AD.confirm({
          title: '取消本次运行',
          message: `确定要中止「${run.task_name}」的运行 #${runId} 吗？`,
          detail: '将向执行进程组发送终止信号，正在进行的步骤会被中断。',
          confirmText: '确认取消',
          danger: true,
        });
        if (!ok) return;
        AD.setBusy(cancelButton, true, '取消中…');
        try {
          await AD.api.post(`/api/runs/${runId}/cancel`);
          AD.toastSuccess('已请求取消，进程会在安全点停止');
        } catch (err) { AD.toastError(err.message); }
        AD.setBusy(cancelButton, false);
      });
    }
    const deleteRunBtn = backdrop.querySelector('[data-delete-run]');
    if (deleteRunBtn) {
      deleteRunBtn.addEventListener('click', async () => {
        const ok = await AD.confirm({
          title: '删除运行记录',
          message: `确定要删除运行 #${runId} 的记录与日志文件吗？`,
          detail: '删除后不可恢复，不影响已发布的线上目录或容器。',
          confirmText: '删除记录',
          danger: true,
        });
        if (!ok) return;
        AD.setBusy(deleteRunBtn, true, '删除中…');
        try {
          await AD.api.del(`/api/runs/${runId}`);
          AD.toastSuccess(`已删除运行记录 #${runId}`);
          AD.stopLiveLog();
          AD.Modal.close();
          if (typeof opts.onDeleted === 'function') await opts.onDeleted();
          else if (AD.state.currentView === 'runs') AD.render('runs');
        } catch (err) {
          AD.toastError(err.message);
          AD.setBusy(deleteRunBtn, false);
        }
      });
    }
    const observer = new MutationObserver(() => {
      if (!document.getElementById('modal-root').firstChild) { AD.stopLiveLog(); observer.disconnect(); }
    });
    observer.observe(document.getElementById('modal-root'), { childList: true });
  };

  AD.stopLiveLog = function () {
    if (AD.state.liveTimer) { clearInterval(AD.state.liveTimer); AD.state.liveTimer = null; }
    AD.state.currentRunId = null;
  };
})(window.AD);
