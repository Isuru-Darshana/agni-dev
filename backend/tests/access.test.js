process.env.NODE_ENV = 'test';
process.env.SHEET_CACHE_MS = '0'; // Each test mocks its own sheet rows

const crypto = require('crypto');
const request = require('supertest');

jest.mock('google-auth-library', () => ({ JWT: jest.fn() }));
jest.mock('google-spreadsheet', () => ({
  GoogleSpreadsheet: jest.fn().mockImplementation(() => ({
    loadInfo: jest.fn().mockResolvedValue(true),
    sheetsByIndex: [{}, { getRows: jest.fn().mockResolvedValue([]) }, {}, { getRows: jest.fn().mockResolvedValue([]) }]
  }))
}));

const app = require('../server');
const { createAuth } = require('../auth');

// ── Fake Cognito ──────────────────────────────────────
// The key exists only in memory while the tests run, and the pools are not real
const SETTINGS = {
  AUTH_ENABLED: 'true',
  ADMIN_POOL_ID: 'ap-south-1_TestAdmin', ADMIN_CLIENT_ID: 'admin-client', ADMIN_LOGIN_URL: 'https://admin.example.com',
  USER_POOL_ID: 'ap-south-1_TestUsers', USER_CLIENT_ID: 'user-client', USER_LOGIN_URL: 'https://users.example.com'
};
const ADMIN_POOL = { id: SETTINGS.ADMIN_POOL_ID, client: SETTINGS.ADMIN_CLIENT_ID };
const USER_POOL = { id: SETTINGS.USER_POOL_ID, client: SETTINGS.USER_CLIENT_ID };
const makeKey = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = makeKey();
const jwks = { keys: [{ ...key.publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' }] };

function makeToken(groups, pool = USER_POOL, claims = {}, privateKey = key.privateKey) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: 'RS256', kid: 'test' })}.${encode({
    sub: 'someone', iss: `https://cognito-idp.ap-south-1.amazonaws.com/${pool.id}`, client_id: pool.client,
    token_use: 'access', scope: 'openid', iat: now, exp: now + 600, 'cognito:groups': groups, ...claims
  })}`;
  return `${body}.${crypto.sign('sha256', Buffer.from(body), privateKey).toString('base64url')}`;
}

const TOKENS = {
  admin: makeToken(['admin'], ADMIN_POOL),
  primary: makeToken(['primary']),
  secondary: makeToken(['secondary']),
  landowner: makeToken(['landowner', 'site-KN']),
  installer: makeToken(['installer'])
};

// ── Sheet rows ────────────────────────────────────────
const minutesAgo = minutes => new Date(Date.now() - minutes * 60000).toISOString();
let seq = 0;
const reading = (siteId, nodeId, minutes, stage = 'NORMAL', more = {}) => ({
  'Site ID': siteId, 'Node ID': String(nodeId), Timestamp: minutesAgo(minutes), Online: 'Online', 'Stage Name': stage,
  'Risk Score': '12', 'Temp Fused (°C)': '24', 'PM2.5 (µg/m³)': '9', 'SOC (%)': '80', 'Wind (m/s)': '2', Seq: String(++seq), ...more
});
const useRows = (rows, sheet = 1) => {
  app.setTestMode(true);
  app.getDoc().sheetsByIndex[sheet].getRows.mockResolvedValue(rows);
};
const get = (path, token) => {
  const call = request(app).get(path);
  return token ? call.set('Authorization', `Bearer ${token}`) : call;
};

const DATA_ROUTES = ['/api/sensor-data', '/api/sensor-data?view=dashboard', '/api/sensor-data/latest', '/api/aggregate', '/api/alerts'];
const PROTECTED = [...DATA_ROUTES, '/api/status', '/api/me'];

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  useRows([
    reading('KN', 1, 5, 'ALERT'), reading('KN', 2, 300, 'NORMAL'), reading('AB', 1, 6), reading('', 3, 4), reading('TEST', 1, 1, 'CRITICAL')
  ]);
  app.getDoc().sheetsByIndex[3].getRows.mockResolvedValue([{ 'Node ID': '1', 'Site ID': 'KN', Details: 'x' }]);
});

afterEach(() => jest.restoreAllMocks());

describe('Access with the switch on', () => {
  beforeAll(() => app.setAuthForTest(SETTINGS).cacheKeysForTest(jwks));
  afterAll(() => app.setAuthForTest({}));

  // ── Who are you ─────────────────────────────────────
  describe('401 without a valid token', () => {
    test.each(PROTECTED)('%s', async path => {
      const res = await get(path);
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toBe('Bearer');
      expect(res.body).toEqual({ error: 'Sign in to use this' });
    });

    test.each([
      ['garbage', () => 'not-a-token'],
      ['an expired token', () => makeToken(['primary'], USER_POOL, { exp: 1000 })],
      ['a token signed with another key', () => makeToken(['admin'], ADMIN_POOL, {}, makeKey().privateKey)],
      ['a token from another pool', () => makeToken(['admin'], { id: 'ap-south-1_Stranger', client: 'admin-client' })],
      ['a token for another app', () => makeToken(['primary'], { ...USER_POOL, client: 'other' })],
      ['a token of one pool for the app of the other', () => makeToken(['admin'], { ...ADMIN_POOL, client: USER_POOL.client })],
      ['an ID token', () => makeToken(['primary'], USER_POOL, { token_use: 'id', aud: USER_POOL.client })]
    ])('%s', async (_, token) => {
      expect((await get('/api/sensor-data', token())).statusCode).toBe(401);
    });

    test('a token in the address is not accepted', async () => {
      expect((await get(`/api/sensor-data?access_token=${TOKENS.admin}`)).statusCode).toBe(401);
    });

    test('a path written differently does not get around the check', async () => {
      for (const path of ['/API/sensor-data', '/api/Sensor-Data', '/api/sensor-data/', '/api/%73ensor-data', '/api/public/../sensor-data', '/api/unknown']) {
        expect((await get(path)).statusCode).toBe(401);
      }
    });

    test('no part of a rejected token is logged', async () => {
      const token = makeToken(['primary'], USER_POOL, { exp: 1000 });
      await get('/api/sensor-data', token);
      const logged = JSON.stringify([...console.log.mock.calls, ...console.error.mock.calls]);
      token.split('.').forEach(part => expect(logged).not.toContain(part));
    });
  });

  // ── What may you do ─────────────────────────────────
  describe('Each role reaches exactly its own routes', () => {
    const allowed = {
      admin: [...DATA_ROUTES, '/api/status', '/api/me'],
      primary: [...DATA_ROUTES, '/api/status', '/api/me'],
      secondary: ['/api/status', '/api/me'],
      landowner: ['/api/status', '/api/me'],
      installer: ['/api/me']
    };
    const cases = Object.keys(allowed).flatMap(role => PROTECTED.map(path => [role, path, allowed[role].includes(path) ? 200 : 403]));

    test.each(cases)('%s on %s gives %i', async (role, path, expected) => {
      const res = await get(path, TOKENS[role]);
      expect(res.statusCode).toBe(expected);
      if (expected === 403) expect(res.body).toEqual({ error: 'Your account cannot use this' });
    });

    test.each([
      ['no group', () => makeToken([])],
      ['no group list', () => makeToken(undefined)],
      ['an unknown group', () => makeToken(['boss'])],
      ['two roles', () => makeToken(['primary', 'secondary'])],
      ['the admin group outside the admin pool', () => makeToken(['admin'])],
      ['another role in the admin pool', () => makeToken(['primary'], ADMIN_POOL)]
    ])('an account with %s gets nothing', async (_, token) => {
      for (const path of PROTECTED) expect((await get(path, token())).statusCode).toBe(403);
    });

    test('a route without a rule is closed, even to an admin', async () => {
      expect((await get('/api/unknown', TOKENS.admin)).statusCode).toBe(403);
    });

    test('/api/me tells the page which view to show, and nothing else', async () => {
      expect((await get('/api/me', TOKENS.landowner)).body).toEqual({ role: 'landowner', site: 'KN' });
      expect((await get('/api/me', TOKENS.admin)).body).toEqual({ role: 'admin', site: null });
    });
  });

  describe('includeTest=1 is for admins only', () => {
    test.each(['primary', 'secondary', 'landowner'])('%s gets 403', async role => {
      const path = role === 'primary' ? '/api/sensor-data' : '/api/status';
      expect((await get(`${path}?includeTest=1`, TOKENS[role])).statusCode).toBe(403);
    });

    test('an admin gets the bench rows, on request only', async () => {
      const sites = async path => (await get(path, TOKENS.admin)).body.map(row => row.siteId);
      expect(await sites('/api/sensor-data?includeTest=1')).toContain('TEST');
      expect(await sites('/api/status?includeTest=1')).toContain('TEST');
      expect(await sites('/api/sensor-data')).not.toContain('TEST');
      expect(await sites('/api/status')).not.toContain('TEST');
    });
  });

  // ── Status level ────────────────────────────────────
  describe('Status level', () => {
    test('secondary sees every site, with only site, node, stage and online', async () => {
      const res = await get('/api/status', TOKENS.secondary);
      expect(res.body).toEqual([
        { siteId: 'AB', nodeId: 1, stage: 'NORMAL', online: true },
        { siteId: 'KN', nodeId: 1, stage: 'ALERT', online: true },
        { siteId: 'KN', nodeId: 2, stage: 'NORMAL', online: false },
        { siteId: 'UNKNOWN', nodeId: 3, stage: 'NORMAL', online: true }
      ]);
    });

    test('a node that never reported has an unknown stage', async () => {
      useRows([reading('KN', 1, 5, 'NORMAL', { Online: 'Offline' })]);
      expect((await get('/api/status', TOKENS.secondary)).body).toEqual([{ siteId: 'KN', nodeId: 1, stage: 'UNKNOWN', online: false }]);
    });

    test('an empty sheet gives an empty list', async () => {
      useRows([]);
      expect((await get('/api/status', TOKENS.secondary)).body).toEqual([]);
    });

    test('site narrows the list', async () => {
      expect((await get('/api/status?site=AB', TOKENS.secondary)).body.map(node => node.siteId)).toEqual(['AB']);
    });
  });

  // ── Own site only ───────────────────────────────────
  describe('A landowner', () => {
    test('sees only the nodes of their own site', async () => {
      const own = [{ siteId: 'KN', nodeId: 1, stage: 'ALERT', online: true }, { siteId: 'KN', nodeId: 2, stage: 'NORMAL', online: false }];
      expect((await get('/api/status', TOKENS.landowner)).body).toEqual(own);
      expect((await get('/api/status?site=KN', TOKENS.landowner)).body).toEqual(own);
    });

    test.each(['AB', 'UNKNOWN', 'TEST', 'kn', '', 'KN&site=AB'])('gets 403 when asking for site %p', async site => {
      expect((await get(`/api/status?site=${site}`, TOKENS.landowner)).statusCode).toBe(403);
    });

    test('does not see rows without a site, not even older rows of the only site', async () => {
      useRows([reading('', 2, 20), reading('KN', 1, 5)]);
      expect((await get('/api/status', TOKENS.landowner)).body.map(node => node.nodeId)).toEqual([1]);
    });

    test.each([
      ['no site', ['landowner']], ['two sites', ['landowner', 'site-KN', 'site-AB']], ['a broken site', ['landowner', 'site-']]
    ])('with %s gets nothing', async (_, groups) => {
      expect((await get('/api/status', makeToken(groups))).statusCode).toBe(403);
    });
  });

  // ── Public ──────────────────────────────────────────
  describe('Public routes need no token', () => {
    test('the status has the site name, stage and time, and no other field', async () => {
      useRows([reading('KN', 1, 5, 'ALERT'), reading('KN', 2, 3)]);
      const res = await get('/api/public/status');
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ sites: [{ name: 'Knuckles Range', stage: 'ALERT', lastUpdated: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) }] });
      expect(Date.now() - Date.parse(res.body.sites[0].lastUpdated)).toBeLessThan(4 * 60000);
    });

    test('neither route returns a reading, a node, a location or a site ID', async () => {
      useRows([reading('KN', 1, 5, 'NORMAL', { Latitude: '7.4512', Longitude: '80.8123', 'Map Link': 'https://maps.google.com/?q=7.4512,80.8123' }), reading('AB', 1, 5)]);
      for (const path of ['/api/public/status', '/api/public/status?includeTest=1&view=dashboard&site=KN', '/api/public/config']) {
        const { statusCode, text } = await get(path);
        expect(statusCode).toBe(200);
        expect(text).not.toMatch(/node|temp|humid|pm25|risk|soc|wind|rssi|lat|lon|maps|7\.45|80\.81|"KN"|"AB"|TEST/i);
      }
    });

    test('a site without a public name is not named', async () => {
      useRows([reading('AB', 1, 5)]);
      expect((await get('/api/public/status')).body.sites[0].name).toBe('Agni Guard site');
    });

    test('bench tests never show, not even with includeTest=1', async () => {
      useRows([reading('TEST', 1, 1, 'CRITICAL')]);
      expect((await get('/api/public/status?includeTest=1')).body).toEqual({ sites: [] });
    });

    test.each([
      ['silent for a while', [reading('KN', 1, 300, 'NORMAL')], 'UNKNOWN'],
      ['silent at Critical within a day', [reading('KN', 1, 300, 'CRITICAL'), reading('KN', 2, 5)], 'CRITICAL'],
      ['silent at Critical for longer', [reading('KN', 1, 1500, 'CRITICAL'), reading('KN', 2, 5)], 'NORMAL'],
      ['that never reported', [reading('KN', 1, 5, 'NORMAL', { Online: 'Offline' })], 'UNKNOWN']
    ])('a node %s', async (_, rows, stage) => {
      useRows(rows);
      expect((await get('/api/public/status')).body.sites[0].stage).toBe(stage);
    });

    test('a sheet error gives 500 without details', async () => {
      app.getDoc().sheetsByIndex[1].getRows.mockRejectedValue(new Error('project_number:123'));
      for (const [path, token] of [['/api/public/status'], ['/api/status', TOKENS.secondary]]) {
        const res = await get(path, token);
        expect(res.statusCode).toBe(500);
        expect(res.body).toEqual({ error: 'Could not read the sensor data' });
      }
    });

    test('503 while the sheet is not connected', async () => {
      app.setTestMode(false);
      expect((await get('/api/public/status')).statusCode).toBe(503);
      expect((await get('/api/status', TOKENS.secondary)).statusCode).toBe(503);
    });

    test('/health and /ready stay open', async () => {
      expect((await get('/health')).statusCode).toBe(200);
      expect((await get('/ready')).statusCode).toBe(200);
    });

    test('config gives the page what it needs to sign in', async () => {
      expect((await get('/api/public/config')).body).toEqual({
        authEnabled: true,
        signIn: {
          admin: { url: 'https://admin.example.com', clientId: 'admin-client' },
          user: { url: 'https://users.example.com', clientId: 'user-client' }
        }
      });
    });
  });

  test('503, not 401, when the Cognito keys cannot be fetched', async () => {
    const { FetchError } = require('aws-jwt-verify/error');
    const auth = app.setAuthForTest(SETTINGS);
    jest.spyOn(auth.verifier, 'verify').mockRejectedValue(new FetchError('https://example.com', 'down'));
    expect((await get('/api/status', TOKENS.secondary)).statusCode).toBe(503);
    app.setAuthForTest(SETTINGS).cacheKeysForTest(jwks);
  });
});

describe('Rate limit', () => {
  const from = (path, addresses, token) => {
    const call = request(app).get(path).set('X-Forwarded-For', addresses);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };
  afterEach(() => {
    app.setRequestLimitForTest();
    app.setAuthForTest({});
  });

  test('with sign-in on, each visitor has a fixed number of requests, as CloudFront reports them', async () => {
    app.setAuthForTest(SETTINGS).cacheKeysForTest(jwks);
    app.setRequestLimitForTest(2);
    expect((await from('/api/me', '203.0.113.1, 130.176.0.1', TOKENS.primary)).statusCode).toBe(200);
    // Attempts without a good token count as well
    expect((await from('/api/me', '203.0.113.1, 130.176.0.2', 'guess')).statusCode).toBe(401);
    const res = await from('/api/me', '203.0.113.1, 130.176.0.1', TOKENS.primary);
    expect([res.statusCode, res.body]).toEqual([429, { error: 'Too many requests. Wait a minute and try again' }]);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    // Another route does not help, and neither does a made-up first address
    expect((await from('/api/public/status', '203.0.113.1, 130.176.0.1')).statusCode).toBe(429);
    expect((await from('/api/me', '9.9.9.9, 203.0.113.1, 130.176.0.1', TOKENS.primary)).statusCode).toBe(429);
    // Other visitors and the health check are not affected
    expect((await from('/api/me', '203.0.113.2, 130.176.0.1', TOKENS.primary)).statusCode).toBe(200);
    expect((await from('/health', '203.0.113.1, 130.176.0.1')).statusCode).toBe(200);
  });

  test('with sign-in off, nothing is limited and no header is added', async () => {
    app.setRequestLimitForTest(1);
    for (let i = 0; i < 3; i++) {
      const res = await from('/api/status', '203.0.113.9, 130.176.0.1');
      expect(res.statusCode).toBe(200);
      expect(Object.keys(res.headers).filter(name => name.startsWith('ratelimit'))).toEqual([]);
    }
  });

  test('the limit leaves room for a dashboard that asks every 15 seconds', async () => {
    app.setAuthForTest(SETTINGS).cacheKeysForTest(jwks);
    expect((await from('/api/me', '203.0.113.20, 130.176.0.1', TOKENS.primary)).headers['ratelimit-limit']).toBe('600');
  });
});

describe('The switch', () => {
  test.each([[undefined], [''], ['false'], ['FALSE']])('AUTH_ENABLED=%p is off', value => {
    expect(createAuth({ AUTH_ENABLED: value }).enabled).toBe(false);
  });

  test.each(['yes', '1', 'on'])('AUTH_ENABLED=%p stops the server instead of leaving it open', value => {
    expect(() => createAuth({ ...SETTINGS, AUTH_ENABLED: value })).toThrow('AUTH_ENABLED must be true or false');
  });

  test.each(Object.keys(SETTINGS).slice(1))('on without %s stops the server', name => {
    expect(() => createAuth({ ...SETTINGS, [name]: '' })).toThrow(name);
  });

  describe('off, as by default', () => {
    beforeAll(() => app.setAuthForTest({}));

    test.each([...DATA_ROUTES, '/api/status', '/api/public/status', '/api/sensor-data?includeTest=1'])('%s needs no token', async path => {
      expect((await get(path)).statusCode).toBe(200);
    });

    test('config tells the page not to ask for a sign-in', async () => {
      expect((await get('/api/public/config')).body).toEqual({ authEnabled: false });
      expect((await get('/api/me')).body).toEqual({ role: null, site: null });
    });
  });
});
