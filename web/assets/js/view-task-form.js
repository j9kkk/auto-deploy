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
  const ROLLBACK_METHODS = AD.ROLLBACK_METHODS || ['release', 'systemd', 'script'];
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
    const initialRepoFree = REPO_FREE_METHODS.includes(initialMethod);
    const initialGitMethod = initialRepoFree ? 'docker_compose' : initialMethod;
    const GIT_METHOD_GROUPS = [
      ['容器部署', ['docker_compose', 'docker']],
      ['常规与脚本部署', ['script', 'systemd', 'release']],
      ['同步与打包', ['rsync', 'artifact']],
    ];
    const stageMap = new Map(STAGE_LABELS.map(([val, label, hint]) => [val, [label, hint]]));
    const gitMethodOptionsHtml = GIT_METHOD_GROUPS.map(([groupLabel, keys]) => {
      const opts = keys
        .filter((val) => stageMap.has(val))
        .map((val) => {
          const [label, hint] = stageMap.get(val);
          return `<option value="${a(val)}"${initialGitMethod === val ? ' selected' : ''}>${e(label)} — ${e(hint)}</option>`;
        }).join('');
      return `<optgroup label="${a(groupLabel)}">${opts}</optgroup>`;
    }).join('');
    const initialHasLegacyRollback = Boolean((t.rollback_script || '').trim());
    const initialHasPrepare = Boolean((t.prepare_script || '').trim());

    // 旧数据 schedule_type='manual' 统一收敛为「定时触发开关关闭」，保留可用默认表达式方便一键开启。
    const rawSchedType = t.schedule_type || 'interval';
    const initialScheduleEnabled = rawSchedType === 'manual'
      ? false
      : (t.schedule_enabled === undefined ? true : Boolean(t.schedule_enabled));
    const initialScheduleType = rawSchedType === 'cron' ? 'cron' : 'interval';
    const initialScheduleExpr = (rawSchedType === 'manual' || !t.schedule_expression)
      ? (scheduleDefaults[initialScheduleType] || (initialScheduleType === 'cron' ? '0 * * * *' : '1h'))
      : t.schedule_expression;

    // 变更检测策略：统一主开关 + 可选「Webhook 触发时强制部署（忽略无变化跳过）」例外。
    const initialSkipMain = t.skip_if_no_changes === undefined ? true : Boolean(t.skip_if_no_changes);
    const initialWebhookForce = initialSkipMain && (t.webhook_skip_if_no_changes === false);

    const boundHostId = t.host_id != null ? String(t.host_id) : '';
    const hostOptions = hostList.map((h) => {
      const target = h.host_target || h.target || '';
      return `<option value="${h.id}"${boundHostId === String(h.id) ? ' selected' : ''}>`
        + `${e(h.name)}${target ? `（${e(target)}）` : ''}</option>`;
    }).join('');
    const hostPlaceholder = boundHostId && !hostList.some((h) => String(h.id) === boundHostId)
      ? `<option value="${a(boundHostId)}" selected>（主机 #${a(boundHostId)}）当前绑定的主机已不存在</option>`
      : '';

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
            ['basic', '基础配置'],
            ['source', '代码源'],
            ['build', '部署与环境'],
            ['trigger', '触发与通知'],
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
              '任务总开关：关闭后定时与 Webhook 均不触发，手动点击运行不受影响')}

            <div class="section-title">任务标识</div>
            <div class="form-grid cols-2">
              <div class="field">
                <label for="f-name">任务名（唯一标识）<span class="req">*</span></label>
                <input type="text" id="f-name" value="${a(t.name || '')}" placeholder="例如：blog_frontend" aria-describedby="task-name-hint" spellcheck="false">
                <div id="task-name-hint" class="hint">1–80 位英文字母或下划线（全局唯一，用作目录名），中文说明请填备注。${isEdit && !/^[A-Za-z_]{1,80}$/.test(t.name || '') ? ' 当前是旧版名称，可原样保留；改名需符合新规则。' : ''}</div>
              </div>
              <div class="field">
                <label for="f-description">备注</label>
                <input type="text" id="f-description" value="${a(t.description || '')}" placeholder="可选">
              </div>
            </div>

            <div class="section-title">部署来源与方式</div>
            <div class="source-mode-switch" role="group" aria-label="部署来源模式">
              <button type="button" class="source-mode-card${initialRepoFree ? '' : ' active'}"
                      data-source-mode="git" aria-pressed="${initialRepoFree ? 'false' : 'true'}">
                <span class="source-mode-title">从 Git 仓库部署</span>
                <span class="source-mode-sub">拉取代码并构建、打包或发布</span>
              </button>
              <button type="button" class="source-mode-card${initialRepoFree ? ' active' : ''}"
                      data-source-mode="compose_inline" aria-pressed="${initialRepoFree ? 'true' : 'false'}">
                <span class="source-mode-title">纯 Docker Compose（无需仓库）</span>
                <span class="source-mode-sub">直接填写 compose 正文，不需 Git 地址</span>
              </button>
            </div>

            <div class="form-grid cols-2">
              <div class="field span-2" id="method-select-wrap">
                <label for="f-deploy_method">部署方式</label>
                <select id="f-deploy_method">
                  ${gitMethodOptionsHtml}
                </select>
                <div class="hint" id="method-desc"></div>
              </div>
              <div class="field span-2 hidden" id="compose-inline-banner">
                <div class="alert info" style="margin:0">
                  已切换为「纯 Docker Compose 部署」：不需要 Git 仓库地址、认证或代码变更检测。请在下一步「部署与环境」直接填写 Compose 正文与环境变量，挂载的相对路径将持久化在固定目录（<code>data/persistent/task-&lt;id&gt;/</code>）。
                </div>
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
                <div class="hint" id="host-desc"></div>
              </div>
            </div>
          </section>

          <section class="form-tab-panel hidden" role="tabpanel" id="tab-panel-source" data-form-panel="source" aria-labelledby="tab-btn-source">
            <div class="section-title">仓库与拉取</div>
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
              <div class="field">
                <label for="f-git_depth">拉取深度</label>
                <input type="number" id="f-git_depth" min="0" max="10000" value="${a(t.git_depth !== undefined ? t.git_depth : 1)}">
                <div class="hint">1 = 浅克隆（最快）；0 = 完整历史</div>
              </div>
            </div>

            <div class="section-title">仓库认证</div>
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

            <div class="section-title">变更检测策略</div>
            ${switchRow('f-skip_if_no_changes', initialSkipMain,
              '代码无变化时跳过部署',
              '与定时/Webhook 开关无关：自动触发拉取后若提交哈希未变化则标记「已跳过」；手动点击「运行」始终强制执行')}
            <div class="sub-switch-wrap${initialSkipMain ? '' : ' hidden'}" id="webhook-force-wrap">
              ${switchRow('f-webhook_force_deploy', initialWebhookForce,
                'Webhook 触发时强制部署（忽略无变化跳过）',
                '适用于镜像更新等外部事件通过 Webhook 回调，即便 Git 提交未变化也需要重新部署的场景')}
            </div>
          </section>

          <section class="form-tab-panel hidden" role="tabpanel" id="tab-panel-build" data-form-panel="build" aria-labelledby="tab-btn-build">
            <div id="method-core-section">
              <div class="section-title" id="method-core-title">部署配置</div>
              <div class="form-grid cols-2">
                <div class="field span-2" data-method-field="compose_inline">
                  <label for="f-compose_content">Compose 内容（docker-compose.yml）<span class="req req-compose_content hidden">*</span></label>
                  <textarea id="f-compose_content" rows="12" spellcheck="false"
                            placeholder="# docker-compose.yml&#10;services:&#10;  app:&#10;    image: ghcr.io/owner/app:latest&#10;    pull_policy: always&#10;    ports:&#10;      - &quot;8080:80&quot;&#10;    volumes:&#10;      - ./data:/data">${e(t.compose_content || '')}</textarea>
                  <div class="hint">直接粘贴 compose 正文，每次运行先 <code class="code-inline">docker compose pull</code> 再 <code class="code-inline">up</code>。相对路径（如 <code class="code-inline">./data</code>）以持久化目录 <code class="code-inline">data/persistent/task-&lt;id&gt;/</code>（远程主机为 <code class="code-inline">&lt;base_dir&gt;/persistent/&lt;任务名&gt;/</code>）为基准，跨部署稳定不清空数据。镜像用 latest 时建议同时写 <code class="code-inline">pull_policy: always</code>。</div>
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
                  <label for="f-docker_compose_file">Compose 文件路径</label>
                  <input type="text" id="f-docker_compose_file" value="${a(t.docker_compose_file || '')}" placeholder="docker-compose.yml">
                  <div class="hint">相对于仓库目录（或子目录），留空默认 <code class="code-inline">docker-compose.yml</code></div>
                </div>
                <div class="field span-2" data-method-field="docker">
                  <label for="f-docker_command">容器启动命令（可选）</label>
                  <textarea id="f-docker_command" rows="3" placeholder="docker rm -f myapp || true&#10;docker run -d --name myapp -p 8080:80 myapp:latest">${e(t.docker_command || '')}</textarea>
                  <div class="hint">留空则只执行 <code class="code-inline">docker build</code>，不启动或重建容器</div>
                </div>
                <div class="field span-2" data-method-field="rsync">
                  <label for="f-rsync_target">rsync 目标<span class="req req-rsync_target hidden">*</span></label>
                  <input type="text" id="f-rsync_target" value="${a(t.rsync_target || '')}" placeholder="user@host:/var/www/myapp/">
                </div>
                <div class="field" data-method-field="rsync">
                  <label for="f-rsync_options">rsync 参数</label>
                  <input type="text" id="f-rsync_options" value="${a(t.rsync_options || '-az --delete')}">
                </div>
                <div class="field span-2" data-method-field="script release systemd">
                  <label for="f-deploy_script">部署脚本<span class="req req-deploy_script hidden">*</span></label>
                  <textarea id="f-deploy_script" rows="4" placeholder="# 发布后动作，例如&#10;systemctl restart myapp">${e(t.deploy_script || '')}</textarea>
                  <div class="hint" id="deploy-script-hint">在发布完成后执行；使用「自定义脚本」方式时必填</div>
                </div>
              </div>
            </div>

            <div class="section-title">环境变量 / .env</div>
            <div class="form-grid cols-2">
              <div class="field span-2">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                  <label for="f-env_vars" style="margin:0">环境变量 / .env 内容</label>
                  <div style="display:flex;gap:6px;align-items:center">
                    <input type="file" id="env-file-input" accept=".env,text/plain" class="hidden">
                    <button type="button" class="sm" id="env-import-btn">导入 .env 文件</button>
                  </div>
                </div>
                <textarea id="f-env_vars" rows="5" spellcheck="false" placeholder="# 支持直接粘贴 .env 文件全文（含 # 注释、export 前缀与引号）&#10;NODE_ENV=production&#10;API_BASE=https://api.example.com">${e(envToText(t.env_vars))}</textarea>
                <div class="hint" id="env-vars-hint">每行一条 <code class="code-inline">KEY=value</code>（自动忽略 <code class="code-inline">#</code> 注释与 <code class="code-inline">export </code> 前缀）。除注入构建与部署脚本外，Docker Compose / 纯 Compose 部署会自动写入权限 <code class="code-inline">0600</code> 的 <code class="code-inline">.env</code> 文件且不混入构建产物包。</div>
              </div>
            </div>

            <div id="build-stage-section">
              <div class="section-title" id="build-stage-title">构建与打包</div>
              <div class="form-grid cols-2" id="repo-build-fields">
                <div class="field span-2" data-repo-only>
                  <label for="f-artifact_paths">打包路径</label>
                  <textarea id="f-artifact_paths" rows="3" placeholder="dist&#10;package.json">${e(t.artifact_paths || '')}</textarea>
                  <div class="hint" id="artifact-paths-hint">每行一条，支持通配符（如 <code class="code-inline">dist/**</code>）。决定哪些文件进入发布目录与产物包；留空则打包整个仓库</div>
                </div>
                <div class="field span-2" id="prepare-script-inline-host">
                  <label for="f-prepare_script">准备脚本（构建阶段，可选）</label>
                  <textarea id="f-prepare_script" rows="4" placeholder="# 构建命令，例如&#10;npm ci&#10;npm run build">${e(t.prepare_script || '')}</textarea>
                  <div class="hint" id="prepare-script-hint">在源码目录执行，用于安装依赖与构建（对应 CI 的 build 阶段）</div>
                </div>
              </div>
              <details class="form-collapsible hidden" id="prepare-script-collapsible"${initialHasPrepare ? ' open' : ''}>
                <summary>高级：启动前准备脚本（可选）</summary>
                <div id="prepare-script-collapsed-host"></div>
              </details>
            </div>

            <div id="release-section" data-release-section>
              <div class="section-title">发布目录与保留</div>
              <div class="form-grid cols-2">
                <div class="field" data-release-field>
                  <label for="f-target_dir">目标目录</label>
                  <input type="text" id="f-target_dir" value="${a(t.target_dir || '')}" placeholder="/var/www/myapp">
                  <div class="hint" id="target-dir-hint">发布目录与 current 软链会放在这里；留空使用数据目录</div>
                </div>
                <div class="field" data-release-field>
                  <label for="f-keep_releases">保留版本数</label>
                  <input type="number" id="f-keep_releases" min="0" max="1000" value="${a(t.keep_releases !== undefined ? t.keep_releases : 5)}">
                  <div class="hint">超出后自动清理最旧的历史发布目录</div>
                </div>
              </div>
            </div>

            <div id="rollback-section" data-rollback-section>
              <div class="section-title">回滚</div>
              <div class="form-grid cols-2">
                <div class="field span-2">
                  <label for="f-rollback_script">回滚脚本（可选）</label>
                  <textarea id="f-rollback_script" rows="3" placeholder="# 可选，回滚切换目录后执行">${e(t.rollback_script || '')}</textarea>
                  <div class="hint" id="rollback-hint">回滚时在目标发布目录执行</div>
                </div>
              </div>
            </div>
          </section>

          <section class="form-tab-panel hidden" role="tabpanel" id="tab-panel-trigger" data-form-panel="trigger" aria-labelledby="tab-btn-trigger">
            <div class="section-title">定时触发</div>
            ${switchRow('f-schedule_enabled', initialScheduleEnabled, '启用定时触发',
              '开启后按计划自动执行；关闭则仅通过手动运行或 Webhook 触发（任务总开关关闭时本开关不生效）')}

            <div id="schedule-detail-group">
              <div class="form-grid cols-2">
                <div class="field">
                  <label for="f-schedule_type">调度类型</label>
                  <select id="f-schedule_type">
                    <option value="interval"${initialScheduleType === 'interval' ? ' selected' : ''}>固定间隔</option>
                    <option value="cron"${initialScheduleType === 'cron' ? ' selected' : ''}>Cron 表达式</option>
                  </select>
                </div>
                <div class="field">
                  <label for="f-schedule_expression">表达式</label>
                  <input type="text" id="f-schedule_expression"
                         value="${a(initialScheduleExpr)}"
                         placeholder="1h 或 0 */6 * * *">
                  <div class="hint" id="schedule-hint">间隔格式：30s / 15m / 6h / 2d</div>
                </div>
                <div class="field span-2">
                  <div id="schedule-preview" class="faint" style="min-height:20px"></div>
                </div>
              </div>
            </div>

            <div class="section-title">Webhook 触发（外部入站调用）</div>
            ${switchRow('f-webhook_enabled', (t.webhook_enabled === undefined ? true : t.webhook_enabled), '启用 Webhook 触发',
              '开启后外部系统可向下方专属地址发送 GET/POST 请求触发一次部署，无需登录')}

            <div id="webhook-detail-group">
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
                  <div class="hint">适合 GitHub / Gitee Webhook 或 <code class="code-inline">curl</code> 调用；重新生成后旧地址立即失效。未启用 Webhook 或任务暂停期间调用会被拒绝并记入操作日志。</div>
                </div>
              </div>` : `
              <div class="hint" style="margin:0 0 12px">任务创建后自动生成专属 Webhook 触发地址，可在编辑页一键复制。</div>`}
            </div>

            <div class="section-title">结果通知（出站）与超时</div>
            <div class="form-grid cols-2">
              <div class="field span-2">
                <label for="f-notify_webhook">结果通知 Webhook</label>
                <input type="text" id="f-notify_webhook" value="${a(t.notify_webhook || '')}" placeholder="https://...">
                <div class="hint">每次运行结束后把结果 JSON POST 到该地址（留空使用系统全局设置）；与上方入站触发地址无关</div>
              </div>
              <div class="field">
                <label for="f-timeout_seconds">阶段超时（秒）</label>
                <input type="number" id="f-timeout_seconds" min="10" max="86400"
                       value="${a(t.timeout_seconds !== undefined ? t.timeout_seconds : (defaults.timeout_seconds || 1800))}">
                <div class="hint">单个执行命令/阶段的超时，不是整条流水线总时限</div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <details class="form-summary-bar" id="config-summary-wrap">
        <summary>
          <span class="form-summary-label">配置摘要</span>
          <span class="form-summary-oneliner" id="config-summary-oneliner"></span>
          <span class="form-summary-toggle">展开 / 收起</span>
        </summary>
        <div id="config-summary" class="config-summary"></div>
      </details>
    `;

    const backdrop = AD.Modal.open({
      title: isEdit ? '编辑任务：' + t.name : '新建任务',
      size: 'wide',
      body,
      footerLeft: isEdit
        ? `<button type="button" class="danger${t.active_run ? ' is-disabled' : ''}" id="form-delete"${t.active_run ? ' aria-disabled="true" title="任务运行中，需先取消才能删除"' : ''}>删除任务</button>`
        : '<label class="footer-check" for="f-run_on_create"><input type="checkbox" id="f-run_on_create"><span>创建后立即运行一次</span></label>',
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

    const TAB_KEYS = ['basic', 'source', 'build', 'trigger'];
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
        const first = Array.from(node.querySelectorAll('input, select, textarea'))
          .find((el) => el.type !== 'hidden' && !el.disabled && !el.closest?.('.hidden'));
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
    const markPanelDirty = (event) => {
      const panel = event.target && event.target.closest
        ? event.target.closest('[data-form-panel]') : null;
      const key = panel ? panel.dataset.formPanel : null;
      if (key && TAB_KEYS.includes(key)) {
        tabDirty[key] = true;
        paintTabBadges();
      }
    };
    backdrop.addEventListener('input', markPanelDirty, true);
    backdrop.addEventListener('change', markPanelDirty, true);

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
    const summaryOneLiner = backdrop.querySelector('#config-summary-oneliner');
    const credSelect = backdrop.querySelector('#f-credential_id');
    const typeSelect = backdrop.querySelector('#f-schedule_type');
    const exprInput = backdrop.querySelector('#f-schedule_expression');
    const hostSelect = backdrop.querySelector('#f-host_id');
    const skipMainInput = backdrop.querySelector('#f-skip_if_no_changes');
    const webhookForceInput = backdrop.querySelector('#f-webhook_force_deploy');
    const webhookForceWrap = backdrop.querySelector('#webhook-force-wrap');
    let sourceMode = initialRepoFree ? 'compose_inline' : 'git';
    const getEffectiveMethod = () => (sourceMode === 'compose_inline' ? 'compose_inline' : (methodSelect.value || 'script'));
    backdrop.dataset.taskSourceMode = sourceMode;

    const value = (id) => {
      const node = backdrop.querySelector(id);
      return node ? node.value.trim() : '';
    };

    const scanAuthMode = () => {
      const radios = backdrop.querySelectorAll('input[name="f-auth_mode"]');
      for (const radio of radios) { if (radio.checked) return radio.value; }
      return 'none';
    };

    // 定时/Webhook 开关关闭时只弱化各自的详情配置，绝不影响独立的变更检测与结果通知。
    const syncSwitchMuting = () => {
      const schedOn = backdrop.querySelector('#f-schedule_enabled')?.checked !== false;
      backdrop.querySelector('#schedule-detail-group')?.classList.toggle('section-muted', !schedOn);
      if (typeSelect) typeSelect.disabled = !schedOn;
      if (exprInput) exprInput.disabled = !schedOn;

      const hookOn = backdrop.querySelector('#f-webhook_enabled')?.checked !== false;
      backdrop.querySelector('#webhook-detail-group')?.classList.toggle('section-muted', !hookOn);

      const skipOn = skipMainInput ? skipMainInput.checked : true;
      if (webhookForceWrap) webhookForceWrap.classList.toggle('hidden', !skipOn);
    };
    backdrop.querySelector('#f-schedule_enabled')?.addEventListener('change', () => {
      syncSwitchMuting();
      refreshPreview();
      renderSummary();
    });
    backdrop.querySelector('#f-webhook_enabled')?.addEventListener('change', () => {
      syncSwitchMuting();
      renderSummary();
    });
    skipMainInput?.addEventListener('change', () => {
      syncSwitchMuting();
      renderSummary();
    });

    // 目标主机说明文案随来源模式动态切换，避免纯 Compose 提示「需装 rsync」。
    const updateHostHint = () => {
      const hostDesc = backdrop.querySelector('#host-desc');
      if (!hostDesc) return;
      if (hostsError) {
        hostDesc.textContent = '主机列表加载失败；已保留当前绑定，可稍后重试。';
        return;
      }
      if (!hostList.length) {
        hostDesc.textContent = '还没有配置远程主机；任务将在本机执行。可到「主机」页添加。';
        return;
      }
      const repoFree = REPO_FREE_METHODS.includes(getEffectiveMethod());
      hostDesc.textContent = repoFree
        ? '选择远程主机后，Compose 文件与 .env 将直接通过 SSH 写入目标机的 <base_dir>/persistent/<任务名>/ 并执行 docker compose（无需 git 与 rsync）。'
        : '选择远程主机后，代码拉取在控制机完成，源码经 rsync 同步到目标主机后执行构建与部署（目标机需装 rsync 与构建工具）。';
    };

    const renderSummary = () => {
      if (!summaryNode) return;
      const lines = [];
      const repoUrl = value('#f-repo_url');
      const branch = value('#f-repo_branch') || 'main';
      const subdir = value('#f-repo_subdir');
      const methodNow = getEffectiveMethod();
      const repoFree = REPO_FREE_METHODS.includes(methodNow);
      if (repoFree) {
        lines.push('来源：纯 Docker Compose（不拉取 Git 仓库）');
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
        const skipOn = skipMainInput ? skipMainInput.checked : true;
        const whForce = skipOn && webhookForceInput && webhookForceInput.checked;
        lines.push('变更检测：' + (!skipOn
          ? '始终强制部署（不跳过无变化）'
          : (whForce ? '定时无变化跳过，Webhook 强制部署，手动运行强制执行'
            : '自动触发无变化跳过，手动运行强制执行')));
      }
      const fieldLabels = { deploy_script: '部署脚本', service_name: '服务', docker_image: '镜像',
        docker_command: '启动命令', docker_compose_file: 'Compose 文件',
        compose_content: 'Compose 内容', rsync_target: '目标', rsync_options: '参数' };
      const bits = (METHOD_FIELD_IDS[methodNow] || []).map((id) => {
        const current = value('#f-' + id);
        if (id === 'compose_content') {
          const count = current ? current.split('\n').length : 0;
          return count ? `Compose 内容 ${count} 行` : '';
        }
        return current ? fieldLabels[id] + ' ' + current : '';
      }).filter(Boolean);
      lines.push('部署：' + methodLabel(methodNow) + (bits.length ? ' — ' + bits.join('；') : ''));

      const taskEnabledNode = backdrop.querySelector('#f-enabled');
      const taskEnabled = !(taskEnabledNode && !taskEnabledNode.checked);
      lines.push('任务：' + (taskEnabled ? '已启用' : '已暂停，定时与 Webhook 均不触发'));

      const scheduleEnabledNode = backdrop.querySelector('#f-schedule_enabled');
      const scheduleEnabled = !(scheduleEnabledNode && !scheduleEnabledNode.checked);
      const scheduleType = typeSelect.value;
      const expression = value('#f-schedule_expression');
      const schedBrief = !scheduleEnabled
        ? '定时已停用'
        : (scheduleType === 'interval' ? '固定间隔 ' + (expression || '未填') : 'Cron ' + (expression || '未填'));
      if (!scheduleEnabled) lines.push('定时：已停用，不按计划自动执行');
      else if (scheduleType === 'interval') lines.push('定时：固定间隔 ' + (expression || '（未填写）'));
      else lines.push('定时：Cron ' + (expression || '（未填写）') + '（按 UTC 计算）');

      const webhookNode = backdrop.querySelector('#f-webhook_enabled');
      const webhookOn = !(webhookNode && !webhookNode.checked);
      lines.push('Webhook：' + (webhookOn ? '已启用' : '已停用'));

      const extraBits = [];
      if (!repoFree) {
        const depthRaw = value('#f-git_depth');
        if (depthRaw !== '' && Number(depthRaw) !== 1) {
          extraBits.push(Number(depthRaw) === 0 ? '完整历史' : '拉取深度 ' + depthRaw);
        }
      }
      const timeoutRaw = value('#f-timeout_seconds');
      const defaultTimeout = Number(defaults.timeout_seconds || 1800);
      if (timeoutRaw !== '' && Number(timeoutRaw) !== defaultTimeout) {
        extraBits.push('阶段超时 ' + timeoutRaw + 's');
      }
      if (value('#f-env_vars')) extraBits.push('已配置环境变量');
      if (value('#f-notify_webhook')) extraBits.push('自定义结果通知');
      if (extraBits.length) lines.push('其他：' + extraBits.join('；'));

      summaryNode.innerHTML = lines.map((line) => '<div>' + e(line) + '</div>').join('');
      if (summaryOneLiner) {
        let hostText = '本机';
        if (hostSelect && hostSelect.value) {
          const opt = Array.from(hostSelect.querySelectorAll('option')).find((o) => String(o.value) === String(hostSelect.value));
          if (opt) hostText = opt.textContent;
        }
        const modeBrief = repoFree ? '纯 Compose' : `${methodLabel(methodNow)} @ ${branch}`;
        summaryOneLiner.textContent = `${modeBrief} · ${hostText} · ${schedBrief} · Webhook ${webhookOn ? '开' : '关'}`;
      }
      paintTabBadges();
    };
    const refreshSummary = AD.debounce(renderSummary, 160);
    backdrop.addEventListener('input', refreshSummary, true);
    backdrop.addEventListener('change', refreshSummary, true);

    const prepareInlineHost = backdrop.querySelector('#prepare-script-inline-host');
    const prepareCollapsedHost = backdrop.querySelector('#prepare-script-collapsed-host');
    const prepareCollapsible = backdrop.querySelector('#prepare-script-collapsible');
    const prepareTextarea = backdrop.querySelector('#f-prepare_script');
    const prepareLabel = backdrop.querySelector('label[for="f-prepare_script"]');
    const prepareHint = backdrop.querySelector('#prepare-script-hint');

    const relocatePrepareScript = (repoFree) => {
      if (!prepareInlineHost || !prepareCollapsedHost || !prepareCollapsible) return;
      if (repoFree) {
        if (prepareLabel) prepareLabel.textContent = '启动前准备脚本（可选）';
        if (prepareHint) prepareHint.textContent = '在持久化目录中、执行 docker compose 前运行（例如初始化配置目录），一般留空即可';
        if (prepareInlineHost.parentNode !== prepareCollapsedHost && prepareInlineHost.parent !== prepareCollapsedHost) {
          prepareInlineHost.remove();
          prepareCollapsedHost.append(prepareInlineHost);
        }
        prepareCollapsible.classList.remove('hidden');
      } else {
        const buildFields = backdrop.querySelector('#repo-build-fields');
        if (prepareLabel) prepareLabel.textContent = '准备脚本（构建阶段，可选）';
        if (prepareHint) prepareHint.textContent = '在源码目录执行，用于安装依赖与构建（对应 CI 的 build 阶段）';
        if (buildFields && prepareInlineHost.parentNode !== buildFields && prepareInlineHost.parent !== buildFields) {
          prepareInlineHost.remove();
          buildFields.append(prepareInlineHost);
        }
        prepareCollapsible.classList.add('hidden');
      }
    };

    const applyMethodUI = () => {
      const method = getEffectiveMethod();
      const repoFree = REPO_FREE_METHODS.includes(method);
      backdrop.dataset.taskSourceMode = repoFree ? 'compose_inline' : 'git';

      // 同步顶层来源模式卡片选中态与部署方式下拉可见性。
      backdrop.querySelectorAll('[data-source-mode]').forEach((btn) => {
        const isCurrent = repoFree ? btn.dataset.sourceMode === 'compose_inline' : btn.dataset.sourceMode === 'git';
        btn.classList.toggle('active', isCurrent);
        btn.setAttribute('aria-pressed', String(isCurrent));
      });
      backdrop.querySelector('#method-select-wrap')?.classList.toggle('hidden', repoFree);
      backdrop.querySelector('#compose-inline-banner')?.classList.toggle('hidden', !repoFree);

      // 方式专属字段显隐。
      let hasMethodCoreFields = false;
      backdrop.querySelectorAll('[data-method-field]').forEach((field) => {
        const show = field.dataset.methodField.split(' ').includes(method);
        field.classList.toggle('hidden', !show);
        if (show) hasMethodCoreFields = true;
      });
      backdrop.querySelector('#method-core-section')?.classList.toggle('hidden', !hasMethodCoreFields);
      const coreTitle = backdrop.querySelector('#method-core-title');
      if (coreTitle) {
        coreTitle.textContent = repoFree ? 'Compose 编排文件' : `${methodLabel(method)} 配置`;
      }

      // 仅仓库方式才展示的区块（打包路径等）。
      backdrop.querySelectorAll('[data-repo-only]').forEach((section) => {
        section.classList.toggle('hidden', repoFree);
      });
      const buildTitle = backdrop.querySelector('#build-stage-title');
      if (buildTitle) buildTitle.classList.toggle('hidden', repoFree);
      relocatePrepareScript(repoFree);

      // 发布目录与保留版本数：artifact 与 compose_inline 无此概念。
      const hideRelease = method === 'artifact' || repoFree;
      backdrop.querySelector('#release-section')?.classList.toggle('hidden', hideRelease);
      backdrop.querySelectorAll('[data-release-field]').forEach((field) => {
        field.classList.toggle('hidden', hideRelease);
      });
      const targetDirHint = backdrop.querySelector('#target-dir-hint');
      if (targetDirHint) {
        if (method === 'docker' || method === 'docker_compose') {
          targetDirHint.textContent = '暂存源码的发布目录根路径（留空使用数据目录）；该方式不切换 current 软链';
        } else if (method === 'rsync') {
          targetDirHint.textContent = '可选：配置后会在本机保留发布目录并更新 current 软链；留空使用数据目录';
        } else if (method === 'script') {
          targetDirHint.textContent = '仅在配置了打包路径时用于存放发布目录；留空使用数据目录';
        } else {
          targetDirHint.textContent = '发布目录与 current 软链会放在这里；留空使用数据目录';
        }
      }

      // 回滚脚本：仅对支持本地版本目录回滚的方式显示（存量任务若已有内容则保留可见）。
      const currentRollbackVal = value('#f-rollback_script');
      const showRollback = !repoFree && (ROLLBACK_METHODS.includes(method) || (initialHasLegacyRollback && Boolean(currentRollbackVal)));
      backdrop.querySelector('#rollback-section')?.classList.toggle('hidden', !showRollback);

      // 动态更新脚本与打包路径提示文案。
      const deployScriptHint = backdrop.querySelector('#deploy-script-hint');
      if (deployScriptHint) {
        deployScriptHint.textContent = method === 'script'
          ? '必填：在源码目录执行，完全控制本次发布过程'
          : '可选：在切换 current 软链后执行（例如清理缓存或平滑重载）';
      }
      const artifactHint = backdrop.querySelector('#artifact-paths-hint');
      if (artifactHint) {
        artifactHint.innerHTML = method === 'artifact'
          ? '<strong>核心字段</strong>：每行一条，支持通配符（如 <code class="code-inline">dist/**</code>），决定最终 <code class="code-inline">.tar.gz</code> 产物包含哪些文件；留空则打包整个仓库'
          : '每行一条，支持通配符（如 <code class="code-inline">dist/**</code>）。决定哪些文件进入发布目录与产物包；留空则打包整个仓库';
      }
      const envHint = backdrop.querySelector('#env-vars-hint');
      if (envHint) {
        envHint.innerHTML = (method === 'compose_inline' || method === 'docker_compose')
          ? '每行一条 <code class="code-inline">KEY=value</code>（支持直接粘贴 <code class="code-inline">.env</code>，自动忽略 <code class="code-inline">#</code> 注释与 <code class="code-inline">export </code>）。部署时将自动以 <code class="code-inline">0600</code> 权限生成 <code class="code-inline">.env</code> 文件供 Compose 读取。'
          : '每行一条 <code class="code-inline">KEY=value</code>（支持直接粘贴 <code class="code-inline">.env</code>，自动忽略 <code class="code-inline">#</code> 注释与 <code class="code-inline">export </code>）。部署时自动注入到准备脚本与部署脚本进程环境中。';
      }

      const required = METHOD_REQUIRED[method] || [];
      METHOD_FIELD_ALL.forEach((id) => {
        const mark = backdrop.querySelector('.req-' + id);
        if (mark) mark.classList.toggle('hidden', !required.includes(id));
      });
      const desc = backdrop.querySelector('#method-desc');
      if (desc) desc.textContent = METHOD_DESCRIPTIONS[method] || '';

      // 代码源标签页与面板显隐（绝不在非 source 页误取消隐藏 sourcePanel）。
      const sourceTab = backdrop.querySelector('[data-form-tab="source"]');
      if (sourceTab) sourceTab.classList.toggle('hidden', repoFree);
      const sourcePanel = backdrop.querySelector('[data-form-panel="source"]');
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
          ? '回滚切换软链后在目标发布目录执行，随后重启服务 ' + (value('#f-service_name') || '(尚未填写服务名)')
          : '回滚切换 current 软链后在目标发布目录执行';
      }
      updateHostHint();
      renderSummary();
    };

    methodSelect.addEventListener('change', () => {
      sourceMode = 'git';
      applyMethodUI();
    });
    backdrop.querySelectorAll('[data-source-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetMode = btn.dataset.sourceMode === 'compose_inline' ? 'compose_inline' : 'git';
        if (sourceMode === targetMode) return;
        sourceMode = targetMode;
        tabDirty.basic = true;
        formDirty = true;
        applyMethodUI();
      });
    });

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
            tabDirty.build = true;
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

    const applyScheduleHint = () => {
      hint.textContent = typeSelect.value === 'interval'
        ? '间隔格式：30s / 15m / 6h / 2d（最小 30 秒）'
        : 'Cron 格式：分 时 日 月 周，例如 0 */6 * * *（按 UTC 时间计算）';
    };

    let lastInterval = typeSelect.value === 'interval' ? exprInput.value : (scheduleDefaults.interval || '1h');
    let lastCron = typeSelect.value === 'cron' ? exprInput.value : (scheduleDefaults.cron || '0 * * * *');
    let currentType = typeSelect.value;

    const refreshPreview = AD.debounce(async () => {
      const schedOn = backdrop.querySelector('#f-schedule_enabled')?.checked !== false;
      if (!schedOn) {
        preview.textContent = '定时触发已停用；开启后将按上方表达式自动排期';
        return;
      }
      const type = typeSelect.value;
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
      applyScheduleHint();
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
    applyScheduleHint();
    syncSwitchMuting();
    refreshPreview();
    renderSummary();
    const initialTab = openOpts.tab && TAB_KEYS.includes(openOpts.tab)
      ? (REPO_FREE_METHODS.includes(getEffectiveMethod()) && openOpts.tab === 'source' ? 'basic' : openOpts.tab)
      : 'basic';
    activateTab(initialTab);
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
    const deployMethod = backdrop.dataset.taskSourceMode === 'compose_inline'
      ? 'compose_inline'
      : value('#f-deploy_method');
    const repoFree = REPO_FREE_METHODS.includes(deployMethod);
    const skipMain = checked('#f-skip_if_no_changes');
    const webhookForce = checked('#f-webhook_force_deploy');

    const payload = {
      name: backdrop.querySelector('#f-name').value,
      description: value('#f-description'),
      repo_url: repoFree ? '' : value('#f-repo_url'),
      repo_branch: repoFree ? '' : value('#f-repo_branch'),
      repo_subdir: repoFree ? '' : value('#f-repo_subdir'),
      git_depth: repoFree ? 1 : Number(value('#f-git_depth') || 1),
      schedule_type: value('#f-schedule_type') || 'interval',
      schedule_expression: value('#f-schedule_expression') || '1h',
      enabled: checked('#f-enabled'),
      schedule_enabled: checked('#f-schedule_enabled'),
      webhook_enabled: checked('#f-webhook_enabled'),
      deploy_method: deployMethod,
      host_id: value('#f-host_id') ? Number(value('#f-host_id')) : null,
      artifact_paths: repoFree ? '' : value('#f-artifact_paths'),
      target_dir: (repoFree || deployMethod === 'artifact') ? '' : value('#f-target_dir'),
      keep_releases: (repoFree || deployMethod === 'artifact') ? 0 : Number(value('#f-keep_releases') || 0),
      prepare_script: backdrop.querySelector('#f-prepare_script').value,
      deploy_script: backdrop.querySelector('#f-deploy_script').value,
      rollback_script: (repoFree || deployMethod === 'artifact') ? '' : backdrop.querySelector('#f-rollback_script').value,
      service_name: value('#f-service_name'),
      docker_image: value('#f-docker_image'),
      docker_command: backdrop.querySelector('#f-docker_command').value,
      docker_compose_file: value('#f-docker_compose_file'),
      compose_content: backdrop.querySelector('#f-compose_content').value,
      rsync_target: value('#f-rsync_target'),
      rsync_options: value('#f-rsync_options'),
      env_vars: backdrop.querySelector('#f-env_vars').value,
      timeout_seconds: Number(value('#f-timeout_seconds') || 1800),
      notify_webhook: value('#f-notify_webhook'),
      skip_if_no_changes: repoFree ? false : skipMain,
      webhook_skip_if_no_changes: repoFree ? false : (skipMain ? !webhookForce : false),
    };

    const relevant = new Set(METHOD_FIELD_IDS[payload.deploy_method] || []);
    for (const id of METHOD_FIELD_ALL) {
      if (!relevant.has(id)) payload[id] = '';
    }

    if (repoFree) {
      payload.credential_id = null;
      if (options.isEdit && options.hasToken) payload.clear_token = true;
    } else {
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
    }

    const runOnCreate = backdrop.querySelector('#f-run_on_create');
    if (runOnCreate && !options.isEdit) payload.run_on_create = runOnCreate.checked;

    return payload;
  }
})(window.AD);
