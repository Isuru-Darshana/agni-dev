// AGNI GUARD - loads the readings and fills in the pages. The rules for what they say are in status.js.
// Sheet values are only ever written as text, never as HTML.

const CONFIG = {
    BACKEND_URL: '',
    // The backend reads Google Sheets at most every 15 seconds, so asking faster gains nothing
    REFRESH_MS: 15 * 1000,
    // After this long without a successful refresh, the page says it is out of date
    STALE_AFTER_MS: 2 * 60 * 1000
};

const S = AgniStatus;
const $ = id => document.getElementById(id);
const PAGES = ['live', 'history', 'alerts', 'about'];
const PERIODS = [[1, '24 hours'], [7, '7 days'], [30, '30 days']];
const ALERT_KINDS = [['all', 'All'], ['fire', 'Fire risk'], ['silent', 'Silent nodes'], ['battery', 'Battery']];

let allRows = [];
let rows = []; // Of the chosen site, or of every site
let nodes = [];
let site = null;
let alerts = [];
let loaded = false;
let failed = false;
let refreshing = false;
let lastRefresh = 0;
let loadedDays = 0;
let timer = null;
let limitedItems = null;

let page = 'live';
let view = 'all';
let period = 7;
let measure = 'risk';
let alertKind = 'all';
let places = null; // The pages for regions, villages and sites, once the backend says they are on
let placesRefresh = 0;
let requestHeading = null; // Of the form to ask for an account, once it is built
let siteChoice = 'all';
let openEverywhere = 0; // Open alerts at every site, also while one is chosen
const siteNames = new Map(); // Site code → name, while the regions are on
const siteDetails = new Map(); // Site code → its positions and contact

if (AgniDemo) {
    S.SETTINGS.EXPECTED_NODES = AgniDemo.NODES;
    CONFIG.REFRESH_MS = AgniDemo.REFRESH_MS;
    $('demoBanner').hidden = false;
}

// Demo data is made up, so it never needs a sign-in
const signIn = AgniDemo ? { view: 'full', required: false, ready: async () => {} } : AgniSignIn.createSignIn({
    location, history, session: sessionStorage, now: () => Date.now(), fetch: (url, options) => fetch(url.startsWith('/') ? CONFIG.BACKEND_URL + url : url, options)
});

// The names come from the backend, which only gives them while the regions are on. The page works without them.
async function loadTeam() {
    try {
        const response = await fetch(`${CONFIG.BACKEND_URL}/api/public/team`);
        if (!response.ok) throw new Error(`Backend answered ${response.status}`);
        const { people, award } = await response.json();
        $('team').replaceChildren(...people.map(({ name, part }) => el('div', {}, el('dt', {}, name), el('dd', {}, part))));
        setText('award', award);
        $('teamSection').hidden = false;
    } catch (error) {
        console.error('Could not load the names of the team:', error.message);
    }
}

// Runs once the sign-in is known. Nothing changes while the backend has regions switched off.
async function setUpPlaces() {
    if (places || !signIn.hierarchy || signIn.view === 'none') return;
    const full = signIn.view === 'full';
    if (full && signIn.role) {
        const response = await signIn.fetch('/api/sites');
        if (!response.ok) throw new Error(`Backend answered ${response.status}`);
        (await response.json()).forEach(({ code, name, nodes: numbers }) => {
            S.SETTINGS.EXPECTED_BY_SITE.set(code, numbers);
            siteNames.set(code, name);
        });
    }
    // 404 means that they are switched off in the backend, or not for this account
    const hasExamples = full && Boolean(signIn.role) && (await signIn.fetch('/api/examples/regions')).ok;
    places = AgniPlaces.createPlaces({
        hasExamples, usersEnabled: signIn.usersEnabled,
        $, el, setText, refresh, full, fetch: signIn.fetch, role: signIn.role, site: signIn.site,
        signIn: signIn.required && !signIn.signedIn ? () => { location.hash = 'sign-in'; } : null, openAlerts: () => openEverywhere
    });
    choosePage();
    loadTeam();
}
const isLimited = () => !['loading', 'full'].includes(signIn.view);

// ── Building elements ─────────────────────────────────
function el(tag, attributes = {}, ...children) {
    const node = document.createElement(tag);
    Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
    node.append(...children);
    return node;
}

function setText(target, text) {
    const node = typeof target === 'string' ? $(target) : target;
    // Unchanged text is left alone so that screen readers do not repeat it
    if (node.textContent === text) return false;
    node.textContent = text;
    return true;
}

// Changes a value and marks it for a moment, so a new reading is noticed
function setValue(node, text) {
    const first = node.textContent === '';
    if (!setText(node, text) || first) return;
    node.classList.remove('changed');
    void node.offsetWidth; // Restarts the animation
    node.classList.add('changed');
}

function renderSwitch(id, items, selected, choose) {
    const box = $(id);
    const version = items.map(item => item.join()).join('|');
    if (box.dataset.version !== version) {
        box.dataset.version = version;
        box.replaceChildren(...items.map(([key, name]) => {
            const button = el('button', { type: 'button', 'data-key': key }, name);
            button.addEventListener('click', () => {
                choose(key);
                render();
            });
            return button;
        }));
    }
    box.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.key === String(selected))));
}

// Keeps one element per key, in order, so that changes can move instead of jump
function renderList(box, items, keyOf, create, update) {
    const old = new Map([...box.children].map(child => [child.dataset.key, child]));
    items.forEach((item, i) => {
        const key = String(keyOf(item));
        let child = old.get(key);
        old.delete(key);
        if (!child) {
            child = create(item);
            child.dataset.key = key;
        }
        if (box.children[i] !== child) box.insertBefore(child, box.children[i] || null);
        update(child, item);
    });
    old.forEach(child => child.remove());
}

// ── Data ──────────────────────────────────────────────
const daysNeeded = () => (page === 'history' ? Math.max(period, 1) : 7);

async function refresh() {
    if (refreshing) return;
    refreshing = true;
    const now = Date.now();
    const days = Math.max(loadedDays, daysNeeded());
    // The first request, and one for a longer period, loads it all. After that only recent rows are needed.
    const all = days > loadedDays;
    const since = all ? now - days * S.DAY : Math.min(lastRefresh - 10 * S.MINUTE, now - 60 * S.MINUTE);
    const wasLoaded = loaded;
    const before = new Map(nodes.map(node => [node.key, node.reading ? node.reading.time : 0]));
    try {
        await signIn.ready();
        await setUpPlaces();
        if (signIn.required) choosePage();
        if (page === 'places') {
            await places.load();
            placesRefresh = Date.now();
        } else if (isLimited()) {
            limitedItems = await fetchLimited();
        } else {
            const fresh = S.prepare(await fetchRows(since));
            allRows = S.merge(all ? [] : allRows, fresh, now - days * S.DAY);
            loadedDays = days;
            await loadDetails();
        }
        failed = false;
        if (page !== 'places') {
            loaded = true;
            lastRefresh = Date.now();
        }
    } catch (error) {
        console.error('Could not refresh the readings:', error);
        failed = true;
        if ((loaded || places) && signIn.view === 'loading') {
            // The session ended. Starting over leaves nothing on the page that it was allowed to see.
            location.reload();
            return;
        }
    } finally {
        refreshing = false;
    }
    render();
    if (page === 'places') {
        if (!failed && !places.loaded && !places.missing) refresh(); // Another page was opened while this was loading
        return;
    }
    if (!failed && !loaded) {
        refresh();
        return;
    }
    if (wasLoaded && !failed) nodes.filter(node => node.online && node.reading.time > (before.get(node.key) || 0)).forEach(node => AgniScene.signal(node.key));
    if (loaded && !failed && !isLimited() && daysNeeded() > loadedDays) refresh(); // A longer period was chosen while this was loading
}

// Where the nodes of the site in view are, and whom to call. The page works without it, so a failure is only logged.
async function loadDetails() {
    if (!places || !siteNames.size) return;
    const now = Date.now();
    const shown = S.sortByRisk(S.buildNodes(rowsOfSite(), now));
    const node = shown.find(({ key }) => key === view) || shown[0];
    if (!node || !siteNames.has(node.site)) return;
    try {
        const response = await signIn.fetch(`/api/sites/${encodeURIComponent(node.site)}`);
        if (!response.ok) throw new Error(`Backend answered ${response.status}`);
        siteDetails.set(node.site, await response.json());
    } catch (error) {
        if (signIn.view === 'loading') throw error; // The session ended
        console.error('Could not load the details of the site:', error.message);
    }
}

async function fetchLimited() {
    if (places || (signIn.view !== 'public' && signIn.view !== 'status')) return [];
    const response = await signIn.fetch(signIn.view === 'public' ? '/api/public/status' : '/api/status');
    if (!response.ok) throw new Error(`Backend answered ${response.status}`);
    const body = await response.json();
    return signIn.view === 'public' ? body.sites : body;
}

async function fetchRows(since) {
    if (AgniDemo) return AgniDemo.fetchRows(since);
    const response = await signIn.fetch(`/api/sensor-data?view=dashboard&since=${encodeURIComponent(new Date(since).toISOString())}`);
    if (!response.ok) throw new Error(`Backend answered ${response.status}`);
    return response.json();
}

// ── Every page ────────────────────────────────────────
function render() {
    const now = Date.now();
    renderAccount();
    $('page-places').hidden = true;
    $('page-request').hidden = page !== 'request';
    $('page-sign-in').hidden = page !== 'sign-in';
    ['crumbs', 'stageLine'].forEach(id => { $(id).hidden = true; });
    if (page === 'places') {
        renderPlaces(now);
        return;
    }
    if (page === 'request') {
        renderRequest();
        return;
    }
    if (page === 'sign-in') {
        renderSignIn();
        return;
    }
    if (isLimited() && limitedItems) {
        renderLimited(now);
        return;
    }
    const everyNode = S.buildNodes(allRows, now);
    const everyAlert = loaded ? S.listAlerts(allRows, everyNode, now, now - 7 * S.DAY) : [];
    const sites = [...new Set(everyNode.map(node => node.site))];
    if (!places || !sites.includes(siteChoice)) siteChoice = 'all';
    rows = rowsOfSite();
    nodes = siteChoice === 'all' ? everyNode : S.buildNodes(rows, now);
    alerts = siteChoice === 'all' ? everyAlert : S.listAlerts(rows, nodes, now, now - 7 * S.DAY);
    site = describe(now);
    renderSites(sites);
    if (view !== 'all' && !nodes.some(node => node.key === view)) view = 'all';
    if (nodes.length === 1) view = nodes[0].key;

    document.body.dataset.theme = site.theme;
    document.body.dataset.page = page;
    PAGES.forEach(name => { $(`page-${name}`).hidden = name !== page || (!loaded && name !== 'about'); });
    document.querySelectorAll('.nav nav a').forEach(link => {
        if (link.hash === `#${page}`) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    });
    const open = alerts.filter(alert => alert.open).length;
    if (places) {
        openEverywhere = everyAlert.filter(alert => alert.open).length;
        places.renderMenu(page);
    } else {
        $('alertCount').hidden = !open;
        setText('alertCount', String(open));
    }

    renderHeading(now, open);
    // Choosing one site must not hide a fire at another
    const other = siteChoice !== 'all' && S.describeSite(everyNode.filter(node => node.site !== siteChoice), now);
    if (other && other.urgent) {
        $('notice').hidden = false;
        setText('notice', `At another site: ${other.headline}. Choose All sites to see it.`);
    }
    AgniScene.update({ nodes: loaded ? nodes : [], page, loaded });
    if (loaded) ({ live: renderLive, history: renderHistory, alerts: renderAlerts, about: () => {} })[page](now);
    tick();
}

const rowsOfSite = () => (siteChoice === 'all' ? allRows : allRows.filter(row => row.site === siteChoice));

// One switch per page, for the same choice
function renderSites(sites) {
    ['siteSwitchLive', 'siteSwitchHistory', 'siteSwitchAlerts'].forEach(id => {
        $(id).hidden = !places || sites.length < 2;
        if (!$(id).hidden) {
            renderSwitch(id, [['all', 'All sites'], ...sites.map(code => [code, siteNames.get(code) || code])], siteChoice, code => {
                siteChoice = code;
                view = 'all';
                showDetails();
            });
        }
    });
}

// Gets what belongs to the node or site that was just chosen, and shows it when it is there
async function showDetails() {
    try {
        await loadDetails();
    } catch {
        return; // The next refresh starts over
    }
    if (page === 'live') render();
}

function renderCall(number) {
    $('callContact').hidden = !number;
    if (number) $('callContact').href = `tel:${number}`;
}

function renderAccount() {
    const limited = isLimited();
    $('account').hidden = !signIn.required || signIn.view === 'loading';
    $('signIn').hidden = signIn.signedIn;
    $('signOut').hidden = !signIn.signedIn;
    $('requestAccess').hidden = !signIn.signUp || signIn.signedIn;
    $('page-limited').hidden = !limited || page === 'about';
    document.querySelectorAll('.nav nav a[href="#history"], .nav nav a[href="#alerts"]').forEach(link => { link.hidden = limited; });
}

// The way to Cognito's own sign-in pages
function renderSignIn() {
    renderAlone('Sign in', 'Use the account the project team gave you. What you see depends on your role.');
    setText('signInHelp', signIn.signUp ? 'Forgot your password? Choose “Forgot your password?” on the next page. No account yet? Request access first.'
        : 'Forgot your password, or no account yet? Ask the project team. Accounts are not self-service.');
}

// The form to ask for an account
function renderRequest() {
    if (!requestHeading) {
        AgniAccess.createPage({
            root: $('requestForm'), el, client: AgniAccess.createClient(signIn.signUp, (url, options) => fetch(url, options)),
            setHeading(...text) {
                requestHeading = text;
                setText('headline', text[0]);
                setText('detail', text[1]);
            }
        });
    }
    renderAlone(...requestHeading);
}

// A page with its own heading and without any reading
function renderAlone(headline, detail) {
    PAGES.forEach(name => { $(`page-${name}`).hidden = true; });
    $('page-limited').hidden = true;
    document.body.dataset.theme = 'quiet';
    document.body.dataset.page = page;
    if (places) places.renderMenu('');
    document.querySelectorAll('.nav nav a').forEach(link => link.removeAttribute('aria-current'));
    setText('headline', headline);
    setText('detail', detail);
    document.title = `${headline} | Agni Guard`;
    ['callContact', 'toLive', 'notice'].forEach(id => { $(id).hidden = true; });
    AgniScene.update({ nodes: [], page, loaded: false });
    tick();
}

// Regions, villages and sites. Every role has these pages, and the backend decides what is in them.
function renderPlaces(now) {
    PAGES.forEach(name => { $(`page-${name}`).hidden = true; });
    $('page-limited').hidden = true;
    let head = places.render() || (failed ? { theme: 'lost', headline: 'This page is not available right now', detail: 'It can’t reach the server, so it can’t tell if the sites are safe. It keeps trying by itself.' }
        : { theme: 'loading', headline: 'Checking the sites', detail: 'Getting the latest status.' });
    const stale = failed && placesRefresh && now - placesRefresh > CONFIG.STALE_AFTER_MS;
    if (stale && !head.urgent && head.theme !== 'plain') {
        head = { ...head, theme: 'lost', headline: 'This page is out of date', detail: `It hasn’t been updated since ${S.formatTime(placesRefresh, now)}, so it can’t tell if the sites are safe now. It keeps trying by itself.` };
    }
    document.body.dataset.theme = head.theme;
    document.body.dataset.page = 'places';
    setText('headline', head.headline);
    setText('detail', head.detail);
    document.title = `${head.headline} | Agni Guard`;
    const crumbs = head.crumbs || [];
    $('crumbs').hidden = !crumbs.length;
    $('crumbs').replaceChildren(...crumbs.flatMap(([hash, text], i) => [...(i ? [' › '] : []), hash ? el('a', { href: `#${hash}` }, text) : text]));
    $('stageLine').hidden = !head.stage;
    if (head.stage) $('stageLine').replaceChildren(el('i', { class: 'dot', 'data-stage': AgniRegions.STAGES[head.stage].key }), AgniRegions.STAGES[head.stage].name);
    $('hero').classList.toggle('done', Boolean(head.done));
    $('toLive').hidden = true;
    renderCall(head.call);
    $('notice').hidden = !(stale && head.urgent);
    if (stale) setText('notice', `This page hasn’t been updated since ${S.formatTime(placesRefresh, now)}.`);
    AgniScene.update({ nodes: [], page, loaded: false });
    tick();
}

// Visitors, secondary contacts, landowners and installers. They never get readings, so there is nothing else to show.
function renderLimited(now) {
    const about = page === 'about';
    site = {
        public: () => S.describePublic(limitedItems, now),
        status: () => S.describeStatusLevel(limitedItems),
        installer: () => ({ theme: 'quiet', urgent: false, headline: 'You’re signed in', detail: 'There is nothing here for installers yet.' }),
        none: () => ({ theme: 'lost', urgent: false, headline: 'Your account has no access yet', detail: signIn.signUp ? 'The project team checks each request before it gives access. Ask them if it takes long.' : 'Ask an administrator to give it a role.' })
    }[signIn.view]();
    if (isStale(now) && !site.urgent) {
        site = { ...site, theme: 'lost', headline: 'This page is out of date', detail: `It hasn’t been updated since ${S.formatTime(lastRefresh, now)}. It keeps trying by itself.` };
    }
    document.body.dataset.theme = site.theme;
    document.body.dataset.page = about ? 'about' : 'live';
    PAGES.forEach(name => { $(`page-${name}`).hidden = !(about && name === 'about'); });
    document.querySelectorAll('.nav nav a').forEach(link => {
        if (link.hash === (about ? '#about' : '#live')) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    });
    if (places) places.renderMenu('about');
    ['alertCount', 'callContact', 'toLive', 'notice'].forEach(id => { if ($(id)) $(id).hidden = true; });
    setText('headline', about ? 'About the project' : site.headline);
    setText('detail', about ? 'Early warning of wildfire for campsites, villas and other places next to the forest.' : site.detail);
    document.title = `${about ? 'About the project' : site.headline} | Agni Guard`;
    AgniScene.update({ nodes: [], page, loaded: false });

    const stageName = stage => (stage === 'UNKNOWN' ? 'Unknown' : S.STAGES[stage].name);
    const table = {
        public: () => ({
            title: 'Sites', note: 'Sign in to see more.', head: ['Site', 'Stage', 'Last updated'],
            items: limitedItems.map(item => ({ key: item.stage === 'UNKNOWN' ? 'offline' : item.stage.toLowerCase(), cells: [item.name, stageName(item.stage), item.lastUpdated ? S.formatTime(Date.parse(item.lastUpdated), now) : '–'] }))
        }),
        status: () => ({
            title: 'Every node', note: 'For a silent node, the stage is the last one it reported.', head: ['Node', 'Site', 'Stage', 'State'],
            items: limitedItems.map(item => ({ key: item.online ? item.stage.toLowerCase() : 'offline', cells: [`Node ${item.nodeId}`, item.siteId, stageName(item.stage), item.online ? 'Online' : 'Silent'] }))
        })
    }[signIn.view];
    if (table && !about) {
        const { title, note, head, items } = table();
        setText('limitedTitle', title);
        setText('limitedNote', note);
        $('limitedHead').replaceChildren(...head.map(name => el('th', { scope: 'col' }, name)));
        $('limitedRows').replaceChildren(...items.map(({ key, cells: [name, ...rest] }) =>
            el('tr', { 'data-stage': key }, el('th', { scope: 'row' }, el('i', { class: 'dot' }), name), ...rest.map(text => el('td', {}, text)))));
    } else {
        $('page-limited').hidden = true;
    }
    tick();
}

function describe(now) {
    if (!loaded) {
        return failed ? {
            theme: 'lost', urgent: false, headline: 'Readings are not available right now',
            detail: 'This page can’t reach the server, so it can’t tell if the site is safe. It keeps trying by itself.'
        } : { theme: 'loading', urgent: false, headline: 'Checking the site', detail: 'Getting the latest readings.' };
    }
    const result = S.describeSite(nodes, now);
    if (isStale(now) && !result.urgent) {
        return {
            ...result, theme: 'lost', headline: 'This page is out of date',
            detail: `It hasn’t received new readings since ${S.formatTime(lastRefresh, now)}, so it can’t tell if the site is safe now. It keeps trying by itself.`
        };
    }
    return result;
}

const isStale = now => failed && now - lastRefresh > CONFIG.STALE_AFTER_MS;

function renderHeading(now, open) {
    const heading = {
        live: () => [site.headline, site.detail],
        history: () => ['History', 'Look back at what each node measured, and download it.'],
        alerts: () => !loaded ? [site.headline, site.detail]
            : [open ? `${open} open alert${open === 1 ? '' : 's'}` : 'No open alerts',
                open ? `${open === 1 ? 'It needs' : 'They need'} attention now. Earlier alerts are listed below.` : 'Every node is reporting and the fire risk is low. Earlier alerts are listed below.'],
        about: () => ['About the project', 'Early warning of wildfire for campsites, villas and other places next to the forest.']
    }[page]();
    setText('headline', heading[0]);
    setText('detail', heading[1]);
    document.title = `${AgniDemo ? 'Demo: ' : ''}${page === 'live' || site.urgent ? site.headline : heading[0]} | Agni Guard`;

    const stale = loaded && isStale(now) && (site.urgent || page !== 'live');
    $('notice').hidden = !stale;
    if (stale) setText('notice', `This page hasn’t received new readings since ${S.formatTime(lastRefresh, now)}.`);

    // A warning is visible on every page
    $('toLive').hidden = page === 'live' || !site.urgent;
    setText('toLive', site.headline);
    const [worst] = S.sortByRisk(nodes);
    // Also when a site is silent, because then somebody has to go and look
    renderCall(page === 'live' && worst && (site.urgent || site.theme === 'lost') && siteDetails.get(worst.site)?.contact);
}

// Runs every second, for the parts that count time
function tick() {
    const now = Date.now();
    const here = page === 'places' ? { loaded: places.loaded, at: placesRefresh } : { loaded, at: lastRefresh };
    const live = page !== 'places' && loaded && !failed && nodes.some(node => node.online);
    $('beacon').className = `beacon ${failed ? 'failed' : live ? 'live' : ''}`;
    const seconds = Math.round((now - here.at) / 1000);
    const ago = seconds < 3 ? 'just now' : seconds < 60 ? `${seconds} s ago` : `${S.formatAge(now - here.at)} ago`;
    setText('updated', !here.loaded ? (failed ? 'Can’t connect, trying again' : 'Connecting') : failed ? `Can’t connect. Last updated ${ago}` : `${live ? 'Live. Updated' : 'Checked'} ${ago}`);
    if (loaded && page === 'live' && view !== 'all') {
        const node = nodes.find(n => n.key === view);
        if (node.reading) renderRows('equipment', S.describeEquipment(node, now), true);
    }
}

// ── Live page ─────────────────────────────────────────
function choose(key) {
    view = key;
    showDetails();
}

function renderLive(now) {
    $('nodeSwitch').hidden = nodes.length < 2;
    renderSwitch('nodeSwitch', [['all', 'All nodes'], ...nodes.map(node => [node.key, `Node ${node.label}`])], view, choose);
    $('allView').hidden = view !== 'all';
    $('nodeView').hidden = view === 'all';
    $('eventsSection').hidden = false;
    if (view === 'all') renderAllNodes(now);
    else renderNode(nodes.find(node => node.key === view), now);

    const events = S.listEvents(rows, now).filter(event => view === 'all' || event.nodeKey === view).slice(0, 10);
    renderList($('events'), events.length ? events : [null], event => (event ? `${event.time} ${event.text}` : 'none'),
        event => event ? el('li', {}, el('time', { datetime: new Date(event.time).toISOString() }, S.formatTime(event.time, now)), el('span', {}, event.text))
            : el('li', { class: 'none' }, 'Nothing changed in the last 24 hours.'),
        () => {});
}

function renderAllNodes(now) {
    const sorted = S.sortByRisk(nodes);
    setText('siteRisk', S.describeSiteRisk(nodes));

    const box = $('gauges');
    if (!box.children.length) box.append(el('div', { class: 'list' }), el('div', { class: 'gauge-row scale-row' }, AgniCharts.createScale()));
    renderList(box.firstChild, sorted, node => node.key,
        node => el('button', { class: 'gauge-row', type: 'button' }, el('b', {}, `Node ${node.label}`), AgniCharts.createGauge(), el('strong'), el('span')),
        (row, node) => {
            row.onclick = () => openNode(node.key);
            AgniCharts.updateGauge(row.children[1], node);
            setValue(row.children[2], node.reading ? String(Math.round(node.reading.riskScore)) : '');
            setText(row.children[3], !node.reading ? 'No readings yet' : node.online ? node.stage.name : `Silent, was ${node.stage.name}`);
        });

    renderList($('nodeTable'), sorted, node => node.key,
        node => el('tr', {}, el('th', { scope: 'row' }, el('i', { class: 'dot' }), `Node ${node.label}`), el('td', { class: 'less', 'data-extra': '' }), el('td', { class: 'less', 'data-extra': '' }), el('td'), el('td', { class: 'less' }), el('td', { class: 'less' }), el('td'), el('td')),
        (row, node) => {
            const { reading } = node;
            row.dataset.stage = node.online ? node.stage.key : 'offline';
            const cells = !reading ? ['', '', 'No readings yet', '', '', '', ''] : [
                node.online ? node.stage.name : `Silent, was ${node.stage.name}`, String(Math.round(reading.riskScore)),
                `${Math.round(reading.pm25)} µg/m³`, `${reading.tempFused.toFixed(1)} °C`, `${Math.round(reading.humidityFused)}%`,
                `${S.formatCharge(reading)}${S.isLow(reading) ? ', low' : ''}`, `${S.formatAge(now - reading.time)} ago`
            ];
            cells.forEach((text, i) => (i < 6 ? setValue : setText)(row.children[i + 1], text));
        });
    document.querySelectorAll('.nodes [data-extra]').forEach(cell => { cell.hidden = !places; });

    const trend = places ? S.describeTrend(nodes, rows, now) : '';
    $('trend').hidden = !trend;
    setText('trend', trend);

    AgniCharts.drawKey($('siteChartKey'), nodes);
    AgniCharts.draw($('siteChart'), { nodes, rows, measure: 'risk', start: now - S.DAY, now, label: `Fire risk of each node over the last 24 hours. ${S.describeSiteRisk(nodes)}` });

    const figures = S.siteFigures(nodes);
    $('figures').hidden = !figures.length;
    setText('figuresNote', figures.length ? 'The warning follows the highest node, not the average.' : 'No node is reporting, so there is nothing to combine.');
    renderList($('figureRows'), figures, figure => figure.name,
        figure => el('tr', {}, el('th', { scope: 'row' }, figure.name), el('td'), el('td'), el('td')),
        (row, figure) => [figure.highest, figure.average, figure.lowest].forEach((text, i) => setValue(row.children[i + 1], text)));
    renderRows('wind', S.describeWind(nodes));
}

function openNode(key) {
    choose(key);
    render();
    $('nodeSwitch').scrollIntoView({ block: 'start' });
}

function renderRows(id, items, quiet = false) {
    renderList($(id), items, item => item.name,
        item => el('div', {}, el('dt', {}, item.name, el('small')), el('dd', { class: 'value' })),
        (row, item) => {
            setText(row.querySelector('small'), item.meaning || '');
            (quiet ? setText : setValue)(row.lastChild, item.value);
        });
}

function renderNode(node, now) {
    const { reading } = node;
    const where = places && AgniRegions.describeWhere(siteDetails.get(node.site), node.id);
    $('whereSection').hidden = !where;
    if (where) {
        renderRows('where', where.rows, true);
        $('whereMap').href = where.mapUrl;
    }
    $('gaugeSection').hidden = $('equipmentSection').hidden = !reading;
    // Values of another node are not a change, so start clean
    if ($('nodeView').dataset.node !== node.key) {
        $('nodeView').dataset.node = node.key;
        ['readings', 'equipment', 'score', 'gauge'].forEach(id => $(id).replaceChildren());
    }
    setText('readingsTitle', `${node.online || !reading ? 'Readings' : 'Last readings'} from Node ${node.label}`);
    if (!reading) {
        setText('readingsTime', 'This node hasn’t reported yet. Check that it is switched on and in radio range.');
    } else {
        const time = S.formatTime(reading.time, now);
        setText('gaugeTitle', node.online ? 'Fire risk now' : 'Fire risk when last seen');
        setValue($('score'), String(Math.round(reading.riskScore)));
        setText('scoreStage', node.stage.name);
        if (!$('gauge').children.length) $('gauge').append(AgniCharts.createGauge(), AgniCharts.createScale());
        AgniCharts.updateGauge($('gauge').firstChild, node);
        $('gaugeSection').classList.toggle('old', !node.online);
        setText('readingsTime', node.online ? `Checked in at ${time}` : `From ${time}. These are out of date.`);
        renderRows('readings', S.describeReadings(reading));
        renderRows('equipment', S.describeEquipment(node, now), true);
    }
    setText('nodeChartNote', !reading || now - reading.time > S.DAY ? `Node ${node.label} sent no readings in the last 24 hours.` : 'Gaps mean the node was silent.');
    AgniCharts.draw($('nodeChart'), { nodes: [node], rows, measure: 'risk', start: now - S.DAY, now, label: `Fire risk of Node ${node.label} over the last 24 hours` });
}

// ── History page ──────────────────────────────────────
function renderHistory(now) {
    renderSwitch('periodSwitch', PERIODS, period, key => {
        period = Number(key);
        if (period > loadedDays) refresh();
    });
    renderSwitch('measureSwitch', Object.entries(AgniCharts.MEASURES).map(([key, item]) => [key, item.name]), measure, key => { measure = key; });

    const start = now - period * S.DAY;
    const shown = rows.filter(row => row.online && row.time >= start);
    const { name, field, format } = AgniCharts.MEASURES[measure];
    setText('historyTitle', `${name}, last ${PERIODS.find(([days]) => days === period)[1]}`);
    // For gas, a lower value is the one to notice
    const peak = shown.reduce((a, b) => (!a || (measure === 'gas' ? b[field] < a[field] : b[field] > a[field]) ? b : a), null);
    setText('historyNote', period > loadedDays ? 'Loading the longer period.' : !peak ? 'No node sent readings in this period.'
        : `The ${measure === 'gas' ? 'lowest' : 'highest'} value was ${format(peak[field])}, at Node ${peak.label}, ${S.formatTime(peak.time, now)}. Gaps mean a node was silent.`);
    $('download').disabled = !shown.length;
    AgniCharts.drawKey($('historyKey'), nodes);
    AgniCharts.draw($('historyChart'), { nodes, rows, measure, start, now, peak: places ? peak : null, label: `${name} of each node. ${$('historyNote').textContent}` });

    renderList($('days'), S.dailySummary(rows, start, now), day => day.day,
        () => el('tr', {}, el('th', { scope: 'row' }), el('td', {}, el('i', { class: 'dot' }), el('span')), el('td'), el('td'), el('td')),
        (row, day) => {
            row.dataset.stage = day.stage ? day.stage.key : 'offline';
            setText(row.children[0], AgniCharts.formatDay(day.day, period > 7) + (day.day === S.startOfDay(now) ? ', so far' : ''));
            setText(row.children[1].lastChild, day.stage ? `${day.risk}, ${day.stage.name}` : 'Unknown');
            setText(row.children[2], day.smoke === null ? '' : `${day.smoke} µg/m³`);
            setText(row.children[3], day.temperature ? `${day.temperature[0]} to ${day.temperature[1]} °C` : '');
            setText(row.children[4], day.silent);
        });
}

function downloadCsv() {
    const now = Date.now();
    // The mark at the start makes Excel read the file as UTF-8
    const blob = new Blob(['\ufeff', S.toCsv(rows.filter(row => row.time >= now - period * S.DAY))], { type: 'text/csv;charset=utf-8' });
    const link = el('a', { href: URL.createObjectURL(blob), download: `${AgniDemo ? 'DEMO-' : ''}agni-guard-${new Date(now).toISOString().slice(0, 10)}-${period}d.csv` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// ── Alerts page ───────────────────────────────────────
function renderAlerts(now) {
    renderSwitch('alertSwitch', ALERT_KINDS, alertKind, key => { alertKind = key; });
    const shown = alerts.filter(alert => alertKind === 'all' || alert.type === alertKind);
    const open = shown.filter(alert => alert.open);
    const past = shown.filter(alert => !alert.open);
    $('openSection').hidden = !open.length;
    renderAlertList($('openAlerts'), open, now);
    renderAlertList($('pastAlerts'), past, now);
}

function renderAlertList(box, list, now) {
    renderList(box, list.length ? list : [null], alert => (alert ? `${alert.type} ${alert.nodeKey} ${alert.time}` : 'none'),
        alert => alert ? el('li', {}, el('i', { class: 'dot' }), el('div', {}, el('p', {}, el('b')), el('p')), el('div', { class: 'when' }, el('time'), el('small')))
            : el('li', { class: 'none' }, 'No earlier alerts.'),
        (item, alert) => {
            if (!alert) return;
            item.dataset.stage = alert.key;
            setText(item.querySelector('b'), alert.title);
            setText(item.children[1].lastChild, alert.detail);
            setText(item.querySelector('time'), alert.time === null ? '' : S.formatTime(alert.time, now));
            setText(item.querySelector('small'), alert.lasted);
        });
}

// ── Start, and pause while the tab is hidden ──────────
function choosePage() {
    const name = location.hash.slice(1);
    if (name === 'request-access' && signIn.signUp && !signIn.signedIn) {
        page = 'request';
        return;
    }
    if (name === 'sign-in' && signIn.required && !signIn.signedIn) {
        page = 'sign-in';
        return;
    }
    const place = places && AgniRegions.isOutside(name, signIn) ? { name: 'noAccess' } : places && AgniRegions.findPage(name, { role: signIn.role, site: signIn.site, full: signIn.view === 'full', examples: places.examples });
    if (place) places.open(place);
    page = place ? 'places' : PAGES.includes(name) ? name : 'live';
}

function openPage() {
    choosePage();
    window.scrollTo(0, 0);
    render();
    if (page === 'places' || (places && !loaded)) refresh();
    else if (loaded && !isLimited() && daysNeeded() > loadedDays) refresh();
}

let ticker = null;

function start() {
    if (timer) return;
    refresh();
    timer = setInterval(refresh, CONFIG.REFRESH_MS);
    ticker = setInterval(tick, 1000);
}

function stop() {
    clearInterval(timer);
    clearInterval(ticker);
    timer = null;
}

AgniScene.onChoose = openNode;
$('download').addEventListener('click', downloadCsv);
$('signIn').addEventListener('click', () => { location.hash = 'sign-in'; });
$('signInUser').addEventListener('click', () => signIn.start('user'));
$('signInAdmin').addEventListener('click', () => signIn.start('admin'));
$('requestAccess').addEventListener('click', () => { location.hash = 'request-access'; });
$('signOut').addEventListener('click', () => signIn.end());
window.addEventListener('hashchange', openPage);
window.addEventListener('resize', render);
document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
if (document.fonts) document.fonts.ready.then(render);
openPage();
start();
