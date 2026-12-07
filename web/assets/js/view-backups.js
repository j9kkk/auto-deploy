/* AutoDeploy — Backups & Disaster Recovery view (Snapshots + Scheduled/Cloud Policy). */

window.AD = window.AD || {};
AD.views = AD.views || {};

(function (AD) {
  'use strict';

  const e = AD.escapeHtml;
  const a = AD.attr;
  const switchRow = AD.switchRow;

  AD.views.backups = async function (container, route) {
    const initialTab = route?.sub === 'policy' ? 'policy' : 'snapshots';
    let activeTab = initialTab;
    let data = null;
    let settingsData = null;

    try {
      [data, settingsData] = await Promise.all([
        AD.api.get('/api/backups'),
        AD.api.get('/api/settings').catch(() => null),
      ]);
    } catch (err) {
      container.innerHTML = `<div class="panel"><div class="alert error">加载备份列表失败：${e(err.message)}</div></div>`;
      return;
    }

    const getSettingsObj = () => (settingsData && settingsData.settings) || {};
    const isCloudConfigured = (cfg) => Boolean(
      (cfg.cloud_provider === 'rclone' && cfg.cloud_rclone_remote)
      || (cfg.cloud_provider !== 'rclone' && cfg.cloud_webdav_url)
    );

    container.innerHTML = `
      <div class="view-header">
        <h1>数据备份与恢复</h1>
        <div class="spacer"></div>
        <button type="button" class="ghost" id="backup-upload-btn">上传备份包</button>
        <button type="button" class="primary" id="backup-create-btn">立即创建备份</button>
      </div>

      <div class="tabs" id="backup-tabs" role="tablist" aria-label="备份管理分类">
        <button type="button" class="tab${activeTab === 'snapshots' ? ' active' : ''}" role="tab"
                data-btab="snapshots" aria-selected="${activeTab === 'snapshots'}">快照与恢复</button>
        <button type="button" class="tab${activeTab === 'policy' ? ' active' : ''}" role="tab"
                data-btab="policy" aria-selected="${activeTab === 'policy'}">自动备份与云同步</button>
      </div>

      <div id="backup-panel"></div>
    `;

    const panel = container.querySelector('#backup-panel');
    let policyDirty = false;

    const confirmDiscardPolicy = async () => {
      if (!policyDirty) return true;
      return await AD.confirm({
        title: '放弃未保存的策略修改？',
        message: '自动备份与云同步配置中还有未保存的修改，离开后会丢失。',
        confirmText: '放弃修改',
        cancelText: '继续编辑',
        danger: true,
      });
    };

    const showTab = async (tab, updateHash = true) => {
      if (tab !== activeTab && activeTab === 'policy') {
        const ok = await confirmDiscardPolicy();
        if (!ok) return;
        policyDirty = false;
      }
      activeTab = tab;
      container.querySelectorAll('#backup-tabs .tab').forEach((btn) => {
        const current = btn.dataset.btab === tab;
        btn.classList.toggle('active', current);
        btn.setAttribute('aria-selected', String(current));
      });
      if (updateHash) {
        const hash = tab === 'policy' ? '#/backups/policy' : '#/backups';
        if (window.location.hash !== hash && typeof history.replaceState === 'function') {
          history.replaceState(null, '', hash);
        }
        AD.updateTopbarTitle?.('backups', tab === 'policy' ? 'policy' : '');
      }
      if (tab === 'policy') {
        AD.setBeforeLeave(confirmDiscardPolicy);
        renderPolicyPanel(panel, settingsData, (dirty) => { policyDirty = dirty; }, async () => {
          settingsData = await AD.api.get('/api/settings').catch(() => settingsData);
          policyDirty = false;
        });
      } else {
        AD.setBeforeLeave(null);
        const latestSettings = getSettingsObj();
        renderSnapshotsPanel(panel, data, latestSettings, isCloudConfigured(latestSettings), () => showTab('policy'));
      }
    };

    container.querySelector('#backup-create-btn').addEventListener('click', () => {
      const latest = getSettingsObj();
      openCreateBackupModal(Number(latest.backup_retention_count) || 10);
    });
    container.querySelector('#backup-upload-btn').addEventListener('click', () => openUploadBackupModal());
    container.querySelectorAll('#backup-tabs .tab').forEach((btn) => {
      btn.addEventListener('click', () => showTab(btn.dataset.btab));
    });

    await showTab(activeTab, false);
  };

  function renderSnapshotsPanel(panel, data, s, cloudConfigured, onOpenPolicy) {
    const backups = data.backups || [];
    const schedBadge = s.backup_enabled
      ? `<span class="badge on">定时备份已开启</span> <span class="faint mono">${e(s.backup_schedule_expression || '0 3 * * *')}</span>`
      : '<span class="badge off">定时备份未开启</span>';
    const cloudBadge = s.cloud_backup_enabled
      ? `<span class="badge info">云同步已开启（${e(s.cloud_provider === 'rclone' ? 'Rclone' : 'WebDAV')}）</span>`
      : '<span class="badge off">云同步未开启</span>';

    panel.innerHTML = `
      <div class="grid cols-3" style="margin-bottom:16px">
        <div class="stat">
          <span class="label">备份总数</span>
          <span class="value">${data.total} <span class="dim" style="font-size:13px;font-weight:400">份</span></span>
          <span class="sub">按保留策略自动轮转清理</span>
        </div>
        <div class="stat accent">
          <span class="label">备份占用空间</span>
          <span class="value">${e(AD.formatBytes(data.total_bytes))}</span>
          <span class="sub">tar.gz 压缩存储</span>
        </div>
        <div class="stat">
          <span class="label">备份存储路径</span>
          <span class="value-sm mono truncate" title="${a(data.backup_dir)}">${e(data.backup_dir)}</span>
          <span class="sub">包含热备数据库、配置与业务数据</span>
        </div>
      </div>

      <div class="panel tight" style="margin-bottom:16px">
        <div class="row wrap">
          ${schedBadge}
          ${cloudBadge}
          <div class="spacer"></div>
          <button type="button" class="sm" id="bk-goto-policy">配置自动备份与云同步</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h2>备份归档列表</h2>
          <div class="spacer"></div>
          <span class="faint">共 ${backups.length} 条记录</span>
        </div>
        <div class="table-wrap">
          <table class="table responsive-table">
            <thead>
              <tr>
                <th>备份文件</th>
                <th>创建时间</th>
                <th>大小</th>
                <th>包含内容</th>
                <th>触发方式</th>
                <th class="right">操作</th>
              </tr>
            </thead>
            <tbody>
              ${renderBackupRowsHtml(backups, cloudConfigured)}
            </tbody>
          </table>
        </div>
      </div>
    `;

    panel.querySelector('#bk-goto-policy')?.addEventListener('click', onOpenPolicy);

    panel.querySelectorAll('[data-backup-inspect]').forEach((btn) => {
      btn.addEventListener('click', () => openInspectBackupModal(Number(btn.dataset.backupInspect), btn));
    });

    panel.querySelectorAll('[data-backup-cloud]').forEach((btn) => {
      btn.addEventListener('click', async (event) => {
        if (btn.disabled) return;
        const id = Number(btn.dataset.backupCloud);
        const name = btn.dataset.backupName;
        AD.setBusy(event.currentTarget, true, '上传中…');
        try {
          const res = await AD.api.post(`/api/backups/${id}/upload-cloud`);
          AD.toastSuccess(res.message || `备份 ${name} 已上传至云端`);
        } catch (err) {
          AD.toastError(`上传云端失败: ${err.message}`);
        } finally {
          AD.setBusy(event.currentTarget, false);
        }
      });
    });

    panel.querySelectorAll('[data-backup-restore]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openRestoreBackupModal(Number(btn.dataset.backupRestore), btn.dataset.backupName);
      });
    });

    panel.querySelectorAll('[data-backup-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        deleteBackup(Number(btn.dataset.backupDelete), btn.dataset.backupName);
      });
    });
  }

  function renderBackupRowsHtml(backups, cloudConfigured) {
    if (!backups || backups.length === 0) {
      return '<tr><td colspan="6" class="empty card-empty">暂无备份文件，点击右上角「立即创建备份」即可创建第一份完整快照</td></tr>';
    }
    return backups.map((b) => {
      const triggerBadge = b.trigger === 'schedule'
        ? '<span class="badge on">定时自动</span>'
        : b.trigger === 'upload'
        ? '<span class="badge info">外部导入</span>'
        : '<span class="badge neutral">手动创建</span>';

      const tags = ['<span class="badge neutral">SQLite+配置</span>'];
      if (b.contains_logs) tags.push('<span class="badge faint">运行日志</span>');
      if (b.contains_artifacts) tags.push('<span class="badge faint">打包产物</span>');
      if (b.contains_persistent) tags.push('<span class="badge faint">业务数据</span>');

      return `
        <tr>
          <td data-label="备份文件">
            <a href="/api/backups/${b.id}/download" class="mono bold" title="点击下载此备份">${e(b.filename)}</a>
            <div class="faint mono" style="font-size:11px">SHA256: ${e(b.sha256 ? b.sha256.slice(0, 16) + '…' : '--')}</div>
          </td>
          <td data-label="创建时间"><span class="nowrap">${e(AD.formatTime(b.created_at))}</span></td>
          <td data-label="大小"><span class="mono">${AD.formatBytes(b.size_bytes)}</span></td>
          <td data-label="包含内容"><div class="row wrap" style="gap:4px">${tags.join('')}</div></td>
          <td data-label="触发方式">${triggerBadge}</td>
          <td data-label="操作">
            <div class="table-actions">
              <a class="btn sm" href="/api/backups/${b.id}/download" title="下载该备份归档">下载</a>
              <button type="button" class="sm" data-backup-inspect="${b.id}" title="检查备份包完整性">检查</button>
              <button type="button" class="sm" data-backup-cloud="${b.id}" data-backup-name="${a(b.filename)}"
                      ${cloudConfigured ? '' : 'disabled '}title="${cloudConfigured ? '将该备份手动推送到云端存储' : '尚未配置云端存储，请先在「自动备份与云同步」页配置'}">上传云端</button>
              <button type="button" class="sm warning" data-backup-restore="${b.id}" data-backup-name="${a(b.filename)}">恢复</button>
              <button type="button" class="sm danger" data-backup-delete="${b.id}" data-backup-name="${a(b.filename)}">删除</button>
            </div>
          </td>
        </tr>`;
    }).join('');
  }

  function renderPolicyPanel(panel, settingsData, onDirtyChange, onSaved) {
    if (!settingsData || !settingsData.settings) {
      panel.innerHTML = '<div class="panel"><div class="alert error">无法读取备份策略配置，请稍后重试</div></div>';
      return;
    }
    const s = settingsData.settings;
    panel.innerHTML = `
      <div class="grid cols-2">
        <div class="panel">
          <div class="panel-head"><h2>定时自动备份</h2></div>
          ${switchRow('bp-backup_enabled', s.backup_enabled, '启用定时自动备份',
            '按下面的调度自动生成快照，失败时通过通知 Webhook 告警')}
          <div id="bp-sched-fields">
            <div class="form-grid cols-2" style="margin-top:10px">
              <div class="field">
                <label for="bp-backup_schedule_type">调度方式</label>
                <select id="bp-backup_schedule_type">
                  <option value="cron"${s.backup_schedule_type === 'cron' ? ' selected' : ''}>Cron 表达式</option>
                  <option value="interval"${s.backup_schedule_type === 'interval' ? ' selected' : ''}>固定间隔</option>
                </select>
              </div>
              <div class="field">
                <label for="bp-backup_schedule_expression">调度表达式</label>
                <input type="text" id="bp-backup_schedule_expression" value="${a(s.backup_schedule_expression || '0 3 * * *')}">
              </div>
            </div>
            <div class="hint" style="margin:-6px 0 12px">默认为每日凌晨 3:00（0 3 * * *），或填 1d、12h 等间隔</div>
            <div class="field">
              <label for="bp-backup_retention_count">自动保留份数</label>
              <input type="number" id="bp-backup_retention_count" min="1" max="1000" value="${a(s.backup_retention_count ?? 10)}">
              <div class="hint">超出后自动清理最旧的历史备份（1 ~ 1000）</div>
            </div>
            ${switchRow('bp-backup_include_logs', s.backup_include_logs, '备份中包含运行日志',
              '日志体积较大；只备份配置与数据时可关闭')}
            ${switchRow('bp-backup_include_artifacts', s.backup_include_artifacts, '备份中包含构建产物',
              '包含各任务历史打包生成的压缩包')}
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h2>云端存储与网盘同步</h2>
            <div class="spacer"></div>
            <button type="button" class="sm" id="bp-cloud-test-btn">测试连接</button>
          </div>
          ${switchRow('bp-cloud_backup_enabled', s.cloud_backup_enabled, '启用云端备份同步',
            '本地备份生成后自动异步上传到云端；上传失败不影响本地备份')}
          <div id="bp-cloud-fields" style="margin-top:10px">
            <div class="field">
              <label for="bp-cloud_provider">存储驱动</label>
              <select id="bp-cloud_provider">
                <option value="webdav"${s.cloud_provider === 'webdav' ? ' selected' : ''}>WebDAV / AList 网关（支持百度/阿里/115等全部网盘）</option>
                <option value="rclone"${s.cloud_provider === 'rclone' ? ' selected' : ''}>Rclone 原生驱动（需系统安装 rclone）</option>
              </select>
            </div>
            <div id="bp-webdav-fields">
              <div class="field">
                <label for="bp-cloud_webdav_url">WebDAV 服务器地址</label>
                <input type="url" id="bp-cloud_webdav_url" value="${a(s.cloud_webdav_url || '')}" placeholder="https://dav.jianguoyun.com/dav/ 或 http://ip:5244/dav/pan">
                <div class="hint">支持坚果云、Nextcloud，或通过 AList 挂载的各类网盘</div>
              </div>
              <div class="form-grid cols-2">
                <div class="field">
                  <label for="bp-cloud_webdav_username">用户名</label>
                  <input type="text" id="bp-cloud_webdav_username" value="${a(s.cloud_webdav_username || '')}">
                </div>
                <div class="field">
                  <label for="bp-cloud_webdav_password">密码 / Token</label>
                  <input type="password" id="bp-cloud_webdav_password" autocomplete="new-password"
                         placeholder="${s.cloud_webdav_password_set ? '已设置，留空表示不修改' : '必填'}">
                </div>
              </div>
              <div class="field">
                <label for="bp-cloud_webdav_root">备份根目录名</label>
                <input type="text" id="bp-cloud_webdav_root" value="${a(s.cloud_webdav_root || 'autodeploy-backups')}">
              </div>
            </div>
            <div id="bp-rclone-fields" class="hidden">
              <div class="field">
                <label for="bp-cloud_rclone_remote">Rclone 远端目标（Remote:Path）</label>
                <input type="text" id="bp-cloud_rclone_remote" value="${a(s.cloud_rclone_remote || '')}" placeholder="例如 baidu:autodeploy 或 aliyun:backups">
              </div>
            </div>
            <div class="field">
              <label for="bp-cloud_retention_count">云端保留份数</label>
              <input type="number" id="bp-cloud_retention_count" min="1" max="1000" value="${a(s.cloud_retention_count ?? 10)}">
              <div class="hint">云端同步完成后自动清理超期的旧备份（1 ~ 1000）</div>
            </div>
            <div id="bp-cloud-test-result" style="margin-top:8px"></div>
          </div>
        </div>
      </div>

      <div id="bp-save-result"></div>
      <div class="sticky-save-bar hidden" id="bp-sticky-bar">
        <span class="badge warning">有未保存的策略修改</span>
        <div class="spacer"></div>
        <button type="button" id="bp-reset">放弃改动</button>
        <button type="button" class="primary" id="bp-save">保存策略</button>
      </div>
    `;

    const stickyBar = panel.querySelector('#bp-sticky-bar');
    const syncMuting = () => {
      panel.querySelector('#bp-sched-fields')?.classList.toggle('section-muted', !panel.querySelector('#bp-backup_enabled').checked);
      panel.querySelector('#bp-cloud-fields')?.classList.toggle('section-muted', !panel.querySelector('#bp-cloud_backup_enabled').checked);
    };
    const providerSelect = panel.querySelector('#bp-cloud_provider');
    const syncProvider = () => {
      const isDav = providerSelect.value === 'webdav';
      panel.querySelector('#bp-webdav-fields')?.classList.toggle('hidden', !isDav);
      panel.querySelector('#bp-rclone-fields')?.classList.toggle('hidden', isDav);
    };
    syncMuting();
    syncProvider();

    const markDirty = () => {
      onDirtyChange(true);
      stickyBar?.classList.remove('hidden');
    };
    panel.addEventListener('input', markDirty);
    panel.addEventListener('change', () => { syncMuting(); syncProvider(); markDirty(); });

    panel.querySelector('#bp-reset').addEventListener('click', () => {
      onDirtyChange(false);
      renderPolicyPanel(panel, settingsData, onDirtyChange, onSaved);
    });

    panel.querySelector('#bp-save').addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      const payload = {
        backup_enabled: panel.querySelector('#bp-backup_enabled').checked,
        backup_schedule_type: panel.querySelector('#bp-backup_schedule_type').value,
        backup_schedule_expression: panel.querySelector('#bp-backup_schedule_expression').value.trim(),
        backup_retention_count: Number(panel.querySelector('#bp-backup_retention_count').value),
        backup_include_logs: panel.querySelector('#bp-backup_include_logs').checked,
        backup_include_artifacts: panel.querySelector('#bp-backup_include_artifacts').checked,
        cloud_backup_enabled: panel.querySelector('#bp-cloud_backup_enabled').checked,
        cloud_provider: providerSelect.value,
        cloud_webdav_url: panel.querySelector('#bp-cloud_webdav_url').value.trim(),
        cloud_webdav_username: panel.querySelector('#bp-cloud_webdav_username').value.trim(),
        cloud_webdav_root: panel.querySelector('#bp-cloud_webdav_root').value.trim(),
        cloud_rclone_remote: panel.querySelector('#bp-cloud_rclone_remote').value.trim(),
        cloud_retention_count: Number(panel.querySelector('#bp-cloud_retention_count').value),
      };
      const pwd = panel.querySelector('#bp-cloud_webdav_password').value;
      if (pwd) payload.cloud_webdav_password = pwd;

      AD.setBusy(btn, true, '保存中…');
      try {
        await AD.api.put('/api/settings', payload);
        onDirtyChange(false);
        stickyBar?.classList.add('hidden');
        panel.querySelector('#bp-save-result').innerHTML = '<div class="alert success">备份与云同步策略已保存</div>';
        AD.toastSuccess('备份策略已保存');
        await onSaved();
      } catch (err) {
        panel.querySelector('#bp-save-result').innerHTML = `<div class="alert error">${e(err.message)}</div>`;
      } finally {
        AD.setBusy(btn, false);
      }
    });

    panel.querySelector('#bp-cloud-test-btn').addEventListener('click', async (event) => {
      const resultBox = panel.querySelector('#bp-cloud-test-result');
      const payload = {
        provider: providerSelect.value,
        webdav_url: panel.querySelector('#bp-cloud_webdav_url').value.trim(),
        webdav_username: panel.querySelector('#bp-cloud_webdav_username').value.trim(),
        webdav_password: panel.querySelector('#bp-cloud_webdav_password').value
          || (s.cloud_webdav_password_set ? '__SAVED__' : ''),
        webdav_root: panel.querySelector('#bp-cloud_webdav_root').value.trim(),
        rclone_remote: panel.querySelector('#bp-cloud_rclone_remote').value.trim(),
      };
      AD.setBusy(event.currentTarget, true, '测试中…');
      try {
        const res = await AD.api.post('/api/backups/cloud/test', payload);
        resultBox.innerHTML = res.ok
          ? '<div class="alert success">✓ ' + e(res.message) + '</div>'
          : '<div class="alert error">' + e(res.message) + '</div>';
      } catch (err) {
        resultBox.innerHTML = '<div class="alert error">测试请求失败: ' + e(err.message) + '</div>';
      } finally {
        AD.setBusy(event.currentTarget, false);
      }
    });
  }

  function openCreateBackupModal(defaultRetention) {
    const retentionDefault = Math.max(1, Math.min(1000, Number(defaultRetention) || 10));
    const backdrop = AD.Modal.open({
      title: '创建数据备份',
      size: 'medium',
      body: `
        <div class="alert info">
          将使用 SQLite 在线备份（Online Backup API）生成完全一致的快照，并在 tar.gz 包中打包全局配置与元数据。备份期间部署与调度不受影响。
          容器挂载的业务数据（<code class="code-inline">data/persistent/</code>）会被<b>自动包含</b>，无需勾选。
        </div>
        <div style="margin-top:12px">
          ${switchRow('bk-logs', false, '包含历史运行日志', 'data/logs/；日志可能较大，仅备份配置与数据时建议关闭')}
          ${switchRow('bk-artifacts', false, '包含构建产物压缩包', 'data/artifacts/；包含各任务历史打包生成的压缩包')}
        </div>
        <div class="field" style="margin-top:12px">
          <label for="bk-retention">本地自动保留份数</label>
          <input type="number" id="bk-retention" value="${retentionDefault}" min="1" max="1000">
          <div class="hint">默认沿用系统备份策略（当前 ${retentionDefault} 份）；超出此数量将自动删除最旧的历史备份</div>
        </div>
        <div id="bk-err" class="alert error hidden" role="alert"></div>
      `,
      footer: `
        <button type="button" data-close>取消</button>
        <button type="button" class="primary" id="bk-submit">立即备份</button>
      `,
    });

    backdrop.querySelector('#bk-submit').addEventListener('click', async (event) => {
      const includeLogs = backdrop.querySelector('#bk-logs').checked;
      const includeArtifacts = backdrop.querySelector('#bk-artifacts').checked;
      const retention = Number(backdrop.querySelector('#bk-retention').value) || retentionDefault;
      const errBox = backdrop.querySelector('#bk-err');

      AD.setBusy(event.currentTarget, true, '正在备份打包…');
      try {
        const result = await AD.api.post('/api/backups', {
          include_logs: includeLogs,
          include_artifacts: includeArtifacts,
          retention_count: retention,
        });
        AD.toastSuccess(result.message || '备份创建成功');
        AD.Modal.close();
        AD.render('backups');
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
        AD.setBusy(event.currentTarget, false);
      }
    });
  }

  function openUploadBackupModal() {
    let pickedFile = null;
    const backdrop = AD.Modal.open({
      title: '上传备份文件',
      size: 'medium',
      body: `
        <div class="alert info">
          支持从其他环境导出的 <span class="code-inline">.tar.gz</span> 备份归档文件。上传后将自动验证包内 SQLite 完整性校验和与清单结构。
        </div>
        <div class="field" style="margin-top:14px">
          <input type="file" id="bk-upload-file" accept=".tar.gz,application/gzip" class="hidden">
          <div class="upload-dropzone" id="bk-dropzone" tabindex="0" role="button" aria-label="选择或拖拽 .tar.gz 备份文件">
            <div style="font-size:22px;margin-bottom:6px">📦</div>
            <div class="bold" id="bk-file-label">点击选择或将 .tar.gz 备份包拖放到此处</div>
            <div class="faint" id="bk-file-meta" style="margin-top:4px">仅支持 AutoDeploy 生成的 .tar.gz 快照归档</div>
          </div>
        </div>
        <div id="bk-upload-err" class="alert error hidden" role="alert"></div>
      `,
      footer: `
        <button type="button" data-close>取消</button>
        <button type="button" class="primary" id="bk-upload-submit">上传并导入</button>
      `,
    });

    const fileInput = backdrop.querySelector('#bk-upload-file');
    const dropzone = backdrop.querySelector('#bk-dropzone');
    const labelEl = backdrop.querySelector('#bk-file-label');
    const metaEl = backdrop.querySelector('#bk-file-meta');
    const errBox = backdrop.querySelector('#bk-upload-err');

    const setFile = (file) => {
      pickedFile = file || null;
      errBox.classList.add('hidden');
      if (pickedFile) {
        labelEl.textContent = pickedFile.name;
        metaEl.textContent = `文件大小：${AD.formatBytes(pickedFile.size)}`;
      } else {
        labelEl.textContent = '点击选择或将 .tar.gz 备份包拖放到此处';
        metaEl.textContent = '仅支持 AutoDeploy 生成的 .tar.gz 快照归档';
      }
    };

    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fileInput.click(); }
    });
    fileInput.addEventListener('change', () => setFile(fileInput.files && fileInput.files[0]));
    dropzone.addEventListener('dragover', (ev) => { ev.preventDefault(); dropzone.classList.add('drag-over'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
    dropzone.addEventListener('drop', (ev) => {
      ev.preventDefault();
      dropzone.classList.remove('drag-over');
      const file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
      if (file) setFile(file);
    });

    backdrop.querySelector('#bk-upload-submit').addEventListener('click', async (event) => {
      const file = pickedFile || (fileInput.files && fileInput.files[0]);
      if (!file) {
        errBox.textContent = '请先选择 .tar.gz 备份文件';
        errBox.classList.remove('hidden');
        return;
      }
      const formData = new FormData();
      formData.append('file', file);

      AD.setBusy(event.currentTarget, true, '上传校验中…');
      try {
        const response = await fetch('/api/backups/upload', { method: 'POST', body: formData });
        const res = await response.json();
        if (!response.ok) throw new Error(res.detail || '上传失败');
        AD.toastSuccess(res.message || '备份上传成功');
        AD.Modal.close();
        AD.render('backups');
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
        AD.setBusy(event.currentTarget, false);
      }
    });
  }

  async function openInspectBackupModal(backupId, triggerBtn) {
    AD.setBusy(triggerBtn, true, '检查中…');
    let result = null;
    try {
      result = await AD.api.post(`/api/backups/${backupId}/inspect`);
    } catch (err) {
      AD.toastError(`检查备份失败: ${err.message}`);
      return;
    } finally {
      AD.setBusy(triggerBtn, false);
    }
    const info = result.inspection || {};
    const manifest = info.manifest || {};
    AD.Modal.open({
      title: '备份完整性与清单详情',
      size: 'medium',
      body: `
        <div class="alert success">
          ✓ 数据库完整性校验（PRAGMA integrity_check）通过，归档结构正常。
        </div>
        <dl class="kv">
          <dt>文件名</dt><dd class="mono">${e(info.filename)}</dd>
          <dt>归档大小</dt><dd class="mono">${AD.formatBytes(info.size_bytes)}</dd>
          <dt>SHA-256</dt><dd class="mono" style="word-break:break-all">${e(info.sha256)}</dd>
          <dt>制作版本</dt><dd class="mono">AutoDeploy v${e(manifest.app_version || '未知')}</dd>
          <dt>包含文件</dt><dd class="mono">${(manifest.files || []).join('、') || '--'}</dd>
        </dl>
      `,
      footer: '<button type="button" data-close>关闭</button>',
    });
  }

  async function openRestoreBackupModal(backupId, filename) {
    const confirmed = await AD.confirm({
      title: '恢复数据备份',
      message: `确定要从备份「${filename}」恢复系统数据吗？`,
      detail: '警告：恢复操作将用备份中的快照替换当前数据库中的全部任务、运行记录、全局凭据与系统配置。正在运行的部署可能被中断。',
      confirmText: '继续',
      danger: true,
    });
    if (!confirmed) return;

    const typed = await AD.prompt({
      title: '高危操作二次确认',
      label: '请输入 RESTORE 以确认覆盖当前全库数据',
      placeholder: 'RESTORE',
      value: '',
      confirmText: '确认恢复',
      hint: `目标快照：${filename}。恢复完成后页面将自动刷新。`,
    });
    if (typed === null) return;
    if (String(typed).trim().toUpperCase() !== 'RESTORE') {
      AD.toastError('确认口令不匹配，已取消恢复');
      return;
    }

    const progress = AD.toast('正在验证并恢复数据，请稍候…', 'info', 30000);
    try {
      const res = await AD.api.post(`/api/backups/${backupId}/restore`);
      progress.dismiss();
      AD.toastSuccess(res.message || '数据已成功恢复！');
      setTimeout(() => { window.location.reload(); }, 1000);
    } catch (err) {
      progress.dismiss();
      AD.toastError(`恢复失败: ${err.message}`);
    }
  }

  async function deleteBackup(backupId, filename) {
    const confirmed = await AD.confirm({
      title: '删除备份文件',
      message: `确定要删除备份「${filename}」吗？`,
      detail: '磁盘上的归档文件及记录将永久移除，不可恢复。',
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await AD.api.del(`/api/backups/${backupId}`);
      AD.toastSuccess('备份已删除');
      AD.render('backups');
    } catch (err) {
      AD.toastError(err.message);
    }
  }
})(window.AD);
