"""Request validation for the API.

Validation lives here rather than in the route handlers so that every rule has
one home and can be unit-tested directly.  Each ``validate_*`` function returns
``(cleaned_payload, errors)``: an empty error list means the payload is safe to
store.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Mapping

from . import deployer, gitops
from .config import Settings
from .publicurl import normalize_base_url
from .schedule import describe_schedule, validate_schedule
from .security import password_problem

USERNAME_RE = re.compile(r"^[A-Za-z0-9._@-]{3,64}$")
TASK_NAME_MAX = 80
TASK_NAME_RE = re.compile(r"[A-Za-z_]{1,80}")
SCRIPT_MAX = 200_000
# compose 正文上限：比脚本更宽，但仍要防止一次请求塞进巨量内容。
COMPOSE_CONTENT_MAX = 200_000

DEPLOY_METHODS = set(deployer.DEPLOY_METHODS)
SCHEDULE_TYPES = {"manual", "interval", "cron"}
# 部署源：从仓库拉取，或从任务快照包还原。
TASK_SOURCE_MODES = {"git", "snapshot"}
# 数据源类型：宿主机绑定路径、Docker 命名卷、容器内路径。
DATA_SOURCE_TYPES = {"bind", "volume", "container_path"}


class ValidationError(Exception):
    """Raised when a payload cannot be coerced into something storable."""

    def __init__(self, errors: Mapping[str, str] | list[str]) -> None:
        if isinstance(errors, Mapping):
            self.errors: dict[str, str] = {str(k): str(v) for k, v in errors.items()}
        else:
            self.errors = {f"field{index}": str(item) for index, item in enumerate(errors)}
        super().__init__("; ".join(f"{k}: {v}" for k, v in self.errors.items()))

    def to_dict(self) -> dict[str, Any]:
        return {"message": "参数校验失败", "errors": self.errors}


def _clean_str(value: Any, *, limit: int = 500) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    return text[:limit]


def _resolved_method(payload: Mapping[str, Any], existing: Mapping[str, Any]) -> str:
    """本次请求生效的部署方式：新提交的优先，否则沿用既有值。"""
    raw = payload.get("deploy_method")
    if raw is None or raw == "":
        raw = existing.get("deploy_method") or "script"
    return str(raw).strip().lower()


def _clean_int(value: Any, default: int, *, low: int, high: int) -> int:
    if value in (None, ""):
        return default
    try:
        number = int(value)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, number))


def _clean_bool(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    text = str(value).strip().lower()
    if text in {"1", "true", "yes", "on"}:
        return True
    if text in {"0", "false", "no", "off", ""}:
        return False
    return default


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------

def validate_login(payload: Mapping[str, Any]) -> dict[str, str]:
    errors: dict[str, str] = {}
    username = _clean_str(payload.get("username"), limit=64)
    password = str(payload.get("password") or "")
    if not username:
        errors["username"] = "请输入用户名"
    if not password:
        errors["password"] = "请输入密码"
    if len(password) > 4096:
        errors["password"] = "密码长度异常"
    if errors:
        raise ValidationError(errors)
    return {"username": username, "password": password}


def validate_password_change(payload: Mapping[str, Any]) -> dict[str, str]:
    errors: dict[str, str] = {}
    current = str(payload.get("current_password") or "")
    new_password = str(payload.get("new_password") or "")
    confirm = str(payload.get("confirm_password") or "")
    if not current:
        errors["current_password"] = "请输入当前密码"
    if not new_password:
        errors["new_password"] = "请输入新密码"
    elif confirm and new_password != confirm:
        errors["confirm_password"] = "两次输入的新密码不一致"
    else:
        problem = password_problem(new_password)
        if problem:
            errors["new_password"] = problem
    if new_password and new_password == current:
        errors["new_password"] = "新密码不能与当前密码相同"
    if errors:
        raise ValidationError(errors)
    return {"current_password": current, "new_password": new_password}


# ---------------------------------------------------------------------------
# Tasks
# ---------------------------------------------------------------------------

def validate_task_payload(
    payload: Mapping[str, Any], *, partial: bool = False, existing: Mapping[str, Any] | None = None
) -> dict[str, Any]:
    """Validate a task create/update body.

    With ``partial=True`` (a PATCH-style update) only the keys present in the
    payload are validated, and absent keys are left untouched — which is what
    lets the UI save a form that deliberately omits the git token.
    """
    existing = dict(existing or {})
    errors: dict[str, str] = {}
    out: dict[str, Any] = {}

    def has(key: str) -> bool:
        return key in payload

    # --- identity ------------------------------------------------------
    if has("name") or not partial:
        name = payload.get("name", existing.get("name"))
        # 旧名称只允许原样保留；新增和实际改名不做类型转换、裁剪或截断。
        if not isinstance(name, str):
            errors["name"] = "任务名必须是字符串"
        elif not name:
            errors["name"] = "任务名不能为空"
        elif not (partial and name == existing.get("name")) and not TASK_NAME_RE.fullmatch(name):
            errors["name"] = f"任务名需为 1-{TASK_NAME_MAX} 位英文字母或下划线，不区分大小写；说明请填写备注"
        out["name"] = name
    if has("description") or not partial:
        out["description"] = _clean_str(
            payload.get("description", existing.get("description", "")), limit=2000
        )

    # --- repository ----------------------------------------------------
    repo_free = _resolved_method(payload, existing) in deployer.REPO_FREE_METHODS
    if has("repo_url") or not partial:
        repo_url = _clean_str(payload.get("repo_url") if has("repo_url") else existing.get("repo_url"), limit=1000)
        # 不依赖仓库的部署方式（compose 内容直填）没有代码可拉，仓库地址留空是
        # 合法状态；其它方式仍然必须填写。
        if repo_url or not repo_free:
            problem = gitops.validate_repo_url(repo_url)
            if problem:
                errors["repo_url"] = problem
        out["repo_url"] = "" if repo_free and not repo_url else repo_url
    if has("repo_branch") or not partial:
        raw_branch = payload.get("repo_branch") if has("repo_branch") else existing.get("repo_branch")
        if repo_free and not _clean_str(raw_branch, limit=200):
            out["repo_branch"] = ""
        else:
            branch = _clean_str(raw_branch or "main", limit=200)
            problem = gitops.validate_branch(branch)
            if problem:
                errors["repo_branch"] = problem
            out["repo_branch"] = branch
    if has("repo_subdir") or not partial:
        subdir = _clean_str(payload.get("repo_subdir", existing.get("repo_subdir", "")), limit=500)
        if subdir:
            problem = deployer.validate_relative_path(subdir, field_name="仓库子目录")
            if problem:
                errors["repo_subdir"] = problem
        out["repo_subdir"] = subdir.strip("/")
    if has("git_depth") or not partial:
        out["git_depth"] = _clean_int(
            payload.get("git_depth", existing.get("git_depth", 1)), 1, low=0, high=10_000
        )
    if has("git_username") or not partial:
        out["git_username"] = _clean_str(
            payload.get("git_username", existing.get("git_username", "")), limit=200
        )
    if has("credential_id") or not partial:
        raw_cred = payload.get("credential_id", existing.get("credential_id"))
        if raw_cred in (None, "", 0, "0"):
            out["credential_id"] = None
        else:
            try:
                out["credential_id"] = int(raw_cred)
            except (TypeError, ValueError):
                errors["credential_id"] = "凭据选择无效"
    if has("git_token"):
        token = _clean_str(payload.get("git_token"), limit=2000)
        # An empty value that is explicitly sent means "keep what is stored",
        # so clearing a token requires the separate clear_token flag.
        if token or _clean_bool(payload.get("clear_token"), False):
            out["git_token"] = token
    elif _clean_bool(payload.get("clear_token"), False):
        # 前端勾选「清除已保存的令牌」时只提交 clear_token 标志、不带
        # git_token 键；此前会因缺少该键被忽略，保存成功但令牌仍在。
        out["git_token"] = ""
    elif not partial:
        out["git_token"] = ""

    # --- schedule -------------------------------------------------------
    if has("schedule_type") or not partial:
        schedule_type = _clean_str(
            payload.get("schedule_type") or existing.get("schedule_type") or "interval", limit=20
        ).lower()
        if schedule_type not in SCHEDULE_TYPES:
            errors["schedule_type"] = f"调度类型必须是 {sorted(SCHEDULE_TYPES)} 之一"
        out["schedule_type"] = schedule_type
    if has("schedule_expression") or not partial:
        expression = _clean_str(
            payload.get("schedule_expression", existing.get("schedule_expression", "1h")),
            limit=200,
        )
        out["schedule_expression"] = expression
    if has("enabled") or not partial:
        # 任务总开关：关闭后定时与 Webhook 都不触发，手动运行不受影响。
        out["enabled"] = _clean_bool(payload.get("enabled", existing.get("enabled", True)), True)
    if has("schedule_enabled") or not partial:
        out["schedule_enabled"] = _clean_bool(
            payload.get("schedule_enabled", existing.get("schedule_enabled", True)), True
        )
    if has("webhook_enabled") or not partial:
        out["webhook_enabled"] = _clean_bool(
            payload.get("webhook_enabled", existing.get("webhook_enabled", True)), True
        )

    # Only a full schedule pair can be checked; a partial update checks the
    # merged result so a schedule type change without an expression still fails.
    merged_type = out.get("schedule_type", existing.get("schedule_type", "interval"))
    merged_expr = out.get("schedule_expression", existing.get("schedule_expression", "1h"))
    if merged_type in {"interval", "cron"}:
        problem = validate_schedule(merged_type, merged_expr)
        if problem:
            key = "schedule_expression" if "schedule_expression" in out else "schedule_type"
            errors.setdefault(key, problem)

    # --- deploy ---------------------------------------------------------
    if has("deploy_method") or not partial:
        method = _clean_str(
            payload.get("deploy_method") or existing.get("deploy_method") or "script", limit=40
        ).lower()
        if method not in DEPLOY_METHODS:
            errors["deploy_method"] = f"部署方式必须是 {sorted(DEPLOY_METHODS)} 之一"
        out["deploy_method"] = method

    for field, label in (
        ("prepare_script", "准备脚本"),
        ("deploy_script", "部署脚本"),
        ("rollback_script", "回滚脚本"),
    ):
        if has(field) or not partial:
            script = str(payload.get(field, existing.get(field, "")) or "")
            if len(script) > SCRIPT_MAX:
                errors[field] = f"{label}过长（上限 {SCRIPT_MAX} 字符）"
            out[field] = script

    if has("artifact_paths") or not partial:
        raw_paths = payload.get("artifact_paths", existing.get("artifact_paths", ""))
        patterns = deployer.parse_path_list(raw_paths)
        for pattern in patterns:
            problem = deployer.validate_relative_path(pattern, field_name="打包路径")
            if problem:
                errors["artifact_paths"] = problem
                break
        # Stored as newline-separated text so the textarea round-trips cleanly.
        out["artifact_paths"] = "\n".join(patterns)

    if has("target_dir") or not partial:
        target = _clean_str(payload.get("target_dir", existing.get("target_dir", "")), limit=1000)
        if target and not target.startswith(("/", "~")):
            errors["target_dir"] = "目标目录必须是绝对路径（以 / 开头）"
        out["target_dir"] = target

    # 目标主机：空表示本机。存在性由 API 层校验（校验层不直连仓储），
    # 但类型必须在这里把住，否则字符串会被存进 INTEGER 列。
    if has("host_id") or not partial:
        raw_host = payload.get("host_id", existing.get("host_id"))
        if raw_host in (None, "", 0):
            out["host_id"] = None
        else:
            try:
                host_value = int(raw_host)
            except (TypeError, ValueError):
                host_value = 0
            if host_value <= 0:
                errors["host_id"] = "目标主机编号无效"
            out["host_id"] = host_value if host_value > 0 else None

    # 部署源：git = 拉取仓库；snapshot = 从任务快照还原（仓库地址可留空）。
    if has("source_mode") or not partial:
        source_mode = _clean_str(
            payload.get("source_mode") or existing.get("source_mode") or "git", limit=20
        ).lower()
        if source_mode not in TASK_SOURCE_MODES:
            errors["source_mode"] = f"部署源必须是 {sorted(TASK_SOURCE_MODES)} 之一"
        out["source_mode"] = source_mode

    # 数据源声明：快照采集时额外纳入的路径/卷。统一存成 JSON 文本，
    # 每项必须是 {type, ...} 且路径为绝对路径。
    if has("data_sources") or not partial:
        specs, problem = _normalise_data_sources(
            payload.get("data_sources", existing.get("data_sources", "[]"))
        )
        if problem:
            errors["data_sources"] = problem
        out["data_sources"] = json.dumps(specs, ensure_ascii=False)

    if has("keep_releases") or not partial:
        out["keep_releases"] = _clean_int(
            payload.get("keep_releases", existing.get("keep_releases", 5)), 5, low=0, high=1000
        )

    if has("service_name") or not partial:
        service = _clean_str(
            payload.get("service_name", existing.get("service_name", "")), limit=200
        )
        if service and not re.fullmatch(r"[A-Za-z0-9@._:\\-]+", service):
            errors["service_name"] = "服务名称包含非法字符"
        out["service_name"] = service

    if has("docker_image") or not partial:
        image = _clean_str(payload.get("docker_image", existing.get("docker_image", "")), limit=300)
        if image and not re.fullmatch(r"[A-Za-z0-9._:/@-]+", image):
            errors["docker_image"] = "镜像名称包含非法字符"
        out["docker_image"] = image

    if has("docker_command") or not partial:
        out["docker_command"] = str(
            payload.get("docker_command", existing.get("docker_command", "")) or ""
        )
    if has("docker_compose_file") or not partial:
        compose = _clean_str(
            payload.get("docker_compose_file", existing.get("docker_compose_file", "")), limit=300
        )
        if compose:
            problem = deployer.validate_relative_path(compose, field_name="compose 文件")
            if problem:
                errors["docker_compose_file"] = problem
        out["docker_compose_file"] = compose

    if has("compose_content") or not partial:
        # compose 正文原样保存（不 strip 内部内容），只拒绝超长与空内容在
        # 方式必填检查里统一处理。这里不做 YAML 解析：标准库没有解析器，
        # 真正的校验交给 docker compose 本身，报错信息也更准确。
        content = str(payload.get("compose_content", existing.get("compose_content", "")) or "")
        if len(content) > COMPOSE_CONTENT_MAX:
            errors["compose_content"] = (
                f"compose 内容不能超过 {COMPOSE_CONTENT_MAX // 1000} KB"
            )
        out["compose_content"] = content

    if has("rsync_target") or not partial:
        rsync_target = _clean_str(
            payload.get("rsync_target", existing.get("rsync_target", "")), limit=1000
        )
        if rsync_target.startswith("-"):
            errors["rsync_target"] = "rsync 目标不能以 - 开头"
        out["rsync_target"] = rsync_target

    if has("rsync_options") or not partial:
        options = _clean_str(
            payload.get("rsync_options", existing.get("rsync_options", "-az --delete")), limit=500
        )
        if "\n" in options:
            errors["rsync_options"] = "rsync 参数不能包含换行"
        out["rsync_options"] = options

    # --- runtime --------------------------------------------------------
    if has("env_vars") or not partial:
        env, env_error = _normalise_env_vars(payload.get("env_vars", existing.get("env_vars", {})))
        if env_error:
            errors["env_vars"] = env_error
        out["env_vars"] = env

    if has("timeout_seconds") or not partial:
        out["timeout_seconds"] = _clean_int(
            payload.get("timeout_seconds", existing.get("timeout_seconds", 1800)),
            1800, low=10, high=86_400,
        )
    if has("notify_webhook") or not partial:
        webhook = _clean_str(
            payload.get("notify_webhook", existing.get("notify_webhook", "")), limit=1000
        )
        if webhook and not webhook.startswith(("http://", "https://")):
            errors["notify_webhook"] = "通知地址必须以 http:// 或 https:// 开头"
        out["notify_webhook"] = webhook
    if has("skip_if_no_changes") or not partial:
        out["skip_if_no_changes"] = _clean_bool(
            payload.get("skip_if_no_changes", existing.get("skip_if_no_changes", True)), True
        )
    if has("webhook_skip_if_no_changes") or not partial:
        out["webhook_skip_if_no_changes"] = _clean_bool(
            payload.get(
                "webhook_skip_if_no_changes",
                existing.get("webhook_skip_if_no_changes", True),
            ),
            True,
        )
    if has("run_on_create") or not partial:
        out["run_on_create"] = _clean_bool(
            payload.get("run_on_create", existing.get("run_on_create", False)), False
        )

    # Method-specific required fields.
    method = out.get("deploy_method", existing.get("deploy_method", "script"))
    if not partial or "deploy_method" in payload:
        _check_method_requirements(method, out, existing, errors)
        # 互斥字段显式报错而非静默忽略：方式专属字段与当前方式不匹配时，
        # 只有在本次请求显式提交了该字段才拦截，避免误伤存量脏数据的
        # 无关编辑（与 git_token「未提交即不改」的语义一致）。
        method_labels = {
            "systemd": [("service_name", "systemd 服务名")],
            "docker": [("docker_image", "Docker 镜像名称"),
                       ("docker_command", "容器启动命令")],
            "docker_compose": [("docker_compose_file", "compose 文件路径")],
            "compose_inline": [("compose_content", "compose 内容")],
            "rsync": [("rsync_target", "rsync 目标")],
        }
        for owner_method, fields in method_labels.items():
            for field, label in fields:
                if owner_method != method and field in payload and str(payload.get(field) or "").strip():
                    errors[field] = f"部署方式为 {method} 时无需填写{label}，请清空后再保存"

    if errors:
        raise ValidationError(errors)
    return out


def _check_method_requirements(
    method: str,
    out: dict[str, Any],
    existing: Mapping[str, Any],
    errors: dict[str, str],
) -> None:
    """Ensure the fields a deploy method needs are present."""

    def value(key: str) -> str:
        return str(out.get(key, existing.get(key, "")) or "").strip()

    if method == "script" and not value("deploy_script"):
        errors["deploy_script"] = "部署方式为自定义脚本时必须填写部署脚本"
    if method == "systemd" and not value("service_name"):
        errors["service_name"] = "部署方式为 systemd 时必须填写服务名称"
    if method == "docker" and not value("docker_image"):
        errors["docker_image"] = "部署方式为 Docker 时必须填写镜像名称"
    if method == "compose_inline" and not value("compose_content"):
        errors["compose_content"] = "部署方式为 Compose 内容直填时必须填写 compose 内容"
    if method == "rsync" and not value("rsync_target"):
        errors["rsync_target"] = "部署方式为 rsync 时必须填写目标地址"


def _normalise_data_sources(raw: Any) -> tuple[list[dict[str, Any]], str | None]:
    """规范化任务的数据源声明，返回 (列表, 错误信息)。

    接受 JSON 文本或已解析的列表；每项形如
    ``{"type": "bind", "path": "/srv/app/data"}``、
    ``{"type": "volume", "name": "pgdata"}`` 或
    ``{"type": "container_path", "container": "app", "path": "/var/lib/x"}``。

    路径必须是绝对路径且不含 ``..``——这些值最终会拼进远端 shell 命令。
    """
    if raw in (None, ""):
        return [], None
    data: Any = raw
    if isinstance(raw, str):
        text = raw.strip()
        if not text or text == "[]":
            return [], None
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            return [], "数据源声明必须是 JSON 数组"
    if not isinstance(data, list):
        return [], "数据源声明必须是 JSON 数组"
    if len(data) > 50:
        return [], "数据源数量过多（上限 50）"

    cleaned: list[dict[str, Any]] = []
    for index, item in enumerate(data, start=1):
        if not isinstance(item, Mapping):
            return [], f"第 {index} 条数据源格式无效"
        kind = str(item.get("type") or "").strip().lower()
        if kind not in DATA_SOURCE_TYPES:
            return [], f"第 {index} 条数据源类型必须是 {sorted(DATA_SOURCE_TYPES)} 之一"
        entry: dict[str, Any] = {"type": kind}
        if kind in ("bind", "container_path"):
            path = str(item.get("path") or "").strip()
            if not path.startswith("/"):
                return [], f"第 {index} 条数据源路径必须是绝对路径"
            if ".." in Path(path).parts:
                return [], f"第 {index} 条数据源路径不允许包含 .."
            entry["path"] = path
        if kind == "volume":
            name = str(item.get("name") or "").strip()
            if not name:
                return [], f"第 {index} 条数据源缺少卷名称"
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.\-]{0,127}", name):
                return [], f"第 {index} 条数据源的卷名称非法"
            entry["name"] = name
        if kind == "container_path":
            container = str(item.get("container") or "").strip()
            if not container:
                return [], f"第 {index} 条数据源缺少容器名"
            entry["container"] = container
        label = str(item.get("label") or "").strip()
        if label:
            entry["label"] = label[:80]
        cleaned.append(entry)
    return cleaned, None


def _normalise_env_vars(raw: Any) -> tuple[dict[str, str], str | None]:
    """Accept a dict or ``KEY=value`` text and return a plain string map."""
    if raw in (None, ""):
        return {}, None
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return {}, None
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError:
            parsed = _parse_lines(text)
            if parsed is None:
                return {}, "环境变量格式无法解析，请使用 KEY=value 每行一条"
        # 文本路径与 JSON 对象共用同一套键名校验：界面输入走文本路径，
        # 此前会绕过变量名规则与数量上限。
        raw = parsed
    if not isinstance(raw, Mapping):
        return {}, "环境变量必须是键值对象或 KEY=value 文本"
    cleaned: dict[str, str] = {}
    for key, value in raw.items():
        name = str(key).strip()
        if not name:
            continue
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name):
            return {}, f"环境变量名非法: {name}"
        cleaned[name] = "" if value is None else str(value)
    if len(cleaned) > 200:
        return {}, "环境变量数量过多（上限 200）"
    return cleaned, None


def _parse_lines(text: str) -> dict[str, str] | None:
    """解析 ``KEY=value`` 或直接粘贴的 ``.env`` 文件内容。

    兼容真实 ``.env`` 的常见写法：
    * 空行与 ``#`` 注释行跳过；
    * 允许 ``export KEY=value`` 前缀；
    * 双引号/单引号包裹的值原样取内部，未加引号的值去掉行尾 `` # 注释``。
    """
    result: dict[str, str] = {}
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("export ") and "=" in stripped[7:]:
            stripped = stripped[7:].strip()
        if "=" not in stripped:
            return None
        key, _, value = stripped.partition("=")
        key = key.strip()
        if not key:
            return None
        val = value.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
            val = val[1:-1]
        else:
            # 未加引号的行允许出现空白后的 `#` 行尾注释（如 `PORT=8080 # http`）
            comment_idx = re.search(r"\s+#", val)
            if comment_idx:
                val = val[: comment_idx.start()].rstrip()
        result[key] = val
    return result


def describe_task_schedule(task: Mapping[str, Any]) -> str:
    return describe_schedule(
        str(task.get("schedule_type") or "manual"),
        str(task.get("schedule_expression") or ""),
    )


# ---------------------------------------------------------------------------
# 远程主机
# ---------------------------------------------------------------------------

# 主机名/地址：允许 IPv4、IPv6（含冒号）、DNS 名与带点的 FQDN。
_HOSTNAME_RE = re.compile(r"^[A-Za-z0-9_]([A-Za-z0-9_.\-]*[A-Za-z0-9_])?$|^[0-9a-fA-F:.]+$")
_SSH_USER_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.\-]{0,31}$")


def validate_host_payload(
    payload: Mapping[str, Any],
    *,
    partial: bool = False,
    existing: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """校验远程主机创建/更新请求。

    安全相关约束集中在这里：
    * ``base_dir`` 必须是绝对路径且不含 ``..``——它会被拼进远端命令，
      必须杜绝路径穿越与相对路径（相对路径会随远端 cwd 漂移）。
    * 地址只允许主机名/IP 字符，避免把 shell 元字符带进 ssh 目标。
    * 用户名同理；端口限定在合法范围。
    """
    existing = dict(existing or {})
    errors: dict[str, str] = {}
    out: dict[str, Any] = {}

    def has(key: str) -> bool:
        return key in payload

    if has("name") or not partial:
        name = _clean_str(payload.get("name") or existing.get("name"), limit=80)
        if not name:
            errors["name"] = "主机名称不能为空"
        out["name"] = name

    if has("address") or not partial:
        address = _clean_str(payload.get("address", existing.get("address", "")), limit=255)
        if not address:
            errors["address"] = "主机地址不能为空"
        elif not _HOSTNAME_RE.match(address):
            errors["address"] = "主机地址只能包含字母、数字、点、连字符、下划线或冒号（IPv6）"
        out["address"] = address

    if has("port") or not partial:
        raw_port = payload.get("port", existing.get("port", 22))
        try:
            port = int(raw_port if raw_port not in (None, "") else 22)
        except (TypeError, ValueError):
            port = -1
        if not 1 <= port <= 65535:
            errors["port"] = "SSH 端口必须在 1–65535 之间"
        out["port"] = port

    if has("username") or not partial:
        username = _clean_str(payload.get("username", existing.get("username", "")), limit=32)
        if not username:
            errors["username"] = "SSH 用户名不能为空"
        elif not _SSH_USER_RE.match(username):
            errors["username"] = "SSH 用户名只能包含字母、数字、下划线、点和连字符（最长 32 位）"
        out["username"] = username

    if has("base_dir") or not partial:
        base_dir = _clean_str(payload.get("base_dir", existing.get("base_dir", "")), limit=500) \
            or "/opt/autodeploy"
        if not base_dir.startswith("/"):
            errors["base_dir"] = "远端基础目录必须是绝对路径（以 / 开头）"
        elif ".." in Path(base_dir).parts:
            errors["base_dir"] = "远端基础目录不允许包含 .. 越界"
        elif base_dir != "/" and base_dir.endswith("/"):
            base_dir = base_dir.rstrip("/")
        out["base_dir"] = base_dir

    if has("credential_id") or not partial:
        raw = payload.get("credential_id", existing.get("credential_id"))
        if raw in (None, "", 0):
            out["credential_id"] = None
        else:
            try:
                value = int(raw)
            except (TypeError, ValueError):
                value = 0
            if value <= 0:
                errors["credential_id"] = "凭据编号无效"
            out["credential_id"] = value if value > 0 else None

    if errors:
        raise ValidationError(errors)
    return out


def describe_host(host: Mapping[str, Any]) -> str:
    """给日志与列表用的一行主机描述。"""
    user = str(host.get("username") or "")
    address = str(host.get("address") or "")
    port = host.get("port") or 22
    suffix = f":{port}" if int(port) != 22 else ""
    return f"{user}@{address}{suffix}" if user else f"{address}{suffix}"


# ---------------------------------------------------------------------------
# 凭据
# ---------------------------------------------------------------------------

CREDENTIAL_KINDS = ("https_token", "ssh_key")
PRIVATE_KEY_MAX = 100_000


def validate_credential_payload(
    payload: Mapping[str, Any],
    *,
    partial: bool = False,
    existing: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """校验凭据创建/更新请求。

    ``secret`` 留空表示保持原值（编辑时不回显密钥，因此也不会被覆盖）。
    """
    existing = dict(existing or {})
    errors: dict[str, str] = {}
    out: dict[str, Any] = {}

    def has(key: str) -> bool:
        return key in payload

    if has("name") or not partial:
        name = _clean_str(payload.get("name") or existing.get("name"), limit=120)
        if not name:
            errors["name"] = "凭据名称不能为空"
        out["name"] = name
    if has("description") or not partial:
        out["description"] = _clean_str(
            payload.get("description", existing.get("description", "")), limit=1000
        )
    # kind 仅在显式提交时进入输出：更新接口据其判断“类型是否变化”，
    # 局部改名/改备注不应被误判成改了类型而清掉测试结论。
    if has("kind") or not partial:
        kind = _clean_str(payload.get("kind") or existing.get("kind") or "https_token", limit=32).lower()
        if kind not in CREDENTIAL_KINDS:
            errors["kind"] = f"凭据类型必须是 {sorted(CREDENTIAL_KINDS)} 之一"
        out["kind"] = kind
    else:
        kind = _clean_str(existing.get("kind") or "https_token", limit=32).lower()

    if has("username") or not partial:
        out["username"] = _clean_str(
            payload.get("username", existing.get("username", "")), limit=200
        )

    # secret 可以显式提交；留空则不改动。
    if has("secret"):
        raw_secret = str(payload.get("secret") or "")
        if raw_secret:
            limit = PRIVATE_KEY_MAX if kind == "ssh_key" else 4000
            if len(raw_secret) > limit:
                errors["secret"] = f"密钥内容过长（上限 {limit} 字符）"
            out["secret"] = raw_secret
            if kind == "ssh_key":
                out["username"] = out.get("username") or "git"
    elif not partial:
        out["secret"] = ""

    if has("passphrase"):
        out["passphrase"] = str(payload.get("passphrase") or "")

    # 类型相关的必填校验：仅在有足够信息时判断。
    secret_present = bool(out.get("secret") or existing.get("secret"))
    if not errors:
        if kind == "ssh_key" and not secret_present:
            errors["secret"] = "SSH 凭据需要提供私钥内容"
        elif kind == "https_token" and not secret_present:
            errors["secret"] = "HTTPS 凭据需要提供访问令牌"

    if errors:
        raise ValidationError(errors)
    return out


def validate_proxy_settings(
    payload: Mapping[str, Any], current_proxy: Any = None
) -> dict[str, Any]:
    """校验代理相关设置。"""
    errors: dict[str, str] = {}
    out: dict[str, Any] = {}

    if "proxy_enabled" in payload:
        out["proxy_enabled"] = _clean_bool(payload["proxy_enabled"], False)
    if "proxy_url" in payload:
        url = _clean_str(payload["proxy_url"], limit=500)
        if url and not re.match(r"^(https?|socks5h?)://", url, re.IGNORECASE):
            errors["proxy_url"] = "代理地址需以 http://、https:// 或 socks5:// 开头"
        if url and "@" in url.split("://", 1)[-1]:
            # 凭证有独立输入框；写在 URL 里容易被日志打印出来。
            errors["proxy_url"] = "请勿在代理地址中直接填写账号密码，使用下方的用户名/密码字段"
        out["proxy_url"] = url
    if "proxy_username" in payload:
        username = _clean_str(payload["proxy_username"], limit=200)
        if any(ch in username for ch in "\n\r"):
            errors["proxy_username"] = "代理用户名不能包含换行"
        out["proxy_username"] = username
    if "proxy_password" in payload:
        out["proxy_password"] = str(payload["proxy_password"] or "")
    if "proxy_no_proxy" in payload:
        no_proxy = _clean_str(payload["proxy_no_proxy"], limit=2000)
        for part in no_proxy.split(","):
            if any(ch in part for ch in " \t\n"):
                errors["proxy_no_proxy"] = "no_proxy 内各项之间不要含空格或换行"
                break
        out["proxy_no_proxy"] = no_proxy
    if "proxy_for_scripts" in payload:
        out["proxy_for_scripts"] = _clean_bool(payload["proxy_for_scripts"], True)

    # 启用代理但没填地址是常见误操作，必须拦住。
    # 注意要考虑「本次没提交 proxy_url，但库里已有地址」的情况，因此用
    # payload 与既有值合并后的结果来判断。
    if "proxy_enabled" in payload:
        enabled = out.get("proxy_enabled")
        merged_url = out.get("proxy_url", payload.get("proxy_url", getattr(current_proxy, "proxy_url", "")))
        if enabled and not str(merged_url or "").strip():
            errors["proxy_url"] = "启用代理后必须填写代理地址"

    if errors:
        raise ValidationError(errors)
    return out


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

# Fields the settings UI may change, with their accepted ranges.
EDITABLE_SETTINGS: dict[str, tuple[type, int, int]] = {
    "session_ttl_hours": (int, 1, 24 * 30),
    "login_max_attempts": (int, 3, 50),
    "login_lockout_seconds": (int, 10, 86_400),
    "poll_interval_seconds": (int, 1, 300),
    "max_global_workers": (int, 1, 32),
    "default_timeout_seconds": (int, 10, 86_400),
    "git_timeout_seconds": (int, 30, 86_400),
    "kill_grace_seconds": (int, 1, 300),
    "run_retention_days": (int, 0, 3650),
    "run_retention_count": (int, 0, 1_000_000),
    "release_retention_count": (int, 0, 1000),
    "artifact_retention_count": (int, 0, 1000),
    "log_retention_days": (int, 0, 3650),
    "log_max_bytes": (int, 100_000, 1_000_000_000),
    # 定时自动备份与云端同步
    "backup_retention_count": (int, 1, 1000),
    "cloud_retention_count": (int, 1, 1000),
}

EDITABLE_BOOL_SETTINGS = (
    "trust_proxy_headers", "secure_cookies", "queue_while_running",
    "backup_enabled", "backup_include_logs", "backup_include_artifacts",
    "cloud_backup_enabled", "ip_geo_enabled",
)


def validate_settings(payload: Mapping[str, Any], current: Settings) -> dict[str, Any]:
    """Validate a settings patch against the editable allow-list."""
    errors: dict[str, str] = {}
    out: dict[str, Any] = {}

    for key, (_, low, high) in EDITABLE_SETTINGS.items():
        if key not in payload:
            continue
        raw = payload[key]
        try:
            value = int(raw)
        except (TypeError, ValueError):
            errors[key] = "必须是整数"
            continue
        if value < low or value > high:
            errors[key] = f"取值需在 {low} 到 {high} 之间"
            continue
        out[key] = value

    for key in EDITABLE_BOOL_SETTINGS:
        if key in payload:
            out[key] = _clean_bool(payload[key], bool(getattr(current, key, False)))

    if "timezone" in payload:
        timezone = _clean_str(payload["timezone"], limit=64)
        if timezone and not re.fullmatch(r"[A-Za-z0-9_+\-/]+", timezone):
            errors["timezone"] = "时区名称包含非法字符"
        elif timezone:
            # 写错一个字母就会静默回退到系统时区（容器里是 UTC），用户
            # 只会看到时间还是不对，因此这里必须真的解析一次。
            from .schedule import resolve_timezone

            if resolve_timezone(timezone) is None:
                errors["timezone"] = (
                    f"无法识别的时区：{timezone}（示例：Asia/Shanghai、UTC）"
                )
        out["timezone"] = timezone
        # 显式保存过时区后，升级迁移就不再改写它。
        out["timezone_configured"] = True

    if "notify_webhook" in payload:
        webhook = _clean_str(payload["notify_webhook"], limit=1000)
        if webhook and not webhook.startswith(("http://", "https://")):
            errors["notify_webhook"] = "通知地址必须以 http:// 或 https:// 开头"
        out["notify_webhook"] = webhook

    if "base_url" in payload:
        # 外网访问地址决定 Webhook 触发地址的 scheme 与域名；留空表示自动推断。
        base_url, problem = normalize_base_url(payload["base_url"])
        if problem:
            errors["base_url"] = problem
        out["base_url"] = base_url

    if "default_branch" in payload:
        branch = _clean_str(payload["default_branch"], limit=200) or "main"
        problem = gitops.validate_branch(branch)
        if problem:
            errors["default_branch"] = problem
        out["default_branch"] = branch

    if "update_repo" in payload:
        from .config import UPDATE_REPO_DEFAULT

        repo = _clean_str(payload["update_repo"], limit=500) or UPDATE_REPO_DEFAULT
        # 与仓库地址校验保持一致：允许本地路径/镜像（内网或测试场景）。
        problem = gitops.validate_repo_url(repo)
        if problem:
            errors["update_repo"] = problem
        out["update_repo"] = repo

    if "shell" in payload:
        shell = _clean_str(payload["shell"], limit=300) or "/bin/bash"
        if not shell.startswith("/"):
            errors["shell"] = "shell 必须是绝对路径"
        out["shell"] = shell

    # --- 定时备份与云端存储字段 -------------------------------------------
    if "backup_schedule_type" in payload:
        kind = _clean_str(payload["backup_schedule_type"], limit=16).lower()
        if kind not in ("cron", "interval"):
            errors["backup_schedule_type"] = "只支持 cron 或 interval"
        else:
            out["backup_schedule_type"] = kind

    if "backup_schedule_expression" in payload:
        expression = _clean_str(payload["backup_schedule_expression"], limit=64)
        kind = out.get("backup_schedule_type") or str(
            getattr(current, "backup_schedule_type", "cron")
        )
        problem = validate_schedule(kind, expression)
        if problem:
            errors["backup_schedule_expression"] = problem
        else:
            out["backup_schedule_expression"] = expression

    if "cloud_provider" in payload:
        provider = _clean_str(payload["cloud_provider"], limit=16).lower()
        if provider not in ("webdav", "rclone"):
            errors["cloud_provider"] = "只支持 webdav 或 rclone"
        else:
            out["cloud_provider"] = provider

    if "cloud_webdav_url" in payload:
        url = _clean_str(payload["cloud_webdav_url"], limit=500)
        if url and not url.startswith(("http://", "https://")):
            errors["cloud_webdav_url"] = "WebDAV 地址必须以 http:// 或 https:// 开头"
        out["cloud_webdav_url"] = url

    if "cloud_webdav_username" in payload:
        out["cloud_webdav_username"] = _clean_str(payload["cloud_webdav_username"], limit=128)

    # 与代理密码同一约定：留空表示保持原值，不回显明文。
    if payload.get("cloud_webdav_password"):
        out["cloud_webdav_password"] = _clean_str(payload["cloud_webdav_password"], limit=256)

    if "cloud_webdav_root" in payload:
        root = _clean_str(payload["cloud_webdav_root"], limit=200)
        # 防路径穿越：WebDAV 目录名不允许分隔符越界写法
        if root and (root.startswith("/") or ".." in root):
            errors["cloud_webdav_root"] = "备份根目录不能以 / 开头或包含 .."
        else:
            out["cloud_webdav_root"] = root or "autodeploy-backups"

    if "cloud_rclone_remote" in payload:
        remote = _clean_str(payload["cloud_rclone_remote"], limit=300)
        if remote and ":" not in remote:
            errors["cloud_rclone_remote"] = "rclone 目标必须形如 remote:path"
        else:
            out["cloud_rclone_remote"] = remote

    # 代理相关设置交给专门函数校验，避免与本函数的大段逻辑混在一起。
    try:
        out.update(validate_proxy_settings(payload, current))
    except ValidationError as exc:
        errors.update(exc.errors)

    # A worker count above the retention-independent limit is fine, but the
    # poll interval must stay below the smallest useful interval.
    if errors:
        raise ValidationError(errors)
    return out


def validate_username(username: Any) -> str:
    text = _clean_str(username, limit=64)
    if not USERNAME_RE.fullmatch(text):
        raise ValidationError(
            {"username": "用户名需为 3-64 位字母、数字或 . _ @ -"}
        )
    return text
