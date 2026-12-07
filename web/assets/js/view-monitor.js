/* AutoDeploy — Host & Docker container resource monitor + slide-in observability drawer. */

window.AD = window.AD || {};
AD.views = AD.views || {};

(function (AD) {
  'use strict';

  const e = AD.escapeHtml;
  const a = AD.attr;
  const colorize = AD.colorizeLog;

  AD.views.monitor = async function (container) {
    let currentRange = '1h';
    let host = null;
    let tasks = [];
    let history = [];
    let containerHistory = { timestamps: [], containers: [] };
    let alive = true;
    let paused = false;
    let onlyContainerTasks = false;

    try {
      [host, tasks, history, containerHistory] = await Promise.all([
        AD.api.get('/api/monitor/host'),
        AD.api.get('/api/monitor/tasks'),
        AD.api.get('/api/monitor/history?range=1h&limit=360'),
        AD.api.get('/api/monitor/containers/history?range=1h'),
      ]);
    } catch (err) {
      container.innerHTML = `<div class="panel"><div class="alert error">加载监控数据失败：${e(err.message)}</div></div>`;
      return;
    }

    container.innerHTML = `
      <div class="view-header">
        <h1>系统与任务监控</h1>
        <div class="spacer"></div>
        <div class="time-range-group" id="mon-time-ranges" role="group" aria-label="时间范围">
          <button type="button" class="time-range-btn active" data-range="1h">1小时</button>
          <button type="button" class="time-range-btn" data-range="24h">24小时</button>
          <button type="button" class="time-range-btn" data-range="7d">7天</button>
        </div>
        <span class="faint" id="mon-uptime">运行时间：${formatDuration(host.uptime_seconds)}</span>
        <button type="button" class="sm" id="mon-pause-btn" aria-pressed="false" title="暂停/恢复每 4 秒自动刷新">暂停刷新</button>
        <button type="button" class="ghost sm" id="mon-refresh-btn">立即刷新</button>
      </div>

      <div class="grid cols-4" id="mon-cards" style="margin-bottom:16px">
        ${renderHostCardsHtml(host)}
      </div>

      <div class="monitor-chart-grid" id="mon-chart-grid"></div>

      <div class="monitor-section-head">
        <h2>容器资源监控</h2>
        <span class="faint" id="mon-container-hint">按 Docker 容器统计 CPU、内存、磁盘 I/O 与带宽</span>
      </div>
      <div class="monitor-chart-grid" id="mon-container-grid"></div>

      <div class="panel">
        <div class="panel-head">
          <h2>任务资源占用</h2>
          <div class="spacer"></div>
          <label class="row" style="gap:6px;font-size:12px;color:var(--text-dim);cursor:pointer">
            <input type="checkbox" id="mon-only-containers">仅看关联容器任务
          </label>
          <span class="faint" id="mon-task-count">共 ${tasks.length} 个任务</span>
        </div>
        <div class="table-wrap">
          <table class="table responsive-table">
            <thead>
              <tr>
                <th>任务名称</th>
                <th>部署方式</th>
                <th>容器状态</th>
                <th>CPU 占比</th>
                <th>内存占用</th>
                <th>网络 I/O</th>
                <th>容器明细</th>
                <th></th>
              </tr>
            </thead>
            <tbody id="mon-tasks-body">
              ${renderTaskRowsHtml(tasks)}
            </tbody>
          </table>
        </div>
      </div>
    `;

    // 挂载响应式无畸变折线图网格（悬停时不重绘，切页自动 dispose ResizeObserver）
    const hostGridCtrl = AD.Charts.mountLineGrid(
      container.querySelector('#mon-chart-grid'),
      hostChartSpecs(history, host)
    );
    const containerGridCtrl = AD.Charts.mountLineGrid(
      container.querySelector('#mon-container-grid'),
      containerChartSpecs(containerHistory)
    );

    const updateContainerHint = () => {
      const hint = container.querySelector('#mon-container-hint');
      if (!hint) return;
      const total = ((containerHistory && containerHistory.containers) || []).length;
      hint.textContent = total
        ? `按 Docker 容器统计 CPU、内存、磁盘 I/O 与带宽，共 ${total} 个容器`
        : '按 Docker 容器统计 CPU、内存、磁盘 I/O 与带宽（暂无容器）';
    };
    updateContainerHint();

    const bindTaskRows = () => {
      container.querySelectorAll('tr.mon-task-row').forEach((row) => {
        const open = () => {
          const taskId = Number(row.dataset.monTask);
          const mon = tasks.find((t) => Number(t.task_id) === taskId);
          if (!mon) return;
          AD.openTaskDrawer(mon);
          container.querySelectorAll('tr.mon-task-row.is-open')
            .forEach((r) => r.classList.remove('is-open'));
          row.classList.add('is-open');
        };
        row.addEventListener('click', open);
        row.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            open();
          }
        });
      });
    };
    bindTaskRows();

    container.querySelectorAll('.time-range-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const range = btn.dataset.range;
        if (range === currentRange) return;
        currentRange = range;
        container.querySelectorAll('.time-range-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.range === currentRange);
        });
        await reloadHistory();
      });
    });

    async function reloadHistory() {
      try {
        const [nextHistory, nextContainers] = await Promise.all([
          AD.api.get(`/api/monitor/history?range=${currentRange}&limit=360`),
          AD.api.get(`/api/monitor/containers/history?range=${currentRange}`),
        ]);
        if (!alive) return;
        history = nextHistory;
        containerHistory = nextContainers;
        hostGridCtrl.update(hostChartSpecs(history, host));
        containerGridCtrl.update(containerChartSpecs(containerHistory));
        updateContainerHint();
      } catch (err) { /* ignore */ }
    }

    const visibleTasks = () => (onlyContainerTasks
      ? tasks.filter((t) => (t.containers || []).length > 0)
      : tasks);

    const paintTaskTable = () => {
      const shown = visibleTasks();
      const tasksBody = container.querySelector('#mon-tasks-body');
      if (tasksBody) {
        if (!updateTaskRowsInPlace(tasksBody, shown)) {
          tasksBody.innerHTML = renderTaskRowsHtml(shown);
          bindTaskRows();
        }
        if (taskDrawer && taskDrawer.alive) {
          const openRow = container.querySelector(`tr[data-mon-task="${taskDrawer.taskId}"]`);
          if (openRow) openRow.classList.add('is-open');
        }
      }
      const taskCount = container.querySelector('#mon-task-count');
      if (taskCount) {
        taskCount.textContent = onlyContainerTasks
          ? `显示 ${shown.length} / 共 ${tasks.length} 个任务`
          : `共 ${tasks.length} 个任务`;
      }
    };

    container.querySelector('#mon-only-containers')?.addEventListener('change', (ev) => {
      onlyContainerTasks = ev.currentTarget.checked;
      paintTaskTable();
    });

    const pauseBtn = container.querySelector('#mon-pause-btn');
    pauseBtn?.addEventListener('click', () => {
      paused = !paused;
      pauseBtn.setAttribute('aria-pressed', String(paused));
      pauseBtn.classList.toggle('warning', paused);
      pauseBtn.textContent = paused ? '已暂停 · 恢复' : '暂停刷新';
    });

    let polling = false;
    async function poll(force = false) {
      if (!alive || polling || (!force && (paused || document.hidden)) || AD.state.currentView !== 'monitor') return;
      polling = true;
      try {
        const [h, t] = await Promise.all([
          AD.api.get('/api/monitor/host'),
          AD.api.get('/api/monitor/tasks'),
        ]);
        if (!alive) return;
        host = h;
        tasks = t;

        const cards = container.querySelector('#mon-cards');
        if (cards) cards.innerHTML = renderHostCardsHtml(host);

        const uptimeEl = container.querySelector('#mon-uptime');
        if (uptimeEl) uptimeEl.textContent = `运行时间：${formatDuration(host.uptime_seconds)}`;

        paintTaskTable();

        if (currentRange === '1h') {
          const [nextHistory, nextContainers] = await Promise.all([
            AD.api.get('/api/monitor/history?range=1h&limit=360'),
            AD.api.get('/api/monitor/containers/history?range=1h'),
          ]);
          if (!alive) return;
          history = nextHistory;
          containerHistory = nextContainers;
          hostGridCtrl.update(hostChartSpecs(history, host));
          containerGridCtrl.update(containerChartSpecs(containerHistory));
          updateContainerHint();
        }
      } catch (err) { /* ignore */ } finally {
        polling = false;
      }
    }

    const pollTimer = setInterval(() => poll(false), 4000);
    AD.registerCleanup(() => {
      alive = false;
      clearInterval(pollTimer);
      hostGridCtrl.dispose();
      containerGridCtrl.dispose();
    });

    const refreshBtn = container.querySelector('#mon-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        AD.setBusy(refreshBtn, true, '刷新中…');
        await Promise.all([poll(true), reloadHistory()]);
        AD.setBusy(refreshBtn, false);
      });
    }
  };

  function toneForPercent(p) {
    if (p >= 85) return 'danger';
    if (p >= 70) return 'warning';
    return '';
  }

  function formatDuration(sec) {
    sec = Math.floor(sec || 0);
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return `${d}天 ${h}小时 ${m}分`;
    if (h > 0) return `${h}小时 ${m}分`;
    return `${m}分钟`;
  }

  function renderHostCardsHtml(host) {
    const cpuTone = toneForPercent(host.cpu_percent);
    const memTone = toneForPercent(host.memory_percent);
    const diskTone = toneForPercent(host.disk_percent);

    return `
      <div class="panel monitor-card">
        <div class="panel-head"><h2>CPU 概况</h2></div>
        <div class="monitor-metric">
          <span class="monitor-val ${cpuTone}">${host.cpu_percent}%</span>
          <span class="monitor-unit">${host.cpu_cores} 核</span>
        </div>
        <div class="monitor-bar">
          <div class="monitor-bar-fill ${cpuTone}" style="width:${Math.min(100, host.cpu_percent)}%"></div>
        </div>
        <div class="monitor-sub">
          <span>负载: ${host.load_avg.join(', ')}</span>
        </div>
      </div>

      <div class="panel monitor-card">
        <div class="panel-head"><h2>内存概况</h2></div>
        <div class="monitor-metric">
          <span class="monitor-val ${memTone}">${host.memory_percent}%</span>
          <span class="monitor-unit">${AD.formatBytes(host.memory_used)} / ${AD.formatBytes(host.memory_total)}</span>
        </div>
        <div class="monitor-bar">
          <div class="monitor-bar-fill ${memTone}" style="width:${Math.min(100, host.memory_percent)}%"></div>
        </div>
        <div class="monitor-sub">
          <span>可用: ${AD.formatBytes(host.memory_free)}</span>
          ${host.swap_total > 0 ? `<span>Swap: ${host.swap_percent}%</span>` : ''}
        </div>
      </div>

      <div class="panel monitor-card">
        <div class="panel-head"><h2>存储占用</h2></div>
        <div class="monitor-metric">
          <span class="monitor-val ${diskTone}">${host.disk_percent}%</span>
          <span class="monitor-unit">${AD.formatBytes(host.disk_used)} / ${AD.formatBytes(host.disk_total)}</span>
        </div>
        <div class="monitor-bar">
          <div class="monitor-bar-fill ${diskTone}" style="width:${Math.min(100, host.disk_percent)}%"></div>
        </div>
        <div class="monitor-sub">
          <span>剩余: ${AD.formatBytes(host.disk_free)}</span>
          <span title="AutoDeploy 自身数据目录（数据库、日志、发布产物）">应用数据: ${AD.formatBytes(host.app_data_bytes || 0)}</span>
        </div>
      </div>

      <div class="panel monitor-card">
        <div class="panel-head"><h2>系统环境</h2></div>
        <div class="monitor-metric">
          <span class="monitor-val" style="font-size:18px;font-family:inherit" title="${a(host.hostname)}">${e(host.hostname)}</span>
        </div>
        <div class="monitor-sub" style="margin-top:auto">
          <span class="truncate faint" title="${a(host.os_name)}">${e(host.os_name)}</span>
        </div>
      </div>
    `;
  }

  function hostChartSpecs(history, host) {
    const formatRate = AD.Charts.formatRate;
    const timestamps = (history || []).map((pt) => pt.timestamp);
    const pick = (key) => (history || []).map((pt) => Number(pt[key] || 0));
    return [
      {
        id: 'chart-cpu',
        title: 'CPU 使用率',
        currentDisplay: `${host.cpu_percent}%`,
        subInfo: `负载: ${host.load_avg.join(', ')}`,
        timestamps,
        series: [{ name: 'CPU 使用率', color: '#4c8dff', unit: '%', values: pick('cpu_percent') }],
        fixedMax: 100,
        yTickFormatter: (v) => `${Math.round(v)}%`,
      },
      {
        id: 'chart-mem',
        title: '内存使用',
        currentDisplay: `${host.memory_percent}%`,
        subInfo: `${AD.formatBytes(host.memory_used)} / ${AD.formatBytes(host.memory_total)}`,
        timestamps,
        series: [{ name: '内存使用', color: '#ffaa33', unit: '%', values: pick('memory_percent') }],
        fixedMax: 100,
        yTickFormatter: (v) => `${Math.round(v)}%`,
      },
      {
        id: 'chart-disk-io',
        title: '磁盘 I/O 吞吐',
        currentDisplay: `R: ${formatRate(host.disk_read_rate || 0)} / W: ${formatRate(host.disk_write_rate || 0)}`,
        subInfo: '系统级块设备实时吞吐',
        timestamps,
        series: [
          { name: '读取速度', color: '#3fb950', unit: 'KB/s', values: pick('disk_read_rate') },
          { name: '写入速度', color: '#f85149', unit: 'KB/s', values: pick('disk_write_rate') },
        ],
        yTickFormatter: (v) => formatRate(v),
      },
      {
        id: 'chart-net-io',
        title: '网络带宽',
        currentDisplay: `↓ ${formatRate(host.net_rx_rate || 0)} / ↑ ${formatRate(host.net_tx_rate || 0)}`,
        subInfo: '网卡实时收发流量速率',
        timestamps,
        series: [
          { name: '接收 (下载)', color: '#58a6ff', unit: 'KB/s', values: pick('net_rx_rate') },
          { name: '发送 (上传)', color: '#bc8cff', unit: 'KB/s', values: pick('net_tx_rate') },
        ],
        yTickFormatter: (v) => formatRate(v),
      },
    ];
  }

  function containerChartSpecs(data) {
    const formatRate = AD.Charts.formatRate;
    const colors = AD.Charts.CONTAINER_COLORS;
    const timestamps = (data && data.timestamps) || [];
    const containers = (data && data.containers) || [];
    const column = (c, keys) => timestamps.map((_, i) => {
      const values = keys.map((key) => c[key] && c[key][i]);
      if (values.every((v) => v === null || v === undefined)) return null;
      return values.reduce((sum, v) => sum + Number(v || 0), 0);
    });
    const latest = (c, keys) => {
      for (let i = timestamps.length - 1; i >= 0; i -= 1) {
        const values = keys.map((key) => c[key] && c[key][i]);
        if (values.some((v) => v !== null && v !== undefined)) {
          return values.reduce((sum, v) => sum + Number(v || 0), 0);
        }
      }
      return 0;
    };
    const seriesFor = (keys) => containers.map((c, index) => ({
      name: c.name || c.id.slice(0, 12),
      color: colors[index % colors.length],
      values: column(c, keys),
    }));

    return [
      {
        id: 'chart-container-cpu',
        title: '容器 CPU 使用',
        currentDisplay: `合计 ${(containers.reduce((s, c) => s + latest(c, ['cpu_percent']), 0)).toFixed(1)}%`,
        subInfo: `${containers.length} 个容器`,
        timestamps,
        series: seriesFor(['cpu_percent']),
        yTickFormatter: (v) => `${Math.round(v)}%`,
        emptyText: '暂无容器数据（未查询到 Docker 容器或 Docker 不可用）',
      },
      {
        id: 'chart-container-mem',
        title: '容器内存占用',
        currentDisplay: `合计 ${AD.formatBytes(containers.reduce((s, c) => s + latest(c, ['memory_bytes']), 0))}`,
        subInfo: `${containers.length} 个容器`,
        timestamps,
        series: seriesFor(['memory_bytes']),
        yTickFormatter: (v) => AD.formatBytes(v),
        emptyText: '暂无容器数据（未查询到 Docker 容器或 Docker 不可用）',
      },
      {
        id: 'chart-container-disk',
        title: '容器磁盘 I/O',
        currentDisplay: `合计 ${formatRate(containers.reduce((s, c) => s + latest(c, ['disk_read_rate', 'disk_write_rate']), 0))}`,
        subInfo: '读 + 写吞吐，悬停查看明细',
        timestamps,
        series: seriesFor(['disk_read_rate', 'disk_write_rate']),
        yTickFormatter: (v) => formatRate(v),
        emptyText: '暂无容器数据（未查询到 Docker 容器或 Docker 不可用）',
      },
      {
        id: 'chart-container-net',
        title: '容器网络带宽',
        currentDisplay: `合计 ${formatRate(containers.reduce((s, c) => s + latest(c, ['net_rx_rate', 'net_tx_rate']), 0))}`,
        subInfo: '接收 + 发送，悬停查看明细',
        timestamps,
        series: seriesFor(['net_rx_rate', 'net_tx_rate']),
        yTickFormatter: (v) => formatRate(v),
        emptyText: '暂无容器数据（未查询到 Docker 容器或 Docker 不可用）',
      },
    ];
  }

  function renderContainerChartCardsHtml(data) {
    return containerChartSpecs(data).map((s) => AD.Charts.renderSingleChartCard(s)).join('');
  }
  AD.renderContainerChartCardsHtml = renderContainerChartCardsHtml;

  function taskRowCells(t) {
    const containersHtml = (t.containers || []).map((c) => `
        <span class="container-tag" title="CPU: ${c.cpu_percent}% | 内存: ${c.mem_usage_human || '--'} | 块IO: ${c.block_io || '--'}">
          <span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${c.status === 'running' ? 'var(--success)' : 'var(--text-faint)'}"></span>
          ${e(c.container_name || c.container_id)}
        </span>`).join('');
    return {
      name: `<strong>${e(t.task_name)}</strong>`,
      method: `<span class="faint">${e(AD.methodLabel(t.deploy_method))}</span>`,
      status: monitorStatusBadge(t.status),
      cpu: `<span class="mono">${t.cpu_percent}%</span>`,
      mem: `<span class="mono">${AD.formatBytes(t.memory_used_bytes)}</span>`
        + (t.memory_percent > 0 ? `<span class="faint"> (${t.memory_percent}%)</span>` : ''),
      net: `<span class="faint">${(t.containers && t.containers[0]?.net_io) || '--'}</span>`,
      containers: containersHtml || '<span class="faint">无关联容器</span>',
    };
  }

  function renderTaskRowsHtml(tasks) {
    if (!tasks || tasks.length === 0) {
      return '<tr><td colspan="8" class="empty card-empty">暂无任务或尚未部署</td></tr>';
    }
    return tasks.map((t) => {
      const cells = taskRowCells(t);
      return `
        <tr class="mon-task-row" data-mon-task="${Number(t.task_id)}" tabindex="0" aria-label="查看 ${a(t.task_name)} 的资源与日志">
          <td data-col="name" data-label="任务名称">${cells.name}</td>
          <td data-col="method" data-label="部署方式">${cells.method}</td>
          <td data-col="status" data-label="容器状态">${cells.status}</td>
          <td data-col="cpu" data-label="CPU">${cells.cpu}</td>
          <td data-col="mem" data-label="内存">${cells.mem}</td>
          <td data-col="net" data-label="网络 I/O">${cells.net}</td>
          <td data-col="containers" data-label="容器明细">${cells.containers}</td>
          <td class="right"><span class="mon-row-arrow" aria-hidden="true">›</span></td>
        </tr>`;
    }).join('');
  }

  function updateTaskRowsInPlace(tasksBody, tasks) {
    const rows = Array.from(tasksBody.querySelectorAll('tr.mon-task-row'));
    const sameShape = rows.length === tasks.length && rows.every(
      (row, index) => Number(row.dataset.monTask) === Number(tasks[index].task_id));
    if (!sameShape) return false;
    tasks.forEach((t, index) => {
      const cells = taskRowCells(t);
      const row = rows[index];
      for (const key of Object.keys(cells)) {
        const cell = row.querySelector(`[data-col="${key}"]`);
        if (cell && cell.innerHTML !== cells[key]) cell.innerHTML = cells[key];
      }
    });
    return true;
  }

  // ----------------------------------------------------------------------
  // 任务容器实时观测抽屉
  // ----------------------------------------------------------------------
  let taskDrawer = null;

  function monitorStatusBadge(status) {
    if (status === 'running') return '<span class="badge on">运行中</span>';
    if (status === 'stopped') return '<span class="badge neutral">已停止</span>';
    if (status === 'not_deployed') return '<span class="badge faint">未启动容器</span>';
    return '<span class="badge neutral">系统进程</span>';
  }

  function containerMemPercent(c) {
    const used = Number(c.mem_usage_bytes) || 0;
    const limit = Number(c.mem_limit_bytes) || 0;
    return limit > 0 ? (used / limit) * 100 : 0;
  }

  function renderDrawerStatsHtml(mon) {
    const cpu = Number(mon.cpu_percent) || 0;
    const memPct = Number(mon.memory_percent) || 0;
    const containers = mon.containers || [];
    const running = containers.filter((c) => c.status === 'running').length;
    return `
      <div class="drawer-stat">
        <div class="drawer-stat-label">CPU 占比</div>
        <div class="drawer-stat-value">${cpu}<small>%</small></div>
        <div class="drawer-stat-bar"><i class="${toneForPercent(cpu)}" style="width:${Math.min(100, cpu)}%"></i></div>
      </div>
      <div class="drawer-stat">
        <div class="drawer-stat-label">内存占用</div>
        <div class="drawer-stat-value">${AD.formatBytes(Number(mon.memory_used_bytes) || 0)}</div>
        <div class="drawer-stat-bar"><i class="${toneForPercent(memPct)}" style="width:${Math.min(100, memPct)}%"></i></div>
      </div>
      <div class="drawer-stat">
        <div class="drawer-stat-label">容器数量</div>
        <div class="drawer-stat-value">${running}<small>/ ${containers.length} 运行中</small></div>
      </div>
      <div class="drawer-stat">
        <div class="drawer-stat-label">任务状态</div>
        <div class="drawer-stat-value" style="font-size:14px;font-family:inherit">${mon.enabled ? '已启用' : '已暂停'}</div>
        <div class="faint" style="font-size:11.5px;margin-top:3px">${e(AD.methodLabel(mon.deploy_method))}</div>
      </div>
    `;
  }

  function renderDrawerContainersHtml(mon) {
    const containers = mon.containers || [];
    if (!containers.length) {
      return '<p class="faint">该任务当前没有关联容器。若部署方式不是 Docker，资源占用不会出现在这里。</p>';
    }
    return containers.map((c) => {
      const memPct = containerMemPercent(c);
      const limitText = Number(c.mem_limit_bytes) > 0
        ? ` / ${AD.formatBytes(c.mem_limit_bytes)}（${memPct.toFixed(1)}%）`
        : '';
      const running = c.status === 'running';
      return `
        <div class="drawer-container">
          <div class="drawer-container-head">
            <span class="dot ${running ? 'success' : 'cancelled'}"></span>
            <span class="drawer-container-name">${e(c.container_name || c.container_id || '未命名容器')}</span>
            <span class="badge ${running ? 'on' : 'neutral'}">${running ? '运行中' : '已停止'}</span>
            <span class="spacer"></span>
            <span class="faint mono">${e(c.container_id || '')}</span>
          </div>
          <dl class="drawer-kv">
            <div><dt>CPU</dt><dd>${Number(c.cpu_percent) || 0}%</dd></div>
            <div><dt>内存</dt><dd>${e(c.mem_usage_human || '—')}${e(limitText)}</dd></div>
            <div><dt>网络 I/O</dt><dd>${e(c.net_io || '—')}</dd></div>
            <div><dt>块 I/O</dt><dd>${e(c.block_io || '—')}</dd></div>
            <div><dt>进程数</dt><dd>${c.pids ?? '—'}</dd></div>
            <div style="grid-column:1/-1"><dt>镜像</dt><dd>${e(c.image || '—')}</dd></div>
          </dl>
        </div>`;
    }).join('');
  }

  AD.closeTaskDrawer = function () {
    const session = taskDrawer;
    if (!session) return;
    taskDrawer = null;
    session.alive = false;
    clearInterval(session.metricsTimer);
    clearTimeout(session.logTimer);
    document.removeEventListener('keydown', session.onKey);
    document.body.style.overflow = session.prevOverflow;
    const panel = session.root.querySelector('.drawer-panel');
    if (panel) {
      panel.style.transition = '';
      panel.style.transform = '';
    }
    session.root.classList.add('drawer-closing');
    setTimeout(() => session.root.remove(), 320);
    const row = document.querySelector(`tr[data-mon-task="${session.taskId}"]`);
    if (row) row.classList.remove('is-open');
    if (session.previousFocus && session.previousFocus.isConnected) {
      try { session.previousFocus.focus(); } catch (err) { /* ignore */ }
    }
  };

  AD.openTaskDrawer = function (mon) {
    if (!mon || mon.task_id === undefined || mon.task_id === null) return;
    if (taskDrawer && taskDrawer.alive && taskDrawer.taskId === Number(mon.task_id)) {
      taskDrawer.mon = mon;
      taskDrawer.paintMetrics?.();
      return;
    }
    AD.closeTaskDrawer();

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.createElement('div');
    root.className = 'drawer-root drawer-entering';
    root.innerHTML = `
      <div class="drawer-backdrop" data-drawer-close></div>
      <aside class="drawer-panel" role="dialog" aria-modal="true" aria-label="${a(mon.task_name || '任务')} 资源详情">
        <div class="drawer-head">
          <div class="drawer-head-main">
            <h2 class="drawer-title"><span>${e(mon.task_name || '')}</span><span data-drawer-status>${monitorStatusBadge(mon.status)}</span></h2>
            <div class="drawer-subtitle">
              <span>${e(AD.methodLabel(mon.deploy_method))}</span>
              <span data-drawer-container-count>${(mon.containers || []).length} 个容器</span>
              <span data-drawer-last-run>最近运行：—</span>
            </div>
          </div>
          <button type="button" class="ghost drawer-close" data-drawer-close aria-label="关闭">✕</button>
        </div>
        <div class="drawer-body">
          <section class="drawer-section">
            <div class="drawer-section-head">
              <h3>资源占用</h3>
              <span class="faint" data-drawer-updated>每 4 秒自动刷新</span>
            </div>
            <div class="drawer-stat-grid" data-drawer-stats>${renderDrawerStatsHtml(mon)}</div>
          </section>
          <section class="drawer-section">
            <div class="drawer-section-head"><h3>容器明细</h3></div>
            <div data-drawer-containers>${renderDrawerContainersHtml(mon)}</div>
          </section>
          <section class="drawer-section">
            <div class="drawer-section-head">
              <h3>部署日志</h3>
              <div class="spacer"></div>
              <div class="drawer-log-toolbar">
                <select data-drawer-run aria-label="选择运行记录"></select>
                <button type="button" class="ghost sm" data-drawer-copy title="复制当前日志">复制</button>
                <button type="button" class="ghost sm" data-drawer-download title="下载完整日志文件">下载</button>
                <button type="button" class="ghost sm" data-drawer-task title="前往任务页展开该任务">在任务页打开</button>
              </div>
            </div>
            <div class="drawer-log-meta" data-drawer-log-meta>正在加载运行记录…</div>
            <div class="log-view drawer-log" data-drawer-log><span class="log-empty">加载中…</span></div>
          </section>
        </div>
      </aside>`;
    const prevOverflow = document.body.style.overflow;
    document.body.appendChild(root);
    document.body.style.overflow = 'hidden';
    void root.offsetHeight;
    root.classList.remove('drawer-entering');

    const closeBtn = root.querySelector('.drawer-close');
    if (closeBtn && typeof closeBtn.focus === 'function') closeBtn.focus();

    const session = {
      root,
      mon,
      taskId: Number(mon.task_id),
      alive: true,
      metricsTimer: null,
      logTimer: null,
      logToken: 0,
      runId: null,
      lineCount: 0,
      prevOverflow,
      previousFocus,
    };
    session.onKey = (event) => {
      if (AD.Modal && AD.Modal.stack && AD.Modal.stack.length) return;
      if (event.key === 'Escape') {
        AD.closeTaskDrawer();
        return;
      }
      if (event.key === 'Tab' && AD.trapTabIn) {
        AD.trapTabIn(root.querySelector('.drawer-panel') || root, event);
      }
    };
    document.addEventListener('keydown', session.onKey);
    taskDrawer = session;

    setTimeout(() => {
      if (!session.alive) return;
      const panel = root.querySelector('.drawer-panel');
      if (!panel) return;
      panel.style.transition = 'none';
      panel.style.transform = 'none';
    }, 400);

    const statusEl = root.querySelector('[data-drawer-status]');
    const countEl = root.querySelector('[data-drawer-container-count]');
    const lastRunEl = root.querySelector('[data-drawer-last-run]');
    const statsEl = root.querySelector('[data-drawer-stats]');
    const containersEl = root.querySelector('[data-drawer-containers]');
    const updatedEl = root.querySelector('[data-drawer-updated]');
    const select = root.querySelector('[data-drawer-run]');
    const metaEl = root.querySelector('[data-drawer-log-meta]');
    const logEl = root.querySelector('[data-drawer-log]');

    const paintMetrics = () => {
      const current = session.mon;
      if (statusEl) statusEl.innerHTML = monitorStatusBadge(current.status);
      if (countEl) countEl.textContent = `${(current.containers || []).length} 个容器`;
      if (statsEl) statsEl.innerHTML = renderDrawerStatsHtml(current);
      if (containersEl) containersEl.innerHTML = renderDrawerContainersHtml(current);
      if (updatedEl) {
        updatedEl.textContent = `更新于 ${AD.formatTimeClock(new Date(), false)}（每 4 秒自动刷新）`;
      }
    };

    const refreshMetrics = async () => {
      try {
        const list = await AD.api.get('/api/monitor/tasks');
        if (!session.alive) return;
        const found = (list || []).find((item) => Number(item.task_id) === session.taskId);
        if (found) {
          session.mon = found;
          paintMetrics();
        }
      } catch (err) { /* ignore */ }
    };

    const startLog = (runId) => {
      session.logToken += 1;
      const token = session.logToken;
      clearTimeout(session.logTimer);
      session.logTimer = null;
      session.runId = runId;
      session.lineCount = 0;
      const alive = () => session.alive && session.logToken === token && logEl.isConnected;

      const paint = (lines, reset) => {
        const follow = reset || logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight <= 32;
        if (reset || logEl.querySelector('.log-empty')) logEl.innerHTML = '';
        if (lines.length) {
          logEl.insertAdjacentHTML('beforeend',
            lines.map((line) => `<div class="log-line">${colorize(line)}</div>`).join(''));
        }
        while (logEl.childElementCount > 800) logEl.removeChild(logEl.firstChild);
        if (!logEl.childElementCount) logEl.innerHTML = '<span class="log-empty">暂无日志输出</span>';
        if (follow) logEl.scrollTop = logEl.scrollHeight;
      };

      logEl.innerHTML = '<span class="log-empty">加载中…</span>';
      metaEl.textContent = `运行 #${runId} · 加载中…`;

      const poll = async () => {
        if (!alive()) return;
        try {
          const result = await AD.api.get(`/api/runs/${runId}/tail?after=${session.lineCount}`);
          if (!alive()) return;
          session.lineCount = result.total;
          paint(result.lines || [], Boolean(result.reset));
          const emptyNote = !result.total && !result.active
            ? '该运行没有留下日志文件（可能已被清理或运行未产生输出）'
            : `已读取 ${result.total} 行（最多显示最近 800 行）`;
          metaEl.textContent = `运行 #${runId} · ${AD.statusLabel(result.status)} · ${emptyNote}`
            + (result.active ? ' · 实时跟随中' : '');
          if (result.active) session.logTimer = setTimeout(poll, 1500);
        } catch (err) {
          if (!alive()) return;
          metaEl.textContent = `运行 #${runId} · 日志读取失败：${err.message}`;
          if (!logEl.childElementCount) {
            logEl.innerHTML = '<span class="log-empty">日志读取失败，请稍后重试。</span>';
          }
        }
      };
      poll();
    };

    const loadRuns = async () => {
      try {
        const data = await AD.api.get(`/api/tasks/${session.taskId}/runs?limit=20`);
        if (!session.alive) return;
        const runs = data.runs || [];
        if (runs.length) {
          const latest = runs[0];
          if (lastRunEl) {
            lastRunEl.textContent = `最近运行：${AD.statusLabel(latest.status)} · `
              + `${AD.formatRelative(latest.queued_at || latest.started_at)}`;
          }
        }
        if (!runs.length) {
          select.innerHTML = '<option value="">暂无运行记录</option>';
          select.disabled = true;
          metaEl.textContent = '该任务还没有运行记录';
          logEl.innerHTML = '<span class="log-empty">该任务还没有运行记录</span>';
          return;
        }
        select.innerHTML = runs.map((run) => {
          const hasLog = Boolean(run.log_path) || ['queued', 'running'].includes(run.status);
          return `<option value="${Number(run.id)}">#${Number(run.id)} · ${e(AD.statusLabel(run.status))}`
            + ` · ${e(AD.formatTime(run.queued_at, true))}${hasLog ? '' : ' · 无日志'}</option>`;
        }).join('');
        select.disabled = false;
        const preferred = runs.find((run) => Boolean(run.log_path)) || runs[0];
        select.value = String(preferred.id);
        startLog(Number(preferred.id));
      } catch (err) {
        if (!session.alive) return;
        metaEl.textContent = `运行记录加载失败：${err.message}`;
        logEl.innerHTML = '<span class="log-empty">运行记录加载失败。</span>';
      }
    };

    root.addEventListener('click', (event) => {
      if (event.target.closest('[data-drawer-close]')) {
        AD.closeTaskDrawer();
        return;
      }
      if (event.target.closest('[data-drawer-copy]')) {
        const text = Array.from(logEl.querySelectorAll('.log-line')).map((n) => n.textContent).join('\n');
        if (!text) { AD.toast('当前没有可复制的日志', 'info'); return; }
        AD.copyToClipboard(text);
        return;
      }
      if (event.target.closest('[data-drawer-download]')) {
        if (!session.runId) { AD.toast('当前没有可下载的运行日志', 'info'); return; }
        window.location.href = `/api/runs/${session.runId}/log?download=true`;
        return;
      }
      if (event.target.closest('[data-drawer-task]')) {
        const id = session.taskId;
        AD.closeTaskDrawer();
        AD.state.expandedTaskId = id;
        AD.navigate('tasks');
      }
    });

    select.addEventListener('change', () => {
      const runId = Number(select.value);
      if (runId) startLog(runId);
    });

    session.metricsTimer = setInterval(refreshMetrics, 4000);
    session.paintMetrics = paintMetrics;
    loadRuns();
  };
})(window.AD);
