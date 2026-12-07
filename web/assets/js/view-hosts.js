/* AutoDeploy — Remote SSH hosts management view. */

window.AD = window.AD || {};
AD.views = AD.views || {};

(function (AD) {
  'use strict';

  const e = AD.escapeHtml;
  const a = AD.attr;

  const HOST_STATUS_TONE = {
    online: 'on', offline: 'failed', error: 'failed', unknown: 'neutral',
  };

  AD.views.hosts = async function (container) {
    let data;
    try {
      data = await AD.api.get('/api/hosts');
    } catch (err) {
      container.innerHTML = `<div class="panel"><div class="alert error">加载主机列表失败：${e(err.message)}</div></div>`;
      return;
    }
    const hosts = data.hosts || [];

    container.innerHTML = `
      <div class="view-header">
        <h1>主机</h1>
        <span class="badge neutral">${hosts.length} 台</span>
        <div class="spacer"></div>
        <button class="primary" id="host-new">+ 添加主机</button>
      </div>

      <div class="alert info">
        主机通过 SSH 连接，任务可指定部署到其中一台；未指定的任务仍在本机执行。
        仅支持免口令的密钥认证，私钥在每次连接时写入临时文件并在结束后删除。
      </div>

      ${hosts.length ? `<div class="panel"><div class="table-wrap"><table class="responsive-table">
        <thead><tr>
          <th>名称</th><th>连接地址</th><th>状态</th><th>指纹</th><th>被引用</th><th class="right">操作</th>
        </tr></thead>
        <tbody>${hosts.map(hostRow).join('')}</tbody>
      </table></div></div>`
      : `<div class="panel"><div class="empty">
           <div class="big">🖥</div>
           <h3>还没有远程主机</h3>
           <p class="faint">添加一台主机后，即可把任务部署到它上面，或把任务快照迁移过去</p>
           <button class="primary" id="host-new-empty">+ 添加主机</button>
         </div></div>`}
    `;

    container.querySelector('#host-new')?.addEventListener('click', () => AD.openHostForm(null));
    container.querySelector('#host-new-empty')?.addEventListener('click', () => AD.openHostForm(null));
    container.querySelectorAll('[data-host-test]').forEach((b) =>
      b.addEventListener('click', () => AD.testHost(Number(b.dataset.hostTest), b)));
    container.querySelectorAll('[data-host-edit]').forEach((b) =>
      b.addEventListener('click', () => AD.openHostForm(Number(b.dataset.hostEdit))));
    container.querySelectorAll('[data-host-delete]').forEach((b) =>
      b.addEventListener('click', () => AD.deleteHost(Number(b.dataset.hostDelete))));
    container.querySelectorAll('[data-host-fingerprint]').forEach((b) =>
      b.addEventListener('click', () => AD.resetHostFingerprint(Number(b.dataset.hostFingerprint))));
    container.querySelectorAll('[data-host-usage]').forEach((b) =>
      b.addEventListener('click', () => AD.showHostUsage(Number(b.dataset.hostUsage))));
    container.querySelectorAll('[data-host-err]').forEach((el) =>
      el.addEventListener('click', () => {
        const msg = el.dataset.hostErr || '';
        if (!msg) return;
        AD.Modal.open({
          title: '连接错误详情',
          size: 'narrow',
          body: `<pre class="log-view" style="min-height:80px;max-height:240px">${e(msg)}</pre>`,
          footer: '<button type="button" id="host-err-copy">复制报错</button><button type="button" class="primary" data-close>关闭</button>',
          onMount(node) {
            node.querySelector('#host-err-copy')?.addEventListener('click', () => AD.copyToClipboard(msg));
          },
        });
      }));
  };

  AD.showHostUsage = async function (hostId) {
    try {
      const data = await AD.api.get(`/api/hosts/${hostId}`);
      const h = data.host || {};
      const tasks = h.tasks || [];
      AD.Modal.open({
        title: `引用主机「${h.name || hostId}」的任务`,
        size: 'narrow',
        body: tasks.length
          ? `<ul class="release-list">${tasks.map((t) => `
              <li>
                <span class="bold" style="flex:1">${e(t.name)}</span>
                <button type="button" class="sm" data-usage-edit="${t.id}">编辑任务</button>
              </li>`).join('')}</ul>`
          : '<p class="faint">当前没有任务绑定该主机</p>',
        footer: '<button type="button" data-close>关闭</button>',
        onMount(node) {
          node.querySelectorAll('[data-usage-edit]').forEach((btn) => {
            btn.addEventListener('click', () => {
              AD.Modal.close();
              AD.openTaskForm(Number(btn.dataset.usageEdit));
            });
          });
        },
      });
    } catch (err) {
      AD.toastError(err.message);
    }
  };

  function hostRow(item) {
    const tone = HOST_STATUS_TONE[item.status] || 'neutral';
    const checked = item.last_check_at
      ? `<div class="faint">${e(AD.formatRelative(item.last_check_at))}</div>` : '';
    const errorLine = item.last_error
      ? `<div class="faint" style="color:var(--danger);cursor:pointer;text-decoration:underline dotted" data-host-err="${a(item.last_error)}" title="点击查看完整报错">${e(item.last_error.slice(0, 60))}${item.last_error.length > 60 ? '…' : ''}</div>`
      : '';
    const fingerprint = item.fingerprint
      ? `<span class="mono" style="font-size:11px" title="${a(item.fingerprint)}">${e(item.fingerprint.slice(0, 34))}…</span>`
      : '<span class="faint">未钉住</span>';
    return `<tr>
      <td data-label="名称">
        <div class="bold">${e(item.name)}</div>
        ${item.credential_missing ? '<div class="faint" style="color:var(--danger)">绑定的凭据已被删除</div>' : ''}
      </td>
      <td data-label="连接地址"><span class="mono">${e(item.target)}</span>
        <div class="faint">基础目录 ${e(item.base_dir)}</div>
      </td>
      <td data-label="状态"><span class="badge ${tone}">${e(item.status_label)}</span>${checked}${errorLine}</td>
      <td data-label="指纹">${fingerprint}</td>
      <td data-label="被引用">${item.used_by ? `<button type="button" class="badge neutral clickable-badge" data-host-usage="${item.id}" title="点击查看引用此主机的任务">${item.used_by} 个任务</button>` : '<span class="faint">未使用</span>'}</td>
      <td data-label="操作">
        <div class="table-actions">
          <button class="sm" data-host-test="${item.id}">测试连接</button>
          ${item.fingerprint ? `<button class="sm" data-host-fingerprint="${item.id}" title="目标机重装后需要重置">重置指纹</button>` : ''}
          <button class="sm" data-host-edit="${item.id}">编辑</button>
          <button class="sm danger" data-host-delete="${item.id}">删除</button>
        </div>
      </td>
    </tr>`;
  }

  AD.testHost = async function (hostId, triggerBtn) {
    AD.setBusy(triggerBtn, true, '测试中…');
    const progress = AD.toast('正在连接测试，请稍候…', 'info', 40000);
    try {
      const result = await AD.api.post(`/api/hosts/${hostId}/test`);
      if (result.ok) {
        const probe = result.probe || {};
        const bits = [
          probe.uname && `系统 ${probe.uname}`,
          probe.rsync_version && 'rsync 可用',
          probe.docker_version ? 'docker 可用' : 'docker 不可用',
        ].filter(Boolean);
        AD.toastSuccess(`连接成功${bits.length ? '：' + bits.join('，') : ''}`);
      } else {
        AD.toastError(result.message || '连接失败');
      }
      AD.render('hosts');
    } catch (err) {
      AD.toastError(err.message);
      AD.setBusy(triggerBtn, false);
    } finally {
      progress.dismiss();
    }
  };

  AD.resetHostFingerprint = async function (hostId) {
    const ok = await AD.confirm({
      title: '重置主机指纹',
      message: '重置后下一次连接将信任新的主机公钥。',
      detail: '仅在确认目标机重装系统或更换过 SSH 主机密钥时才这样做。若无法解释指纹变化，可能是中间人攻击。',
      confirmText: '确认重置',
      danger: true,
    });
    if (!ok) return;
    try {
      const result = await AD.api.post(`/api/hosts/${hostId}/reset-fingerprint`);
      AD.toastSuccess(result.message || '指纹已重置');
      AD.render('hosts');
    } catch (err) {
      AD.toastError(err.message);
    }
  };

  AD.deleteHost = async function (hostId) {
    const ok = await AD.confirm({
      title: '删除主机',
      message: '该主机将从列表中移除。',
      detail: '若仍有任务指向该主机，删除会被拒绝——请先在这些任务里改回本机或其它目标主机。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await AD.api.del(`/api/hosts/${hostId}`);
      AD.toastSuccess('主机已删除');
      AD.render('hosts');
    } catch (err) {
      AD.toastError(err.message);
    }
  };

  AD.openHostForm = async function (hostId) {
    const isEdit = Boolean(hostId);
    let item = {};
    if (isEdit) {
      const data = await AD.api.get(`/api/hosts/${hostId}`);
      item = data.host || {};
    }
    let credentials = [];
    try {
      const data = await AD.api.get('/api/credentials');
      credentials = (data.credentials || []).filter((c) => c.kind === 'ssh_key');
    } catch (err) {
      credentials = [];
    }
    const options = credentials.map((c) =>
      `<option value="${c.id}"${String(item.credential_id) === String(c.id) ? ' selected' : ''}>${e(c.name)}${c.fingerprint ? `（${e(String(c.fingerprint).slice(0, 24))}…）` : ''}</option>`).join('');

    const backdrop = AD.Modal.open({
      title: isEdit ? `编辑主机：${item.name}` : '添加主机',
      size: 'medium',
      body: `
        <div id="host-error" class="alert error hidden" role="alert"></div>
        <div class="form-grid cols-2">
          <div class="field">
            <label for="h-name">名称<span class="req">*</span></label>
            <input type="text" id="h-name" value="${a(item.name || '')}" placeholder="例如：生产环境 web-1">
            <div class="hint">仅用于在任务里辨认，全局唯一</div>
          </div>
          <div class="field">
            <label for="h-address">地址<span class="req">*</span></label>
            <input type="text" id="h-address" value="${a(item.address || '')}" placeholder="10.0.0.5 或 web1.example.com">
          </div>
          <div class="field">
            <label for="h-port">SSH 端口</label>
            <input type="number" id="h-port" min="1" max="65535" value="${a(item.port || 22)}">
          </div>
          <div class="field">
            <label for="h-username">SSH 用户名<span class="req">*</span></label>
            <input type="text" id="h-username" value="${a(item.username || '')}" placeholder="deploy">
          </div>
          <div class="field span-2">
            <label for="h-credential">SSH 私钥凭据<span class="req">*</span></label>
            <div style="display:flex;gap:8px;align-items:center">
              <select id="h-credential" style="flex:1">
                <option value="">请选择…</option>
                ${options}
              </select>
              <button type="button" class="sm" id="host-cred-new">新建 SSH 凭据</button>
            </div>
            <div class="hint">
              ${credentials.length
                ? '只列出 ssh_key 类型的凭据（登录主机与拉取仓库共用同一份私钥）。也可直接点击右侧「新建 SSH 凭据」生成密钥对。'
                : '还没有 SSH 私钥凭据。点击右侧「新建 SSH 凭据」可直接生成密钥对并回填，再把公钥加入目标机 ~/.ssh/authorized_keys。'}
            </div>
          </div>
          <div class="field span-2">
            <label for="h-base_dir">远端基础目录</label>
            <input type="text" id="h-base_dir" value="${a(item.base_dir || '/opt/autodeploy')}">
            <div class="hint">该主机上存放工作副本与发布目录的根路径，必须是绝对路径</div>
          </div>
        </div>
        <div id="host-test-result"></div>
        ${isEdit && item.fingerprint ? `
          <div class="alert neutral" style="margin-top:6px">
            已钉住主机指纹：<span class="mono">${e(item.fingerprint)}</span>。
            修改地址、端口、用户名或凭据后指纹会被清空，需要重新测试连接。
          </div>` : ''}
      `,
      footerLeft: '<button type="button" id="host-form-test">测试 SSH 登录</button>',
      footer: '<button type="button" data-close>取消</button>'
        + `<button type="button" class="primary" id="host-save">${isEdit ? '保存修改' : '添加主机'}</button>`,
      beforeClose: async () => {
        if (!hostDirty) return true;
        return await AD.confirm({
          title: '放弃未保存的主机配置？',
          message: '表单中还有未保存的修改，关闭后会丢失。',
          confirmText: '放弃修改',
          cancelText: '继续编辑',
          danger: true,
        });
      },
    });

    let hostDirty = false;
    backdrop.addEventListener('input', () => { hostDirty = true; }, true);
    backdrop.addEventListener('change', () => { hostDirty = true; }, true);

    // 内联叠层新建 SSH 凭据，创建后自动选中。
    backdrop.querySelector('#host-cred-new')?.addEventListener('click', () => {
      AD.openCredentialForm(null, {
        stack: true,
        defaultKind: 'ssh_key',
        onSaved: async (saved) => {
          try {
            const list = (await AD.api.get('/api/credentials')).credentials || [];
            const sshList = list.filter((c) => c.kind === 'ssh_key');
            const sel = backdrop.querySelector('#h-credential');
            if (!sel) return;
            sel.innerHTML = '<option value="">请选择…</option>'
              + sshList.map((c) => `<option value="${c.id}"${saved && String(saved.id) === String(c.id) ? ' selected' : ''}>${e(c.name)}${c.fingerprint ? `（${e(String(c.fingerprint).slice(0, 24))}…）` : ''}</option>`).join('');
            hostDirty = true;
          } catch (err) { /* ignore */ }
        },
      });
    });

    // 保存前即可就地测试 SSH 连通性。
    backdrop.querySelector('#host-form-test')?.addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      const value = (id) => (backdrop.querySelector(id)?.value || '').trim();
      const credId = value('#h-credential');
      const address = value('#h-address');
      const username = value('#h-username');
      const port = Number(value('#h-port') || 22);
      const box = backdrop.querySelector('#host-test-result');
      if (!address || !username || !credId) {
        box.innerHTML = '<div class="alert warning">请先填写地址、SSH 用户名并选择私钥凭据后再测试。</div>';
        return;
      }
      AD.setBusy(btn, true, '测试中…');
      try {
        const res = await AD.api.post(`/api/credentials/${credId}/test-host`, { address, port, username });
        box.innerHTML = res.ok
          ? `<div class="alert success">✓ SSH 登录成功：${e(res.target || address)}</div>`
          : `<div class="alert error">SSH 登录失败：${e(res.message || '请检查地址、端口与 authorized_keys')}</div>`;
      } catch (err) {
        box.innerHTML = `<div class="alert error">测试失败：${e(err.message)}</div>`;
      } finally {
        AD.setBusy(btn, false);
      }
    });

    backdrop.querySelector('#host-save').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      const value = (id) => (backdrop.querySelector(id)?.value || '').trim();
      const payload = {
        name: value('#h-name'),
        address: value('#h-address'),
        port: Number(value('#h-port') || 22),
        username: value('#h-username'),
        base_dir: value('#h-base_dir') || '/opt/autodeploy',
        credential_id: value('#h-credential') ? Number(value('#h-credential')) : null,
      };
      const errorBox = backdrop.querySelector('#host-error');
      const showError = (message) => {
        errorBox.textContent = message;
        errorBox.classList.remove('hidden');
      };
      if (!payload.name) return showError('请填写主机名称');
      if (!payload.address) return showError('请填写主机地址');
      if (!payload.username) return showError('请填写 SSH 用户名');
      if (!payload.credential_id) return showError('请选择 SSH 私钥凭据');

      AD.setBusy(button, true, isEdit ? '保存中…' : '添加中…');
      try {
        const result = isEdit
          ? await AD.api.put(`/api/hosts/${hostId}`, payload)
          : await AD.api.post('/api/hosts', payload);
        hostDirty = false;
        AD.toastSuccess(isEdit ? '主机已保存' : '主机已添加');
        if (result.fingerprint_reset) {
          AD.toast('连接信息已变更，指纹已清空；建议立即测试连接', 'warning', 6000);
        }
        AD.Modal.close();
        AD.render('hosts');
      } catch (err) {
        showError(err.message);
        AD.setBusy(button, false);
      }
    });
  };
})(window.AD);
