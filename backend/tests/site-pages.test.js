process.env.NODE_ENV = 'test';
process.env.SHEET_CACHE_MS = '0';

const fs = require('fs');
const path = require('path');
const request = require('supertest');

jest.mock('google-auth-library', () => ({ JWT: jest.fn() }));
jest.mock('google-spreadsheet', () => ({
  GoogleSpreadsheet: jest.fn().mockImplementation(() => ({ sheetsByIndex: [{}, { getRows: jest.fn().mockResolvedValue([]) }, {}, { getRows: jest.fn().mockResolvedValue([]) }] }))
}));
const mockCognitoSend = jest.fn();
jest.mock('@aws-sdk/client-cognito-identity-provider', () => ({
  ...jest.requireActual('@aws-sdk/client-cognito-identity-provider'), CognitoIdentityProviderClient: jest.fn().mockImplementation(() => ({ send: mockCognitoSend }))
}));

const { SETTINGS, ADMIN_POOL, jwks, makeToken } = require('./helpers/cognito');
const { makeTable } = require('./helpers/table');
const { openPage } = require('./helpers/page');
const app = require('../server');
const team = require('../team.json');
const R = require('../../frontend/js/regions.js');
const status = require('../../frontend/js/status.js');

const ON = { HIERARCHY_ENABLED: 'true', STRUCTURE_TABLE: 'test-table' };
const WITH_USERS = { ...ON, USER_ADMIN_ENABLED: 'true', USER_POOL_ID: SETTINGS.USER_POOL_ID };
const table = makeTable();
const TOKENS = {
  admin: makeToken(['admin'], ADMIN_POOL, { sub: 'admin-1' }), primary: makeToken(['primary']), secondary: makeToken(['secondary', 'org-Fire_brigade,_Gomara']),
  landowner: makeToken(['landowner', 'site-KN']), installer: makeToken(['installer'])
};
const HERE = { lat: 7.1235, lon: 80.6543, height: 1100 };
const PHONE = '+94770000000';

let seq = 0;
const row = (siteId, nodeId, minutes, stage = 'NORMAL', more = {}) => ({
  'Site ID': siteId, 'Node ID': String(nodeId), Timestamp: new Date(Date.now() - minutes * 60000).toISOString(), Online: 'Online', 'Stage Name': stage, 'Risk Score': stage === 'CRITICAL' ? '78' : '12',
  'Temp Fused (°C)': '24.5', 'Humidity Fused (%)': '61', 'PM2.5 (µg/m³)': '9', 'SOC (%)': '80', 'Wind (m/s)': '2', 'Wind Gust (m/s)': '4', Seq: String(++seq), ...more
});
const useRows = rows => app.getDoc().sheetsByIndex[1].getRows.mockResolvedValue(rows);
const call = (method, path, token, body) => {
  const sent = request(app)[method](path);
  if (token) sent.set('Authorization', `Bearer ${token}`);
  return body === undefined ? sent : sent.send(body);
};
const get = (path, role) => call('get', path, TOKENS[role]);
const post = (path, role, body) => call('post', path, TOKENS[role], body);
const savePosition = (node, more) => post(`/api/nodes/KN/${node}/position`, 'admin', { ...HERE, ...more });

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  table.start();
  app.setTestMode(true);
  app.setAuthForTest(SETTINGS).cacheKeysForTest(jwks);
  app.setHierarchyForTest(ON);
  useRows([row('KN', 1, 40), row('KN', 2, 30), row('KD', 1, 20), row('KN', 1, 10), row('KN', 2, 5, 'CRITICAL')]);
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  app.setAuthForTest({});
  app.setHierarchyForTest({});
});

// ── Backend ───────────────────────────────────────────
describe('Switched off', () => {
  test.each([['get', '/api/sites/KN/stages'], ['post', '/api/admin/contacts'], ['get', '/api/admin/users'], ['post', '/api/nodes/KN/central/position']])('%s %s does not exist', async (method, path) => {
    app.setHierarchyForTest({});
    expect((await call(method, path, TOKENS.admin)).statusCode).toBe(404);
  });

  test('the names of the team can not be read anywhere', async () => {
    app.setHierarchyForTest({});
    for (const settings of [{}, SETTINGS]) {
      app.setAuthForTest(settings);
      expect((await request(app).get('/api/public/team')).statusCode).toBe(404);
    }
    const folder = path.join(__dirname, '../../frontend');
    const sources = fs.readdirSync(folder, { recursive: true }).filter(name => /\.(html|js|css)$/.test(name)).map(name => fs.readFileSync(path.join(folder, name), 'utf8'));
    expect(sources.length).toBeGreaterThan(5);
    const words = [...team.people.map(({ name }) => name.split(' ').at(-1)), team.award];
    for (const word of words) expect(sources.some(source => source.includes(word))).toBe(false);
  });

  test('visitors read the old site name', async () => {
    app.setHierarchyForTest({});
    const { body } = await request(app).get('/api/public/status');
    expect(body.sites.map(({ name }) => name).sort()).toEqual(['Agni Guard site', 'Knuckles Range']);
  });
});

test('with regions on, visitors read the region of each site and never its own name', async () => {
  const { body } = await request(app).get('/api/public/status');
  const { body: regions } = await request(app).get('/api/public/regions');
  const allowed = regions.map(({ name }) => name);
  expect(body.sites).toHaveLength(2);
  expect(body.sites.every(({ name }) => allowed.includes(name))).toBe(true);
});

describe('When the sensors changed a stage', () => {
  test('newest first, without readings', async () => {
    useRows([
      row('KN', 2, 2000, 'ELEVATED'), row('KN', 2, 1500), row('KN', 1, 50), row('KN', 2, 40, 'ALERT'), row('KD', 1, 30), row('KD', 1, 25, 'CRITICAL'), row('KN', 2, 20, 'ALERT'),
      row('KN', 2, 15, 'NORMAL', { Online: 'Offline' }), row('KN', 2, 5, 'CRITICAL'), row('TEST', 1, 9), row('TEST', 1, 8, 'CRITICAL')
    ]);
    const { body } = await get('/api/sites/KN/stages', 'secondary');
    expect(body).toEqual([{ time: expect.any(String), node: 2, stage: 'CRITICAL' }, { time: expect.any(String), node: 2, stage: 'ALERT' }]);
  });

  test('a landowner only reads the own site, and an installer none', async () => {
    expect((await get('/api/sites/KN/stages', 'landowner')).statusCode).toBe(200);
    expect((await get('/api/sites/KD/stages', 'landowner')).statusCode).toBe(404);
    expect((await get('/api/sites/KN/stages', 'installer')).statusCode).toBe(404);
    expect((await call('get', '/api/sites/KN/stages')).statusCode).toBe(401);
  });

  test('503 while the sheet is not connected', async () => {
    app.setTestMode(false);
    expect((await get('/api/sites/KN/stages', 'admin')).statusCode).toBe(503);
  });
});

describe('The contact of a site', () => {
  const save = (body, role = 'admin') => post('/api/admin/contacts', role, body);

  test('reaches those who may call it, and nobody else', async () => {
    expect((await save({ site: 'KN', phone: PHONE })).body).toEqual({ site: 'KN', phone: PHONE });
    for (const role of ['admin', 'primary', 'landowner']) expect((await get('/api/sites/KN', role)).body.contact).toBe(PHONE);
    expect((await get('/api/sites/KN', 'secondary')).body).not.toHaveProperty('contact');
    expect(JSON.stringify((await get('/api/admin/structure', 'admin')).body)).toContain(PHONE);
    for (const path of ['/api/public/regions', '/api/public/status', '/api/public/config']) expect(JSON.stringify((await request(app).get(path)).body)).not.toContain(PHONE);
  });

  // Every route that answers a GET request, and the answer to a response
  describe('is in no answer', () => {
    const READS = [
      '/health', '/ready', '/api/public/config', '/api/public/status', '/api/public/regions', '/api/public/team', '/api/me', '/api/status', '/api/status?site=KN', '/api/sensor-data', '/api/sensor-data/latest',
      '/api/aggregate', '/api/alerts', '/api/regions', '/api/regions/REGION', '/api/villages/VILLAGE', '/api/sites', '/api/sites/KN', '/api/sites/KN/stages', '/api/sites/KN/responses',
      '/api/nodes', '/api/nodes/KN/1/position', '/api/admin/structure', '/api/admin/users', '/api/examples/regions', '/api/examples/sites/XA'
    ];
    const readAll = async token => {
      const { region, village } = (await get('/api/sites/KN', 'admin')).body;
      const answers = await Promise.all(READS.map(path => call('get', path.replace('REGION', region.id).replace('VILLAGE', village.id), token)));
      answers.push(await call('post', '/api/sites/KN/responses', token, { state: 'Seen' }));
      return answers.filter(({ text, headers }) => JSON.stringify([text, headers]).includes(PHONE.slice(1))).map(({ request: { url } }) => new URL(url).pathname);
    };
    beforeEach(() => save({ site: 'KN', phone: PHONE }));

    test.each([['a visitor', undefined], ['a secondary contact', TOKENS.secondary], ['an installer', TOKENS.installer], ['a landowner of another site', makeToken(['landowner', 'site-KD'])]])('to %s', async (_, token) => {
      expect(await readAll(token)).toEqual([]);
    });

    test('except for those who may call it, which shows that the search works', async () => {
      expect(await readAll(TOKENS.admin)).toEqual(['/api/sites/KN', '/api/admin/structure']);
      expect(await readAll(TOKENS.primary)).toEqual(['/api/sites/KN']);
      expect(await readAll(TOKENS.landowner)).toEqual(['/api/sites/KN']);
    });
  });

  test('can be replaced and taken away', async () => {
    await save({ site: 'KN', phone: PHONE });
    await save({ site: 'KN', phone: '+94770000001' });
    expect((await get('/api/sites/KN', 'admin')).body.contact).toBe('+94770000001');
    expect((await save({ site: 'KN', phone: null })).statusCode).toBe(201);
    expect((await get('/api/sites/KN', 'admin')).body).not.toHaveProperty('contact');
  });

  test.each([[{ site: 'KN', phone: '0770000000' }], [{ site: 'KN' }], [{ site: 'KN', phone: 94770000000 }], [{ site: 'ZZ', phone: PHONE }], [{ phone: PHONE }]])('%j is refused', async body => {
    expect((await save(body)).statusCode).toBe(400);
    expect(table.items.size).toBe(0);
  });

  test.each(['primary', 'secondary', 'landowner', 'installer'])('%s can not change it', async role => {
    expect((await save({ site: 'KN', phone: PHONE }, role)).statusCode).toBe(403);
  });

  test('a contact of a site that no longer exists is ignored', async () => {
    table.items.set('STRUCTURE|CONTACT#ZZ', { pk: 'STRUCTURE', sk: 'CONTACT#ZZ', type: 'CONTACT', site: 'ZZ', phone: PHONE });
    expect((await get('/api/sites/KN', 'admin')).statusCode).toBe(200);
  });
});

describe('The central node and notes', () => {
  test('an installer can save where the central node is', async () => {
    const saved = await post('/api/nodes/KN/central/position', 'installer', HERE);
    expect(saved.body).toMatchObject({ node: 'KN-central', first: true });
    expect((await get('/api/sites/KN', 'primary')).body.central).toEqual({ mapUrl: 'https://www.google.com/maps?q=7.1235,80.6543', position: HERE });
    expect((await get('/api/sites/KN', 'secondary')).body.central).toEqual({ mapUrl: expect.any(String) });
    expect((await get('/api/sites/KN', 'landowner')).body).not.toHaveProperty('central');
    expect(JSON.stringify((await get('/api/admin/structure', 'admin')).body)).toContain('"central":{');
    // Moving it far needs the same second press as any node
    expect((await post('/api/nodes/KN/central/position', 'installer', { ...HERE, lat: 7.2 })).statusCode).toBe(409);
    expect((await post('/api/nodes/ZZ/central/position', 'installer', HERE)).statusCode).toBe(404);
  });

  test('a note is kept with the position', async () => {
    await savePosition(1, { note: ' on a post ' });
    await savePosition(1, { note: '  ' });
    const { body } = await get('/api/nodes/KN/1/position', 'admin');
    expect(body.map(({ note }) => note)).toEqual([undefined, 'on a post']);
    expect((await savePosition(1, { note: 'x'.repeat(201) })).statusCode).toBe(400);
    expect((await savePosition(1, { note: 5 })).statusCode).toBe(400);
  });
});

test('wind is on the site cards only for those who see readings', async () => {
  useRows([row('KN', 1, 10), row('KN', 2, 5, 'NORMAL', { 'Wind (m/s)': '3' })]);
  const windOf = async role => (await get('/api/villages/gomara', role)).body.sites.map(({ code, wind }) => [code, wind]);
  const sites = new Map(await windOf('primary'));
  expect(sites.get('KN')).toMatchObject({ windMs: 3 });
  useRows([row('KN', 1, 5, 'NORMAL', { 'Wind (m/s)': '5' }), row('KN', 2, 10)]);
  expect(new Map(await windOf('admin')).get('KN')).toMatchObject({ windMs: 5 });
  const silent = [...sites].filter(([code]) => code !== 'KN');
  expect(silent.every(([, wind]) => wind.windMs === null)).toBe(true);
  expect((await windOf('secondary')).every(([, wind]) => wind === undefined)).toBe(true);
});

// ── Words ─────────────────────────────────────────────
describe('Words', () => {
  test('wind and accuracy', () => {
    expect(R.describeWind({ windMs: 2, windGustMs: 4.25 })).toBe('2.0 m/s, gust 4.3 m/s');
    expect(R.describeWind({ windMs: 2, windGustMs: null })).toBe('2.0 m/s');
    expect([undefined, { windMs: null }].map(R.describeWind)).toEqual(['', '']);
    expect(R.describeAccuracy(6.2)).toBe('±6 m, good');
    expect(R.describeAccuracy(25)).toMatch(/too rough/);
  });

  test('what to check only shows for a site that never sent anything', () => {
    const site = { stage: 'WAITING', counts: { nodesReporting: 0 }, lastCheckIn: null };
    expect(R.listChecks(site).map(([name]) => name)).toEqual(['Power', 'Site Wi-Fi', 'Radio']);
    expect(R.listChecks({ ...site, lastCheckIn: 'x' })).toEqual([]);
    expect(R.listChecks({ ...site, stage: 'NO SIGNAL' })).toEqual([]);
  });

  test('pins keep the shape of the site, with north at the top', () => {
    const at = (name, lat, lon) => ({ name, position: { lat, lon } });
    const pins = R.layoutPins([at('south-west', 7, 80), at('north-east', 7.001, 80.001), { name: 'unknown', position: null }]);
    expect(pins).toHaveLength(2);
    expect(pins[0].left).toBeLessThan(pins[1].left);
    expect(pins[0].top).toBeGreaterThan(pins[1].top);
    expect(pins.every(({ left, top }) => left > 0 && left < 1 && top > 0 && top < 1)).toBe(true);
    expect(R.layoutPins([at('one', 7, 80)])).toMatchObject([{ left: 0.5, top: 0.5 }]);
    expect(R.layoutPins([])).toEqual([]);
  });

  test('another site is outside for a landowner only', () => {
    expect(R.isOutside('site/KD', { role: 'landowner', site: 'KN' })).toBe(true);
    for (const hash of ['site/KN', 'site/KN/update', 'site/', 'site', '', 'updates']) expect(R.isOutside(hash, { role: 'landowner', site: 'KN' })).toBe(false);
    expect(R.isOutside('site/KD', { role: 'primary', site: null })).toBe(false);
  });

  test('which node rose first', () => {
    const now = Date.now();
    const at = (nodeId, minutes, stageName) => ({ siteId: 'KN', nodeId, timestamp: new Date(now - minutes * 60000).toISOString(), online: true, stageName, riskScore: stageName === 'NORMAL' ? 5 : 60, seq: ++seq });
    const trend = list => {
      const rows = status.prepare(list);
      return status.describeTrend(status.buildNodes(rows, now), rows, now);
    };
    expect(trend([at(1, 60, 'NORMAL'), at(2, 50, 'NORMAL'), at(2, 30, 'ALERT'), at(1, 20, 'ELEVATED'), at(2, 10, 'CRITICAL')])).toBe('Node 2 rose first. Node 1 started to rise after it.');
    expect(trend([at(1, 60, 'NORMAL'), at(1, 10, 'NORMAL'), at(2, 10, 'ALERT')])).toBe('Only Node 2 has risen.');
    expect(trend([at(1, 10, 'NORMAL'), at(2, 10, 'NORMAL')])).toBe('');
  });
});

// ── Pages ─────────────────────────────────────────────
describe('Pages', () => {
  let page = null;
  const open = (role, hash, options) => {
    page = openPage(app, { token: TOKENS[role], hash, ...options });
    return page;
  };
  const shows = text => page.until(() => page.text().includes(text));
  const choose = (select, value) => page.fill(select, value);
  const control = label => page.all('input, select').find(node => node.getAttribute('aria-label').startsWith(label));
  const formOf = heading => page.all('form').find(form => form.querySelector('h3').textContent === heading);
  const menu = () => page.all('.nav nav a').map(link => link.textContent.trim());
  afterEach(() => {
    expect(page.errors).toEqual([]);
    page.close();
  });

  test('with everything off, nothing new is on the page', async () => {
    app.setAuthForTest({});
    app.setHierarchyForTest({});
    open(null, 'live');
    await shows('Every node');
    expect(menu().map(text => text.replace(/ \d+$/, ''))).toEqual(['Live', 'History', 'Alerts', 'About the project']);
    for (const id of ['siteSwitchLive', 'trend', 'whereSection', 'teamSection', 'callContact', 'account', 'page-sign-in', 'page-request']) expect(page.$(`#${id}`).hidden).toBe(true);
    expect(page.all('.nodes th[scope=col]').map(({ textContent }) => textContent)).toEqual(['Node', 'Smoke (PM2.5)', 'Temperature', 'Humidity', 'Battery', 'Checked in']);
    expect(page.sent.map(({ url }) => url.split('?')[0])).toEqual(['/api/public/config', '/api/sensor-data']);
  });

  test('the sign-in page leads to Cognito, for both pools', async () => {
    open(null, 'sign-in');
    await page.headline('Sign in');
    expect(page.text()).toContain('Accounts are not self-service');
    expect(page.all('#page-sign-in button').map(({ textContent }) => textContent)).toEqual(['Sign in', 'Admin sign-in']);
    expect(page.$('#page-sign-in input')).toBeNull(); // No password is ever typed here
  });

  test('the header and the public page open the sign-in page', async () => {
    open(null, '');
    (await page.until(() => page.button('Officials and landowners sign in'))).click();
    await page.headline('Sign in');
    page.go('about');
    await page.headline('About the project');
    await shows(`${team.people[0].name}${team.people[0].part}`);
    expect(page.text('#teamSection')).toContain(team.award);
    page.button('Sign in').click();
    await page.headline('Sign in');
  });

  test('the page works without the names of the team', async () => {
    open(null, 'about');
    const ask = page.window.fetch;
    page.window.fetch = (url, options) => (url.endsWith('/team') ? Promise.resolve({ ok: false, status: 500 }) : ask(url, options));
    page.window.console.error = jest.fn();
    await page.until(() => page.window.console.error.mock.calls.some(([text]) => text.startsWith('Could not load the names')));
    await page.headline('About the project');
    expect(page.$('#teamSection').hidden).toBe(true);
  });

  test('a landowner who opens another site is told so, in the same words for one that does not exist', async () => {
    open('landowner', 'site/KD');
    await page.headline('You can’t see this site');
    const words = page.text('main');
    const name = (await get('/api/sites/KN', 'landowner')).body.name;
    expect(words).toContain(`Your account can only see ${name}.`);
    page.go('site/ZZ');
    await page.until(() => page.text('main') === words);
    expect(page.sent.some(({ url }) => /\/(KD|ZZ)/.test(url))).toBe(false);
    page.button(`Back to ${name}`).click();
    await shows('Tell the responders');
  });

  test('a landowner sees the contact and that help was told', async () => {
    await post('/api/admin/contacts', 'admin', { site: 'KN', phone: PHONE });
    await post('/api/sites/KN/responses', 'secondary', { state: 'On the way' });
    open('landowner', '', { phone: true });
    await shows('Help has been told. Fire brigade, Gomara: on the way');
    expect(page.button('Call the site contact').getAttribute('href')).toBe(`tel:${PHONE}`);
    expect(page.all('a[href*="google.com/maps"]')).toHaveLength(0);
  });

  test('a responder sees the stage changes among the updates', async () => {
    open('secondary', 'site/KN/sent', { phone: true });
    await shows('Stage changed to Critical, System. Location 2. Sensor reading, not a person.');
    expect(page.$('#callContact').hidden).toBe(true);
  });

  test('a site without any reading lists what to check', async () => {
    await post('/api/admin/contacts', 'admin', { site: 'KN', phone: PHONE });
    useRows([]);
    open('primary', 'site/KN');
    await page.headline('Waiting for the first reading');
    expect(page.text('main')).toContain('The central node has power.');
    expect(page.button('Call the site contact')).toBeDefined();
  });

  test.each([['site/KN', 'has reported for'], ['live', 'The last reading came from']])('a silent site has the call button on #%s', async (hash, words) => {
    await post('/api/admin/contacts', 'admin', { site: 'KN', phone: PHONE });
    useRows([row('KN', 1, 300), row('KN', 2, 290)]);
    open('primary', hash);
    await shows(words);
    await page.until(() => page.button('Call the site contact'));
    expect(page.button('Call the site contact').getAttribute('href')).toBe(`tel:${PHONE}`);
  });

  test('a quiet site has no call button', async () => {
    await post('/api/admin/contacts', 'admin', { site: 'KN', phone: PHONE });
    useRows([row('KN', 1, 5), row('KN', 2, 5)]);
    open('primary', 'site/KN');
    await page.headline('All quiet at the site');
    expect(page.$('#callContact').hidden).toBe(true);
  });

  test('the node map', async () => {
    await savePosition(1);
    await savePosition(2, { lat: 7.124 });
    await savePosition('central', { lon: 80.655 });
    open('primary', 'map/KN');
    await page.headline('Where the nodes are');
    expect(menu()).toContain('Node map');
    expect(page.all('.pin').map(({ textContent }) => textContent)).toEqual(['KN-01', 'KN-02', 'Central node']);
    expect(page.text('.place-list')).toContain('Receiving');
    expect(page.all('.place-list a')[0].getAttribute('href')).toBe('https://www.google.com/maps?q=7.1235,80.6543');
    choose(page.$('#page-places select'), 'KD');
    await shows('Nodes at ');
    await page.until(() => page.window.location.hash === '#map/KD' && page.text('.place-list').includes('KD-01'));
    expect(page.all('.pin')).toHaveLength(0);
  });

  test('a responder gets the links without coordinates', async () => {
    await savePosition(1);
    open('secondary', 'map/KN');
    await page.headline('Where the nodes are');
    expect(page.all('.place-list a')).toHaveLength(1);
    expect(page.text('main')).not.toContain('7.1235');
  });

  test('the Live page for one site, one node and every site', async () => {
    await post('/api/admin/contacts', 'admin', { site: 'KN', phone: PHONE });
    await savePosition(2);
    open('admin', 'live');
    await shows('Every node');
    expect(page.all('.nodes th[scope=col]').map(({ textContent }) => textContent)).toEqual(['Node', 'Stage', 'Fire risk', 'Smoke (PM2.5)', 'Temperature', 'Humidity', 'Battery', 'Checked in']);
    expect(page.text('#trend')).toMatch(/^Only Node 2/);
    expect(page.button('Call the site contact').getAttribute('href')).toBe(`tel:${PHONE}`);

    const count = page.$('.nav .count').textContent;
    const sites = () => page.all('#siteSwitchLive button');
    expect(sites()).toHaveLength(3);
    sites().find(({ dataset }) => dataset.key === 'KD').click();
    await page.until(() => /^At another site:/.test(page.text('#notice')));
    expect(page.$('#callContact').hidden).toBe(true);
    expect(page.$('.nav .count').textContent).toBe(count); // Still counts the other site

    sites().find(({ dataset }) => dataset.key === 'KN').click();
    await page.until(() => page.all('#nodeSwitch button').length === 3);
    expect(page.$('#notice').hidden).toBe(true);
    page.all('#nodeSwitch button')[2].click();
    await shows('Where this node is');
    expect(page.text('#where')).toContain('7.1235, 80.6543');
    expect(page.$('#whereMap').href).toBe('https://www.google.com/maps?q=7.1235,80.6543');
    page.all('#nodeSwitch button')[1].click();
    await page.until(() => page.$('#whereSection').hidden); // Node 1 has no position
  });

  test('History points at the highest value, and keeps the chosen site', async () => {
    open('primary', 'history');
    await page.until(() => page.$('.peak-label'));
    expect(page.$('.peak-label').textContent).toMatch(/^Node 2.* reached 78$/);
    page.all('#siteSwitchHistory button').find(({ dataset }) => dataset.key === 'KD').click();
    await page.until(() => /reached 12$/.test(page.$('.peak-label').textContent));
    page.go('alerts');
    await page.until(() => page.$('#siteSwitchAlerts button[aria-pressed="true"]')?.dataset.key === 'KD');
  });

  test('the page still works when the details of a site can not be read', async () => {
    open('primary', 'live');
    const { fetch } = page.window;
    page.window.fetch = (url, options) => (/\/api\/sites\/K/.test(url) ? Promise.resolve({ ok: false, status: 500 }) : fetch(url, options));
    await shows('Every node');
    expect(page.$('#callContact').hidden).toBe(true);
  });

  test('an installer records a position with the phone', async () => {
    const coords = { latitude: 7.1235, longitude: 80.6543, altitude: 1100, accuracy: 6 };
    open('installer', '', { phone: true, geolocation: { getCurrentPosition: done => done({ coords }) } });
    await shows('Record a node position');
    choose(control('Site'), 'KN');
    choose(control('Node'), '2');
    expect(page.button('Save position for KN-02')).toBeDefined();
    page.button('Use this device’s location').click();
    expect(page.text('#page-places')).toContain('GPS accuracy: ±6 m, good');
    control('Notes').value = 'on a post';
    page.submit(formOf('Record a node position'));
    await shows('Position of KN-02 saved.');
    choose(control('Node'), 'central');
    page.button('Use this device’s location').click();
    page.submit(formOf('Record a node position'));
    await shows('Position of KN-central saved.');
    expect((await get('/api/nodes/KN/2/position', 'admin')).body[0]).toMatchObject({ ...HERE, note: 'on a post' });
  });

  test('an admin saves a contact on the structure page', async () => {
    open('admin', 'structure');
    await shows('Site contact');
    choose(control('Site of this contact'), 'KN');
    control('Phone number').value = '12';
    page.submit(formOf('Site contact'));
    await shows('Give a phone number');
    control('Phone number').value = '077 000 0000';
    page.submit(formOf('Site contact'));
    await shows(`The contact of KN is now ${PHONE}`);
    page.submit(formOf('Site contact')); // Empty again after saving
    await shows('KN has no contact now.');
  });

  test('an admin approves a request', async () => {
    const calls = [];
    mockCognitoSend.mockImplementation(async ({ constructor: { name }, input }) => {
      calls.push([name, input.GroupName]);
      return {
        ListUsersCommand: { Users: [{ Username: 'u-1', UserStatus: 'CONFIRMED', Attributes: [['name', 'New <b>Person</b>'], ['email', 'new@example.com'], ['custom:requested_role', 'Police']].map(([Name, Value]) => ({ Name, Value })) }] },
        ListGroupsCommand: { Groups: [{ GroupName: 'secondary' }] }, AdminCreateUserCommand: { User: { Username: 'u-2' } }
      }[name] || {};
    });
    app.setHierarchyForTest(WITH_USERS);
    open('admin', 'users');
    await shows('1 account, 1 waiting for a decision');
    expect(menu()).toContain('Users and access');
    expect(page.$('#page-places b')).toBeNull(); // A name is text, never markup
    page.button('Edit').click();
    expect(control('Role').value).toBe('none'); // The request fills in nothing
    expect(page.text('#page-places')).toContain('the usual role is Secondary');
    choose(control('Role'), 'secondary');
    page.submit(formOf('Change access'));
    await shows('Call their office or station first');
    expect(calls.some(([name]) => name.startsWith('Admin'))).toBe(false);
    page.$('#page-places input[type=checkbox]').checked = true;
    page.submit(formOf('Change access'));
    await shows('Access saved for New <b>Person</b>.');
    expect(calls).toContainEqual(['AdminAddUserToGroupCommand', 'secondary']);

    const add = formOf('Add user');
    const [name, email] = add.querySelectorAll('input');
    name.value = 'Added Person';
    email.value = 'added@example.com';
    choose(add.querySelector('select'), 'secondary');
    page.submit(add);
    await shows('Added Person was added as Secondary.');
  });

  test('without the switch there is no page for accounts', async () => {
    open('admin', 'users');
    await page.headline('This page does not exist');
    expect(menu()).not.toContain('Users and access');
  });
});
