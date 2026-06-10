    const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
    // const REFRESH_INTERVAL_MS = 0.2 * 60 * 10;
    const state = {data: null, activeTab: 'eco'};
    // 顶部导航显示范围：只在导航栏展示前三页按钮，页面数据本身不删除
    const VISIBLE_NAV_IDS = ['eco', 'safe', 'product'];
    // Unity页面范围：前三页共用同一个Unity动画实例，切换页面时只移动iframe，不重新加载
    const UNITY_PAGE_IDS = ['eco', 'safe', 'product'];

    // Unity视角切换坐标配置：每个页面保留独立配置，后续某一页点位不准时只改对应页面
    const UNITY_SWITCH_POINTS = {
      eco: { nx: 0.741324, ny: 0.028906 },
      safe: { nx: 0.741324, ny: 0.028906 },
      product: { nx: 0.741324, ny: 0.028906 }
    };

    // Unity默认切换坐标：当页面未单独配置时作为兜底点位
    const UNITY_SWITCH_POINT = UNITY_SWITCH_POINTS.eco;
    const UNITY_DESIGN_SIZE = { width: 1920, height: 1080 };

// 判断当前页面是否需要挂载Unity动画
function isUnityPage(tabId = state.activeTab) {
    return UNITY_PAGE_IDS.includes(tabId);
}

// 获取当前页面对应的Unity模拟点击点位
function getUnitySwitchPoint(tabId = state.activeTab) {
    return UNITY_SWITCH_POINTS[tabId] || UNITY_SWITCH_POINT;
}

window.__unityDebug = {
    enabled: false,
    revealTop: false,
    lastPoint: null
};

function getUnityCtx() {
    const iframe = document.querySelector('.scene-panel.unity-scene .scene-frame');
    if (!iframe || !iframe.contentWindow) return null;

    const win = iframe.contentWindow;
    const doc = win.document;
    const container = doc.querySelector('#unity-container');
    const canvas = doc.querySelector('#unity-canvas');

    if (!container || !canvas) return null;

    return { iframe, win, doc, container, canvas };
}

function ensureUnityDebugHud() {
    let hud = document.getElementById('unity-debug-hud');
    if (hud) return hud;

    hud = document.createElement('div');
    hud.id = 'unity-debug-hud';
    hud.style.cssText = `
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 99999;
        min-width: 320px;
        padding: 10px 12px;
        background: rgba(2, 12, 30, 0.94);
        border: 1px solid rgba(76, 186, 255, 0.35);
        color: #dff6ff;
        font: 12px/1.6 Consolas, "Microsoft YaHei", monospace;
        white-space: pre-wrap;
        box-shadow: 0 0 12px rgba(0,0,0,.35);
        display: none;
    `;
    document.body.appendChild(hud);
    return hud;
}

function setUnityDebugHud(text, show = true) {
    const hud = ensureUnityDebugHud();
    hud.textContent = text;
    hud.style.display = show ? 'block' : 'none';
}

function updateUnityHoverInfo(e) {
    if (!window.__unityDebug.enabled) return;

    const ctx = getUnityCtx();
    if (!ctx) return;

    const rect = ctx.canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const ux = nx * UNITY_DESIGN_SIZE.width;
    const uy = ny * UNITY_DESIGN_SIZE.height;

    const last = window.__unityDebug.lastPoint;

    setUnityDebugHud(
`Unity 调试：已开启
F9：临时显示 Unity 顶部
在 Unity 区域内移动鼠标，可实时看设计坐标
在 Unity 区域内点击，可记录当前点位

当前设计坐标:
x = ${ux.toFixed(1)}
y = ${uy.toFixed(1)}

当前归一化:
nx = ${nx.toFixed(6)}
ny = ${ny.toFixed(6)}

${last
? `最近一次取点:
x = ${last.ux.toFixed(1)}, y = ${last.uy.toFixed(1)}
nx = ${last.nx.toFixed(6)}, ny = ${last.ny.toFixed(6)}`
: '最近一次取点: 暂无'}`
    );
}

function recordUnityPoint(e) {
    if (!window.__unityDebug.enabled) return;

    const ctx = getUnityCtx();
    if (!ctx) return;

    const rect = ctx.canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const ux = nx * UNITY_DESIGN_SIZE.width;
    const uy = ny * UNITY_DESIGN_SIZE.height;

    window.__unityDebug.lastPoint = { nx, ny, ux, uy };

    const snippet = `${state.activeTab}: { nx: ${nx.toFixed(6)}, ny: ${ny.toFixed(6)} },`;

    navigator.clipboard?.writeText(snippet).catch(() => {});

    setUnityDebugHud(
`已取点，并复制到剪贴板

设计坐标:
x = ${ux.toFixed(1)}
y = ${uy.toFixed(1)}

归一化:
nx = ${nx.toFixed(6)}
ny = ${ny.toFixed(6)}

把下面这行替换掉 UNITY_SWITCH_POINTS 里当前页面对应配置：
${snippet}`
    );
}

function bindUnityDebugEvents() {
    const ctx = getUnityCtx();
    if (!ctx) return false;

    const { canvas } = ctx;
    if (canvas.dataset.debugBound === '1') return true;

    canvas.dataset.debugBound = '1';

    canvas.addEventListener('mousemove', updateUnityHoverInfo, true);
    canvas.addEventListener('click', recordUnityPoint, true);

    return true;
}

let unityDebugBootTimer = null;
function bootUnityDebugBridge() {
    clearInterval(unityDebugBootTimer);

    let count = 0;
    unityDebugBootTimer = setInterval(() => {
        count += 1;
        const ok = bindUnityDebugEvents();
        if (ok || count >= 20) {
            clearInterval(unityDebugBootTimer);
        }
    }, 300);
}

function setUnityRevealTop(reveal, { silent = false } = {}) {
    const ctx = getUnityCtx();
    if (!ctx) {
        if (!silent) {
            setUnityDebugHud('还没拿到 Unity iframe / canvas，等 1~2 秒再试');
        }
        return false;
    }

    const { container } = ctx;

    // 只记录一次原始 top，避免恢复错位
    if (!container.dataset.originTop) {
        container.dataset.originTop = getComputedStyle(container).top;
    }

    window.__unityDebug.revealTop = reveal;

    if (reveal) {
        container.style.setProperty('top', '0px', 'important');

        if (!silent) {
            setUnityDebugHud(
`已临时显示 Unity 顶部
现在去点内层右上角齿轮
点击后 HUD 会记录精确点位
再按 F9 恢复裁切`
            );
        }
    } else {
        container.style.setProperty('top', container.dataset.originTop, 'important');

        if (!silent) {
            setUnityDebugHud('已恢复当前裁切位置');
        }
    }

    return true;
}
// F9 的切换函数，外部也可以调用
function toggleUnityRevealTop() {
    setUnityRevealTop(!window.__unityDebug.revealTop);
}

document.addEventListener('keydown', (e) => {
    // F8：开关调试面板
    if (e.key === 'F8') {
        e.preventDefault();

        window.__unityDebug.enabled = !window.__unityDebug.enabled;

        if (window.__unityDebug.enabled) {
            setUnityDebugHud(
`按下F8 Unity 调试已开启
F9：临时显示 / 恢复 Unity 顶部
然后直接去点内层右上角齿轮取点`
            );
            bootUnityDebugBridge();
        } else {
            setUnityDebugHud('', false);
        }
        return;
    }

    // F9：切换是否显示 Unity 顶部
    if (e.key === 'F9') {
        e.preventDefault();
        toggleUnityRevealTop();
    }
});
// 模拟点击需要一些时间来让 Unity 布局稳定，所以加个小延时
    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    let unityAutoSwitching = false;

// 等待 Unity iframe / canvas 就绪
async function waitForUnityReady(maxTries = 15, interval = 120) {
    for (let i = 0; i < maxTries; i++) {
        const ctx = getUnityCtx();
        if (ctx && ctx.container && ctx.canvas) {
            return ctx;
        }
        await sleep(interval);
    }
    return null;
}

// 自动：露顶 -> 点击内层切换按钮 -> 恢复裁切
async function autoSwitchUnityView(point = getUnitySwitchPoint()) {
    if (!isUnityPage()) return false;
    if (unityAutoSwitching) return false;

    unityAutoSwitching = true;

    try {
        const ctx = await waitForUnityReady();
        if (!ctx) {
            console.warn('[Unity外层] 未拿到 Unity iframe / canvas，自动切换终止');
            return false;
        }

        // 1. 临时露出 Unity 顶部（静默，不弹 HUD）
        const revealed = setUnityRevealTop(true, { silent: true });
        if (!revealed) return false;

        // 2. 给布局一点稳定时间
        await sleep(20);

        // 3. 模拟点击内层右上角按钮
        let ok = dispatchUnityCanvasClick(point.nx, point.ny);

        // 4. 第一次没打中，再补一次
        if (!ok) {
            await sleep(50);
            ok = dispatchUnityCanvasClick(point.nx, point.ny);
        }

        // 5. 稍等一下，让 Unity 吃到这次点击
        await sleep(20);

        // 6. 立刻恢复裁切
        setUnityRevealTop(false, { silent: true });

        console.log('[Unity外层] 自动切换完成，点击结果 =', ok, point);
        return ok;
    } catch (err) {
        console.error('[Unity外层] 自动切换异常：', err);

        // 出错时也强制恢复，避免顶部一直露着
        setUnityRevealTop(false, { silent: true });
        return false;
    } finally {
        unityAutoSwitching = false;
    }
}

function dispatchUnityCanvasClick(nx, ny) {
    const iframe = document.querySelector('.scene-panel.unity-scene .scene-frame');
    if (!iframe || !iframe.contentWindow) return false;

    const win = iframe.contentWindow;
    const doc = win.document;
    const canvas = doc.querySelector('#unity-canvas');
    if (!canvas) return false;

    const rect = canvas.getBoundingClientRect();
    const clientX = rect.left + rect.width * nx;
    const clientY = rect.top + rect.height * ny;

    const common = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX,
        clientY,
        button: 0
    };

    // 让 canvas 先拿到焦点
    canvas.tabIndex = 1;
    if (typeof canvas.focus === 'function') {
        canvas.focus();
    }

    // 先 move，再 down/up，尽量模拟真人点击路径
    if (typeof win.PointerEvent === 'function') {
        canvas.dispatchEvent(new win.PointerEvent('pointermove', {
            ...common,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            buttons: 0
        }));

        canvas.dispatchEvent(new win.PointerEvent('pointerdown', {
            ...common,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            buttons: 1
        }));

        canvas.dispatchEvent(new win.PointerEvent('pointerup', {
            ...common,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            buttons: 0
        }));
    }

    canvas.dispatchEvent(new win.MouseEvent('mousemove', {
        ...common,
        buttons: 0
    }));

    canvas.dispatchEvent(new win.MouseEvent('mousedown', {
        ...common,
        buttons: 1
    }));

    canvas.dispatchEvent(new win.MouseEvent('mouseup', {
        ...common,
        buttons: 0
    }));

    canvas.dispatchEvent(new win.MouseEvent('click', {
        ...common,
        buttons: 0
    }));

    return true;
}

    async function triggerUnitySwitchFromOuterGear(point = getUnitySwitchPoint()) {
    return autoSwitchUnityView(point);
}

    // 获取当前时间的格式化字符串
    function getCurrentTime() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const seconds = String(now.getSeconds()).padStart(2, '0');
        return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
    }

    // 更新时间显示
    function updateTimeDisplay() {
        const timeElement = document.querySelector('.meta-text');
        if (timeElement && state.data) {
            const meta = state.data.meta;
            timeElement.innerHTML = `${meta.weather.temp}°C ${meta.weather.wind} / 湿度${meta.weather.humidity}%<br>${getCurrentTime()}`;
        }
    }

    function fmtNumber(value) {
        return Number(value).toLocaleString('zh-CN');
    }
    // 对比较大的数据进行格式化显示，添加单位
    function formatWan(value, digits = 1) {
    const num = Number(value);
    if (!Number.isFinite(num)) return value;
    if (Math.abs(num) < 10000) return fmtNumber(num);
    const wan = (num / 10000).toFixed(digits).replace(/\.0$/, '');
    return `${wan}万`;
}

function formatOverviewMetric(item) {
    const num = Number(item?.value);
    if (!Number.isFinite(num)) return item?.value ?? '--';
    if ((item?.label || '').includes('总产量')) {
        return formatWan(num, 1);
    }
    return fmtNumber(num);
}

    function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    function titleBar(title, legend) {
        return `
        <div class="panel-title">
          <div class="title-left"><span class="title-dot"></span><span>${title}</span></div>
          ${legend || ''}
        </div>`;
    }

    function ring(percent, color, value, label) {
        return `<div class="ring" style="--p:${clamp(percent, 0, 100)};--c:${color}"><div><div class="ring-value">${value}</div><div class="ring-label">${label}</div></div></div>`;
    }

    function svgLineChart(labels, series, options = {}) {
        const w = 320, h = options.height || 176;
        const left = 24, right = 12, top = 14, bottom = 24;
        const max = Math.max(...series.flatMap(s => s.values), 1);
        const innerW = w - left - right;
        const innerH = h - top - bottom;
        const stepX = labels.length > 1 ? innerW / (labels.length - 1) : innerW;
        const grid = Array.from({length: 4}, (_, i) => {
            const y = top + innerH * i / 3;
            return `<line x1="${left}" y1="${y}" x2="${w - right}" y2="${y}" stroke="rgba(101,190,255,0.12)" stroke-dasharray="4 4"/>`;
        }).join('');
        const xLabels = labels.map((label, i) => `<text x="${left + stepX * i}" y="${h - 6}" text-anchor="middle" fill="#8eb2d1" font-size="10">${label}</text>`).join('');
        const lines = series.map(s => {
            const pts = s.values.map((v, i) => {
                const x = left + stepX * i;
                const y = top + innerH - (v / max) * innerH;
                return [x, y];
            });
            const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' ');
            let area = '';
            if (options.area) {
                const dArea = `${d} L ${pts[pts.length - 1][0]} ${top + innerH} L ${pts[0][0]} ${top + innerH} Z`;
                area = `<path d="${dArea}" fill="${hexToRgba(s.color, 0.18)}" stroke="none"></path>`;
            }
            return `${area}<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.2"/>`;
        }).join('');
        return `<div class="chart-box ${options.tall ? 'tall' : ''}"><svg viewBox="0 0 ${w} ${h}">${grid}${lines}${xLabels}</svg></div>`;
    }

    function svgBarChart(labels, a, b) {
        const w = 320, h = 176, left = 24, right = 10, top = 14, bottom = 28;
        const max = Math.max(...a, ...b, 1);
        const innerW = w - left - right;
        const innerH = h - top - bottom;
        const groupW = innerW / labels.length;
        const barW = Math.min(16, groupW / 3);
        const grid = Array.from({length: 5}, (_, i) => {
            const y = top + innerH * i / 4;
            return `<line x1="${left}" y1="${y}" x2="${w - right}" y2="${y}" stroke="rgba(101,190,255,0.12)" stroke-dasharray="4 4"/>`;
        }).join('');
        const bars = labels.map((label, i) => {
            const baseX = left + groupW * i + groupW / 2;
            const h1 = (a[i] / max) * innerH;
            const h2 = (b[i] / max) * innerH;
            return `
          <rect x="${baseX - barW - 2}" y="${top + innerH - h1}" width="${barW}" height="${h1}" fill="#27dfff" />
          <rect x="${baseX + 2}" y="${top + innerH - h2}" width="${barW}" height="${h2}" fill="#63ffcf" />
          <text x="${baseX}" y="${h - 6}" text-anchor="middle" fill="#8eb2d1" font-size="10">${label}</text>`;
        }).join('');
        return `<div class="chart-box"><svg viewBox="0 0 ${w} ${h}">${grid}${bars}</svg></div>`;
    }

    function svgSingleBarChart(labels, values, colors = []) {
        const w = 320, h = 186, left = 22, right = 10, top = 18, bottom = 34;
        const max = Math.max(...values, 1);
        const innerW = w - left - right;
        const innerH = h - top - bottom;
        const groupW = innerW / labels.length;
        const barW = Math.min(34, groupW * 0.52);
        const grid = Array.from({length: 5}, (_, i) => {
            const y = top + innerH * i / 4;
            return `<line x1="${left}" y1="${y}" x2="${w - right}" y2="${y}" stroke="rgba(101,190,255,0.12)" stroke-dasharray="4 4"/>`;
        }).join('');
        const bars = labels.map((label, i) => {
            const h1 = (values[i] / max) * innerH;
            const x = left + groupW * i + (groupW - barW) / 2;
            const y = top + innerH - h1;
            const color = colors[i] || '#24dfff';
            return `
          <rect x="${x}" y="${y}" width="${barW}" height="${h1}" rx="4" fill="${color}" opacity="0.92" />
          <text x="${x + barW / 2}" y="${y - 6}" text-anchor="middle" fill="${color}" font-size="11" font-weight="700">${fmtNumber(values[i])}</text>
          <text x="${x + barW / 2}" y="${h - 8}" text-anchor="middle" fill="#8eb2d1" font-size="10">${label}</text>`;
        }).join('');
        return `<div class="chart-box tall"><svg viewBox="0 0 ${w} ${h}">${grid}${bars}</svg></div>`;
    }

    function svgStepBars(labels, series) {
        const w = 320, h = 176, left = 24, right = 10, top = 16, bottom = 28;
        const max = Math.max(...series.flatMap(s => s.values), 1);
        const innerW = w - left - right, innerH = h - top - bottom;
        const groupW = innerW / labels.length;
        const barW = Math.min(18, groupW / (series.length + 1));
        const grid = Array.from({length: 4}, (_, i) => {
            const y = top + innerH * i / 3;
            return `<line x1="${left}" y1="${y}" x2="${w - right}" y2="${y}" stroke="rgba(101,190,255,0.12)" stroke-dasharray="4 4"/>`;
        }).join('');
        let bars = '';
        labels.forEach((label, i) => {
            const baseX = left + groupW * i + groupW / 2 - ((series.length * barW) / 2);
            series.forEach((s, idx) => {
                const bh = (s.values[i] / max) * innerH;
                bars += `<rect x="${baseX + idx * (barW + 4)}" y="${top + innerH - bh}" width="${barW}" height="${bh}" fill="${s.color}" opacity="0.9"/>`;
            });
            bars += `<text x="${left + groupW * i + groupW / 2}" y="${h - 6}" text-anchor="middle" fill="#8eb2d1" font-size="10">${label}</text>`;
        });
        return `<div class="chart-box"><svg viewBox="0 0 ${w} ${h}">${grid}${bars}</svg></div>`;
    }

    function svgHBar(labels, values, colors) {
        const max = Math.max(...values, 1);
        return `<div class="kv-list">${labels.map((label, i) => `
        <div class="kv-item">
          <span class="kv-name">${label}</span>
          <div class="progress-line" style="--w:${(values[i] / max) * 100}%;--c:${colors[i] || '#24dfff'}"><span></span></div>
          <span class="kv-value" style="font-size:14px">${values[i]}</span>
        </div>`).join('')}</div>`;
    }

    function hexToRgba(hex, alpha) {
        if (!hex || hex[0] !== '#') return hex;
        const full = hex.length === 4 ? '#' + [...hex.slice(1)].map(x => x + x).join('') : hex;
        const v = parseInt(full.slice(1), 16);
        return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${alpha})`;
    }

    function renderImagePanel(title, images) {
        return `<section class="panel">${titleBar(title)}<div class="image-grid">${[images[0]].filter(Boolean).map(img => `<img src="${img.src}" alt="${img.alt || ''}">`).join('')}</div></section>`;
    }

    function renderHazardPanel(items) {
        const safeItems = Array.isArray(items) ? items : [];
        return `<section class="panel" style="display:flex;flex-direction:column;">${titleBar('重大危险源')}<div class="panel-body" style="flex:1;display:flex;align-items:center;justify-content:center;padding:8px 10px;"><div class="hazard-wrap" style="width:100%;position:relative;"><div class="hazard-orbit outer"></div><div class="hazard-orbit inner"></div><div class="hazard-center">危</div>${safeItems.map((item, i) => {
            const angle = (-90 + (360 / safeItems.length) * i) * Math.PI / 180;
            const nodeX = 50 + Math.cos(angle) * 23;
            const nodeY = 50 + Math.sin(angle) * 30;
            const labelX = 50 + Math.cos(angle) * 30;
            const labelY = 52 + Math.sin(angle) * 50;
            const align = nodeX < 42 ? 'label-right' : (nodeX > 58 ? 'label-left' : 'label-center');

            // 处理特定名称的换行
            let displayName = item.name;
            if (displayName.includes('夹层')) {
                displayName = displayName.replace('夹层', '夹<br>层');
            } else if (displayName.includes('顶部') && displayName.includes('槽')) {
                displayName = displayName.replace('槽顶部', '槽<br>顶部');
            } else if (displayName.includes('内胆')) {
                displayName = displayName.replace('内胆', '内<br>胆');
            }

            return `
        <div class="hazard-node" style="left:${nodeX}%;top:${nodeY}%;color:${item.color}">源</div>
        <div class="hazard-label ${align}" style="left:${labelX}%;top:${labelY}%;color:${item.color}"><span>${displayName}</span><strong>${Number(item.value).toFixed(2)}</strong></div>`;
        }).join('')}</div></div></section>`;
    }

    // 重大危险源表格数据：复用左侧图形模块的数据，保证左右两处展示一致
    function buildHazardTableRows(items) {
        const safeItems = Array.isArray(items) ? items : [];
        return safeItems.map((item, index) => [
            String(index + 1),
            item.name || '',
            Number(item.value || 0).toFixed(2)
        ]);
    }

    /**
     * 行状态判断函数 —— 后续改判断标准只需修改这里
     *
     * @param {Array} row      当前行数据，格式为 [序号, 名称, 数值, ...]
     * @param {string} title   所属模块标题，可用于区分不同模块的规则
     * @returns {'normal'|'error'}
     *
     * 【后续改规则示例】：
     *   设备运载情况：row[2] 为数值列
     *     - 正常：0 ~ 100（视具体设备而定）
     *     - 异常：< 0 或 > 阈值
     *
     *   气体检测：row[2] 为浓度值
     *     - 正常：0 ~ 50 ppm（示例，请根据实际标准调整）
     *     - 异常：> 50 ppm
     *
     *   改法示例（取消注释并修改阈值即可）：
     *     const val = parseFloat(row[2]);
     *     if (title === '气体检测' && val > 50) return 'error';
     *     if (title === '设备运载情况' && val > 100) return 'error';
     */
    function getRowStatus(row, title) {
        // ---- 占位逻辑：当前默认所有行都是正常 ----
        // 后续在这里替换为真实业务规则
        return 'normal';
    }

    function renderStatusTable(title, rows = [], legend = ['正常', '异常'], columns = ['序号', '名称', '数值'], extraClass = '') {
        const safeLegend = Array.isArray(legend) ? legend : [];
        const safeColumns = Array.isArray(columns) && columns.length ? columns : ['序号', '名称', '数值'];
        const safeRows = Array.isArray(rows) ? rows : [];
        const legendHtml = safeLegend.length ? `<div class="panel-legend"><span class="legend-pill" style="color:#34f2a1">${safeLegend[0] || ''}</span><span class="legend-pill" style="color:#ff4f6d">${safeLegend[1] || ''}</span></div>` : '';
        return `<section class="panel ${extraClass || ''}">${titleBar(title, legendHtml)}<div class="panel-body"><div class="table-wrap"><table class="table"><thead><tr>${safeColumns.map(col => `<th>${col}</th>`).join('')}</tr></thead><tbody>${safeRows.map(r => {
            const row = Array.isArray(r) ? r : [];
            // 调用状态判断函数，返回 'normal' 或 'error'
            const status = getRowStatus(row, title);
            // 正常：绿色；异常：红色。如需调整颜色，改这两个值即可
            const rowColor = status === 'error' ? '#ff4f6d' : '#34f2a1';
            // return `<tr style="color:${rowColor}">${safeColumns.map((_, index) => `<td>${row[index] ?? ''}</td>`).join('')}</tr>`;
            return `<tr>${safeColumns.map((_, index) => `<td style="color:${rowColor}">${row[index] ?? ''}</td>`).join('')}</tr>`;

        }).join('')}</tbody></table></div></div></section>`;
    }

    // Unity前三页右侧表格：在设备运载情况和气体检测之间插入重大危险源表格
    function renderUnityRightPanels(page, shared) {
        const panels = Array.isArray(page.rightPanels) ? page.rightPanels : [];
        const hazardTable = renderStatusTable(
            '重大危险源',
            buildHazardTableRows(shared.hazards),
           ['正常', '异常'],  //后端逻辑还没写
            ['序号', '危险源名称', '数值'],
            'stretch-table hazard-table'
        );
        const firstPanel = panels[0] ? renderPanel(panels[0]) : '';
        const restPanels = panels.slice(1).map(renderPanel).join('');
        return `${firstPanel}${hazardTable}${restPanels}`;
    }

    // function renderOverviewKpi(panel) {
    //     return `<section class="panel">${titleBar(panel.title)}<div class="panel-body"><div class="overview-row">${panel.items.map(item => `
    //     <div class="glow-card">
    //       <div class="glow-number" style="color:${item.accent}">${item.value}</div>
    //       <div class="glow-label">${item.label}</div>
    //     </div>`).join('')}</div></div></section>`;
    // }
    function renderOverviewKpi(panel) {
    return `<section class="panel">${titleBar(panel.title)}<div class="panel-body"><div class="overview-row">${panel.items.map(item => `
    <div class="glow-card">
      <div class="glow-number" style="color:${item.accent}">${formatOverviewMetric(item)}</div>
      <!-- 科技感图标 -->
      <div class="tech-badge tech-badge--hex">
        <span class="tech-badge__hex">
          <span class="tech-badge__core"></span>
        </span>
      </div>
      <div class="glow-label">${item.label}</div>
    </div>`).join('')}</div></div></section>`;
}

    /**
     * svgDonutChart — 多项分段饼图（donut 环形）
     *
     * 数据入口：由 renderTotalOutput / renderRareGas 调用
     * @param {Array}  items   每项须含 { name, value, color }
     *                         value 允许负数；渲染时取绝对值计算比例，原始数据不被修改
     * @param {Object} [opts]
     *   r           {number}  环形外半径，默认 38
     *   stroke      {number}  圆环粗细，默认 18
     *   gap         {number}  分段间隙（度），默认 1.5
     *   centerVal   {string}  圆心数值文字
     *   centerLabel {string}  圆心标签文字
     *   centerColor {string}  圆心数值颜色，默认 #ffcf48
     */
    function svgDonutChart(items, opts) {
        opts = opts || {};
        // 饼图参数：半径、线宽、分段间隙（后续可直接在这里调）
        var r           = opts.r      != null ? opts.r      : 50;
        var sw          = opts.stroke != null ? opts.stroke : 20;
        var gap         = opts.gap    != null ? opts.gap    : 1.5;
        // 饼图参数：圆心位置（用于控制饼图在 SVG 内的位置）
        var cx          = opts.cx     != null ? opts.cx     : 68;
        var cy          = opts.cy     != null ? opts.cy     : 68;
        // 饼图参数：圆心文字字号
        var valFontSize   = opts.valFontSize   != null ? opts.valFontSize   : 15;
        var labelFontSize = opts.labelFontSize != null ? opts.labelFontSize : 10;
        // 饼图参数：画布尺寸（修复“位置偏移+体积偏小”）
        var size        = Math.max(cx * 2, cy * 2);
        var centerVal   = opts.centerVal   || '';
        var centerLabel = opts.centerLabel || '';
        var centerColor = opts.centerColor || '#ffcf48';

        // ── 1. 取绝对值，不修改原始数据 ──
        var absValues = items.map(function(item) {
            return Math.abs(Number(item.value) || 0);
        });
        var total = absValues.reduce(function(s, v) { return s + v; }, 0);

        // 总和为 0 时降级：灰色完整圆环
        if (total === 0) {
            return '<svg viewBox="0 0 ' + size + ' ' + size + '" style="width:' + (cx*2) + 'px;height:' + (cy*2) + 'px;display:block">'
                + '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="' + sw + '"/>'
                + (centerVal ? '<text x="' + cx + '" y="' + cy + '" text-anchor="middle" dominant-baseline="central" fill="' + centerColor + '" font-size="' + valFontSize + '" font-weight="800">' + centerVal + '</text>' : '')
                + '</svg>';
        }

        // ── 2. 计算每段起止角度（从顶部 -90° 顺时针） ──
        var totalGap  = gap * items.length;
        var dataAngle = 360 - totalGap;
        var currentAngle = -90;

        var segments = items.map(function(item, i) {
            var absVal   = absValues[i];
            var angle    = (absVal / total) * dataAngle;
            var startDeg = currentAngle;
            var endDeg   = currentAngle + angle;
            currentAngle = endDeg + gap;
            return { item: item, absVal: absVal, startDeg: startDeg, endDeg: endDeg };
        });

        // ── 3. 角度 → SVG 坐标 ──
        function polarToXY(deg, radius) {
            var rad = deg * Math.PI / 180;
            return [cx + radius * Math.cos(rad), cy + radius * Math.sin(rad)];
        }
        function describeArc(startDeg, endDeg, radius) {
            if (Math.abs(endDeg - startDeg) < 0.01) return '';
            var largeArc = (endDeg - startDeg) > 180 ? 1 : 0;
            var p1 = polarToXY(startDeg, radius);
            var p2 = polarToXY(endDeg,   radius);
            return 'M ' + p1[0] + ' ' + p1[1]
                 + ' A ' + radius + ' ' + radius + ' 0 ' + largeArc + ' 1 ' + p2[0] + ' ' + p2[1];
        }

        // ── 4. 所有气体项全部入图（不漏项），比例基于 abs(value) ──
        var paths = segments.map(function(seg) {
            var d = describeArc(seg.startDeg, seg.endDeg, r);
            if (!d) return '';
            var pct = ((seg.absVal / total) * 100).toFixed(1);
            return '<path d="' + d + '" fill="none"'
                + ' stroke="' + seg.item.color + '" stroke-width="' + sw + '"'
                + ' stroke-linecap="butt" opacity="0.92">'
                + '<title>' + seg.item.name + ': ' + fmtNumber(seg.item.value) + ' (' + pct + '%)' + '</title>'
                + '</path>';
        }).join('');

        // ── 5. 圆心文字 ──
        var valY = (centerVal && centerLabel) ? cy - 6 : cy;
        var centerText = centerVal
            ? '<text x="' + cx + '" y="' + valY + '" text-anchor="middle" dominant-baseline="central" fill="' + centerColor + '" font-size="' + valFontSize + '" font-weight="800">' + centerVal + '</text>'
              + (centerLabel ? '<text x="' + cx + '" y="' + (cy + 10) + '" text-anchor="middle" dominant-baseline="central" fill="#d7efff" font-size="' + labelFontSize + '">' + centerLabel + '</text>' : '')
            : '';

        return '<svg viewBox="0 0 ' + size + ' ' + size + '" style="width:' + (cx*2) + 'px;height:' + (cy*2) + 'px;display:block">'
            + '<!-- 轨道底色 -->'
            + '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="' + sw + '"/>'
            + '<!-- 各气体分段，基于 abs(value) 计算比例，所有项全部入图 -->'
            + paths
            + centerText
            + '</svg>';
    }

    /**
     * renderTotalOutput — 气体总产量面板
     *
     * 数据入口：pages.eco.centerLeft[type="total-output"]，panel.items
     * 所有气体项（氧气、氮气、氩气…）全部进入饼图，不漏项
     * 饼图比例基于 abs(item.value) 计算，原始数据不被修改
     * 圆心显示 panel.total（或各项绝对值之和）
     */
    function renderTotalOutput(panel) {
        var safeItems = Array.isArray(panel.items) ? panel.items : [];
        var displayTotal = panel.total != null
            ? fmtNumber(panel.total)
            : fmtNumber(safeItems.reduce(function(s, item) { return s + Math.abs(Number(item.value) || 0); }, 0));
        // 饼图参数：总产量面板中，控制饼图大小与位置
        var donut = svgDonutChart(safeItems, {
            cx: 65, cy: 72, r: 49, stroke: 22,
            valFontSize: 13, labelFontSize: 11,
            centerVal:   displayTotal,
            centerLabel: panel.unit || '',
            centerColor: '#24dfff'
        });
        // 饼图参数：总产量面板中，控制饼图区域占宽（解决位置偏移与过小）
        var donutLayoutStyle = 'grid-template-columns:115px 1fr;gap:12px;';
        return '<section class="panel">' + titleBar(panel.title) + '<div class="panel-body"><div class="ring-layout" style="' + donutLayoutStyle + '">'
            + donut
            + '<div class="kv-list">'
            + safeItems.map(function(item) {
                return '<div class="kv-item"><span class="kv-dot" style="background:' + item.color + '"></span>'
                    + '<span class="kv-name">' + item.name + '</span>'
                    + '<span class="kv-value" style="color:' + item.color + '">' + fmtNumber(item.value) + '</span></div>';
            }).join('')
            + '</div></div></div></section>';
    }

    /**
     * renderRareGas — 稀有气体总产量面板
     *
     * 数据入口：pages.eco.centerLeft[type="rare-gas"]，panel.items
     * 所有气体项（氪氙槽1、氪氙槽2…）全部进入饼图，不漏项
     * 饼图比例基于 abs(item.value) 计算，原始数据不被修改
     * 注：item.value 可能为负数（如氪氙槽1: -7.36），仅饼图渲染时取绝对值
     * item.percent 字段保留用于进度条显示
     */
    function renderRareGas(panel) {
        var safeItems = Array.isArray(panel.items) ? panel.items : [];
        var absTotal = safeItems.reduce(function(s, item) { return s + Math.abs(Number(item.value) || 0); }, 0);
        // 饼图参数：稀有气体面板中，控制饼图大小与位置
        var donut = svgDonutChart(safeItems, {
            cx: 62, cy: 72, r: 50, stroke: 23,
            valFontSize: 16, labelFontSize: 11,
            centerVal:   fmtNumber(absTotal.toFixed(2)),
            centerLabel: '总量',
            centerColor: '#f0b736'
        });
        // 饼图参数：稀有气体面板中，控制饼图区域占宽（解决位置偏移与过小）
        var donutLayoutStyle = 'grid-template-columns:115px 1fr;gap:12px;';
        return '<section class="panel">' + titleBar(panel.title) + '<div class="panel-body"><div class="ring-layout" style="' + donutLayoutStyle + '">'
            + donut
            + '<div class="kv-list">'
            + safeItems.map(function(item) {
                return '<div>'
                    + '<div class="kv-item"><span class="kv-dot" style="background:' + item.color + '"></span>'
                    + '<span class="kv-name">' + item.name + '</span>'
                    + '<span class="kv-value" style="color:' + item.color + '">' + fmtNumber(item.value) + '</span></div>'
                    + '<div class="progress-line" style="--w:' + item.percent + '%;--c:' + item.color + '"><span></span></div>'
                    + '</div>';
            }).join('')
            + '</div></div></div></section>';
    }

        function renderShipmentBars(panel) {
        return `<section class="panel">${titleBar(panel.title)}<div class="panel-body">${svgSingleBarChart(panel.labels, panel.values, panel.colors)}</div></section>`;
    }

    function renderTodayGrid(panel) {
        return `<section class="panel">${titleBar(panel.title)}<div class="panel-body"><div class="today-grid">${panel.items.map(item => `
        <div class="tile"><div><div class="tile-name">📄 ${item.name}</div></div><div class="tile-value">${item.value}</div></div>`).join('')}</div></div></section>`;
    }

    function renderIconMetrics(panel) {
        return `<section class="panel">${titleBar(panel.title)}<div class="panel-body"><div class="icon-grid">${panel.big.map(item => `
        <div class="icon-tile"><div class="icon-mark" style="color:${item.color}">${item.icon}</div><div><div class="icon-name">${item.name}</div><div class="icon-value" style="color:${item.color}">${item.value}</div></div></div>`).join('')}</div></div></section>`;
    }

    function renderDeliveryCards(panel) {
        return `<section class="panel">${titleBar(panel.title)}<div class="panel-body"><div class="delivery-grid">${panel.cards.map((item, i) => `
        <div class="delivery-card" style="box-shadow: inset 0 0 18px ${hexToRgba(item.color, 0.12)}"><div class="delivery-icon" style="color:${item.color}">${['👥', '📄', '🔒'][i] || '⬢'}</div><div class="delivery-value" style="color:${item.color}">${item.value}</div><div class="delivery-name">${item.name}</div></div>`).join('')}</div><div class="mini-grid" style="margin-top:8px">${panel.mini.map((item, i) => `
        <div class="mini-tile" style="background:linear-gradient(180deg, ${hexToRgba(['#7256ff', '#7b5dff', '#26e0bf'][i] || '#24dfff', 0.22)}, rgba(5,20,41,0.95));"><strong>${item.value}</strong><span>${item.name}</span></div>`).join('')}</div></div></section>`;
    }

    function renderLineChart(panel) {
        return `<section class="panel">${titleBar(panel.title)}<div class="panel-body">${svgLineChart(panel.labels, panel.series, {area: false})}</div></section>`;
    }

    function renderBarPanel(panel) {
        const legendHtml = `<div class="panel-legend"><span class="legend-pill" style="color:#f0d349">昨日</span><span class="legend-pill" style="color:#63ffcf">今日</span></div>`;
        return `<section class="panel">${titleBar(panel.title, legendHtml)}<div class="panel-body">${svgBarChart(panel.labels, panel.valuesA, panel.valuesB)}</div></section>`;
    }

    function renderAreaCompare(panel) {
        const legendHtml = `<div class="panel-legend">${panel.series.map(s => `<span class="legend-pill" style="color:${s.color}">${s.name}</span>`).join('')}</div>`;
        return `<section class="panel">${titleBar(panel.title, legendHtml)}<div class="panel-body">${svgLineChart(panel.labels, panel.series, {
            area: true,
            tall: true
        })}</div></section>`;
    }

    function renderPeopleRing(panel) {
        return `<section class="panel">${titleBar(panel.title)}<div class="panel-body"><div class="people-layout">${ring(72, '#ffb63c', panel.total, panel.unit)}<div class="people-notes"><div class="note-row" style="--c:#ffcc51">${panel.outText}</div><div class="note-row" style="--c:#d9dce1">${panel.otherText}</div></div></div></div></section>`;
    }

    function renderMultiLine(panel) {
        const legendHtml = `<div class="panel-legend">${panel.series.map(s => `<span class="legend-pill" style="color:${s.color}">${s.name}</span>`).join('')}</div>`;
        return `<section class="panel">${titleBar(panel.title, legendHtml)}<div class="panel-body">${svgLineChart(panel.labels, panel.series, {area: false})}</div></section>`;
    }

    function renderStepBars(panel) {
        const legendHtml = `<div class="panel-legend">${panel.series.map(s => `<span class="legend-pill" style="color:${s.color}">${s.name}</span>`).join('')}</div>`;
        return `<section class="panel">${titleBar(panel.title, legendHtml)}<div class="panel-body">${svgStepBars(panel.labels, panel.series)}</div></section>`;
    }

    function renderOperationRadial(panel) {
        const colors = panel.items.map(i => i.color).join(',');
        const bg = `conic-gradient(${colors})`;
        return `<section class="panel">${titleBar(panel.title, `<div class="panel-legend"><span class="small-tab">三万五</span><span class="small-tab">四万</span></div>`)}<div class="panel-body"><div class="ring-layout"><div class="ring" style="--p:100;--c:#24dfff;background:${bg};"><div><div class="ring-value">◎</div><div class="ring-label">设备群</div></div></div><div class="radial-list">${panel.items.map(item => `<div class="radial-item" style="color:${item.color}"><strong>${item.value}%</strong>${item.name}</div>`).join('')}</div></div></div></section>`;
    }

    function renderPowerDays(panel) {
        return `<section class="panel">${titleBar(panel.title, `<div class="panel-legend"><span class="small-tab">三万五</span><span class="small-tab">四万</span></div>`)}<div class="panel-body"><div class="days-grid">${panel.cards.map(item => `<div class="days-card"><strong style="color:${item.color}">${item.value}</strong><span>${item.unit}</span></div>`).join('')}</div><div class="tag-list">${panel.list.map(t => `<div class="tag"><span>${t}</span><span>▸</span></div>`).join('')}</div></div></section>`;
    }

    function renderCalendarSummary(panel) {
        const icons = ['🗂', '☑', '♯'];
        return `<section class="panel">${titleBar(panel.title)}<div class="panel-body"><div class="calendar-card"><div class="calendar-total"><div><strong>${panel.total}</strong><span>总数量</span></div></div><div class="calendar-items">${panel.items.map((item, i) => `<div class="calendar-row"><div class="calendar-icon" style="background:${hexToRgba(item.color, 0.14)}; color:${item.color}">${icons[i] || '◉'}</div><div class="calendar-text"><strong style="color:${item.color}">${item.value}</strong><span>${item.name}</span></div></div>`).join('')}</div></div></div></section>`;
    }

    function renderPanel(panel) {
        switch (panel.type) {
            case 'overview-kpi':
                return renderOverviewKpi(panel);
            case 'total-output':
                return renderTotalOutput(panel);
            case 'rare-gas':
                return renderRareGas(panel);
            case 'shipment-bars':
                return renderShipmentBars(panel);
            case 'today-grid':
                return renderTodayGrid(panel);
            case 'icon-metrics':
                return renderIconMetrics(panel);
            case 'delivery-cards':
                return renderDeliveryCards(panel);
            case 'status-table':
                return renderStatusTable(panel.title, panel.rows, panel.legend, panel.columns, panel.className);
            case 'line-chart':
                return renderLineChart(panel);
            case 'bar-chart':
                return renderBarPanel(panel);
            case 'area-compare':
                return renderAreaCompare(panel);
            case 'people-ring':
                return renderPeopleRing(panel);
            case 'multi-line':
                return renderMultiLine(panel);
            case 'step-bars':
                return renderStepBars(panel);
            case 'operation-radial':
                return renderOperationRadial(panel);
            case 'power-days':
                return renderPowerDays(panel);
            case 'calendar-summary':
                return renderCalendarSummary(panel);
            default:
                return `<section class="panel">${titleBar(panel.title || '模块')}<div class="panel-body">待补充</div></section>`;
        }
    }

    function renderSceneOverlay(overlay) {
        if (!overlay || !overlay.floors) return '';
        return `<div class="scene-floor-overlay"><div class="floor-line"></div>${overlay.floors.map(item => `<div class="floor-item"><div class="floor-level">${item.level}</div><div class="floor-name">${item.name}</div></div>`).join('')}</div>`;
    }

    function renderVideoStrip() {
        return `<section class="video-strip panel"><div class="panel-title"><div class="title-left"><span class="title-dot"></span><span>监控视频</span></div></div><div class="video-body"></div></section>`;
    }

    function renderDefaultPage(page, shared) {
        const leftColumnClass = page.layout === 'eco-optimized' ? 'left-column eco-left-column' : 'left-column';
        const rightStackClass = page.layout === 'eco-optimized' ? 'right-stack stack eco-right-stack' : 'right-stack stack';
        return `
        <div class="main dashboard-mode">
          <div class="${leftColumnClass}">
            ${renderImagePanel(shared.leftImageTitle, shared.leftImages)}
            ${renderHazardPanel(shared.hazards)}
            ${renderStatusTable('气体检测', shared.gasRows, null, ['序号', '气体名称', '数值'])}
          </div>

          <div class="center-wrap">
   <div class="center-side stack">${page.centerLeft.map(renderPanel).join('')}</div>
            ${
            isUnityPage()
                ? `
        <section id="unity-scene-slot" class="scene-panel unity-scene"></section>
        `
                : `
        <section class="scene-panel" style="background-image:url('${page.scene}')">
            ${renderSceneOverlay(page.sceneOverlay)}
        </section>
        `
        }
          </div>


          <div class="right-wrap">
            <div class="${rightStackClass}">${page.rightPanels.map(renderPanel).join('')}</div>
            ${renderVideoStrip()}
          </div>
        </div>`;
    }

    function renderGallery(page) {
        const imgs = page.images;
        return `
        <div class="main gallery-mode">
          <div class="gallery-shell">
            <div class="gallery-layout">
              <div>
                <div class="gallery-header"><div class="gallery-title"><span class="title-dot"></span><span>${page.leftTitle}</span></div><div class="small-tabs">${page.tabs.map(t => `<span class="small-tab">${t}</span>`).join('')}</div></div>
                <div class="gallery-board">
                  <div class="left-col">
                    <div class="gallery-card"><img src="${(imgs || [])[0] || ""}" alt=""></div>
                    <div class="gallery-card"><img src="${(imgs || [])[1] || ""}" alt=""></div>
                  </div>
                  <div class="gallery-card"><img src="${(imgs || [])[2] || ""}" alt=""></div>
                  <div class="gallery-card"><img src="${(imgs || [])[3] || ""}" alt=""></div>
                  <div class="gallery-card"><img src="${(imgs || [])[4] || ""}" alt=""></div>
                  <div class="gallery-card"><img src="${(imgs || [])[5] || ""}" alt=""></div>
                </div>
              </div>
              <div class="video-slim panel"><div class="panel-title"><div class="title-left"><span class="title-dot"></span><span>监控视频</span></div></div><div class="video-body"></div></div>
            </div>
          </div>
        </div>`;
    }

    function renderDualGallery(page) {
        const imgs = page.images;
        return `
        <div class="main dual-gallery-mode">
          <div class="gallery-shell">
            <div class="gallery-layout">
              <div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:8px">
                  <div class="gallery-header"><div class="gallery-title"><span class="title-dot"></span><span>${page.leftTitle}</span></div></div>
                  <div class="gallery-header"><div class="gallery-title"><span class="title-dot"></span><span>${page.rightTitle}</span></div><div class="small-tabs">${page.tabs.map(t => `<span class="small-tab">${t}</span>`).join('')}</div></div>
                </div>
                <div class="gallery-board">
                  <div class="left-col">
                    <div class="gallery-card"><img src="${(imgs || [])[0] || ""}" alt=""></div>
                    <div class="gallery-card"><img src="${(imgs || [])[1] || ""}" alt=""></div>
                  </div>
                  <div class="gallery-card"><img src="${(imgs || [])[2] || ""}" alt=""></div>
                  <div class="gallery-card"><img src="${(imgs || [])[3] || ""}" alt=""></div>
                  <div class="gallery-card"><img src="${(imgs || [])[4] || ""}" alt=""></div>
                  <div class="gallery-card"><img src="${(imgs || [])[5] || ""}" alt=""></div>
                </div>
              </div>
              <div class="video-slim panel"><div class="panel-title"><div class="title-left"><span class="title-dot"></span><span>监控视频</span></div></div><div class="video-body"></div></div>
            </div>
          </div>
        </div>`;
    }

    function renderPage(page, shared) {
    // Unity页面不再走“整块拼 HTML + 整块重绘”
    // 改成：先渲染一次外壳，后续只更新局部区域，避免Unity槽位被销毁
    if (isUnityPage()) return renderUnityDashboardShell(page);

    if (page.type === 'gallery') return renderGallery(page);
    if (page.type === 'dual-gallery') return renderDualGallery(page);
    return renderDefaultPage(page, shared);
}

// Unity页面：只负责渲染一次“骨架”
// 前三页切换和 5 分钟刷新时，只更新局部数据，不重建中间Unity槽位
function renderUnityDashboardShell(page) {
    const leftColumnClass = page.layout === 'eco-optimized'
        ? 'left-column eco-left-column'
        : 'left-column';

    const rightStackClass = page.layout === 'eco-optimized'
        ? 'right-stack stack eco-right-stack'
        : 'right-stack stack';

    return `
    <div id="unity-dashboard-shell" class="main dashboard-mode unity-dashboard-mode">
      <div id="unity-left-column" class="${leftColumnClass}">
        <div id="unity-left-image-slot" style="display:contents"></div>
        <div id="unity-hazard-slot" style="display:contents"></div>
        <div id="unity-gas-slot" style="display:contents"></div>
      </div>

      <div class="center-wrap">
        <div id="unity-center-left-slot" class="center-side stack"></div>
        <section id="unity-scene-slot" class="scene-panel unity-scene"></section>
      </div>

      <div class="right-wrap unity-right-wrap">
        <div id="unity-right-panels-slot" class="${rightStackClass}"></div>
      </div>
    </div>`;
}

// Unity页面：每次切页或刷新数据时，只更新这些局部区域
function updateUnityDashboardLiveRegions(page, shared) {
    const leftColumn = document.getElementById('unity-left-column');
    const leftImageSlot = document.getElementById('unity-left-image-slot');
    const hazardSlot = document.getElementById('unity-hazard-slot');
    const gasSlot = document.getElementById('unity-gas-slot');
    const centerLeftSlot = document.getElementById('unity-center-left-slot');
    const rightPanelsSlot = document.getElementById('unity-right-panels-slot');

    if (leftColumn) {
        leftColumn.className = page.layout === 'eco-optimized'
            ? 'left-column eco-left-column'
            : 'left-column';
    }

    if (rightPanelsSlot) {
        rightPanelsSlot.className = page.layout === 'eco-optimized'
            ? 'right-stack stack eco-right-stack'
            : 'right-stack stack';
    }

    if (leftImageSlot) {
        leftImageSlot.innerHTML = renderImagePanel(shared.leftImageTitle, shared.leftImages);
    }

    if (hazardSlot) {
        hazardSlot.innerHTML = renderHazardPanel(shared.hazards);
    }

    if (gasSlot) {
        gasSlot.innerHTML = renderStatusTable('气体检测', shared.gasRows, null, ['序号', '气体名称', '数值'], 'stretch-table');
    }

    if (centerLeftSlot) {
        centerLeftSlot.innerHTML = (page.centerLeft || []).map(renderPanel).join('');
    }

    if (rightPanelsSlot) {
        rightPanelsSlot.innerHTML = renderUnityRightPanels(page, shared);
    }

    // Unity 只挂回去，不重建
    // mountUnityFrameIfNeeded();
}

    // =========================
    // Unity 常驻实例：避免 renderApp() 时被销毁重建
    // =========================
    let unityPersistentFrame = null;

    // 只创建一次 Unity iframe
function getPersistentUnityFrame() {
    if (!unityPersistentFrame) {
        const iframe = document.createElement('iframe');
        iframe.className = 'scene-frame';
        iframe.src = './unity-module/index.html';
        iframe.setAttribute('frameborder', '0');
        iframe.setAttribute('scrolling', 'no');
        iframe.setAttribute('allowfullscreen', '');

        // 方便排查：确认是不是同一个 iframe
        iframe.dataset.instanceId = 'unity-' + Date.now();

        iframe.addEventListener('load', () => {
            console.log('[Unity外层] iframe load：', iframe.dataset.instanceId);
        });

        unityPersistentFrame = iframe;
        console.log('[Unity外层] 创建 iframe：', iframe.dataset.instanceId);
    }
    return unityPersistentFrame;
}

// 只创建一次大屏外壳，后续只更新内容，不整页重建
function ensureAppShell() {
    const app = document.getElementById('app');
    if (document.getElementById('page-root')) return;

    app.innerHTML = `
    <div class="dashboard">
      <header class="topbar">
        <div class="brand-wrap"><div class="brand">澳森特钢9号制氧厂智慧大屏</div></div>
        <div class="tabs" id="tabs-root"></div>
        <div class="meta">
          <span class="weather-icon">☁️</span>
          <div class="meta-text"></div>
          <div class="gear" data-action="unity-switch" title="切换Unity视角">⚙️</div>
        </div>
      </header>

      <div id="page-root"></div>

      <!-- Unity 暂存区：离开Unity页面时放到屏幕外，不能 display:none，否则Unity WebGL可能重新加载 -->
      <div id="unity-parking" class="scene-panel unity-scene" style="position:fixed;left:-100000px;top:0;width:810px;height:1000px;visibility:hidden;overflow:hidden;pointer-events:none;"></div>
    </div>`;
}

// 页面分层：Unity层常驻不销毁；非Unity页面渲染到另一层，避免移动/重建Unity iframe
function ensurePageLayers() {
    const pageRoot = document.getElementById('page-root');
    if (!pageRoot) return {};

    pageRoot.style.position = 'relative';
    pageRoot.style.height = 'calc(1080px - 58px)';
    pageRoot.style.overflow = 'hidden';

    let unityRoot = document.getElementById('unity-page-root');
    let nonUnityRoot = document.getElementById('non-unity-page-root');

    if (!unityRoot) {
        unityRoot = document.createElement('div');
        unityRoot.id = 'unity-page-root';
        unityRoot.style.position = 'absolute';
        unityRoot.style.inset = '0';
        pageRoot.appendChild(unityRoot);
    }

    if (!nonUnityRoot) {
        nonUnityRoot = document.createElement('div');
        nonUnityRoot.id = 'non-unity-page-root';
        nonUnityRoot.style.position = 'absolute';
        nonUnityRoot.style.inset = '0';
        nonUnityRoot.style.display = 'none';
        pageRoot.appendChild(nonUnityRoot);
    }

    return { pageRoot, unityRoot, nonUnityRoot };
}

// 显示Unity层：不重建中间面板，Unity iframe 保持在原 scene-panel 内
function showUnityPageLayer(unityRoot, nonUnityRoot) {
    if (unityRoot) {
        unityRoot.style.visibility = 'visible';
        unityRoot.style.pointerEvents = 'auto';
    }
    if (nonUnityRoot) {
        nonUnityRoot.style.display = 'none';
        nonUnityRoot.innerHTML = '';
    }
}

// 显示非Unity层：Unity层只隐藏，不移动iframe、不display:none、不销毁
function showNonUnityPageLayer(unityRoot, nonUnityRoot) {
    if (unityRoot) {
        unityRoot.style.visibility = 'hidden';
        unityRoot.style.pointerEvents = 'none';
    }
    if (nonUnityRoot) {
        nonUnityRoot.style.display = 'block';
    }
}

// 在刷新 page-root 前，先把 Unity iframe 挪到外面的暂存区
function moveUnityFrameToParking() {
    const parking = document.getElementById('unity-parking');
    if (!parking || !unityPersistentFrame) return;

    if (unityPersistentFrame.parentNode !== parking) {
        const slot = document.getElementById('unity-scene-slot');
        if (slot) {
            const rect = slot.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                parking.style.width = rect.width + 'px';
                parking.style.height = rect.height + 'px';
            }
        }
        console.log('[Unity外层] 挪到 parking：', unityPersistentFrame.dataset.instanceId);
        parking.appendChild(unityPersistentFrame);
    }
}
// Unity挂载函数：前三页共用同一个iframe，只移动位置，不重新加载Unity
function mountUnityFrameIfNeeded() {
    if (!isUnityPage()) return;

    const slot = document.getElementById('unity-scene-slot');
    if (!slot) return;

    const iframe = getPersistentUnityFrame();

    // 已经在当前位置，就不要重复 append
    if (iframe.parentNode === slot) {
        console.log('[Unity外层] 已在 slot，跳过 append：', iframe.dataset.instanceId || 'no-id');
        return;
    }

    console.log('[Unity外层] 挂回 slot：', iframe.dataset.instanceId || 'no-id');
    slot.appendChild(iframe);
}
    // 核心渲染函数：根据 state.data 和 state.activeTab 渲染对应页面


    function renderApp() {
    if (!state.data) {
        document.getElementById('app').innerHTML = '<div class="dashboard"><div class="topbar"><div class="brand">加载中...</div></div></div>';
        return;
    }

    // 只初始化一次整体外壳
    ensureAppShell();
    const { unityRoot, nonUnityRoot } = ensurePageLayers();

    const {meta, navigation, shared, pages} = state.data;
    const currentPage = pages[state.activeTab];

    const tabsRoot = document.getElementById('tabs-root');
    const metaText = document.querySelector('.meta-text');

    // 先更新顶部 tabs：只渲染前三页按钮，并沿用现有居中布局
    tabsRoot.innerHTML = navigation
        .filter(item => VISIBLE_NAV_IDS.includes(item.id))
        .map(item => `<div class="tab ${item.id === state.activeTab ? 'active' : ''}" data-tab="${item.id}">${item.name}</div>`)
        .join('');

    // 再更新时间天气
    if (metaText) {
        metaText.innerHTML = `${meta.weather.temp}°C ${meta.weather.wind} / 湿度${meta.weather.humidity}%<br>${getCurrentTime()}`;
    }

    // =========================
    // 关键修复：
    // 前三页共用一个稳定骨架，切页只更新局部，不重建Unity槽位
    // =========================
    if (isUnityPage()) {
        const unityShell = document.getElementById('unity-dashboard-shell');
        showUnityPageLayer(unityRoot, nonUnityRoot);

        // 第一次进入Unity页面，才创建骨架
        if (!unityShell) {
            // 只创建一次前三页共用的Unity壳
            unityRoot.innerHTML = renderUnityDashboardShell(currentPage);
        }

        // 后续每次切页/刷新，只更新局部数据区域
        updateUnityDashboardLiveRegions(currentPage, shared);

        // 再把 Unity iframe 挂回固定槽位
        mountUnityFrameIfNeeded();

    } else {
        // 非Unity页仍然正常整页渲染
        // Unity层只隐藏不销毁，避免 iframe 因移动父节点而重新加载
        showNonUnityPageLayer(unityRoot, nonUnityRoot);

        nonUnityRoot.innerHTML = renderPage(currentPage, shared);
    }

    // tab 点击
    document.querySelectorAll('[data-tab]').forEach(el => {
        el.onclick = () => {
            state.activeTab = el.dataset.tab;
            location.hash = state.activeTab;
            renderApp();
        };
    });

        // Unity切换按钮：前三页都保留模拟点击切换视角能力
        const gearBtn = document.querySelector('[data-action="unity-switch"]');
        if (gearBtn) {
            gearBtn.onclick = async () => {
                if (!isUnityPage()) return;

                const point = getUnitySwitchPoint();
        console.log('[Unity外层] 开始自动切换，point =', point);

        // 防止连点
        gearBtn.style.pointerEvents = 'none';
        gearBtn.style.opacity = '0.7';

        try {
            const ok = await autoSwitchUnityView(point);
            if (!ok) {
                console.warn('[Unity外层] 自动切换失败，可能是 Unity 还没完全加载，或者坐标需要微调');
            }
        } finally {
            gearBtn.style.pointerEvents = '';
            gearBtn.style.opacity = '';
        }
    };
}

    if (isUnityPage()) {
        bootUnityDebugBridge();
    }
}


    async function loadDashboard() {
        const res = await fetch('/api/dashboard?t=' + Date.now());
        const data = await res.json();
        const currentTab = state.activeTab;
        state.data = data;
        const active = data.navigation.find(item => item.active);
        if (currentTab && data.pages[currentTab]) {
            state.activeTab = currentTab;
        } else if (active) {
            state.activeTab = active.id;
        }
        const hash = location.hash.replace('#', '');
        if (hash && data.pages[hash]) state.activeTab = hash;
        renderApp();
    }

    async function init() {
        try {
            await loadDashboard();
            window.addEventListener('hashchange', () => {
                const next = location.hash.replace('#', '');
                if (next && state.data.pages[next]) {
                    state.activeTab = next;
                    renderApp();
                }
            });
            // 每秒更新时间显示
            setInterval(updateTimeDisplay, 1000);
            setInterval(() => {
                loadDashboard().catch(console.error);
            }, REFRESH_INTERVAL_MS);
        } catch (err) {
            document.getElementById('app').innerHTML = `<div class="dashboard"><div class="topbar"><div class="brand">加载失败</div></div><div style="padding:24px;color:#fff">${err}</div></div>`;
        }
    }

    init();

(function(){
    var W=1920, H=1080;
    function applyScale(){
        var d=document.querySelector('.dashboard');
        if(!d) return;
        var sw=window.innerWidth, sh=window.innerHeight;
        var s=Math.min(sw/W, sh/H);
        var dx=(sw-W*s)/2, dy=(sh-H*s)/2;
        d.style.position='fixed';
        d.style.left=dx+'px';
        d.style.top=dy+'px';
        d.style.transform='scale('+s+')';
        d.style.transformOrigin='0 0';
    }
    window.addEventListener('resize', applyScale);
    window.addEventListener('load', applyScale);
    document.addEventListener('DOMContentLoaded', applyScale);
})();
