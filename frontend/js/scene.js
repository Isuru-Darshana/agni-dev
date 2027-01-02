// AGNI GUARD - the hills, one light per node, and the weather over them.
// Movement always means something: mist drifts only while nodes are reporting, smoke rises only where a node
// reports a warning, rain falls only when a node reports rain, and a dot travels only when a reading arrives.

const AgniScene = (() => {
    const NARROW = 1180; // Same width as the first media query in style.css
    const SVG = 'http://www.w3.org/2000/svg';
    const CENTRAL = 'central';
    const hero = document.getElementById('hero');
    const ridgesSvg = document.getElementById('ridges');
    const box = document.getElementById('lights');
    const canvas = document.getElementById('weather');
    const context = canvas.getContext('2d');
    const still = matchMedia('(prefers-reduced-motion: reduce)');

    let width = 0;
    let height = 0;
    let mid = () => 0;
    let state = { nodes: [], page: 'live', loaded: false };
    let places = new Map();
    let onChoose = () => {};

    // ── Hills ─────────────────────────────────────────
    function drawRidges() {
        width = hero.clientWidth;
        height = hero.clientHeight;
        const narrow = width <= NARROW;
        const low = state.page !== 'live' ? 0.6 : 1; // Lower hills behind the shorter headings
        const scale = narrow ? 0.62 : 1;
        // Hills rise on the right on wide screens, leaving room for the text
        const rise = px => {
            if (narrow) return 0.5;
            const t = Math.min(1, Math.max(0, (px / width - 0.33) / 0.43));
            return t * t * (3 - 2 * t);
        };
        const bump = (px, size, length, shift, power) => size * scale * Math.abs(Math.sin(px / (length * scale) + shift)) ** power;
        const ridges = {
            far: px => height - low * ((narrow ? 150 : 115) + 200 * rise(px) * (narrow ? 0.35 : 1) + bump(px, 46, 118, 0.5, 0.8) + 20 * Math.sin(px / 310)),
            mid: px => height - low * ((narrow ? 90 : 78) + 125 * rise(px) * (narrow ? 0.3 : 1) + bump(px, 34, 165, 1.4, 0.9) + 10 * Math.sin(px / 90)),
            near: px => height - low * (34 + 52 * rise(px) + bump(px, 20, 210, 0.2, 0.9) + 5 * Math.sin(px / 60))
        };
        mid = ridges.mid;

        ridgesSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        Object.entries(ridges).forEach(([name, ridge]) => {
            let path = `M0 ${height}`;
            for (let px = 0; px < width + 6; px += 6) path += `L${px} ${ridge(px).toFixed(1)}`;
            let shape = ridgesSvg.querySelector(`.${name}`);
            if (!shape) {
                shape = document.createElementNS(SVG, 'path');
                shape.setAttribute('class', name);
                ridgesSvg.append(shape);
            }
            shape.setAttribute('d', `${path}L${width + 6} ${height}Z`);
        });

        const ratio = Math.min(2, window.devicePixelRatio || 1);
        if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
            canvas.width = Math.round(width * ratio);
            canvas.height = Math.round(height * ratio);
            context.setTransform(ratio, 0, 0, ratio, 0, 0);
        }
    }

    // ── Lights ────────────────────────────────────────
    function describeLight(node) {
        const hot = Boolean(node.reading) && node.stage.level >= 2 && (node.online || Date.now() - node.reading.time <= AgniStatus.DAY);
        const text = !node.reading ? 'No readings yet' : !node.online ? `Silent, was ${node.stage.name}`
            : node.stage.key === 'rain' ? 'Rain' : ['All clear', 'Watch', 'Warning signs', 'Possible fire'][node.stage.level];
        return { key: node.key, name: `Node ${node.label}`, short: node.label, text, stage: node.online ? node.stage.key : 'offline', live: node.online, hot };
    }

    function drawLights() {
        box.hidden = state.page !== 'live' || !state.loaded;
        places = new Map();
        if (box.hidden) {
            smoke = [];
            return;
        }
        const narrow = width <= NARROW;
        const lights = state.nodes.map(describeLight);
        if (!narrow) {
            const live = state.nodes.some(node => node.online);
            lights.splice(Math.ceil(lights.length / 2), 0, { key: CENTRAL, name: 'Central node', short: 'Central', text: live ? 'Receiving' : document.body.classList.contains('with-places') && state.nodes.some(node => node.reading) ? 'Not responding' : 'Nothing received', stage: live ? 'normal' : 'offline', live });
        }
        const left = narrow ? 0 : width * 0.52;
        const slot = (width - left - (narrow ? 0 : 40)) / lights.length;

        const old = new Map([...box.children].map(item => [item.dataset.key, item]));
        lights.forEach((light, i) => {
            const px = left + slot * (i + 0.5);
            const item = old.get(light.key) || createLight(light);
            old.delete(light.key);
            item.className = `light${light.hot ? ' hot' : ''}${light.live ? ' live' : ''}`;
            item.dataset.stage = light.stage;
            item.style.left = `${px}px`;
            item.style.top = `${mid(px)}px`;
            item.querySelector('strong').textContent = slot >= 150 ? light.name : light.short;
            const small = item.querySelector('small');
            small.textContent = light.text;
            small.hidden = slot < 150;
            if (light.key !== CENTRAL) item.setAttribute('aria-label', `${light.name}: ${light.text}. Show its readings.`);
            places.set(light.key, { x: px, y: mid(px), hot: light.hot });
        });
        old.forEach(item => item.remove());
    }

    function createLight(light) {
        const item = document.createElement(light.key !== CENTRAL ? 'button' : 'div');
        item.dataset.key = light.key;
        item.innerHTML = '<span class="chip"><strong></strong><small></small></span><span class="stem"></span><span class="bulb"></span>';
        if (light.key !== CENTRAL) {
            item.type = 'button';
            item.addEventListener('click', () => onChoose(light.key));
        }
        box.append(item);
        return item;
    }

    // ── Weather ───────────────────────────────────────
    const mist = Array.from({ length: 6 }, (_, i) => ({ x: Math.random(), y: 0.45 + 0.09 * i, size: 0.22 + Math.random() * 0.16, speed: 0.004 + Math.random() * 0.006 }));
    const drops = Array.from({ length: 140 }, () => ({ x: Math.random(), y: Math.random(), speed: 0.9 + Math.random() * 0.5 }));
    let smoke = [];
    let signals = [];
    let visible = true;
    let frame = 0;
    let before = 0;

    // A reading has just arrived: send a dot from the node to the central node
    function signal(key) {
        if (still.matches || document.hidden) return;
        const item = [...box.children].find(child => child.dataset.key === key);
        if (item) flash(item);
        if (places.has(key) && places.has(CENTRAL)) signals.push({ from: key, t: 0 });
    }

    function flash(item) {
        item.classList.remove('arrived');
        void item.offsetWidth; // Restarts the animation
        item.classList.add('arrived');
    }

    function paint(time) {
        frame = 0;
        if (!canRun()) return;
        const seconds = Math.min(0.05, (time - before) / 1000);
        before = time;
        context.clearRect(0, 0, width, height);

        for (const puff of mist) {
            puff.x += puff.speed * seconds;
            if (puff.x - puff.size > 1) puff.x = -puff.size;
            const radius = puff.size * Math.max(width, 700);
            blob(puff.x * width, puff.y * height + 60, radius, radius * 0.13, '255,255,255', 0.16);
        }

        if (state.nodes.some(node => node.online && node.stage.key === 'rain')) {
            context.strokeStyle = 'rgba(40,80,100,.35)';
            context.lineWidth = 1.2;
            context.beginPath();
            for (const drop of drops) {
                drop.y += drop.speed * seconds;
                if (drop.y > 1) Object.assign(drop, { y: -0.05, x: Math.random() });
                const x = drop.x * width - drop.y * 40;
                context.moveTo(x, drop.y * height);
                context.lineTo(x - 2, drop.y * height + 16);
            }
            context.stroke();
        }

        for (const node of state.nodes) {
            const place = places.get(node.key);
            if (place?.hot && node.online && Math.random() < seconds * (node.stage.level === 3 ? 14 : 6)) {
                smoke.push({ x: place.x + (Math.random() - 0.5) * 18, y: place.y, age: 0, life: 4 + Math.random() * 2, drift: 14 + Math.random() * 16, turn: Math.random() * 6 });
            }
        }
        smoke = smoke.filter(puff => (puff.age += seconds) < puff.life);
        for (const puff of smoke) {
            const t = puff.age / puff.life;
            const x = puff.x + puff.drift * puff.age + Math.sin(puff.age * 1.5 + puff.turn) * 8;
            const radius = 7 + 34 * t;
            blob(x, puff.y - 42 * puff.age, radius, radius, '70,48,42', 0.4 * (1 - t) * Math.min(1, t * 8));
        }

        const central = places.get(CENTRAL);
        signals = central ? signals.filter(dot => {
            dot.t += seconds / 1.3;
            const from = places.get(dot.from);
            if (!from) return false;
            for (let i = 0; i < 8; i++) {
                const t = Math.max(0, Math.min(1, dot.t) - i * 0.022);
                const e = t * t * (3 - 2 * t);
                const lift = 70 + Math.abs(central.x - from.x) * 0.15;
                context.beginPath();
                context.arc(from.x + (central.x - from.x) * e, from.y + (central.y - from.y) * e - 4 * lift * e * (1 - e), 5 - i * 0.5, 0, 7);
                context.fillStyle = `rgba(255,255,255,${0.95 - i * 0.11})`;
                context.fill();
            }
            if (dot.t >= 1) {
                const item = box.querySelector('[data-key="central"]');
                if (item) flash(item);
            }
            return dot.t < 1;
        }) : [];
        request();
    }

    function blob(x, y, rx, ry, colour, alpha) {
        context.save();
        context.translate(x, y);
        context.scale(1, ry / rx);
        const fade = context.createRadialGradient(0, 0, 0, 0, 0, rx);
        fade.addColorStop(0, `rgba(${colour},${alpha})`);
        fade.addColorStop(1, `rgba(${colour},0)`);
        context.fillStyle = fade;
        context.fillRect(-rx, -rx, 2 * rx, 2 * rx);
        context.restore();
    }

    const canRun = () => visible && !document.hidden && !still.matches && state.nodes.some(node => node.online);
    function request() {
        if (!frame && canRun()) frame = requestAnimationFrame(paint);
        else if (!canRun()) {
            context.clearRect(0, 0, width, height);
            smoke = [];
            signals = [];
        }
    }

    new IntersectionObserver(entries => {
        visible = entries[0].isIntersecting;
        request();
    }).observe(hero);
    still.addEventListener('change', request);
    document.addEventListener('visibilitychange', request);

    return {
        update(next) {
            state = next;
            drawRidges();
            drawLights();
            request();
        },
        signal,
        set onChoose(callback) { onChoose = callback; }
    };
})();
