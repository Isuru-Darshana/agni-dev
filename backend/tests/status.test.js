const status = require('../../frontend/js/status.js');

const MINUTE = 60 * 1000;
const NOW = Date.parse('2026-12-31T14:14:00+05:30');

const sheetTime = minutesAgo => {
  const d = new Date(NOW - minutesAgo * MINUTE + 330 * MINUTE);
  const two = n => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()} ${d.getUTCHours()}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
};
const row = (nodeId, minutesAgo, stageName = 'NORMAL', more = {}) => ({
  nodeId, timestamp: sheetTime(minutesAgo), online: true, stageName, riskScore: 8, interval: 15,
  pm25: 9, tempFused: 24.6, tempRate: 0, humidityFused: 78, humidityRate: 0, gasRatio: 0.96, soc: 87, rssi: -49,
  seq: 10000 - minutesAgo, ...more
});
const site = rows => status.describeSite(status.buildNodes(status.prepare(rows), NOW), NOW);

describe('Dashboard status rules', () => {
  test('all nodes normal is quiet', () => {
    expect(site([row(1, 5), row(2, 8)])).toMatchObject({ theme: 'quiet', headline: 'All quiet at the site' });
  });

  test('one critical node leads over a normal one', () => {
    expect(site([row(1, 5), row(2, 1, 'CRITICAL', { riskScore: 78 })]))
      .toMatchObject({ theme: 'fire', focus: 2, urgent: true, headline: 'Possible fire near Node 2' });
  });

  test('a node that goes silent at Critical stays a warning', () => {
    const result = site([row(1, 5), row(2, 50, 'CRITICAL', { interval: 5 })]);
    expect(result).toMatchObject({ theme: 'fire', focus: 2, headline: 'Node 2 went silent during a possible fire' });
  });

  test('that warning ends after 24 hours', () => {
    expect(site([row(1, 5), row(2, 25 * 60, 'CRITICAL')]).theme).toBe('lost');
  });

  test('a silent node is never reported as quiet', () => {
    expect(site([row(1, 5), row(2, 60)])).toMatchObject({ theme: 'lost', headline: 'Node 2 has gone silent' });
    expect(site([row(1, 5)])).toMatchObject({ theme: 'lost', headline: 'Node 2 hasn’t reported yet' });
  });

  test('all nodes silent is lost contact', () => {
    expect(site([row(1, 300, 'ALERT')])).toMatchObject({ theme: 'lost', headline: 'We’ve lost contact with the site' });
  });

  test('no rows at all is waiting, not quiet', () => {
    expect(site([])).toMatchObject({ theme: 'lost', headline: 'Waiting for the first reading' });
  });

  test.each([[34, true], [36, false]])('at 15 minutes, silent for %i min gives online %p', (age, online) => {
    expect(status.buildNodes(status.prepare([row(1, age)]), NOW)[0].online).toBe(online);
  });

  test.each([[124, true], [126, false]])('in rain, silent for %i min gives online %p', (age, online) => {
    expect(status.buildNodes(status.prepare([row(1, age, 'RAIN', { interval: 60 })]), NOW)[0].online).toBe(online);
  });

  test('rain is named, not treated as a fault', () => {
    expect(site([row(1, 50, 'RAIN', { interval: 60 }), row(2, 40, 'RAIN', { interval: 60 })]))
      .toMatchObject({ theme: 'quiet', headline: 'Rain at the site, no sign of fire' });
  });

  test('offline rows with zeros do not replace the last reading', () => {
    const [node] = status.buildNodes(status.prepare([row(1, 20), row(1, 2, 'NORMAL', { online: false, tempFused: 0 })]), NOW);
    expect(node.online).toBe(false);
    expect(node.reading.tempFused).toBe(24.6);
  });

  test.each([[24.9, 'Normal'], [25, 'Alert'], [49.9, 'Alert'], [50, 'Elevated'], [74.9, 'Elevated'], [75, 'Critical']])(
    'an unknown stage with score %p counts as %s', (riskScore, name) => {
      expect(status.stageOf({ stageName: '???', riskScore }).name).toBe(name);
    });

  test('the stage a node reports wins over the score', () => {
    expect(status.stageOf({ stageName: 'CRITICAL', riskScore: 10 }).name).toBe('Critical');
  });

  test('bench node 99 is ignored', () => {
    expect(site([row(1, 5), row(2, 5), row(99, 1, 'CRITICAL')]).theme).toBe('quiet');
  });

  test('merge keeps the last reading of a node missing from the fresh rows', () => {
    const kept = status.prepare([row(1, 3000), row(1, 2000), row(2, 2000), row(2, 30)]);
    const merged = status.merge(kept, status.prepare([row(2, 5)]), NOW - status.DAY);
    expect(merged.map(r => [r.nodeId, Math.round((NOW - r.time) / MINUTE)])).toEqual([[1, 2000], [2, 30], [2, 5]]);
  });

  test('a reading uploaded again does not count as a new check-in', () => {
    const first = row(1, 40);
    const rows = status.merge([], status.prepare([first, { ...first, timestamp: sheetTime(20) }, { ...first, timestamp: sheetTime(1) }]), NOW - status.DAY);
    const [node] = status.buildNodes(rows, NOW);
    expect(rows).toHaveLength(1);
    expect(node.online).toBe(false);
    expect(status.formatTime(node.reading.time, NOW)).toBe('1:34 pm');
  });

  test('repeats are still recognised when the 24 hour window moves past the first copy', () => {
    const first = row(1, 1500);
    const rows = status.merge(status.prepare([first]), status.prepare([{ ...first, timestamp: sheetTime(5) }]), NOW - status.DAY);
    expect(status.buildNodes(rows, NOW)[0].online).toBe(false);
  });

  test('a new sequence number with the same values is a new reading', () => {
    const rows = status.merge([], status.prepare([row(1, 20, 'NORMAL', { seq: 1 }), row(1, 5, 'NORMAL', { seq: 2 })]), NOW - status.DAY);
    expect(rows).toHaveLength(2);
  });

  test('battery 255 is unknown, not 255%', () => {
    const [node] = status.buildNodes(status.prepare([row(1, 5, 'NORMAL', { soc: 255 })]), NOW);
    expect(status.describeEquipment(node, NOW)[0].value).toBe('Unknown');
  });

  test('events list stage changes and silences, newest first', () => {
    const rows = status.prepare([row(2, 400), row(2, 200), row(2, 190, 'ALERT'), row(2, 180, 'CRITICAL')]);
    expect(status.listEvents(rows, NOW).map(e => e.text)).toEqual([
      'Last reading from Node 2, at Critical. Silent since then.',
      'Node 2 went up to Critical.',
      'Node 2 went up to Alert.',
      'Node 2 is reporting again, at Normal.',
      'Last reading from Node 2 before it went silent.'
    ]);
  });

  test('missing battery and signal are unknown, not zero', () => {
    const [node] = status.buildNodes(status.prepare([row(1, 5, 'NORMAL', { soc: null, rssi: 0 })]), NOW);
    expect(status.describeEquipment(node, NOW).slice(0, 2).map(r => r.value)).toEqual(['Unknown', 'Unknown']);
  });

  test('times are shown in Sri Lanka time', () => {
    expect(status.formatTime(NOW, NOW)).toBe('2:14 pm');
  });

  // ── Whole site ──────────────────────────────────────
  const nodesOf = rows => status.buildNodes(status.merge([], status.prepare(rows), 0), NOW);

  test('the highest node sets the site stage, not the average', () => {
    const nodes = nodesOf([row(1, 5), row(2, 1, 'CRITICAL', { riskScore: 78 })]);
    expect(status.describeSiteRisk(nodes)).toBe('The site is at Critical because of Node 2, its highest node.');
    expect(status.siteFigures(nodes)[0]).toEqual({ name: 'Fire risk', highest: '78', average: '43', lowest: '8' });
  });

  test('silent nodes are left out of the site figures', () => {
    expect(status.siteFigures(nodesOf([row(1, 5), row(2, 90, 'NORMAL', { riskScore: 20 })]))[0].highest).toBe('8');
    expect(status.siteFigures(nodesOf([row(1, 90)]))).toEqual([]);
  });

  test('nodes are listed worst first, and one lost at Critical stays on top', () => {
    const nodes = nodesOf([row(1, 5), row(3, 5, 'ALERT', { riskScore: 30 }), row(4, 60, 'CRITICAL', { riskScore: 80 })]);
    expect(status.sortByRisk(nodes).map(n => n.id)).toEqual([4, 3, 1, 2]);
    expect(status.describeSiteRisk(nodes)).toBe('Node 4 went silent at Critical. That is the last known risk there.');
  });

  // ── Alerts ──────────────────────────────────────────
  const alertsOf = rows => {
    const merged = status.merge([], status.prepare(rows), 0);
    return status.listAlerts(merged, status.buildNodes(merged, NOW), NOW, NOW - 7 * status.DAY);
  };

  test('one event is one alert, with its highest values and duration', () => {
    const alerts = alertsOf([
      row(1, 5), row(2, 95), row(2, 80, 'ALERT', { riskScore: 30 }), row(2, 70, 'CRITICAL', { riskScore: 78, pm25: 345 }),
      row(2, 60, 'ALERT', { riskScore: 27 }), row(2, 50), row(2, 35), row(2, 20), row(2, 5)
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      title: 'Possible fire near Node 2', open: false, lasted: 'Lasted 30 min',
      detail: 'Reached Critical. Highest risk 78, highest smoke 345 µg/m³.'
    });
  });

  test('an alert stays open while the node is still at that stage', () => {
    expect(alertsOf([row(1, 5), row(2, 12, 'ALERT', { riskScore: 30 })])[0]).toMatchObject({ open: true, type: 'fire', lasted: '12 min so far' });
  });

  test('a node lost at Critical has two open alerts, fire first', () => {
    const alerts = alertsOf([row(1, 5), row(2, 60, 'CRITICAL', { riskScore: 80 })]);
    expect(alerts.map(a => [a.type, a.open])).toEqual([['fire', true], ['silent', true]]);
  });

  test('silences and low batteries are alerts', () => {
    const alerts = alertsOf([row(1, 300), row(1, 200), row(1, 190, 'NORMAL', { soc: 25 }), row(1, 170, 'NORMAL', { soc: 90 }),
      ...[140, 110, 80, 50, 20].map(m => row(1, m))]);
    expect(alerts.map(a => [a.title, a.open])).toEqual([
      ['Node 2 hasn’t reported yet', true], ['Node 1 battery was low', false], ['Node 1 went silent', false]
    ]);
  });

  test('a quiet site has no alerts', () => {
    expect(alertsOf([row(1, 5), row(2, 5)])).toEqual([]);
  });

  // ── History ─────────────────────────────────────────
  test('days start at midnight in Sri Lanka', () => {
    expect(new Date(status.startOfDay(NOW)).toISOString()).toBe('2026-12-30T18:30:00.000Z');
  });

  test('the daily summary gives the highest values and the silences of each day', () => {
    const today = 14 * 60 + 14; // minutes since midnight
    const rows = status.prepare([
      row(1, today + 60, 'ALERT', { riskScore: 30, pm25: 140 }), row(1, today + 30), row(1, today - 60), row(1, 20, 'NORMAL', { tempFused: 30 })
    ]);
    const days = status.dailySummary(rows, NOW - 2 * status.DAY, NOW);
    expect(days[0]).toMatchObject({ risk: 8, temperature: [25, 30], silent: 'Node 1 for 13 h 54 min' });
    expect(days[1]).toMatchObject({ risk: 30, smoke: 140, silent: 'Node 1 for 30 min' });
    expect(days[1].stage.name).toBe('Alert');
    expect(days[2]).toMatchObject({ risk: null, silent: 'No readings' });
  });

  test('the CSV has one line per reading and leaves an unknown battery empty', () => {
    const lines = status.toCsv(status.prepare([row(1, 5, '=HYPERLINK("x")', { soc: null }), row(2, 5, 'NORMAL', { online: false })])).split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('2026-12-31 14:09:00,1,Normal,8,9,,24.6,78,0.96,,-49,15');
  });
});
