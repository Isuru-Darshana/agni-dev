const R = require('../../frontend/js/regions.js');
const status = require('../../frontend/js/status.js');
const { createSignIn } = require('../../frontend/js/signin.js');

const NOW = Date.parse('2027-01-20T10:49:00+05:30');
const ago = minutes => new Date(NOW - minutes * 60000).toISOString();
const worst = (stage, state = 'REPORTING', more = {}) => ({ site: 'KN', siteName: 'Lekha Resort', node: 2, stage, state, ...more });
const item = (stage, more = {}) => ({ id: 'a', name: 'Gomara', stage, lastCheckIn: ago(5), worst: worst(stage, { 'NO SIGNAL': 'SILENT', WAITING: 'WAITING' }[stage]), counts: {}, ...more });
const place = (location, stage, state = 'REPORTING') => ({ location, place: 'Upper trail', stage, state });
const statusSite = (stage, locations, more = {}) => ({
  level: 'status', stage, locations, lastCheckIn: locations.some(one => one.state !== 'WAITING') ? ago(3) : null, counts: { nodes: locations.length, nodesReporting: locations.filter(one => one.state === 'REPORTING').length }, ...more
});

describe('Map', () => {
  test('places a region with the agreed projection, as a share of the map', () => {
    const { left, top } = R.project([7.4, 80.8]);
    expect(left).toBeCloseTo((80.8 - 79.6) * 97.6 / 229, 5);
    expect(top).toBeCloseTo((9.95 - 7.4) * 97.6 / 400, 5);
  });

  test('the outline stays inside its box', () => {
    const numbers = R.LK_PATH.match(/-?[\d.]+/g).map(Number);
    expect(Math.max(...numbers.filter((_, i) => i % 2 === 0))).toBeLessThanOrEqual(229);
    expect(Math.max(...numbers.filter((_, i) => i % 2))).toBeLessThanOrEqual(400);
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
  });

  test('neighbours get their names on opposite sides, and a region without a position goes to the list', () => {
    const { dots, unplaced } = R.layoutMap([{ id: 'k', mapPosition: [7.4, 80.8] }, { id: 'd', mapPosition: [7.27, 80.69] }, { id: 'n', mapPosition: null }]);
    expect(dots.map(dot => [dot.region.id, dot.side])).toEqual([['k', 'right'], ['d', 'left']]);
    expect(unplaced.map(region => region.id)).toEqual(['n']);
  });
});

describe('Lists', () => {
  test.each([['CRITICAL', 'fire'], ['ELEVATED', 'fire'], ['ALERT', 'watch'], ['NO SIGNAL', 'lost'], ['WAITING', 'lost'], ['NORMAL', 'quiet'], ['RAIN', 'quiet']])('%s has the %s scene', (stage, theme) => {
    expect(R.themeOf(stage)).toBe(theme);
  });

  test('the heading counts what needs a look and names the worst', () => {
    expect(R.describeList('region', [item('NORMAL'), item('CRITICAL')], true)).toEqual({
      theme: 'fire', urgent: true, headline: '1 of 2 regions need a look', detail: 'Node KN-02 at Lekha Resort shows very strong signs of fire.'
    });
    expect(R.describeList('village', [item('ELEVATED')], false).detail).toBe('Location 2 at Lekha Resort shows strong signs of fire.');
    expect(R.describeList('site', [item('ALERT')], false)).toMatchObject({ theme: 'watch', urgent: false, detail: 'Location 2 at Lekha Resort shows early signs. Keep an eye on it.' });
  });

  test('silent and waiting are never all clear', () => {
    for (const stage of ['NO SIGNAL', 'WAITING']) {
      const text = R.describeList('region', [item('NORMAL'), item(stage)], false);
      expect(text).toMatchObject({ theme: 'lost', headline: '1 of 2 regions need a look' });
      expect(text.detail).toMatch(/cannot say it is safe|not the same as all clear/);
    }
    expect(R.describeList('region', [item('WAITING', { worst: null })], false).detail).toMatch(/nothing.*all clear/i);
  });

  test('a node that went silent during a fire says so', () => {
    expect(R.describeWorst(worst('CRITICAL', 'SILENT'), true)).toBe('Node KN-02 at Lekha Resort went silent at Critical. The fire may have reached it.');
  });

  test('all clear, and nothing at all', () => {
    expect(R.describeList('region', [item('NORMAL'), item('RAIN')], true)).toEqual({ theme: 'quiet', urgent: false, headline: 'All regions are quiet', detail: 'Every site has checked in and the fire risk is low.' });
    expect(R.describeList('village', [], true)).toMatchObject({ theme: 'lost', headline: 'No villages yet' });
  });

  test('worst first', () => {
    const order = ['NORMAL', 'NO SIGNAL', 'ALERT', 'CRITICAL', 'ELEVATED'].map(stage => item(stage));
    expect(R.sortByStage(order).map(one => one.stage)).toEqual(['CRITICAL', 'ELEVATED', 'NO SIGNAL', 'ALERT', 'NORMAL']);
  });

  test('visitors get a general picture and the emergency number', () => {
    expect(R.describePublicRegions([item('NORMAL'), item('ELEVATED')])).toMatchObject({ headline: '1 of 2 regions need attention', detail: 'If you see fire or smoke, call 119. This page shows a general picture only.' });
    expect(R.describePublicRegions([item('NORMAL')]).headline).toBe('No region needs attention');
    expect(R.describePublicRegions([item('NORMAL'), item('NO SIGNAL')])).toMatchObject({ theme: 'lost', headline: '1 of 2 regions need attention' });
    expect(R.describePublicRegions([]).theme).toBe('lost');
  });
});

describe('Site page', () => {
  test('status level speaks of locations and has no number', () => {
    const text = R.describeSite(statusSite('CRITICAL', [place(1, 'NORMAL'), place(2, 'CRITICAL')]), NOW);
    expect(text).toEqual({ theme: 'fire', urgent: true, headline: 'Possible fire near Location 2', detail: 'Send someone to check now, and keep a clear way out.' });
  });

  test('full level speaks of nodes and gives the risk', () => {
    const nodes = [{ node: 2, stage: 'ELEVATED', state: 'REPORTING', readings: { riskScore: 55.4 } }];
    expect(R.describeSite({ level: 'full', stage: 'ELEVATED', nodes, counts: { nodes: 1, nodesReporting: 1 } }, NOW)).toMatchObject({
      headline: 'Warning signs near Node 2', detail: 'The fire risk is 55 out of 100. Send someone to check the area.'
    });
  });

  test.each([
    ['ALERT', [place(1, 'ALERT')], 'Something to watch near Location 1', /keep an eye/, 'watch'],
    ['CRITICAL', [place(1, 'CRITICAL', 'SILENT')], 'Location 1 went silent during a possible fire', /may have reached it/, 'fire'],
    ['NO SIGNAL', [place(1, 'NORMAL'), place(2, 'NO SIGNAL', 'SILENT')], 'Location 2 has gone silent', /cannot say it is safe/, 'lost'],
    ['NO SIGNAL', [place(1, 'NO SIGNAL', 'SILENT')], 'We’ve lost contact with the site', /No location has reported for 3 minutes/, 'lost'],
    ['WAITING', [place(1, 'NORMAL'), place(2, 'WAITING', 'WAITING')], 'Location 2 hasn’t reported yet', /cannot say it is safe/, 'lost'],
    ['WAITING', [place(1, 'WAITING', 'WAITING')], 'Waiting for the first reading', /not the same as all clear/, 'lost'],
    ['WAITING', [], 'Waiting for the first reading', /not the same as all clear/, 'lost'],
    ['NORMAL', [place(1, 'NORMAL')], 'All quiet at the site', /checked in on time/, 'quiet'],
    ['RAIN', [place(1, 'RAIN')], 'Rain at the site, no sign of fire', /checked in on time/, 'quiet']
  ])('%s with %j', (stage, locations, headline, detail, theme) => {
    const text = R.describeSite(statusSite(stage, locations), NOW);
    expect(text).toMatchObject({ headline, theme, detail: expect.stringMatching(detail) });
  });

  test('a landowner reads who is coming', () => {
    const response = (role, state, minutes = 5) => ({ role, roleName: 'Police or fire brigade', organisation: 'Fire brigade, Gomara', state, time: ago(minutes) });
    expect(R.describeHelp([response('landowner', 'Seen'), response('secondary', 'On the way')], NOW)).toBe('Fire brigade, Gomara: on the way, 10:44 am.');
    expect(R.describeHelp([{ ...response('secondary', 'Seen'), organisation: null }], NOW)).toBe('Police or fire brigade: seen, 10:44 am.');
    expect(R.describeHelp([response('landowner', 'Seen')], NOW)).toBe('');
    expect(R.describeHelp([response('secondary', 'Arrived', 60 * 25)], NOW)).toBe('');
  });
});

describe('Responses', () => {
  test('landowners have four states, the others six', () => {
    expect(R.statesFor('landowner')).toEqual([['Seen', 'Seen'], ['Fire confirmed', 'Fire confirmed'], ['False alarm', 'False alarm'], ['Arrived', 'Help has arrived']]);
    expect(R.statesFor('secondary').map(([state]) => state)).toEqual(['Seen', 'On the way', 'Arrived', 'Fire confirmed', 'False alarm', 'Handed over']);
  });

  test('the log says who, and that a landowner saw help arrive', () => {
    expect(R.describeResponse({ role: 'landowner', roleName: 'Landowner', organisation: null, state: 'Arrived', note: '', time: ago(0) }, NOW)).toEqual({ time: '10:49 am', title: 'Help has arrived', who: 'Landowner', note: '' });
    expect(R.describeResponse({ role: 'secondary', roleName: 'Police or fire brigade', organisation: 'Police, Gomara', state: 'Arrived', note: 'x', time: ago(0) }, NOW)).toMatchObject({ title: 'Arrived', who: 'Police, Gomara', note: 'x' });
  });
});

describe('Positions', () => {
  test('history entries', () => {
    const entry = { lat: 7.1241, lon: 80.6551, height: 1112, roleName: 'Project team', time: ago(0) };
    expect(R.describePosition({ ...entry, first: true, distanceMetres: null })).toBe('set to 7.1241, 80.6551, 1112 m by Project team. First position.');
    expect(R.describePosition({ ...entry, first: false, distanceMetres: 12 })).toBe('set to 7.1241, 80.6551, 1112 m by Project team. Moved 12 m from the old position.');
  });

  test('numbers are read from text, and anything else is left for the server to refuse', () => {
    expect(R.toNumber(' 7.1235 ')).toBe(7.1235);
    expect(R.toNumber('80,6543')).toBe(80.6543);
    expect(R.toNumber('')).toBeNull();
    expect(R.toNumber('north')).toBeNull();
  });
});

describe('Which page an address opens', () => {
  test.each([
    ['', 'secondary', { name: 'regions' }], ['regions', null, { name: 'regions' }], ['region/knuckles-range', 'primary', { name: 'region', id: 'knuckles-range' }],
    ['village/gomara', 'secondary', { name: 'village', id: 'gomara' }], ['site/KN', 'admin', { name: 'site', id: 'KN' }], ['site/KN/update', 'secondary', { name: 'update', id: 'KN' }],
    ['site/KN/sent', 'secondary', { name: 'sent', id: 'KN' }], ['updates', 'secondary', { name: 'updates' }], ['structure', 'admin', { name: 'structure' }],
    ['', 'landowner', { name: 'site', id: 'KN' }], ['region/knuckles-range', 'landowner', { name: 'site', id: 'KN' }], ['site/KD', 'landowner', { name: 'site', id: 'KN' }],
    ['', 'installer', { name: 'positions' }], ['structure', 'installer', { name: 'positions' }], ['structure', 'primary', { name: 'regions' }],
    ['region/knuckles-range', null, { name: 'regions' }], ['site/<b>', 'admin', { name: 'regions' }], ['updates', null, { name: 'regions' }],
    ['live', 'primary', null], ['history', 'admin', null], ['about', 'landowner', null], ['about', null, null], ['live', 'secondary', { name: 'regions' }], ['alerts', 'installer', { name: 'positions' }]
  ])('#%s for %s', (hash, role, expected) => {
    expect(R.findPage(hash, { role, site: 'KN', full: ['admin', 'primary'].includes(role) })).toEqual(expected);
  });

  test('with sign-in off the older pages stay open, and the map is public', () => {
    expect(R.findPage('live', { role: null, full: true })).toBeNull();
    expect(R.findPage('site/KN', { role: null, full: true })).toEqual({ name: 'regions' });
  });
});

describe('Live page with a known structure', () => {
  afterEach(() => status.SETTINGS.EXPECTED_BY_SITE.clear());

  test('expects the nodes of each site instead of nodes 1 and 2 everywhere', () => {
    const rows = status.prepare(['KN', 'KD'].map((siteId, i) => ({ siteId, nodeId: 1, timestamp: ago(5 + i), online: true, stageName: 'NORMAL', riskScore: 5, seq: 1 })));
    expect(status.buildNodes(rows, NOW).map(node => node.key)).toEqual(['KD 1', 'KD 2', 'KN 1', 'KN 2']);
    status.SETTINGS.EXPECTED_BY_SITE.set('KN', [1, 2]).set('KD', [1]);
    expect(status.buildNodes(rows, NOW).map(node => node.key)).toEqual(['KD 1', 'KN 1', 'KN 2']);
  });
});

describe('Sign-in tells the page about the structure', () => {
  const makePage = config => createSignIn({
    location: { search: '', origin: 'https://x.example.com', pathname: '/', hash: '' }, history: {}, session: { getItem: () => null }, now: () => NOW,
    fetch: async (url, options) => ({ ok: true, status: 200, options, json: async () => config })
  });

  test('only when the backend says so', async () => {
    const off = makePage({ authEnabled: false });
    expect(off.hierarchy).toBe(false);
    await off.ready();
    expect(off.hierarchy).toBe(false);
    const on = makePage({ authEnabled: false, hierarchyEnabled: true });
    await on.ready();
    expect([on.hierarchy, on.role, on.site]).toEqual([true, null, null]);
  });

  test('a write is sent as JSON', async () => {
    const page = makePage({ authEnabled: false, hierarchyEnabled: true });
    const { options } = await page.fetch('/api/sites/KN/responses', { state: 'Seen' });
    expect(options).toEqual({ method: 'POST', body: '{"state":"Seen"}', headers: { 'Content-Type': 'application/json' } });
  });
});
