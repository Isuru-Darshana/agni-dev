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
    'Packets', 'Missed', 'Seq'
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
    'Rain Count', 'Total SOC', 'Total Packets', 'Total Missed'
  ],
  Alerts: [
    'Timestamp', 'Node ID', 'Alert Type', 'Fire Stage', 'Stage Name',
    'Risk Score', 'PM2.5', 'Gas Ratio', 'Status', 'Details'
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
      { Timestamp: '6/28/2026 22:50:41', 'Risk Avg': '10' },
      { Timestamp: '7/2/2026 8:00:00', 'Risk Avg': '20' }
    ];
    const alertRows = [
      { Timestamp: '6/28/2026 22:50:41', 'Node ID': '1' },
      { Timestamp: '7/2/2026 8:00:00', 'Node ID': '2' }
    ];

    test('aggregate returns the latest row in range', async () => {
      useRows(2, aggregateRows);
      const res = await request(app).get('/api/aggregate').query({ since: '2026-07-01' });
      expect(res.statusCode).toBe(200);
      expect(res.body.riskAvg).toBe(20);
    });

    test('aggregate returns 404 when every row is older than since', async () => {
      useRows(2, aggregateRows);
      const res = await request(app).get('/api/aggregate').query({ since: '2026-08-01' });
      expect(res.statusCode).toBe(404);
      expect(res.body).toHaveProperty('error', 'No valid data found');
    });

    test('aggregate returns 404 when the sheet is empty', async () => {
      useRows(2, []);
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
      expect(res.body.totalNodes).toBe(6);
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
      app.getDoc().sheetsByIndex[2].getRows.mockRejectedValueOnce(new Error('Sheet read failed'));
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
        app.setTestMode(true);
        app.getDoc().sheetsByIndex[2].getRows.mockResolvedValueOnce([
          { Timestamp: '7/1/2026 9:00:00', 'Total Nodes': '2', Online: '2', 'Stage Name': stage }
        ]);
        const res = await request(app).get('/api/aggregate');
        expect(res.body).toMatchObject({ online, offline: 2 - online, stale: online === 0 });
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

    test('AggregateData', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-06-28T22:55:00+05:30'));
      useRawRow(2, [
        '6/28/2026 22:50:41', '3', '2', '1', '28.2', '27', '29', '2', '64.4', '60', '68',
        '8', '1013.25', '1013', '1014', '1', '45', '40', '50', '10', '62', '60', '64',
        '0.376', '0.3', '0.4', '35.5', '51', '2', 'ELEVATED', '1', '4', '5', '6', '0',
        '87', '0', '0'
      ]);
      const res = await request(app).get('/api/aggregate');
      expect(res.body).toEqual({
        timestamp: '6/28/2026 22:50:41', stale: false, totalNodes: 3, online: 2, offline: 1,
        tempAvg: 28.2, humidityAvg: 64.4, pm25Avg: 45, gasRatioAvg: 0.376,
        riskAvg: 35.5, riskMax: 51, fireStage: 2, stageName: 'ELEVATED',
        normalCount: 1, alertCount: 4, elevatedCount: 5, criticalCount: 6
      });
    });

    test('Alerts', async () => {
      useRawRow(3, [
        '6/28/2026 22:50:41', '1', 'LOW_GAS_RATIO', '1', 'ALERT', '35.5', '45', '0.376',
        'Online', 'Node 1 Gas ratio=0.38'
      ]);
      const res = await request(app).get('/api/alerts');
      expect(res.body[0]).toMatchObject({
        timestamp: '6/28/2026 22:50:41', nodeId: 1,
        alertType: 'LOW_GAS_RATIO', message: 'Node 1 Gas ratio=0.38'
      });
    });
  });
});