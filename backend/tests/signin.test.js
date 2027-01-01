const status = require('../../frontend/js/status.js');
const { createSignIn } = require('../../frontend/js/signin.js');

const NOW = Date.parse('2026-12-31T14:14:00+05:30');
const CONFIG = { authEnabled: true, signIn: {
  admin: { url: 'https://admin.example.com', clientId: 'admin-client' }, user: { url: 'https://users.example.com', clientId: 'user-client' }
} };

// ── A stand-in for the browser ────────────────────────
function makePage({ search = '', answers = {}, stored = {}, now = () => NOW } = {}) {
  const storage = new Map(Object.entries(stored));
  const page = {
    calls: [], storage, gone: null, address: null, now,
    location: { search, origin: 'https://site.example.com', pathname: '/', hash: '', assign: url => { page.gone = new URL(url); } },
    history: { replaceState: (_, __, url) => { page.address = url; } },
    session: { getItem: name => storage.get(name) ?? null, setItem: (name, value) => storage.set(name, value), removeItem: name => storage.delete(name) },
    fetch: async (url, options = {}) => {
      page.calls.push({ url, options });
      const [, answer] = Object.entries(answers).find(([part]) => url.includes(part)) || [null, { status: 404 }];
      const { status: code = 200, body = {} } = typeof answer === 'function' ? answer() : answer;
      return { ok: code < 400, status: code, json: async () => body };
    }
  };
  return page;
}
const pending = { agniSignIn: JSON.stringify({ state: 's1', verifier: 'v1', pool: 'user' }) };
const signedIn = (more = {}) => makePage({
  search: '?code=c1&state=s1', stored: pending, ...more, answers: {
    '/api/public/config': { body: CONFIG }, '/oauth2/token': { body: { access_token: 'fake-access', refresh_token: 'fake-refresh', expires_in: 900 } },
    '/api/me': { body: { role: 'secondary', site: null } }, ...more.answers
  }
});

describe('Dashboard sign-in', () => {
  test('with the switch off the page is the full dashboard and sends no token', async () => {
    const page = makePage({ answers: { '/api/public/config': { body: { authEnabled: false } }, '/api/sensor-data': {} } });
    const signIn = createSignIn(page);
    await signIn.ready();
    expect(signIn.view).toBe('full');
    expect(signIn.required).toBe(false);
    await signIn.fetch('/api/sensor-data');
    expect(page.calls.at(-1).options.headers).toEqual({});
  });

  test('a backend from before sign-in counts as switched off', async () => {
    const signIn = createSignIn(makePage());
    await signIn.ready();
    expect(signIn.view).toBe('full');
  });

  test('a server error is an error, not switched off', async () => {
    const signIn = createSignIn(makePage({ answers: { '/api/public/config': { status: 503 } } }));
    await expect(signIn.ready()).rejects.toThrow('503');
    expect(signIn.view).toBe('loading');
  });

  test('with the switch on a visitor gets the public view', async () => {
    const signIn = createSignIn(makePage({ answers: { '/api/public/config': { body: CONFIG } } }));
    await signIn.ready();
    expect(signIn.view).toBe('public');
  });

  test('signing in goes to the chosen pool with PKCE', async () => {
    const page = makePage({ answers: { '/api/public/config': { body: CONFIG } } });
    const signIn = createSignIn(page);
    await signIn.ready();
    await signIn.start('admin');
    const query = Object.fromEntries(page.gone.searchParams);
    expect(page.gone.origin + page.gone.pathname).toBe('https://admin.example.com/oauth2/authorize');
    expect(query).toMatchObject({ response_type: 'code', client_id: 'admin-client', redirect_uri: 'https://site.example.com/', scope: 'openid', code_challenge_method: 'S256' });
    const { state, verifier } = JSON.parse(page.storage.get('agniSignIn'));
    expect(query.state).toBe(state);
    expect(query.code_challenge).toBe(require('crypto').createHash('sha256').update(verifier).digest('base64url'));
  });

  test.each([['admin', 'full'], ['primary', 'full'], ['secondary', 'status'], ['landowner', 'status'], ['installer', 'installer']])(
    '%s gets the %s view', async (role, view) => {
      const signIn = createSignIn(signedIn({ answers: { '/api/me': { body: { role, site: null } } } }));
      await signIn.ready();
      expect(signIn.view).toBe(view);
    });

  test('an account without a role gets no view', async () => {
    const signIn = createSignIn(signedIn({ answers: { '/api/me': { status: 403 } } }));
    await signIn.ready();
    expect(signIn.view).toBe('none');
  });

  test('the code leaves the address and nothing is left in storage', async () => {
    const page = signedIn();
    await createSignIn(page).ready();
    expect(page.address).toBe('/');
    expect(page.storage.size).toBe(0);
  });

  test.each([['another state', '?code=c1&state=other'], ['a refused sign-in', '?error=access_denied&state=s1']])('%s is not a sign-in', async (_, search) => {
    const page = signedIn({ search });
    const signIn = createSignIn(page);
    await signIn.ready();
    expect(signIn.view).toBe('public');
    expect(page.calls.some(call => call.url.includes('token'))).toBe(false);
  });

  test('a token is renewed shortly before it expires, and sent in the header only', async () => {
    let now = NOW;
    const page = signedIn({ now: () => now, answers: { '/api/status': {} } });
    const signIn = createSignIn(page);
    await signIn.ready();
    const renewals = () => page.calls.filter(call => call.url.includes('/oauth2/token')).length;
    await signIn.fetch('/api/status');
    expect(renewals()).toBe(1);
    now += 880 * 1000;
    await signIn.fetch('/api/status');
    expect(renewals()).toBe(2);
    expect(page.calls.at(-1)).toEqual({ url: '/api/status', options: { headers: { Authorization: 'Bearer fake-access' } } });
  });

  test('a rejected token ends the session', async () => {
    const signIn = createSignIn(signedIn({ answers: { '/api/status': { status: 401 } } }));
    await signIn.ready();
    await expect(signIn.fetch('/api/status')).rejects.toThrow('401');
    await signIn.ready();
    expect(signIn.view).toBe('public');
  });

  test('a sign-in that can no longer be renewed ends the session', async () => {
    let now = NOW;
    let answer = { body: { access_token: 'fake-access', refresh_token: 'fake-refresh', expires_in: 900 } };
    const signIn = createSignIn(signedIn({ now: () => now, answers: { '/oauth2/token': () => answer } }));
    await signIn.ready();
    now += 3600 * 1000;
    answer = { status: 400 };
    await expect(signIn.fetch('/api/status')).rejects.toThrow('400');
    await signIn.ready();
    expect(signIn.view).toBe('public');
  });

  test('a short outage while renewing keeps the session', async () => {
    let now = NOW;
    let answer = { body: { access_token: 'fake-access', refresh_token: 'fake-refresh', expires_in: 900 } };
    const signIn = createSignIn(signedIn({ now: () => now, answers: { '/oauth2/token': () => answer } }));
    await signIn.ready();
    now += 3600 * 1000;
    answer = { status: 503 };
    await expect(signIn.fetch('/api/status')).rejects.toThrow('503');
    expect(signIn.view).toBe('status');
  });

  test('signing out ends the session at Cognito too', async () => {
    const page = signedIn();
    const signIn = createSignIn(page);
    await signIn.ready();
    signIn.end();
    expect(page.gone.href).toBe('https://users.example.com/logout?client_id=user-client&logout_uri=https%3A%2F%2Fsite.example.com%2F');
    expect(signIn.view).toBe('loading');
  });
});

describe('Limited views', () => {
  const site = (stage, more = {}) => ({ name: 'Knuckles Range', stage, lastUpdated: new Date(NOW - 5 * status.MINUTE).toISOString(), ...more });

  test.each([
    ['NORMAL', 'quiet', 'No sign of fire at Knuckles Range'], ['RAIN', 'quiet', 'Rain at Knuckles Range, no sign of fire'],
    ['ALERT', 'watch', 'Something to watch at Knuckles Range'], ['ELEVATED', 'fire', 'Warning signs at Knuckles Range'],
    ['CRITICAL', 'fire', 'Possible fire at Knuckles Range'], ['UNKNOWN', 'lost', 'No current readings from Knuckles Range']
  ])('public stage %s', (stage, theme, headline) => {
    expect(status.describePublic([site(stage)], NOW)).toMatchObject({ theme, headline, detail: 'Last updated at 2:09 pm.' });
  });

  test('the worst site leads, and an unknown one is never hidden by a quiet one', () => {
    const at = (...stages) => status.describePublic(stages.map((stage, i) => site(stage, { name: `Site ${i}` })), NOW).headline;
    expect(at('NORMAL', 'CRITICAL', 'UNKNOWN')).toBe('Possible fire at Site 1');
    expect(at('NORMAL', 'UNKNOWN')).toBe('No current readings from Site 1');
  });

  test('no site at all is not quiet', () => {
    expect(status.describePublic([], NOW)).toMatchObject({ theme: 'lost', headline: 'No readings yet' });
    expect(status.describePublic([site('UNKNOWN', { lastUpdated: null })], NOW).detail).toBe('No reading has arrived yet.');
  });

  const node = (nodeId, stage, online = true, siteId = 'KN') => ({ siteId, nodeId, stage, online });

  test.each([
    [[node(1, 'NORMAL'), node(2, 'NORMAL')], 'quiet', 'All quiet at the site'],
    [[node(1, 'NORMAL'), node(2, 'CRITICAL')], 'fire', 'Possible fire near Node 2'],
    [[node(1, 'NORMAL'), node(2, 'ALERT')], 'watch', 'Something to watch near Node 2'],
    [[node(1, 'NORMAL'), node(2, 'CRITICAL', false)], 'fire', 'Node 2 is silent, and was last at Critical'],
    [[node(1, 'ALERT'), node(2, 'NORMAL', false)], 'watch', 'Something to watch near Node 1'],
    [[node(1, 'NORMAL'), node(2, 'NORMAL', false)], 'lost', 'Node 2 is silent'],
    [[node(1, 'UNKNOWN', false)], 'lost', 'Node 1 is silent'],
    [[], 'lost', 'No nodes to show yet']
  ])('status level %#', (nodes, theme, headline) => {
    expect(status.describeStatusLevel(nodes)).toMatchObject({ theme, headline });
  });

  test('status level names the site when there are several', () => {
    expect(status.describeStatusLevel([node(1, 'NORMAL'), node(1, 'CRITICAL', true, 'AB')]).headline).toBe('Possible fire near Node 1 (AB)');
  });
});
