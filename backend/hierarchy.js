// AGNI GUARD - regions, villages, sites, responses and node positions. Off unless HIERARCHY_ENABLED is true.
// Apart from the public map, every route needs a verified sign-in, also while AUTH_ENABLED is off.
const express = require('express');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const S = require('./structure');
const { createStore } = require('./store');
const { createExamples, markExamples } = require('./examples');
const { createUsers } = require('./users');
const team = require('./team.json');

const ROLE_NAMES = new Map([
  ['admin', 'Project team'], ['primary', 'Forest Department'], ['secondary', 'Police or fire brigade'], ['landowner', 'Landowner'], ['installer', 'Installer']
]);
const ALL_SITES = ['admin', 'primary', 'secondary'];
const FULL_VIEW = ['admin', 'primary'];
const STATES = ['Seen', 'On the way', 'Arrived', 'Fire confirmed', 'False alarm', 'Handed over'];
const LANDOWNER_STATES = ['Seen', 'Arrived', 'Fire confirmed', 'False alarm'];
const MAX_NOTE = 200;
const CONFIRM_ABOVE_METRES = 100;
const BODY_LIMIT = '2kb';
const NEW_PATHS = /^\/(public\/regions|public\/team|regions|villages|sites|nodes|admin|examples)(\/|$)/i;
const SITE_NOTE = 'The site code must match the SITE_ID that the firmware of this site is built with. Landowners also need the sign-in group of the site.';

// An answer other than success
class Refusal extends Error {
  constructor(status, error, more = {}) {
    super(error);
    this.status = status;
    this.body = { error, ...more };
  }
}
const notFound = () => new Refusal(404, 'Not found');
const forbidden = () => new Refusal(403, 'Your account cannot use this');

// ── Checking what was sent ────────────────────────────
// rules: [name, check, message]. Returns only the named fields. Anything else in the body is refused.
function readBody(body, rules) {
  if (Array.isArray(body)) throw new Refusal(400, 'Send one object');
  const sent = new Map(Object.entries(body));
  const unknown = [...sent.keys()].find(name => !rules.some(([known]) => known === name));
  if (unknown !== undefined) throw new Refusal(400, 'The request has a field that is not known here');
  return Object.fromEntries(rules.map(([name, check, message]) => {
    const value = sent.get(name);
    if (!check(value)) throw new Refusal(400, message);
    return [name, value];
  }));
}
const optional = check => value => value === undefined || check(value);
const isText = value => typeof value === 'string';
// \p{Cc} are control characters. A line break is fine in a note.
const isNote = value => isText(value) && value.trim().length <= MAX_NOTE && !/\p{Cc}/u.test(value.replace(/\r?\n/g, ' '));
function isEmail(value) {
  if (!isText(value) || value.length > 254 || /\s/.test(value)) return false;
  const [user, domain = '', ...rest] = value.split('@');
  const parts = domain.split('.');
  return Boolean(user) && !rest.length && parts.length > 1 && parts.every(Boolean);
}
const NAME_RULE = ['name', S.isName, 'Give a name of 2 to 60 letters or digits'];

function makeId(name) {
  const id = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join('-');
  if (!id) throw new Refusal(400, 'The name needs at least one English letter or digit');
  if (S.isExample(id)) throw new Refusal(400, 'A real place can not have a name that starts with "Example"');
  return id;
}

// ── What each level may see ───────────────────────────
const toTime = time => (time === null ? null : new Date(time).toISOString());
const mapUrl = position => position && `https://www.google.com/maps?q=${position.lat},${position.lon}`;
const summary = ({ stage, lastCheckIn, counts, worst }) => ({ stage, lastCheckIn: toTime(lastCheckIn), counts, worst });
const listSite = site => ({ code: site.code, name: site.name, ...summary(site) });
const listVillage = village => ({ id: village.id, name: village.name, ...summary(village) });
const listRegion = region => ({ id: region.id, name: region.name, mapPosition: region.mapPosition, ...summary(region) });
const nameOf = ({ id, name }) => ({ id, name });
const showRegion = region => ({ ...listRegion(region), villages: region.villages.map(listVillage) });
// Wind is a reading, so it is only for those who see readings
function newestWind({ nodes }) {
  const newest = nodes.filter(node => node.state === 'REPORTING').reduce((a, b) => (a && a.lastCheckIn >= b.lastCheckIn ? a : b), null);
  return newest ? { windMs: newest.reading.windMs, windGustMs: newest.reading.windGustMs } : { windMs: null, windGustMs: null };
}
const showVillage = (village, role) => ({
  ...listVillage(village), region: nameOf(village.region),
  sites: village.sites.map(site => ({ ...listSite(site), ...(FULL_VIEW.includes(role) && { wind: newestWind(site) }) }))
});

function showFullNode({ id, node, place, position, stage, state, lastStage, lastCheckIn, reading }) {
  return {
    id, node, place, stage, state, lastStage, lastCheckIn: toTime(lastCheckIn), position, mapUrl: mapUrl(position),
    readings: reading && {
      riskScore: reading.riskScore, pm25: reading.pm25, temperature: reading.tempFused, humidity: reading.humidityFused,
      battery: reading.soc, windMs: reading.windMs, windGustMs: reading.windGustMs
    }
  };
}

function showSite(site, role) {
  const base = {
    code: site.code, name: site.name, village: nameOf(site.village), region: nameOf(site.region),
    stage: site.stage, lastCheckIn: toTime(site.lastCheckIn), counts: site.counts,
    ...(site.contact && role !== 'secondary' && { contact: site.contact }),
    ...(site.central && role !== 'landowner' && { central: { mapUrl: mapUrl(site.central), ...(FULL_VIEW.includes(role) && { position: site.central }) } })
  };
  if (FULL_VIEW.includes(role)) return { ...base, level: 'full', nodes: site.nodes.map(showFullNode) };
  return {
    ...base, level: 'status', locations: site.nodes.map(({ node, place, stage, state, position }) => ({
      location: node, place, stage, state, ...(role === 'secondary' && { mapUrl: mapUrl(position) })
    }))
  };
}

// User IDs are kept in the table but not shown
const showResponse = ({ time, state, note, role, organisation }) => ({ time, state, note, role, roleName: ROLE_NAMES.get(role), organisation });

// options: structure and store for tests, getAuth, readNodes (every node in the sheet), readStageChanges (of one site) and the limits below
function createHierarchy(env, options) {
  const value = (env.HIERARCHY_ENABLED || 'false').toLowerCase();
  if (!['true', 'false'].includes(value)) throw new Error('HIERARCHY_ENABLED must be true or false');
  if (value === 'false') {
    return {
      enabled: false,
      publicConfig: {},
      handle: (req, res, next) => (NEW_PATHS.test(req.path) ? res.status(404).json({ error: 'Route not found' }) : next()),
      isExampleSite: () => false,
      isKnownRow: async () => () => true,
      publicNames: async () => null,
      noteSignIn: async () => {}
    };
  }
  if (!env.STRUCTURE_TABLE) throw new Error('HIERARCHY_ENABLED is true, but STRUCTURE_TABLE is not set');

  const {
    structure: file = require('./structure.json'), store = createStore(env.STRUCTURE_TABLE, env.AWS_REGION || 'ap-south-1'),
    getAuth, readNodes, readStageChanges, requestsPerMinute = 600, writesPerMinute = 20, structureCacheMs = 15000
  } = options;
  S.validate(file);
  const examples = createExamples(env);
  const users = createUsers(env);

  // ── The structure, from the file and the table ──────
  let cached = null;
  const readStructure = async () => S.merge(file, ...await Promise.all([store.additions(), store.positions()]));

  // For reading. Old names and positions are better than no page at all, so a failed read falls back to the last one.
  async function getStructure() {
    if (cached && Date.now() < cached.expires) return cached.structure;
    try {
      cached = { structure: await readStructure(), expires: Date.now() + structureCacheMs };
    } catch (error) {
      if (!cached) throw error;
      console.error('Could not refresh the structure, using the last one:', error.name);
    }
    return cached.structure;
  }
  const getTree = async includeTest => {
    const [structure, nodes] = await Promise.all([getStructure(), readNodes(includeTest)]);
    if (!nodes) throw new Refusal(503, 'Service initializing');
    return S.buildTree(structure, nodes, Date.now());
  };
  // The position in use can change between reading and saving, so a write always reads again
  async function save(write, conflict) {
    const saved = await write();
    cached = null;
    if (!saved) throw new Refusal(409, conflict);
  }

  // ── Who may use what ────────────────────────────────
  const tooMany = { error: 'Too many requests. Wait a minute and try again' };
  const limit = (perMinute, keyGenerator) => rateLimit({
    windowMs: 60000, limit: perMinute, keyGenerator, message: tooMany, standardHeaders: true, legacyHeaders: false, validate: { xForwardedForHeader: false }
  });
  // CloudFront adds the visitor's address and the load balancer then adds CloudFront's, so the visitor is second from the end.
  // Without this, everyone behind CloudFront would count as one visitor.
  const perVisitor = limit(requestsPerMinute, req => ipKeyGenerator((req.get('X-Forwarded-For') || '').split(',').at(-2)?.trim() || req.ip));
  const perUser = limit(writesPerMinute, req => req.account.id);

  const noStore = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };
  const signedIn = (req, res, next) => getAuth().requireUser(req, res, next);
  const allow = roles => (req, res, next) => {
    const isAdmin = req.user.role === 'admin';
    req.includeTest = req.query.includeTest === '1';
    next(roles.includes(req.user.role) && (isAdmin || !req.includeTest) ? undefined : forbidden());
  };
  const EVERYONE = [...ROLE_NAMES.keys()];
  const reading = roles => [noStore, signedIn, allow(roles)];
  const writing = roles => [noStore, signedIn, allow(roles), perUser, express.json({ limit: BODY_LIMIT })];
  const run = handler => (req, res, next) => handler(req, res).catch(next);

  // Ids outside the account's scope answer exactly like ids that do not exist
  const maySeeAll = req => ALL_SITES.includes(req.user.role);
  const maySeeSite = (req, code) => maySeeAll(req) || (req.user.role === 'landowner' && req.user.site === code);
  const pick = (map, id, allowed) => {
    const found = allowed && map.get(id);
    if (!found) throw notFound();
    return found;
  };
  const findSite = async req => pick((await getStructure()).sites, req.params.code, maySeeSite(req, req.params.code));

  const router = express.Router();

  // ── Example places ──────────────────────────────────
  // They have their own routes, so that no real answer, count or stage can include one
  const seesExamples = req => examples.enabled && FULL_VIEW.includes(req.user.role);
  const readingExamples = [noStore, signedIn, (req, res, next) => next(seesExamples(req) ? undefined : notFound())];
  const sendExamples = (path, show) => router.get(`/examples${path}`, perVisitor, readingExamples, run(async (req, res) => {
    res.json(markExamples(show(examples.getTree(Date.now()), req)));
  }));
  const refuseExample = (req, id) => {
    if (S.isExample(id) && seesExamples(req)) throw new Refusal(403, 'Example only. This place is made up, so nothing can be saved for it.', { exampleOnly: true });
  };

  sendExamples('/regions', ({ regions }) => regions.map(listRegion));
  sendExamples('/regions/:id', ({ regions }, req) => showRegion(pick(new Map(regions.map(item => [item.id, item])), req.params.id, true)));
  sendExamples('/villages/:id', ({ villages }, req) => showVillage(pick(villages, req.params.id, true), req.user.role));
  sendExamples('/sites/:code', ({ sites }, req) => showSite(pick(sites, req.params.code, true), req.user.role));

  // ── Public: regions and the team ────────────────────
  router.get('/public/regions', perVisitor, noStore, run(async (req, res) => {
    const { regions } = await getTree(false);
    res.json(regions.map(({ id, name, stage, lastCheckIn, mapPosition }) => ({ id, name, stage, lastUpdate: toTime(lastCheckIn), mapPosition })));
  }));

  // Who made this, for the page About. Not in the page itself, so that it is nowhere to be read while this is off.
  router.get('/public/team', perVisitor, (req, res) => res.json(team));

  // ── Reading ─────────────────────────────────────────
  router.get('/regions', perVisitor, reading(ALL_SITES), run(async (req, res) => {
    const { regions, unassigned } = await getTree(req.includeTest);
    res.json({
      regions: regions.map(listRegion),
      ...(req.user.role === 'admin' && { unassigned: unassigned.map(({ code, stage, lastCheckIn, nodes }) => ({ code, stage, lastCheckIn: toTime(lastCheckIn), nodes: nodes.map(showFullNode) })) })
    });
  }));

  router.get('/regions/:id', perVisitor, reading(EVERYONE), run(async (req, res) => {
    const region = pick(new Map((await getTree(false)).regions.map(item => [item.id, item])), req.params.id, maySeeAll(req));
    res.json(showRegion(region));
  }));

  router.get('/villages/:id', perVisitor, reading(EVERYONE), run(async (req, res) => {
    const village = pick((await getTree(false)).villages, req.params.id, maySeeAll(req));
    res.json(showVillage(village, req.user.role));
  }));

  // Every site in one list, for the phone page of responders
  router.get('/sites', perVisitor, reading(ALL_SITES), run(async (req, res) => {
    res.json([...(await getTree(false)).sites.values()].map(site =>
      ({ ...listSite(site), village: nameOf(site.village), region: nameOf(site.region), nodes: site.nodes.map(({ node }) => node) })));
  }));

  router.get('/sites/:code', perVisitor, reading(EVERYONE), run(async (req, res) => {
    const { code } = req.params;
    res.json(showSite(pick((await getTree(false)).sites, code, maySeeSite(req, code)), req.user.role));
  }));

  // When the sensors changed the stage of a node, for the log of a site. Level only, so every role may see it.
  router.get('/sites/:code/stages', perVisitor, reading(EVERYONE), run(async (req, res) => {
    const { code } = await findSite(req);
    const changes = await readStageChanges(code);
    if (!changes) throw new Refusal(503, 'Service initializing');
    res.json(changes.map(({ time, node, stage }) => ({ time: toTime(time), node, stage })));
  }));

  // ── Responses. They never change a stage and never close an alert: only the sensors do that ──
  router.get('/sites/:code/responses', perVisitor, reading(EVERYONE), run(async (req, res) => {
    const { code } = await findSite(req);
    res.json((await store.responses(code)).map(showResponse));
  }));

  router.post('/sites/:code/responses', perVisitor, writing([...ALL_SITES, 'landowner']), run(async (req, res) => {
    refuseExample(req, req.params.code);
    const { code } = await findSite(req);
    const { state, note = '' } = readBody(req.body, [
      ['state', item => STATES.includes(item), `Choose one of: ${STATES.join(', ')}`],
      ['note', optional(isNote), `A note is plain text of at most ${MAX_NOTE} characters`]
    ]);
    const { role } = req.user;
    if (role === 'landowner' && !LANDOWNER_STATES.includes(state)) throw forbidden();
    const entry = { site: code, time: new Date().toISOString(), state, note: note.trim(), role, organisation: req.account.organisation, userId: req.account.id };
    await save(() => store.addResponse(entry), 'Your update was not saved. Try again');
    res.status(201).json(showResponse(entry));
  }));

  // ── Node positions ──────────────────────────────────
  const findNode = (structure, { site: code, node: number }) => {
    const site = structure.sites.get(code);
    const node = site && (number === S.CENTRAL ? { node: number, position: site.central || null } : site.nodes.find(item => String(item.node) === number));
    if (!node) throw notFound();
    return { site, node };
  };

  // What an installer can choose from. No stage and no reading.
  router.get('/nodes', perVisitor, reading(['admin', 'installer']), run(async (req, res) => {
    res.json([...(await getStructure()).sites.values()].flatMap(site => site.nodes.map(({ node, place, position }) =>
      ({ id: S.nodeName(site.code, node), site: site.code, siteName: site.name, node, place, hasPosition: Boolean(position) }))));
  }));

  router.get('/nodes/:site/:node/position', perVisitor, reading(['admin']), run(async (req, res) => {
    const { site, node } = findNode(await getStructure(), req.params);
    res.json((await store.positionHistory(site.code, node.node)).map(({ savedAt, lat, lon, height, first, distanceMetres, note, role, organisation, userId }) =>
      ({ time: savedAt, lat, lon, height, first, distanceMetres, ...(note && { note }), role, roleName: ROLE_NAMES.get(role), organisation, userId })));
  }));

  router.post('/nodes/:site/:node/position', perVisitor, writing(['admin', 'installer']), run(async (req, res) => {
    refuseExample(req, req.params.site);
    const { site, node } = findNode(await readStructure(), req.params);
    const { confirm, note = '', ...position } = readBody(req.body, [
      ['lat', S.isLat, 'Latitude must be a number from 5 to 10.5, which covers Sri Lanka'],
      ['lon', S.isLon, 'Longitude must be a number from 79 to 82.5, which covers Sri Lanka'],
      ['height', S.isHeight, 'Height above sea is needed, in metres'],
      ['confirm', optional(item => typeof item === 'boolean'), 'confirm must be true or false'],
      ['note', optional(isNote), `A note is plain text of at most ${MAX_NOTE} characters`]
    ]);
    const previous = await store.position(site.code, node.node);
    const old = previous || node.position; // The file can hold a position as well
    const moved = old && S.distanceMetres(old, position);
    const distanceMetres = old && Math.round(moved);
    if (moved > CONFIRM_ABOVE_METRES && !confirm) {
      throw new Refusal(409, `This is ${distanceMetres} m from the saved position. Press Save position again to confirm the move.`, { needsConfirm: true, distanceMetres });
    }
    const entry = {
      site: site.code, node: node.node, ...position, savedAt: new Date().toISOString(), first: !old, distanceMetres, ...(note.trim() && { note: note.trim() }),
      role: req.user.role, organisation: req.account.organisation, userId: req.account.id
    };
    await save(() => store.savePosition(entry, previous), 'Someone else just saved this position. Check it and try again');
    res.status(201).json({ node: S.nodeName(site.code, node.node), position, first: entry.first, distanceMetres });
  }));

  // ── Structure, for admins ───────────────────────────
  router.get('/admin/structure', perVisitor, reading(['admin']), run(async (req, res) => {
    const { regions } = await getStructure();
    res.json({
      regions: regions.map(({ id, name, mapPosition, villages }) => ({
        id, name, mapPosition, villages: villages.map(village => ({
          ...nameOf(village), sites: village.sites.map(({ code, name: siteName, contact, central, nodes }) => ({
            code, name: siteName, ...(contact && { contact }), ...(central && { central }), nodes: nodes.map(({ node, place, position }) => ({ id: S.nodeName(code, node), node, place, position }))
          }))
        }))
      }))
    });
  }));

  const addedBy = req => ({ addedBy: req.account.id, addedAt: new Date().toISOString() });
  // Adds an item that must not be there yet
  async function add(req, res, { exists, item, store: write, conflict, answer = item }) {
    if (exists) throw new Refusal(409, conflict);
    await save(() => write({ ...item, ...addedBy(req) }), conflict);
    res.status(201).json(answer);
  }

  router.post('/admin/regions', perVisitor, writing(['admin']), run(async (req, res) => {
    const { name, mapPosition } = readBody(req.body, [NAME_RULE, ['mapPosition', optional(S.isMapPosition), 'mapPosition must be [latitude, longitude] in Sri Lanka']]);
    const id = makeId(name);
    const { regions } = await readStructure();
    // Visitors see this position, so it is kept to about 10 km
    const rough = mapPosition ? mapPosition.map(degrees => Math.round(degrees * 10) / 10) : null;
    await add(req, res, { exists: regions.some(region => region.id === id), item: { id, name, mapPosition: rough }, store: store.addRegion, conflict: 'There is already a region with this name' });
  }));

  router.post('/admin/villages', perVisitor, writing(['admin']), run(async (req, res) => {
    const { name, regionId } = readBody(req.body, [NAME_RULE, ['regionId', isText, 'Choose the region of this village']]);
    refuseExample(req, regionId);
    const id = makeId(name);
    const { regions, villages } = await readStructure();
    if (!regions.some(region => region.id === regionId)) throw new Refusal(400, 'Choose a region that exists');
    await add(req, res, { exists: villages.has(id), item: { id, name, regionId }, store: store.addVillage, conflict: 'There is already a village with this name' });
  }));

  router.post('/admin/sites', perVisitor, writing(['admin']), run(async (req, res) => {
    const item = readBody(req.body, [
      NAME_RULE, ['code', S.isCode, 'The site code is 2 to 4 capital letters or digits. It can not be TEST or OLD, or start with X, which is for examples'], ['villageId', isText, 'Choose the village of this site']
    ]);
    refuseExample(req, item.villageId);
    const { villages, sites } = await readStructure();
    if (!villages.has(item.villageId)) throw new Refusal(400, 'Choose a village that exists');
    await add(req, res, { exists: sites.has(item.code), item, store: store.addSite, conflict: 'There is already a site with this code', answer: { ...item, note: SITE_NOTE } });
  }));

  router.post('/admin/nodes', perVisitor, writing(['admin']), run(async (req, res) => {
    const item = readBody(req.body, [
      ['site', isText, 'Choose the site of this node'], ['node', S.isNode, `The node number is from 1 to ${S.MAX_NODE}`],
      ['place', S.isName, 'Give a plain place name of 2 to 60 letters or digits']
    ]);
    refuseExample(req, item.site);
    const site = (await readStructure()).sites.get(item.site);
    if (!site) throw new Refusal(400, 'Choose a site that exists');
    await add(req, res, {
      exists: site.nodes.some(({ node }) => node === item.node), item, store: store.addNode, conflict: 'This site already has a node with this number',
      answer: { id: S.nodeName(item.site, item.node), ...item }
    });
  }));

  // Whom to call about a site. For the project team, the Forest Department and the landowner, never for visitors. null takes it away.
  router.post('/admin/contacts', perVisitor, writing(['admin']), run(async (req, res) => {
    const { site, phone } = readBody(req.body, [
      ['site', isText, 'Choose the site of this contact'], ['phone', item => item === null || S.isPhone(item), 'Give a phone number with its country code, such as +94771234567']
    ]);
    refuseExample(req, site);
    if (!(await readStructure()).sites.has(site)) throw new Refusal(400, 'Choose a site that exists');
    await save(() => store.setContact({ site, phone, ...addedBy(req) }));
    res.status(201).json({ site, phone });
  }));

  // ── Accounts, for admins ────────────────────────────
  const whenOn = (req, res, next) => next(users.enabled ? undefined : notFound());
  const ROLE_RULE = ['role', item => ['none', ...users.roles].includes(item), 'Choose a role'];
  const SITE_RULE = ['site', optional(isText), 'Choose a site'];

  // Refuses access that could not work, before anything is changed
  async function checkAccess({ role, site }) {
    if (role === 'landowner' && !(await readStructure()).sites.has(site)) throw new Refusal(400, 'Choose the site of this landowner');
    if (role !== 'landowner' && site !== undefined) throw new Refusal(400, 'Only a landowner has a site');
    if (!await users.hasGroups({ role, site })) throw new Refusal(409, 'The sign-in group for this is not set up yet. Add the site to site_ids in Terraform first.');
  }
  // Logged first, so that no change can happen without a trace
  const logAccess = (req, user, { role, site = null }) => store.addAccessChange({ time: new Date().toISOString(), user, role, site, changedBy: req.account.id });

  router.get('/admin/users', perVisitor, reading(['admin']), whenOn, run(async (req, res) => {
    const [accounts, signIns] = await Promise.all([users.list(), store.signIns()]);
    const seen = new Map(signIns.map(({ user, time }) => [user, time]));
    res.json(accounts.map(account => ({ ...account, lastSignIn: seen.get(account.id) || null })));
  }));

  router.post('/admin/users', perVisitor, writing(['admin']), whenOn, run(async (req, res) => {
    const { email, name, ...access } = readBody(req.body, [['email', isEmail, 'Give a full email address'], NAME_RULE, ROLE_RULE, SITE_RULE]);
    await checkAccess(access);
    const id = await users.create({ email, name });
    if (!id) throw new Refusal(409, 'There is already an account with this email');
    await logAccess(req, id, access);
    await users.setAccess(id, access);
    res.status(201).json({ id, email, name, role: access.role, site: access.site || null });
  }));

  router.post('/admin/users/:id/access', perVisitor, writing(['admin']), whenOn, run(async (req, res) => {
    const access = readBody(req.body, [ROLE_RULE, SITE_RULE]);
    const account = (await users.list()).find(({ id }) => id === req.params.id);
    if (!account) throw notFound();
    if (!account.confirmed && access.role !== 'none') throw new Refusal(409, 'This person has not confirmed the email address yet');
    await checkAccess(access);
    await logAccess(req, account.id, access);
    await users.setAccess(account.id, access);
    res.status(201).json({ id: account.id, role: access.role, site: access.site || null });
  }));

  // ── Refusals and failures ───────────────────────────
  // Express knows an error handler by its four parameters
  // eslint-disable-next-line no-unused-vars
  router.use((error, req, res, next) => {
    if (error instanceof Refusal) return res.status(error.status).json(error.body);
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request is not valid JSON' });
    console.error('Structure route failed:', error.name, error.message);
    res.status(500).json({ error: 'Something went wrong. Try again soon' });
  });

  return {
    enabled: true,
    publicConfig: { hierarchyEnabled: true, ...(users.enabled && { usersEnabled: true }) },
    handle: router,
    // Rows in the sheet with the code of an example are ignored for everyone, also while examples are off
    isExampleSite: S.isExample,
    // For the older routes: rows of a site code that nobody assigned are for admins only. Rows without a code stay.
    async isKnownRow(getSiteId) {
      const { sites } = await getStructure();
      return row => !getSiteId(row) || sites.has(getSiteId(row));
    },
    // Site code → the name of its region, which is all that a visitor may read
    async publicNames() {
      return new Map([...(await getStructure()).sites].map(([code, { region }]) => [code, region.name]));
    },
    // For the list of accounts. A failure must not keep anyone out.
    async noteSignIn(user) {
      if (!users.enabled) return;
      try {
        await store.markSignIn(user, new Date().toISOString());
      } catch (error) {
        console.error('Could not note a sign-in:', error.name);
      }
    }
  };
}

module.exports = { createHierarchy };
