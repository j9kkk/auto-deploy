/* AutoDeploy — Zero-dependency responsive SVG chart engine.
 * - Bar chart (14d / 30d daily runs with smart X-axis thinning & hover tooltip)
 * - Multi-series spline line chart grid (Monitor host & containers)
 *   Uses true container pixel width via ResizeObserver (no preserveAspectRatio="none"),
 *   respects server display timezone (AD.formatTimeClock), and defers DOM rebuilds
 *   while user is actively hovering a tooltip. */

window.AD = window.AD || {};

(function (AD) {
  'use strict';

  const e = AD.escapeHtml;

  const CONTAINER_COLORS = [
    '#4c8dff', '#ffaa33', '#3fb950', '#bc8cff', '#f85149', '#58a6ff',
    '#d29922', '#39c5cf', '#ff7b72', '#a5d6ff', '#8ddb8c', '#d2a8ff',
  ];

  function formatRate(kbps) {
    kbps = Number(kbps || 0);
    if (kbps >= 1024 * 1024) return (kbps / 1024 / 1024).toFixed(1) + ' GB/s';
    if (kbps >= 1024) return (kbps / 1024).toFixed(1) + ' MB/s';
    return kbps.toFixed(1) + ' KB/s';
  }

  // 把 values 数组切成连续的非空片段：容器中途重启会留下 null 空洞，
  // 直接连线会把空白时间伪装成一条陡峭的斜线。
  function splitSegments(points) {
    const segments = [];
    let current = [];
    points.forEach((point) => {
      if (point === null) {
        if (current.length > 1) segments.push(current);
        current = [];
      } else {
        current.push(point);
      }
    });
    if (current.length > 1) segments.push(current);
    return segments;
  }

  // 跨越午夜时必须带日期：按服务器展示时区判断是否跨天。
  function timeLabelCrossesDay(timestamps) {
    if (!timestamps || timestamps.length < 2) return false;
    const first = AD.applyOffsetDate ? AD.applyOffsetDate(timestamps[0]) : new Date(timestamps[0]);
    const last = AD.applyOffsetDate ? AD.applyOffsetDate(timestamps[timestamps.length - 1]) : new Date(timestamps[timestamps.length - 1]);
    return first.toDateString() !== last.toDateString();
  }

  function formatTimeLabel(isoStr, withDate = false) {
    if (!isoStr) return '';
    if (AD.formatTimeClock) return AD.formatTimeClock(isoStr, withDate);
    try {
      const d = new Date(isoStr);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      if (withDate) {
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${month}-${day} ${hh}:${mm}`;
      }
      return `${hh}:${mm}:${String(d.getSeconds()).padStart(2, '0')}`;
    } catch { return ''; }
  }

  function buildSmoothSplinePath(pts) {
    if (pts.length <= 1) return '';
    if (pts.length === 2) {
      return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;
    }
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = i > 0 ? pts[i - 1] : pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = i < pts.length - 2 ? pts[i + 2] : p2;

      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;

      d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
    return d;
  }

  // --------------------------------------------------- Responsive Bar Chart
  function renderBarChartHtml(daily, pixelWidth) {
    if (!daily || !daily.length) return '<div class="empty">暂无数据</div>';
    const width = Math.max(280, Math.round(pixelWidth || 560));
    const height = 156;
    const padL = 32;
    const padR = 10;
    const padT = 12;
    const padB = 26;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const yBase = padT + plotH;

    const max = Math.max(1, ...daily.map((d) => d.total || 0));
    const mid = Math.ceil(max / 2);
    const slotW = plotW / daily.length;
    const barW = Math.max(4, Math.min(28, slotW * 0.62));
    // 按实际像素计算横轴标签最小间隔，30 天视图下自动抽稀，绝不叠字。
    const minLabelGap = 44;
    const labelStep = Math.max(1, Math.ceil(minLabelGap / Math.max(1, slotW)));

    const barsSvg = daily.map((day, idx) => {
      const total = day.total || 0;
      const success = day.success || 0;
      const failed = day.failed || 0;
      const skipped = day.skipped || 0;
      const other = Math.max(0, total - success - failed - skipped);
      const cx = padL + idx * slotW + slotW / 2;
      const bx = cx - barW / 2;
      const totalH = total ? Math.max(4, (total / max) * plotH) : 2;
      let cursorY = yBase;
      const segs = [];
      const pushSeg = (count, fill) => {
        if (!count || !total) return;
        const h = (count / total) * totalH;
        cursorY -= h;
        segs.push(`<rect x="${bx.toFixed(1)}" y="${cursorY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="1.5" fill="${fill}" />`);
      };
      if (total) {
        pushSeg(success, 'var(--success)');
        pushSeg(failed, 'var(--danger)');
        pushSeg(skipped, 'var(--warning)');
        pushSeg(other, 'var(--border-strong)');
      } else {
        segs.push(`<rect x="${bx.toFixed(1)}" y="${(yBase - 2).toFixed(1)}" width="${barW.toFixed(1)}" height="2" rx="1" fill="var(--border)" />`);
      }

      const showLabel = idx === 0 || idx === daily.length - 1 || (idx % labelStep === 0 && (daily.length - 1 - idx) >= Math.ceil(labelStep / 2));
      const labelText = String(day.day || '').slice(5);
      const labelSvg = showLabel
        ? `<text x="${cx.toFixed(1)}" y="${height - 7}" fill="var(--chart-tick)" font-size="10.5" text-anchor="middle">${e(labelText)}</text>`
        : '';

      return `<g data-bar-idx="${idx}">
        <rect class="bar-chart-hit" x="${(padL + idx * slotW).toFixed(1)}" y="${padT}" width="${slotW.toFixed(1)}" height="${plotH}" rx="2" />
        ${segs.join('')}
        ${labelSvg}
      </g>`;
    }).join('');

    return `
      <div class="bar-chart-wrap" data-bar-chart>
        <svg class="bar-chart-svg" viewBox="0 0 ${width} ${height}">
          <line x1="${padL}" y1="${padT}" x2="${width - padR}" y2="${padT}" stroke="var(--chart-grid)" stroke-dasharray="3,3" />
          <line x1="${padL}" y1="${(padT + plotH / 2).toFixed(1)}" x2="${width - padR}" y2="${(padT + plotH / 2).toFixed(1)}" stroke="var(--chart-grid)" stroke-dasharray="3,3" />
          <line x1="${padL}" y1="${yBase}" x2="${width - padR}" y2="${yBase}" stroke="var(--chart-axis)" />
          <text x="${padL - 6}" y="${padT + 4}" fill="var(--chart-tick)" font-size="10" text-anchor="end">${max}</text>
          <text x="${padL - 6}" y="${(padT + plotH / 2 + 3).toFixed(1)}" fill="var(--chart-tick)" font-size="10" text-anchor="end">${mid}</text>
          <text x="${padL - 6}" y="${yBase + 3}" fill="var(--chart-tick)" font-size="10" text-anchor="end">0</text>
          ${barsSvg}
        </svg>
        <div class="chart-tooltip" style="display:none"></div>
      </div>
      <div class="bar-chart-legend">
        <span class="row" style="gap:5px"><span class="dot success"></span>成功</span>
        <span class="row" style="gap:5px"><span class="dot failed"></span>失败</span>
        <span class="row" style="gap:5px"><span class="dot skipped"></span>跳过</span>
      </div>`;
  }

  function mountBarChart(container, daily) {
    if (!container) return () => {};
    const paint = () => {
      const width = container.clientWidth || 560;
      container.innerHTML = renderBarChartHtml(daily, width);
      const wrap = container.querySelector('[data-bar-chart]');
      const tooltip = container.querySelector('.chart-tooltip');
      if (!wrap || !tooltip || !daily || !daily.length) return;
      wrap.querySelectorAll('[data-bar-idx]').forEach((group) => {
        group.addEventListener('mouseenter', () => {
          const idx = Number(group.dataset.barIdx);
          const day = daily[idx];
          if (!day) return;
          tooltip.innerHTML = `
            <div class="chart-tooltip-time">${e(day.day)} · 共 ${day.total || 0} 次</div>
            <div class="chart-tooltip-row"><span class="chart-dot" style="background:var(--success)"></span>成功：<strong>${day.success || 0}</strong></div>
            <div class="chart-tooltip-row"><span class="chart-dot" style="background:var(--danger)"></span>失败：<strong>${day.failed || 0}</strong></div>
            <div class="chart-tooltip-row"><span class="chart-dot" style="background:var(--warning)"></span>跳过：<strong>${day.skipped || 0}</strong></div>`;
          tooltip.style.display = 'block';
          const rect = wrap.getBoundingClientRect();
          const tipW = tooltip.offsetWidth || 130;
          const xCenter = ((idx + 0.5) / daily.length) * rect.width;
          const left = Math.min(Math.max(4, rect.width - tipW - 4), Math.max(4, xCenter - tipW / 2));
          tooltip.style.left = `${left}px`;
        });
      });
      wrap.addEventListener('mouseleave', () => { tooltip.style.display = 'none'; });
    };
    paint();
    if (typeof ResizeObserver === 'function') {
      let lastW = container.clientWidth || 0;
      const ro = new ResizeObserver(() => {
        const nowW = container.clientWidth || 0;
        if (nowW > 0 && Math.abs(nowW - lastW) > 12) {
          lastW = nowW;
          paint();
        }
      });
      ro.observe(container);
      return () => ro.disconnect();
    }
    return () => {};
  }

  // ------------------------------------------------ Responsive Spline Charts
  function renderSingleChartCard(cfg, pixelWidth) {
    const { id, title, currentDisplay, subInfo, timestamps, series, fixedMax, yTickFormatter, emptyText } = cfg;

    if (!timestamps || timestamps.length < 2) {
      return `
        <div class="chart-card" id="${id}" data-chart-id="${id}">
          <div class="chart-card-head">
            <div>
              <div class="chart-card-title"><span>${e(title)}</span></div>
              ${subInfo ? `<div class="faint" style="font-size:11.5px;margin-top:2px">${e(subInfo)}</div>` : ''}
            </div>
            <span class="chart-card-value">${e(currentDisplay)}</span>
          </div>
          <div class="chart-box-wrap" style="display:flex;align-items:center;justify-content:center">
            <span class="faint">${e(emptyText || '正在积累时序采样数据…')}</span>
          </div>
        </div>`;
    }

    // 使用真实容器宽度计算 viewBox，避免 preserveAspectRatio="none" 导致文字与圆点变形。
    const width = Math.max(260, Math.round(pixelWidth || 560));
    const height = 164;
    const paddingLeft = 48;
    const paddingRight = 14;
    const paddingTop = 12;
    const paddingBottom = 24;

    const plotW = width - paddingLeft - paddingRight;
    const plotH = height - paddingTop - paddingBottom;
    const count = timestamps.length;

    let maxVal = fixedMax || 1;
    if (!fixedMax) {
      maxVal = 0;
      series.forEach((s) => {
        (s.values || []).forEach((v) => {
          const value = Number(v || 0);
          if (value > maxVal) maxVal = value;
        });
      });
      if (maxVal <= 0) maxVal = 1;
      maxVal = maxVal * 1.15;
    }

    const getX = (i) => paddingLeft + (i / (count - 1)) * plotW;
    const getY = (val) => paddingTop + plotH - (Math.min(maxVal, Math.max(0, val)) / maxVal) * plotH;
    const yBase = paddingTop + plotH;

    let gradientsHtml = '';
    let pathsHtml = '';
    // 容器曲线用多序列：面积填充只保留给单序列图，否则多容器互相遮挡。
    const withFill = series.length === 1;

    series.forEach((s, sIdx) => {
      const gradId = `${id}-grad-${sIdx}`;
      if (withFill) {
        gradientsHtml += `
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${s.color}" stop-opacity="0.30" />
            <stop offset="100%" stop-color="${s.color}" stop-opacity="0.02" />
          </linearGradient>`;
      }

      const points = (s.values || []).map((value, i) => (
        value === null || value === undefined ? null : { x: getX(i), y: getY(Number(value) || 0) }
      ));
      splitSegments(points).forEach((segment) => {
        const splinePath = buildSmoothSplinePath(segment);
        if (!splinePath) return;
        if (withFill) {
          const areaPath = `${splinePath} L ${segment[segment.length - 1].x.toFixed(1)} ${yBase} L ${segment[0].x.toFixed(1)} ${yBase} Z`;
          pathsHtml += `<path d="${areaPath}" fill="url(#${gradId})" />`;
        }
        pathsHtml += `<path d="${splinePath}" fill="none" stroke="${s.color}" stroke-width="${series.length > 2 ? 1.6 : 2}" stroke-linecap="round" stroke-linejoin="round" />`;
      });
    });

    const tickMidVal = maxVal / 2;
    const tickTopLabel = yTickFormatter ? yTickFormatter(maxVal) : Math.round(maxVal);
    const tickMidLabel = yTickFormatter ? yTickFormatter(tickMidVal) : Math.round(tickMidVal);

    const crossesDay = timeLabelCrossesDay(timestamps);
    const startTimeStr = formatTimeLabel(timestamps[0], crossesDay);
    const endTimeStr = formatTimeLabel(timestamps[timestamps.length - 1], crossesDay);

    const legendItems = series.length > 6 ? series.slice(0, 6) : series;
    const legendHtml = legendItems.map((s) => `
      <span style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:var(--text-dim)">
        <span class="chart-dot" style="background:${s.color}"></span> ${e(s.name)}
      </span>`).join(' ');
    const moreHtml = series.length > 6
      ? `<span class="faint" style="font-size:11.5px">+${series.length - 6}</span>` : '';

    return `
      <div class="chart-card" id="${id}" data-chart-id="${id}">
        <div class="chart-card-head">
          <div>
            <div class="chart-card-title">
              <span>${e(title)}</span>
              ${legendHtml}
              ${moreHtml}
            </div>
            ${subInfo ? `<div class="faint" style="font-size:11.5px;margin-top:2px">${e(subInfo)}</div>` : ''}
          </div>
          <span class="chart-card-value">${e(currentDisplay)}</span>
        </div>
        <div class="chart-box-wrap" data-wrap-id="${id}" data-svg-w="${width}" data-svg-h="${height}" data-pad-l="${paddingLeft}" data-pad-r="${paddingRight}" data-pad-t="${paddingTop}" data-pad-b="${paddingBottom}">
          <svg class="chart-svg" viewBox="0 0 ${width} ${height}">
            <defs>${gradientsHtml}</defs>
            <line x1="${paddingLeft}" y1="${paddingTop}" x2="${width - paddingRight}" y2="${paddingTop}" stroke="var(--chart-grid)" stroke-dasharray="3,3" />
            <line x1="${paddingLeft}" y1="${getY(tickMidVal).toFixed(1)}" x2="${width - paddingRight}" y2="${getY(tickMidVal).toFixed(1)}" stroke="var(--chart-grid)" stroke-dasharray="3,3" />
            <line x1="${paddingLeft}" y1="${yBase}" x2="${width - paddingRight}" y2="${yBase}" stroke="var(--chart-axis)" />

            <text x="${paddingLeft - 6}" y="${paddingTop + 4}" fill="var(--chart-tick)" font-size="10" text-anchor="end">${e(tickTopLabel)}</text>
            <text x="${paddingLeft - 6}" y="${(getY(tickMidVal) + 3).toFixed(1)}" fill="var(--chart-tick)" font-size="10" text-anchor="end">${e(tickMidLabel)}</text>
            <text x="${paddingLeft - 6}" y="${yBase + 3}" fill="var(--chart-tick)" font-size="10" text-anchor="end">0</text>

            <text x="${paddingLeft}" y="${height - 6}" fill="var(--chart-tick)" font-size="10" text-anchor="start">${e(startTimeStr)}</text>
            <text x="${width - paddingRight}" y="${height - 6}" fill="var(--chart-tick)" font-size="10" text-anchor="end">${e(endTimeStr)}</text>

            ${pathsHtml}

            <line class="chart-crosshair-line" x1="-100" y1="${paddingTop}" x2="-100" y2="${yBase}" style="display:none" />
            ${series.map((s, idx) => `<circle class="chart-indicator-dot dot-${idx}" cx="-100" cy="-100" r="4" fill="${s.color}" stroke="var(--bg-elevated)" stroke-width="2" style="display:none" />`).join('')}
          </svg>
          <div class="chart-tooltip" style="display:none"></div>
        </div>
      </div>`;
  }

  function bindChartGrid(gridEl, specs) {
    if (!gridEl || !specs || !specs.length) return;
    const usable = specs.filter((s) => s.timestamps && s.timestamps.length >= 2);
    if (!usable.length) return;

    const specById = new Map(usable.map((spec) => [spec.id, spec]));
    const wraps = Array.from(gridEl.querySelectorAll('.chart-box-wrap'))
      .filter((wrap) => specById.has(wrap.dataset.wrapId));
    if (!wraps.length) return;

    const specOf = (wrap) => specById.get(wrap.dataset.wrapId);

    function dimsOf(wrap) {
      const width = Number(wrap.dataset.svgW) || 560;
      const height = Number(wrap.dataset.svgH) || 164;
      const padL = Number(wrap.dataset.padL) || 48;
      const padR = Number(wrap.dataset.padR) || 14;
      const padT = Number(wrap.dataset.padT) || 12;
      const padB = Number(wrap.dataset.padB) || 24;
      return { width, height, padL, padR, padT, padB, plotW: width - padL - padR, plotH: height - padT - padB };
    }

    function entryAt(spec, ratio, refTimestamps, refIndex) {
      const count = spec.timestamps.length;
      if (refTimestamps && refTimestamps.length === count) return refIndex;
      const wanted = refTimestamps ? refTimestamps[refIndex] : null;
      if (wanted) {
        let best = -1;
        for (let i = 0; i < count; i += 1) {
          if (spec.timestamps[i] <= wanted) best = i;
          else break;
        }
        if (best >= 0) return best;
      }
      return Math.min(count - 1, Math.max(0, Math.round(ratio * (count - 1))));
    }

    function maxOf(spec) {
      if (spec.fixedMax) return spec.fixedMax;
      let max = 0;
      spec.series.forEach((s) => {
        (s.values || []).forEach((v) => {
          if (v !== null && v !== undefined && Number(v) > max) max = Number(v);
        });
      });
      return max > 0 ? max * 1.15 : 1;
    }

    function yOf(spec, value, d) {
      const max = maxOf(spec);
      return d.padT + d.plotH - (Math.min(max, Math.max(0, Number(value) || 0)) / max) * d.plotH;
    }

    function describe(spec, index) {
      const rows = [];
      spec.series.forEach((s) => {
        const value = s.values ? s.values[index] : null;
        if (value === null || value === undefined) return;
        rows.push({ name: s.name, color: s.color, value });
      });
      return rows;
    }

    const formatValue = (spec, value) => (
      spec.yTickFormatter ? spec.yTickFormatter(value) : String(Math.round(value))
    );

    function syncAt(ratio, sourceWrap) {
      const sourceSpec = specOf(sourceWrap);
      const count = sourceSpec.timestamps.length;
      const refIndex = Math.min(count - 1, Math.max(0, Math.round(ratio * (count - 1))));
      const refTimestamps = sourceSpec.timestamps;
      const crossesDay = timeLabelCrossesDay(refTimestamps);
      const timeStr = formatTimeLabel(refTimestamps[refIndex], crossesDay);

      wraps.forEach((wrap) => {
        const spec = specOf(wrap);
        const line = wrap.querySelector('.chart-crosshair-line');
        const tooltip = wrap.querySelector('.chart-tooltip');
        if (!spec || !line || !tooltip) return;
        const d = dimsOf(wrap);

        const index = entryAt(spec, ratio, refTimestamps, refIndex);
        const targetX = d.padL + (index / Math.max(1, spec.timestamps.length - 1)) * d.plotW;

        line.setAttribute('x1', targetX);
        line.setAttribute('x2', targetX);
        line.style.display = 'block';

        const wrapRect = wrap.getBoundingClientRect();
        const rows = describe(spec, index);
        let contentHtml = `<div class="chart-tooltip-time">${e(timeStr)}</div>`;
        const shown = rows.length > 6
          ? [...rows].sort((a, b) => b.value - a.value).slice(0, 6)
          : rows;
        contentHtml += shown.map((row) => `
          <div class="chart-tooltip-row">
            <span class="chart-dot" style="background:${row.color}"></span>
            <span>${e(row.name)}: <strong>${e(formatValue(spec, row.value))}</strong></span>
          </div>`).join('');
        if (rows.length > shown.length) {
          contentHtml += `<div class="chart-tooltip-row faint">其余 ${rows.length - shown.length} 个容器已折叠</div>`;
        }
        tooltip.innerHTML = contentHtml;
        tooltip.style.display = 'block';

        const tooltipPixelX = (targetX / d.width) * wrapRect.width;
        const tipWidth = tooltip.offsetWidth || 0;
        const maxLeft = Math.max(4, wrapRect.width - tipWidth - 4);
        tooltip.style.left = `${Math.min(maxLeft, Math.max(4, tooltipPixelX - 60))}px`;

        spec.series.forEach((s, dotIndex) => {
          const dot = wrap.querySelector(`.chart-indicator-dot.dot-${dotIndex}`);
          if (!dot) return;
          const value = s.values ? s.values[index] : null;
          if (value === null || value === undefined) { dot.style.display = 'none'; return; }
          dot.setAttribute('cx', targetX);
          dot.setAttribute('cy', yOf(spec, value, d));
          dot.style.display = 'block';
        });
      });
    }

    function hideAll() {
      wraps.forEach((wrap) => {
        const line = wrap.querySelector('.chart-crosshair-line');
        const tooltip = wrap.querySelector('.chart-tooltip');
        if (line) line.style.display = 'none';
        if (tooltip) tooltip.style.display = 'none';
        wrap.querySelectorAll('.chart-indicator-dot').forEach((dot) => { dot.style.display = 'none'; });
      });
    }

    wraps.forEach((wrap) => {
      wrap.addEventListener('mousemove', (event) => {
        gridEl._hoverActive = true;
        const rect = wrap.getBoundingClientRect();
        const d = dimsOf(wrap);
        const px = event.clientX - rect.left;
        const normalizedX = (px / Math.max(1, rect.width)) * d.width;
        const ratio = Math.max(0, Math.min(1, (normalizedX - d.padL) / d.plotW));
        syncAt(ratio, wrap);
      });
      wrap.addEventListener('mouseleave', () => {
        gridEl._hoverActive = false;
        hideAll();
      });
    });
  }

  /** 渲染并挂载响应式折线图网格：悬停期间自动暂缓整块重建，消除 tooltip 闪烁。 */
  function mountLineGrid(gridEl, initialSpecs) {
    if (!gridEl) return { update() {}, dispose() {} };
    let currentSpecs = initialSpecs || [];
    let pendingSpecs = null;

    const calcCardWidth = () => {
      const gw = gridEl.clientWidth || 1120;
      const cols = gw <= 900 ? 1 : 2;
      return Math.max(260, Math.floor((gw - (cols - 1) * 16) / cols) - 34);
    };

    const paint = (specs) => {
      currentSpecs = specs || [];
      const cardW = calcCardWidth();
      gridEl.innerHTML = currentSpecs.map((spec) => renderSingleChartCard(spec, cardW)).join('');
      bindChartGrid(gridEl, currentSpecs);
    };

    const update = (nextSpecs) => {
      if (gridEl._hoverActive) {
        // 用户正在悬停看浮层：只更新卡片顶部当前读数，等鼠标移出后再重绘曲线。
        pendingSpecs = nextSpecs;
        (nextSpecs || []).forEach((spec) => {
          const card = gridEl.querySelector(`[data-chart-id="${spec.id}"]`);
          const valEl = card?.querySelector('.chart-card-value');
          if (valEl && valEl.textContent !== spec.currentDisplay) valEl.textContent = spec.currentDisplay;
        });
        return;
      }
      pendingSpecs = null;
      paint(nextSpecs);
    };

    const onLeave = () => {
      gridEl._hoverActive = false;
      if (pendingSpecs) {
        const next = pendingSpecs;
        pendingSpecs = null;
        paint(next);
      }
    };
    gridEl.addEventListener('mouseleave', onLeave);

    paint(currentSpecs);

    let ro = null;
    if (typeof ResizeObserver === 'function') {
      let lastW = gridEl.clientWidth || 0;
      ro = new ResizeObserver(() => {
        const nowW = gridEl.clientWidth || 0;
        if (nowW > 0 && Math.abs(nowW - lastW) > 16 && !gridEl._hoverActive) {
          lastW = nowW;
          paint(currentSpecs);
        }
      });
      ro.observe(gridEl);
    }

    return {
      update,
      dispose() {
        gridEl.removeEventListener('mouseleave', onLeave);
        if (ro) ro.disconnect();
      },
    };
  }

  AD.Charts = {
    CONTAINER_COLORS,
    formatRate,
    splitSegments,
    timeLabelCrossesDay,
    formatTimeLabel,
    buildSmoothSplinePath,
    renderBarChartHtml,
    mountBarChart,
    renderSingleChartCard,
    bindChartGrid,
    mountLineGrid,
  };
})(window.AD);
