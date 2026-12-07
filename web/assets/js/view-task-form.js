/* AutoDeploy — Task create / edit tabbed modal form. */

window.AD = window.AD || {};

(function (AD) {
  'use strict';

  const e = AD.escapeHtml;
  const a = AD.attr;
  const switchRow = AD.switchRow;
  const STAGE_LABELS = AD.STAGE_LABELS;
  const methodLabel = AD.methodLabel;
  const METHOD_FIELD_IDS = AD.METHOD_FIELD_IDS;
  const METHOD_FIELD_ALL = AD.METHOD_FIELD_ALL;
  const METHOD_REQUIRED = AD.METHOD_REQUIRED;
  const REPO_FREE_METHODS = AD.REPO_FREE_METHODS;
  const METHOD_DESCRIPTIONS = AD.METHOD_DESCRIPTIONS;

  AD.openTaskForm = async function (taskId, formOpts) {
    const openOpts = formOpts || {};
    let task = null;
    if (taskId) {
      const data = await AD.api.get(`/api/tasks/${taskId}`);
      task = data.task;
    }
    if (!AD.state.defaults) {
      try { AD.state.defaults = await AD.api.get('/api/settings/defaults'); }
      catch (err) {
        AD.state.defaults = {
          repo_branch: 'main', timeout_seconds: 1800, keep_releases: 5,
          schedule_defaults: { interval: '1h', cron: '0 * * * *' },
        };
      }
    }
    try {
      AD.state.credentials = (await AD.api.get('/api/credentials')).credentials || [];
      AD.state.credentialsError = false;
    } catch (err) {
      AD.state.credentials = AD.state.credentials || [];
      AD.state.credentialsError = true;
    }
    let hostList = [];
    let hostsError = false;
    try {
      hostList = (await AD.api.get('/api/hosts')).hosts || [];
    } catch (err) {
      hostList = [];
      hostsError = true;
    }
    const defaults = AD.state.defaults;
    const t = task || {};
    const isEdit = Boolean(taskId);
    const scheduleDefaults = defaults.schedule_defaults || {};
    const boundCredentialId = t.credential_id != null ? String(t.credential_id) : '';
    const boundInList = (AD.state.credentials || []).some((c) => String(c.id) === boundCredentialId);
    const initialAuth = boundCredentialId ? 'credential' : (t.has_token ? 'token' : 'none');
    const initialMethod = t.deploy_method || 'script';
    const boundHostId = t.host_id != null ? String(t.host_id) : '';
    const hostOptions = hostList.map((h) => {
      const target = h.host_target || h.target || '';
      return `<option value="${h.id}"${boundHostId === String(h.id) ? ' selected' : ''}>`
        + `${e(h.name)}${target ? `（${e(target)}）` : ''}</option>`;
    }).join('');
    const hostPlaceholder = boundHostId && !hostList.some((h) => String(h.id) === boundHostId)
      ? `<option value="${a(boundHostId)}" selected>（主机 #${a(boundHostId)}）当前绑定的主机已不存在</option>`
      : '';
    const hostHint = hostsError
      ? '主机列表加载失败；已保留当前绑定，可稍后重试。'
      : (hostList.length
        ? '选择主机后，代码拉取仍在控制机完成，构建与部署在目标主机执行（目标机需装 rsync 与构建工具）。'
        : '还没有配置远程主机；任务将在本机执行。可到「主机」页添加。');

    const credentialOptions = (AD.state.credentials || []).map((c) =>
      `<option value="${c.id}"${boundCredentialId === String(c.id) ? ' selected' : ''}>${e(c.name)}（${e(c.kind_label || c.kind)}）</option>`).join('');
    const boundPlaceholder = boundCredentialId && !boundInList
      ? `<option value="${a(boundCredentialId)}" selected>（ID ${a(boundCredentialId)}）当前绑定的凭据</option>` : '';
    const credHint = AD.state.credentialsError
      ? '凭据列表加载失败：已保留当前绑定，可稍后重试或直接新建。'
      : (credentialOptions ? '凭据集中保存、可跨任务复用；可在此新建或测试仓库访问。' : '还没有凭据，点击「新建凭据」即可在此创建。');

    const body = `
      <div id="form-error" class="alert error hidden" role="alert"></div>

      <div class="form-tabs">
        <nav class="form-tab-nav" role="tablist" aria-label="任务配置分类">
          ${[
            ['basic', '基础'],
            ['source', '代码源'],
            ['build', '构建与发布'],
            ['schedule', '定时触发'],
            ['webhook', 'Webhook'],
            ['advanced', '高级'],
            ['summary', '摘要'],
          ].map(([key, label], index) => `
            <button type="button" class="form-tab-btn${index === 0 ? ' active' : ''}"
                    role="tab" data-form-tab="${key}" id="tab-btn-${key}"
                    aria-controls="tab-panel-${key}" aria-selected="${index === 0}"
                    tabindex="${index === 0 ? '0' : '-1'}">
              <span class="tab-dot" aria-hidden="true"></span>
              <span>${label}</span>
            </button>`).join('')}
        </nav>

        <div class="form-tab-panels">
          <section class="form-tab-panel" role="tabpanel" id="tab-panel-basic" data-form-panel="basic" aria-labelledby="tab-btn-basic">
            ${switchRow('f-enabled', (t.enabled === undefined ? true : t.enabled), '启用任务',
              '任务总开关：关闭后定时与 Webhook 都不会触发，手动运行不受影响')}

            <div class="section-title">任务标识</div>
            <div class="form-grid cols-2">
              <div class="field">
                <label for="f-name">任务名（唯一标识）<span class="req">*</span></label>
                <input type="text" id="f-name" value="${a(t.name || '')}" placeholder="例如：blog_frontend" aria-describedby="task-name-hint" spellcheck="false">
                <div id="task-name-hint" class="hint">全局唯一，不区分大小写；仅允许 1–80 个英文字母或下划线，不允许中文、数字、空格和连字符。任务名用于工作目录名称，中文说明请填写备注。${isEdit && !/^[A-Za-z_]{1,80}$/.test(t.name || '') ? ' 当前是旧版名称，可原样保留；修改名称时必须符合新规则。' : ''}</div>
              </div>
              <div class="field">
                <label for="f-description">备注</label>
                <input type="text" id="f-description" value="${a(t.description || '')}" placeholder="可选">
              </div>
            </div>

            <div class="section-title">部署方式</div>
            <div class="form-grid cols-2">
              <div class="field span-2">
                <label for="f-deploy_method" class="hidden">部署方式</label>
                <select id="f-deploy_method">
                  ${STAGE_LABELS.map(([val, label, hint]) =>
                    `<option value="${a(val)}"${initialMethod === val ? ' selected' : ''}>${e(label)} — ${e(hint)}</option>`).join('')}
                </select>
                <div class="hint" id="method-desc"></div>
              </div>
            </div>

            <div class="section-title">目标主机</div>
            <div class="form-grid cols-2">
              <div class="field span-2">
                <label for="f-host_id" class="hidden">目标主机</label>
                <select id="f-host_id">
                  <option value=""${t.host_id ? '' : ' selected'}>本机（控制机）</option>
                  ${hostPlaceholder}
                  ${hostOptions}
                </select>
                <div class="hint" id="host-desc">${hostHint}</div>
              </div>
            </div>
          </section>

          <section class="form-tab-panel hidden" role="tabpanel" id="tab-panel-source" data-form-panel="source" aria-labelledby="tab-btn-source">
            <div class="section-title">仓库</div>
            <div class="form-grid cols-2">
              <div class="field span-2">
                <label for="f-repo_url">仓库地址<span class="req">*</span></label>
                <input type="text" id="f-repo_url" value="${a(t.repo_url || '')}"
                       placeholder="https://github.com/owner/repo.git">
                <div class="hint">支持 https / ssh / git 协议；公开仓库选择「无需认证」即可</div>
              </div>
              <div class="field">
                <label for="f-repo_branch">分支<span class="req">*</span></label>
                <input type="text" id="f-repo_branch" value="${a(t.repo_branch || defaults.repo_branch || 'main')}">
              </div>
              <div class="field">
                <label for="f-repo_subdir">仓库子目录</label>
                <input type="text" id="f-repo_subdir" value="${a(t.repo_subdir || '')}" placeholder="例如 frontend/">
                <div class="hint">留空表示仓库根目录</div>
              </div>
            </div>

            <div class="section-title">认证</div>
            <div class="form-grid cols-2">
              <div class="field span-2">
                <div class="auth-options">
                  <label><input type="radio" name="f-auth_mode" value="none"${initialAuth === 'none' ? ' checked' : ''}>无需认证（公开仓库）</label>
                  <label><input type="radio" name="f-auth_mode" value="credential"${initialAuth === 'credential' ? ' checked' : ''}>使用集中凭据</label>
                  <label><input type="radio" name="f-auth_mode" value="token"${initialAuth === 'token' ? ' checked' : ''}>任务内令牌</label>
                </div>
              </div>
              <div class="field span-2${initialAuth === 'credential' ? '' : ' hidden'}" id="auth-credential-wrap">
                <label for="f-credential_id">凭据</label>
                <div style="display:flex;gap:8px;align-items:center">
                  <select id="f-credential_id" style="flex:1">
                    <option value="">不使用（公开仓库）</option>
                    ${boundPlaceholder}
                    ${credentialOptions}
                  </select>
                  <button type="button" class="sm" id="cred-create">新建凭据</button>
                  <button type="button" class="sm" id="cred-test">测试仓库访问</button>
                </div>
                <div class="hint">${credHint}</div>
              </div>
              <div class="field span-2${initialAuth === 'token' ? '' : ' hidden'}" id="auth-token-wrap">
                <label for="f-git_token">任务内访问令牌（可选）</label>
                <input type="password" id="f-git_token" autocomplete="new-password"
                       placeholder="${isEdit ? (t.has_token ? '已配置，留空表示不修改' : '未配置') : '私有仓库才需要'}">
                <div class="hint">仅该任务使用；以 GIT_ASKPASS 传递，不会写入命令行或日志</div>
                <div class="hint">GitHub 令牌在 Settings → Developer settings → Personal access tokens 生成，
                  勾选目标仓库并把 Contents 设为 Read-only 即可</div>
                ${isEdit && t.has_token ? `${switchRow('f-clear_token', false, '清除已保存的令牌',
                  '保存后该任务不再使用任务内令牌；如仍在用私有仓库请先切换到集中凭据')}` : ''}
              </div>
              <div class="field span-2 hidden" id="auth-protocol-hint"></div>
            </div>
          </section>

          <section class="form-tab-panel hidden" role="tabpanel" id="tab-panel-build" data-form-panel="build" aria-labelledby="tab-btn-build">
            <div data-repo-only>
              <div class="section-title">构建</div>
              <div class="form-grid cols-2">
                <div class="field span-2">
                  <label for="f-artifact_paths">打包路径</label>
                  <textarea id="f-artifact_paths" rows="3" placeholder="dist&#10;package.json">${e(t.artifact_paths || '')}</textarea>
                  <div class="hint">每行一条，支持通配符（如 <code class="code-inline">dist/**</code>）。决定哪些文件进入发布包；留空则打包整个仓库</div>
                </div>
                <div class="field span-2">
                  <label for="f-prepare_script">准备脚本</label>
                  <textarea id="f-prepare_script" rows="4" placeholder="# 构建命令，例如&#10;npm ci&#10;npm run build">${e(t.prepare_script || '')}</textarea>
                  <div class="hint">在源码目录执行，用于安装依赖与构建（对应 CI 的 build 阶段）</div>
                </div>
              </div>
            </div>

            <div class="section-title">发布</div>
            <div class="form-grid cols-2">
              <div class="field${initialMethod === 'artifact' ? ' hidden' : ''}" data-release-field>
                <label for="f-target_dir">目标目录</label>
                <input type="text" id="f-target_dir" value="${a(t.target_dir || '')}" placeholder="/var/www/myapp">
                <div class="hint">发布目录与 current 软链会放在这里；留空使用数据目录</div>
              </div>
              <div class="field${initialMethod === 'artifact' ? ' hidden' : ''}" data-release-field>
                <label for="f-keep_releases">保留版本数</label>
                <input type="number" id="f-keep_releases" min="0" max="1000" value="${a(t.keep_releases !== undefined ? t.keep_releases : 5)}">
                <div class="hint">超出后自动清理最旧的发布</div>
              </div>
              <div class="field span-2" data-method-field="script release systemd">
                <label for="f-deploy_script">部署脚本<span class="req req-deploy_script hidden">*</span></label>
                <textarea id="f-deploy_script" rows="4" placeholder="# 发布后动作，例如&#10;systemctl restart myapp">${e(t.deploy_script || '')}</textarea>
                <div class="hint">在发布完成后执行；使用「自定义脚本」方式时必填</div>
              </div>
              <div class="field" data-method-field="systemd">
                <label for="f-service_name">systemd 服务名<span class="req req-service_name hidden">*</span></label>
                <input type="text" id="f-service_name" value="${a(t.service_name || '')}" placeholder="myapp.service">
              </div>
              <div class="field" data-method-field="docker">
                <label for="f-docker_image">镜像名称<span class="req req-docker_image hidden">*</span></label>
                <input type="text" id="f-docker_image" value="${a(t.docker_image || '')}" placeholder="myapp:latest">
              </div>
              <div class="field span-2" data-method-field="docker_compose">
                <label for="f-docker_compose_file">Compose 文件</label>
                <input type="text" id="f-docker_compose_file" value="${a(t.docker_compose_file || '')}" placeholder="docker-compose.yml">
              </div>
              <div class="field span-2" data-method-field="docker">
                <label for="f-docker_command">容器启动命令</label>
                <textarea id="f-docker_command" rows="3" placeholder="docker rm -f myapp || true&#10;docker run -d --name myapp -p 8080:80 myapp:latest">${e(t.docker_command || '')}</textarea>
              </div>
              <div class="field span-2" data-method-field="rsync">
                <label for="f-rsync_target">rsync 目标<span class="req req-rsync_target hidden">*</span></label>
                <input type="text" id="f-rsync_target" value="${a(t.rsync_target || '')}" placeholder="user@host:/var/www/myapp/">
              </div>
              <div class="field" data-method-field="rsync">
                <label for="f-rsync_options">rsync 参数</label>
                <input type="text" id="f-rsync_options" value="${a(t.rsync_options || '-az --delete')}">
              </div>
              <div class="field span-2" data-method-field="compose_inline">
                <label for="f-compose_content">Compose 内容<span class="req req-compose_content hidden">*</span></label>
                <textarea id="f-compose_content" rows="14" spellcheck="false"
                          placeholder="# docker-compose.yml&#10;services:&#10;  app:&#10;    image: ghcr.io/owner/app:latest&#10;    pull_policy: always&#10;    ports:&#10;      - &quot;8080:80&quot;&#10;    volumes:&#10;      - ./data:/data">${e(t.compose_content || '')}</textarea>
                <div class="hint">直接粘贴 compose 文件正文，保存后每次部署按它启动服务，不拉取仓库。相对路径（如 <code class="code-inline">./data</code>）以固定的 <code class="code-inline">compose-inline/</code> 目录为基准，跨版本不变。镜像是 latest 时建议写 <code class="code-inline">pull_policy: always</code>，否则本地已有同名 tag 会复用旧镜像。</div>
              </div>
            </div>

            <div data-repo-only>
              <div class="section-title">回滚</div>
              <div class="form-grid cols-2">
                <div class="field span-2">
                  <label for="f-rollback_script">回滚脚本</label>
                  <textarea id="f-rollback_script" rows="3" placeholder="# 可选，回滚时执行">${e(t.rollback_script || '')}</textarea>
                  <div class="hint" id="rollback-hint">回滚时在目标发布目录执行</div>
                </div>
              </div>
            </div>
          </section>

          <section class="form-tab-panel hidden" role="tabpanel" id="tab-panel-schedule" data-form-panel="schedule" aria-labelledby="tab-btn-schedule">
            ${switchRow('f-schedule_enabled', (t.schedule_enabled === undefined ? true : t.schedule_enabled), '启用定时触发',
              '关闭后不按计划自动执行，仍可手动或通过 Webhook 触发；任务总开关关闭时本开关不生效')}

            <div id="schedule-detail-group">
              <div class="section-title">定时调度</div>
              <div class="form-grid cols-2">
                <div class="field">
                  <label for="f-schedule_type">调度类型</label>
                  <select id="f-schedule_type">
                    <option value="interval"${(t.schedule_type || 'interval') === 'interval' ? ' selected' : ''}>固定间隔</option>
                    <option value="cron"${t.schedule_type === 'cron' ? ' selected' : ''}>Cron 表达式</option>
                    <option value="manual"${t.schedule_type === 'manual' ? ' selected' : ''}>仅手动触发</option>
                  </select>
                </div>
                <div class="field">
                  <label for="f-schedule_expression">表达式</label>
                  <input type="text" id="f-schedule_expression"
                         value="${a(t.schedule_expression || scheduleDefaults.interval || '1h')}"
                         placeholder="1h 或 0 */6 * * *">
                  <div class="hint" id="schedule-hint">间隔格式：30s / 15m / 6h / 2d</div>
                </div>
                <div class="field span-2">
                  <div id="schedule-preview" class="faint" style="min-height:20px"></div>
                </div>
              </div>

              <div class="section-title">执行策略</div>
              <div data-method-field="artifact script release systemd docker docker_compose rsync">
              ${switchRow('f-skip_if_no_changes', (t.skip_if_no_changes === undefined ? true : t.skip_if_no_changes),
                '代码无变化时跳过部署', '提交哈希未变化时直接标记为「已跳过」，不执行构建与发布')}
              </div>
            </div>
            ${isEdit ? '' : switchRow('f-run_on_create', false,
              '创建后立即运行一次', '保存成功后马上排队执行，便于验证配置是否正确')}
          </section>

          <section class="form-tab-panel hidden" role="tabpanel" id="tab-panel-webhook" data-form-panel="webhook" aria-labelledby="tab-btn-webhook">
            ${switchRow('f-webhook_enabled', (t.webhook_enabled === undefined ? true : t.webhook_enabled), '启用 Webhook 触发',
              '关闭后外部 Webhook 调用会被拒绝，无法通过地址触发部署')}

            <div id="webhook-detail-group">
              <div class="section-title">触发地址</div>
              ${isEdit && t.webhook_url ? `
              <div class="form-grid cols-2">
                <div class="field span-2">
                  <label for="f-webhook_url">触发地址</label>
                  <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                    <input type="text" id="f-webhook_url" readonly value="${a(t.webhook_url)}" spellcheck="false" style="flex:1;min-width:200px">
                    <button type="button" class="ghost" id="webhook-copy">复制地址</button>
                    <button type="button" class="ghost" id="webhook-copy-curl">复制 curl</button>
                    <button type="button" class="ghost" id="webhook-reset">重新生成</button>
                  </div>
                  <div class="hint">向该地址发送 GET 或 POST 请求即触发一次部署（外部无需登录），适合 GitHub/Gitee 的 Webhook 或 <code class="code-inline">curl</code>。重新生成后旧地址立即失效。未启用 Webhook 触发或任务暂停期间该地址不可用，调用会被拒绝并记录在操作日志中。</div>
                </div>
              </div>` : `
              <div class="hint" style="margin:0 0 12px">任务创建后自动生成 Webhook 触发地址（向它发请求即触发部署），可在编辑页复制使用。</div>`}

              <div data-method-field="artifact script release systemd docker docker_compose rsync">
                <div class="section-title">执行策略</div>
                ${switchRow('f-webhook_skip_if_no_changes', (t.webhook_skip_if_no_changes === undefined ? true : t.webhook_skip_if_no_changes),
                  '代码无变化时跳过部署', 'Webhook 触发时提交哈希未变化直接标记为「已跳过」，不执行构建与发布；与定时触发中的同名开关分开生效')}
              </div>
            </div>

            <div class="section-title">结果通知</div>
            <div class="form-grid cols-2">
              <div class="field span-2">
                <label for="f-notify_webhook">结果通知 Webhook</label>
                <input type="text" id="f-notify_webhook" value="${a(t.notify_webhook || '')}" placeholder="https://...">
                <div class="hint">部署结束后把结果发送到该地址，留空使用全局设置；与上面的触发地址无关</div>
              </div>
            </div>
          </section>

          <section class="form-tab-panel hidden" role="tabpanel" id="tab-panel-advanced" data-form-panel="advanced" aria-labelledby="tab-btn-advanced">
            <div class="section-title">拉取与超时</div>
            <div class="form-grid cols-2">
              <div class="field">
                <label for="f-git_depth">拉取深度</label>
                <input type="number" id="f-git_depth" min="0" max="10000" value="${a(t.git_depth !== undefined ? t.git_depth : 1)}">
                <div class="hint">1 = 浅克隆（最快）；0 = 完整历史</div>
              </div>
              <div class="field">
                <label for="f-timeout_seconds">阶段超时（秒）</label>
                <input type="number" id="f-timeout_seconds" min="10" max="86400"
                       value="${a(t.timeout_seconds !== undefined ? t.timeout_seconds : (defaults.timeout_seconds || 1800))}">
                <div class="hint">单个执行命令/阶段的超时，不是整条流水线的总时限</div>
              </div>
            </div>

            <div class="section-title">环境变量</div>
            <div class="form-grid cols-2">
              <div class="field span-2">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                  <label for="f-env_vars" style="margin:0">环境变量 / .env 内容</label>
                  <div style="display:flex;gap:6px;align-items:center">
                    <input type="file" id="env-file-input" accept=".env,text/plain" class="hidden">
                    <button type="button" class="sm" id="env-import-btn">导入 .env 文件</button>
                  </div>
                </div>
                <textarea id="f-env_vars" rows="7" spellcheck="false" placeholder="# 支持直接粘贴 .env 文件全文（含 # 注释、export 前缀与引号）&#10;NODE_ENV=production&#10;API_BASE=https://api.example.com">${e(envToText(t.env_vars))}</textarea>
                <div class="hint">每行一条 <code class="code-inline">KEY=value</code>（可直接粘贴 <code class="code-inline">.env</code> 文件内容，自动忽略 <code class="code-inline">#</code> 注释与 <code class="code-inline">export </code> 前缀）。除导出到构建与部署脚本外，Docker Compose 部署时若目录缺少 <code class="code-inline">.env</code> 文件会自动按此生成（权限 0600，不打入构建产物包）。</div>
              </div>
            </div>
          </section>

          <section class="form-tab-panel hidden" role="tabpanel" id="tab-panel-summary" data-form-panel="summary" aria-labelledby="tab-btn-summary">
            <div class="section-title">配置摘要</div>
            <div id="config-summary" class="config-summary"></div>
            <div class="hint" style="margin-top:10px">
              摘要随输入实时更新，用于保存前确认「这个任务到底会做什么」。
              带橙色圆点的标签页表示该页有未保存的修改。
            </div>
          </section>
        </div>
      </div>
    `;

    const backdrop = AD.Modal.open({
      title: isEdit ? '编辑任务：' + t.name : '新建任务',
      size: 'wide',
      body,
      footerLeft: isEdit
        ? `<button type="button" class="danger${t.active_run ? ' is-disabled' : ''}" id="form-delete"${t.active_run ? ' aria-disabled="true" title="任务运行中，需先取消才能删除"' : ''}>删除任务</button>`
        : '<div class="left"></div>',
      footer: '<button type="button" data-close>关闭</button>'
        + `<button type="button" class="primary" id="form-save">${isEdit ? '保存修改' : '创建任务'}</button>`,
      beforeClose: async () => {
        if (!formDirty) return true;
        return await AD.confirm({
          title: '放弃未保存的修改？',
          message: '表单中还有未保存的修改，关闭后会丢失。',
          confirmText: '放弃修改',
          cancelText: '继续编辑',
          danger: true,
        });
      },
    });

    let formDirty = false;
    const markDirty = () => { formDirty = true; };
    backdrop.addEventListener('input', markDirty, true);
    backdrop.addEventListener('change', markDirty, true);

    const TAB_KEYS = ['basic', 'source', 'build', 'schedule', 'webhook', 'advanced', 'summary'];
    const tabButtons = Array.from(backdrop.querySelectorAll('[data-form-tab]'));
    const tabPanels = Array.from(backdrop.querySelectorAll('[data-form-panel]'));
    const panelOf = (key) => backdrop.querySelector(`[data-form-panel="${key}"]`);
    let activeTab = 'basic';

    const activateTab = (key, options) => {
      const target = TAB_KEYS.includes(key) ? key : 'basic';
      activeTab = target;
      tabButtons.forEach((button) => {
        const current = button.dataset.formTab === target;
        button.classList.toggle('active', current);
        button.setAttribute('aria-selected', String(current));
        button.tabIndex = current ? 0 : -1;
      });
      tabPanels.forEach((panel) => {
        panel.classList.toggle('hidden', panel.dataset.formPanel !== target);
      });
      const panels = backdrop.querySelector('.form-tab-panels');
      if (panels && !(options && options.keepScroll)) panels.scrollTop = 0;
      const node = panelOf(target);
      if (node && options && options.focus) {
        const first = node.querySelector('input:not([type="hidden"]), select, textarea');
        if (first && typeof first.focus === 'function') first.focus();
      }
    };

    tabButtons.forEach((button) => {
      button.addEventListener('click', () => activateTab(button.dataset.formTab));
      button.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp'
          && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const visibleKeys = TAB_KEYS.filter((k) => {
          const btn = backdrop.querySelector(`[data-form-tab="${k}"]`);
          return btn && !btn.classList.contains('hidden');
        });
        const index = visibleKeys.indexOf(button.dataset.formTab);
        const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
        const nextKey = visibleKeys[(index + step + visibleKeys.length) % visibleKeys.length];
        activateTab(nextKey, { focus: true });
      });
    });

    const tabDirty = {};
    const tabError = {};
    const paintTabBadges = () => {
      tabButtons.forEach((button) => {
        const key = button.dataset.formTab;
        button.classList.toggle('is-dirty', Boolean(tabDirty[key]) && !tabError[key]);
        button.classList.toggle('has-error', Boolean(tabError[key]));
      });
    };
    backdrop.addEventListener('input', (event) => {
      const panel = event.target && event.target.closest
        ? event.target.closest('[data-form-panel]') : null;
      const key = panel ? panel.dataset.formPanel : activeTab;
      if (key && key !== 'summary') {
        tabDirty[key] = true;
        paintTabBadges();
      }
    }, true);

    const revealField = (fieldId) => {
      const field = backdrop.querySelector('#' + fieldId);
      if (!field) return null;
      const panel = field.closest ? field.closest('[data-form-panel]') : null;
      if (panel) activateTab(panel.dataset.formPanel);
      if (typeof field.focus === 'function') field.focus();
      return field;
    };

    const methodSelect = backdrop.querySelector('#f-deploy_method');
    const summaryNode = backdrop.querySelector('#config-summary');
    const credSelect = backdrop.querySelector('#f-credential_id');
    const typeSelect = backdrop.querySelector('#f-schedule_type');
    const exprInput = backdrop.querySelector('#f-schedule_expression');
    const value = (id) => {
      const node = backdrop.querySelector(id);
      return node ? node.value.trim() : '';
    };

    const scanAuthMode = () => {
      const radios = backdrop.querySelectorAll('input[name="f-auth_mode"]');
      for (const radio of radios) { if (radio.checked) return radio.value; }
      return 'none';
    };

    // 定时/Webhook 开关关闭时弱化附属区块，聚焦当前生效项。
    const syncSwitchMuting = () => {
      const schedOn = backdrop.querySelector('#f-schedule_enabled')?.checked !== false;
      backdrop.querySelector('#schedule-detail-group')?.classList.toggle('section-muted', !schedOn);
      const hookOn = backdrop.querySelector('#f-webhook_enabled')?.checked !== false;
      backdrop.querySelector('#webhook-detail-group')?.classList.toggle('section-muted', !hookOn);
    };
    backdrop.querySelector('#f-schedule_enabled')?.addEventListener('change', syncSwitchMuting);
    backdrop.querySelector('#f-webhook_enabled')?.addEventListener('change', syncSwitchMuting);

    const renderSummary = () => {
      if (!summaryNode) return;
      const lines = [];
      const repoUrl = value('#f-repo_url');
      const branch = value('#f-repo_branch') || 'main';
      const subdir = value('#f-repo_subdir');
      const methodNow = methodSelect.value;
      if (REPO_FREE_METHODS.includes(methodNow)) {
        lines.push('代码：不拉取仓库（compose 内容直填）');
      } else {
        lines.push('代码：' + (repoUrl || '（未填写仓库地址）') + ' @ ' + branch + (subdir ? '，子目录 ' + subdir : ''));
        const authMode = scanAuthMode();
        if (authMode === 'credential') {
          let credName = '';
          (credSelect ? credSelect.querySelectorAll('option') : []).forEach((option) => {
            if (String(option.value) === String(credSelect.value)) credName = option.textContent;
          });
          lines.push('认证：使用集中凭据' + (credName ? '「' + credName + '」' : ''));
        } else if (authMode === 'token') {
          lines.push('认证：任务内令牌' + (t.has_token ? '（已配置）' : ''));
        } else {
          lines.push('认证：无需认证' + (isEdit && t.has_token ? '（保存后清除已存令牌）' : ''));
        }
      }
      const method = methodSelect.value;
      const fieldLabels = { deploy_script: '部署脚本', service_name: '服务', docker_image: '镜像',
        docker_command: '启动命令', docker_compose_file: 'Compose 文件',
        compose_content: 'Compose 内容', rsync_target: '目标', rsync_options: '参数' };
      const bits = (METHOD_FIELD_IDS[method] || []).map((id) => {
        const current = value('#f-' + id);
        if (id === 'compose_content') {
          const count = current ? current.split('\n').length : 0;
          return count ? `Compose 内容 ${count} 行` : '';
        }
        return current ? fieldLabels[id] + ' ' + current : '';
      }).filter(Boolean);
      lines.push('部署：' + methodLabel(method) + (bits.length ? ' — ' + bits.join('；') : ''));
      const scheduleType = typeSelect.value;
      const expression = value('#f-schedule_expression');
      const taskEnabledNode = backdrop.querySelector('#f-enabled');
      const taskEnabled = !(taskEnabledNode && !taskEnabledNode.checked);
      lines.push('任务：' + (taskEnabled ? '已启用' : '已暂停，定时与 Webhook 均不触发'));

      const scheduleEnabledNode = backdrop.querySelector('#f-schedule_enabled');
      const scheduleEnabled = !(scheduleEnabledNode && !scheduleEnabledNode.checked);
      if (!scheduleEnabled) lines.push('定时：已停用，不按计划自动执行');
      else if (scheduleType === 'manual') lines.push('定时：仅手动触发');
      else if (scheduleType === 'interval') lines.push('定时：固定间隔 ' + (expression || '（未填写）'));
      else lines.push('定时：Cron ' + (expression || '（未填写）') + '（按 UTC 计算）');

      const webhookNode = backdrop.querySelector('#f-webhook_enabled');
      if (webhookNode && !webhookNode.checked) lines.push('Webhook：已停用');
      else lines.push('Webhook：已启用');
      const advancedBits = [];
      const depthRaw = value('#f-git_depth');
      if (depthRaw !== '' && Number(depthRaw) !== 1) {
        advancedBits.push(Number(depthRaw) === 0 ? '完整历史' : '拉取深度 ' + depthRaw);
      }
      const timeoutRaw = value('#f-timeout_seconds');
      const defaultTimeout = Number(defaults.timeout_seconds || 1800);
      if (timeoutRaw !== '' && Number(timeoutRaw) !== defaultTimeout) {
        advancedBits.push('阶段超时 ' + timeoutRaw + 's');
      }
      if (value('#f-env_vars')) advancedBits.push('自定义环境变量');
      if (advancedBits.length) lines.push('高级：' + advancedBits.join('；'));
      summaryNode.innerHTML = lines.map((line) => '<div>' + e(line) + '</div>').join('');
      paintTabBadges();
    };
    const refreshSummary = AD.debounce(renderSummary, 200);
    backdrop.addEventListener('input', refreshSummary, true);
    backdrop.addEventListener('change', refreshSummary, true);

    const applyMethodUI = () => {
      const method = methodSelect.value;
      const repoFree = REPO_FREE_METHODS.includes(method);
      backdrop.querySelectorAll('[data-method-field]').forEach((field) => {
        field.classList.toggle('hidden', !field.dataset.methodField.split(' ').includes(method));
      });
      // 无仓库方式（compose_inline）隐藏不生效的构建/发布目录/回滚区块，直接露出 Compose 正文。
      backdrop.querySelectorAll('[data-repo-only]').forEach((section) => {
        section.classList.toggle('hidden', repoFree);
      });
      backdrop.querySelectorAll('[data-release-field]').forEach((field) => {
        field.classList.toggle('hidden', method === 'artifact' || repoFree);
      });
      const required = METHOD_REQUIRED[method] || [];
      METHOD_FIELD_ALL.forEach((id) => {
        const mark = backdrop.querySelector('.req-' + id);
        if (mark) mark.classList.toggle('hidden', !required.includes(id));
      });
      const desc = backdrop.querySelector('#method-desc');
      if (desc) desc.textContent = METHOD_DESCRIPTIONS[method] || '';
      const sourceTab = backdrop.querySelector('[data-form-tab="source"]');
      if (sourceTab) sourceTab.classList.toggle('hidden', repoFree);
      const sourcePanel = backdrop.querySelector('[data-form-panel="source"]');
      // 关键修复：切到需要仓库的方式时，只恢复「代码源」标签按钮；
      // 绝不直接取消隐藏 sourcePanel，否则在「基础」页切部署方式时两个面板会叠在一起！
      if (sourcePanel) {
        if (repoFree) sourcePanel.classList.add('hidden');
        else sourcePanel.classList.toggle('hidden', activeTab !== 'source');
      }
      if (repoFree && activeTab === 'source') {
        activateTab('basic');
      }
      const rollbackHint = backdrop.querySelector('#rollback-hint');
      if (rollbackHint) {
        rollbackHint.textContent = method === 'systemd'
          ? '回滚时在目标发布目录执行，随后重启服务 ' + (value('#f-service_name') || '(尚未填写服务名)')
          : (method === 'compose_inline'
            ? '该方式没有历史版本可回滚：请把 compose 内容改回旧内容后重新部署'
            : '回滚时在目标发布目录执行；该方式回滚只切换本地软链，不会重建容器或同步远端');
      }
      renderSummary();
    };
    methodSelect.addEventListener('change', applyMethodUI);

    const protocolHintBox = backdrop.querySelector('#auth-protocol-hint');
    const repoUrlInput = backdrop.querySelector('#f-repo_url');

    const convertHttpToSsh = (url) => {
      const m = String(url || '').trim().match(/^https?:\/\/([^/:?#]+)\/(.+)$/i);
      if (!m) return '';
      return `git@${m[1]}:${m[2].replace(/^\/+/, '')}`;
    };
    const convertSshToHttps = (url) => {
      const text = String(url || '').trim();
      const scp = text.match(/^[\w.\-]+@([\w.\-]+):([\w./\-~]+)$/);
      if (scp) return `https://${scp[1]}/${scp[2].replace(/^\/+/, '')}`;
      const ssh = text.match(/^ssh:\/\/(?:[\w.\-]+@)?([^/:?#]+)\/(.+)$/i);
      if (ssh) return `https://${ssh[1]}/${ssh[2].replace(/^\/+/, '')}`;
      return '';
    };

    const updateProtocolHint = () => {
      if (!protocolHintBox) return;
      const mode = scanAuthMode();
      const url = value('#f-repo_url');
      if (!url || mode === 'none') {
        protocolHintBox.classList.add('hidden');
        protocolHintBox.innerHTML = '';
        return;
      }
      const isHttp = /^https?:\/\//i.test(url);
      const isSsh = /^ssh:\/\//i.test(url) || /^[\w.\-]+@[\w.\-]+:[\w./\-~]+$/.test(url);
      let credKind = '';
      if (mode === 'credential') {
        const selectedId = credSelect ? credSelect.value : '';
        const found = (AD.state.credentials || []).find((c) => String(c.id) === String(selectedId));
        credKind = found ? String(found.kind || '') : '';
      } else if (mode === 'token') {
        credKind = 'https_token';
      }
      if (credKind === 'ssh_key' && isHttp) {
        const sshUrl = convertHttpToSsh(url);
        protocolHintBox.classList.remove('hidden');
        protocolHintBox.innerHTML = `
          <div class="alert warning" style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0">
            <span>仓库地址为 HTTPS 协议，而所选凭据是 <strong>SSH 私钥</strong>（部署时会自动按 SSH 地址拉取，也建议直接转换地址）。</span>
            ${sshUrl ? `<button type="button" class="sm" id="convert-repo-url" data-target-url="${a(sshUrl)}">转为 SSH 地址</button>` : ''}
          </div>`;
        const btn = protocolHintBox.querySelector('#convert-repo-url');
        if (btn && repoUrlInput) {
          btn.addEventListener('click', () => {
            repoUrlInput.value = btn.dataset.targetUrl;
            tabDirty.source = true;
            formDirty = true;
            updateProtocolHint();
            renderSummary();
          });
        }
        return;
      }
      if (credKind === 'https_token' && isSsh) {
        const httpsUrl = convertSshToHttps(url);
        protocolHintBox.classList.remove('hidden');
        protocolHintBox.innerHTML = `
          <div class="alert warning" style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0">
            <span>仓库地址为 SSH 格式，但当前使用的是 <strong>HTTPS 访问令牌</strong>，拉取时将无法通过认证。</span>
            ${httpsUrl ? `<button type="button" class="sm" id="convert-repo-url" data-target-url="${a(httpsUrl)}">转为 HTTPS 地址</button>` : ''}
          </div>`;
        const btn = protocolHintBox.querySelector('#convert-repo-url');
        if (btn && repoUrlInput) {
          btn.addEventListener('click', () => {
            repoUrlInput.value = btn.dataset.targetUrl;
            tabDirty.source = true;
            formDirty = true;
            updateProtocolHint();
            renderSummary();
          });
        }
        return;
      }
      protocolHintBox.classList.add('hidden');
      protocolHintBox.innerHTML = '';
    };

    const applyAuthMode = () => {
      const mode = scanAuthMode();
      const credWrap = backdrop.querySelector('#auth-credential-wrap');
      const tokenWrap = backdrop.querySelector('#auth-token-wrap');
      if (credWrap) credWrap.classList.toggle('hidden', mode !== 'credential');
      if (tokenWrap) tokenWrap.classList.toggle('hidden', mode !== 'token');
      updateProtocolHint();
      renderSummary();
    };
    backdrop.querySelectorAll('input[name="f-auth_mode"]').forEach((radio) => {
      radio.addEventListener('change', applyAuthMode);
    });
    if (credSelect) credSelect.addEventListener('change', updateProtocolHint);
    if (repoUrlInput) repoUrlInput.addEventListener('input', updateProtocolHint);

    const envImportBtn = backdrop.querySelector('#env-import-btn');
    const envFileInput = backdrop.querySelector('#env-file-input');
    const envTextarea = backdrop.querySelector('#f-env_vars');
    if (envImportBtn && envFileInput && envTextarea) {
      envImportBtn.addEventListener('click', () => envFileInput.click());
      envFileInput.addEventListener('change', () => {
        const file = envFileInput.files && envFileInput.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const content = String(reader.result || '').trim();
          if (content) {
            const existingText = envTextarea.value.trim();
            envTextarea.value = existingText ? (existingText + '\n' + content) : content;
            tabDirty.advanced = true;
            formDirty = true;
            renderSummary();
            AD.toastSuccess(`已导入 ${file.name}`);
          }
          envFileInput.value = '';
        };
        reader.readAsText(file, 'utf-8');
      });
    }

    const createButton = backdrop.querySelector('#cred-create');
    if (createButton) {
      createButton.addEventListener('click', async () => {
        await AD.openCredentialForm(null, {
          stack: true,
          onSaved: async (saved) => {
            try {
              AD.state.credentials = (await AD.api.get('/api/credentials')).credentials || [];
              AD.state.credentialsError = false;
            } catch (err) {
              AD.state.credentialsError = true;
            }
            const select = backdrop.querySelector('#f-credential_id');
            if (!select) return;
            select.innerHTML = '<option value="">不使用（公开仓库）</option>'
              + (AD.state.credentials || []).map((c) =>
                `<option value="${c.id}"${saved && String(c.id) === String(saved.id) ? ' selected' : ''}>${e(c.name)}（${e(c.kind_label || c.kind)}）</option>`).join('');
            const credentialRadio = Array.from(backdrop.querySelectorAll('input[name="f-auth_mode"]'))
              .find((radio) => radio.value === 'credential');
            if (credentialRadio) { credentialRadio.checked = true; applyAuthMode(); }
          },
        });
      });
    }
    const testButton = backdrop.querySelector('#cred-test');
    if (testButton) {
      testButton.addEventListener('click', async () => {
        const selectedId = backdrop.querySelector('#f-credential_id')?.value || '';
        const repoUrl = value('#f-repo_url');
        if (!selectedId) { AD.toastError('请先选择要测试的凭据'); return; }
        if (!repoUrl) { AD.toastError('请先填写仓库地址'); return; }
        AD.setBusy(testButton, true, '测试中…');
        try {
          const result = await AD.api.post(`/api/credentials/${selectedId}/test`, { repo_url: repoUrl });
          if (result.ok) AD.toastSuccess('仓库访问测试通过：' + result.message);
          else AD.toastError('测试失败：' + result.message);
        } catch (err) {
          AD.toastError(err.message);
        }
        AD.setBusy(testButton, false);
      });
    }

    const webhookUrlInput = backdrop.querySelector('#f-webhook_url');
    if (webhookUrlInput) {
      backdrop.querySelector('#webhook-copy').addEventListener('click', () => {
        AD.copyToClipboard(webhookUrlInput.value);
      });
      backdrop.querySelector('#webhook-copy-curl')?.addEventListener('click', () => {
        AD.copyToClipboard(`curl -fsSL -X POST "${webhookUrlInput.value}"`);
      });
      const resetButton = backdrop.querySelector('#webhook-reset');
      resetButton.addEventListener('click', async () => {
        const confirmed = await AD.confirm({
          title: '重新生成触发地址',
          message: '旧触发地址会立即失效，使用旧地址的外部 Webhook 将无法再触发本任务。',
          confirmText: '重新生成',
          danger: true,
        });
        if (!confirmed) return;
        AD.setBusy(resetButton, true, '生成中…');
        try {
          const result = await AD.api.post(`/api/tasks/${taskId}/webhook/reset`);
          webhookUrlInput.value = result.webhook_url;
          AD.toastSuccess('已重新生成触发地址，旧地址已失效');
        } catch (err) {
          AD.toastError(err.message);
        } finally {
          AD.setBusy(resetButton, false);
        }
      });
    }

    const hint = backdrop.querySelector('#schedule-hint');
    const preview = backdrop.querySelector('#schedule-preview');

    const applyScheduleVisibility = () => {
      const manual = typeSelect.value === 'manual';
      exprInput.disabled = manual;
      exprInput.classList.toggle('muted', manual);
      if (manual) {
        hint.textContent = '仅手动点击「运行」时执行，表达式不生效';
        preview.textContent = '';
        return;
      }
      hint.textContent = typeSelect.value === 'interval'
        ? '间隔格式：30s / 15m / 6h / 2d（最小 30 秒）'
        : 'Cron 格式：分 时 日 月 周，例如 0 */6 * * *（按 UTC 时间计算）';
    };

    let lastInterval = typeSelect.value === 'interval' ? exprInput.value : (scheduleDefaults.interval || '1h');
    let lastCron = typeSelect.value === 'cron' ? exprInput.value : (scheduleDefaults.cron || '0 * * * *');
    let currentType = typeSelect.value;

    const refreshPreview = AD.debounce(async () => {
      const type = typeSelect.value;
      if (type === 'manual') return;
      try {
        const result = await AD.api.post('/api/settings/schedule/preview', {
          schedule_type: type, schedule_expression: exprInput.value, count: 5,
        });
        if (!result.ok) {
          preview.innerHTML = '<span style="color:var(--danger)">' + e(result.error) + '</span>';
        } else {
          preview.innerHTML = e(result.description) + ' · 接下来：'
            + result.next_runs.map((time) => e(AD.formatTime(time))).join(' → ');
        }
      } catch (err) { preview.textContent = ''; }
    }, 320);

    typeSelect.addEventListener('change', () => {
      const next = typeSelect.value;
      if (next !== currentType) {
        if (currentType === 'interval') lastInterval = exprInput.value;
        if (currentType === 'cron') lastCron = exprInput.value;
        if (next === 'interval' && !/^\d+\s*[smhd]?$/i.test(exprInput.value.trim())) exprInput.value = lastInterval;
        if (next === 'cron' && exprInput.value.trim().split(/\s+/).length !== 5) exprInput.value = lastCron;
        currentType = next;
      }
      applyScheduleVisibility();
      refreshPreview();
      renderSummary();
    });
    exprInput.addEventListener('input', () => {
      if (typeSelect.value === 'interval') lastInterval = exprInput.value;
      if (typeSelect.value === 'cron') lastCron = exprInput.value;
      refreshPreview();
    });
    applyMethodUI();
    applyAuthMode();
    applyScheduleVisibility();
    syncSwitchMuting();
    refreshPreview();
    renderSummary();
    activateTab(openOpts.tab && TAB_KEYS.includes(openOpts.tab) ? openOpts.tab : 'basic');
    paintTabBadges();

    backdrop.querySelector('#form-save').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      Object.keys(tabError).forEach((key) => { delete tabError[key]; });
      const failOn = (message, fieldId, tabKey) => {
        if (tabKey) tabError[tabKey] = true;
        paintTabBadges();
        showFormError(backdrop, message);
        if (fieldId) {
          const input = revealField(fieldId);
          if (input) {
            input.classList.toggle('input-error', true);
            input.addEventListener('input', () => input.classList.remove('input-error'), { once: true });
          }
        }
        return true;
      };

      const payload = collectForm(backdrop, { isEdit, hasToken: Boolean(t.has_token) });
      if ((!isEdit || payload.name !== t.name) && !/^[A-Za-z_]{1,80}$/.test(payload.name)) {
        failOn('任务名只能包含 1–80 个英文字母或下划线，且必须全局唯一；中文说明请填写备注。',
          'f-name', 'basic');
        return;
      }
      if (!payload.repo_url && !REPO_FREE_METHODS.includes(payload.deploy_method)) {
        failOn('请填写仓库地址', 'f-repo_url', 'source');
        return;
      }

      const methodRequired = METHOD_REQUIRED[payload.deploy_method] || [];
      for (const id of methodRequired) {
        if (!String(payload[id] || '').trim()) {
          const labels = { deploy_script: '部署脚本', service_name: 'systemd 服务名',
            docker_image: '镜像名称', compose_content: 'Compose 内容', rsync_target: 'rsync 目标' };
          failOn(`部署方式为「${methodLabel(payload.deploy_method)}」时必须填写「${labels[id] || id}」`,
            'f-' + id, 'build');
          return;
        }
      }

      AD.setBusy(button, true, isEdit ? '保存中…' : '创建中…');
      try {
        let result = null;
        if (isEdit) {
          await AD.api.put(`/api/tasks/${taskId}`, payload);
          AD.toastSuccess('任务已保存');
        } else {
          result = await AD.api.post('/api/tasks', payload);
          AD.toastSuccess(result.run_id ? ('任务已创建并开始运行 #' + result.run_id) : '任务已创建');
          if (result.warning) AD.toastError(result.warning);
        }

        formDirty = false;
        Object.keys(tabDirty).forEach((key) => { delete tabDirty[key]; });
        Object.keys(tabError).forEach((key) => { delete tabError[key]; });
        paintTabBadges();
        const errorBox = backdrop.querySelector('#form-error');
        if (errorBox) { errorBox.classList.add('hidden'); errorBox.textContent = ''; }

        if (!isEdit) {
          const newId = result && result.task ? result.task.id : null;
          if (newId) {
            const stayTab = activeTab;
            AD.Modal.close();
            await AD.refreshTaskListAfterSave();
            await AD.openTaskForm(newId, { tab: stayTab });
            return;
          }
          AD.setBusy(button, false);
          AD.Modal.close();
          return;
        }

        if (AD.Modal.top && AD.Modal.top() !== backdrop) {
          await AD.refreshTaskListAfterSave();
          return;
        }

        await AD.refreshTaskListAfterSave();

        AD.setBusy(button, false);
        const titleNode = backdrop.querySelector('.modal-head h2');
        if (titleNode) titleNode.textContent = '编辑任务：' + (payload.name || '');
      } catch (err) {
        Object.keys(tabError).forEach((key) => { delete tabError[key]; });
        paintTabBadges();
        showFormError(backdrop, err.message);
        AD.setBusy(button, false);
      }
    });

    const deleteButton = backdrop.querySelector('#form-delete');
    if (deleteButton) {
      deleteButton.addEventListener('click', async () => {
        const deleted = await AD.deleteTask(taskId, t);
        if (deleted) AD.Modal.close();
      });
    }
  };

  function showFormError(backdrop, message) {
    const box = backdrop.querySelector('#form-error');
    box.textContent = message;
    box.classList.remove('hidden');
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function envToText(env) {
    if (!env) return '';
    if (typeof env === 'string') return env;
    return Object.entries(env).map(([key, val]) => `${key}=${val}`).join('\n');
  }

  function collectForm(backdrop, options) {
    const value = (id) => {
      const node = backdrop.querySelector(id);
      return node ? node.value.trim() : '';
    };
    const checked = (id) => {
      const node = backdrop.querySelector(id);
      return node ? node.checked : false;
    };
    const payload = {
      name: backdrop.querySelector('#f-name').value,
      description: value('#f-description'),
      repo_url: value('#f-repo_url'),
      repo_branch: value('#f-repo_branch'),
      repo_subdir: value('#f-repo_subdir'),
      git_depth: Number(value('#f-git_depth') || 1),
      schedule_type: value('#f-schedule_type'),
      schedule_expression: value('#f-schedule_expression'),
      enabled: checked('#f-enabled'),
      schedule_enabled: checked('#f-schedule_enabled'),
      webhook_enabled: checked('#f-webhook_enabled'),
      deploy_method: value('#f-deploy_method'),
      host_id: value('#f-host_id') ? Number(value('#f-host_id')) : null,
      artifact_paths: value('#f-artifact_paths'),
      target_dir: value('#f-target_dir'),
      keep_releases: Number(value('#f-keep_releases') || 0),
      prepare_script: backdrop.querySelector('#f-prepare_script').value,
      deploy_script: backdrop.querySelector('#f-deploy_script').value,
      rollback_script: backdrop.querySelector('#f-rollback_script').value,
      service_name: value('#f-service_name'),
      docker_image: value('#f-docker_image'),
      docker_command: backdrop.querySelector('#f-docker_command').value,
      docker_compose_file: value('#f-docker_compose_file'),
      compose_content: value('#f-compose_content'),
      rsync_target: value('#f-rsync_target'),
      rsync_options: value('#f-rsync_options'),
      env_vars: backdrop.querySelector('#f-env_vars').value,
      timeout_seconds: Number(value('#f-timeout_seconds') || 1800),
      notify_webhook: value('#f-notify_webhook'),
      skip_if_no_changes: checked('#f-skip_if_no_changes'),
      webhook_skip_if_no_changes: checked('#f-webhook_skip_if_no_changes'),
    };

    const relevant = new Set(METHOD_FIELD_IDS[payload.deploy_method] || []);
    for (const id of METHOD_FIELD_ALL) {
      if (!relevant.has(id)) payload[id] = '';
    }

    let authMode = 'none';
    for (const radio of backdrop.querySelectorAll('input[name="f-auth_mode"]')) {
      if (radio.checked) { authMode = radio.value; break; }
    }
    if (authMode === 'credential') {
      const credentialNode = backdrop.querySelector('#f-credential_id');
      payload.credential_id = credentialNode && credentialNode.value ? Number(credentialNode.value) : null;
    } else {
      payload.credential_id = null;
    }
    const tokenNode = backdrop.querySelector('#f-git_token');
    if (authMode === 'token' && tokenNode && tokenNode.value) payload.git_token = tokenNode.value;
    const clearNode = backdrop.querySelector('#f-clear_token');
    if (authMode === 'token' && clearNode && clearNode.checked) payload.clear_token = true;
    if (authMode === 'none' && options.isEdit && options.hasToken) payload.clear_token = true;

    const runOnCreate = backdrop.querySelector('#f-run_on_create');
    if (runOnCreate && !options.isEdit) payload.run_on_create = runOnCreate.checked;

    return payload;
  }
})(window.AD);
