// AGNI GUARD - made-up readings for presentations and testing. Off unless the address asks for it:
//   ?demo=quiet   ?demo=fire   ?demo=rain   ?demo=silent      add &nodes=6 for six nodes
// The page then shows a "Demo data" banner that cannot be closed.

const AgniDemo = (() => {
    const options = new URLSearchParams(location.search);
    const scenario = ['quiet', 'fire', 'rain', 'silent'].find(name => name === options.get('demo'));
    if (!scenario) return null;

    const MINUTE = 60 * 1000;
    const DAY = 24 * 60 * MINUTE;
    const count = Math.min(7, Math.max(1, parseInt(options.get('nodes')) || 2));
    const rows = [];
    const seq = {};
    let fire = 0;

    // The central node's v2.0 formula, so demo scores and stages fit their readings
    function makeRow(nodeId, time, { pm25, gasRatio = 0.96, temp, humidity, tempRate = 0, humidityRate = 0, soc = 90, online = true }) {
        const part = value => Math.min(100, Math.max(0, value));
        const base = part(pm25 / 5) * 0.6 + part((1 - gasRatio) * 100) * 0.2 + part((temp - 28) * 5) * 0.12 + part((90 - humidity) / 0.6) * 0.08;
        const riskScore = Math.round(Math.min(100, base * (tempRate > 2 ? 1.25 : 1)) * 10) / 10;
        const stageName = humidity > 90 ? 'RAIN' : riskScore >= 75 ? 'CRITICAL' : riskScore >= 50 ? 'ELEVATED' : riskScore >= 25 ? 'ALERT' : 'NORMAL';
        seq[nodeId] = (seq[nodeId] || 0) + 1;
        rows.push({
            timestamp: new Date(time).toISOString(), nodeId, online, seq: seq[nodeId], pm25, pm10: Math.round(pm25 * 1.2),
            gasRatio, gasResistance: 100 * gasRatio, temp680: temp, humidity680: humidity, tempFused: temp, humidityFused: humidity,
            tempRate, humidityRate, riskScore, stageName, soc, rssi: -50 - nodeId * 6, windMs: 1.8, windGustMs: 3.6,
            interval: { RAIN: 60, CRITICAL: 5, ELEVATED: 7, ALERT: 10, NORMAL: 15 }[stageName]
        });
    }

    function calm(nodeId, time, more = {}) {
        const hour = ((time / 3600000 + 5.5) % 24 + 24) % 24;
        const warm = Math.sin((hour - 9) / 24 * 2 * Math.PI);
        const wobble = Math.sin(time / 3100000 + nodeId * 1.7);
        makeRow(nodeId, time, {
            pm25: Math.round(12 + 4 * wobble + Math.random() * 3), temp: Math.round((24 + 3.5 * warm + wobble * 0.4) * 10) / 10,
            humidity: Math.round(70 - 9 * warm + 2 * wobble), soc: Math.round(94 - nodeId * 2 - 3 * wobble), ...more
        });
    }

    // Eight days of history with a few events
    const now = Date.now();
    for (let id = 1; id <= count; id++) {
        for (let time = now - 8 * DAY; time < now - 4 * MINUTE; time += 15 * MINUTE) {
            const ago = (now - time) / DAY;
            const at = time + id * 40000;
            if (id === 1 && ago > 2.9 && ago < 2.99) continue;
            if (id === 2 && ago > 5.8 && ago < 5.84) continue;
            if (scenario === 'silent' && id === 2 && ago < 0.05) continue;
            if (id === 2 && ago > 1.85 && ago < 1.883) calm(id, at, { pm25: 345, gasRatio: 0.41, temp: 34.1, humidity: 48, tempRate: 2.4 });
            else if (id === 1 && ago > 3.7 && ago < 3.725) calm(id, at, { pm25: 150, gasRatio: 0.7, humidity: 55 });
            else if (id === 2 && ago > 4.9 && ago < 5.1) calm(id, at, { soc: 28 });
            else if (scenario === 'rain' && ago < 0.02) calm(id, at, { humidity: 95 });
            else calm(id, at);
        }
    }
    rows.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    // One node reports every few seconds. In the fire scenario, Node 2 climbs to Critical in about half a minute.
    let turn = 0;
    function report() {
        const ids = Array.from({ length: count }, (_, i) => i + 1).filter(id => scenario !== 'silent' || id !== 2);
        const burning = Math.min(2, count);
        const id = scenario === 'fire' && turn % 2 === 0 ? burning : ids[turn % ids.length];
        turn++;
        const time = Date.now();
        if (scenario === 'fire' && id === burning) {
            fire = Math.min(1, fire + 0.17);
            const flicker = Math.random();
            calm(id, time, {
                pm25: Math.round(20 + 325 * fire + 12 * flicker), gasRatio: Math.round((0.95 - 0.54 * fire) * 100) / 100, temp: Math.round((25 + 9 * fire + flicker) * 10) / 10,
                humidity: Math.round(66 - 18 * fire), tempRate: fire > 0.6 ? 2.4 : 1.2 * fire, humidityRate: -1.5 * fire
            });
        } else if (scenario === 'rain') calm(id, time, { humidity: 94 + (turn % 3) });
        else calm(id, time);
    }

    return {
        REFRESH_MS: 4000,
        NODES: Array.from({ length: count }, (_, i) => i + 1),
        async fetchRows(since) {
            report();
            const last = new Map(rows.map(row => [row.nodeId, row]));
            return rows.filter(row => Date.parse(row.timestamp) >= since || last.get(row.nodeId) === row);
        }
    };
})();
