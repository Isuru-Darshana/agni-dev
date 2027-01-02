process.env.NODE_ENV = 'test';
process.env.SHEET_CACHE_MS = '0';

const request = require('supertest');
const { mockClient } = require('aws-sdk-client-mock');

jest.mock('google-auth-library', () => ({ JWT: jest.fn() }));
jest.mock('google-spreadsheet', () => ({
  GoogleSpreadsheet: jest.fn().mockImplementation(() => ({ sheetsByIndex: [{}, { getRows: async () => [] }, {}, { getRows: async () => [] }] }))
}));

const {
  CognitoIdentityProviderClient, ListUsersCommand, ListGroupsCommand, ListUsersInGroupCommand, AdminCreateUserCommand, AdminAddUserToGroupCommand, AdminRemoveUserFromGroupCommand
} = require('@aws-sdk/client-cognito-identity-provider');
const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { SETTINGS, ADMIN_POOL, jwks, makeToken } = require('./helpers/cognito');
const { makeTable } = require('./helpers/table');
const app = require('../server');
const { createUsers } = require('../users');
const U = require('../../frontend/js/users.js');

const ON = { HIERARCHY_ENABLED: 'true', STRUCTURE_TABLE: 'test-table', USER_ADMIN_ENABLED: 'true', USER_POOL_ID: SETTINGS.USER_POOL_ID };
const cognito = mockClient(CognitoIdentityProviderClient); // Nothing in these tests reaches AWS
const table = makeTable();
const TOKENS = {
  admin: makeToken(['admin'], ADMIN_POOL, { sub: 'admin-1' }), primary: makeToken(['primary']), secondary: makeToken(['secondary']),
  landowner: makeToken(['landowner', 'site-KN']), installer: makeToken(['installer'])
};

// A pretend pool
let people = [];
let groups = new Map();
const person = (Username, attributes, more = {}) => ({ Username, UserStatus: 'CONFIRMED', UserCreateDate: new Date('2027-01-02T00:00:00Z'), Attributes: Object.entries(attributes).map(([Name, Value]) => ({ Name, Value })), ...more });
const groupsOf = user => [...groups].filter(([, members]) => members.has(user)).map(([name]) => name).sort();
const changes = () => cognito.calls().map(({ args: [command] }) => command).filter(command => /^Admin/.test(command.constructor.name)).map(({ constructor, input }) => [constructor.name.replace('Command', ''), input.GroupName || input.Username]);

const call = (method, path, token, body) => {
  const sent = request(app)[method](path);
  if (token) sent.set('Authorization', `Bearer ${token}`);
  return body === undefined ? sent : sent.send(body);
};
const list = () => call('get', '/api/admin/users', TOKENS.admin);
const setAccess = (id, body) => call('post', `/api/admin/users/${id}/access`, TOKENS.admin, body);
const addUser = body => call('post', '/api/admin/users', TOKENS.admin, body);

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  table.start();
  people = [
    person('u-1', { name: 'Example Officer', email: 'officer@example.com' }), person('u-2', { email: 'owner@example.com', name: 'Example Owner' }),
    person('u-3', { name: 'New Person', email: 'new@example.com', 'custom:requested_role': 'Fire brigade', 'custom:organisation': 'Example station' }),
    person('u-4', { 'custom:requested_role': 'admin' }, { UserStatus: 'UNCONFIRMED', UserCreateDate: undefined }), { Username: 'u-5' }
  ];
  groups = new Map([['primary', new Set(['u-1'])], ['secondary', new Set()], ['landowner', new Set(['u-2', 'u-5'])], ['installer', new Set()], ['site-KN', new Set(['u-2'])], ['org-Example', new Set(['u-2'])]]);
  cognito.reset();
  // Two to a page, so that the next page is asked for as well
  cognito.on(ListUsersCommand).callsFake(({ PaginationToken }) => {
    const from = Number(PaginationToken || 0);
    return { Users: people.slice(from, from + 2), ...(from + 2 < people.length && { PaginationToken: String(from + 2) }) };
  });
  cognito.on(ListGroupsCommand).callsFake(({ NextToken }) => {
    const from = Number(NextToken || 0);
    return { Groups: [...groups.keys()].slice(from, from + 4).map(GroupName => ({ GroupName })), ...(from + 4 < groups.size && { NextToken: String(from + 4) }) };
  });
  cognito.on(ListUsersInGroupCommand).callsFake(({ GroupName }) => (groups.get(GroupName).size ? { Users: [...groups.get(GroupName)].map(Username => ({ Username })) } : {}));
  cognito.on(AdminAddUserToGroupCommand).callsFake(({ Username, GroupName }) => { groups.get(GroupName).add(Username); });
  cognito.on(AdminRemoveUserFromGroupCommand).callsFake(({ Username, GroupName }) => { groups.get(GroupName).delete(Username); });
  cognito.on(AdminCreateUserCommand).callsFake(({ Username, UserAttributes }) => {
    people.push({ Username: 'u-9', Attributes: UserAttributes, UserStatus: 'FORCE_CHANGE_PASSWORD' });
    return { User: { Username: 'u-9', Attributes: [{ Name: 'email', Value: Username }] } };
  });
  app.setTestMode(true);
  app.setAuthForTest(SETTINGS).cacheKeysForTest(jwks);
  app.setHierarchyForTest(ON);
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  app.setAuthForTest({});
  app.setHierarchyForTest({});
});

describe('USER_ADMIN_ENABLED', () => {
  test.each([[undefined], [''], ['false']])('%p keeps the accounts closed, also for an admin', async value => {
    app.setHierarchyForTest({ ...ON, USER_ADMIN_ENABLED: value });
    expect((await list()).statusCode).toBe(404);
    expect((await addUser({ email: 'a@example.com', name: 'Someone', role: 'primary' })).statusCode).toBe(404);
    expect((await setAccess('u-1', { role: 'none' })).statusCode).toBe(404);
    expect((await request(app).get('/api/public/config')).body).not.toHaveProperty('usersEnabled');
    await call('get', '/api/me', TOKENS.primary);
    expect(cognito.calls()).toHaveLength(0);
    expect(table.items.size).toBe(0);
  });

  test('has no effect while the regions are off', async () => {
    app.setHierarchyForTest({ USER_ADMIN_ENABLED: 'true' });
    expect((await list()).statusCode).toBe(404);
  });

  test('true tells the page', async () => {
    expect((await request(app).get('/api/public/config')).body).toMatchObject({ hierarchyEnabled: true, usersEnabled: true });
  });

  test('a wrong setting stops the server', () => {
    expect(() => createUsers({ USER_ADMIN_ENABLED: 'yes' })).toThrow('USER_ADMIN_ENABLED must be true or false');
    expect(() => createUsers({ USER_ADMIN_ENABLED: 'true' })).toThrow('USER_POOL_ID is not set');
  });
});

describe('Who may use it', () => {
  test.each(['primary', 'secondary', 'landowner', 'installer'])('not %s', async role => {
    for (const [method, path, body] of [['get', '/api/admin/users'], ['post', '/api/admin/users', { email: 'a@example.com', name: 'Someone', role: 'primary' }], ['post', '/api/admin/users/u-1/access', { role: 'primary' }]]) {
      expect((await call(method, path, TOKENS[role], body)).statusCode).toBe(403);
      expect((await call(method, path, null, body)).statusCode).toBe(401);
    }
    expect(cognito.calls()).toHaveLength(0);
  });
});

describe('The list', () => {
  test('shows each account with its role, its site and what it asked for', async () => {
    const { body } = await list();
    expect(body).toHaveLength(5);
    expect(body[0]).toEqual({
      id: 'u-1', name: 'Example Officer', email: 'officer@example.com', role: 'primary', site: null, requestedRole: null, requestedOrganisation: null, confirmed: true, createdAt: '2027-01-02T00:00:00.000Z', lastSignIn: null
    });
    expect(body[1]).toMatchObject({ role: 'landowner', site: 'KN' });
    expect(body[2]).toMatchObject({ role: null, requestedRole: 'Fire brigade', requestedOrganisation: 'Example station' });
    expect(body[3]).toMatchObject({ role: null, requestedRole: 'admin', confirmed: false, createdAt: null, name: null, email: null });
    // A landowner without a site may do nothing, so that is what the list says
    expect(body[4]).toMatchObject({ id: 'u-5', role: null, site: null });
  });

  test('two roles count as none, as in auth.js', async () => {
    groups.get('secondary').add('u-1');
    expect((await list()).body[0].role).toBeNull();
  });

  test('shows the last sign-in', async () => {
    people.push(person('seen-1', { email: 'seen@example.com' }));
    await call('get', '/api/me', makeToken(['primary'], undefined, { sub: 'seen-1' }));
    const { lastSignIn } = (await list()).body.find(({ id }) => id === 'seen-1');
    expect(Date.now() - Date.parse(lastSignIn)).toBeLessThan(60000);
  });

  test('a sign-in works also when its time can not be saved', async () => {
    table.mock.on(PutCommand).rejects(new Error('table is away'));
    expect((await call('get', '/api/me', TOKENS.primary)).statusCode).toBe(200);
    expect(console.error).toHaveBeenCalledWith('Could not note a sign-in:', 'Error');
  });
});

describe('Changing access', () => {
  test('approves a request, and writes down who did it', async () => {
    expect((await setAccess('u-3', { role: 'secondary' })).body).toEqual({ id: 'u-3', role: 'secondary', site: null });
    expect(groupsOf('u-3')).toEqual(['secondary']);
    expect([...table.items.values()].filter(({ pk }) => pk === 'ACCESS')).toEqual([expect.objectContaining({ user: 'u-3', role: 'secondary', site: null, changedBy: 'admin-1' })]);
  });

  test('takes the old access away before it gives the new one, and keeps the organisation', async () => {
    expect((await setAccess('u-2', { role: 'primary' })).statusCode).toBe(201);
    expect(groupsOf('u-2')).toEqual(['org-Example', 'primary']);
    expect(changes().map(([name]) => name)).toEqual(['AdminRemoveUserFromGroup', 'AdminRemoveUserFromGroup', 'AdminAddUserToGroup']);
  });

  test('a landowner gets the site first', async () => {
    expect((await setAccess('u-1', { role: 'landowner', site: 'KN' })).body.site).toBe('KN');
    expect(changes()).toEqual([['AdminRemoveUserFromGroup', 'primary'], ['AdminAddUserToGroup', 'site-KN'], ['AdminAddUserToGroup', 'landowner']]);
  });

  test('none takes everything away, also from an unconfirmed account', async () => {
    expect((await setAccess('u-1', { role: 'none' })).statusCode).toBe(201);
    expect((await setAccess('u-4', { role: 'none' })).statusCode).toBe(201);
    expect(groupsOf('u-1')).toEqual([]);
  });

  test.each([
    ['u-3', { role: 'admin' }, 400, /Choose a role/], ['u-3', {}, 400, /Choose a role/], ['u-3', { role: 'landowner' }, 400, /Choose the site/], ['u-3', { role: 'landowner', site: 'ZZ' }, 400, /Choose the site/],
    ['u-3', { role: 'primary', site: 'KN' }, 400, /Only a landowner/], ['u-3', { role: 'primary', group: 'admin' }, 400, /not known/], ['u-3', { role: 'landowner', site: 5 }, 400, /Choose a site/],
    ['u-4', { role: 'primary' }, 409, /not confirmed/], ['nobody', { role: 'primary' }, 404, /Not found/]
  ])('%s %j is refused, and nothing changes', async (id, body, status, message) => {
    const response = await setAccess(id, body);
    expect(response.statusCode).toBe(status);
    expect(response.body.error).toMatch(message);
    expect(changes()).toEqual([]);
    expect(table.items.size).toBe(0);
  });

  test('a site without its group is refused before anything changes', async () => {
    groups.delete('site-KN');
    const response = await setAccess('u-1', { role: 'landowner', site: 'KN' });
    expect(response.statusCode).toBe(409);
    expect(response.body.error).toMatch(/site_ids in Terraform/);
    expect(groupsOf('u-1')).toEqual(['primary']);
  });

  test('no change without its entry in the log', async () => {
    table.mock.on(PutCommand).rejects(new Error('table is away'));
    expect((await setAccess('u-1', { role: 'none' })).statusCode).toBe(500);
    expect(changes()).toEqual([]);
  });
});

describe('Adding a user', () => {
  const NEW = { email: 'added@example.com', name: 'Added Person', role: 'installer' };

  test('Cognito emails the password, and the answer does not have one', async () => {
    const response = await addUser(NEW);
    expect(response.statusCode).toBe(201);
    expect(response.body).toEqual({ id: 'u-9', ...NEW, site: null });
    const [{ args: [{ input }] }] = cognito.commandCalls(AdminCreateUserCommand);
    expect(input).toEqual({
      UserPoolId: SETTINGS.USER_POOL_ID, Username: NEW.email, DesiredDeliveryMediums: ['EMAIL'],
      UserAttributes: [{ Name: 'email', Value: NEW.email }, { Name: 'email_verified', Value: 'true' }, { Name: 'name', Value: NEW.name }]
    });
    expect(groupsOf('u-9')).toEqual(['installer']);
  });

  test('every call is for the users pool', async () => {
    await addUser(NEW);
    await list();
    expect(cognito.calls().every(({ args: [{ input }] }) => input.UserPoolId === SETTINGS.USER_POOL_ID)).toBe(true);
  });

  test('a taken email is refused', async () => {
    cognito.on(AdminCreateUserCommand).rejects(Object.assign(new Error('exists'), { name: 'UsernameExistsException' }));
    expect((await addUser(NEW)).statusCode).toBe(409);
  });

  test('another failure is not explained to the page', async () => {
    cognito.on(AdminCreateUserCommand).rejects(new Error('internal detail'));
    const response = await addUser(NEW);
    expect(response.statusCode).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain('internal detail');
  });

  test.each([[{ email: 'added' }], [{ email: 'a b@example.com' }], [{ email: 'a@b@example.com' }], [{ email: '@example.com' }], [{ email: 'a@example..com' }], [{ email: `${'x'.repeat(250)}@example.com` }], [{ email: 5 }], [{ name: '' }], [{ role: 'admin' }], [{ role: 'landowner' }]])('%j is refused, and no account is made', async more => {
    expect((await addUser({ ...NEW, ...more })).statusCode).toBe(400);
    expect(changes()).toEqual([]);
  });
});

describe('What the page says', () => {
  const names = new Map([['KN', 'Knuckles Range']]);
  const describeOne = user => U.describeUser({ id: 'u', name: 'A', email: 'a@example.com', role: null, site: null, requestedRole: null, requestedOrganisation: null, confirmed: true, lastSignIn: null, ...user }, names, () => 'today');

  test.each([
    ['Landowner', 'Landowner'], ['Police', 'Secondary'], ['Fire brigade', 'Secondary'], ['Armed forces', 'Secondary'], ['Forest Department', 'Primary'], ['Disaster Management Centre', 'Primary'], ['Meteorological Department', 'Primary']
  ])('the usual role for %s is %s', (requestedRole, role) => {
    expect(describeOne({ requestedRole })).toMatchObject({ waiting: true, role: 'No access', advice: `For this request the usual role is ${role}.` });
  });

  test.each(['Other', 'admin', 'installer'])('there is no usual role for %s', requestedRole => {
    expect(describeOne({ requestedRole }).advice).toMatch(/no usual role/);
  });

  test('sites, sign-ins and requests in words', () => {
    expect(describeOne({ role: 'landowner', site: 'KN', lastSignIn: 'x' })).toMatchObject({ site: 'Knuckles Range', lastSignIn: 'today', request: '', advice: '', waiting: false });
    expect(describeOne({ role: 'landowner', site: 'ZZ' }).site).toBe('ZZ');
    expect(describeOne({ role: 'primary' })).toMatchObject({ site: 'All sites', lastSignIn: 'Never' });
    expect(describeOne({ name: null, email: null, requestedRole: 'Police', requestedOrganisation: 'Example', confirmed: false })).toMatchObject({ name: 'u', email: '', site: '–', request: 'Asked for: Police, Example. The email is not confirmed yet.' });
  });

  test('requests come first', () => {
    const users = [{ id: 'b', role: 'primary' }, { id: 'a', name: 'Zed', role: null, requestedRole: 'Police' }, { id: 'c', email: 'a@example.com', role: 'secondary' }];
    expect(U.sortUsers(users).map(({ id }) => id)).toEqual(['a', 'c', 'b']);
    expect(U.describeCount(users)).toBe('3 accounts, 1 waiting for a decision');
    expect(U.describeCount([users[0]])).toBe('1 account');
  });
});
