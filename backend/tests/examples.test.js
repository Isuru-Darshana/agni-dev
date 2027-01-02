process.env.NODE_ENV = 'test';
process.env.SHEET_CACHE_MS = '0';

const request = require('supertest');

jest.mock('google-auth-library', () => ({ JWT: jest.fn() }));
jest.mock('google-spreadsheet', () => ({
  GoogleSpreadsheet: jest.fn().mockImplementation(() => ({
    loadInfo: jest.fn().mockResolvedValue(true),
    sheetsByIndex: [{}, { getRows: jest.fn().mockResolvedValue([]) }, {}, { getRows: jest.fn().mockResolvedValue([]) }]
  }))
}));

const { SETTINGS, ADMIN_POOL, jwks, makeToken } = require('./helpers/cognito');
const { makeTable } = require('./helpers/table');
const app = require('../server');
const S = require('../structure');
const { createExamples } = require('../examples');
const { createHierarchy } = require('../hierarchy');
const file = require('../example-sites.json');
const real = require('../structure.json');
const R = require('../../frontend/js/regions.js');

const HIERARCHY = { HIERARCHY_ENABLED: 'true', STRUCTURE_TABLE: 'test-table' };
const ON = { ...HIERARCHY, EXAMPLE_SITES_ENABLED: 'true' };
const table = makeTable();
const TOKENS = {
  admin: makeToken(['admin'], ADMIN_POOL),
  primary: makeToken(['primary']),
  secondary: makeToken(['secondary']),
  landowner: makeToken(['landowner', 'site-KN']),
  exampleOwner: makeToken(['landowner', 'site-XA1']), // A site group that should not exist
  installer: makeToken(['installer'])
};
const VIEWERS = ['admin', 'primary'];
const OTHERS = ['secondary', 'landowner', 'exampleOwner', 'installer'];

const row = (siteId, stage = 'NORMAL') => ({
  'Site ID': siteId, 'Node ID': '1', Timestamp: new Date(Date.now() - 5 * 60000).toISOString(), Online: 'Online', 'Stage Name': stage, 'Risk Score': '12',
  'Temp Fused (°C)': '24.5', 'Humidity Fused (%)': '61', 'PM2.5 (µg/m³)': '9', Seq: '1'
});
const REAL_ROWS = [row('KN'), { ...row('KN'), 'Node ID': '2' }, row('KD')];
const useRows = (rows, alerts = []) => {
  app.setTestMode(true);
  app.getDoc().sheetsByIndex[1].getRows.mockResolvedValue(rows);
  app.getDoc().sheetsByIndex[3].getRows.mockResolvedValue(alerts);
};
const send = (method, path, token, body) => {
  const sent = request(app)[method](path);
  if (token) sent.set('Authorization', `Bearer ${token}`);
  return body ? sent.send(body) : sent;
};
const get = (path, token) => send('get', path, token);
const post = (path, token, body) => send('post', path, token, body);

const EXAMPLE_ROUTES = ['/api/examples/regions', '/api/examples/regions/example-north', '/api/examples/villages/example-north-village', '/api/examples/sites/XA1'];
const REAL_ROUTES = ['/api/public/regions', '/api/public/status', '/api/public/config', '/api/regions', '/api/regions/knuckles-range', '/api/villages/gomara', '/api/sites', '/api/sites/KN',
  '/api/sites/KN/responses', '/api/nodes', '/api/nodes/KN/1/position', '/api/admin/structure', '/api/sensor-data', '/api/sensor-data?view=dashboard', '/api/sensor-data/latest', '/api/aggregate', '/api/alerts', '/api/status', '/api/me'];
const HIDDEN_ROUTES = ['/api/regions/example-north', '/api/villages/example-north-village', '/api/sites/XA1', '/api/sites/XA1/responses', '/api/nodes/XA1/1/position'];
const POSITION = { lat: 7.1, lon: 80.6, height: 100 };
const TRACE = /example(?!\.com)|"X[A-Z0-9]{1,3}[-"]/i;
// An account only reads its own group name there, so exampleOwner sees the XA1 that the test gave it
const isOwnGroup = (path, token) => path === '/api/me' && token === TOKENS.exampleOwner;
const settle = text => text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T');

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  table.start();
  app.setAuthForTest(SETTINGS).cacheKeysForTest(jwks);
  app.setHierarchyForTest(ON);
  useRows(REAL_ROWS);
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  app.setAuthForTest({});
  app.setHierarchyForTest({});
});

describe('EXAMPLE_SITES_ENABLED', () => {
  test.each([[undefined], [''], ['false'], ['FALSE']])('%p is off', value => {
    expect(createExamples({ EXAMPLE_SITES_ENABLED: value }).enabled).toBe(false);
  });

  test('anything but true or false stops the server', () => {
    expect(() => createHierarchy({ ...ON, EXAMPLE_SITES_ENABLED: 'yes' }, {})).toThrow('EXAMPLE_SITES_ENABLED must be true or false');
  });

  test('a broken example file stops the server only while it is on', () => {
    expect(() => createExamples({ EXAMPLE_SITES_ENABLED: 'true' }, { regions: [{}] })).toThrow(/example-sites\.json/);
    expect(createExamples({}, { regions: [{}] }).enabled).toBe(false);
  });

  test.each([['this switch off', HIERARCHY], ['regions off', { EXAMPLE_SITES_ENABLED: 'true' }]])('with %s nothing example appears anywhere', async (_, env) => {
    app.setHierarchyForTest(env);
    for (const token of [undefined, ...Object.values(TOKENS)]) {
      for (const path of EXAMPLE_ROUTES) expect([401, 404]).toContain((await get(path, token)).statusCode);
      for (const path of [...REAL_ROUTES, ...HIDDEN_ROUTES].filter(item => !isOwnGroup(item, token))) expect((await get(path, token)).text).not.toMatch(TRACE);
    }
    const res = await post('/api/sites/XA1/responses', TOKENS.admin, { state: 'Seen' });
    expect(res.statusCode).toBe(404);
    expect(res.text).not.toMatch(TRACE);
  });

  test('with sign-in off the example routes stay closed', async () => {
    app.setAuthForTest({});
    for (const path of EXAMPLE_ROUTES) expect((await get(path)).statusCode).toBe(401);
  });
});

describe('Codes that start with X', () => {
  const withSite = code => ({ regions: [{ id: 'a', name: 'Hills', mapPosition: null, villages: [{ id: 'b', name: 'Village', sites: [{ code, name: 'Place', nodes: [] }] }] }] });

  test('a real site with one stops the server', () => {
    expect(() => createHierarchy(HIERARCHY, { structure: withSite('XK') })).toThrow(/structure\.json.*X/);
    expect(() => S.validate(withSite('KX'))).not.toThrow();
  });

  test('a real region or village can not use an example id', () => {
    const data = withSite('KN');
    data.regions[0].id = 'example-hills';
    expect(() => S.validate(data)).toThrow(/example-/);
  });

  test('an example site without one stops the server', () => {
    const data = withSite('KN');
    data.regions[0].id = 'example-a';
    data.regions[0].villages[0].id = 'example-b';
    expect(() => S.validate(data, { example: true })).toThrow(/start with X/);
    expect(() => S.validate(withSite('XA'), { example: true })).toThrow(/example-/);
  });

  test('an admin can not add a real site or a real name that looks like an example', async () => {
    const site = await post('/api/admin/sites', TOKENS.admin, { name: 'Place', code: 'XZ', villageId: 'gomara' });
    expect([site.statusCode, site.body.error]).toEqual([400, expect.stringMatching(/start with X/)]);
    expect((await post('/api/admin/regions', TOKENS.admin, { name: 'Example hills' })).statusCode).toBe(400);
    expect(table.items.size).toBe(0);
  });

  test('one that is already in the table is ignored', () => {
    const structure = S.merge(real, [
      { type: 'SITE', code: 'XZ', name: 'Place', villageId: 'gomara' }, { type: 'NODE', site: 'XZ', node: 1, place: 'Gate' }, { type: 'REGION', id: 'example-z', name: 'Z' }
    ]);
    expect([...structure.sites.keys()]).toEqual(['KN', 'KD']);
    expect(structure.regions).toHaveLength(2);
  });

  test.each([['on', ON], ['off', HIERARCHY]])('sheet rows with one are ignored, also for admins, with examples %s', async (_, env) => {
    app.setHierarchyForTest(env);
    const alert = { 'Site ID': 'XA1', 'Node ID': '1', Timestamp: new Date().toISOString(), Stage: 'CRITICAL' };
    const before = await Promise.all(REAL_ROUTES.map(path => get(path, TOKENS.admin)));
    useRows([...REAL_ROWS, row('XA1', 'CRITICAL'), row('XQ', 'CRITICAL')], [alert]);
    const after = await Promise.all(REAL_ROUTES.map(path => get(path, TOKENS.admin)));
    expect(after.map(res => settle(res.text))).toEqual(before.map(res => settle(res.text)));
  });
});

describe('The example file', () => {
  test('is valid, and covers quiet, possible fire, no signal and waiting', async () => {
    expect(() => S.validate(file, { example: true })).not.toThrow();
    const stages = (await get('/api/examples/regions', TOKENS.admin)).body.flatMap(region => region.stage);
    expect(stages).toEqual(expect.arrayContaining(['NORMAL', 'CRITICAL', 'NO SIGNAL', 'WAITING']));
  });

  test('shares no id, code or name with a real place', () => {
    const namesOf = data => data.regions.flatMap(region => [region.id, region.name, ...region.villages.flatMap(village =>
      [village.id, village.name, ...village.sites.flatMap(site => [site.code, site.name])])]);
    expect(namesOf(file).filter(name => namesOf(real).includes(name))).toEqual([]);
  });

  test.each([
    ['a stage that does not exist', { stage: 'FIRE' }], ['no time', { minutesAgo: null }], ['a time in the future', { minutesAgo: -1 }], ['text for a number', { pm25: '9' }]
  ])('a reading with %s stops the server', (_, change) => {
    const data = JSON.parse(JSON.stringify(file));
    Object.assign(data.regions[0].villages[0].sites[0].nodes[0].reading, change);
    expect(() => createExamples({ EXAMPLE_SITES_ENABLED: 'true' }, data)).toThrow(/reading/);
  });
});

test('a node without a reading, or null, stops the server', () => {
  const data = JSON.parse(JSON.stringify(file));
  delete data.regions[0].villages[0].sites[0].nodes[0].reading;
  expect(() => createExamples({ EXAMPLE_SITES_ENABLED: 'true' }, data)).toThrow(/reading/);
});

describe('Who sees example places', () => {
  test.each(VIEWERS)('%s sees them, each one marked', async role => {
    for (const path of EXAMPLE_ROUTES) {
      const { statusCode, body } = await get(path, TOKENS[role]);
      expect(statusCode).toBe(200);
      const check = value => {
        if (!value || typeof value !== 'object') return;
        if (['id', 'code', 'node'].some(key => key in value)) expect(value.example).toBe(true);
        Object.values(value).forEach(check);
      };
      check(body);
    }
    expect((await get('/api/examples/sites/XA1', TOKENS[role])).body).toMatchObject({ example: true, level: 'full', nodes: [{ example: true }, { example: true }] });
  });

  test.each(OTHERS)('%s gets the answer of a place that does not exist', async role => {
    for (const path of EXAMPLE_ROUTES) {
      const res = await get(path, TOKENS[role]);
      expect([res.statusCode, res.body]).toEqual([404, { error: 'Not found' }]);
    }
  });

  test('visitors get 401', async () => {
    for (const path of EXAMPLE_ROUTES) expect((await get(path)).statusCode).toBe(401);
  });

  test('unknown example ids, and real ids, are not found there', async () => {
    for (const path of ['regions/example-nowhere', 'regions/knuckles-range', 'villages/gomara', 'sites/KN', 'sites/XQQ']) {
      expect((await get(`/api/examples/${path}`, TOKENS.admin)).statusCode).toBe(404);
    }
  });
});

describe('No effect on real places', () => {
  test.each([['a visitor', undefined], ...Object.entries(TOKENS)])('%s gets the same from every real route with examples on and off', async (_, token) => {
    const read = async env => {
      app.setHierarchyForTest(env);
      const answers = [];
      for (const path of [...REAL_ROUTES, ...HIDDEN_ROUTES]) {
        const res = await get(path, token);
        answers.push([path, res.statusCode, settle(res.text)]);
      }
      return answers;
    };
    const on = await read(ON);
    expect(on).toEqual(await read(HIERARCHY));
    on.filter(([path]) => !isOwnGroup(path, token)).forEach(([, , text]) => expect(text).not.toMatch(TRACE));
  });

  test('real regions stay quiet while an example burns', async () => {
    const { body } = await get('/api/regions', TOKENS.admin);
    expect(body.regions.map(region => region.stage)).toEqual(['NORMAL', 'NORMAL']);
    expect(body.unassigned).toEqual([]);
  });

  test('reading them touches neither the sheet nor the table', async () => {
    app.getDoc().sheetsByIndex[1].getRows.mockClear();
    for (const path of EXAMPLE_ROUTES) await get(path, TOKENS.admin);
    expect(app.getDoc().sheetsByIndex[1].getRows).not.toHaveBeenCalled();
    expect(table.mock.calls()).toHaveLength(0);
  });
});

describe('Nothing can be posted to an example', () => {
  const WRITES = [
    ['/api/sites/XA1/responses', { state: 'Seen' }, VIEWERS], ['/api/nodes/XA1/1/position', POSITION, ['admin']],
    ['/api/admin/villages', { name: 'Place', regionId: 'example-north' }, ['admin']], ['/api/admin/sites', { name: 'Place', code: 'AB', villageId: 'example-north-village' }, ['admin']],
    ['/api/admin/nodes', { site: 'XA1', node: 3, place: 'Gate' }, ['admin']]
  ];

  test.each(WRITES)('%s says example only', async (path, body, roles) => {
    for (const role of roles) {
      const res = await post(path, TOKENS[role], body);
      expect([res.statusCode, res.body]).toEqual([403, { error: 'Example only. This place is made up, so nothing can be saved for it.', exampleOnly: true }]);
    }
    expect(table.mock.calls()).toHaveLength(0);
  });

  test('roles that do not see examples get not found', async () => {
    for (const role of ['secondary', 'landowner', 'exampleOwner']) expect((await post('/api/sites/XA1/responses', TOKENS[role], { state: 'Seen' })).statusCode).toBe(404);
    expect((await post('/api/nodes/XA1/1/position', TOKENS.installer, POSITION)).statusCode).toBe(404);
    expect([...table.items.values()]).toEqual([]);
  });
});

describe('Dashboard rules', () => {
  test('knows an example by its address', () => {
    expect(['XA1', 'example-north', 'KX', 'knuckles-range', ''].map(R.isExample)).toEqual([true, true, false, false, false]);
  });

  test('example addresses open only while they are shown, and never an update page', () => {
    const find = (hash, examples, role = 'admin') => R.findPage(hash, { role, site: 'KN', full: true, examples });
    expect(find('region/example-north', true)).toEqual({ name: 'region', id: 'example-north' });
    expect(find('region/example-north', false)).toEqual({ name: 'regions' });
    expect(find('site/XA1/update', true)).toEqual({ name: 'site', id: 'XA1' });
    expect(find('site/XA1', false)).toEqual({ name: 'regions' });
    expect(find('site/KN', false)).toEqual({ name: 'site', id: 'KN' });
  });

  test('a heading about an example says so', () => {
    expect(R.markHeading({ headline: 'Possible fire near Node 1', detail: 'Send someone.', urgent: true }, true)).toMatchObject({ headline: 'Example: Possible fire near Node 1', urgent: false });
    expect(R.markHeading({ headline: 'All quiet' }, false)).toEqual({ headline: 'All quiet' });
  });

  test('a dot near the east coast has its name on the west side', () => {
    expect(R.layoutMap([{ id: 'e', mapPosition: [8.3, 81.2] }]).dots[0].side).toBe('left');
  });
});
