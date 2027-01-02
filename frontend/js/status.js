// AGNI GUARD - rules that turn sensor rows into what the dashboard says.
// Nothing here touches the page, so backend/tests/status.test.js can test it.

const AgniStatus = (() => {
    const MINUTE = 60 * 1000;
    const DAY = 24 * 60 * MINUTE;
    const LOW_BATTERY = 30;

    const SETTINGS = {
        // Nodes that should be reporting at each site. A missing one is shown, never hidden.
        EXPECTED_NODES: [1, 2],
        // Site → its node numbers, when the page knows the structure. Used instead of the line above.
        EXPECTED_BY_SITE: new Map(),
        // Highest real node ID. Bench tests use node 99, which is ignored.
        MAX_NODE_ID: 7,
        // Sheet timestamps are Sri Lanka time and carry no timezone
        SHEET_UTC_OFFSET: '+05:30',
        TIME_ZONE: 'Asia/Colombo'
    };

    // Same thresholds as the central node firmware (v2.0): from 25, 50 and 75
    const STAGES = {
        RAIN: { name: 'Rain', level: 0, key: 'rain' },
        NORMAL: { name: 'Normal', level: 0, key: 'normal' },
        ALERT: { name: 'Alert', level: 1, key: 'alert', from: 25 },
        ELEVATED: { name: 'Elevated', level: 2, key: 'elevated', from: 50 },
        CRITICAL: { name: 'Critical', level: 3, key: 'critical', from: 75 }
    };

    function stageFromScore(score) {
        if (score >= STAGES.CRITICAL.from) return STAGES.CRITICAL;
        if (score >= STAGES.ELEVATED.from) return STAGES.ELEVATED;
        if (score >= STAGES.ALERT.from) return STAGES.ALERT;
        return STAGES.NORMAL;
    }

    // The node's own stage wins. The score is only used when the stage is not one we know.
    function stageOf(row) {
        const name = String(row.stageName).trim().toUpperCase();
        return Object.hasOwn(STAGES, name) ? STAGES[name] : stageFromScore(row.riskScore);
    }

    // "6/28/2026 22:50:41" in Sri Lanka time to milliseconds, or NaN
    function parseTime(value) {
        const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2})$/.exec(String(value).trim());
        if (!match) return Date.parse(value);
        const [month, day, year, hour, minute, second] = match.slice(1).map(part => part.padStart(2, '0'));
        return Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}${SETTINGS.SHEET_UTC_OFFSET}`);
    }

    // Same timeouts as the central node: 35 min, or 125 min in rain because nodes then sleep for 60
    function offlineAfter(row) {
        return (stageOf(row) === STAGES.RAIN ? 125 : 35) * MINUTE;
    }

    // The central node uploads a node's last reading again, with a new time, until a new one arrives.
    // Only the first copy counts. Otherwise a silent node would look as if it had just checked in.
    // The backend does the same for ?view=dashboard. This covers rows that arrive in separate requests.
    const READING_FIELDS = ['seq', 'pm25', 'pm10', 'gasResistance', 'temp680', 'humidity680', 'rssi'];

    function dropRepeats(rows) {
        const last = new Map();
        const offline = new Map();
        return rows.filter(row => {
            if (!row.online) {
                const first = !offline.get(row.key);
                offline.set(row.key, true);
                return first;
            }
            const previous = last.get(row.key);
            const isNew = !previous || READING_FIELDS.some(field => row[field] !== previous[field]);
            last.set(row.key, row);
            if (isNew) offline.set(row.key, false);
            return isNew;
        });
    }

    // Adds to each row, oldest first, what tells its node apart: site, key (site and node ID) and label.
    // The Site ID column was added while the first site was running. If all rows without a site come before the
    // first row of the only named site, they are that site's own older rows. The backend does the same.
    // The label names the site only when there are several, so one site reads as plain "Node 1".
    const UNKNOWN_SITE = 'UNKNOWN';

    function assignSites(rows) {
        const named = new Set(rows.map(row => row.siteId).filter(Boolean));
        const unnamed = rows.filter(row => !row.siteId);
        const isOlder = named.size === 1 && rows.findIndex(row => row.siteId) === unnamed.length;
        const siteOf = row => row.siteId || (isOlder ? [...named][0] : UNKNOWN_SITE);
        // A stray row without a site stops counting as a second site after a week
        const isRecent = row => rows[rows.length - 1].time - row.time <= 7 * DAY;
        const sites = new Set([...named, ...unnamed.filter(row => !named.size || isRecent(row)).map(siteOf)]);
        return rows.map(row => {
            const site = siteOf(row);
            const tag = sites.size === 1 && sites.has(site) ? '' : ` (${site})`;
            return { ...row, site, tag, key: `${site} ${row.nodeId}`, label: `${row.nodeId}${tag}` };
        });
    }

    // Adds a time to each row, drops unusable rows and sorts oldest first
    function prepare(rows) {
        return assignSites(rows
            .map(row => ({ ...row, time: parseTime(row.timestamp) }))
            .filter(row => row.nodeId >= 1 && row.nodeId <= SETTINGS.MAX_NODE_ID && !Number.isNaN(row.time))
            .sort((a, b) => a.time - b.time));
    }

    // Adds fresh rows to the kept ones and forgets rows older than start,
    // except for each node's last reading, which says when it was last seen
    function merge(kept, fresh, start) {
        const unique = new Map([...kept, ...fresh].map(row => [`${row.siteId || ''} ${row.nodeId} ${row.time} ${row.online}`, row]));
        const rows = dropRepeats(assignSites([...unique.values()].sort((a, b) => a.time - b.time)));
        const last = new Map();
        rows.filter(row => row.online).forEach(row => last.set(row.key, row));
        return rows.filter(row => row.time >= start || last.get(row.key) === row);
    }

    function buildNodes(rows, now) {
        const tags = new Map(rows.map(row => [row.site, row.tag]));
        const named = [...tags.keys()].filter(site => site !== UNKNOWN_SITE);
        const found = new Map();
        const add = (site, id) => found.set(`${site} ${id}`, { site, id });
        (named.length ? named : [UNKNOWN_SITE]).forEach(site => (SETTINGS.EXPECTED_BY_SITE.get(site) || SETTINGS.EXPECTED_NODES).forEach(id => add(site, id)));
        rows.filter(row => now - row.time <= 7 * DAY).forEach(row => add(row.site, row.nodeId));
        const sorted = [...found].sort(([, a], [, b]) => a.site.localeCompare(b.site) || a.id - b.id);
        return sorted.map(([key, { site, id }], i) => {
            const own = rows.filter(row => row.key === key);
            const tag = tags.get(site) || '';
            // Rows written while a node is offline hold zeros or old values, so they are not readings
            const reading = own.filter(row => row.online).pop() || null;
            const newest = own[own.length - 1];
            const online = Boolean(reading) && newest.online && now - reading.time <= offlineAfter(reading);
            // Charts give each node its own colour, by node ID while there is one site
            return { key, id, site, tag, label: `${id}${tag}`, colour: tag ? i : id - 1, reading, online, stage: reading ? stageOf(reading) : null };
        });
    }

    function formatTime(time, now) {
        const options = { timeZone: SETTINGS.TIME_ZONE };
        const day = t => new Date(t).toLocaleDateString('en-GB', { ...options, day: 'numeric', month: 'short', year: 'numeric' });
        const clock = new Date(time).toLocaleTimeString('en-US', { ...options, hour: 'numeric', minute: '2-digit' })
            .replace(/\s/g, ' ').toLowerCase();
        return day(time) === day(now) ? clock : `${clock} on ${day(time)}`;
    }

    function formatAge(ms) {
        const minutes = Math.max(0, Math.floor(ms / MINUTE));
        const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
        if (minutes < 1) return 'less than a minute';
        if (minutes < 60) return plural(minutes, 'minute');
        if (minutes < 48 * 60) return plural(Math.floor(minutes / 60), 'hour');
        return plural(Math.floor(minutes / 1440), 'day');
    }

    function formatCountdown(ms) {
        const seconds = Math.ceil(ms / 1000);
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }

    function formatDuration(ms) {
        const minutes = Math.max(1, Math.round(ms / MINUTE));
        if (minutes < 60) return `${minutes} min`;
        if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
        return `${Math.floor(minutes / 1440)} days`;
    }

    const NO_VALUE = '–';

    // null, or 255 from an older backend, means the node could not read its battery gauge
    const hasCharge = row => Number.isFinite(row.soc) && row.soc >= 0 && row.soc <= 100;
    const isLow = row => hasCharge(row) && row.soc <= LOW_BATTERY;
    const formatCharge = row => hasCharge(row) ? `${Math.round(row.soc)}%` : NO_VALUE;

    function nameNodes(nodes) {
        const labels = nodes.map(node => node.label);
        if (labels.length === 1) return `Node ${labels[0]}`;
        return `Nodes ${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
    }

    // The one sentence the page leads with. Rules:
    //  - missing readings are never reported as safe
    //  - a node that went silent at Elevated or Critical stays a warning for 24 hours
    function describeSite(nodes, now) {
        const online = nodes.filter(node => node.online);
        const silent = nodes.filter(node => !node.online);
        const lostInFire = silent.filter(node => node.reading && node.stage.level >= 2 && now - node.reading.time <= DAY);
        const top = list => Math.max(0, ...list.map(node => node.stage.level));
        const level = top(online);
        const missing = silent.length ? ` ${nameNodes(silent)} ${silent.length > 1 ? 'are' : 'is'} not reporting.` : '';

        if (lostInFire.length && top(lostInFire) >= level) {
            const node = lostInFire.reduce((a, b) => (b.stage.level > a.stage.level ? b : a));
            return {
                theme: 'fire', focus: node.id, urgent: true,
                headline: `Node ${node.label} went silent during a possible fire`,
                detail: `Its last reading, at ${formatTime(node.reading.time, now)}, was ${node.stage.name}. The fire may have reached it. Send someone to check now, and keep a clear way out.`
            };
        }
        if (level > 0) {
            const affected = online.filter(node => node.stage.level === level);
            const score = Math.round(Math.max(...affected.map(node => node.reading.riskScore)));
            const text = {
                3: ['fire', 'Possible fire near', 'Send someone to check now, and keep a clear way out.'],
                2: ['fire', 'Warning signs near', 'Send someone to check the area.'],
                1: ['watch', 'Something to watch near', 'It may be nothing, but keep an eye on it.']
            }[level];
            return {
                theme: text[0], focus: affected[0].id, urgent: level >= 2,
                headline: `${text[1]} ${nameNodes(affected)}`,
                detail: `The fire risk is ${score} out of 100. ${text[2]}${missing}`
            };
        }
        if (!nodes.some(node => node.reading)) {
            return {
                theme: 'lost', focus: nodes[0].id, urgent: false,
                headline: 'Waiting for the first reading',
                detail: 'No node has reported yet. Check that the nodes are switched on and the central node has power and Wi-Fi.'
            };
        }
        if (!online.length) {
            const last = nodes.filter(node => node.reading).reduce((a, b) => (b.reading.time > a.reading.time ? b : a));
            return {
                theme: 'lost', focus: last.id, urgent: true,
                headline: 'We’ve lost contact with the site',
                detail: `The last reading came from Node ${last.label} at ${formatTime(last.reading.time, now)}, ${formatAge(now - last.reading.time)} ago, and was ${last.stage.name}. Check that the central node has power and Wi-Fi, and visit the site if you can.`
            };
        }
        if (silent.length) {
            const never = silent.every(node => !node.reading);
            const many = silent.length > 1;
            return {
                theme: 'lost', focus: silent[0].id, urgent: false,
                headline: `${nameNodes(silent)} ${never ? (many ? 'haven’t' : 'hasn’t') + ' reported yet' : (many ? 'have' : 'has') + ' gone silent'}`,
                detail: `${nameNodes(online)} ${online.length > 1 ? 'are' : 'is'} still reporting and shows no sign of fire, but part of the site is not being watched.`.replace('are still reporting and shows', 'are still reporting and show')
            };
        }
        const who = nodes.length === 1 ? `Node ${nodes[0].label} has` : nodes.length === 2 ? 'Both nodes have' : `All ${nodes.length} nodes have`;
        const raining = online.some(node => node.stage === STAGES.RAIN);
        return {
            theme: 'quiet', focus: nodes[0].id, urgent: false,
            headline: raining ? 'Rain at the site, no sign of fire' : 'All quiet at the site',
            detail: `${who} checked in on time and the fire risk is low.${raining ? ' Nodes check in once an hour while it rains.' : ''}`
        };
    }

    // ── Limited views ─────────────────────────────────
    // For visitors: sites is [{ name, stage, lastUpdated }]. The worst site leads, and silence counts as worse than quiet.
    function describePublic(sites, now) {
        if (!sites.length) return { theme: 'lost', urgent: false, headline: 'No readings yet', detail: 'No site has reported yet.' };
        const rank = ({ stage }) => (stage === 'UNKNOWN' ? 0.5 : STAGES[stage].level);
        const site = sites.reduce((a, b) => (rank(b) > rank(a) ? b : a));
        const [theme, headline] = {
            UNKNOWN: ['lost', `No current readings from ${site.name}`], RAIN: ['quiet', `Rain at ${site.name}, no sign of fire`],
            NORMAL: ['quiet', `No sign of fire at ${site.name}`], ALERT: ['watch', `Something to watch at ${site.name}`],
            ELEVATED: ['fire', `Warning signs at ${site.name}`], CRITICAL: ['fire', `Possible fire at ${site.name}`]
        }[site.stage];
        const detail = site.lastUpdated ? `Last updated at ${formatTime(Date.parse(site.lastUpdated), now)}.` : 'No reading has arrived yet.';
        return { theme, urgent: rank(site) >= 2, headline, detail };
    }

    const labelStatusNode = (node, nodes) => `${node.nodeId}${new Set(nodes.map(n => n.siteId)).size > 1 ? ` (${node.siteId})` : ''}`;

    // For secondary contacts and landowners: nodes is [{ siteId, nodeId, stage, online }], without times or readings
    function describeStatusLevel(nodes) {
        if (!nodes.length) return { theme: 'lost', urgent: false, headline: 'No nodes to show yet', detail: 'No node has reported for your account.' };
        const level = node => (node.stage === 'UNKNOWN' ? 0 : STAGES[node.stage].level);
        const silent = nodes.filter(node => !node.online);
        const worst = list => list.reduce((a, b) => (!a || level(b) > level(a) ? b : a), null);
        const top = worst(nodes.filter(node => node.online));
        const lost = worst(silent);
        const name = node => `Node ${labelStatusNode(node, nodes)}`;
        if (lost && level(lost) >= 2 && level(lost) >= (top ? level(top) : 0)) {
            return { theme: 'fire', urgent: true, headline: `${name(lost)} is silent, and was last at ${STAGES[lost.stage].name}`, detail: 'The fire may have reached it. Contact the person in charge of the site.' };
        }
        if (top && level(top) > 0) {
            const [theme, text, detail] = {
                1: ['watch', 'Something to watch near', 'It may be nothing, but keep an eye on it.'],
                2: ['fire', 'Warning signs near', 'Contact the person in charge of the site.'],
                3: ['fire', 'Possible fire near', 'Contact the person in charge of the site now.']
            }[level(top)];
            return { theme, urgent: level(top) >= 2, headline: `${text} ${name(top)}`, detail };
        }
        if (silent.length) {
            return {
                theme: 'lost', urgent: false, detail: 'That part of the site is not being watched.',
                headline: silent.length === 1 ? `${name(lost)} is silent` : `${silent.length} nodes are silent`
            };
        }
        return { theme: 'quiet', urgent: false, headline: 'All quiet at the site', detail: 'Every node is online and the fire risk is low.' };
    }

    // Plain-language log of what changed, newest first
    function listEvents(rows, now) {
        const events = [];
        const since = now - DAY;
        for (const [nodeKey, label] of new Map(rows.map(row => [row.key, row.label]))) {
            const readings = rows.filter(row => row.key === nodeKey && row.online);
            readings.forEach((row, i) => {
                const previous = readings[i - 1];
                const stage = stageOf(row);
                const wasSilent = previous && row.time - previous.time > offlineAfter(previous);
                if (wasSilent) {
                    events.push({ nodeKey, time: previous.time, text: `Last reading from Node ${label} before it went silent.` });
                    events.push({ nodeKey, time: row.time, text: `Node ${label} is reporting again, at ${stage.name}.` });
                } else if (previous && stage !== stageOf(previous)) {
                    const before = stageOf(previous);
                    const verb = stage.level > before.level ? 'went up to' : stage.level < before.level ? 'came down to' : 'changed to';
                    events.push({ nodeKey, time: row.time, text: `Node ${label} ${verb} ${stage.name}.` });
                }
            });
            const last = readings[readings.length - 1];
            if (last && now - last.time > offlineAfter(last)) {
                events.push({ nodeKey, time: last.time, text: `Last reading from Node ${label}, at ${stageOf(last).name}. Silent since then.` });
            }
        }
        // Reversed first so that events at the same time also come out newest first
        return events.reverse().filter(event => event.time >= since).sort((a, b) => b.time - a.time);
    }

    // These words only explain a number. The warning always comes from the node's stage.
    // Smoke wording follows the US EPA PM2.5 breakpoints (35.4 and 125.4 µg/m³).
    function describeReadings(row) {
        const trend = (rate, unit, still) => Math.abs(rate) < still ? 'Steady'
            : `${rate > 0 ? 'Rising' : 'Falling'} ${Math.abs(rate).toFixed(1)}${unit} a minute`;
        return [
            { name: 'Smoke (PM2.5)', value: `${Math.round(row.pm25)} µg/m³`, meaning: row.pm25 <= 35.4 ? 'Low' : row.pm25 <= 125.4 ? 'Raised' : 'High' },
            { name: 'Air temperature', value: `${row.tempFused.toFixed(1)} °C`, meaning: trend(row.tempRate, ' °C', 0.1) },
            { name: 'Humidity', value: `${Math.round(row.humidityFused)}%`, meaning: trend(row.humidityRate, '%', 0.1) },
            { name: 'Gas sensor', value: `${Math.round(row.gasRatio * 100)}%`, meaning: 'Compared with its clean-air level' }
        ];
    }

    function describeEquipment(node, now) {
        const row = node.reading;
        const next = row.time + row.interval * MINUTE;
        const signal = row.rssi === 0 ? '' : row.rssi >= -90 ? 'Strong' : row.rssi >= -110 ? 'Fair' : 'Weak';
        return [
            { name: 'Battery', value: formatCharge(row), meaning: !hasCharge(row) ? 'No value was sent' : isLow(row) ? 'Low. Charge it soon.' : 'Plenty left' },
            { name: 'Radio signal', value: row.rssi === 0 ? 'Unknown' : `${row.rssi} dBm`.replace('-', '−'), meaning: signal || 'No value was sent' },
            node.online && row.interval > 0
                ? { name: 'Next check-in', value: next > now ? formatCountdown(next - now) : 'Due now', meaning: `Expected at ${formatTime(next, now)}. Every ${row.interval} minutes at ${node.stage.name}.` }
                : { name: 'Next check-in', value: 'Unknown', meaning: node.online ? 'No interval was sent' : 'The node is silent' }
        ];
    }

    // ── Whole site ────────────────────────────────────
    // Says which node sets the site's stage. The average is never used for that,
    // because calm nodes would hide the one that sees a fire.
    function describeSiteRisk(nodes) {
        const online = nodes.filter(node => node.online);
        const lost = sortByRisk(nodes)[0];
        if (lost && !lost.online && lost.reading && lost.stage.level >= 2) return `Node ${lost.label} went silent at ${lost.stage.name}. That is the last known risk there.`;
        if (!online.length) return 'No node is reporting, so these are the last known scores.';
        const top = online.reduce((a, b) =>
            b.stage.level > a.stage.level || (b.stage.level === a.stage.level && b.reading.riskScore > a.reading.riskScore) ? b : a);
        if (top.stage.level > 0) {
            return `The site is at ${top.stage.name} because of Node ${top.label}${online.length > 1 ? ', its highest node' : ''}.`;
        }
        return online.length === nodes.length ? 'Every node is in the lowest zone.'
            : `${nameNodes(online)} ${online.length > 1 ? 'are' : 'is'} in the lowest zone. Faded bars show the last known score of silent nodes.`;
    }

    // Which node rose first in the last day, of those that are still up. '' while none is.
    function describeTrend(nodes, rows, now) {
        const rises = nodes.filter(node => node.online && node.stage.level > 0).map(node => {
            const readings = rows.filter(row => row.key === node.key && row.online && row.time >= now - DAY);
            const calm = readings.findLastIndex(row => stageOf(row).level === 0);
            return { node, time: readings.at(calm + 1)?.time };
        }).filter(({ time }) => time).sort((a, b) => a.time - b.time);
        const [first, ...others] = rises;
        if (!first) return '';
        if (!others.length) return nodes.length > 1 ? `Only Node ${first.node.label} has risen.` : '';
        return `Node ${first.node.label} rose first. ${nameNodes(others.map(({ node }) => node))} started to rise after it.`;
    }

    // Worst first: stage, then score. Silent nodes come after reporting ones, unless they were lost at a high stage.
    function sortByRisk(nodes) {
        const rank = node => !node.reading ? -1 : node.online || node.stage.level >= 2 ? node.stage.level + 1 : 0;
        return [...nodes].sort((a, b) => rank(b) - rank(a) || (b.reading ? b.reading.riskScore : 0) - (a.reading ? a.reading.riskScore : 0) || a.id - b.id);
    }

    function siteFigures(nodes) {
        const readings = nodes.filter(node => node.online).map(node => node.reading);
        if (!readings.length) return [];
        return [
            ['Fire risk', 'riskScore', v => String(Math.round(v))],
            ['Smoke, µg/m³', 'pm25', v => String(Math.round(v))],
            ['Temperature', 'tempFused', v => `${v.toFixed(1)} °C`],
            ['Humidity', 'humidityFused', v => `${Math.round(v)}%`]
        ].map(([name, field, format]) => {
            const values = readings.map(row => row[field]);
            const average = values.reduce((sum, v) => sum + v, 0) / values.length;
            return { name, highest: format(Math.max(...values)), average: format(average), lowest: format(Math.min(...values)) };
        });
    }

    // Wind at each site, from its newest reading. It is context only and never part of the risk score.
    function describeWind(nodes) {
        const format = speed => Number.isFinite(speed) ? `${speed.toFixed(1)} m/s` : NO_VALUE;
        return [...new Map(nodes.map(node => [node.site, node.tag]))].flatMap(([site, tag]) => {
            const readings = nodes.filter(node => node.site === site && node.online).map(node => node.reading);
            const newest = readings.reduce((a, b) => (b.time > a.time ? b : a), readings[0]) || {};
            return [{ name: `Wind${tag}`, value: format(newest.windMs) }, { name: `Gust${tag}`, value: format(newest.windGustMs) }];
        });
    }

    // ── Alerts ────────────────────────────────────────
    // One entry per event, however many readings it covers
    function listAlerts(rows, nodes, now, start) {
        const alerts = [];
        for (const node of nodes) {
            const readings = rows.filter(row => row.key === node.key && row.online);
            const last = readings[readings.length - 1];
            let fire = null;
            let battery = null;
            const add = (event, end, note = '') => alerts.push({ ...event, end, note, nodeKey: node.key, label: node.label });

            readings.forEach((row, i) => {
                const previous = readings[i - 1];
                if (previous && row.time - previous.time > offlineAfter(previous)) {
                    if (fire) add(fire, previous.time, 'Then the node went silent.');
                    fire = null;
                    add({ type: 'silent', time: previous.time, before: stageOf(previous) }, row.time);
                }
                const stage = stageOf(row);
                if (stage.level > 0) {
                    fire = fire || { type: 'fire', time: row.time, stage, risk: 0, smoke: 0 };
                    if (stage.level > fire.stage.level) fire.stage = stage;
                    fire.risk = Math.max(fire.risk, row.riskScore);
                    fire.smoke = Math.max(fire.smoke, row.pm25);
                } else if (fire) {
                    add(fire, row.time);
                    fire = null;
                }
                if (isLow(row)) {
                    battery = battery || { type: 'battery', time: row.time, lowest: row.soc };
                    battery.lowest = Math.min(battery.lowest, row.soc);
                } else if (battery && hasCharge(row)) {
                    add(battery, row.time);
                    battery = null;
                }
            });

            if (!last) add({ type: 'silent', time: null }, null);
            else if (!node.online) add({ type: 'silent', time: last.time, before: stageOf(last) }, null);
            if (fire) {
                const lost = !node.online && !(stageOf(last).level >= 2 && now - last.time <= DAY);
                add(fire, lost ? last.time : null, node.online ? '' : 'Then the node went silent.');
            }
            if (battery) add(battery, null);
        }

        const titles = { 1: 'Something to watch near', 2: 'Warning signs near', 3: 'Possible fire near' };
        return alerts
            .filter(alert => alert.end === null || alert.end >= start)
            .map(alert => {
                const open = alert.end === null;
                const name = `Node ${alert.label}`;
                const text = {
                    fire: () => [`${titles[alert.stage.level]} ${name}`, alert.stage.key, alert.stage.level + 1,
                        `Reached ${alert.stage.name}. Highest risk ${Math.round(alert.risk)}, highest smoke ${Math.round(alert.smoke)} µg/m³. ${alert.note}`.trim()],
                    silent: () => alert.time === null
                        ? [`${name} hasn’t reported yet`, 'offline', 1, 'Check that it is switched on and in radio range.']
                        : [`${name} went silent`, 'offline', 1, `Its last reading was ${alert.before.name}.${open ? ' Check its battery and radio.' : ' It is reporting again.'}`],
                    battery: () => [`${name} battery ${open ? 'is' : 'was'} low`, 'alert', 0, `Lowest charge ${Math.round(alert.lowest)}%.`]
                }[alert.type]();
                return {
                    type: alert.type, nodeKey: alert.nodeKey, open, time: alert.time, title: text[0], key: text[1], weight: text[2], detail: text[3],
                    lasted: alert.time === null ? '' : open ? `${formatDuration(now - alert.time)} so far` : `Lasted ${formatDuration(alert.end - alert.time)}`
                };
            })
            .sort((a, b) => b.open - a.open || (a.open ? b.weight - a.weight : 0) || (b.time || 0) - (a.time || 0));
    }

    // ── History ───────────────────────────────────────
    function startOfDay(time) {
        const offset = Date.parse('1970-01-01T00:00:00Z') - Date.parse(`1970-01-01T00:00:00${SETTINGS.SHEET_UTC_OFFSET}`);
        return Math.floor((time + offset) / DAY) * DAY - offset;
    }

    function dailySummary(rows, start, now) {
        const readings = rows.filter(row => row.online);
        const nodes = [...new Map(readings.map(row => [row.key, row])).values()]
            .sort((a, b) => a.site.localeCompare(b.site) || a.nodeId - b.nodeId);
        const silences = nodes.flatMap(({ key }) => {
            const own = readings.filter(row => row.key === key);
            return own.map((row, i) => ({ key, from: row.time, to: own[i + 1] ? own[i + 1].time : now, limit: offlineAfter(row) }))
                .filter(gap => gap.to - gap.from > gap.limit);
        });
        const days = [];
        for (let day = startOfDay(now); day + DAY > start; day -= DAY) {
            const own = readings.filter(row => row.time >= day && row.time < day + DAY && row.time >= start);
            const silent = silences
                .map(gap => ({ key: gap.key, ms: Math.min(gap.to, day + DAY) - Math.max(gap.from, day, start) }))
                .filter(gap => gap.ms >= MINUTE);
            const perNode = nodes.map(({ key, label }) => [label, silent.filter(gap => gap.key === key).reduce((sum, gap) => sum + gap.ms, 0)]).filter(([, ms]) => ms);
            const temps = own.map(row => row.tempFused);
            days.push({
                day,
                stage: own.length ? own.map(stageOf).reduce((a, b) => (b.level > a.level ? b : a)) : null,
                risk: own.length ? Math.round(Math.max(...own.map(row => row.riskScore))) : null,
                smoke: own.length ? Math.round(Math.max(...own.map(row => row.pm25))) : null,
                temperature: own.length ? [Math.round(Math.min(...temps)), Math.round(Math.max(...temps))] : null,
                silent: perNode.map(([label, ms]) => `Node ${label} for ${formatDuration(ms)}`).join(', ') || (own.length ? 'No' : 'No readings')
            });
        }
        return days;
    }

    function toCsv(rows) {
        const columns = [
            ['Time (Sri Lanka)', row => new Date(row.time).toLocaleString('sv-SE', { timeZone: SETTINGS.TIME_ZONE })],
            ...(rows.some(row => row.tag) ? [['Site', row => row.site]] : []),
            ['Node', row => row.nodeId], ['Stage', row => stageOf(row).name], ['Fire risk', row => row.riskScore],
            ['PM2.5 (ug/m3)', row => row.pm25], ['PM10 (ug/m3)', row => row.pm10],
            ['Temperature (C)', row => row.tempFused], ['Humidity (%)', row => row.humidityFused],
            ['Gas ratio', row => row.gasRatio], ['Battery (%)', row => (hasCharge(row) ? row.soc : '')],
            ['Signal (dBm)', row => row.rssi], ['Interval (min)', row => row.interval]
        ];
        const lines = rows.filter(row => row.online).map(row => columns.map(([, get]) => get(row) ?? '').join(','));
        return [columns.map(([name]) => name).join(','), ...lines].join('\r\n');
    }

    return {
        SETTINGS, STAGES, MINUTE, DAY, prepare, merge, stageOf, offlineAfter, buildNodes, describeSite, describeSiteRisk, sortByRisk, siteFigures, describeWind,
        describePublic, describeStatusLevel,
        describeTrend, listEvents, listAlerts, dailySummary, startOfDay, describeReadings, describeEquipment, toCsv, formatCharge, isLow, formatTime, formatAge, formatDuration
    };
})();

/* istanbul ignore else */
if (typeof module !== 'undefined') module.exports = AgniStatus;
