/* AutoDeploy — Centralized credentials management, keypair generation & guides. */

window.AD = window.AD || {};
AD.views = AD.views || {};

(function (AD) {
  'use strict';

  const e = AD.escapeHtml;
  const a = AD.attr;

  AD.views.credentials = async function (container) {
    const data = await AD.api.get('/api/credentials');
    const items = data.credentials || [];
    const sshCount = items.filter((c) => c.kind === 'ssh_key').length;

    container.innerHTML = `
      <div class="view-header">
        <h1>凭据</h1>
        <span class="badge neutral">${items.length} 个</span>
        <div class="spacer"></div>
        <button id="cred-guide">怎么获取？</button>
        <button class="primary" id="cred-new">+ 新建凭据</button>
      </div>

      <div class="alert info">
        凭据集中复用、轮换只需改一处，密钥保存后不再回传浏览器。<strong>HTTPS 令牌</strong>用于拉取私有仓库；<strong>SSH 私钥</strong>可同时用于仓库 Deploy Key 与远程主机 <span class="code-inline">authorized_keys</span>。
      </div>

      ${items.length ? `<div class="panel"><div class="table-wrap"><table class="responsive-table">
        <thead><tr>
          <th>名称</th><th>类型</th><th>账号 / 指纹</th><th>可用性测试</th><th>被引用</th><th class="right">操作</th>
        </tr></thead>
        <tbody>${items.map(credentialRow).join('')}</tbody>
      </table></div></div>`
      : `<div class="panel"><div class="empty">
           <div class="big">🔑</div><h3>还没有凭据</h3>
           <p class="faint">私有仓库需要访问令牌或 Deploy Key；部署到远程主机则需要 SSH 私钥。公开仓库与本机部署可以跳过</p>
           <button class="primary" id="cred-new-empty">+ 新建凭据</button>
         </div></div>`}

      ${sshCount ? `<div class="alert neutral" style="margin-top:12px">
        提示：SSH 私钥点「测试」时会先问你要测哪种用途——测仓库填仓库地址，测主机登录填地址、端口与用户名。
        两种结论分开记录：只用于登录服务器时，仓库测试留空不影响使用。
      </div>` : ''}
    `;

    container.querySelector('#cred-new')?.addEventListener('click', () => AD.openCredentialForm(null));
    container.querySelector('#cred-new-empty')?.addEventListener('click', () => AD.openCredentialForm(null));
    container.querySelector('#cred-guide')?.addEventListener('click', () => AD.openCredentialGuide());

    container.querySelectorAll('[data-cred-pubkey]').forEach((b) =>
      b.addEventListener('click', () => AD.showCredentialPublicKey(Number(b.dataset.credPubkey))));
    container.querySelectorAll('[data-cred-edit]').forEach((b) =>
      b.addEventListener('click', () => AD.openCredentialForm(Number(b.dataset.credEdit))));
    container.querySelectorAll('[data-cred-test]').forEach((b) =>
      b.addEventListener('click', () => AD.testCredential(
        Number(b.dataset.credTest), b.dataset.credKind || 'https_token', b)));
    container.querySelectorAll('[data-cred-delete]').forEach((b) =>
      b.addEventListener('click', () => AD.deleteCredential(Number(b.dataset.credDelete))));
    container.querySelectorAll('[data-cred-usage]').forEach((b) =>
      b.addEventListener('click', () => AD.showCredentialUsage(Number(b.dataset.credUsage))));
  };

  AD.showCredentialUsage = async function (credentialId) {
    try {
      const info = await AD.api.get(`/api/credentials/${credentialId}`);
      const c = info.credential || {};
      const tasks = c.tasks || [];
      const hosts = c.hosts || [];
      AD.Modal.open({
        title: `凭据「${c.name || credentialId}」引用详情`,
        size: 'narrow',
        body: `
          <div class="section-title">关联任务（${tasks.length}）</div>
          ${tasks.length ? `<ul class="release-list">${tasks.map((t) => `
            <li><span class="bold" style="flex:1">${e(t.name)}</span>
              <button type="button" class="sm" data-cu-task="${t.id}">编辑</button></li>`).join('')}</ul>`
            : '<p class="faint">暂无任务引用</p>'}
          <div class="section-title">关联主机（${hosts.length}）</div>
          ${hosts.length ? `<ul class="release-list">${hosts.map((h) => `
            <li><span class="bold" style="flex:1">${e(h.name)} <span class="faint mono">${e(h.address)}</span></span>
              <button type="button" class="sm" data-cu-host="${h.id}">编辑</button></li>`).join('')}</ul>`
            : '<p class="faint">暂无主机引用</p>'}
        `,
        footer: '<button type="button" data-close>关闭</button>',
        onMount(node) {
          node.querySelectorAll('[data-cu-task]').forEach((btn) => {
            btn.addEventListener('click', () => { AD.Modal.close(); AD.openTaskForm(Number(btn.dataset.cuTask)); });
          });
          node.querySelectorAll('[data-cu-host]').forEach((btn) => {
            btn.addEventListener('click', () => { AD.Modal.close(); AD.openHostForm(Number(btn.dataset.cuHost)); });
          });
        },
      });
    } catch (err) {
      AD.toastError(err.message);
    }
  };

  function testBadge(at, ok, error, labels) {
    const text = labels || { ok: '可用', fail: '不可用', none: '未测试' };
    if (!at) return `<span class="faint">${e(text.none)}</span>`;
    const badge = ok
      ? `<span class="badge on">${e(text.ok)}</span>`
      : `<span class="badge failed">${e(text.fail)}</span>`;
    const title = error ? ` title="${a(error)}"` : '';
    return badge + `<div class="faint"${title}>${e(AD.formatRelative(at))}</div>`;
  }

  const REPO_TEST_LABELS = { ok: '可用', fail: '不可用', none: '仓库未测' };
  const HOST_TEST_LABELS = { ok: '主机可登录', fail: '主机登录失败', none: '主机未测' };

  function credentialRow(item) {
    const isSsh = item.kind === 'ssh_key';
    const repoTest = testBadge(item.last_tested_at, item.last_test_ok,
      item.last_test_error, REPO_TEST_LABELS);
    const hostTest = isSsh
      ? `<div style="margin-top:4px">` +
        testBadge(item.last_host_test_at, item.last_host_test_ok,
          item.last_host_test_error, HOST_TEST_LABELS) +
        '</div>'
      : '';

    const identity = isSsh
      ? `<span class="mono" style="font-size:11px">${e(item.fingerprint || '（无指纹）')}</span>
         <div class="faint">用户 ${e(item.username || 'git')}</div>`
      : `<span class="mono">${e(item.username || '未指定')}</span>
         <div class="faint">令牌 ${item.secret_length || 0} 字符</div>`;

    const usages = [];
    if (item.used_by) usages.push(`<button type="button" class="badge neutral clickable-badge" data-cred-usage="${item.id}" title="查看引用详情">${item.used_by} 个任务</button>`);
    if (item.used_by_hosts) usages.push(`<button type="button" class="badge neutral clickable-badge" data-cred-usage="${item.id}" title="查看引用详情">${item.used_by_hosts} 台主机</button>`);
    const usage = usages.length ? usages.join(' ') : '<span class="faint">未使用</span>';

    return `<tr>
      <td data-label="名称">
        <div class="bold">${e(item.name)}</div>
        ${item.description ? `<div class="faint truncate" style="max-width:240px">${e(item.description)}</div>` : ''}
      </td>
      <td data-label="类型">
        <span class="badge neutral">${e(item.kind_label || item.kind)}</span>
        <div class="faint">${isSsh ? '仓库 + 主机' : '仅仓库'}</div>
      </td>
      <td data-label="账号/指纹">${identity}</td>
      <td data-label="可用性">${repoTest}${hostTest}</td>
      <td data-label="被引用">${usage}</td>
      <td data-label="操作">
        <div class="table-actions">
          ${isSsh ? `<button class="sm" data-cred-pubkey="${item.id}" title="复制公钥，用于仓库 Deploy Keys 或主机 authorized_keys">公钥</button>` : ''}
          <button class="sm" data-cred-test="${item.id}" data-cred-kind="${e(item.kind)}">测试</button>
          <button class="sm" data-cred-edit="${item.id}">编辑</button>
          <button class="sm danger" data-cred-delete="${item.id}">删除</button>
        </div>
      </td>
    </tr>`;
  }

  function credentialTestTarget(kind, data) {
    return new Promise((resolve) => {
      let settled = false;
      let backdrop;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (backdrop) AD.Modal.remove(backdrop);
        resolve(value);
      };
      const isSsh = kind === 'ssh_key';
      const boundHosts = data.hosts || [];
      const hostOptions = boundHosts.map((h, index) =>
        `<option value="${index}"${index === 0 ? ' selected' : ''}>${e(h.name)}（${e(h.address)}）</option>`).join('');
      backdrop = AD.Modal.open({
        title: '测试凭据：' + (data.name || ''),
        size: 'medium',
        stack: true,
        body: `
          ${isSsh ? `
          <div class="field">
            <label for="ct-mode">测试目标</label>
            <select id="ct-mode">
              <option value="repo">仓库访问（Deploy Key）</option>
              <option value="host"${boundHosts.length ? ' selected' : ''}>主机登录（authorized_keys）</option>
            </select>
            <div class="hint">两者互不影响：主机登录失败不代表仓库不能用，反之亦然。</div>
          </div>` : ''}
          <div id="ct-repo">
            <div class="field">
              <label for="ct-repo_url">仓库地址<span class="req">*</span></label>
              <input type="text" id="ct-repo_url" placeholder="https://github.com/owner/repo.git 或 git@github.com:owner/repo.git">
              <div class="hint">同一个令牌对不同仓库的权限可能不同，请用真实地址测试。测试不会修改任何仓库内容。</div>
            </div>
          </div>
          ${isSsh ? `<div id="ct-host" class="hidden">
            ${boundHosts.length ? `<div class="field">
              <label for="ct-host-pick">已绑定的主机</label>
              <select id="ct-host-pick">${hostOptions}</select>
              <div class="hint">选中后会自动填入下方地址，也可以手动改成别的主机。</div>
            </div>` : ''}
            <div class="form-grid cols-2">
              <div class="field">
                <label for="ct-address">主机地址<span class="req">*</span></label>
                <input type="text" id="ct-address" placeholder="10.0.0.5 或 web1.example.com">
              </div>
              <div class="field">
                <label for="ct-port">SSH 端口</label>
                <input type="number" id="ct-port" min="1" max="65535" value="22">
              </div>
            </div>
            <div class="field">
              <label for="ct-username">SSH 用户名<span class="req">*</span></label>
              <input type="text" id="ct-username" placeholder="deploy">
              <div class="hint">必须是目标机上已存在、且 authorized_keys 里加了本凭据公钥的账号。</div>
            </div>
          </div>` : ''}
          <div id="ct-error" class="alert error hidden" role="alert"></div>
        `,
        footer: '<button type="button" data-close>取消</button><button type="button" class="primary" id="ct-run">开始测试</button>',
        onMount(node) {
          const modeSelect = node.querySelector('#ct-mode');
          const applyMode = () => {
            const mode = modeSelect ? modeSelect.value : 'repo';
            node.querySelector('#ct-repo')?.classList.toggle('hidden', mode !== 'repo');
            node.querySelector('#ct-host')?.classList.toggle('hidden', mode !== 'host');
          };
          modeSelect?.addEventListener('change', applyMode);
          applyMode();

          const pick = node.querySelector('#ct-host-pick');
          const fillFromHost = () => {
            const host = boundHosts[Number(pick ? pick.value : 0)];
            if (!host) return;
            node.querySelector('#ct-address').value = host.address || '';
            node.querySelector('#ct-port').value = String(host.port || 22);
            node.querySelector('#ct-username').value = host.username || '';
          };
          pick?.addEventListener('change', fillFromHost);
          fillFromHost();

          node.querySelector('[data-close]')?.addEventListener('click', () => finish(null));
          node.querySelector('#ct-run')?.addEventListener('click', (event) => {
            const mode = modeSelect ? modeSelect.value : 'repo';
            const showError = (message) => {
              const box = node.querySelector('#ct-error');
              box.textContent = message;
              box.classList.remove('hidden');
            };
            if (mode === 'repo') {
              const repoUrl = node.querySelector('#ct-repo_url').value.trim();
              if (!repoUrl) return showError('请填写仓库地址');
              finish({ mode: 'repo', repo_url: repoUrl, button: event.currentTarget });
              return;
            }
            const address = node.querySelector('#ct-address').value.trim();
            const username = node.querySelector('#ct-username').value.trim();
            if (!address) return showError('请填写主机地址');
            if (!username) return showError('请填写 SSH 用户名');
            finish({
              mode: 'host', address,
              port: Number(node.querySelector('#ct-port').value || 22),
              username, button: event.currentTarget,
            });
          });
        },
      });
      const observer = new MutationObserver(() => {
        if (!backdrop.isConnected) { finish(null); observer.disconnect(); }
      });
      observer.observe(document.getElementById('modal-root'), { childList: true });
    });
  }

  AD.testCredential = async function (credentialId, kind, triggerBtn) {
    let data = { name: '' };
    try {
      const info = await AD.api.get(`/api/credentials/${credentialId}`);
      data = { ...(info.credential || {}), name: (info.credential || {}).name || '' };
    } catch (err) { /* ignore */ }

    const target = await credentialTestTarget(kind || data.kind || 'https_token', data);
    if (!target) return;
    AD.setBusy(triggerBtn, true, '测试中…');
    const progress = AD.toast('正在测试，请稍候…', 'info', 40000);
    try {
      const result = target.mode === 'host'
        ? await AD.api.post(`/api/credentials/${credentialId}/test-host`, {
            address: target.address, port: target.port, username: target.username,
          })
        : await AD.api.post(`/api/credentials/${credentialId}/test`, { repo_url: target.repo_url });
      if (result.ok) {
        AD.toastSuccess(target.mode === 'host'
          ? `主机登录成功：${result.target || target.address}`
          : result.message);
      } else {
        AD.toastError((target.mode === 'host' ? '主机登录失败：' : '仓库测试失败：') + result.message);
      }
      AD.render('credentials');
    } catch (err) {
      AD.toastError(err.message);
      AD.setBusy(triggerBtn, false);
    } finally {
      progress.dismiss();
    }
  };

  AD.deleteCredential = async function (credentialId) {
    let detail = '该操作不可撤销。';
    let force = false;
    try {
      const info = await AD.api.get(`/api/credentials/${credentialId}`);
      const used = info.credential.used_by || 0;
      const usedHosts = info.credential.used_by_hosts || 0;
      const parts = [];
      if (used > 0) {
        const names = (info.credential.tasks || []).map((t) => t.name).join('、');
        parts.push(`${used} 个任务（${names}）将回退使用任务内配置的令牌，可能导致部署失败`);
      }
      if (usedHosts > 0) {
        const hostNames = (info.credential.hosts || [])
          .map((h) => `${h.name}（${h.address}）`).join('、');
        parts.push(`${usedHosts} 台主机（${hostNames}）将无法登录，指向它们的部署会失败`);
      }
      if (parts.length) {
        detail = `删除后：${parts.join('；')}。`;
        force = true;
      }
    } catch (err) { /* ignore */ }

    const confirmed = await AD.confirm({
      title: '删除凭据',
      message: '确定要删除该凭据吗？',
      detail,
      confirmText: force ? '仍然删除' : '删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await AD.api.del(`/api/credentials/${credentialId}${force ? '?force=true' : ''}`);
      AD.toastSuccess('凭据已删除');
      AD.render('credentials');
    } catch (err) { AD.toastError(err.message); }
  };

  AD.openCredentialForm = async function (credentialId, options) {
    const formOptions = options || {};
    let item = null;
    if (credentialId) {
      const data = await AD.api.get(`/api/credentials/${credentialId}`);
      item = data.credential;
    }
    const kinds = await AD.api.get('/api/credentials/kinds');
    let tokenGuide = null;
    try {
      tokenGuide = (await AD.api.get('/api/credentials/guide')).kinds
        .find((k) => k.kind === 'https_token') || null;
    } catch (err) { /* ignore */ }
    const t = item || {};
    const isEdit = Boolean(credentialId);

    const body = `
      <div id="cred-error" class="alert error hidden" role="alert"></div>
      <div class="field">
        <label for="c-name">名称<span class="req">*</span></label>
        <input type="text" id="c-name" value="${a(t.name || '')}" placeholder="例如：GitHub 只读令牌">
        <div class="hint">用于在任务里辨认，建议写清用途与范围</div>
      </div>
      <div class="field">
        <label for="c-kind">类型<span class="req">*</span></label>
        <select id="c-kind"${isEdit ? ' disabled' : ''}>
          ${kinds.kinds.map((k) => `<option value="${a(k.value)}"${(t.kind || formOptions.defaultKind || 'https_token') === k.value ? ' selected' : ''}>${e(k.label)}</option>`).join('')}
        </select>
        <div class="hint" id="c-kind-hint"></div>
        ${isEdit ? '<div class="hint">类型不可修改；如需更换请新建凭据</div>' : ''}
      </div>
      <div class="field" id="c-username-wrap">
        <label for="c-username">用户名</label>
        <input type="text" id="c-username" value="${a(t.username || '')}">
        <div class="hint" id="c-username-hint"></div>
      </div>
      <div class="field">
        <label for="c-secret" id="c-secret-label">密钥<span class="req">*</span></label>
        <div class="row hidden" id="c-generate-row" style="margin-bottom:8px">
          <button type="button" class="sm" id="c-generate">自动生成密钥对</button>
          <select id="c-key-type" class="sm" style="width:auto" aria-label="密钥算法">
            <option value="ed25519">ED25519（推荐）</option>
            <option value="rsa">RSA 4096（兼容旧环境）</option>
          </select>
          <span class="faint" id="c-generate-hint">不必手工运行 ssh-keygen</span>
        </div>
        <textarea id="c-secret" rows="5" placeholder=""></textarea>
        <div class="hint" id="c-secret-hint"></div>
        <div id="c-token-help" class="hidden" style="margin-top:8px">
          <details>
            <summary class="hint" style="cursor:pointer">没有令牌？点开查看如何生成（GitHub）</summary>
            <ol class="cred-steps" style="margin-top:8px" id="c-token-steps"></ol>
            <div class="hint" id="c-token-notes" style="margin-top:8px"></div>
          </details>
        </div>
      </div>
      <div class="field hidden" id="c-pubkey-wrap">
        <div id="c-pubkey-body"></div>
      </div>
      <div class="field hidden" id="c-passphrase-wrap">
        <label for="c-passphrase">私钥口令</label>
        <input type="password" id="c-passphrase" autocomplete="new-password"
               placeholder="${isEdit ? (t.has_passphrase ? '已设置口令，留空表示不修改' : '未设置口令，可选') : '免口令密钥请留空'}">
        <div class="hint">
          私钥没有口令时留空。仓库拉取支持带口令的私钥；
          <strong>登录远程主机不支持口令</strong>（容器内无法交互输入），用于主机请使用免口令密钥。
        </div>
      </div>
      <div class="field">
        <label for="c-description">备注</label>
        <input type="text" id="c-description" value="${a(t.description || '')}" placeholder="可选">
      </div>
    `;

    let credDirty = false;
    const backdrop = AD.Modal.open({
      title: isEdit ? '编辑凭据：' + t.name : '新建凭据',
      size: 'medium',
      body,
      stack: Boolean(formOptions.stack),
      footer: '<button type="button" data-close>取消</button>'
        + `<button type="button" class="primary" id="cred-save">${isEdit ? '保存' : '创建'}</button>`,
      beforeClose: async () => {
        if (!credDirty) return true;
        return await AD.confirm({
          title: '放弃未保存的凭据？',
          message: '表单中还有未保存的内容（如果刚刚自动生成了密钥对，直接关闭会丢失私钥）。',
          confirmText: '放弃并关闭',
          cancelText: '继续编辑',
          danger: true,
        });
      },
    });
    backdrop.addEventListener('input', () => { credDirty = true; }, true);
    backdrop.addEventListener('change', () => { credDirty = true; }, true);

    const kindSelect = backdrop.querySelector('#c-kind');
    const applyKind = () => {
      const kind = kindSelect.value;
      const meta = kinds.kinds.find((k) => k.value === kind) || {};
      const usages = (meta.usages || []).join('；');
      backdrop.querySelector('#c-kind-hint').textContent =
        (meta.hint || '') + (usages ? `（可用于：${usages}）` : '');
      const secretLabel = backdrop.querySelector('#c-secret-label');
      const secretInput = backdrop.querySelector('#c-secret');
      secretLabel.innerHTML = e(meta.secret_label || '密钥') + '<span class="req">*</span>';
      secretInput.placeholder = meta.secret_placeholder || '';
      secretInput.rows = kind === 'ssh_key' ? 6 : 2;
      backdrop.querySelector('#c-username-hint').textContent = kind === 'ssh_key'
        ? '仅用于 git 连接：SSH 地址通常用 git，留空默认 git。登录主机的账号请在「主机」页按主机填写'
        : 'GitHub 使用 x-access-token；留空则使用默认值';
      const tokenHelp = backdrop.querySelector('#c-token-help');
      tokenHelp.classList.toggle('hidden', kind !== 'https_token' || !tokenGuide);
      if (kind === 'https_token' && tokenGuide) {
        backdrop.querySelector('#c-token-steps').innerHTML =
          tokenGuide.steps.map((s) => `<li>${e(s)}</li>`).join('');
        backdrop.querySelector('#c-token-notes').innerHTML =
          tokenGuide.notes.map((n) => `<div>· ${e(n)}</div>`).join('');
      }
      backdrop.querySelector('#c-username-wrap').classList.toggle('hidden', false);
      backdrop.querySelector('#c-passphrase-wrap').classList.toggle('hidden', kind !== 'ssh_key');
      backdrop.querySelector('#c-generate-row').classList.toggle('hidden', kind !== 'ssh_key' || isEdit);
      if (kind !== 'ssh_key') backdrop.querySelector('#c-pubkey-wrap').classList.add('hidden');
      if (isEdit) {
        secretInput.placeholder = t.has_secret ? '已保存，留空表示不修改' : '';
        secretInput.required = false;
      }
    };
    kindSelect.addEventListener('change', applyKind);
    applyKind();

    backdrop.querySelector('#c-generate')?.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      AD.setBusy(button, true, '生成中…');
      try {
        const result = await AD.api.post('/api/credentials/generate-keypair', {
          key_type: backdrop.querySelector('#c-key-type').value,
          comment: backdrop.querySelector('#c-name').value.trim() || 'autodeploy',
        });
        backdrop.querySelector('#c-secret').value = result.private_key;
        credDirty = true;
        const wrap = backdrop.querySelector('#c-pubkey-wrap');
        wrap.classList.remove('hidden');
        backdrop.querySelector('#c-pubkey-body').innerHTML =
          '<div class="alert warning" style="margin-bottom:10px"><strong>注意：</strong>请复制公钥后，务必点击弹窗底部的「创建」按钮保存私钥，直接关闭窗口将丢失本次生成的密钥。</div>'
          + publicKeyPanel(result.public_key, result.fingerprint, {
            intro: '密钥已生成，私钥已填入下方输入框（保存后不再回传）。'
                 + '接下来按用途把公钥登记到对应位置——拉取私有仓库加到仓库的 Deploy Keys，'
                 + '部署到远程主机加到目标机的 authorized_keys：',
          });
        bindPublicKeyPanel(backdrop, result.public_key);
        backdrop.querySelector('#c-username').value =
          backdrop.querySelector('#c-username').value.trim() || 'git';
        backdrop.querySelector('#c-generate-hint').textContent = '已生成，可直接保存';
        AD.toastSuccess('密钥已生成，请复制公钥到仓库 Deploy Keys 或目标机 authorized_keys');
      } catch (err) {
        credError(backdrop, err.message);
      }
      AD.setBusy(button, false);
    });

    backdrop.querySelector('#cred-save').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      const payload = {
        name: backdrop.querySelector('#c-name').value.trim(),
        username: backdrop.querySelector('#c-username').value.trim(),
        description: backdrop.querySelector('#c-description').value.trim(),
      };
      if (!isEdit) payload.kind = kindSelect.value;
      const secret = backdrop.querySelector('#c-secret').value;
      if (secret) payload.secret = secret;
      const passphrase = backdrop.querySelector('#c-passphrase')?.value || '';
      if (passphrase) payload.passphrase = passphrase;

      if (!payload.name) { credError(backdrop, '请填写凭据名称'); return; }
      if (!isEdit && !secret) { credError(backdrop, '请填写密钥内容'); return; }

      AD.setBusy(button, true, '保存中…');
      try {
        let result;
        if (isEdit) result = await AD.api.put(`/api/credentials/${credentialId}`, payload);
        else result = await AD.api.post('/api/credentials', payload);
        credDirty = false;
        AD.toastSuccess(isEdit ? '凭据已保存' : '凭据已创建');
        AD.Modal.close();
        if (formOptions.onSaved) await formOptions.onSaved(result.credential);
        else AD.render('credentials');
      } catch (err) {
        credError(backdrop, err.message);
        AD.setBusy(button, false);
      }
    });
  };

  function publicKeyPanel(publicKey, fingerprint, options) {
    const opts = options || {};
    const showHost = opts.showHostSteps !== false;
    const hostTarget = opts.hostTarget || '部署账号';
    return `
      <div class="alert info">
        ${opts.intro || '这行公钥要登记到使用它的地方：拉取私有仓库加到仓库的 Deploy Keys，'
          + '登录远程主机加到目标机的 authorized_keys。私钥始终只保存在服务端。'}
      </div>
      <div class="field">
        <label for="pk-value">公钥（复制这一整行）</label>
        <textarea id="pk-value" rows="3" readonly class="mono">${e(publicKey)}</textarea>
        <div class="row" style="margin-top:8px">
          <button type="button" class="primary sm" id="pk-copy">复制公钥</button>
          <span class="faint" id="pk-copied"></span>
        </div>
      </div>
      ${fingerprint ? `<div class="field">
        <label>指纹</label>
        <div class="mono">${e(fingerprint)}</div>
        <div class="hint">指纹只是用来核对：与 GitHub / 目标机 <span class="code-inline">ssh-keygen -lf</span> 的结果一致，即表示是同一把钥匙。</div>
      </div>` : ''}
      <div class="section-title">用途一：拉取私有仓库</div>
      <ol class="cred-steps">
        <li>打开仓库的 <span class="code-inline">Settings → Deploy Keys → Add deploy key</span></li>
        <li>把公钥粘贴到 <span class="code-inline">Key</span> 输入框。</li>
        <li><strong>不要勾选</strong> <span class="code-inline">Allow write access</span>——部署只需要读取权限。</li>
        <li>保存后在凭据行点「测试」→ 选「仓库访问」验证能否连上。</li>
      </ol>
      ${showHost ? `
      <div class="section-title">用途二：登录远程主机</div>
      <ol class="cred-steps">
        <li>把公钥追加到${e(hostTarget)}的 <span class="code-inline">~/.ssh/authorized_keys</span>：
          可先保存为本地文件再执行 <span class="code-inline">ssh-copy-id -i 公钥文件 ${e(opts.copyIdTarget || 'deploy@目标地址')}</span>，
          或直接登录目标机把这一整行粘贴进 <span class="code-inline">~/.ssh/authorized_keys</span>。</li>
        <li>确认目标机 <span class="code-inline">/etc/ssh/sshd_config</span> 中 <span class="code-inline">PubkeyAuthentication yes</span>，改过则 reload sshd。</li>
        <li>到「主机」页添加主机并绑定本凭据，或直接在凭据行点「测试」→ 选「主机登录」先验证。</li>
      </ol>
      <div class="hint">两种用途互不影响：只加了 Deploy Keys 就只测仓库；只加了 authorized_keys 就只测主机登录。</div>` : ''}
    `;
  }

  function bindPublicKeyPanel(backdrop, publicKey) {
    backdrop.querySelector('#pk-copy')?.addEventListener('click', async () => {
      await AD.copyToClipboard(publicKey);
      const note = backdrop.querySelector('#pk-copied');
      if (note) note.textContent = '已复制，粘到仓库 Deploy Keys 或目标机 authorized_keys 即可';
    });
  }

  AD.showCredentialPublicKey = async function (credentialId) {
    let data;
    try {
      data = await AD.api.get(`/api/credentials/${credentialId}/public-key`);
    } catch (err) { AD.toastError(err.message); return; }
    const backdrop = AD.Modal.open({
      title: 'SSH 公钥',
      size: 'medium',
      body: '<div id="pk-body">' + publicKeyPanel(data.public_key, data.fingerprint, {
        intro: '这是该凭据对应的公钥。服务器已重装、GitHub 上的 Deploy Key 被删除、'
             + '或目标机 authorized_keys 丢失时，都可以重新复制这行公钥添加回去，无需更换凭据。',
      }) + '</div>',
      footer: '<button type="button" data-close>关闭</button>',
    });
    bindPublicKeyPanel(backdrop, data.public_key);
  };

  AD.openCredentialGuide = async function () {
    let guide;
    try { guide = await AD.api.get('/api/credentials/guide'); }
    catch (err) { AD.toastError(err.message); return; }

    const section = (item) => `
      <div class="cred-guide-block">
        <h3>${e(item.label)}<span class="badge neutral" style="margin-left:8px">${e(item.best_for)}</span></h3>
        ${item.usages && item.usages.length ? `<div class="hint" style="margin-bottom:10px">
          <div><strong>可用于：</strong>${item.usages.map((u) => e(u)).join('；')}</div>
        </div>` : ''}
        <div class="field">
          <label>在 GitHub 上操作</label>
          <div><a class="code-inline" href="${a(item.create_url)}" target="_blank" rel="noopener noreferrer">${e(item.create_url)}</a></div>
          <div class="hint">在新标签页打开。${item.create_url.includes('REPO_OWNER')
            ? '把链接里的 REPO_OWNER/REPO_NAME 换成你自己的仓库路径。' : ''}</div>
        </div>
        <div class="section-title" style="margin-top:4px">用于拉取私有仓库</div>
        <ol class="cred-steps">${item.steps.map((s) => `<li>${e(s)}</li>`).join('')}</ol>
        ${item.host_steps && item.host_steps.length ? `
          <div class="section-title" style="margin-top:14px">用于登录远程主机（不碰仓库也能这样用）</div>
          <ol class="cred-steps">${item.host_steps.map((s) => `<li>${e(s)}</li>`).join('')}</ol>
        ` : ''}
        <div class="hint" style="margin-top:8px">
          ${item.notes.map((n) => `<div>· ${e(n)}</div>`).join('')}
        </div>
      </div>`;

    return AD.Modal.open({
      title: '如何获取与登记凭据',
      size: 'wide',
      body: `<div class="alert info">${e(guide.intro)}</div>
             ${guide.kinds.map(section).join('<div class="divider"></div>')}`,
      footer: '<button type="button" data-close>知道了</button>',
    });
  };

  function credError(backdrop, message) {
    const box = backdrop.querySelector('#cred-error');
    box.textContent = message;
    box.classList.remove('hidden');
  }
})(window.AD);
