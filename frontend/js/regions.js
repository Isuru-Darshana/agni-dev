// AGNI GUARD - what the pages for regions, villages and sites say. Nothing here touches the page,
// so backend/tests/regions.test.js can test it. The backend decides what each role gets. This only puts it in words.

const AgniRegions = (() => {
    const Status = typeof module !== 'undefined' ? require('./status.js') : AgniStatus;
    const DAY = 24 * 60 * 60 * 1000;

    // Outline of Sri Lanka from Natural Earth (public domain), on a map of 229 by 400
    const MAP = { width: 229, height: 400 };
    const LK_PATH = 'M36.1 31.2L29.9 32.2L25.1 25.7L24 23L25.2 21L26.6 20.1L28.2 20.4L30.4 26.4L36.1 31.2ZM26.8 87.8L29.6 95.2L21.6 90.1L16.3 85.9L14.4 82.5L25.4 86.3L26.8 87.8ZM37.3 13.4L46.7 13.9L56.7 13.7L63.7 15L75.7 30L108.4 57L126.2 84.3L127.9 90.3L130.3 95.5L134.6 96.9L138.2 99.3L156 125.7L158 130.9L157.7 136.7L158.8 141L163.4 143.1L169.2 144.2L173 148.2L177.8 169.3L177.8 175.9L179.2 178.7L201.6 211.6L202.9 215.5L202.6 218.5L203.3 221.1L207.6 226.9L214.4 242.6L217.8 246.1L222 259.8L222.2 285.9L220.7 297.6L216.5 311.7L211.6 325.6L206.2 335.6L198.9 344L173.7 362L166.5 365.6L133.8 376.9L109.7 387.6L87.4 390.5L65.1 384.6L48.3 370.6L39.7 350L33.9 328.5L25.3 304.6L18.7 230.8L15.6 210.2L10.5 183.9L11 172.5L14.6 161.6L14.6 185.5L17.9 188.5L20.4 185.4L22.6 160.6L24.5 150.2L33.4 122.8L33.5 118L32 107.7L32.1 102.6L45.4 83.4L48.8 72.2L50.6 60.8L49.9 48.5L47.5 36.3L58.2 40.2L64.1 44.4L70.1 47.3L75 45.8L80.8 45.8L76.7 39.2L64.2 33.1L43.5 29.3L37 24.5L34.6 20.3L35.8 15.4L37.3 13.4Z';

    // Mildest first, as in backend/structure.js
    const STAGES = {
        RAIN: { name: 'Rain', key: 'rain', theme: 'quiet' },
        NORMAL: { name: 'Normal', key: 'normal', theme: 'quiet' },
        ALERT: { name: 'Alert', key: 'alert', theme: 'watch', signs: 'early signs. Keep an eye on it' },
        WAITING: { name: 'Waiting for first reading', key: 'offline', theme: 'lost' },
        'NO SIGNAL': { name: 'No signal', key: 'offline', theme: 'lost' },
        ELEVATED: { name: 'Elevated', key: 'elevated', theme: 'fire', signs: 'strong signs of fire' },
        CRITICAL: { name: 'Critical', key: 'critical', theme: 'fire', signs: 'very strong signs of fire' }
    };
    const STATES = { REPORTING: 'Reporting', SILENT: 'Silent', WAITING: 'Nothing received yet' };
    const rank = stage => Object.keys(STAGES).indexOf(stage);
    const themeOf = stage => STAGES[stage].theme;
    const isUrgent = stage => themeOf(stage) === 'fire';
    const needsLook = ({ stage }) => themeOf(stage) !== 'quiet';
    const sortByStage = items => [...items].sort((a, b) => rank(b.stage) - rank(a.stage));
    const clock = (time, now) => Status.formatTime(Date.parse(time), now);

    // ── Map ───────────────────────────────────────────
    const toPoint = ([lat, lon]) => ({ x: (lon - 79.6) * 97.6, y: (9.95 - lat) * 97.6 });
    function project(position) {
        const { x, y } = toPoint(position);
        return { left: x / MAP.width, top: y / MAP.height };
    }

    // A name goes to the right of its dot, unless a neighbour to the east needs that room
    function layoutMap(regions) {
        const placed = regions.filter(region => region.mapPosition).map(region => ({ region, point: toPoint(region.mapPosition) }));
        return {
            dots: placed.map(({ region, point }) => ({
                region, ...project(region.mapPosition),
                // Near the east coast there is no room on the right
                side: toPoint(region.mapPosition).x > MAP.width * 0.6 || placed.some(other => other.point.x > point.x && Math.abs(other.point.y - point.y) < 34 && other.point.x - point.x < 90) ? 'left' : 'right'
            })),
            unplaced: regions.filter(region => !region.mapPosition)
        };
    }

    // ── Example places ────────────────────────────────
    // The backend keeps codes with X and ids with example- for made-up places
    const isExample = id => id.startsWith('X') || id.startsWith('example-');
    // A heading is what people photograph and quote, so it must not read like a real warning
    const markHeading = (text, example) => (example ? { ...text, urgent: false, headline: `Example: ${text.headline}` } : text);

    // ── Regions, villages and sites in a list ─────────
    const nodeName = (site, node) => `${site}-${String(node).padStart(2, '0')}`;

    // worst: { site, siteName, node, stage, state } of the node that decides the stage
    function describeWorst(worst, full) {
        if (!worst) return 'There is nothing set up here yet. That is not the same as all clear.';
        const who = `${full ? `Node ${nodeName(worst.site, worst.node)}` : `Location ${worst.node}`} at ${worst.siteName}`;
        if (worst.stage === 'WAITING') return `${who} has not sent anything yet. That is not the same as all clear.`;
        if (worst.stage === 'NO SIGNAL') return `${who} has not checked in, so we cannot say it is safe.`;
        if (!needsLook(worst)) return 'Every site has checked in and the fire risk is low.';
        if (worst.state === 'SILENT') return `${who} went silent at ${STAGES[worst.stage].name}. The fire may have reached it.`;
        return `${who} shows ${STAGES[worst.stage].signs}.`;
    }

    function describeList(kind, items, full) {
        const some = items.filter(needsLook).length;
        const [worst] = sortByStage(items);
        if (!worst) return { theme: 'lost', urgent: false, headline: `No ${kind}s yet`, detail: 'There is nothing set up here yet.' };
        return {
            theme: themeOf(worst.stage), urgent: isUrgent(worst.stage), detail: describeWorst(worst.worst, full),
            headline: some ? `${some} of ${items.length} ${kind}s need a look` : `All ${kind}s are quiet`
        };
    }

    function describePublicRegions(regions) {
        const some = regions.filter(needsLook).length;
        const [worst] = sortByStage(regions);
        return {
            theme: worst ? themeOf(worst.stage) : 'lost', urgent: false, detail: 'If you see fire or smoke, call 119. This page shows a general picture only.',
            headline: !worst ? 'No regions yet' : some ? `${some} of ${regions.length} regions need attention` : 'No region needs attention'
        };
    }

    // ── One site ──────────────────────────────────────
    const isFull = site => site.level === 'full';
    const spotsOf = site => (isFull(site) ? site.nodes : site.locations);
    const spotName = (site, spot) => (isFull(site) ? `Node ${spot.node}` : `Location ${spot.location}`);

    function describeSite(site, now) {
        const { stage, counts } = site;
        const spot = spotsOf(site).find(item => item.stage === stage);
        const name = spot && spotName(site, spot);
        const kind = isFull(site) ? 'node' : 'location';
        const say = (headline, detail) => ({ theme: themeOf(stage), urgent: isUrgent(stage), headline, detail });
        const unsure = 'Part of the site is not being watched, so we cannot say it is safe.';

        if (stage === 'WAITING') {
            return counts.nodesReporting || site.lastCheckIn ? say(`${name} hasn’t reported yet`, unsure)
                : say('Waiting for the first reading', 'Nothing received yet. That is not the same as all clear, so go and check if you can.');
        }
        if (stage === 'NO SIGNAL') {
            return counts.nodesReporting ? say(`${name} has gone silent`, unsure)
                : say('We’ve lost contact with the site', `No ${kind} has reported for ${Status.formatAge(now - Date.parse(site.lastCheckIn))}, so we cannot say it is safe. Visit the site if you can.`);
        }
        if (!needsLook(site)) {
            return say(stage === 'RAIN' ? 'Rain at the site, no sign of fire' : 'All quiet at the site', `Every ${kind} has checked in on time and the fire risk is low.`);
        }
        if (spot.state === 'SILENT') return say(`${name} went silent during a possible fire`, 'The fire may have reached it. Send someone to check now, and keep a clear way out.');
        const [start, advice] = {
            ALERT: ['Something to watch near', 'It may be nothing, but keep an eye on it.'],
            ELEVATED: ['Warning signs near', 'Send someone to check the area.'],
            CRITICAL: ['Possible fire near', 'Send someone to check now, and keep a clear way out.']
        }[stage];
        return say(`${start} ${name}`, `${spot.readings ? `The fire risk is ${Math.round(spot.readings.riskScore)} out of 100. ` : ''}${advice}`);
    }

    // ── Responses ─────────────────────────────────────
    const ALL_STATES = ['Seen', 'On the way', 'Arrived', 'Fire confirmed', 'False alarm', 'Handed over'].map(state => [state, state]);
    // For a landowner, somebody else arrived
    const LANDOWNER_STATES = [['Seen', 'Seen'], ['Fire confirmed', 'Fire confirmed'], ['False alarm', 'False alarm'], ['Arrived', 'Help has arrived']];
    const statesFor = role => (role === 'landowner' ? LANDOWNER_STATES : ALL_STATES);

    const whoOf = ({ organisation, roleName }) => organisation || roleName;
    const describeResponse = (response, now) => ({
        time: clock(response.time, now), title: statesFor(response.role).find(([state]) => state === response.state)[1], who: whoOf(response), note: response.note
    });

    // What a landowner most wants to know: the newest word from anyone else in the last day
    function describeHelp(responses, now) {
        const last = responses.find(({ role, time }) => role !== 'landowner' && now - Date.parse(time) <= DAY);
        return last ? `${whoOf(last)}: ${last.state.toLowerCase()}, ${clock(last.time, now)}.` : '';
    }

    // ── Node positions ────────────────────────────────
    const describePosition = ({ lat, lon, height, roleName, first, distanceMetres }) =>
        `set to ${lat}, ${lon}, ${height} m by ${roleName}. ${first ? 'First position.' : `Moved ${distanceMetres} m from the old position.`}`;

    function toNumber(text) {
        const clean = text.trim().replace(',', '.');
        return clean !== '' && Number.isFinite(Number(clean)) ? Number(clean) : null;
    }

    // ── Addresses ─────────────────────────────────────
    const PAGES = {
        regions: ['admin', 'primary', 'secondary', null], region: ['admin', 'primary', 'secondary'], village: ['admin', 'primary', 'secondary'],
        site: ['admin', 'primary', 'secondary'], updates: ['admin', 'primary', 'secondary', 'landowner'], structure: ['admin'], positions: ['installer']
    };

    // Returns { name, id } for an address below #, or null when one of the older pages handles it.
    // An address that the account can't use opens its own first page.
    // examples: whether example places are being shown. They have no page for updates.
    function findPage(hash, { role, site, full, examples = false }) {
        if (hash === 'about' || (full && ['live', 'history', 'alerts'].includes(hash))) return null;
        const [name, id, step] = hash.split('/');
        const fine = Object.hasOwn(PAGES, name) && PAGES[name].includes(role);
        const needsId = ['region', 'village', 'site'].includes(name);
        const sub = ['update', 'sent'].includes(step) ? step : 'site';
        if (role === 'landowner' && name !== 'updates') return { name: name === 'site' && id === site ? sub : 'site', id: site };
        if (role === 'installer') return { name: 'positions' };
        if (!fine || (needsId && !/^[A-Za-z0-9-]+$/.test(id || ''))) return { name: 'regions' };
        if (needsId && isExample(id)) return examples ? { name, id } : { name: 'regions' };
        return needsId ? { name: name === 'site' ? sub : name, id } : { name };
    }

    return {
        MAP, LK_PATH, STAGES, STATES, isExample, markHeading, project, layoutMap, themeOf, needsLook, sortByStage, describeWorst, describeList, describePublicRegions,
        isFull, spotsOf, spotName, nodeName, describeSite, statesFor, describeResponse, describeHelp, describePosition, toNumber, findPage, clock
    };
})();

if (typeof module !== 'undefined') module.exports = AgniRegions;
