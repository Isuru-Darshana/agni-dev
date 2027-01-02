// AGNI GUARD - the pages for regions, villages, sites, responses and node positions.
// Only used while the backend says that HIERARCHY_ENABLED is on. The words come from regions.js.
// The backend checks every role again, so hiding something here is only for convenience.

const AgniPlaces = (() => {
    const R = AgniRegions;
    const SVG = 'http://www.w3.org/2000/svg';
    const ROLE_NAMES = { admin: 'Project team (admin)', primary: 'Forest Department', secondary: 'Police or fire brigade', landowner: 'Landowner', installer: 'Installer' };
    const PHONE = window.matchMedia('(max-width: 760px)');
    const SHOWN_TO = 'Your update is shown to everyone who can see this site. It does not change the fire stage. Only the sensors do that.';

    const EXAMPLES_KEY = 'agni-show-examples';

    // page: { $, el, setText, fetch, role, site, refresh, hasExamples, usersEnabled }. role is null for visitors.
    function createPlaces(page) {
        const { $, el, setText } = page;
        const root = $('page-places');
        const now = () => Date.now();
        let route = null;       // The page to show
        let shown = null;       // Key of the page that is built, with its update function
        let data = null;        // { key, value } from the last load
        let sent = null;        // The response that was just sent
        let missing = false;
        let showExamples = page.hasExamples && readChoice();

        // Some browsers refuse storage. The switch then works until the page is closed.
        function readChoice() {
            try {
                return localStorage.getItem(EXAMPLES_KEY) === 'on';
            } catch {
                return false;
            }
        }
        function saveChoice(on) {
            showExamples = on;
            try {
                if (on) localStorage.setItem(EXAMPLES_KEY, 'on');
                else localStorage.removeItem(EXAMPLES_KEY);
            } catch {
                console.error('This browser does not remember the switch for example places');
            }
        }

        const keyOf = ({ name, id = '' }) => `${name} ${id}`;
        const link = (hash, text, more = {}) => el('a', { href: `#${hash}`, ...more }, text);
        const stageDot = stage => el('i', { class: 'dot', 'data-stage': R.STAGES[stage].key });
        const stageTag = stage => el('span', { class: 'stage' }, stageDot(stage), R.STAGES[stage].name);
        const checkIn = time => (time ? R.clock(time, now()) : 'Nothing yet');
        const isFull = ['admin', 'primary'].includes(page.role);

        // ── Requests ──────────────────────────────────
        async function get(url) {
            const response = await page.fetch(url);
            if (response.status === 404) throw Object.assign(new Error('Not found'), { missing: true });
            if (!response.ok) throw new Error(`Backend answered ${response.status}`);
            return response.json();
        }

        // Returns { ok, body }. The body of a refusal says what is wrong in plain words.
        async function post(url, body) {
            try {
                const response = await page.fetch(url, body);
                return { ok: response.ok, body: await response.json() };
            } catch (error) {
                console.error('Could not send:', error.message);
                return { ok: false, body: { error: 'It could not be sent. Check your connection and try again.' } };
            }
        }

        const placeUrl = (kind, id) => `/api/${R.isExample(id) ? 'examples/' : ''}${kind}/${encodeURIComponent(id)}`;
        const siteUrl = id => `/api/sites/${encodeURIComponent(id)}`;
        const loadSite = async ({ id }) => {
            if (R.isExample(id)) return { site: await get(placeUrl('sites', id)), responses: [], stages: [] };
            const [site, responses, stages] = await Promise.all([get(siteUrl(id)), get(`${siteUrl(id)}/responses`), get(`${siteUrl(id)}/stages`)]);
            return { site, responses, stages };
        };
        const loaders = {
            async regions() {
                if (!page.role) return { regions: await get('/api/public/regions') };
                const [{ regions }, sites, examples] = await Promise.all([
                    get('/api/regions'), page.role === 'secondary' ? get('/api/sites') : [], showExamples ? get('/api/examples/regions') : []
                ]);
                return { regions, sites, examples };
            },
            region: ({ id }) => get(placeUrl('regions', id)),
            village: ({ id }) => get(placeUrl('villages', id)),
            site: loadSite, update: loadSite, sent: loadSite,
            async updates() {
                const sites = page.role === 'landowner' ? [await get(siteUrl(page.site))] : await get('/api/sites');
                const logs = await Promise.all(sites.map(async site => (await get(`${siteUrl(site.code)}/responses`)).map(response => ({ ...response, site }))));
                return { responses: logs.flat().sort((a, b) => b.time.localeCompare(a.time)).slice(0, 50), worst: R.sortByStage(sites)[0], several: sites.length > 1 };
            },
            async structure() {
                const [{ regions }, { unassigned }] = await Promise.all([get('/api/admin/structure'), get('/api/regions')]);
                return { regions, unassigned };
            },
            positions: () => get('/api/nodes'),
            // The site in the address, or the worst one
            async map({ id }) {
                const sites = await get('/api/sites');
                const [worst] = R.sortByStage(sites);
                return { sites, site: worst ? await get(siteUrl(id || worst.code)) : null };
            },
            async users() {
                const [users, sites] = await Promise.all([get('/api/admin/users'), get('/api/sites')]);
                return { users, sites };
            },
            noAccess: async () => get(siteUrl(page.site))
        };

        // ── Parts that several pages use ──────────────
        function title(text, note) {
            return el('div', {}, el('h2', {}, text), el('p', { class: 'sub' }, note));
        }

        const exampleTag = () => el('span', { class: 'example-tag' }, 'Example');
        const exampleBanner = () => el('p', { class: 'example-note' }, 'Example places are made up.');

        function svg(tag, attributes, ...children) {
            const node = document.createElementNS(SVG, tag);
            Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
            node.append(...children);
            return node;
        }

        function drawHills() {
            return svg('svg', { class: 'hills', viewBox: '0 0 400 120', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
                svg('path', { class: 'far', d: 'M0 82Q50 66 85 82Q125 68 190 68Q255 8 292 32Q340 12 400 38V120H0Z' }),
                svg('path', { class: 'mid', d: 'M0 90Q45 84 85 98Q150 92 205 76Q285 44 350 60L400 56V120H0Z' }),
                svg('path', { class: 'near', d: 'M0 110Q80 102 165 111Q235 88 300 94L400 92V120H0Z' }));
        }

        function card({ name, tag, stage, text, facts, href, open, example }) {
            return el('article', { class: 'card', 'data-theme': R.themeOf(stage) }, drawHills(),
                el('div', { class: 'card-body' },
                    el('div', { class: 'card-head' }, el('h3', {}, name), el('span', {}, tag)), ...(example ? [exampleTag()] : []), stageTag(stage), el('p', {}, text),
                    el('dl', {}, ...facts.map(([label, value]) => el('div', {}, el('dt', {}, label), el('dd', {}, value)))),
                    link(href, open, { class: 'button', 'aria-label': `${open}: ${name}` })));
        }

        // ── Regions, on the map ───────────────────────
        function drawMap(regions) {
            const opens = Boolean(page.role);
            const { dots, unplaced } = R.layoutMap(R.sortByStage(regions));
            const label = region => [el('b', {}, region.name), el('small', {}, R.STAGES[region.stage].name), ...(region.example ? [exampleTag()] : [])];
            const island = svg('svg', { viewBox: `0 0 ${R.MAP.width} ${R.MAP.height}`, 'aria-hidden': 'true' }, svg('path', { d: R.LK_PATH }));
            const marks = dots.map(({ region, left, top, side }) => {
                const attributes = { class: `mark ${side}${region.example ? ' example' : ''}`, 'data-stage': R.STAGES[region.stage].key };
                const mark = opens ? el('button', { ...attributes, type: 'button' }, el('i'), el('span', {}, ...label(region))) : el('div', attributes, el('i'), el('span', {}, ...label(region)));
                mark.style.left = `${left * 100}%`;
                mark.style.top = `${top * 100}%`;
                if (opens) mark.addEventListener('click', () => { location.hash = `region/${region.id}`; });
                return mark;
            });
            return [
                el('div', { class: 'map' }, island, ...marks),
                ...(unplaced.length ? [el('p', { class: 'sub' }, 'Not on the map yet: ', ...unplaced.flatMap((region, i) => [
                    i ? ', ' : '', opens ? link(`region/${region.id}`, region.name) : region.name, ` (${R.STAGES[region.stage].name})`
                ]))] : [])
            ];
        }

        const views = {
            regions: {
                head: ({ regions, sites }) => (page.role ? { ...R.describeList('region', regions, isFull), ...(PHONE.matches && sites.length && { headline: 'Sites', detail: '' }) } : R.describePublicRegions(regions)),
                build() {
                    const intro = page.role ? 'Worst first. A region with a site that stops reporting is never shown as all clear.' : 'Visitors see the general picture of each region.';
                    const box = el('div');
                    const list = el('div', { class: 'phone-only stack-small' });
                    const note = exampleBanner();
                    const choice = el('input', { type: 'checkbox', role: 'switch' });
                    choice.checked = showExamples;
                    choice.addEventListener('change', () => {
                        saveChoice(choice.checked);
                        page.refresh();
                    });
                    if (page.hasExamples) root.append(el('label', { class: 'example-switch' }, choice, 'Show example places'), note);
                    root.append(
                        el('div', { class: page.role === 'secondary' ? 'wide-only' : 'phone-tight' }, el('div', { class: page.role ? '' : 'wide-only' }, title(page.role ? 'Your regions' : 'Regions', intro)),
                            el('section', { class: 'panel where' }, el('h3', {}, 'Where'),
                                el('p', { class: 'small' }, page.role ? 'Click a region dot to see its villages. Dots show the region only, not exact places.' : 'Regions only. No exact places are shown.'), box)),
                        ...(page.role === 'secondary' ? [list] : []),
                        ...(page.role ? [] : [el('p', { class: 'small' }, 'Villages, properties and readings are not shown here.')]),
                        ...(!page.role && page.signIn ? [el('button', { class: 'button plain', type: 'button' }, 'Officials and landowners sign in')] : []));
                    const signIn = root.querySelector('button.plain');
                    if (signIn) signIn.addEventListener('click', page.signIn);
                    return ({ regions, sites, examples = [] }) => {
                        note.hidden = !examples.length;
                        box.replaceChildren(...drawMap([...regions, ...examples]));
                        if (page.role === 'secondary') list.replaceChildren(...listSites(sites));
                    };
                }
            },

            region: {
                crumbs: region => [['regions', 'All regions'], [null, region.name]],
                head: region => R.describeList('village', region.villages, isFull),
                build() {
                    const heading = title('', 'Worst first. Open a village to see its sites.');
                    const cards = el('div', { class: 'cards' });
                    root.append(el('section', {}, heading, cards));
                    return region => {
                        setText(heading.firstChild, `Villages in ${region.name}`);
                        cards.replaceChildren(...R.sortByStage(region.villages).map(village => card({
                            name: village.name, example: village.example, tag: 'Village', stage: village.stage, text: R.describeWorst(village.worst, isFull), href: `village/${village.id}`, open: 'Open village',
                            facts: [['Sites', String(village.counts.sites)], ['Sites reporting', `${village.counts.sitesReporting} of ${village.counts.sites}`], ['Last check-in', checkIn(village.lastCheckIn)]]
                        })));
                    };
                }
            },

            village: {
                crumbs: village => [['regions', 'All regions'], [`region/${village.region.id}`, village.region.name], [null, village.name]],
                head: village => R.describeList('site', village.sites, isFull),
                build() {
                    const heading = title('', `Worst first. Open a site to see its ${isFull ? 'nodes and readings' : 'locations'}.`);
                    const cards = el('div', { class: 'cards' });
                    root.append(el('section', {}, heading, cards));
                    return village => {
                        setText(heading.firstChild, `Sites in ${village.name}`);
                        cards.replaceChildren(...R.sortByStage(village.sites).map(site => card({
                            name: site.name, example: site.example, tag: site.code, stage: site.stage, text: R.describeWorst(site.worst, isFull), href: `site/${site.code}`, open: 'Open site',
                            facts: [[isFull ? 'Nodes checking in' : 'Locations checking in', `${site.counts.nodesReporting} of ${site.counts.nodes}`], ['Last check-in', checkIn(site.lastCheckIn)], ...(R.describeWind(site.wind) ? [['Wind', R.describeWind(site.wind)]] : [])]
                        })));
                    };
                }
            },

            site: {
                crumbs: ({ site }) => siteCrumbs(site),
                head: ({ site, responses }) => {
                    const text = R.describeSite(site, now());
                    const help = page.role === 'landowner' ? R.describeHelp(responses, now()) : '';
                    return { ...text, stage: site.stage, detail: help ? `${text.detail} ${text.urgent ? 'Help has been told. ' : ''}${help}` : text.detail, call: (text.urgent || text.theme === 'lost') && site.contact };
                },
                build() {
                    const owner = page.role === 'landowner';
                    const heading = el('h2', { class: 'wide-only' });
                    const spots = el('div');
                    const checks = el('section', { hidden: '' }, el('h2', {}, 'What to check'), el('dl', { class: 'facts' }));
                    const log = el('ol', { class: 'log' });
                    const last = el('div', { class: 'panel' });
                    const example = R.isExample(route.id);
                    const form = example ? null : responseForm(route.id);
                    root.append(el('div', { class: 'columns' },
                        el('div', { class: 'stack' },
                            el('section', {}, heading, el('h2', { class: 'phone-only' }, isFull ? 'Nodes' : 'Locations'),
                                el('p', { class: 'sub wide-only' }, isFull ? 'Newest reading of each node.' : 'Status only. Exact readings are not shown to this role.'), spots), checks,
                            ...(example ? [el('p', { class: 'sub' }, 'Updates and node positions can’t be saved for an example.')] : [el('section', { class: owner ? '' : 'wide-only' }, el('h2', {}, owner ? 'Tell the responders' : 'Response'), form),
                            ...(owner ? [] : [el('section', { class: 'phone-only' }, el('h2', {}, 'Latest response'), last, link(`site/${route.id}/update`, 'Post an update', { class: 'button' }))]),
                            el('section', { class: 'wide-only' }, el('h2', {}, 'Updates at this site'), log)])),
                        stageGuide()));
                    return ({ site, responses, stages }) => {
                        const list = R.listChecks(site);
                        checks.hidden = !list.length;
                        checks.lastChild.replaceChildren(...list.map(([name, text]) => el('div', {}, el('dt', {}, name), el('dd', {}, text))));
                        setText(heading, site.name);
                        spots.replaceChildren(spotTable(site));
                        log.replaceChildren(...listLog(R.describeLog(responses, stages, now(), isFull)));
                        const [newest] = responses;
                        const text = newest && R.describeResponse(newest, now());
                        last.replaceChildren(...(text ? [el('b', {}, text.title), el('p', { class: 'small' }, `${text.who} · ${text.time}`)] : [el('p', {}, 'No updates yet.')]));
                    };
                }
            },

            update: {
                crumbs: ({ site }) => siteCrumbs(site, 'Post an update'),
                head: ({ site }) => ({ theme: R.themeOf(site.stage), headline: 'Post an update', detail: site.name, plain: true }),
                build() {
                    root.append(el('section', { class: 'narrow' }, responseForm(route.id), link(`site/${route.id}`, 'Cancel', { class: 'button plain' })));
                    return () => {};
                }
            },

            sent: {
                crumbs: ({ site }) => siteCrumbs(site, 'Updates'),
                head: ({ site }) => ({ theme: R.themeOf(site.stage), headline: sent ? 'Update sent' : 'Updates at this site', detail: sent ? `${sent.title} · ${sent.time}` : site.name, done: Boolean(sent) }),
                build() {
                    const log = el('ol', { class: 'log' });
                    root.append(el('section', {}, el('h2', {}, 'Updates at this site'), log), link(`site/${route.id}`, 'Back to site', { class: 'button' }));
                    return ({ responses, stages }) => log.replaceChildren(...listLog(R.describeLog(responses, stages, now(), isFull)));
                }
            },

            updates: {
                head: ({ worst }) => ({ theme: worst ? R.themeOf(worst.stage) : 'lost', headline: 'Updates', detail: 'What people at the sites have reported. The fire stage only comes from the sensors.' }),
                build() {
                    const log = el('ol', { class: 'log' });
                    root.append(el('section', {}, el('h2', {}, 'Newest first'), log));
                    return ({ responses, several }) => log.replaceChildren(...listResponses(responses, several));
                }
            },

            structure: {
                head: () => ({ theme: 'plain', headline: 'Structure', detail: 'Regions, villages, sites and nodes. Only an admin can change this.' }),
                build: buildStructure
            },

            positions: {
                head: () => ({ theme: 'plain', headline: 'Node positions', detail: 'Record where each node stands. There is no sensor data for installers.' }),
                build() {
                    const message = createMessage();
                    const form = positionForm(message, () => page.refresh());
                    root.append(message.box, el('div', { class: 'forms' }, form.box));
                    return nodes => form.setNodes(nodes);
                }
            },

            map: {
                crumbs: ({ site }) => (site ? [['regions', 'All regions'], [`site/${site.code}`, site.name], [null, 'Node map']] : []),
                head: ({ site }) => ({ theme: 'plain', headline: 'Where the nodes are', detail: site ? `Every node at ${site.name}, with its saved position. Open a node in Google Maps to find it.` : 'There is nothing set up here yet.' }),
                build: buildMap
            },

            users: {
                head: () => ({ theme: 'plain', headline: 'Users and roles', detail: 'Create accounts, set each person’s role, and give landowners their site.' }),
                build: () => AgniUsers.build({ root, el, post, message: createMessage(), createSelect, input, makeForm, refresh: page.refresh, formatTime: time => R.clock(time, now()) })
            },

            // The same words for any other site, so that they do not tell which ones exist
            noAccess: {
                head: site => ({ theme: 'plain', headline: 'You can’t see this site', detail: `Your account can only see ${site.name}. If you think this is wrong, ask the project team to change your access.` }),
                build() {
                    const back = link(`site/${page.site}`, '', { class: 'button' });
                    root.append(el('section', { class: 'narrow' }, back));
                    return site => setText(back, `Back to ${site.name}`);
                }
            }
        };

        function siteCrumbs(site, last) {
            if (page.role === 'landowner') return [[null, `Your site: ${site.name}`]];
            const here = last ? [[`site/${site.code}`, site.name], [null, last]] : [[null, site.name]];
            return [[`region/${site.region.id}`, site.region.name], [`village/${site.village.id}`, site.village.name], ...here];
        }

        // ── Responders on a phone: the worst site first ──
        function listSites(sites) {
            const [first, ...others] = R.sortByStage(sites);
            const where = site => `${site.region.name} › ${site.village.name}`;
            const small = site => el('a', { class: 'panel site-row', href: `#site/${site.code}` },
                el('div', { class: 'card-head' }, el('h3', {}, site.name), stageTag(site.stage)), el('p', { class: 'small' }, where(site)), el('p', {}, R.needsLook(site) ? R.describeWorst(site.worst, false) : 'All locations checking in.'));
            if (!first) return [el('p', {}, 'No sites yet.')];
            if (!R.needsLook(first)) return sites.map(small);
            return [
                el('section', { class: 'first', 'data-theme': R.themeOf(first.stage) }, el('p', { class: 'flag' }, 'Needs a look now'), el('h2', {}, first.name), el('p', {}, R.describeWorst(first.worst, false)),
                    el('p', { class: 'small' }, where(first)), link(`site/${first.code}`, 'Open and respond', { class: 'button' })),
                ...(others.length ? [el('h2', {}, 'Other sites'), ...others.map(small)] : [])
            ];
        }

        // ── Site page ─────────────────────────────────
        function spotTable(site) {
            const full = R.isFull(site);
            const number = (value, unit, digits = 0) => (Number.isFinite(value) ? `${value.toFixed(digits)}${unit}` : '–');
            const hasMap = page.role !== 'landowner';
            const head = [full ? 'Node' : 'Location', 'Stage', 'State', ...(full ? ['Fire risk', 'Smoke', 'Temperature', 'Humidity', 'Battery', 'Wind, context only'] : []), ...(hasMap ? ['Where it is'] : [])];
            const rows = R.spotsOf(site).map(spot => {
                const values = full ? spot.readings || {} : null;
                const state = R.STATES[spot.state] + (full && spot.state === 'SILENT' ? ` since ${checkIn(spot.lastCheckIn)}` : '');
                const cells = [
                    stageTag(spot.stage), state,
                    ...(full ? [number(values.riskScore, ''), number(values.pm25, ' µg/m³'), number(values.temperature, ' °C', 1), number(values.humidity, '%'), number(values.battery, '%'),
                        `${number(values.windMs, ' m/s', 1)}, gust ${number(values.windGustMs, ' m/s', 1)}`] : []),
                    ...(hasMap ? [spot.mapUrl ? el('a', { href: spot.mapUrl, target: '_blank', rel: 'noopener noreferrer', class: 'maps', 'aria-label': `Open ${R.spotName(site, spot)} in Google Maps` }, 'Open in Google Maps') : 'Position not recorded yet'] : [])
                ];
                return el('tr', {}, el('th', { scope: 'row' }, R.spotName(site, spot), el('small', {}, spot.place || 'No place name yet'), ...(spot.example ? [exampleTag()] : [])), ...cells.map((cell, i) => el('td', { 'data-label': head[i + 1] }, cell)));
            });
            if (!rows.length) return el('p', {}, 'No nodes here yet.');
            return el('div', { class: 'panel spots' }, el('table', { class: full ? 'full' : '' }, el('thead', {}, el('tr', {}, ...head.map(name => el('th', { scope: 'col' }, name)))), el('tbody', {}, ...rows)));
        }

        function stageGuide() {
            const guide = [
                ['NORMAL', 'No sign of fire.'], ['ALERT', 'Early signs. Keep an eye on it.'], ['ELEVATED', 'Strong signs. Confirm on the ground.'], ['CRITICAL', 'Very strong signs. Act now and confirm as you go.'],
                ['NO SIGNAL', 'We cannot see the site. Never read this as safe.'], ['RAIN', 'Wet weather. Nodes check in less often.']
            ];
            return el('section', { class: 'wide-only' }, el('h2', {}, 'What the stages mean'),
                el('ul', { class: 'alerts guide' }, ...guide.map(([stage, text]) => el('li', { 'data-stage': R.STAGES[stage].key }, el('i', { class: 'dot' }), el('div', {}, el('b', {}, R.STAGES[stage].name), el('p', {}, text))))),
                el('p', { class: 'small' }, 'Always confirm on the ground before you send people.'));
        }

        function listLog(entries) {
            if (!entries.length) return [el('li', {}, 'No updates yet.')];
            return entries.map(({ at, time, title: what, who, note, where }) => el('li', {}, el('time', { datetime: at }, time),
                el('p', {}, el('b', {}, what), `, ${who}`, where ? ` at ${where}` : '', note ? `. ${note}` : '')));
        }
        const listResponses = (responses, withSite) => listLog(responses.map(response =>
            ({ at: response.time, ...R.describeResponse(response, now()), where: withSite ? response.site.name : '' })));

        // ── Where the nodes are ───────────────────────
        function buildMap() {
            const choice = createSelect('Site');
            choice.select.addEventListener('change', () => { location.hash = `map/${choice.select.value}`; });
            const preview = el('div', { class: 'pins', 'aria-hidden': 'true' });
            const previewBox = el('section', {}, preview, el('p', { class: 'small' }, 'Map preview. The real map opens in Google Maps.'));
            const heading = el('h2');
            const list = el('ul', { class: 'panel place-list' });
            root.append(el('div', { class: 'narrow' }, choice.select), el('div', { class: 'columns' }, previewBox,
                el('section', {}, heading, list, el('p', { class: 'small' }, 'Positions are saved by the installer when each node is set up.'))));
            return ({ sites, site }) => {
                choice.setItems(sites.map(({ code, name }) => [code, `${name} (${code})`]));
                if (!site) return;
                choice.select.value = site.code;
                const places = R.listPlaces(site);
                const pins = R.layoutPins(places);
                previewBox.hidden = !pins.length;
                preview.replaceChildren(drawHills(), ...pins.map(({ place, left, top }) => {
                    const pin = el('span', { class: 'pin', 'data-stage': R.STAGES[place.stage].key }, el('i', { class: 'dot' }), place.name);
                    pin.style.left = `${left * 100}%`;
                    pin.style.top = `${top * 100}%`;
                    return pin;
                }));
                setText(heading, `Nodes at ${site.name}`);
                list.replaceChildren(...places.map(place => el('li', {},
                    el('div', { class: 'card-head' }, el('b', {}, place.name), el('span', { class: 'stage' }, stageDot(place.stage), place.state)),
                    el('p', { class: 'small' }, [place.note, place.position && R.showCoordinates(place.position)].filter(Boolean).join(' · ')),
                    place.mapUrl ? el('a', { href: place.mapUrl, target: '_blank', rel: 'noopener noreferrer', class: 'maps', 'aria-label': `Open ${place.name} in Google Maps` }, 'Open in Google Maps') : el('p', { class: 'small' }, 'Position not recorded yet'))));
            };
        }

        function responseForm(code) {
            let chosen = null;
            let sending = false;
            const message = createMessage();
            const note = el('textarea', { maxlength: '200', rows: '2', placeholder: 'For example: 2 vehicles, about 20 minutes', 'aria-describedby': 'noteHelp' });
            const send = el('button', { class: 'button', type: 'submit' }, 'Send update');
            const buttons = R.statesFor(page.role).map(([state, label]) => {
                const button = el('button', { type: 'button', 'aria-pressed': 'false' }, label);
                button.addEventListener('click', () => {
                    chosen = state;
                    buttons.forEach(other => other.setAttribute('aria-pressed', String(other === button)));
                });
                return button;
            });
            const form = el('form', { class: 'respond' }, message.box,
                el('fieldset', {}, el('legend', {}, 'What is happening?'), el('div', { class: 'choices' }, ...buttons)),
                el('label', {}, 'Note (optional)', note), el('p', { id: 'noteHelp', class: 'small' }, 'Do not put phone numbers here.'), el('p', { class: 'small' }, SHOWN_TO), send);
            form.addEventListener('submit', async event => {
                event.preventDefault();
                if (sending) return;
                if (!chosen) {
                    message.show('Choose what is happening first.');
                    return;
                }
                sending = send.disabled = true;
                const { ok, body } = await post(`${siteUrl(code)}/responses`, { state: chosen, note: note.value });
                sending = send.disabled = false;
                if (!ok) {
                    message.show(body.error);
                    return;
                }
                sent = R.describeResponse(body, now());
                chosen = null;
                note.value = '';
                buttons.forEach(button => button.setAttribute('aria-pressed', 'false'));
                message.show(`Update sent: ${sent.title}, ${sent.time}.`, true);
                if (PHONE.matches || route.name === 'update') location.hash = `site/${code}/sent`;
                else page.refresh();
            });
            return form;
        }

        // ── Structure and positions ───────────────────
        function createMessage() {
            const box = el('p', { class: 'message', role: 'alert', hidden: '' });
            return {
                box,
                show(text, good = false) {
                    box.hidden = false;
                    box.classList.toggle('good', good);
                    box.textContent = text;
                    box.scrollIntoView({ block: 'nearest' });
                },
                hide() { box.hidden = true; }
            };
        }

        const input = (label, more = {}) => el('input', { type: 'text', placeholder: label, 'aria-label': label, autocomplete: 'off', ...more });

        function createSelect(label) {
            const select = el('select', { 'aria-label': label });
            let version = null;
            return {
                select,
                // Keeps what was chosen while the page refreshes
                setItems(items) {
                    if (JSON.stringify(items) === version) return;
                    version = JSON.stringify(items);
                    const before = select.value;
                    select.replaceChildren(...items.map(([value, text]) => el('option', { value }, text)));
                    if (items.some(([value]) => value === before)) select.value = before;
                }
            };
        }

        // send returns { ok, body }. Fields keep their values when something is wrong.
        function makeForm({ heading, note, fields, action, send, done }, message) {
            const button = el('button', { class: 'button', type: 'submit' }, action);
            const form = el('form', { class: 'panel' }, el('h3', {}, heading), el('p', { class: 'small' }, note), ...fields, button);
            form.addEventListener('submit', async event => {
                event.preventDefault();
                if (button.disabled) return;
                button.disabled = true;
                const { ok, body } = await send();
                button.disabled = false;
                if (!ok) {
                    message.show(body.error);
                    return;
                }
                form.querySelectorAll('input').forEach(field => { field.value = ''; });
                message.show(done(body), true);
                page.refresh();
            });
            return form;
        }

        function positionForm(message, changed) {
            const site = createSelect('Site');
            const node = createSelect('Node');
            const accuracy = el('p', { class: 'small', role: 'status' }, 'GPS accuracy: save when it is under 10 m.');
            const note = input('Notes (optional), e.g. on a post, 2.5 m above ground', { maxlength: '200' });
            let nodes = [];
            const chosen = () => (node.select.value ? `${site.select.value}/${node.select.value}` : '');
            // The central node is always there, so it is offered at every site
            const listNodes = () => node.setItems(site.select.value ? [
                ...nodes.filter(item => item.site === site.select.value).map(item => [String(item.node), `Node ${item.node}, shown as ${item.id}${item.hasPosition === false ? ', no position yet' : ''}`]), [R.CENTRAL, 'Central node']
            ] : []);
            const nameButton = () => setText(box.querySelector('[type="submit"]'), chosen() ? `Save position for ${R.nodeName(...chosen().split('/'))}` : 'Save position');
            const lat = input('Latitude, for example 7.1235', { inputmode: 'decimal' });
            const lon = input('Longitude, for example 80.6543', { inputmode: 'decimal' });
            const height = input('Height above sea, in metres', { inputmode: 'decimal' });
            const locate = el('button', { class: 'button plain', type: 'button' }, 'Use this device’s location');
            let refused = null; // What the 100 m check stopped. Only the very same values count as confirmed.

            locate.addEventListener('click', () => {
                if (!navigator.geolocation) {
                    message.show('This device can’t give its location. Type the numbers.');
                    return;
                }
                locate.disabled = true;
                navigator.geolocation.getCurrentPosition(({ coords }) => {
                    locate.disabled = false;
                    lat.value = coords.latitude.toFixed(6);
                    lon.value = coords.longitude.toFixed(6);
                    height.value = coords.altitude === null ? '' : String(Math.round(coords.altitude));
                    accuracy.textContent = `GPS accuracy: ${R.describeAccuracy(coords.accuracy)}`;
                    message.show(`Filled in, accurate to about ${Math.round(coords.accuracy)} m. ${coords.altitude === null ? 'This device gave no height, so type it.' : 'Check the height, because a phone can be off by many metres.'}`, true);
                }, () => {
                    locate.disabled = false;
                    message.show('The location was not available. Allow it for this site, or type the numbers.');
                }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
            });

            const box = makeForm({
                heading: 'Record a node position', note: 'Do this standing next to the node. Use the phone GPS, or type the numbers.', action: 'Save position',
                fields: [site.select, node.select, locate, lat, lon, height, accuracy, note],
                async send() {
                    const body = { lat: R.toNumber(lat.value), lon: R.toNumber(lon.value), height: R.toNumber(height.value), ...(note.value.trim() && { note: note.value.trim() }) };
                    const attempt = JSON.stringify([chosen(), body]);
                    const result = await post(`/api/nodes/${chosen()}/position`, attempt === refused ? { ...body, confirm: true } : body);
                    refused = result.body.needsConfirm ? attempt : null;
                    return result;
                },
                done: body => `Position of ${body.node} saved. ${body.first ? 'This is its first position.' : `It moved ${body.distanceMetres} m.`}`
            }, message);
            site.select.addEventListener('change', () => {
                listNodes();
                nameButton();
                changed();
            });
            node.select.addEventListener('change', () => {
                nameButton();
                changed();
            });
            return {
                box, chosen,
                // items: { site, siteName, node, id, hasPosition }. sites adds those without a node.
                setNodes(items, sites = []) {
                    nodes = items;
                    site.setItems([...new Map([...sites.map(({ code, name }) => [code, name]), ...items.map(item => [item.site, item.siteName])])].map(([code, name]) => [code, `${name} (${code})`]));
                    listNodes();
                    nameButton();
                }
            };
        }

        function buildStructure() {
            const message = createMessage();
            const region = createSelect('Region');
            const village = createSelect('Village');
            const site = createSelect('Site');
            const names = { region: input('Region name'), village: input('Village name'), site: input('Site name') };
            const code = input('Site code, 2 to 4 letters or digits', { maxlength: '4', autocapitalize: 'characters' });
            const number = input('Node number, 1 to 7', { inputmode: 'numeric' });
            const placeName = input('Plain place name, for example: near the gate');
            const contactSite = createSelect('Site of this contact');
            const phone = input('Phone number, such as 077 123 4567', { type: 'tel' });
            const tree = el('ul', { class: 'panel tree' });
            const history = el('ol', { class: 'log' });
            const unassigned = el('section');

            async function showHistory() {
                const node = position.chosen();
                if (!node) return;
                try {
                    const entries = await get(`/api/nodes/${node}/position`);
                    if (node !== position.chosen()) return;
                    const name = R.nodeName(...node.split('/'));
                    history.replaceChildren(...(entries.length ? entries.map(entry => el('li', {}, el('time', { datetime: entry.time }, R.clock(entry.time, now())), el('p', {}, el('b', {}, name), ` ${R.describePosition(entry)}`)))
                        : [el('li', {}, `${name} has no saved position yet.`)]));
                } catch (error) {
                    console.error('Could not load the position history:', error.message);
                }
            }
            const position = positionForm(message, showHistory);
            const addForm = (kind, form) => makeForm({ ...form, send: () => post(`/api/admin/${kind}`, form.body()) }, message);

            root.append(message.box, el('div', { class: 'forms' },
                addForm('regions', { heading: 'Add a region', note: 'A range or area, for example Knuckles Range.', fields: [names.region], action: 'Add region', body: () => ({ name: names.region.value.trim() }), done: body => `${body.name} was added. It has no place on the map yet.` }),
                addForm('villages', { heading: 'Add a village', note: 'Belongs to one region.', fields: [region.select, names.village], action: 'Add village', body: () => ({ name: names.village.value.trim(), regionId: region.select.value }), done: body => `${body.name} was added.` }),
                addForm('sites', {
                    heading: 'Add a site', note: 'A property. The code is set when the firmware is built and never changed once data exists.', fields: [village.select, names.site, code], action: 'Add site',
                    body: () => ({ name: names.site.value.trim(), code: code.value.trim().toUpperCase(), villageId: village.select.value }), done: body => `${body.name} was added. ${body.note}`
                }),
                addForm('nodes', {
                    heading: 'Add a node', note: 'Number 1 to 7. Record its position below, standing next to it.', fields: [site.select, number, placeName], action: 'Add node',
                    body: () => ({ site: site.select.value, node: R.toNumber(number.value), place: placeName.value.trim() }), done: body => `${body.id} was added.`
                }),
                position.box,
                makeForm({
                    heading: 'Site contact', note: 'Whom to call when there may be a fire. Only admins, primary contacts and the landowner of this site see it. Leave it empty to remove the number.', fields: [contactSite.select, phone], action: 'Save contact',
                    async send() {
                        const number = AgniAccess.toPhone(phone.value);
                        if (phone.value.trim() && !number) return { ok: false, body: { error: 'Give a phone number, such as 077 123 4567 or +94 77 123 4567.' } };
                        return post('/api/admin/contacts', { site: contactSite.select.value, phone: number });
                    },
                    done: body => (body.phone ? `The contact of ${body.site} is now ${body.phone}.` : `${body.site} has no contact now.`)
                }, message)),
            el('section', {}, el('h2', {}, 'Everything set up'), tree), unassigned,
            el('section', {}, el('h2', {}, 'Position history'), el('p', { class: 'sub' }, 'Of the node chosen under Record a node position. Newest first.'), history));

            const branch = (name, tag, children = []) => el('li', {}, el('b', {}, name), ' ', el('small', {}, tag), ...(children.length ? [el('ul', {}, ...children)] : []));
            return ({ regions, unassigned: others }) => {
                const villages = regions.flatMap(item => item.villages.map(child => ({ ...child, region: item })));
                const sites = villages.flatMap(item => item.sites);
                region.setItems(regions.map(item => [item.id, item.name]));
                village.setItems(villages.map(item => [item.id, `${item.region.name} › ${item.name}`]));
                site.setItems(sites.map(item => [item.code, `${item.name} (${item.code})`]));
                contactSite.setItems(sites.map(item => [item.code, `${item.name} (${item.code})`]));
                position.setNodes(sites.flatMap(item => item.nodes.map(node => ({ ...node, site: item.code, siteName: item.name, hasPosition: Boolean(node.position) }))), sites);
                tree.replaceChildren(...regions.map(item => branch(item.name, 'Region', item.villages.map(child => branch(child.name, 'Village',
                    child.sites.map(one => branch(one.name, [`Site ${one.code}`, ...one.nodes.map(node => node.id), ...(one.contact ? [`contact ${one.contact}`] : [])].join(' · '))))))));
                unassigned.replaceChildren(...(others.length ? [el('h2', {}, 'Unassigned'), el('p', { class: 'sub' }, 'Codes in the sheet that belong to no site. Only admins see them.'),
                    el('ul', { class: 'panel tree' }, ...others.map(item => branch(item.code === 'UNKNOWN' ? 'Rows without a site code' : item.code, `${R.STAGES[item.stage].name} · ${item.nodes.length} node${item.nodes.length === 1 ? '' : 's'} · ${checkIn(item.lastCheckIn)}`)))] : []));
                showHistory();
            };
        }

        // ── Navigation ────────────────────────────────
        const MENU = {
            admin: [['regions', 'All regions'], ['live', 'Live'], ['history', 'History'], ['alerts', 'Alerts'], ['updates', 'Updates'], ['map', 'Node map'], ['about', 'About the project'], ['structure', 'Structure'], ...(page.usersEnabled ? [['users', 'Users and access']] : [])],
            primary: [['regions', 'All regions'], ['live', 'Live'], ['history', 'History'], ['alerts', 'Alerts'], ['updates', 'Updates'], ['map', 'Node map'], ['about', 'About the project']],
            secondary: [['regions', PHONE.matches ? 'Sites' : 'All regions'], ['updates', 'Updates'], ...(PHONE.matches ? [] : [['map', 'Node map']]), ['about', PHONE.matches ? 'About' : 'About the project']],
            landowner: [['site', 'My site'], ['updates', 'Updates'], ['about', PHONE.matches ? 'About' : 'About the project']],
            installer: [['positions', 'Node positions'], ['about', 'About the project']]
        };

        function renderMenu(current) {
            const open = page.openAlerts();
            const items = MENU[page.role] || [['regions', 'All regions'], ...(page.full ? [['live', 'Live'], ['history', 'History'], ['alerts', 'Alerts']] : []), ['about', 'About the project']];
            const version = `${page.role} ${current} ${open}`;
            const nav = document.querySelector('.nav nav');
            if (nav.dataset.version === version) return;
            nav.dataset.version = version;
            nav.replaceChildren(...items.map(([hash, text]) => {
                const item = link(hash, text, hash === current ? { 'aria-current': 'page' } : {});
                if (hash === 'alerts' && open) item.append(' ', el('span', { class: 'count' }, String(open)));
                return item;
            }));
            document.body.classList.add('with-places');
            document.body.classList.toggle('tabbed', ['secondary', 'landowner'].includes(page.role));
            document.querySelector('.logo').setAttribute('href', `#${items[0][0]}`);
            $('roleName').hidden = !page.signIn && !page.role;
            setText('roleName', ROLE_NAMES[page.role] || 'Public');
        }

        function menuItem() {
            if (['region', 'village', 'site', 'update'].includes(route.name)) return page.role === 'landowner' ? 'site' : 'regions';
            return { sent: 'updates', noAccess: 'site' }[route.name] || route.name;
        }

        // ── Loading and showing ───────────────────────
        return {
            get loaded() { return Boolean(data) && data.key === keyOf(route); },
            get missing() { return missing; },
            get examples() { return showExamples; },
            renderMenu,

            open(next) {
                if (route && keyOf(route) === keyOf(next)) return;
                if (next.name !== 'sent') sent = null;
                route = next;
                missing = false;
            },

            async load() {
                const wanted = route;
                try {
                    const value = await loaders[wanted.name](wanted);
                    if (wanted === route) data = { key: keyOf(wanted), value };
                } catch (error) {
                    if (!error.missing) throw error;
                    if (wanted === route) missing = true;
                }
            },

            // Returns what the heading says, or null while there is nothing to show
            render() {
                renderMenu(menuItem());
                const ready = this.loaded && !missing;
                root.hidden = !ready;
                if (missing) return { theme: 'lost', urgent: false, headline: 'This page does not exist', detail: 'It may have another name now, or your account can’t see it.', crumbs: [[page.role === 'landowner' ? 'site' : 'regions', 'Back to the start']] };
                if (!ready) return null;
                const view = views[route.name];
                const example = Boolean(route.id) && R.isExample(route.id);
                if (!shown || shown.key !== data.key) {
                    root.replaceChildren();
                    shown = { key: data.key, update: view.build() };
                    if (example) root.prepend(exampleBanner());
                }
                if (shown.value !== data.value) {
                    shown.value = data.value;
                    // Keeps the keyboard where it was when a list is drawn again
                    const marks = () => [...root.querySelectorAll('button.mark')];
                    const at = marks().indexOf(document.activeElement);
                    shown.update(data.value);
                    if (at >= 0 && marks()[at]) marks()[at].focus();
                }
                return { urgent: false, crumbs: view.crumbs ? view.crumbs(data.value) : [], ...R.markHeading(view.head(data.value), example) };
            }
        };
    }

    return { createPlaces };
})();
