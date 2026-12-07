"""FastAPI application factory and process entry point."""

from __future__ import annotations

import argparse
import hashlib
import logging
import os
import re
import sys
import threading
import webbrowser
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import config
from . import __version__ as app_version
from . import __version__ as VERSION
from .api import auth as auth_routes
from .api import backup as backup_routes
from .api import credentials as credential_routes
from .api import hosts as host_routes
from .api import monitor as monitor_routes
from .api import runs as run_routes
from .api import settings as settings_routes
from .api import stats as stats_routes
from .api import tasks as task_routes
from .api import webhooks as webhook_routes
from .service import Service

logger = logging.getLogger("autodeploy")

def create_app(service: Service | None = None) -> FastAPI:
    """Build the ASGI application around a ``Service`` instance."""
    config.ensure_dirs()
    service = service or Service()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        """Start the scheduler with the app and stop it on shutdown."""
        service.start()
        banner = service.initial_password_message()
        if banner:
            # Written to stderr so it is visible even when stdout is captured.
            print(banner, file=sys.stderr, flush=True)
        try:
            yield
        finally:
            service.stop()

    app = FastAPI(
        title="AutoDeploy",
        version=VERSION,
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )
    app.state.service = service

    # --- API routes -----------------------------------------------------
    app.include_router(auth_routes.router)
    app.include_router(credential_routes.router)
    app.include_router(host_routes.router)
    app.include_router(task_routes.router)
    app.include_router(webhook_routes.router)
    app.include_router(run_routes.router)
    app.include_router(monitor_routes.router)
    app.include_router(backup_routes.router)
    app.include_router(stats_routes.router)
    app.include_router(settings_routes.router)

    # --- error handling -------------------------------------------------
    @app.exception_handler(StarletteHTTPException)
    async def http_error_handler(request: Request, exc: StarletteHTTPException):
        """Return JSON for API calls, and let the SPA handle page routes."""
        if request.url.path.startswith("/api/"):
            return JSONResponse(
                status_code=exc.status_code,
                content={"ok": False, "status": exc.status_code, "detail": exc.detail},
                headers=getattr(exc, "headers", None),
            )
        if exc.status_code == 404:
            return _index_response()
        return JSONResponse(
            status_code=exc.status_code,
            content={"ok": False, "status": exc.status_code, "detail": exc.detail},
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(request: Request, exc: RequestValidationError):
        return JSONResponse(
            status_code=422,
            content={"ok": False, "detail": "请求参数无效", "errors": exc.errors()},
        )

    @app.exception_handler(Exception)
    async def unhandled_error_handler(request: Request, exc: Exception):
        logger.exception("未处理的异常: %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={"ok": False, "detail": f"服务器内部错误: {exc.__class__.__name__}"},
        )

    # --- security headers ------------------------------------------------
    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        # The UI is fully self-hosted, so nothing may load from a CDN.
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
            "script-src 'self'; connect-src 'self'; frame-ancestors 'self'",
        )
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    # --- static UI -------------------------------------------------------
    web_dir = config.WEB_DIR
    if web_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(web_dir / "assets")), name="assets")

        @app.get("/", include_in_schema=False)
        async def index() -> Response:
            return _index_response()

        @app.get("/favicon.ico", include_in_schema=False)
        async def favicon():
            icon = web_dir / "favicon.svg"
            if icon.exists():
                return FileResponse(icon, media_type="image/svg+xml")
            return JSONResponse(status_code=204, content=None)

        @app.get("/{path:path}", include_in_schema=False)
        async def spa_fallback(path: str):
            """Serve index.html for client-side routes, but never for /api."""
            if path.startswith(("api/", "assets/")):
                return JSONResponse(status_code=404, content={"ok": False, "detail": "未找到"})
            candidate = (web_dir / path).resolve()
            try:
                candidate.relative_to(web_dir.resolve())
            except ValueError:
                return JSONResponse(status_code=400, content={"ok": False, "detail": "非法路径"})
            if candidate.is_file():
                return FileResponse(candidate)
            return _index_response()
    else:
        @app.get("/", include_in_schema=False)
        async def missing_ui() -> JSONResponse:
            return JSONResponse(
                status_code=500,
                content={"ok": False, "detail": f"Web 目录不存在: {web_dir}"},
            )

    # --- lifecycle -------------------------------------------------------
    # Handled by the lifespan context defined above so startup and shutdown
    # share one code path (and the deprecated on_event hooks stay unused).

    return app


# 渲染后的首页缓存：键为 index.html 与各资产的修改状态；都没变就直接复用。
_index_cache: tuple[tuple[object, ...], str] | None = None

# 资产内容指纹缓存：{相对路径: (mtime_ns, size, 短哈希)}。同一发布版本内改动
# 前端文件时，仅靠版本号无法让浏览器失效缓存（URL 不变）；按内容取指纹后每个
# 文件独立命名，改哪个哪个 URL 就变。
_asset_fingerprints: dict[str, tuple[int, int, str]] = {}
_frontend_fp_cache: tuple[tuple[object, ...], str] | None = None


def _asset_fingerprint(name: str) -> str:
    """资产内容的短哈希（前 12 位）；支持子目录路径，按 (mtime_ns, size) 缓存。"""
    assets_root = (config.WEB_DIR / "assets").resolve()
    rel = Path(name)
    if rel.is_absolute() or ".." in rel.parts:
        return app_version
    path = (assets_root / rel).resolve()
    try:
        path.relative_to(assets_root)
    except ValueError:
        return app_version
    try:
        stat = path.stat()
    except OSError:
        return app_version
    cached = _asset_fingerprints.get(name)
    if cached is not None and cached[0] == stat.st_mtime_ns and cached[1] == stat.st_size:
        return cached[2]
    try:
        digest = hashlib.sha256(path.read_bytes()).hexdigest()[:12]
    except OSError:
        return app_version
    _asset_fingerprints[name] = (stat.st_mtime_ns, stat.st_size, digest)
    return digest


def _asset_state_key() -> tuple[object, ...]:
    """assets 目录下所有文件的 (相对路径, mtime_ns, size)，作为渲染与聚合指纹缓存判据。"""
    assets = config.WEB_DIR / "assets"
    try:
        entries = sorted(
            (p for p in assets.rglob("*") if p.is_file()),
            key=lambda p: p.relative_to(assets).as_posix(),
        )
    except OSError:
        return ()
    state: list[object] = []
    for entry in entries:
        try:
            stat = entry.stat()
            state.append((entry.relative_to(assets).as_posix(), stat.st_mtime_ns, stat.st_size))
        except OSError:
            continue
    return tuple(state)


def _frontend_fingerprint() -> str:
    """所有前端 JS/CSS 资产的聚合内容指纹（前 12 位），供自更新判断页面是否陈旧。"""
    global _frontend_fp_cache
    key = _asset_state_key()
    if _frontend_fp_cache is not None and _frontend_fp_cache[0] == key:
        return _frontend_fp_cache[1]
    assets = config.WEB_DIR / "assets"
    hasher = hashlib.sha256()
    count = 0
    for rel_posix, _, _ in key:
        if not isinstance(rel_posix, str) or not rel_posix.endswith((".js", ".css")):
            continue
        try:
            blob = (assets / rel_posix).read_bytes()
        except OSError:
            continue
        hasher.update(rel_posix.encode("utf-8"))
        hasher.update(b"\0")
        hasher.update(blob)
        count += 1
    digest = hasher.hexdigest()[:12] if count else app_version
    _frontend_fp_cache = (key, digest)
    return digest


def _render_index(html: str) -> str:
    """把 index.html 的 __VERSION__ 与 __FRONTEND_FP__ 占位符替换为真实内容指纹。

    占位符位于资产路径（``/assets/x.js?v=__VERSION__`` 或子目录路径）：
    逐个资产取内容哈希，文件缺失时回退版本号，保证占位符永远有值。
    """
    def replace(match: re.Match[str]) -> str:
        return match.group(1) + _asset_fingerprint(match.group(2))

    rendered = re.sub(r"(/assets/([A-Za-z0-9._/-]+)\?v=)__VERSION__", replace, html)
    return rendered.replace("__FRONTEND_FP__", _frontend_fingerprint())


def _index_response() -> Response:
    """首页 HTML；资产 URL 的 ?v= 占位符替换为各文件的内容指纹。

    版本号曾长期写死在 index.html（0.3.0），升级后 URL 不变，浏览器一直命中
    旧缓存，用户看不到新前端；只跟随版本号时，同一版本内迭代前端的改动同样
    看不到。改为内容指纹后，任何资产内容变化其 URL 都随之改变；文件缺失时
    回退版本号，占位符始终有值。
    """
    global _index_cache
    index = config.WEB_DIR / "index.html"
    if not index.exists():  # pragma: no cover - guarded by create_app
        return JSONResponse(status_code=500, content={"ok": False, "detail": "缺少 index.html"})
    stat = index.stat()
    key = (stat.st_mtime_ns, stat.st_size, _asset_state_key())
    if _index_cache is None or _index_cache[0] != key:
        _index_cache = (key, _render_index(index.read_text(encoding="utf-8")))
    return Response(content=_index_cache[1], media_type="text/html; charset=utf-8")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="autodeploy",
        description="AutoDeploy — 从 GitHub 自动拉取代码并部署到 Linux 服务器",
    )
    parser.add_argument("--host", default=None, help="监听地址（默认取配置或 127.0.0.1）")
    parser.add_argument("--port", type=int, default=None, help="监听端口（默认 8770）")
    parser.add_argument(
        "--initial-password",
        default=None,
        help="首次启动时设置管理员密码；不提供则随机生成并打印一次",
    )
    parser.add_argument("--data-dir", default=None, help="数据目录（默认 ./data）")
    parser.add_argument("--log-level", default="INFO", help="日志级别")
    parser.add_argument("--no-browser", action="store_true", help="启动后不自动打开浏览器")
    parser.add_argument("--reload", action="store_true", help="开发模式：代码变更自动重载")
    parser.add_argument("--version", action="version", version=f"AutoDeploy {VERSION}")
    return parser


def configure_logging(level: str) -> None:
    logging.basicConfig(
        level=getattr(logging, str(level).upper(), logging.INFO),
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
        stream=sys.stderr,
    )


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    configure_logging(args.log_level)

    if args.data_dir:
        os.environ["AUTODEPLOY_DATA_DIR"] = str(Path(args.data_dir).expanduser().resolve())
        # config.DATA_DIR is resolved at import time, so reload it now.
        import importlib

        importlib.reload(config)

    config.ensure_dirs()
    service = Service(initial_password=args.initial_password)

    host = args.host or service.settings.host
    port = args.port or service.settings.port

    try:
        import uvicorn
    except ImportError:
        print(
            "缺少依赖 uvicorn，请先安装: pip install -r requirements.txt",
            file=sys.stderr,
        )
        return 1

    app = create_app(service)

    url = f"http://{'127.0.0.1' if host in ('0.0.0.0', '::') else host}:{port}/"
    print("AutoDeploy 正在启动…", file=sys.stderr, flush=True)
    # The credential banner itself is printed by the app's lifespan handler,
    # which runs for every entry point (including `uvicorn app.main:app`).
    print(f"  访问地址: {url}", file=sys.stderr, flush=True)
    print(f"  数据目录: {config.DATA_DIR}", file=sys.stderr, flush=True)
    print("  按 Ctrl+C 停止服务", file=sys.stderr, flush=True)

    if not args.no_browser and not args.reload:
        threading.Timer(1.2, lambda: _open_browser(url)).start()

    uvicorn.run(
        app,
        host=host,
        port=port,
        log_level=str(args.log_level).lower(),
        access_log=False,
        reload=False,
        timeout_keep_alive=65,
    )
    return 0


def _open_browser(url: str) -> None:
    try:
        webbrowser.open(url)
    except Exception:  # noqa: BLE001 - a headless server has no browser
        pass


if __name__ == "__main__":
    raise SystemExit(main())
