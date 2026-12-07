/* AutoDeploy — Dashboard view (unified overview + 14d/30d trend + task ranking + storage). */

window.AD = window.AD || {};
AD.views = AD.views || {};

(function (AD) {
  'use strict';

  const e = AD.escapeHtml;
  const fmtNum = AD.fmtNum;

  AD.views.dashboard = async function (container, route) {
    const initialDays = String(route?.query?.days) === '30' ? 30 : 14;
    let currentDays = initialDays;
    let alive = true;

    const [data, stats30, storage] = await Promise.all([
      AD.api.get('/api/dashboard'),
      AD.api.get('/api/stats?days=30').catch(() => null),
      AD.api.get('/api/storage').catch(() => null),
    ]);
    AD.state.dashboard = data;
    AD.applyTimezone(data.timezone_offset_minutes);
    const overview = data.overview || {};
    const tasks = data.tasks || {};
    AD.updateActiveRunBadge?.(overview.active || 0);

    container.innerHTML = `
      <div class="view-header">
        <h1>总览</h1>
        <div class="spacer"></div>
        <span class="faint" id="dash-clock"></span>
        <button type="button" class="ghost sm" id="dash-refresh" title="刷新">刷新</button>
      </div>

      <div class="grid cols-4" id="dash-kpis" style="margin-bottom:16px">
        ${renderKpiCards(overview, tasks, data.scheduler)}
      </div>

      <div id="dash-active-slot">
        ${renderActiveBannerOrPanel(data.active_runs || [])}
      </div>

      <div class="grid cols-2">
        <div class="panel">
          <div class="panel-head">
            <h2 id="dash-trend-title">每日运行趋势（近 ${currentDays} 天）</h2>
            <div class="spacer"></div>
            <div class="time-range-group" id="dash-trend-range" role="group" aria-label="趋势时间范围">
              <button type="button" class="time-range-btn${currentDays === 14 ? ' active' : ''}" data-days="14">14天</button>
              <button type="button" class="time-range-btn${currentDays === 30 ? ' active' : ''}" data-days="30">30天</button>
            </div>
          </div>
          <div id="dash-bar-chart"></div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h2>即将执行</h2>
            <div class="spacer"></div>
            <button type="button" class="ghost sm" data-goto="tasks">管理任务</button>
          </div>
          <div id="dash-upcoming">${renderUpcoming(data.upcoming || [])}</div>
        </div>
      </div>

      <div class="grid cols-2">
        <div class="panel">
          <div class="panel-head">
            <h2>最近运行</h2>
            <div class="spacer"></div>
            <button type="button" class="ghost sm" data-goto="runs">查看全部</button>
          </div>
          <div id="dash-recent">${renderRecentRuns(data.recent_runs || [])}</div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h2>任务运行排行</h2>
            <div class="spacer"></div>
            <span class="faint">点击查看任务运行记录</span>
          </div>
          <div id="dash-ranking">${renderTaskRanking((stats30 && stats30.by_task) || [])}</div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h2>应用存储占用</h2>
          <div class="spacer"></div>
          <button type="button" class="ghost sm" id="dash-run-maintenance">立即清理过期数据</button>
        </div>
        ${renderStorageSummary(storage)}
      </div>
    `;

    const setClock = (nowIso) => {
      const clock = container.querySelector('#dash-clock');
      if (clock) clock.textContent = '服务器时间 ' + AD.formatTime(nowIso, true);
    };
    setClock(data.now);

    const chartHost = container.querySelector('#dash-bar-chart');
    let disposeChart = null;
    const mountTrend = (days, daily14, daily30) => {
      if (disposeChart) disposeChart();
      const series = days === 30 && daily30 ? daily30 : (daily14 || []);
      const titleEl = container.querySelector('#dash-trend-title');
      if (titleEl) titleEl.textContent = `每日运行趋势（近 ${days} 天）`;
      disposeChart = AD.Charts.mountBarChart(chartHost, series);
    };
    mountTrend(currentDays, data.daily, stats30 && stats30.daily);
    AD.registerCleanup(() => { alive = false; if (disposeChart) disposeChart(); });

    container.querySelectorAll('#dash-trend-range button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const days = Number(btn.dataset.days);
        if (days === currentDays) return;
        currentDays = days;
        container.querySelectorAll('#dash-trend-range button').forEach((b) => {
          b.classList.toggle('active', Number(b.dataset.days) === currentDays);
        });
        mountTrend(currentDays, (AD.state.dashboard || data).daily, stats30 && stats30.daily);
      });
    });

    container.querySelector('#dash-refresh').addEventListener('click', () => {
      AD.render('dashboard', { query: { days: currentDays } });
    });

    // 统一事件委托：就地刷新动态区域后点击依然有效。
    container.addEventListener('click', (event) => {
      const statCard = event.target.closest('[data-stat-link]');
      if (statCard) {
        const spec = statCard.dataset.statLink;
        if (spec === 'tasks') { AD.navigate('tasks'); return; }
        const [, status] = spec.split(':');
        AD.navigate('runs', { query: status ? { status } : {} });
        return;
      }
      const gotoBtn = event.target.closest('[data-goto]');
      if (gotoBtn) { AD.navigate(gotoBtn.dataset.goto); return; }
      const logBtn = event.target.closest('[data-run-log]');
      if (logBtn) { AD.openRunDetail(Number(logBtn.dataset.runLog)); return; }
      const runRow = event.target.closest('tr[data-dash-run]');
      if (runRow) { AD.openRunDetail(Number(runRow.dataset.dashRun)); return; }
      const upcomingRow = event.target.closest('tr[data-dash-upcoming]');
      if (upcomingRow) { AD.openTaskForm(Number(upcomingRow.dataset.dashUpcoming)); return; }
      const rankRow = event.target.closest('tr[data-dash-rank]');
      if (rankRow) { AD.navigate('runs', { query: { task_id: rankRow.dataset.dashRank } }); return; }
    });
    container.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const statCard = event.target.closest('[data-stat-link]');
      if (statCard) { event.preventDefault(); statCard.click(); }
    });

    const maintBtn = container.querySelector('#dash-run-maintenance');
    if (maintBtn) {
      maintBtn.addEventListener('click', async () => {
        const ok = await AD.confirm({
          title: '立即清理过期数据',
          message: '确定按当前保留策略执行一次清理吗？',
          detail: storage
            ? `将清理超出 ${storage.run_retention_days} 天的旧运行日志、超出每任务 ${storage.release_retention_count} 个版本的历史发布目录及过期会话。`
            : '将按系统保留策略清理旧运行日志、历史发布版本与过期会话。',
          confirmText: '开始清理',
        });
        if (!ok) return;
        AD.setBusy(maintBtn, true, '清理中…');
        try {
          const result = await AD.api.post('/api/maintenance/run');
          const r = result.report || {};
          AD.toastSuccess(`清理完成：${r.runs || 0} 条记录、${r.releases || 0} 个旧版本、${r.sessions || 0} 个会话`);
          AD.render('dashboard', { query: { days: currentDays } });
        } catch (err) {
          AD.toastError(err.message);
          AD.setBusy(maintBtn, false);
        }
      });
    }

    // 随 5 秒全局心跳就地刷新：保持服务器时钟、活跃运行、最近运行与倒计时实时更新。
    AD.state.viewRefresh = async () => {
      if (!alive || AD.state.currentView !== 'dashboard') return;
      const fresh = await AD.api.get('/api/dashboard');
      if (!alive) return;
      AD.state.dashboard = fresh;
      AD.applyTimezone(fresh.timezone_offset_minutes);
      const ov = fresh.overview || {};
      AD.updateActiveRunBadge?.(ov.active || 0);
      setClock(fresh.now);
      const kpiEl = container.querySelector('#dash-kpis');
      if (kpiEl) kpiEl.innerHTML = renderKpiCards(ov, fresh.tasks || {}, fresh.scheduler);
      const activeSlot = container.querySelector('#dash-active-slot');
      if (activeSlot) activeSlot.innerHTML = renderActiveBannerOrPanel(fresh.active_runs || []);
      const upcomingEl = container.querySelector('#dash-upcoming');
      if (upcomingEl) upcomingEl.innerHTML = renderUpcoming(fresh.upcoming || []);
      const recentEl = container.querySelector('#dash-recent');
      if (recentEl) recentEl.innerHTML = renderRecentRuns(fresh.recent_runs || []);
    };
  };

  function renderKpiCards(overview, tasks, scheduler) {
    return `
      <div class="stat success clickable" data-stat-link="runs:success" tabindex="0" role="button" title="查看部署成功的运行记录">
        <span class="label">部署成功 <span class="stat-arrow" aria-hidden="true">↗</span></span>
        <span class="value">${fmtNum(overview.success)}</span>
        <span class="sub">成功率 ${overview.success_rate || 0}% · 跳过 ${fmtNum(overview.skipped)} 次</span>
      </div>
      <div class="stat danger clickable" data-stat-link="runs:failed" tabindex="0" role="button" title="查看部署失败的运行记录">
        <span class="label">部署失败 <span class="stat-arrow" aria-hidden="true">↗</span></span>
        <span class="value">${fmtNum(overview.failed)}</span>
        <span class="sub">累计 ${fmtNum(overview.total)} 次运行 · 平均 ${e(AD.formatDuration(Math.round(overview.avg_duration_ms || 0)))}</span>
      </div>
      <div class="stat accent clickable" data-stat-link="runs:active" tabindex="0" role="button" title="查看运行中与排队中的部署">
        <span class="label">进行中 <span class="stat-arrow" aria-hidden="true">↗</span></span>
        <span class="value">${fmtNum(overview.active)}</span>
        <span class="sub">并发上限 ${(scheduler || {}).max_global_workers || '—'}</span>
      </div>
      <div class="stat clickable" data-stat-link="tasks" tabindex="0" role="button" title="管理全部任务">
        <span class="label">启用任务 <span class="stat-arrow" aria-hidden="true">↗</span></span>
        <span class="value">${fmtNum(tasks.enabled)}</span>
        <span class="sub">共 ${fmtNum(tasks.total)} 个任务${tasks.failing ? ` · ${tasks.failing} 个最近失败` : ''}</span>
      </div>`;
  }

  /** 空闲时仅渲染单行状态栏，避免大块空卡片占据首屏黄金空间；有运行时展开为置顶活跃列表。 */
  function renderActiveBannerOrPanel(runs) {
    if (!runs.length) return '';
    return `<div class="panel" style="border-color:rgba(76,141,255,0.4)">
      <div class="panel-head">
        <h2>进行中的运行</h2>
        <span class="badge running"><span class="dot running"></span>${runs.length} 个进行中</span>
        <div class="spacer"></div>
        <button type="button" class="ghost sm" data-stat-link="runs:active">查看全部</button>
      </div>
      <div class="table-wrap"><table><thead><tr>
        <th>任务</th><th>状态</th><th>开始时间</th><th class="right">操作</th></tr></thead><tbody>
        ${runs.map((run) => `<tr>
          <td>${e(run.task_name)}</td>
          <td><span class="badge ${e(run.status)}"><span class="dot ${e(run.status)}"></span>${e(AD.statusLabel(run.status))}</span></td>
          <td class="dim nowrap">${e(AD.formatRelative(run.started_at || run.queued_at))}</td>
          <td class="right"><button type="button" class="sm" data-run-log="${run.id}">查看日志</button></td>
        </tr>`).join('')}
      </tbody></table></div>
    </div>`;
  }

  function renderRecentRuns(runs) {
    if (!runs.length) return '<div class="empty">还没有运行记录</div>';
    return '<div class="table-wrap"><table><thead><tr>'
      + '<th>任务</th><th>状态</th><th>提交</th><th>耗时</th><th>时间</th><th></th></tr></thead><tbody>'
      + runs.map((run) => `<tr class="clickable-row" data-dash-run="${run.id}" title="点击查看运行 #${run.id} 日志">
          <td class="truncate" style="max-width:170px">${e(run.task_name)}</td>
          <td><span class="badge ${e(run.status)}">${e(AD.statusLabel(run.status))}</span></td>
          <td class="mono dim">${e(AD.shortCommit(run.commit_after))}</td>
          <td class="dim nowrap">${e(AD.formatDuration(run.duration_ms))}</td>
          <td class="dim nowrap">${e(AD.formatRelative(run.queued_at))}</td>
          <td class="right dim" aria-hidden="true">›</td>
        </tr>`).join('')
      + '</tbody></table></div>';
  }

  function renderUpcoming(items) {
    if (!items.length) {
      return '<div class="empty">没有已排期的任务<div class="faint" style="margin-top:6px">'
        + '为任务配置「间隔」或「cron」调度后，这里会显示下次执行时间</div></div>';
    }
    return '<div class="table-wrap"><table><thead><tr>'
      + '<th>任务</th><th>调度</th><th>下次执行</th><th></th></tr></thead><tbody>'
      + items.map((item) => {
        const when = new Date(String(item.next_run_at).endsWith('Z') ? item.next_run_at : item.next_run_at + 'Z');
        const seconds = Math.max(0, Math.round((when.getTime() - Date.now()) / 1000));
        return `<tr class="clickable-row" data-dash-upcoming="${item.task_id || item.id}" title="点击编辑任务配置">
          <td class="truncate" style="max-width:180px">${e(item.name)}</td>
          <td class="dim mono" style="font-size:11.5px">${e(item.schedule_expression)}</td>
          <td class="nowrap">${e(AD.formatTime(item.next_run_at))}
            <span class="faint">（${e(AD.formatCountdown(seconds))}后）</span></td>
          <td class="right dim" aria-hidden="true">›</td>
        </tr>`;
      }).join('')
      + '</tbody></table></div>';
  }

  function renderTaskRanking(items) {
    if (!items.length) return '<div class="empty">暂无运行统计</div>';
    return '<div class="table-wrap"><table><thead><tr>'
      + '<th>任务</th><th>运行</th><th>成功</th><th>失败</th><th>最近状态</th><th></th></tr></thead><tbody>'
      + items.slice(0, 10).map((item) => `<tr class="clickable-row" data-dash-rank="${item.id}" title="点击查看该任务的运行记录">
          <td class="truncate" style="max-width:170px">${e(item.name)}</td>
          <td class="mono">${item.run_count}</td>
          <td class="dim mono">${item.success_count}</td>
          <td class="dim mono">${item.failure_count}</td>
          <td>${item.last_status ? `<span class="badge ${e(item.last_status)}">${e(AD.statusLabel(item.last_status))}</span>` : '<span class="faint">—</span>'}</td>
          <td class="right dim" aria-hidden="true">›</td>
        </tr>`).join('')
      + '</tbody></table></div>';
  }

  function renderStorageSummary(storage) {
    if (!storage) return '<div class="empty">无法读取存储信息</div>';
    return `<div class="grid cols-2">
      <dl class="kv">
        <dt>数据目录</dt><dd class="mono">${e(storage.data_dir || '')}</dd>
        <dt>工作副本</dt><dd>${e(AD.formatBytes(storage.workspaces_bytes))}</dd>
        <dt>发布版本</dt><dd>${e(AD.formatBytes(storage.releases_bytes))}</dd>
        <dt>打包产物</dt><dd>${e(AD.formatBytes(storage.artifacts_bytes))}</dd>
      </dl>
      <dl class="kv">
        <dt>运行日志</dt><dd>${e(AD.formatBytes(storage.logs_bytes))}</dd>
        <dt>合计占用</dt><dd><strong>${e(AD.formatBytes(storage.total_bytes))}</strong></dd>
        <dt>磁盘剩余</dt><dd>${e(AD.formatBytes((storage.disk || {}).free))} / ${e(AD.formatBytes((storage.disk || {}).total))}</dd>
        <dt>保留策略</dt><dd>日志保留 ${storage.run_retention_days} 天，每任务保留 ${storage.release_retention_count} 个版本</dd>
      </dl>
    </div>`;
  }

  function bindRunLinks(container) {
    container.querySelectorAll('[data-run-log]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        AD.openRunDetail(Number(button.dataset.runLog));
      });
    });
    container.querySelectorAll('[data-task-edit]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        AD.openTaskForm(Number(button.dataset.taskEdit));
      });
    });
  }
  AD.bindRunLinks = bindRunLinks;
})(window.AD);
