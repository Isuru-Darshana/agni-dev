// AGNI GUARD - line charts and fire risk gauges, drawn as SVG and plain elements.

const AgniCharts = (() => {
    const SVG = 'http://www.w3.org/2000/svg';
    const { STAGES, DAY } = AgniStatus;
    const ZONES = [STAGES.NORMAL, STAGES.ALERT, STAGES.ELEVATED, STAGES.CRITICAL];

    // One fixed colour per node, kept apart from the stage colours
    const NODE_COLOURS = ['#2F6FA3', '#16302B', '#8A3F78', '#6A55B0', '#7D5F14', '#33807C', '#A04A6A'];
    const nodeColour = node => NODE_COLOURS[node.colour % NODE_COLOURS.length];

    const MEASURES = {
        risk: { name: 'Fire risk', field: 'riskScore', format: v => String(Math.round(v)), min: 0, max: 100, zones: true },
        smoke: { name: 'Smoke', field: 'pm25', format: v => `${Math.round(v)} µg/m³`, min: 0 },
        temperature: { name: 'Temperature', field: 'tempFused', format: v => `${v.toFixed(1)} °C` },
        humidity: { name: 'Humidity', field: 'humidityFused', format: v => `${Math.round(v)}%`, min: 0, max: 100 },
        gas: { name: 'Gas', field: 'gasRatio', format: v => `${Math.round(v * 100)}%`, min: 0 }
    };

    function el(tag, attributes = {}, text = '') {
        const node = document.createElementNS(SVG, tag);
        Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
        node.textContent = text;
        return node;
    }

    // Round limits and grid lines for a measure without a fixed scale
    function scaleFor(measure, values) {
        let low = measure.min ?? Math.min(...values);
        let high = measure.max ?? Math.max(...values);
        if (!Number.isFinite(low) || !Number.isFinite(high)) return { low: 0, high: 1, ticks: [] };
        if (high - low < 1e-6) high = low + 1;
        const rough = (high - low) / 4;
        const power = 10 ** Math.floor(Math.log10(rough));
        const step = [1, 2, 2.5, 5, 10].map(n => n * power).find(n => n >= rough);
        if (measure.min === undefined) low = Math.floor(low / step) * step;
        if (measure.max === undefined) high = Math.ceil(high / step) * step;
        const ticks = [];
        for (let i = 0; low + i * step <= high + step / 100; i++) ticks.push(low + i * step);
        return { low, high, ticks };
    }

    // options: nodes (from buildNodes), rows, measure, start, now, label, and peak for the row to point out
    function draw(box, { nodes, rows, measure: key, start, now, label, peak = null }) {
        const measure = MEASURES[key];
        const width = Math.max(260, box.clientWidth);
        const height = box.classList.contains('tall') ? 340 : 280;
        const lines = nodes.map(node => ({
            node, points: rows.filter(row => row.key === node.key && row.online && row.time >= start && row.time <= now)
        }));

        // Nothing to redraw unless there is new data, a new size or a new minute
        const version = [key, width, start - now, Math.floor(now / 60000), lines.map(l => [l.node.key, l.node.online, l.points.length, l.points.at(-1)?.time]), peak && peak.time].join('|');
        if (box.dataset.version === version) return;
        const isNew = box.dataset.view !== `${key}|${start - now}|${nodes.map(n => n.key)}`;
        box.dataset.view = `${key}|${start - now}|${nodes.map(n => n.key)}`;
        box.dataset.version = version;

        const scale = scaleFor(measure, lines.flatMap(line => line.points.map(point => point[measure.field])));
        const x = time => (time - start) / (now - start) * (width - 12);
        const y = value => height - (Math.min(scale.high, Math.max(scale.low, value)) - scale.low) / (scale.high - scale.low) * height;
        const svg = el('svg', { viewBox: `0 0 ${width} ${height + 30}`, height: height + 30, role: 'img', 'aria-label': label });

        if (measure.zones) {
            ZONES.forEach((stage, i) => {
                const top = y(ZONES[i + 1] ? ZONES[i + 1].from : 100);
                svg.append(el('rect', { x: 0, y: top, width, height: y(stage.from || 0) - top, fill: `var(--${stage.key})`, 'fill-opacity': 0.16 }));
                svg.append(el('text', { x: 10, y: top + 18 }, stage.name));
            });
        } else {
            scale.ticks.forEach(tick => {
                svg.append(el('line', { class: 'grid', x1: 0, x2: width, y1: y(tick), y2: y(tick) }));
                if (y(tick) > 20) svg.append(el('text', { class: 'tick', x: 0, y: y(tick) - 5 }, measure.format(tick)));
            });
        }

        const plot = el('g', { class: isNew ? 'plot reveal' : 'plot' });
        svg.append(plot);
        const single = lines.length === 1;
        lines.forEach(({ node, points }) => {
            // The line breaks wherever the node was silent, so missing data never looks like a steady reading
            let path = '';
            points.forEach((point, i) => {
                const previous = points[i - 1];
                const joined = previous && point.time - previous.time <= AgniStatus.offlineAfter(previous);
                if (single && previous && !joined) gap(x(previous.time), x(point.time));
                path += `${joined ? 'L' : 'M'}${x(point.time).toFixed(1)} ${y(point[measure.field]).toFixed(1)}${joined ? '' : 'h.01'} `;
            });
            const last = points.at(-1);
            if (single && !node.online) gap(last ? x(last.time) : 0, width, 'No data');
            if (path) plot.append(el('path', { class: 'line', d: path, stroke: single ? 'var(--ink)' : nodeColour(node) }));
            if (last) {
                const colour = !node.online ? 'var(--offline)' : measure.zones ? `var(--${AgniStatus.stageOf(last).key})` : nodeColour(node);
                const at = { cx: x(last.time), cy: y(last[measure.field]) };
                if (node.online) plot.append(el('circle', { ...at, class: 'ping', r: 7, fill: colour }));
                plot.append(el('circle', { ...at, r: 6, fill: colour, stroke: 'var(--mist)', 'stroke-width': 2 }));
            }
        });

        if (peak) {
            const [px, py] = [x(peak.time), y(peak[measure.field])];
            const right = px > width * 0.6;
            plot.append(el('circle', { class: 'peak', cx: px, cy: py, r: 5 }));
            plot.append(el('text', { class: 'peak-label', x: px + (right ? -10 : 10), y: Math.max(16, py - 10), 'text-anchor': right ? 'end' : 'start' }, `Node ${peak.label} reached ${measure.format(peak[measure.field])}`));
        }

        function gap(from, to, text) {
            plot.append(el('rect', { class: 'gap', x: from, y: 0, width: Math.max(0, to - from), height }));
            if (text && to - from > 90) plot.append(el('text', { x: from + 12, y: height / 2 }, text));
        }

        const days = (now - start) / DAY;
        if (days <= 1) {
            const steps = width < 500 ? 2 : 4;
            for (let i = 0; i <= steps; i++) {
                const time = start + (now - start) * i / steps;
                tickAt(width * i / steps, i === steps ? 'Now' : AgniStatus.formatTime(time, time), i === 0 ? 'start' : i === steps ? 'end' : 'middle');
            }
        } else {
            const every = Math.ceil(days / Math.max(2, Math.floor(width / 90)));
            const first = AgniStatus.startOfDay(start) + DAY;
            for (let i = 0; first + i * DAY < now; i += every) {
                const time = first + i * DAY;
                if (x(time) < width - 50) tickAt(x(time), formatDay(time, days > 8), 'start');
            }
        }
        function tickAt(px, text, anchor) {
            svg.append(el('text', { class: 'tick', x: px, y: height + 22, 'text-anchor': anchor }, text));
        }

        // Point at the chart to read the values at that time
        const cursor = el('line', { class: 'cursor', y1: 0, y2: height, visibility: 'hidden' });
        svg.append(cursor);
        const tip = document.createElement('div');
        tip.className = 'tip';
        tip.hidden = true;
        svg.addEventListener('pointermove', event => {
            const time = start + (event.clientX - svg.getBoundingClientRect().left) / (width - 12) * (now - start);
            const found = lines.map(({ node, points }) => {
                const near = points.reduce((a, b) => (!a || Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a), null);
                return near && Math.abs(near.time - time) <= Math.max(AgniStatus.offlineAfter(near), (now - start) / 200) ? { node, near } : null;
            }).filter(Boolean);
            tip.hidden = !found.length;
            cursor.setAttribute('visibility', found.length ? 'visible' : 'hidden');
            if (!found.length) return;
            const at = x(found[0].near.time);
            cursor.setAttribute('x1', at);
            cursor.setAttribute('x2', at);
            tip.replaceChildren(...[AgniStatus.formatTime(found[0].near.time, now),
                ...found.map(({ node, near }) => `Node ${node.label}: ${measure.format(near[measure.field])}`)].map(text => {
                const line = document.createElement('span');
                line.textContent = text;
                return line;
            }));
            tip.style.left = `${Math.min(at + 12, width - tip.offsetWidth)}px`;
        });
        svg.addEventListener('pointerleave', () => {
            tip.hidden = true;
            cursor.setAttribute('visibility', 'hidden');
        });
        box.replaceChildren(svg, tip);
    }

    function formatDay(time, short) {
        const options = short ? { day: 'numeric', month: 'short' } : { weekday: 'short', day: 'numeric' };
        return new Date(time).toLocaleDateString('en-GB', { ...options, timeZone: AgniStatus.SETTINGS.TIME_ZONE });
    }

    function drawKey(box, nodes) {
        const ids = nodes.map(node => node.key + node.tag).join();
        if (box.dataset.ids === ids) return;
        box.dataset.ids = ids;
        box.replaceChildren(...nodes.map(node => {
            const item = document.createElement('span');
            item.textContent = `Node ${node.label}`;
            item.style.setProperty('--colour', nodeColour(node));
            return item;
        }));
    }

    // ── Gauge ─────────────────────────────────────────
    // The element stays in place between updates, so the marker slides to a new score
    function createGauge() {
        const gauge = document.createElement('div');
        gauge.className = 'gauge';
        ZONES.forEach(stage => {
            const zone = document.createElement('i');
            zone.dataset.stage = stage.key;
            gauge.append(zone);
        });
        const marker = document.createElement('b');
        gauge.append(marker);
        gauge.setAttribute('role', 'img');
        return gauge;
    }

    function updateGauge(gauge, node) {
        const { reading } = node;
        gauge.classList.toggle('faded', !node.online);
        gauge.lastChild.hidden = !reading;
        gauge.setAttribute('aria-label', reading
            ? `Node ${node.label}: ${Math.round(reading.riskScore)} out of 100, ${node.stage.name}${node.online ? '' : ', last known'}` : `Node ${node.label}: no readings yet`);
        [...gauge.querySelectorAll('i')].forEach((zone, i) => zone.classList.toggle('on', node.online && i === node.stage.level));
        if (reading) gauge.lastChild.style.left = `${Math.min(100, Math.max(0, reading.riskScore))}%`;
    }

    function createScale() {
        const scale = document.createElement('div');
        scale.className = 'scale';
        scale.setAttribute('aria-hidden', 'true');
        [0, 25, 50, 75, 100].forEach(value => {
            const tick = document.createElement('span');
            tick.textContent = value;
            tick.style.left = `${value}%`;
            scale.append(tick);
        });
        return scale;
    }

    return { MEASURES, draw, drawKey, formatDay, createGauge, updateGauge, createScale };
})();
