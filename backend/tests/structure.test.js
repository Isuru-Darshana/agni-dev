const S = require('../structure');
const seed = require('../structure.json');

const copy = () => JSON.parse(JSON.stringify(seed));
const HOUR = 3600 * 1000;
const NOW = Date.parse('2027-01-20T10:00:00Z');

// A node as server.js works it out from the sheet
const live = (site, nodeId, { stage = 'NORMAL', online = true, ago = 5 * 60000, reading = true } = {}) =>
  ({ site, nodeId, online, stage: reading ? stage : 'UNKNOWN', reading: reading ? { time: NOW - ago, riskScore: 12 } : null });
const tree = nodes => S.buildTree(S.merge(seed), nodes, NOW);
const site = (nodes, code = 'KN') => tree(nodes).sites.get(code);

describe('structure.json', () => {
  test('is valid and holds the two agreed sites, without node positions', () => {
    expect(() => S.validate(seed)).not.toThrow();
    const { regions, sites } = S.merge(seed);
    expect(regions.map(region => [region.name, region.mapPosition])).toEqual([['Knuckles Range', [7.4, 80.8]], ['Kundasale', [7.27, 80.69]]]);
    expect([...sites.keys()]).toEqual(['KN', 'KD']);
    expect(sites.get('KN').nodes.map(node => [node.node, node.place])).toEqual([[1, 'Near the main gate'], [2, 'Upper trail']]);
    expect([...sites.values()].flatMap(item => item.nodes).every(node => node.position === null)).toBe(true);
  });

  test.each([
    ['not an object', () => null, 'regions'],
    ['no regions', () => ({}), 'regions'],
    ['a region without an id', data => { delete data.regions[0].id; }, 'id'],
    ['an id with spaces', data => { data.regions[0].id = 'Knuckles Range'; }, 'id'],
    ['a region without a name', data => { data.regions[0].name = ''; }, 'name'],
    ['the same region twice', data => { data.regions[1].id = data.regions[0].id; }, 'twice'],
    ['a map position outside Sri Lanka', data => { data.regions[0].mapPosition = [51.5, 0]; }, 'mapPosition'],
    ['a map position with one number', data => { data.regions[0].mapPosition = [7.4]; }, 'mapPosition'],
    ['no villages list', data => { delete data.regions[0].villages; }, 'villages'],
    ['the same village twice', data => { data.regions[1].villages[0].id = 'gomara'; }, 'twice'],
    ['a lower-case site code', data => { data.regions[0].villages[0].sites[0].code = 'kn'; }, 'code'],
    ['a long site code', data => { data.regions[0].villages[0].sites[0].code = 'KNUCK'; }, 'code'],
    ['the bench test code', data => { data.regions[0].villages[0].sites[0].code = 'TEST'; }, 'code'],
    ['the same site twice', data => { data.regions[1].villages[0].sites[0].code = 'KN'; }, 'twice'],
    ['node 8', data => { data.regions[0].villages[0].sites[0].nodes[0].node = 8; }, 'node'],
    ['the same node twice', data => { data.regions[0].villages[0].sites[0].nodes[0].node = 2; }, 'twice'],
    ['a node without a place name', data => { delete data.regions[0].villages[0].sites[0].nodes[0].place; }, 'place'],
    ['a position without a height', data => { data.regions[0].villages[0].sites[0].nodes[0].position = [7.4, 80.8]; }, 'position']
  ])('%s stops the server with a clear error', (_, change, word) => {
    const data = copy();
    const result = change(data);
    expect(() => S.validate(result === undefined ? data : result)).toThrow(new RegExp(`structure\\.json.*${word}`));
  });

  test('a region may have no map position, and a node may have one', () => {
    const data = copy();
    data.regions[0].mapPosition = null;
    data.regions[0].villages[0].sites[0].nodes[0].position = [7.4, 80.8, 900];
    expect(() => S.validate(data)).not.toThrow();
    expect(S.merge(data).sites.get('KN').nodes[0].position).toEqual({ lat: 7.4, lon: 80.8, height: 900 });
  });
});

describe('Additions from the table', () => {
  const additions = [
    { type: 'NODE', site: 'AB', node: 1, place: 'By the well' }, { type: 'SITE', code: 'AB', villageId: 'rangala', name: 'Example site' },
    { type: 'VILLAGE', id: 'rangala', regionId: 'hills', name: 'Rangala' }, { type: 'REGION', id: 'hills', name: 'Hills', mapPosition: null }
  ];

  test('join the tree in any order, and leave the file as it was', () => {
    const before = JSON.stringify(seed);
    const merged = S.merge(seed, additions, [{ site: 'AB', node: 1, lat: 7.1, lon: 80.1, height: 50, savedAt: 'x' }]);
    expect(merged.regions).toHaveLength(3);
    expect(merged.sites.get('AB')).toMatchObject({ name: 'Example site', village: { name: 'Rangala' }, region: { name: 'Hills' } });
    expect(merged.sites.get('AB').nodes[0]).toMatchObject({ node: 1, place: 'By the well', position: { lat: 7.1, lon: 80.1, height: 50 } });
    expect(JSON.stringify(seed)).toBe(before);
  });

  test('never replace or remove what the file has', () => {
    const merged = S.merge(seed, [
      { type: 'REGION', id: 'knuckles-range', name: 'Other' }, { type: 'VILLAGE', id: 'gomara', regionId: 'kundasale', name: 'Other' },
      { type: 'SITE', code: 'KN', villageId: 'hathamuna', name: 'Other' }, { type: 'NODE', site: 'KN', node: 1, place: 'Other' }
    ]);
    expect(merged.regions).toHaveLength(2);
    expect(merged.sites.get('KN')).toMatchObject({ name: 'Lekha Resort', village: { id: 'gomara' } });
    expect(merged.sites.get('KN').nodes.map(node => node.place)).toEqual(['Near the main gate', 'Upper trail']);
  });

  test('without a parent are skipped', () => {
    const merged = S.merge(seed, [
      { type: 'VILLAGE', id: 'a', regionId: 'gone', name: 'A' }, { type: 'SITE', code: 'AB', villageId: 'gone', name: 'B' }, { type: 'NODE', site: 'ZZ', node: 1, place: 'C' }
    ], [{ site: 'ZZ', node: 1, lat: 7, lon: 80, height: 1 }]);
    expect([...merged.sites.keys()]).toEqual(['KN', 'KD']);
  });
});

describe('Roll-up', () => {
  test('the rank is normal, alert, no signal, elevated, critical', () => {
    expect(S.worstStage(['NORMAL', 'RAIN'])).toBe('NORMAL');
    expect(S.worstStage(['RAIN'])).toBe('RAIN');
    expect(S.worstStage(['ALERT', 'NO SIGNAL'])).toBe('NO SIGNAL');
    expect(S.worstStage(['ALERT', 'WAITING'])).toBe('WAITING');
    expect(S.worstStage(['WAITING', 'NO SIGNAL'])).toBe('NO SIGNAL');
    expect(S.worstStage(['NO SIGNAL', 'ELEVATED'])).toBe('ELEVATED');
    expect(S.worstStage(['ELEVATED', 'CRITICAL', 'NORMAL'])).toBe('CRITICAL');
  });

  test('the worst node decides the site, village and region', () => {
    const { regions } = tree([live('KN', 1), live('KN', 2, { stage: 'CRITICAL' }), live('KD', 1)]);
    expect(regions.map(region => region.stage)).toEqual(['CRITICAL', 'NORMAL']);
    expect(regions[0].villages[0]).toMatchObject({ stage: 'CRITICAL', worst: { site: 'KN', siteName: 'Lekha Resort', node: 2 } });
  });

  test('a silent node gives no signal, one that never reported gives waiting', () => {
    expect(site([live('KN', 1), live('KN', 2, { online: false, ago: 3 * HOUR })])).toMatchObject({ stage: 'NO SIGNAL', counts: { nodes: 2, nodesReporting: 1 } });
    expect(site([live('KN', 1)])).toMatchObject({ stage: 'WAITING', nodes: [{ state: 'REPORTING' }, { state: 'WAITING', lastCheckIn: null, lastStage: null }] });
    expect(site([live('KN', 1, { reading: false, online: false }), live('KN', 2)]).stage).toBe('WAITING');
  });

  test.each([['silent', { online: false, ago: 3 * HOUR }], ['silent in rain', { online: false, ago: 3 * HOUR, stage: 'RAIN' }], ['silent for weeks', { online: false, ago: 900 * HOUR }], ['waiting', null]])(
    'a region or village with a %s site is never all clear', (_, state) => {
      const { regions } = tree([live('KN', 1), live('KN', 2), ...(state ? [live('KD', 1, state)] : [])]);
      const [{ stage }] = [regions[1]];
      expect(['NORMAL', 'RAIN']).not.toContain(stage);
      expect(['NORMAL', 'RAIN']).not.toContain(regions[1].villages[0].stage);
      expect(regions[1].counts.sitesReporting).toBe(0);
    });

  test('a region, village or site with nothing in it is waiting, not all clear', () => {
    const merged = S.merge(seed, [{ type: 'REGION', id: 'r', name: 'R' }, { type: 'VILLAGE', id: 'v', regionId: 'r', name: 'V' }, { type: 'SITE', code: 'AB', villageId: 'v', name: 'S' }, { type: 'REGION', id: 'empty', name: 'E' }]);
    const { regions } = S.buildTree(merged, [], NOW);
    expect(regions[2]).toMatchObject({ stage: 'WAITING', worst: null, lastCheckIn: null });
    expect(regions[2].villages[0].sites[0].stage).toBe('WAITING');
    expect(regions[3].stage).toBe('WAITING');
  });

  test('a node that went silent at Elevated or Critical keeps that stage for a day', () => {
    const stageAfter = (stage, hours) => site([live('KN', 1), live('KN', 2, { stage, online: false, ago: hours * HOUR })]).stage;
    expect(stageAfter('CRITICAL', 3)).toBe('CRITICAL');
    expect(stageAfter('ELEVATED', 23)).toBe('ELEVATED');
    expect(stageAfter('CRITICAL', 25)).toBe('NO SIGNAL');
    expect(stageAfter('ALERT', 3)).toBe('NO SIGNAL');
  });

  test('a node at a known site that nobody added still counts while it is recent', () => {
    const found = site([live('KN', 1), live('KN', 2), live('KN', 5, { stage: 'CRITICAL' }), live('KN', 6, { online: false, ago: 200 * HOUR })]);
    expect(found.nodes.map(node => node.node)).toEqual([1, 2, 5]);
    expect(found.nodes[2]).toMatchObject({ place: null, position: null });
    expect(found.stage).toBe('CRITICAL');
  });

  test('other site codes go to unassigned and change no region', () => {
    const { regions, unassigned } = tree([live('KN', 1), live('KN', 2), live('OLD', 1, { stage: 'CRITICAL' }), live('UNKNOWN', 1), live('OLD', 2)]);
    expect(regions[0].stage).toBe('NORMAL');
    expect(unassigned.map(item => [item.code, item.nodes.length, item.stage])).toEqual([['OLD', 2, 'CRITICAL'], ['UNKNOWN', 1, 'NORMAL']]);
  });
});

describe('Distance', () => {
  test('is the haversine distance in metres', () => {
    expect(S.distanceMetres({ lat: 7, lon: 80 }, { lat: 7, lon: 80 })).toBe(0);
    expect(S.distanceMetres({ lat: 7, lon: 80 }, { lat: 8, lon: 80 })).toBeCloseTo(111195, -1);
    expect(S.distanceMetres({ lat: 7.1235, lon: 80.6543 }, { lat: 7.1241, lon: 80.6551 })).toBeCloseTo(110.6, 0);
  });
});
