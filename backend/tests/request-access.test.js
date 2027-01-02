process.env.NODE_ENV = 'test';
process.env.SHEET_CACHE_MS = '0';

const request = require('supertest');

jest.mock('google-auth-library', () => ({ JWT: jest.fn() }));
jest.mock('google-spreadsheet', () => ({
  GoogleSpreadsheet: jest.fn().mockImplementation(() => ({ sheetsByIndex: [{}, { getRows: async () => [] }, {}, { getRows: async () => [] }] }))
}));

const { SETTINGS, ADMIN_POOL, jwks, makeToken } = require('./helpers/cognito');
const { makeTable } = require('./helpers/table');
const { openPage } = require('./helpers/page');
const app = require('../server');
const { createAuth } = require('../auth');
const { createSignIn } = require('../../frontend/js/signin.js');
const A = require('../../frontend/js/access.js');

const OPEN = { url: 'https://cognito-idp.ap-south-1.amazonaws.com/', clientId: 'user-client' };
const FORM = { name: ' Example Person ', email: ' person@example.com ', phone: '077 123 4567', role: 'Fire brigade', organisation: ' Example station ', password: 'Example-Pass-2027' };

afterAll(() => app.setAuthForTest({}));

describe('SIGNUP_ENABLED', () => {
  const config = async env => {
    app.setAuthForTest(env);
    return (await request(app).get('/api/public/config')).body;
  };

  test.each([[undefined], [''], ['false'], ['FALSE']])('%p keeps requests closed', async value => {
    expect(await config({ ...SETTINGS, SIGNUP_ENABLED: value })).not.toHaveProperty('signUp');
  });

  test('true tells the page where to send a request, for the users pool only', async () => {
    const body = await config({ ...SETTINGS, SIGNUP_ENABLED: 'true' });
    expect(body.signUp).toEqual(OPEN);
    expect(JSON.stringify(body.signUp)).not.toMatch(/admin/i);
  });

  test('has no effect while sign-in is off', async () => {
    expect(await config({ SIGNUP_ENABLED: 'true' })).toEqual({ authEnabled: false });
  });

  test.each([{ ...SETTINGS }, {}])('anything but true or false stops the server', env => {
    expect(() => createAuth({ ...env, SIGNUP_ENABLED: 'yes' })).toThrow('SIGNUP_ENABLED must be true or false');
  });
});

describe('A request gives no access', () => {
  beforeAll(() => app.setAuthForTest({ ...SETTINGS, SIGNUP_ENABLED: 'true' }).cacheKeysForTest(jwks));
  const get = (path, token) => request(app).get(path).set('Authorization', `Bearer ${token}`);

  test.each(['admin', 'primary', 'Forest Department', 'Landowner'])('not even when it asks for %s', async role => {
    const token = makeToken(undefined, undefined, { 'custom:requested_role': role, 'custom:organisation': 'site-KN' });
    for (const path of ['/api/me', '/api/status', '/api/sensor-data', '/api/alerts']) expect((await get(path, token)).statusCode).toBe(403);
  });

  test('the admin group still only counts in the admin pool', async () => {
    expect((await get('/api/me', makeToken(['admin']))).statusCode).toBe(403);
    expect((await get('/api/me', makeToken(['admin'], ADMIN_POOL))).statusCode).toBe(200);
  });
});

describe('The form', () => {
  test('offers the agreed roles, and never admin or installer', () => {
    expect(A.ROLES).toEqual(['Landowner', 'Police', 'Fire brigade', 'Armed forces', 'Forest Department', 'Disaster Management Centre', 'Meteorological Department', 'Other']);
    expect(A.ROLES.every(role => role.length <= A.MAX_ROLE)).toBe(true);
    for (const role of ['admin', 'installer', 'Installer', '']) expect(A.checkForm({ ...FORM, role })).toEqual({ error: 'Choose who you are.' });
  });

  test.each([
    ['077 123 4567', '+94771234567'], ['(081) 222-3333', '+94812223333'], ['+94 77 123 4567', '+94771234567'], ['+44 20 7946 0000', '+442079460000'],
    ['771234567', null], ['07712345678', null], ['+0771234567', null], ['call me', null], ['', null]
  ])('phone %p becomes %p', (text, expected) => {
    expect(A.toPhone(text)).toBe(expected);
  });

  test('is cleaned before it is sent', () => {
    expect(A.checkForm(FORM)).toEqual({ request: { name: 'Example Person', email: 'person@example.com', phone: '+94771234567', role: 'Fire brigade', organisation: 'Example station', password: 'Example-Pass-2027' } });
  });

  test.each([
    ['name', 'x', /full name/], ['name', 'x'.repeat(101), /full name/], ['email', 'person', /email/], ['email', 'person@example', /email/], ['email', '@example.com', /email/], ['email', 'a@b@example.com', /email/],
    ['email', 'a b@example.com', /email/], ['phone', '123', /phone/], ['organisation', ' ', /office/], ['organisation', 'x'.repeat(257), /256/],
    ['password', 'Short1', /12 characters/], ['password', 'no-capital-letter-1', /12 characters/], ['password', 'NO-SMALL-LETTER-1', /12 characters/], ['password', 'No-Number-In-Here', /12 characters/]
  ])('%s %p is refused', (field, value, message) => {
    expect(A.checkForm({ ...FORM, [field]: value })).toEqual({ error: expect.stringMatching(message) });
  });
});

describe('Sending to Cognito', () => {
  const setUp = answer => {
    const fetch = jest.fn(answer || (async () => ({ ok: true })));
    return { fetch, client: A.createClient(OPEN, fetch), sent: () => ({ url: fetch.mock.calls[0][0], options: fetch.mock.calls[0][1], body: JSON.parse(fetch.mock.calls[0][1].body) }) };
  };

  test('a request writes only the four allowed fields', async () => {
    const { client, sent } = setUp();
    expect(await client.send(A.checkForm(FORM).request)).toBeNull();
    const { url, options, body } = sent();
    expect(url).toBe(OPEN.url);
    expect(options.headers['X-Amz-Target']).toBe('AWSCognitoIdentityProviderService.SignUp');
    expect(body).toEqual({
      ClientId: 'user-client', Username: 'person@example.com', Password: 'Example-Pass-2027',
      UserAttributes: [{ Name: 'name', Value: 'Example Person' }, { Name: 'phone_number', Value: '+94771234567' }, { Name: 'custom:requested_role', Value: 'Fire brigade' }, { Name: 'custom:organisation', Value: 'Example station' }]
    });
  });

  test('the code and a new code', async () => {
    const first = setUp();
    expect(await first.client.confirm('person@example.com', ' 123456 ')).toBeNull();
    expect(first.sent().options.headers['X-Amz-Target']).toMatch(/\.ConfirmSignUp$/);
    expect(first.sent().body).toEqual({ ClientId: 'user-client', Username: 'person@example.com', ConfirmationCode: '123456' });
    const second = setUp();
    expect(await second.client.resend('person@example.com')).toBeNull();
    expect(second.sent().options.headers['X-Amz-Target']).toMatch(/\.ResendConfirmationCode$/);
  });

  test.each([
    ['UsernameExistsException', /already has an account/], ['com.amazonaws.cognito#CodeMismatchException', /code is not right/], ['NotAuthorizedException', /not possible right now/],
    ['SomethingNew', /Check what you typed/], ['constructor', /Check what you typed/], [undefined, /Check what you typed/]
  ])('%s is explained in plain words, without the details', async (type, message) => {
    const { client } = setUp(async () => ({ ok: false, json: async () => ({ __type: type, message: 'internal detail' }) }));
    const text = await client.send(A.checkForm(FORM).request);
    expect(text).toMatch(message);
    expect(text).not.toContain('internal detail');
  });

  test('no connection', async () => {
    const { client } = setUp(async () => { throw new Error('offline'); });
    expect(await client.resend('person@example.com')).toMatch(/connection/);
  });
});

describe('The dashboard', () => {
  test('knows whether requests are open', async () => {
    const open = async signUp => {
      const signIn = createSignIn({
        location: { search: '', origin: 'https://x.example.com', pathname: '/', hash: '' }, history: {}, session: { getItem: () => null }, now: () => 0,
        fetch: async () => ({ ok: true, status: 200, json: async () => ({ authEnabled: true, ...(signUp && { signUp }) }) })
      });
      const before = signIn.signUp;
      await signIn.ready();
      return [before, signIn.signUp];
    };
    expect(await open(null)).toEqual([null, null]);
    expect(await open(OPEN)).toEqual([null, OPEN]);
  });
});

describe('The page', () => {
  let page = null;
  const cognito = jest.fn();
  const answer = type => ({ ok: !type, json: async () => ({ __type: type }) });
  const open = (env, options) => {
    app.setTestMode(true);
    app.setAuthForTest(env).cacheKeysForTest?.(jwks);
    page = openPage(app, { cognito, ...options });
    return page;
  };
  const fillForm = more => {
    const values = { ...FORM, ...more };
    const controls = [...page.document.querySelectorAll('#requestForm form:first-of-type :is(input, select)')];
    ['name', 'email', 'phone', 'role', 'organisation', 'password'].forEach((name, i) => page.fill(controls[i], values[name]));
    page.submit(page.$('#requestForm form'));
  };

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    cognito.mockReset().mockResolvedValue(answer());
  });
  afterEach(() => {
    page.close();
    jest.restoreAllMocks();
  });

  test('has no button and no form while requests are closed', async () => {
    open(SETTINGS, { hash: 'request-access' });
    await page.until(() => page.button('Sign in'));
    expect(page.button('Request access')).toBeUndefined();
    expect(page.$('#requestForm').children).toHaveLength(0);
  });

  test('has no button while sign-in is off', async () => {
    open({ SIGNUP_ENABLED: 'true' });
    await page.headline('Waiting for the first reading');
    expect(page.button('Request access')).toBeUndefined();
  });

  test('takes a request from the form to the confirmed email', async () => {
    open({ ...SETTINGS, SIGNUP_ENABLED: 'true' });
    (await page.until(() => page.button('Request access'))).click();
    await page.headline('Request access');

    fillForm({ phone: '12' });
    await page.until(() => /Give a phone number/.test(page.text('#requestForm')));
    expect(cognito).not.toHaveBeenCalled();

    fillForm();
    await page.headline('Check your email');
    expect(page.text()).toContain('We sent a code to person@example.com');
    expect(page.$('input[type=password]').value).toBe('');

    const [, confirm] = page.document.querySelectorAll('#requestForm form');
    page.submit(confirm);
    await page.until(() => /Type the code/.test(page.text('#requestForm')));
    cognito.mockResolvedValueOnce(answer('CodeMismatchException'));
    page.fill(confirm.querySelector('input'), '000000');
    page.submit(confirm);
    await page.until(() => /code is not right/.test(page.text('#requestForm')));
    page.button('Send a new code').click();
    await page.until(() => /new code is on its way/.test(page.text('#requestForm')));
    page.submit(confirm);
    await page.headline('Request sent');
    expect(page.text()).toContain('you see nothing more until they give you access');
    // Nothing of the form reached this backend
    expect(page.sent.filter(({ url }) => url.startsWith('/')).every(({ options }) => options.body === undefined)).toBe(true);
    expect(page.errors).toEqual([]);
  });

  test('a new account without a group is told to wait', async () => {
    open({ ...SETTINGS, SIGNUP_ENABLED: 'true' }, { token: makeToken([]), hash: 'request-access' });
    await page.headline('Your account has no access yet');
    expect(page.text()).toContain('The project team checks each request');
    expect(page.button('Request access')).toBeUndefined();
  });

  test('the form for an update asks for no phone numbers, right under the note', async () => {
    const table = makeTable();
    table.start();
    app.setHierarchyForTest({ HIERARCHY_ENABLED: 'true', STRUCTURE_TABLE: 'test-table' });
    open(SETTINGS, { token: makeToken(['secondary']), hash: 'site/KN/update', phone: true });
    const note = await page.until(() => page.$('.respond textarea'));
    app.setHierarchyForTest({});
    const help = page.$(`#${note.getAttribute('aria-describedby')}`);
    expect(help.textContent).toBe('Do not put phone numbers here.');
    expect(note.parentElement.nextElementSibling).toBe(help);
  });
});
