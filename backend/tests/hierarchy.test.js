process.env.NODE_ENV = 'test';
process.env.SHEET_CACHE_MS = '0'; // Each test mocks its own sheet rows

const request = require('supertest');

jest.mock('google-auth-library', () => ({ JWT: jest.fn() }));
jest.mock('google-spreadsheet', () => ({
  GoogleSpreadsheet: jest.fn().mockImplementation(() => ({
    loadInfo: jest.fn().mockResolvedValue(true),
    sheetsByIndex: [{}, { getRows: jest.fn().mockResolvedValue([]) }, {}, { getRows: jest.fn().mockResolvedValue([]) }]
  }))
}));

const { QueryCommand, PutCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const { SETTINGS, ADMIN_POOL, jwks, makeToken } = require('./helpers/cognito');
const { makeTable } = require('./helpers/table');
const app = require('../server');
const { createHierarchy } = require('../hierarchy');

const ON = { HIERARCHY_ENABLED: 'true', STRUCTURE_TABLE: 'test-table' };
const table = makeTable();
const TOKENS = {
  admin: makeToken(['admin'], ADMIN_POOL, { sub: 'admin-1' }),
  primary: makeToken(['primary'], undefined, { sub: 'primary-1' }),
  secondary: makeToken(['secondary', 'org-Fire_brigade,_Gomara'], undefined, { sub: 'secondary-1' }),
  landowner: makeToken(['landowner', 'site-KN'], undefined, { sub: 'owner-1' }),
  installer: makeToken(['installer'], undefined, { sub: 'installer-1' })
};
const ROLES = Object.keys(TOKENS);

// ── Sheet rows ────────────────────────────────────────
const minutesAgo = minutes => new Date(Date.now() - minutes * 60000).toISOString();
let seq = 0;
const row = (siteId, nodeId, minutes, stage = 'NORMAL', more = {}) => ({
  'Site ID': siteId, 'Node ID': String(nodeId), Timestamp: minutesAgo(minutes), Online: 'Online', 'Stage Name': stage, 'Risk Score': '12',
  'Temp Fused (°C)': '24.5', 'Humidity Fused (%)': '61', 'PM2.5 (µg/m³)': '9', 'SOC (%)': '80', 'Wind (m/s)': '2', Seq: String(++seq), ...more
});
const useRows = rows => {
  app.setTestMode(true);
  app.getDoc().sheetsByIndex[1].getRows.mockResolvedValue(rows);
};
const call = (method, path, token, body) => {
  const sent = request(app)[method](path);
  if (token) sent.set('Authorization', `Bearer ${token}`);
  return body === undefined ? sent : sent.send(body);
};
const get = (path, token) => call('get', path, token);
const post = (path, token, body) => call('post', path, token, body);

const HERE = { lat: 7.1235, lon: 80.6543, height: 1100 };
const READ_ROUTES = ['/api/regions', '/api/sites', '/api/regions/knuckles-range', '/api/villages/gomara', '/api/sites/KN', '/api/sites/KN/responses', '/api/nodes', '/api/nodes/KN/1/position', '/api/admin/structure'];
const WRITES = [
  ['/api/sites/KN/responses', () => ({ state: 'Seen' })],
  ['/api/nodes/KN/1/position', () => HERE],
  ['/api/admin/regions', () => ({ name: 'Hills' })],
  ['/api/admin/villages', () => ({ name: 'Rangala', regionId: 'knuckles-range' })],
  ['/api/admin/sites', () => ({ name: 'Example', code: 'AB', villageId: 'gomara' })],
  ['/api/admin/nodes', () => ({ site: 'KN', node: 3, place: 'By the well' })]
];
const NOT_FOUND = { error: 'Not found' };

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  table.start();
  app.setHierarchyForTest(ON);
  useRows([row('KN', 1, 5), row('KN', 2, 6, 'CRITICAL'), row('KD', 1, 4), row('OLD', 1, 3, 'ELEVATED'), row('TEST', 1, 1, 'CRITICAL')]);
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  app.setAuthForTest({});
  app.setHierarchyForTest({});
});

// ── The switch ────────────────────────────────────────
describe('HIERARCHY_ENABLED', () => {
  test.each([[undefined], [''], ['false'], ['FALSE']])('%p is off', value => {
    expect(createHierarchy({ HIERARCHY_ENABLED: value }, {}).enabled).toBe(false);
  });

  test('anything but true or false stops the server', () => {
    expect(() => createHierarchy({ ...ON, HIERARCHY_ENABLED: 'yes' }, {})).toThrow('HIERARCHY_ENABLED must be true or false');
  });

  test('on without a table stops the server', () => {
    expect(() => createHierarchy({ HIERARCHY_ENABLED: 'true' }, {})).toThrow('STRUCTURE_TABLE');
  });

  test('on with a broken structure file stops the server', () => {
    expect(() => createHierarchy(ON, { structure: { regions: [{}] } })).toThrow(/structure\.json/);
  });

  describe.each([['off', {}], ['on', SETTINGS]])('off, with sign-in %s', (_, settings) => {
    beforeEach(() => {
      const auth = app.setAuthForTest(settings);
      if (auth.enabled) auth.cacheKeysForTest(jwks);
      app.setHierarchyForTest({});
    });

    test.each(WRITES)('POST %s gives 404, even to an admin', async (path, body) => {
      expect((await post(path, TOKENS.admin, body())).statusCode).toBe(404);
      expect((await post(path, undefined, body())).statusCode).toBe(404);
    });

    test.each(['/api/public/regions', ...READ_ROUTES])('GET %s gives 404', async path => {
      const res = await get(path, TOKENS.admin);
      expect(res.statusCode).toBe(404);
      expect(res.body).toEqual({ error: 'Route not found' });
    });

    test('the page is not told about it, and the table is not used', async () => {
      expect((await get('/api/public/config')).body).not.toHaveProperty('hierarchyEnabled');
      expect((await get('/api/sensor-data', TOKENS.primary)).body.map(item => item.siteId)).toContain('OLD');
      expect(table.mock.calls()).toHaveLength(0);
    });
  });
});

// ── Sign-in off ───────────────────────────────────────
describe('On, but with sign-in off', () => {
  beforeEach(() => app.setAuthForTest({}));

  test.each(WRITES)('POST %s is refused, whatever it carries', async (path, body) => {
    for (const token of [undefined, TOKENS.admin]) {
      const res = await post(path, token, body());
      expect(res.statusCode).toBe(401);
      expect(res.body.error).toMatch(/sign-in is switched off/i);
    }
    expect(table.items.size).toBe(0);
  });

  test.each(READ_ROUTES)('GET %s is refused, so no property name gets out', async path => {
    expect((await get(path)).statusCode).toBe(401);
  });

  test('the public map and the existing routes still work', async () => {
    expect((await get('/api/public/regions')).statusCode).toBe(200);
    expect((await get('/api/status')).statusCode).toBe(200);
    expect((await get('/api/public/config')).body).toEqual({ authEnabled: false, hierarchyEnabled: true });
  });
});

describe('On, with sign-in on', () => {
  beforeAll(() => app.setAuthForTest(SETTINGS).cacheKeysForTest(jwks));

  // ── Public ──────────────────────────────────────────
  describe('GET /api/public/regions', () => {
    test('has only the id, name, stage, time and map position of each region', async () => {
      const res = await get('/api/public/regions');
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const lastUpdate = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
      expect(res.body).toEqual([
        { id: 'knuckles-range', name: 'Knuckles Range', stage: 'CRITICAL', lastUpdate, mapPosition: [7.4, 80.8] },
        { id: 'kundasale', name: 'Kundasale', stage: 'NORMAL', lastUpdate, mapPosition: [7.27, 80.69] }
      ]);
    });

    test('names no village, site, node or reading, whatever is asked or sent', async () => {
      await post('/api/nodes/KN/1/position', TOKENS.admin, HERE);
      for (const token of [undefined, TOKENS.admin]) {
        const { text } = await get('/api/public/regions?includeTest=1&view=full', token);
        expect(text).not.toMatch(/gomara|hathamuna|lekha|temple|gate|trail|"KN"|"KD"|OLD|TEST|node|count|risk|temp|pm25|7\.1235|80\.6543|google/i);
      }
    });

    test('a silent region is not all clear, and one without data has no time', async () => {
      useRows([row('KN', 1, 5), row('KN', 2, 300)]);
      const [knuckles, kundasale] = (await get('/api/public/regions')).body;
      expect(knuckles.stage).toBe('NO SIGNAL');
      expect(kundasale).toMatchObject({ stage: 'WAITING', lastUpdate: null });
    });
  });

  // ── Role x route ────────────────────────────────────
  describe('Each role on each route', () => {
    // 404 where a route names something by id, so that an id outside the account's scope looks like one that does not exist
    const reads = {
      '/api/regions': [200, 200, 200, 403, 403],
      '/api/sites': [200, 200, 200, 403, 403],
      '/api/regions/knuckles-range': [200, 200, 200, 404, 404],
      '/api/villages/gomara': [200, 200, 200, 404, 404],
      '/api/sites/KN': [200, 200, 200, 200, 404],
      '/api/sites/KD': [200, 200, 200, 404, 404],
      '/api/sites/KN/responses': [200, 200, 200, 200, 404],
      '/api/sites/KD/responses': [200, 200, 200, 404, 404],
      '/api/nodes': [200, 403, 403, 403, 200],
      '/api/nodes/KN/1/position': [200, 403, 403, 403, 403],
      '/api/admin/structure': [200, 403, 403, 403, 403]
    };
    const writes = {
      '/api/sites/KN/responses': [201, 201, 201, 201, 403],
      '/api/sites/KD/responses': [201, 201, 201, 404, 403],
      '/api/nodes/KN/1/position': [201, 403, 403, 403, 201],
      '/api/admin/regions': [201, 403, 403, 403, 403],
      '/api/admin/villages': [201, 403, 403, 403, 403],
      '/api/admin/sites': [201, 403, 403, 403, 403],
      '/api/admin/nodes': [201, 403, 403, 403, 403]
    };
    const bodies = new Map([...WRITES, ['/api/sites/KD/responses', () => ({ state: 'Seen' })]]);
    const cases = (routes, method) => Object.entries(routes).flatMap(([path, codes]) => codes.map((code, i) => [ROLES[i], method, path, code]));

    test.each([...cases(reads, 'GET'), ...cases(writes, 'POST')])('%s %s %s gives %i', async (role, method, path, code) => {
      const res = method === 'GET' ? await get(path, TOKENS[role]) : await post(path, TOKENS[role], bodies.get(path)());
      expect(res.statusCode).toBe(code);
      if (code === 403) expect(res.body).toEqual({ error: 'Your account cannot use this' });
      if (code === 404) expect(res.body).toEqual(NOT_FOUND);
      if (method === 'POST' && code !== 201) expect(table.items.size).toBe(0);
    });

    test.each([...READ_ROUTES.map(path => ['GET', path]), ...WRITES.map(([path]) => ['POST', path])])('%s %s without a token gives 401', async (method, path) => {
      const res = method === 'GET' ? await get(path) : await post(path, undefined, bodies.get(path)());
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toBe('Bearer');
    });

    test('an account without a role gets 403 everywhere', async () => {
      for (const path of READ_ROUTES) expect((await get(path, makeToken([]))).statusCode).toBe(403);
      for (const [path, body] of WRITES) expect((await post(path, makeToken([]), body())).statusCode).toBe(403);
    });

    test('an id out of scope, an unassigned one and one that does not exist look the same', async () => {
      for (const path of ['/api/sites/KD', '/api/sites/OLD', '/api/sites/TEST', '/api/sites/ZZ', '/api/sites/kn', '/api/sites/KD/responses', '/api/sites/ZZ/responses', '/api/regions/nowhere', '/api/villages/nowhere']) {
        const res = await get(path, TOKENS.landowner);
        expect([res.statusCode, res.body]).toEqual([404, NOT_FOUND]);
      }
      for (const code of ['OLD', 'TEST', 'ZZ', '__proto__']) expect((await get(`/api/sites/${code}`, TOKENS.secondary)).statusCode).toBe(404);
      for (const path of ['/api/regions/nowhere', '/api/villages/nowhere']) expect((await get(path, TOKENS.primary)).statusCode).toBe(404);
    });

    test('a landowner whose site is not in the structure gets 404', async () => {
      expect((await get('/api/sites/ZZ', makeToken(['landowner', 'site-ZZ']))).statusCode).toBe(404);
    });

    test('includeTest=1 is for admins only', async () => {
      for (const role of ['primary', 'secondary', 'landowner', 'installer']) expect((await get('/api/sites/KN?includeTest=1', TOKENS[role])).statusCode).toBe(403);
      const codes = async path => (await get(path, TOKENS.admin)).body.unassigned.map(item => item.code);
      expect(await codes('/api/regions')).toEqual(['OLD']);
      expect(await codes('/api/regions?includeTest=1')).toEqual(['OLD', 'TEST']);
    });
  });

  // ── What the reads contain ──────────────────────────
  describe('Levels', () => {
    test('regions have a stage, counts and the last check-in', async () => {
      const { body } = await get('/api/regions', TOKENS.secondary);
      expect(body).not.toHaveProperty('unassigned');
      expect(body.regions[0]).toEqual({
        id: 'knuckles-range', name: 'Knuckles Range', stage: 'CRITICAL', lastCheckIn: expect.any(String), mapPosition: [7.4, 80.8],
        counts: { villages: 1, sites: 1, sitesReporting: 1, nodes: 2, nodesReporting: 2 }, worst: { site: 'KN', siteName: 'Lekha Resort', node: 2, stage: 'CRITICAL', state: 'REPORTING' }
      });
    });

    test('a region lists its villages and a village its sites', async () => {
      const region = (await get('/api/regions/knuckles-range', TOKENS.secondary)).body;
      expect(region.villages).toEqual([expect.objectContaining({ id: 'gomara', name: 'Gomara', stage: 'CRITICAL', counts: { sites: 1, sitesReporting: 1, nodes: 2, nodesReporting: 2 } })]);
      const village = (await get('/api/villages/gomara', TOKENS.secondary)).body;
      expect(village).toMatchObject({ name: 'Gomara', region: { id: 'knuckles-range', name: 'Knuckles Range' } });
      expect(village.sites).toEqual([expect.objectContaining({ code: 'KN', name: 'Lekha Resort', stage: 'CRITICAL', counts: { nodes: 2, nodesReporting: 2 } })]);
    });

    test('the flat list has every site, with where it is and its node numbers', async () => {
      const { body } = await get('/api/sites', TOKENS.secondary);
      expect(body.map(site => site.code)).toEqual(['KN', 'KD']);
      expect(body[0]).toEqual({
        code: 'KN', name: 'Lekha Resort', village: { id: 'gomara', name: 'Gomara' }, region: { id: 'knuckles-range', name: 'Knuckles Range' }, stage: 'CRITICAL',
        lastCheckIn: expect.any(String), counts: { nodes: 2, nodesReporting: 2 }, worst: expect.objectContaining({ node: 2 }), nodes: [1, 2]
      });
    });

    test.each(['secondary', 'landowner'])('%s gets no reading at any level', async role => {
      for (const path of ['/api/regions', '/api/sites', '/api/regions/knuckles-range', '/api/villages/gomara', '/api/sites/KN']) {
        expect((await get(path, TOKENS[role])).text).not.toMatch(/risk|temp(?!le)|humid|pm25|smoke|soc|battery|wind|rssi|gas|lastStage|readings/i);
      }
    });

    test('secondary gets locations with a map link, once there is a position', async () => {
      await post('/api/nodes/KN/2/position', TOKENS.installer, HERE);
      const { body } = await get('/api/sites/KN', TOKENS.secondary);
      expect(body).toEqual({
        code: 'KN', name: 'Lekha Resort', village: { id: 'gomara', name: 'Gomara' }, region: { id: 'knuckles-range', name: 'Knuckles Range' },
        level: 'status', stage: 'CRITICAL', lastCheckIn: expect.any(String), counts: { nodes: 2, nodesReporting: 2 },
        locations: [
          { location: 1, place: 'Near the main gate', stage: 'NORMAL', state: 'REPORTING', mapUrl: null },
          { location: 2, place: 'Upper trail', stage: 'CRITICAL', state: 'REPORTING', mapUrl: 'https://www.google.com/maps?q=7.1235,80.6543' }
        ]
      });
    });

    test('a landowner gets neither coordinates nor a link', async () => {
      await post('/api/nodes/KN/2/position', TOKENS.installer, HERE);
      const { body, text } = await get('/api/sites/KN', TOKENS.landowner);
      expect(body.locations[1]).toEqual({ location: 2, place: 'Upper trail', stage: 'CRITICAL', state: 'REPORTING' });
      expect(text).not.toMatch(/7\.1235|80\.6543|1100|google|position|lat|lon/i);
    });

    test('primary and admin get readings and positions', async () => {
      await post('/api/nodes/KN/2/position', TOKENS.installer, HERE);
      for (const role of ['primary', 'admin']) {
        const { body } = await get('/api/sites/KN', TOKENS[role]);
        expect(body.level).toBe('full');
        expect(body.nodes[1]).toEqual({
          id: 'KN-02', node: 2, place: 'Upper trail', stage: 'CRITICAL', state: 'REPORTING', lastStage: 'CRITICAL', lastCheckIn: expect.any(String),
          position: HERE, mapUrl: 'https://www.google.com/maps?q=7.1235,80.6543',
          readings: { riskScore: 12, pm25: 9, temperature: 24.5, humidity: 61, battery: 80, windMs: 2, windGustMs: null }
        });
      }
    });

    test('an unread battery gauge is unknown, and a node that never reported has no readings', async () => {
      useRows([row('KN', 1, 5, 'NORMAL', { 'SOC (%)': '255' })]);
      const { nodes } = (await get('/api/sites/KN', TOKENS.primary)).body;
      expect(nodes[0].readings.battery).toBeNull();
      expect(nodes[1]).toMatchObject({ stage: 'WAITING', state: 'WAITING', readings: null, lastCheckIn: null, position: null, mapUrl: null });
    });

    test('rain allows 125 minutes of silence, other stages 35', async () => {
      useRows([row('KN', 1, 100, 'RAIN'), row('KN', 2, 40), row('KD', 1, 130, 'RAIN')]);
      const { nodes } = (await get('/api/sites/KN', TOKENS.primary)).body;
      expect(nodes.map(node => node.state)).toEqual(['REPORTING', 'SILENT']);
      expect((await get('/api/sites/KD', TOKENS.primary)).body.stage).toBe('NO SIGNAL');
    });

    test('a site silent for weeks is silent, not waiting', async () => {
      useRows([row('KN', 1, 60 * 24 * 30), row('KN', 2, 60 * 24 * 30), row('KD', 1, 5)]);
      expect((await get('/api/sites/KN', TOKENS.secondary)).body).toMatchObject({ stage: 'NO SIGNAL', counts: { nodesReporting: 0 } });
    });

    test('an installer gets the nodes to choose from, without sensor data', async () => {
      await post('/api/nodes/KN/2/position', TOKENS.installer, HERE);
      const { body } = await get('/api/nodes', TOKENS.installer);
      expect(body[0]).toEqual({ id: 'KN-01', site: 'KN', siteName: 'Lekha Resort', node: 1, place: 'Near the main gate', hasPosition: false });
      expect(body.map(node => [node.id, node.hasPosition])).toEqual([['KN-01', false], ['KN-02', true], ['KD-01', false]]);
    });
  });

  // ── Data of unassigned sites on the older routes ────
  describe('Unassigned site codes on the existing routes', () => {
    const codes = async (path, role) => (await get(path, TOKENS[role])).body.map(item => item.siteId);

    test('are for admins only', async () => {
      for (const path of ['/api/sensor-data', '/api/status']) {
        expect(await codes(path, 'admin')).toContain('OLD');
        expect(await codes(path, 'primary')).not.toContain('OLD');
      }
      expect(await codes('/api/status', 'secondary')).not.toContain('OLD');
      expect((await get('/api/public/status')).body.sites).toHaveLength(2);
    });

    test('rows without a Site ID still show there', async () => {
      useRows([row('', 1, 5), row('OLD', 1, 5)]);
      expect(await codes('/api/sensor-data', 'primary')).toEqual([null]);
    });
  });

  // ── Responses ───────────────────────────────────────
  describe('POST /api/sites/:code/responses', () => {
    const ALL = ['Seen', 'On the way', 'Arrived', 'Fire confirmed', 'False alarm', 'Handed over'];
    const url = '/api/sites/KN/responses';

    test.each(['secondary', 'primary', 'admin'])('%s may send all six states', async role => {
      for (const state of ALL) expect((await post(url, TOKENS[role], { state })).statusCode).toBe(201);
    });

    test.each(ALL.map(state => [state, ['On the way', 'Handed over'].includes(state) ? 403 : 201]))('a landowner sending %s gets %i', async (state, code) => {
      expect((await post(url, TOKENS.landowner, { state })).statusCode).toBe(code);
    });

    test('is kept with the server time, user, role and organisation', async () => {
      const res = await post(url, TOKENS.secondary, { state: 'On the way', note: '  Two officers at the main gate ' });
      const entry = { time: expect.stringMatching(/Z$/), state: 'On the way', note: 'Two officers at the main gate', role: 'secondary', roleName: 'Police or fire brigade', organisation: 'Fire brigade, Gomara' };
      expect(res.body).toEqual(entry);
      expect([...table.items.values()]).toEqual([expect.objectContaining({ userId: 'secondary-1', state: 'On the way', organisation: 'Fire brigade, Gomara' })]);
      const log = await get(url, TOKENS.landowner);
      expect(log.body).toEqual([entry]);
      expect(log.text).not.toContain('secondary-1');
    });

    test('the log is newest first, and each site has its own', async () => {
      await post(url, TOKENS.landowner, { state: 'Seen' });
      await new Promise(resolve => setTimeout(resolve, 5));
      await post(url, TOKENS.secondary, { state: 'Arrived' });
      await post('/api/sites/KD/responses', TOKENS.secondary, { state: 'False alarm' });
      expect((await get(url, TOKENS.primary)).body.map(item => item.state)).toEqual(['Arrived', 'Seen']);
    });

    test('never changes a stage', async () => {
      const before = (await get('/api/sites/KN', TOKENS.primary)).body;
      for (const state of ['False alarm', 'Handed over', 'Fire confirmed']) await post(url, TOKENS.admin, { state });
      expect((await get('/api/sites/KN', TOKENS.primary)).body).toEqual(before);
      expect((await get('/api/public/regions')).body[0].stage).toBe('CRITICAL');
    });

    test('there is no way to change or delete one', async () => {
      await post(url, TOKENS.admin, { state: 'Seen' });
      for (const method of ['put', 'patch', 'delete']) expect([403, 404]).toContain((await call(method, url, TOKENS.admin, { state: 'Arrived' })).statusCode);
      const puts = table.mock.commandCalls(PutCommand).map(({ args: [{ input }] }) => input.ConditionExpression);
      expect(puts).toEqual(['attribute_not_exists(pk)']);
      expect((await get(url, TOKENS.admin)).body).toHaveLength(1);
    });

    test.each([
      ['no state', {}], ['an unknown state', { state: 'Gone home' }], ['a state in other letters', { state: 'seen' }], ['a state that is not text', { state: ['Seen'] }],
      ['a note that is not text', { state: 'Seen', note: 5 }], ['a note of 201 characters', { state: 'Seen', note: 'x'.repeat(201) }], ['a control character', { state: 'Seen', note: 'a\u0000b' }],
      ['an unknown field', { state: 'Seen', time: '2020-01-01' }], ['a role of its own', { state: 'Seen', role: 'admin' }], ['a list', [{ state: 'Seen' }]]
    ])('%s gives 400', async (_, body) => {
      const res = await post(url, TOKENS.secondary, body);
      expect(res.statusCode).toBe(400);
      expect(res.body.error).toEqual(expect.any(String));
      expect(table.items.size).toBe(0);
    });

    test('a note of 200 characters, an empty one and HTML are kept as plain text', async () => {
      expect((await post(url, TOKENS.secondary, { state: 'Seen', note: 'x'.repeat(200) })).statusCode).toBe(201);
      expect((await post(url, TOKENS.secondary, { state: 'Seen', note: ' ' })).body.note).toBe('');
      const res = await post(url, TOKENS.secondary, { state: 'Seen', note: '<b>hi</b>' });
      expect(res.body.note).toBe('<b>hi</b>');
      expect(res.headers['content-type']).toMatch(/^application\/json/);
    });

    test('broken JSON gives 400 and a large body 413, without details', async () => {
      const send = text => request(app).post(url).set('Authorization', `Bearer ${TOKENS.admin}`).set('Content-Type', 'application/json').send(text);
      expect((await send('{"state":')).body).toEqual({ error: 'The request is not valid JSON' });
      const large = await send(JSON.stringify({ state: 'Seen', note: 'x'.repeat(3000) }));
      expect([large.statusCode, large.body]).toEqual([413, { error: 'The request is too large' }]);
      expect((await request(app).post(url).set('Authorization', `Bearer ${TOKENS.admin}`).type('text').send('hi')).statusCode).toBe(400);
    });
  });

  test.each([
    ['no organisation group', ['secondary']], ['two', ['secondary', 'org-A', 'org-B']], ['a strange one', ['secondary', 'org-<b>']]
  ])('an account with %s has no organisation', async (_, groups) => {
    expect((await post('/api/sites/KN/responses', makeToken(groups), { state: 'Seen' })).body.organisation).toBeNull();
  });

  // ── Positions ───────────────────────────────────────
  describe('POST /api/nodes/:site/:node/position', () => {
    const url = '/api/nodes/KN/2/position';
    const history = async () => (await get(url, TOKENS.admin)).body;

    test('the first save is logged as the first position', async () => {
      const res = await post(url, TOKENS.installer, HERE);
      expect(res.statusCode).toBe(201);
      expect(res.body).toEqual({ node: 'KN-02', position: HERE, first: true, distanceMetres: null });
      expect(await history()).toEqual([{ time: expect.stringMatching(/Z$/), ...HERE, first: true, distanceMetres: null, role: 'installer', roleName: 'Installer', organisation: null, userId: 'installer-1' }]);
    });

    test('a small move is saved at once, with its distance', async () => {
      await post(url, TOKENS.installer, HERE);
      await new Promise(resolve => setTimeout(resolve, 5));
      const res = await post(url, TOKENS.admin, { ...HERE, lat: 7.1236, height: 1112 });
      expect(res.body).toMatchObject({ first: false, distanceMetres: 11 });
      expect((await history()).map(item => [item.height, item.first, item.role])).toEqual([[1112, false, 'admin'], [1100, true, 'installer']]);
    });

    test('a move of more than 100 m needs confirm', async () => {
      await post(url, TOKENS.installer, HERE);
      const far = { ...HERE, lat: 7.1257 };
      for (const body of [far, { ...far, confirm: false }]) {
        const res = await post(url, TOKENS.installer, body);
        expect(res.statusCode).toBe(409);
        expect(res.body).toEqual({ error: 'This is 245 m from the saved position. Press Save position again to confirm the move.', needsConfirm: true, distanceMetres: 245 });
      }
      expect(await history()).toHaveLength(1);
      const res = await post(url, TOKENS.installer, { ...far, confirm: true });
      expect([res.statusCode, res.body.distanceMetres]).toEqual([201, 245]);
      expect((await get('/api/sites/KN', TOKENS.primary)).body.nodes[1].position).toEqual(far);
    });

    test.each([[7.12439, 201], [7.1245, 409]])('the limit is 100 m: lat %f gives %i', async (lat, code) => {
      await post(url, TOKENS.installer, HERE);
      expect((await post(url, TOKENS.installer, { ...HERE, lat })).statusCode).toBe(code);
    });

    test('two saves at the same moment cannot both win', async () => {
      await post(url, TOKENS.installer, HERE);
      table.mock.on(TransactWriteCommand).rejects(Object.assign(new Error('x'), { name: 'TransactionCanceledException' }));
      const res = await post(url, TOKENS.installer, HERE);
      expect([res.statusCode, res.body.error]).toEqual([409, 'Someone else just saved this position. Check it and try again']);
      table.mock.on(TransactWriteCommand).rejects(new Error('secret detail'));
      const failed = await post(url, TOKENS.installer, HERE);
      expect([failed.statusCode, failed.text]).toEqual([500, expect.not.stringContaining('secret')]);
    });

    test.each([
      ['no height', { height: undefined }], ['no latitude', { lat: undefined }], ['text for a number', { lat: '7.1' }], ['a latitude below 5', { lat: 4.99 }], ['a latitude above 10.5', { lat: 10.51 }],
      ['a longitude below 79', { lon: 78.99 }], ['a longitude above 82.5', { lon: 82.51 }], ['latitude and longitude swapped', { lat: 80.6, lon: 7.1 }], ['a height of 9000 m', { height: 9000 }],
      ['null', { height: null }], ['confirm that is not true or false', { confirm: 'yes' }], ['an unknown field', { accuracy: 5 }]
    ])('%s gives 400', async (_, change) => {
      expect((await post(url, TOKENS.admin, { ...HERE, ...change })).statusCode).toBe(400);
      expect(table.items.size).toBe(0);
    });

    test.each(['/api/nodes/KN/3/position', '/api/nodes/ZZ/1/position', '/api/nodes/KN/x/position', '/api/nodes/KN/01/position'])('%s does not exist', async path => {
      expect((await post(path, TOKENS.installer, HERE)).statusCode).toBe(404);
      expect((await get(path, TOKENS.admin)).statusCode).toBe(404);
    });
  });

  // ── Structure ───────────────────────────────────────
  describe('POST /api/admin/...', () => {
    const add = (kind, body) => post(`/api/admin/${kind}`, TOKENS.admin, body);

    test('a region, village, site and node can be added one after the other', async () => {
      expect((await add('regions', { name: 'Hunnasgiriya Hills', mapPosition: [7.31, 80.84] })).body).toEqual({ id: 'hunnasgiriya-hills', name: 'Hunnasgiriya Hills', mapPosition: [7.3, 80.8] });
      expect((await add('villages', { name: 'Rangala (example)', regionId: 'hunnasgiriya-hills' })).body).toEqual({ id: 'rangala-example', name: 'Rangala (example)', regionId: 'hunnasgiriya-hills' });
      const site = await add('sites', { name: 'Example site', code: 'SC', villageId: 'rangala-example' });
      expect(site.body).toEqual({ code: 'SC', name: 'Example site', villageId: 'rangala-example', note: expect.stringMatching(/SITE_ID.*firmware/) });
      expect((await add('nodes', { site: 'SC', node: 1, place: 'By the well' })).body).toEqual({ id: 'SC-01', site: 'SC', node: 1, place: 'By the well' });

      const { regions } = (await get('/api/admin/structure', TOKENS.admin)).body;
      expect(regions[2]).toEqual({
        id: 'hunnasgiriya-hills', name: 'Hunnasgiriya Hills', mapPosition: [7.3, 80.8],
        villages: [{ id: 'rangala-example', name: 'Rangala (example)', sites: [{ code: 'SC', name: 'Example site', nodes: [{ id: 'SC-01', node: 1, place: 'By the well', position: null }] }] }]
      });
      expect((await get('/api/public/regions')).body[2]).toMatchObject({ stage: 'WAITING' });
      expect([...table.items.values()].every(item => item.addedBy === 'admin-1' && item.addedAt)).toBe(true);
    });

    test('a region needs no map position', async () => {
      expect((await add('regions', { name: 'Hills' })).body.mapPosition).toBeNull();
    });

    test('a code that was unassigned becomes a site', async () => {
      await add('sites', { name: 'Example', code: 'AB', villageId: 'gomara' });
      useRows([row('AB', 1, 5)]);
      expect((await get('/api/sites/AB', TOKENS.secondary)).body.locations).toEqual([{ location: 1, place: null, stage: 'NORMAL', state: 'REPORTING', mapUrl: null }]);
    });

    test.each([
      ['regions', { name: 'knuckles range' }, 'region'], ['villages', { name: 'Gomara', regionId: 'kundasale' }, 'village'],
      ['sites', { name: 'X1', code: 'KN', villageId: 'gomara' }, 'code'], ['nodes', { site: 'KN', node: 2, place: 'Here' }, 'node']
    ])('the same one twice in %s gives 409', async (kind, body, word) => {
      const res = await add(kind, body);
      expect([res.statusCode, res.body.error]).toEqual([409, expect.stringContaining(word)]);
    });

    test('two admins adding the same one at the same moment cannot both win', async () => {
      table.mock.on(PutCommand).rejects(Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' }));
      expect((await add('regions', { name: 'Hills' })).statusCode).toBe(409);
      table.mock.on(PutCommand).rejects(new Error('down'));
      expect((await add('regions', { name: 'Hills' })).statusCode).toBe(500);
    });

    test.each([
      ['regions', {}], ['regions', { name: 'x' }], ['regions', { name: 'x'.repeat(61) }], ['regions', { name: 5 }], ['regions', { name: '<script>' }], ['regions', { name: 'රත්නපුර' }],
      ['regions', { name: 'Hills', id: 'x' }], ['regions', { name: 'Hills', mapPosition: [51, 0] }], ['regions', { name: 'Hills', mapPosition: 'here' }],
      ['villages', { name: 'Rangala' }], ['villages', { name: 'Rangala', regionId: 'nowhere' }], ['villages', { name: 'Rangala', regionId: ['kundasale'] }],
      ['sites', { name: 'Example', code: 'ab', villageId: 'gomara' }], ['sites', { name: 'Example', code: 'A', villageId: 'gomara' }], ['sites', { name: 'Example', code: 'ABCDE', villageId: 'gomara' }],
      ['sites', { name: 'Example', code: 'AB\n', villageId: 'gomara' }], ['sites', { name: 'Example', code: 'TEST', villageId: 'gomara' }], ['sites', { name: 'Example', code: 'OLD', villageId: 'gomara' }],
      ['sites', { name: 'Example', code: 12, villageId: 'gomara' }], ['sites', { name: 'Example', code: 'AB', villageId: 'nowhere' }],
      ['nodes', { site: 'KN', node: 0, place: 'Here' }], ['nodes', { site: 'KN', node: 8, place: 'Here' }], ['nodes', { site: 'KN', node: 2.5, place: 'Here' }], ['nodes', { site: 'KN', node: '3', place: 'Here' }],
      ['nodes', { site: 'ZZ', node: 1, place: 'Here' }], ['nodes', { site: 'KN', node: 3 }]
    ])('%s with %j gives 400', async (kind, body) => {
      const res = await add(kind, body);
      expect([res.statusCode, res.body]).toEqual([400, { error: expect.any(String) }]);
      expect(table.items.size).toBe(0);
    });
  });

  // ── Limits and failures ─────────────────────────────
  describe('Rate limits', () => {
    test('writes are limited per user, not per address', async () => {
      app.setHierarchyForTest(ON, { writesPerMinute: 2 });
      const send = role => post('/api/sites/KN/responses', TOKENS[role], { state: 'Seen' });
      await send('secondary');
      await send('secondary');
      const res = await send('secondary');
      expect([res.statusCode, res.body]).toEqual([429, { error: 'Too many requests. Wait a minute and try again' }]);
      expect((await send('landowner')).statusCode).toBe(201);
    });

    test('all new routes are limited per visitor, as CloudFront reports them', async () => {
      app.setHierarchyForTest(ON, { requestsPerMinute: 1 });
      const from = addresses => request(app).get('/api/public/regions').set('X-Forwarded-For', addresses);
      expect((await from('203.0.113.1, 130.176.0.1')).statusCode).toBe(200);
      expect((await from('203.0.113.1, 130.176.0.2')).statusCode).toBe(429);
      // A made-up first address does not help, and neither does a neighbour's visit count against you
      expect((await from('9.9.9.9, 203.0.113.1, 130.176.0.2')).statusCode).toBe(429);
      expect((await from('203.0.113.2, 130.176.0.1')).statusCode).toBe(200);
      expect((await get('/api/public/regions')).statusCode).toBe(200);
      expect((await get('/api/public/status')).statusCode).toBe(200);
    });
  });

  describe('When something is down', () => {
    test('503 while the sheet is not connected', async () => {
      app.setTestMode(false);
      for (const path of ['/api/public/regions', '/api/regions', '/api/sites/KN']) expect((await get(path, TOKENS.admin)).statusCode).toBe(503);
      expect((await post('/api/sites/KN/responses', TOKENS.admin, { state: 'Seen' })).statusCode).toBe(201);
    });

    test('a sheet or table error gives 500 without details', async () => {
      table.mock.on(QueryCommand).rejects(new Error('arn:aws:dynamodb'));
      const res = await get('/api/public/regions');
      expect([res.statusCode, res.body]).toEqual([500, { error: 'Something went wrong. Try again soon' }]);
      expect((await get('/api/sensor-data', TOKENS.primary)).statusCode).toBe(500);
    });

    test('the last known structure is used when the table stops answering', async () => {
      app.setHierarchyForTest(ON, { structureCacheMs: 0 });
      expect((await get('/api/public/regions')).statusCode).toBe(200);
      table.mock.on(QueryCommand).rejects(new Error('down'));
      expect((await get('/api/public/regions')).statusCode).toBe(200);
      // A write must not rest on an old copy
      expect((await post('/api/admin/nodes', TOKENS.admin, { site: 'KN', node: 3, place: 'Here' })).statusCode).toBe(500);
    });

    test('the table is read once for many requests', async () => {
      await get('/api/public/regions');
      await get('/api/public/regions');
      expect(table.mock.commandCalls(QueryCommand)).toHaveLength(2); // Additions and positions
    });
  });

  test('a long list from the table is read to the end', async () => {
    table.mock.on(QueryCommand).resolves({ Items: [] });
    table.mock.on(QueryCommand, { ExpressionAttributeValues: { ':pk': 'STRUCTURE' } }).resolvesOnce({ Items: [], LastEvaluatedKey: { pk: 'x' } })
      .resolves({ Items: [{ type: 'REGION', id: 'late', name: 'Late' }] });
    expect((await get('/api/public/regions')).body.map(region => region.id)).toContain('late');
  });
});
