# AutoDeploy

[![CI](https://github.com/j9kkk/auto-deploy/actions/workflows/ci.yml/badge.svg)](https://github.com/j9kkk/auto-deploy/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/j9kkk/auto-deploy)](https://github.com/j9kkk/auto-deploy/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

从 GitHub / Git 仓库自动拉取代码、构建并部署到本机或远程 Linux 主机的自托管常驻服务，内置零构建的原生 JS Web 控制台。
支持多任务定时调度与 Webhook 触发、多种部署方式、SSH 远程主机管理、宿主机与容器监控、自动备份与云端同步，以及面板内一键升级。

## 目录

- [核心功能](#核心功能)
- [部署方式](#部署方式)
- [快速开始](#快速开始)
- [配置说明](#配置说明)
- [升级、回滚与备份](#升级回滚与备份)
- [工作原理与数据目录](#工作原理与数据目录)
- [故障排查](#故障排查)
- [本地开发与自检](#本地开发与自检)
- [参与贡献](#参与贡献)

## 核心功能

### 任务调度与 Webhook 触发

- **代码源与构建**：支持 HTTPS / SSH / Git / 本地路径仓库、指定分支、子目录、浅克隆深度与提交变更检测；支持环境变量粘贴与 `.env` 文件导入。
- **三开关独立控制与变更检测**：任务总开关关闭后，定时与 Webhook 均不触发（手动运行不受影响）；定时调度（固定间隔 `30s`～`2d` 或标准 5 段 Cron）与 Webhook 各自拥有独立开关。代码变更检测策略独立于触发开关（自动触发无变化默认跳过，可单独开启「Webhook 触发时强制部署」；手动点击「运行」始终强制执行）。
- **Webhook 触发**：每个任务自带独立随机令牌的触发地址（支持 GET / POST 与一键复制 `curl` 命令），可直接接入 GitHub / Gitee Webhook 或外部自动化流水线；支持一键重置令牌，旧地址立即失效。
- **运行控制**：支持立即运行、实时日志流（关键字过滤与换行切换）、取消运行、历史版本回滚与任务配置导出。

### 远程主机与凭据

- **远程主机（SSH）**：集中管理多台远程 Linux 目标主机（仅支持免口令 SSH 密钥认证，私钥仅在连接期间写入临时文件并在结束后清理），支持保存前测试 SSH 登录与表单内快捷新建凭据；任务可一键指定部署到某台主机，未指定时在本机执行。
- **凭据管理**：集中托管 HTTPS 访问令牌与 SSH 私钥并供多任务复用；支持一键生成 SSH 密钥对（附指纹与分步配置指引）、在线测试可用性，以及仓库协议与凭据类型冲突的实时提示与自动转换。密钥永不回传浏览器，也不写入命令行或日志。

### 监控、备份与云同步

- **系统与任务监控**：实时采集宿主机与 Docker 容器的 CPU、内存、磁盘 I/O 与网络带宽曲线（支持 `1小时` / `24小时` / `7天` 切换与暂停刷新）；点击任务可侧滑查看关联容器状态及实时日志（支持复制与下载）。
- **数据备份与恢复**：支持手动创建快照、按间隔或 Cron 定时自动备份、本地下载与拖拽上传恢复（全库恢复前执行完整性校验并要求输入 `RESTORE` 二次强确认）；支持同步至 **WebDAV** 或 **rclone** 云端存储并按保留份数自动轮转。

### 控制台与安全

- **现代化控制台**：桌面端采用左侧可折叠分组侧边栏（**部署**：总览 / 任务 / 运行记录；**基础设施**：主机 / 凭据；**运维与系统**：监控 / 备份 / 设置），移动端自动切换为左滑抽屉；支持深色 / 浅色主题切换。
- **总览大盘**：整合任务与运行状态、14 天 / 30 天趋势图、任务排行、近期运行与存储占用概览（支持一键清理旧数据），各项指标可直接点击下钻。
- **展示时区**：按「设置 → 常规 → 时间与展示 → 展示时区」统一渲染运行记录、监控曲线、操作日志与下次执行时间，默认北京时间 `Asia/Shanghai`，容器内无需修改系统时区。
- **操作日志**：记录操作人、动作、来源 IP 与归属地（公网地址联网解析为「国家 省份 城市 · 运营商」，内网与 Docker 网桥地址仅本地标注、不外发，解析可关闭），支持按动作筛选、关键字搜索与按展示时区导出 CSV。
- **安全机制**：PBKDF2 口令哈希、登录失败限流与会话管理、全站严格 `default-src 'self'` CSP（无外部 CDN，完全离线可用）、路径校验防越界、子进程独立进程组终止、日志凭据统一脱敏。

## 部署方式

除「Compose 内容直填」外，每种方式都会自动打包一份 `.tar.gz` 构建产物供下载：

| 方式 | 说明 |
|------|------|
| 仅打包 | 只拉取、构建并打包产物，不执行发布 |
| 自定义脚本 | 完全由自定义部署脚本控制发布流程 |
| 发布目录 + 软链 | 打包到 `releases/<时间戳>-<commit>`，原子切换 `current` 软链 |
| 发布 + systemd | 切换软链后重启指定 systemd 服务并校验状态 |
| Docker | 构建镜像，可选执行容器更新命令 |
| Docker Compose | 执行 `docker compose up -d --build`，支持自动生成 `.env` 与中文故障诊断 |
| Compose 内容直填 | 直接编辑 `docker-compose.yml` 正文并启动，**不拉取仓库**、不构建镜像 |
| rsync | 把发布目录同步到远端或本地目标路径 |

### Docker Compose 增强特性

- **自动生成 `.env`**：若任务配置了环境变量且发布目录（或 Compose 文件所在子目录）缺少 `.env`，在启动前自动以 `0600` 权限生成；构建产物包 `.tar.gz` 保持干净，不混入密钥。
- **常见报错中文诊断**：自动识别缺失 `env_file`、宿主机端口占用（含冲突端口号）、镜像拉取无权限、Docker 守护进程未启动、磁盘空间不足等异常并给出可操作提示。

### Compose 内容直填

用于部署**不来自 Git 仓库**的容器服务：在任务中直接粘贴 `docker-compose.yml` 正文，保存后每次运行先 `docker compose pull` 再 `up`。这类任务无需填写仓库地址，也不依赖 `git` / `tar`。Compose 文件与容器挂载数据统一存放在 `data/persistent/task-<id>/`（远程主机为 `<主机 base_dir>/persistent/<任务名>/`），相对路径挂载（如 `./data`）跨部署稳定，升级不会清空数据。

使用要点：

- 使用 `latest` 等浮动标签时建议在内容中加上 `pull_policy: always`（部署过程也会显式执行 `pull`）。
- 该方式没有版本化发布目录，**不支持回滚**；如需回退请改回旧版配置后重新运行。
- 私有镜像仓库暂不支持在任务内配置认证，请使用公开镜像或在宿主机预先执行 `docker login`。
- `persistent/` 存放容器业务数据，与其他发布产物区分管理：
  - 系统备份**自动包含**它（无需额外勾选），恢复时一并还原；
  - 删除任务时**默认保留**并在界面提示路径，确认一并删除请传 `purge_data=true`。

## 快速开始

### 一键脚本安装（推荐）

一条命令完成部署。脚本会自动检测环境并安装缺失的 Docker 组件，创建 `/opt/auto-deploy`，下载 `docker-compose.yml` 并从 GHCR 拉取官方镜像启动——无需克隆仓库、无需本地构建：

```bash
curl -fsSL https://raw.githubusercontent.com/j9kkk/auto-deploy/main/scripts/bootstrap.sh | bash
```

### 手动 Docker Compose 部署

```bash
sudo mkdir -p /opt/auto-deploy && cd /opt/auto-deploy
sudo curl -fsSLo docker-compose.yml \
  https://raw.githubusercontent.com/j9kkk/auto-deploy/main/docker-compose.yml
docker compose pull && docker compose up -d
```

### 首次登录与常用命令

首次启动会自动创建 `admin` 管理员账号，初始密码仅打印一次：

```bash
docker compose logs autodeploy | grep -A 3 "首次启动"
```

浏览器访问 `http://<服务器IP>:8770/` 登录即可使用。安装目录下的常用维护命令：

```bash
docker compose logs -f autodeploy   # 查看实时日志
docker compose restart autodeploy   # 重启服务
docker compose down                 # 停止服务（数据卷保留）
docker compose down -v              # 停止并删除数据卷（谨慎）
```

### 从源码本地构建运行

```bash
git clone https://github.com/j9kkk/auto-deploy.git
cd auto-deploy
docker compose up --build -d
```

## 配置说明

### 环境变量

所有系统设置均支持通过 `AUTODEPLOY_` + 大写配置名覆写（例如 `AUTODEPLOY_MAX_GLOBAL_WORKERS`），优先级为：**环境变量 > `data/config.json`（界面设置）> 内置默认值**。

常用部署变量（可在执行一键脚本前 `export`，或写入安装目录下的 `.env`）：

| 变量 | 说明 |
|------|------|
| `AUTODEPLOY_PORT` | 对外监听端口，默认 `8770` |
| `AUTODEPLOY_VERSION` | 锁定部署版本（如 `v0.5.0`），同步锁定 compose 文件与镜像 tag（`0.5.0`）；默认跟随 `latest`（指向最新正式发布版本） |
| `AUTODEPLOY_IMAGE` | 自定义镜像仓库地址（如 `<registry>/auto-deploy`），适用于 GHCR 访问受限环境 |
| `AUTODEPLOY_COMPOSE_FILE` | 离线安装时指定本地 `docker-compose.yml` 路径（镜像需提前 `docker load` 导入） |
| `AUTODEPLOY_MOUNT_DOCKER_SOCKET` | 设为 `0` 可关闭一键脚本自动挂载宿主机 Docker socket |

### 部署 Docker 应用与面板内升级挂载

一键脚本**默认已自动生成** `docker-compose.override.yml`，挂载宿主机 Docker socket（自动检测 `docker` 组 GID）与安装目录（升级时不会覆盖你的自定义 override）。注意：`docker` 组权限等价于宿主机 `root`，请勿将控制台直接暴露到公网。

未使用一键脚本的手动部署，如需启用 Docker 部署方式或面板内一键升级，请自行创建：

```yaml
# /opt/auto-deploy/docker-compose.override.yml
services:
  autodeploy:
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      # 面板内一键升级必需：安装目录必须同路径挂载进容器，
      # 否则面板无法改写宿主机 .env 中的镜像版本
      - /opt/auto-deploy:/opt/auto-deploy
    group_add:
      - "999"   # 宿主机 docker 组 GID：stat -c %g /var/run/docker.sock
```

### 反向代理与外网访问地址

- 反向代理配置示例见 [deploy/nginx.conf.example](deploy/nginx.conf.example)。
- 启用 HTTPS 后，前往「设置 → 常规 → 安全与通知」勾选「信任反向代理的 X-Forwarded-For」与「仅通过 HTTPS 发送会话 Cookie」（后者切勿在纯 HTTP 环境下开启，否则无法登录）。
- Webhook 触发地址按 **外网访问地址 → 反代转发头（`X-Forwarded-Proto` / `X-Forwarded-Host`）→ 请求自身地址** 的优先级生成。若反代已终止 TLS 但未透传转发头，在「设置 → 常规 → 安全与通知 → 外网访问地址」填写 `https://你的域名` 即可立即生效。

## 升级、回滚与备份

### 面板内一键升级与回退（推荐）

前往控制台 **「设置 → 系统信息」** 即可在线检查新版本、执行一键升级并自动验证重启后的版本与前端资源，也支持按历史版本号直接回退。

> 面板内一键升级要求安装目录已同路径挂载进容器（0.3.3 起由一键脚本自动写入 `docker-compose.override.yml`）。若实例安装自 0.3.2 及更早版本，请先重跑一次一键脚本完成过渡，之后即可直接在面板内升级。

### 命令行升级与回滚

- **升级**：重复执行一键脚本，或在安装目录执行 `docker compose pull && docker compose up -d`（数据卷不受影响）。
- **回滚**：使用 `AUTODEPLOY_VERSION=v旧版本号` 重跑脚本，或修改 `.env` 中的 `AUTODEPLOY_IMAGE_TAG` 后执行 `docker compose up -d`。

### 数据备份

- **推荐方式**：在控制台 **「备份」** 页手动创建快照、下载/上传恢复，或在「自动备份与云同步」中启用定时自动备份与 WebDAV / rclone 云端同步。
- **宿主机手动归档**：所有数据保存在 Docker 数据卷 `auto-deploy_autodeploy-data` 中，也可直接打包：

```bash
docker run --rm -v auto-deploy_autodeploy-data:/data -v "$PWD":/backup \
  alpine tar czf /backup/autodeploy-data.tgz -C /data .
```

## 工作原理与数据目录

单次部署流水线：

```
环境检查 → 拉取代码 → 变更检测 → 准备脚本(构建) → 暂存发布目录 → 打包 → 部署 → 清理旧版本
```

- **变更检测**：比对提交哈希，自动触发在代码无变化时默认跳过（可勾选「Webhook 触发时强制部署」例外；手动点击运行始终强制执行）。
- **原子发布**：通过软链 + `os.replace` 原子切换，任何步骤失败都不影响当前线上版本。
- **工作副本复用**：`workspaces/task-N` 增量拉取，每次 `reset --hard` + `clean -fdx`。
- **脚本环境变量**：部署脚本自动注入 `AUTODEPLOY_RELEASE_DIR`、`AUTODEPLOY_COMMIT` 等变量，便于编写通用脚本。
- **进程组终止与脱敏**：子进程以独立进程组启动，取消或超时终止整组；URL 凭据、Token、`Authorization` 头写日志前统一脱敏。

容器内 `/app/data` 目录布局：

| 路径 | 说明 |
|------|------|
| `autodeploy.db` | SQLite 数据库（WAL 模式） |
| `config.json` | 界面保存的运行时配置 |
| `workspaces/` | Git 工作副本 |
| `releases/` | 历史发布版本目录 |
| `artifacts/` | `.tar.gz` 打包产物 |
| `logs/` | 运行日志文件 |
| `persistent/` | 「Compose 内容直填」任务配置与持久化数据 |
| `backups/` | 本地备份快照归档 |

## 故障排查

服务本身异常可运行 `docker compose logs -f autodeploy`；单次部署失败可在「运行记录」查看对应日志。

| 现象 | 常见原因与处理 |
|------|----------------|
| `git 操作失败：远程分支不存在` | 分支名填写有误，或目标仓库默认分支为 `master` |
| `Cannot connect to the Docker daemon` | 未挂载宿主机 Docker socket，见「部署 Docker 应用与面板内升级挂载」 |
| `打包路径未匹配到任何文件` | 打包路径相对的是「仓库子目录」，确认构建步骤已输出目标产物 |
| 任务一直被跳过 | 仓库提交确实无变化，或需关闭对应触发方式的「代码无变化时跳过」 |

- **凭据失效**：在「凭据」页点击「测试」并输入仓库地址即可验证；SSH 地址应为 `git@github.com:owner/repo.git`（若与凭据类型冲突，任务表单也支持一键转换）。点击凭据页右上角「怎么获取？」可查看内置分步指引。
- **忘记管理员密码**：删除用户表后重启容器，服务会重新生成一次性初始密码：

```bash
docker compose exec autodeploy python -c "import sqlite3; sqlite3.connect('/app/data/autodeploy.db').execute('DELETE FROM users')"
docker compose restart autodeploy
docker compose logs autodeploy | grep -A 3 "首次启动"
```

- **磁盘占用过大**：在「总览 → 存储占用」点击「立即清理」，或在「设置 → 常规 → 数据保留」调小保留上限。清理机制永远不会删除当前正在使用的发布版本。

## 本地开发与自检

```bash
# 本地启动开发服务（自动创建 .venv，默认监听 127.0.0.1:8770）
./run.sh

# 静态检查、前端回归与完整自检（不依赖 pytest，不访问公网）
.venv/bin/python -m pyflakes app/ tests/
for f in web/assets/js/*.js tests/*.js; do node --check "$f"; done
node tests/task-ui.js && node tests/selfupdate-ui.js
.venv/bin/python tests/selfcheck.py
```

自检覆盖调度表达式、密码与会话安全、路径校验、发布与软链原子性、本地 Git 克隆与变更检测、命令执行与取消、数据库仓储层、完整 API 端到端流程与调度器行为，可在裸服务器直接运行。

技术栈与设计原则：
- **后端**：Python 3.10+、FastAPI + Uvicorn、SQLite（WAL）；除 Web 框架外全部使用标准库。
- **前端**：原生 HTML / CSS / JavaScript，按域模块化组织于 `web/assets/css/` 与 `web/assets/js/`，零框架、零构建步骤、零外部 CDN。
- **许可证**：[MIT](LICENSE)。

## 参与贡献

欢迎提交 Issue 与 Pull Request，提交前请阅读 [贡献指南](CONTRIBUTING.md)，版本变更见 [CHANGELOG.md](CHANGELOG.md)。
如发现安全漏洞，请勿在公开 Issue 中披露，请通过 [私密安全报告渠道](https://github.com/j9kkk/auto-deploy/security/advisories/new) 反馈。
