process.env.NODE_ENV = 'test';
process.env.READY_TIMEOUT_MS = '50';
process.env.SHEET_CACHE_MS = '0'; // Each test mocks its own sheet rows

const request = require('supertest');

// ── Header rows copied from the real spreadsheet ──────
const mockHeaders = {
  NodeData: [
    'Timestamp', 'Node ID', 'Online', 'T680 (°C)', 'H680 (%)', 'P680 (hPa)',
    'Gas R (Ω)', 'T280 (°C)', 'H280 (%)', 'P280 (hPa)', 'PM2.5 (µg/m³)',
    'PM10 (µg/m³)', 'Temp Fused (°C)', 'Humidity Fused (%)',
    'Pressure Fused (hPa)', 'Gas Ratio', 'Risk Score', 'Fire Stage',
    'Stage Name', 'Temp Rate (°C/min)', 'Humidity Rate (%/min)',
    'Gas Rate (Ω/min)', 'SOC (%)', 'RSSI (dBm)', 'Interval (min)',
    'Packets', 'Missed', 'Seq', 'Wind (m/s)', 'Wind Gust (m/s)', 'Site ID'
  ],
  AggregateData: [
    'Timestamp', 'Total Nodes', 'Online', 'Offline',
    'Temp Avg', 'Temp Min', 'Temp Max', 'Temp Spread',
    'Humidity Avg', 'Humidity Min', 'Humidity Max', 'Humidity Spread',
    'Pressure Avg', 'Pressure Min', 'Pressure Max', 'Pressure Spread',
    'PM2.5 Avg', 'PM2.5 Min', 'PM2.5 Max', 'PM2.5 Spread',
    'PM10 Avg', 'PM10 Min', 'PM10 Max',
    'Gas Ratio Avg', 'Gas Ratio Min', 'Gas Ratio Max',
    'Risk Avg', 'Risk Max', 'Fire Stage', 'Stage Name',
    'Normal Count', 'Alert Count', 'Elevated Count', 'Critical Count',
    'Rain Count', 'Total SOC', 'Total Packets', 'Total Missed', 'Site ID'
  ],
  Alerts: [
    'Timestamp', 'Node ID', 'Alert Type', 'Fire Stage', 'Stage Name',
    'Risk Score', 'PM2.5', 'Gas Ratio', 'Status', 'Details', 'Site ID'
  ]
};

// ── Mock google-auth-library ──────────────────────────
jest.mock('google-auth-library', () => ({
  JWT: jest.fn().mockImplementation(() => ({}))
}));

// ── Mock Google Sheets ────────────────────────────────
jest.mock('google-spreadsheet', () => ({
  GoogleSpreadsheet: jest.fn().mockImplementation(() => ({
    useServiceAccountAuth: jest.fn().mockResolvedValue(true),
    loadInfo: jest.fn().mockResolvedValue(true),
    title: 'AGNI GUARD Test Sheet',
    sheetsByIndex: [
      {
        getRows: jest.fn().mockResolvedValue([
          { Timestamp: '46013', 'Event Type': 'TEST', Details: 'test' }
        ])
      },
      {
        title: 'NodeData',
        loadHeaderRow: jest.fn().mockResolvedValue(true),
        headerValues: mockHeaders.NodeData,
        getRows: jest.fn().mockResolvedValue([
          {
            'Timestamp':              '2024-01-01 10:00:00',
            'Node ID':                '1',
            'Online':                 'Online',
            'T680 (°C)':              '31.2',
            'H680 (%)':               '58.4',
            'P680 (hPa)':             '956.31',
            'Gas R (Ω)':              '40.11',
            'T280 (°C)':              '29.9',
            'H280 (%)':               '55.5',
            'P280 (hPa)':             '955.85',
            'PM2.5 (µg/m³)':          '20.0',
            'PM10 (µg/m³)':           '22.0',
            'Temp Fused (°C)':        '30.3',
            'Humidity Fused (%)':     '56.4',
            'Pressure Fused (hPa)':   '956.08',
            'Gas Ratio':              '0.39',
            'Risk Score':             '22.5',
            'Fire Stage':             '0',
            'Stage Name':             'NORMAL',
            'Temp Rate (°C/min)':     '0.5',
            'Humidity Rate (%/min)':  '-0.3',
            'Gas Rate (Ω/min)':       '-100.0',
            'SOC (%)':                '54.0',
            'RSSI (dBm)':             '-48',
            'Interval (min)':         '5.0'
          }
        ])
      },
      {
        title: 'AggregateData',
        loadHeaderRow: jest.fn().mockResolvedValue(true),
        headerValues: mockHeaders.AggregateData,
        getRows: jest.fn().mockResolvedValue([
          {
            'Timestamp':        '2024-01-01 10:00:00',
            'Total Nodes':      '6',
            'Online':           '5',
            'Offline':          '1',
            'Temp Avg':         '30.3',
            'Humidity Avg':     '56.4',
            'PM2.5 Avg':        '20.0',
            'Gas Ratio Avg':    '0.39',
            'Risk Avg':         '22.5',
            'Risk Max':         '45.0',
            'Fire Stage':       '0',
            'Stage Name':       'NORMAL',
            'Normal Count':     '4',
            'Alert Count':      '1',
            'Elevated Count':   '0',
            'Critical Count':   '0'
          }
        ])
      },
      {
        title: 'Alerts',
        loadHeaderRow: jest.fn().mockResolvedValue(true),
        headerValues: mockHeaders.Alerts,
        getRows: jest.fn().mockResolvedValue([
          {
            'Timestamp':    '2024-01-01 10:00:00',
            'Node ID':      '1',
            'Alert Type':   'LOW_GAS',
            'Details':      'Node 1 Gas=0.38'
          }
        ])
      }
    ]
  }))
}));

const app = require('../server');

// ── Enable test mode ──────────────────────────────────
beforeAll(() => {
  app.setTestMode();
});

// ── Test Suites ───────────────────────────────────────
describe('AGNI GUARD Backend API', () => {

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ── Health Endpoint ─────────────────────────────────
  describe('Health Endpoint', () => {
    test('GET /health returns 200', async () => {
      const res = await request(app).get('/health');
      expect(res.statusCode).toBe(200);
    });

    test('GET /health returns ok status', async () => {
      const res = await request(app).get('/health');
      expect(res.body).toHaveProperty('status', 'ok');
      expect(res.body).toHaveProperty('service', 'agni-guard-backend');
    });

    test('GET /health returns timestamp', async () => {
      const res = await request(app).get('/health');
      expect(res.body).toHaveProperty('timestamp');
      expect(typeof res.body.timestamp).toBe('string');
    });

    test('GET /health returns sheets status', async () => {
      const res = await request(app).get('/health');
      expect(res.body).toHaveProperty('sheets');
    });
  });

  // ── Sensor Data ─────────────────────────────────────
  describe('GET /api/sensor-data', () => {
    test('returns 200', async () => {
      const res = await request(app).get('/api/sensor-data');
      expect(res.statusCode).toBe(200);
    });

    test('returns array', async () => {
      const res = await request(app).get('/api/sensor-data');
      expect(Array.isArray(res.body)).toBe(true);
    });

    test('has correct sensor fields', async () => {
      const res = await request(app).get('/api/sensor-data');
      const reading = res.body[0];
      expect(reading).toHaveProperty('nodeId');
      expect(reading).toHaveProperty('tempFused');
      expect(reading).toHaveProperty('humidityFused');
      expect(reading).toHaveProperty('gasRatio');
      expect(reading).toHaveProperty('riskScore');
      expect(reading).toHaveProperty('stageName');
    });

    test('values are numbers not strings', async () => {
      const res = await request(app).get('/api/sensor-data');
      const reading = res.body[0];
      expect(typeof reading.tempFused).toBe('number');
      expect(typeof reading.riskScore).toBe('number');
    });

    test('has both BME680 and BME280 readings', async () => {
      const res = await request(app).get('/api/sensor-data');
      const reading = res.body[0];
      expect(reading).toHaveProperty('temp680');
      expect(reading).toHaveProperty('temp280');
      expect(reading).toHaveProperty('tempFused');
    });

    test('online status is boolean', async () => {
      const res = await request(app).get('/api/sensor-data');
      expect(typeof res.body[0].online).toBe('boolean');
    });

    test('has battery and signal fields', async () => {
      const res = await request(app).get('/api/sensor-data');
      const reading = res.body[0];
      expect(reading).toHaveProperty('soc');
      expect(reading).toHaveProperty('rssi');
    });

    test('fire stage is valid number', async () => {
      const res = await request(app).get('/api/sensor-data');
      expect(typeof res.body[0].fireStage).toBe('number');
      expect(res.body[0].fireStage).toBeGreaterThanOrEqual(0);
    });

    test('risk score is within valid range 0-100', async () => {
      const res = await request(app).get('/api/sensor-data');
      expect(res.body[0].riskScore).toBeGreaterThanOrEqual(0);
      expect(res.body[0].riskScore).toBeLessThanOrEqual(100);
    });

    test('has rate of change fields', async () => {
      const res = await request(app).get('/api/sensor-data');
      const reading = res.body[0];
      expect(reading).toHaveProperty('tempRate');
      expect(reading).toHaveProperty('humidityRate');
      expect(reading).toHaveProperty('gasRate');
    });

    test('has particulate matter fields', async () => {
      const res = await request(app).get('/api/sensor-data');
      const reading = res.body[0];
      expect(reading).toHaveProperty('pm25');
      expect(reading).toHaveProperty('pm10');
    });
  });

  // ── Readiness Endpoint ──────────────────────────────
  describe('GET /ready', () => {
    afterEach(() => {
      app.setTestMode(true);
    });

    test('returns 200 when Google Sheets responds', async () => {
      app.setTestMode(true);
      const { loadInfo } = app.getDoc();
      const res = await request(app).get('/ready');
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ status: 'ready', sheets: 'reachable' });
      expect(loadInfo).toHaveBeenCalledTimes(1);
    });

    test('returns 503 before sheets are initialised', async () => {
      app.setTestMode(false);
      const res = await request(app).get('/ready');
      expect(res.statusCode).toBe(503);
      expect(res.body).toHaveProperty('sheets', 'connecting');
    });

    test('returns 503 without error details when Google Sheets fails', async () => {
      app.setTestMode(true);
      app.getDoc().loadInfo.mockRejectedValueOnce(new Error('internal detail'));
      const res = await request(app).get('/ready');
      expect(res.statusCode).toBe(503);
      expect(res.body).toEqual({ status: 'not ready', sheets: 'unreachable' });
    });

    test('returns 503 when Google Sheets does not answer in time', async () => {
      app.setTestMode(true);
      app.getDoc().loadInfo.mockReturnValueOnce(new Promise(() => {}));
      const res = await request(app).get('/ready');
      expect(res.statusCode).toBe(503);
      expect(res.body).toHaveProperty('sheets', 'unreachable');
    });

    test('GET /health stays 200 while Google Sheets is down', async () => {
      app.setTestMode(false);
      const res = await request(app).get('/health');
      expect(res.statusCode).toBe(200);
    });
  });

  // ── Sensor Data: since filter ───────────────────────
  describe('GET /api/sensor-data?since', () => {
    // Sheet times are Sri Lanka time (UTC+05:30), so row 2 is 2026-07-01T03:35:10Z
    const rows = [
      { 'Node ID': '1', Timestamp: '6/28/2026 22:50:41' },
      { 'Node ID': '2', Timestamp: '7/1/2026 9:05:10' },
      { 'Node ID': '3', Timestamp: '12/22/2026 14:12:00' },
      { 'Node ID': '4', Timestamp: 'not a date' }
    ];
    const nodeIdsSince = async since => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[1].getRows.mockResolvedValueOnce(rows);
      const res = await request(app).get('/api/sensor-data').query(since === undefined ? {} : { since });
      expect(res.statusCode).toBe(200);
      return res.body.map(r => r.nodeId);
    };

    test('returns every valid row without since', async () => {
      expect(await nodeIdsSince()).toEqual([1, 2, 3, 4]);
    });

    test.each([
      ['a date, as midnight in Sri Lanka', '2026-07-01', [2, 3]],
      ['a local time, inclusive', '2026-07-01T09:05:10', [2, 3]],
      ['a local time one second later', '2026-07-01T09:05:11', [3]],
      ['a UTC time, inclusive', '2026-07-01T03:35:10Z', [2, 3]],
      ['a UTC time with milliseconds', '2026-07-01T03:35:11.000Z', [3]],
      ['an explicit offset', '2026-07-01T09:05:10+05:30', [2, 3]],
      ['the sheet format', '6/28/2026 22:50:41', [1, 2, 3]],
      ['a time after every row', '2027-01-01', []]
    ])('accepts %s', async (_, since, expected) => {
      expect(await nodeIdsSince(since)).toEqual(expected);
    });

    test('accepts an offset whose + was not URL-encoded', async () => {
      app.getDoc().sheetsByIndex[1].getRows.mockResolvedValueOnce(rows);
      const res = await request(app).get('/api/sensor-data?since=2026-07-01T09:05:10+05:30');
      expect(res.body.map(r => r.nodeId)).toEqual([2, 3]);
    });

    test.each(['', 'yesterday', '2026-13-01', '2026-07-01T25:00:00', '2026-07-01Tnoon'])(
      'rejects %p with 400', async since => {
        const res = await request(app).get('/api/sensor-data').query({ since });
        expect(res.statusCode).toBe(400);
        expect(res.body.error).toMatch(/since/);
      });

    test('rejects a repeated since with 400', async () => {
      const res = await request(app).get('/api/sensor-data?since=2026-07-01&since=2026-07-02');
      expect(res.statusCode).toBe(400);
    });
  });

  // ── Aggregate and Alerts: since filter ──────────────
  describe('since on /api/aggregate and /api/alerts', () => {
    const useRows = (sheetIndex, rows) => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[sheetIndex].getRows.mockResolvedValueOnce(rows);
    };
    const aggregateRows = [
      { Timestamp: '6/28/2026 22:50:41', 'Node ID': '1', Online: 'Online', 'Risk Score': '10' },
      { Timestamp: '7/2/2026 8:00:00', 'Node ID': '2', Online: 'Online', 'Risk Score': '20' }
    ];
    const alertRows = [
      { Timestamp: '6/28/2026 22:50:41', 'Node ID': '1' },
      { Timestamp: '7/2/2026 8:00:00', 'Node ID': '2' }
    ];

    test('aggregate counts only nodes with a row in range', async () => {
      useRows(1, aggregateRows);
      const res = await request(app).get('/api/aggregate').query({ since: '2026-07-01' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toMatchObject({ totalNodes: 1, riskAvg: 20 });
    });

    test('aggregate returns 404 when every row is older than since', async () => {
      useRows(1, aggregateRows);
      const res = await request(app).get('/api/aggregate').query({ since: '2026-08-01' });
      expect(res.statusCode).toBe(404);
      expect(res.body).toHaveProperty('error', 'No valid data found');
    });

    test('aggregate returns 404 when the sheet is empty', async () => {
      useRows(1, []);
      const res = await request(app).get('/api/aggregate');
      expect(res.statusCode).toBe(404);
    });

    test('alerts returns only rows in range', async () => {
      useRows(3, alertRows);
      const res = await request(app).get('/api/alerts').query({ since: '2026-07-01' });
      expect(res.statusCode).toBe(200);
      expect(res.body.map(a => a.nodeId)).toEqual([2]);
    });

    test('alerts returns an empty list when every row is older than since', async () => {
      useRows(3, alertRows);
      const res = await request(app).get('/api/alerts').query({ since: '2026-08-01' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual([]);
    });

    test.each(['/api/aggregate', '/api/alerts'])('%s rejects an invalid since with 400', async path => {
      const res = await request(app).get(path).query({ since: 'yesterday' });
      expect(res.statusCode).toBe(400);
    });
  });

  // ── Latest Sensor Data ──────────────────────────────
  describe('GET /api/sensor-data/latest', () => {
    test('returns 200', async () => {
      const res = await request(app)
        .get('/api/sensor-data/latest');
      expect(res.statusCode).toBe(200);
    });

    test('returns object not array', async () => {
      const res = await request(app)
        .get('/api/sensor-data/latest');
      expect(Array.isArray(res.body)).toBe(false);
    });

    test('has all AGNI GUARD fields', async () => {
      const res = await request(app)
        .get('/api/sensor-data/latest');
      expect(res.body).toHaveProperty('timestamp');
      expect(res.body).toHaveProperty('nodeId');
      expect(res.body).toHaveProperty('tempFused');
      expect(res.body).toHaveProperty('humidityFused');
      expect(res.body).toHaveProperty('gasRatio');
      expect(res.body).toHaveProperty('riskScore');
      expect(res.body).toHaveProperty('stageName');
      expect(res.body).toHaveProperty('soc');
      expect(res.body).toHaveProperty('rssi');
    });

    test('stageName is valid fire stage', async () => {
      const res = await request(app)
        .get('/api/sensor-data/latest');
      const validStages = [
        'NORMAL', 'ALERT', 'ELEVATED', 'CRITICAL', 'RAIN'
      ];
      expect(validStages).toContain(res.body.stageName);
    });

    test('pressure readings exist', async () => {
      const res = await request(app)
        .get('/api/sensor-data/latest');
      expect(res.body).toHaveProperty('pressure680');
      expect(res.body).toHaveProperty('pressure280');
      expect(res.body).toHaveProperty('pressureFused');
    });
  });

  // ── Aggregate Data ──────────────────────────────────
  describe('GET /api/aggregate', () => {
    test('returns 200', async () => {
      const res = await request(app).get('/api/aggregate');
      expect(res.statusCode).toBe(200);
    });

    test('has system summary fields', async () => {
      const res = await request(app).get('/api/aggregate');
      expect(res.body).toHaveProperty('totalNodes');
      expect(res.body).toHaveProperty('online');
      expect(res.body).toHaveProperty('riskAvg');
      expect(res.body).toHaveProperty('stageName');
      expect(res.body).toHaveProperty('criticalCount');
    });

    test('online count is non negative', async () => {
      const res = await request(app).get('/api/aggregate');
      expect(res.body.online).toBeGreaterThanOrEqual(0);
    });

    test('risk average is within range', async () => {
      const res = await request(app).get('/api/aggregate');
      expect(res.body.riskAvg).toBeGreaterThanOrEqual(0);
      expect(res.body.riskAvg).toBeLessThanOrEqual(100);
    });

    test('stage counts are non negative', async () => {
      const res = await request(app).get('/api/aggregate');
      expect(res.body.normalCount).toBeGreaterThanOrEqual(0);
      expect(res.body.alertCount).toBeGreaterThanOrEqual(0);
      expect(res.body.elevatedCount).toBeGreaterThanOrEqual(0);
      expect(res.body.criticalCount).toBeGreaterThanOrEqual(0);
    });

    test('total nodes matches mock data', async () => {
      const res = await request(app).get('/api/aggregate');
      expect(res.body.totalNodes).toBe(1);
    });

    test('has environmental averages', async () => {
      const res = await request(app).get('/api/aggregate');
      expect(res.body).toHaveProperty('tempAvg');
      expect(res.body).toHaveProperty('humidityAvg');
      expect(res.body).toHaveProperty('pm25Avg');
    });
  });

  // ── Alerts ──────────────────────────────────────────
  describe('GET /api/alerts', () => {
    test('returns 200', async () => {
      const res = await request(app).get('/api/alerts');
      expect(res.statusCode).toBe(200);
    });

    test('returns array', async () => {
      const res = await request(app).get('/api/alerts');
      expect(Array.isArray(res.body)).toBe(true);
    });

    test('alert has required fields', async () => {
      const res = await request(app).get('/api/alerts');
      const alert = res.body[0];
      expect(alert).toHaveProperty('timestamp');
      expect(alert).toHaveProperty('nodeId');
      expect(alert).toHaveProperty('alertType');
      expect(alert).toHaveProperty('message');
      expect(alert).toHaveProperty('resolved');
    });

    test('resolved field is boolean', async () => {
      const res = await request(app).get('/api/alerts');
      expect(typeof res.body[0].resolved).toBe('boolean');
    });

    test('alert type is string', async () => {
      const res = await request(app).get('/api/alerts');
      expect(typeof res.body[0].alertType).toBe('string');
    });

    test('unresolved alert has resolved false', async () => {
      const res = await request(app).get('/api/alerts');
      expect(res.body[0].resolved).toBe(false);
    });
  });

  // ── Error Handling ──────────────────────────────────
  describe('Error Handling', () => {
    test('unknown route returns 404', async () => {
      const res = await request(app).get('/api/unknown');
      expect(res.statusCode).toBe(404);
    });

    test('unknown route returns json error message', async () => {
      const res = await request(app).get('/api/unknown');
      expect(res.body).toHaveProperty('error');
    });
  });

  // ── 503 When Sheets Not Ready ────────────────────────
  describe('503 when sheets not initialised', () => {
    afterEach(() => {
      app.setTestMode(true);
    });

    test('GET /api/sensor-data returns 503', async () => {
      app.setTestMode(false);
      const res = await request(app).get('/api/sensor-data');
      expect(res.statusCode).toBe(503);
      expect(res.body).toHaveProperty('error', 'Service initializing');
    });

    test('GET /api/sensor-data/latest returns 503', async () => {
      app.setTestMode(false);
      const res = await request(app).get('/api/sensor-data/latest');
      expect(res.statusCode).toBe(503);
      expect(res.body).toHaveProperty('error', 'Service initializing');
    });

    test('GET /api/aggregate returns 503', async () => {
      app.setTestMode(false);
      const res = await request(app).get('/api/aggregate');
      expect(res.statusCode).toBe(503);
      expect(res.body).toHaveProperty('error', 'Service initializing');
    });

    test('GET /api/alerts returns 503', async () => {
      app.setTestMode(false);
      const res = await request(app).get('/api/alerts');
      expect(res.statusCode).toBe(503);
      expect(res.body).toHaveProperty('error', 'Service initializing');
    });
  });

  // ── 500 Error Handling ───────────────────────────────
  describe('500 when sheet throws', () => {
    afterEach(() => {
      app.setTestMode(true);
    });

    test('GET /api/sensor-data returns 500 on sheet error', async () => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[1].getRows.mockRejectedValueOnce(new Error('Sheet read failed'));
      const res = await request(app).get('/api/sensor-data');
      expect(res.statusCode).toBe(500);
      expect(res.body).toHaveProperty('error');
    });

    test('GET /api/sensor-data/latest returns 500 on sheet error', async () => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[1].getRows.mockRejectedValueOnce(new Error('Sheet read failed'));
      const res = await request(app).get('/api/sensor-data/latest');
      expect(res.statusCode).toBe(500);
      expect(res.body).toHaveProperty('error');
    });

    test('GET /api/aggregate returns 500 on sheet error', async () => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[1].getRows.mockRejectedValueOnce(new Error('Sheet read failed'));
      const res = await request(app).get('/api/aggregate');
      expect(res.statusCode).toBe(500);
      expect(res.body).toHaveProperty('error');
    });

    test('GET /api/alerts returns 500 on sheet error', async () => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[3].getRows.mockRejectedValueOnce(new Error('Sheet read failed'));
      const res = await request(app).get('/api/alerts');
      expect(res.statusCode).toBe(500);
      expect(res.body).toHaveProperty('error');
    });
  });

  // ── 404 No Data ──────────────────────────────────────
  describe('404 when no valid rows', () => {
    afterEach(() => {
      app.setTestMode(true);
    });

    test('GET /api/sensor-data/latest returns 404 when no valid rows', async () => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[1].getRows.mockResolvedValueOnce([]);
      const res = await request(app).get('/api/sensor-data/latest');
      expect(res.statusCode).toBe(404);
      expect(res.body).toHaveProperty('error', 'No valid data found');
    });

    test('GET /api/sensor-data/latest returns 404 when all rows invalid', async () => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[1].getRows.mockResolvedValueOnce([
        { 'Node ID': 'bad' }, { 'Node ID': '' }
      ]);
      const res = await request(app).get('/api/sensor-data/latest');
      expect(res.statusCode).toBe(404);
    });
  });

  // ── Dashboard View ───────────────────────────────────
  describe('GET /api/sensor-data?view=dashboard', () => {
    const reading = (nodeId, time, seq, online = 'Online') =>
      ({ 'Node ID': String(nodeId), Timestamp: `7/1/2026 ${time}`, Seq: String(seq), Online: online });
    const get = async (rows, query = {}) => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[1].getRows.mockResolvedValueOnce(rows);
      const res = await request(app).get('/api/sensor-data').query({ view: 'dashboard', ...query });
      return res.body.map(r => [r.nodeId, r.timestamp.split(' ')[1], r.online]);
    };

    test('leaves out repeated uploads, per node', async () => {
      expect(await get([
        reading(1, '9:00:00', 1), reading(2, '9:00:10', 1), reading(1, '9:00:35', 1),
        reading(2, '9:00:45', 1), reading(1, '9:15:00', 2)
      ])).toEqual([[1, '9:00:00', true], [2, '9:00:10', true], [1, '9:15:00', true]]);
    });

    test('keeps one row for each offline period, and the same old reading does not end it', async () => {
      expect(await get([
        reading(1, '9:00:00', 1), reading(1, '9:36:00', 1, 'Offline'), reading(1, '9:37:00', 1, 'Offline'),
        reading(1, '9:38:00', 1), reading(1, '9:39:00', 1, 'Offline'), reading(1, '9:50:00', 2)
      ])).toEqual([[1, '9:00:00', true], [1, '9:36:00', false], [1, '9:50:00', true]]);
    });

    test('includes the last reading of a node that is older than since', async () => {
      expect(await get([
        reading(1, '8:00:00', 1), reading(1, '8:15:00', 2), reading(2, '9:30:00', 1)
      ], { since: '2026-07-01T09:00:00' })).toEqual([[1, '8:15:00', true], [2, '9:30:00', true]]);
    });
  });

  // ── Safe Responses ───────────────────────────────────
  describe('Safe responses', () => {
    test('errors do not reveal details of the Google project', async () => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[1].getRows.mockRejectedValueOnce(new Error('consumer project_number:123'));
      const res = await request(app).get('/api/sensor-data');
      expect(res.body).toEqual({ error: 'Could not read the sensor data' });
    });

    test('readings are never cached', async () => {
      const res = await request(app).get('/api/sensor-data');
      expect(res.headers['cache-control']).toBe('no-store');
    });

    test.each([['54', 54], ['0', 0], ['255', null], ['', null]])('battery %p reads as %p', async (value, expected) => {
      app.setTestMode(true);
      app.getDoc().sheetsByIndex[1].getRows.mockResolvedValueOnce([{ 'Node ID': '1', 'SOC (%)': value }]);
      const res = await request(app).get('/api/sensor-data');
      expect(res.body[0].soc).toBe(expected);
    });

    test.each([['NORMAL', 34, 2], ['NORMAL', 36, 0], ['RAIN', 124, 2], ['RAIN', 126, 0]])(
      'aggregate at %s, %i min old, counts %i online', async (stage, minutes, online) => {
        jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-07-01T09:00:00+05:30') + minutes * 60000);
        app.setSheetCacheForTest(0); // Rows kept under the real clock would not expire under this one
        app.setTestMode(true);
        app.getDoc().sheetsByIndex[1].getRows.mockResolvedValueOnce(['1', '2'].map(id => (
          { Timestamp: '7/1/2026 9:00:00', 'Node ID': id, Online: 'Online', 'Stage Name': stage }
        )));
        const res = await request(app).get('/api/aggregate');
        expect(res.body).toMatchObject({ online, offline: 2 - online, stale: online === 0 });
      });
  });

  // ── Wind and Site Columns ────────────────────────────
  const useSheet = (index, rows) => {
    app.setTestMode(true);
    app.getDoc().sheetsByIndex[index].getRows.mockResolvedValueOnce(rows);
  };

  describe('Wind and Site ID', () => {
    test.each([
      ['a missing column', {}, null],
      ['a blank cell', { 'Wind (m/s)': '', 'Wind Gust (m/s)': '', 'Site ID': ' ' }, null],
      ['text that is not a number', { 'Wind (m/s)': 'n/a', 'Wind Gust (m/s)': 'n/a' }, null],
      ['calm air', { 'Wind (m/s)': '0', 'Wind Gust (m/s)': '0' }, 0]
    ])('%s reads correctly', async (_, columns, wind) => {
      useSheet(1, [{ 'Node ID': '1', ...columns }]);
      const res = await request(app).get('/api/sensor-data');
      expect(res.body[0]).toMatchObject({ windMs: wind, windGustMs: wind, siteId: null });
    });

    test('an alert without a site has a null siteId', async () => {
      useSheet(3, [{ 'Node ID': '1' }]);
      expect((await request(app).get('/api/alerts')).body[0].siteId).toBeNull();
    });
  });

  // ── Bench Tests ──────────────────────────────────────
  describe('Rows from the TEST site', () => {
    const rows = [
      { Timestamp: '7/1/2026 9:00:00', 'Node ID': '1', Online: 'Online', 'Site ID': 'KN' },
      { Timestamp: '7/1/2026 9:01:00', 'Node ID': '99', Online: 'Online', 'Site ID': 'TEST' }
    ];
    const nodeIds = body => [body].flat().map(item => item.nodeId ?? item.totalNodes);

    test.each([
      ['/api/sensor-data', 1, [1], [1, 99]],
      ['/api/sensor-data?view=dashboard', 1, [1], [1, 99]],
      ['/api/sensor-data/latest', 1, [1], [99]],
      ['/api/aggregate', 1, [1], [2]],
      ['/api/alerts', 3, [1], [1, 99]]
    ])('%s leaves them out unless includeTest=1', async (path, sheet, without, included) => {
      const get = async query => {
        useSheet(sheet, rows);
        return nodeIds((await request(app).get(path).query(query)).body);
      };
      expect(await get({})).toEqual(without);
      expect(await get({ includeTest: '0' })).toEqual(without);
      expect(await get({ includeTest: '1' })).toEqual(included);
    });
  });

  // ── Nodes at Several Sites ───────────────────────────
  describe('Nodes are told apart by site and node ID', () => {
    const reading = (site, nodeId, time, seq) =>
      ({ 'Site ID': site, 'Node ID': String(nodeId), Timestamp: `7/1/2026 ${time}`, Seq: String(seq), Online: 'Online' });
    const dashboard = async (rows, query = {}) => {
      useSheet(1, rows);
      const res = await request(app).get('/api/sensor-data').query({ view: 'dashboard', ...query });
      return res.body.map(r => [r.siteId, r.timestamp.split(' ')[1]]);
    };

    test('the same node ID at two sites is two nodes', async () => {
      expect(await dashboard([
        reading('KN', 1, '8:00:00', 1), reading('AB', 1, '8:01:00', 1), reading('KN', 1, '8:02:00', 1)
      ], { since: '2026-07-01T09:00:00' })).toEqual([['KN', '8:00:00'], ['AB', '8:01:00']]);
    });

    test('a node is the same node after its rows start to carry a site', async () => {
      expect(await dashboard([reading('', 1, '8:00:00', 1), reading('KN', 1, '8:01:00', 1)])).toEqual([[null, '8:00:00']]);
    });

    test('rows without a site that keep coming are the UNKNOWN site', async () => {
      expect(await dashboard([
        reading('', 1, '8:00:00', 1), reading('KN', 1, '8:01:00', 1), reading('', 1, '8:02:00', 1)
      ])).toEqual([[null, '8:00:00'], ['KN', '8:01:00']]);
    });
  });

  // ── Aggregate From Node Rows ─────────────────────────
  describe('GET /api/aggregate is worked out from NodeData', () => {
    const START = Date.parse('2026-07-01T09:00:00+05:30');
    const at = minutes => new Date(START + minutes * 60000 + 330 * 60000).toISOString().slice(0, 19);
    let seq = 0;
    const reading = (nodeId, minutes, more = {}) => ({
      'Node ID': String(nodeId), Timestamp: at(minutes), Online: 'Online', Seq: String(++seq), 'Stage Name': 'NORMAL',
      'Risk Score': '10', 'Temp Fused (°C)': '24', 'Humidity Fused (%)': '70', 'PM2.5 (µg/m³)': '10', 'Gas Ratio': '0.9', ...more
    });
    const aggregate = async (rows, minutes) => {
      jest.spyOn(Date, 'now').mockReturnValue(START + minutes * 60000);
      app.setSheetCacheForTest(0);
      useSheet(1, rows);
      return (await request(app).get('/api/aggregate')).body;
    };

    test('uses the latest row of each node and never reads AggregateData', async () => {
      const rows = [
        reading(1, 0, { 'Risk Score': '90', 'Stage Name': 'CRITICAL', 'Fire Stage': '3' }),
        reading(2, 5, { 'Risk Score': '51', 'Stage Name': 'ELEVATED', 'Fire Stage': '2', 'Temp Fused (°C)': '30.1', 'Humidity Fused (%)': '50', 'PM2.5 (µg/m³)': '45', 'Gas Ratio': '0.376' }),
        reading(1, 10)
      ];
      const body = await aggregate(rows, 12);
      expect(body).toEqual({
        timestamp: at(10), stale: false, totalNodes: 2, online: 2, offline: 0,
        tempAvg: 27.05, humidityAvg: 60, pm25Avg: 27.5, gasRatioAvg: 0.638,
        riskAvg: 30.5, riskMax: 51, fireStage: 2, stageName: 'ELEVATED',
        normalCount: 1, alertCount: 0, elevatedCount: 1, criticalCount: 0
      });
      expect(app.getDoc().sheetsByIndex[2].getRows).not.toHaveBeenCalled();
    });

    test('silent nodes are offline and do not change the averages', async () => {
      const body = await aggregate([reading(1, 0, { 'Risk Score': '80', 'Stage Name': 'CRITICAL' }), reading(2, 40)], 41);
      expect(body).toMatchObject({ totalNodes: 2, online: 1, offline: 1, riskAvg: 10, stageName: 'NORMAL', criticalCount: 0 });
    });

    test('when all nodes are silent none is online, and the last known values are marked stale', async () => {
      const body = await aggregate([reading(1, 0, { 'Risk Score': '30', 'Stage Name': 'ALERT' }), reading(2, 5)], 60 * 24 * 30);
      expect(body).toMatchObject({ timestamp: at(5), stale: true, totalNodes: 2, online: 0, offline: 2, stageName: 'ALERT', riskMax: 30 });
    });

    test('an old reading uploaded again does not make a node online', async () => {
      const first = reading(1, 0);
      const body = await aggregate([first, { ...first, Timestamp: at(39) }], 40);
      expect(body).toMatchObject({ timestamp: at(0), online: 0, offline: 1, stale: true });
    });

    test('a node marked Offline is offline at once, and its zeros are not a reading', async () => {
      const body = await aggregate([reading(1, 0), reading(1, 5, { Online: 'Offline', 'Temp Fused (°C)': '0' })], 6);
      expect(body).toMatchObject({ online: 0, offline: 1, tempAvg: 24 });
    });

    test('a node that never reported leaves the values unknown, not normal', async () => {
      const body = await aggregate([reading(1, 0, { Online: 'Offline' })], 1);
      expect(body).toMatchObject({ timestamp: null, totalNodes: 1, online: 0, tempAvg: null, riskMax: null, fireStage: null, stageName: 'UNKNOWN' });
    });

    test('a row with an unreadable time is left out', async () => {
      const body = await aggregate([reading(1, 0), reading(2, 1, { Timestamp: 'not a date' })], 2);
      expect(body).toMatchObject({ timestamp: at(0), totalNodes: 1, online: 1 });
    });

    test('an unreadable time does not hide the last good reading of the node', async () => {
      const body = await aggregate([reading(1, 0), reading(1, 1, { Timestamp: 'not a date' })], 2);
      expect(body).toMatchObject({ timestamp: at(0), online: 1 });
    });

    test('the same node ID at two sites counts twice', async () => {
      const body = await aggregate([reading(1, 0, { 'Site ID': 'KN' }), reading(1, 1, { 'Site ID': 'AB' })], 2);
      expect(body).toMatchObject({ totalNodes: 2, online: 2 });
    });

    test('rows from before the Site ID column do not add extra nodes', async () => {
      const body = await aggregate([reading(1, 0), reading(2, 1), reading(1, 15, { 'Site ID': 'KN' })], 16);
      expect(body).toMatchObject({ totalNodes: 2, online: 2 });
    });

    test('removed nodes and old bench node 99 are not counted', async () => {
      const day = 24 * 60;
      const body = await aggregate([reading(3, 0), reading(99, 8 * day), reading(1, 8 * day)], 8 * day + 1);
      expect(body).toMatchObject({ totalNodes: 1, online: 1 });
    });

    test.each([[10, 'NORMAL'], [25, 'ALERT'], [50, 'ELEVATED'], [75, 'CRITICAL']])(
      'an unknown stage with score %i counts as %s', async (score, stageName) => {
        const body = await aggregate([reading(1, 0, { 'Stage Name': '???', 'Risk Score': String(score) })], 1);
        expect(body).toMatchObject({ stageName });
      });
  });

  // ── Sheet Cache ──────────────────────────────────────
  describe('Sheet cache', () => {
    beforeEach(() => {
      app.setTestMode(true);
      app.setSheetCacheForTest(15000);
    });

    afterEach(() => {
      app.setSheetCacheForTest(0);
    });

    test('many requests share one Google Sheets read', async () => {
      const { getRows } = app.getDoc().sheetsByIndex[1];
      await Promise.all([1, 2, 3].map(() => request(app).get('/api/sensor-data')));
      await request(app).get('/api/sensor-data/latest');
      expect(getRows).toHaveBeenCalledTimes(1);
    });

    test('reads again once the cache has expired', async () => {
      const { getRows } = app.getDoc().sheetsByIndex[1];
      await request(app).get('/api/sensor-data');
      const later = Date.now() + 15001;
      jest.spyOn(Date, 'now').mockReturnValue(later);
      await request(app).get('/api/sensor-data');
      expect(getRows).toHaveBeenCalledTimes(2);
    });

    test('a failed read is not kept', async () => {
      app.getDoc().sheetsByIndex[1].getRows.mockRejectedValueOnce(new Error('Quota exceeded'));
      expect((await request(app).get('/api/sensor-data')).statusCode).toBe(500);
      expect((await request(app).get('/api/sensor-data')).statusCode).toBe(200);
    });
  });

  // ── buildHeaderMap / initSheet / getVal ──────────────
  describe('Internal helpers', () => {
    beforeEach(() => {
      app.setTestMode();
    });

    test('buildHeaderMap loads header row and maps non-empty headers', async () => {
      const mockSheet = {
        loadHeaderRow: jest.fn().mockResolvedValue(true),
        headerValues: ['Node ID', '', 'Online', 'T680 (°C)']
      };
      const headerMap = await app.buildHeaderMapForTest(mockSheet);
      expect(mockSheet.loadHeaderRow).toHaveBeenCalledTimes(1);
      expect(headerMap).toEqual({ 'Node ID': 0, Online: 2, 'T680 (°C)': 3 });
    });

    test('initSheet connects to Google Sheets and sets ready', async () => {
      await app.initSheetForTest();
      const res = await request(app).get('/health');
      expect(res.body.sheets).toBe('connected');
    });

    test('initSheet catches errors without throwing', async () => {
      jest.spyOn(global, 'setTimeout').mockImplementation(() => {});
      const { GoogleSpreadsheet } = require('google-spreadsheet');
      GoogleSpreadsheet.mockImplementationOnce(() => ({
        loadInfo: jest.fn().mockRejectedValue(new Error('Auth failed')),
        sheetsByIndex: [],
        title: 'Test'
      }));
      await app.initSheetForTest();
    });

    test('missing columns and short rows read as empty', async () => {
      await app.initSheetForTest();
      app.getDoc().sheetsByIndex[1].getRows.mockResolvedValueOnce([
        { _rawData: ['7/1/2026 9:05:10', '1', 'Online'] }
      ]);
      const res = await request(app).get('/api/sensor-data');
      expect(res.statusCode).toBe(200);
      expect(res.body[0]).toMatchObject({ nodeId: 1, online: true, temp680: 0, stageName: 'NORMAL' });
    });
  });

  // ── Column Mapping ──────────────────────────────────
  // Rows as the Google Sheets client returns them: values by position, not by name
  describe('Each sheet uses its own columns', () => {
    const useRawRow = (sheetIndex, values) =>
      app.getDoc().sheetsByIndex[sheetIndex].getRows.mockResolvedValueOnce([{ _rawData: values }]);

    beforeEach(async () => {
      await app.initSheetForTest();
    });

    test('NodeData', async () => {
      useRawRow(1, [
        '6/28/2026 22:50:41', '1', 'Online', '28.5', '65.2', '1013.25', '45.3', '27.8',
        '63.1', '1013.1', '45', '62', '28.2', '64.4', '1013.25', '0.376', '35.5', '1',
        'ALERT', '0.5', '0', '-0.8', '87', '0', '10', '0', '0', '42'
      ]);
      const res = await request(app).get('/api/sensor-data');
      expect(res.body[0]).toMatchObject({
        timestamp: '6/28/2026 22:50:41', nodeId: 1, online: true, temp680: 28.5,
        tempFused: 28.2, riskScore: 35.5, stageName: 'ALERT', soc: 87, interval: 10, seq: 42
      });
    });

    test('NodeData wind and site, by header name', async () => {
      const values = Array(31).fill('');
      Object.assign(values, { 0: '6/28/2026 22:50:41', 1: '1', 2: 'Online', 28: '3.4', 29: '0', 30: 'KN' });
      useRawRow(1, values);
      const res = await request(app).get('/api/sensor-data');
      expect(res.body[0]).toMatchObject({ windMs: 3.4, windGustMs: 0, siteId: 'KN' });
    });

    test('Alerts', async () => {
      useRawRow(3, [
        '6/28/2026 22:50:41', '1', 'LOW_GAS_RATIO', '1', 'ALERT', '35.5', '45', '0.376',
        'Online', 'Node 1 Gas ratio=0.38', 'KN'
      ]);
      const res = await request(app).get('/api/alerts');
      expect(res.body[0]).toMatchObject({
        timestamp: '6/28/2026 22:50:41', nodeId: 1,
        alertType: 'LOW_GAS_RATIO', message: 'Node 1 Gas ratio=0.38', siteId: 'KN'
      });
    });
  });
});