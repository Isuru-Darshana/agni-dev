process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const express = require('express');
const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');
const cors = require('cors');
const WebSocket = require('ws');
require('dotenv').config();

const app = express();
app.disable('x-powered-by');
app.use(cors());
app.use(express.json());

// ── State ─────────────────────────────────────────────
let sheetsReady = false;
let doc = null;

// Tab positions in the spreadsheet
const NODE_DATA = 1;
const AGGREGATE_DATA = 2;
const ALERTS = 3;

// Shown to visitors instead of the real error, which can name the Google project. The log has the details.
const READ_ERROR = 'Could not read the sensor data';

// Column positions for each tab: tab position → { column name: column position }
const headerMaps = new Map();

// ── Health Check (must be first) ──────────────────────
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'agni-guard-backend',
    sheets: sheetsReady ? 'connected' : 'connecting'
  });
});

// ── Readiness Check ───────────────────────────────────
// Unlike /health, this calls Google Sheets, so it fails when the data source is down
const READY_TIMEOUT_MS = parseInt(process.env.READY_TIMEOUT_MS) || 5000;

app.get('/ready', async (req, res) => {
  if (!sheetsReady) {
    return res.status(503).json({ status: 'not ready', sheets: 'connecting' });
  }
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Google Sheets timed out')), READY_TIMEOUT_MS);
    });
    await Promise.race([doc.loadInfo(), timeout]);
    res.status(200).json({ status: 'ready', sheets: 'reachable' });
  } catch (error) {
    console.error('Readiness check failed:', error.message);
    res.status(503).json({ status: 'not ready', sheets: 'unreachable' });
  } finally {
    clearTimeout(timer);
  }
});

// ── Google Sheets Configuration ───────────────────────
const SHEET_ID = process.env.SHEET_ID;
const CLIENT_EMAIL = process.env.CLIENT_EMAIL;
const PRIVATE_KEY = process.env.PRIVATE_KEY
  ? process.env.PRIVATE_KEY
      .replace(/\\n/g, '\n')
      .replace(/\r/g, '')
      .trim()
  : '';

async function buildHeaderMap(sheet) {
  await sheet.loadHeaderRow();
  const headerMap = {};
  // Include ALL positions including empty headers
  sheet.headerValues.forEach((header, index) => {
    if (header && header.trim()) {
      headerMap[header.trim()] = index;
    }
  });
  console.log(`✅ Header map built for ${sheet.title}:`, JSON.stringify(headerMap));
  return headerMap;
}

async function initSheet() {
  try {
    const jwt = new JWT({
      email: CLIENT_EMAIL,
      key: PRIVATE_KEY,
      scopes: [
        'https://www.googleapis.com/auth/spreadsheets',
        'https://www.googleapis.com/auth/drive.file',
      ],
    });
    doc = new GoogleSpreadsheet(SHEET_ID, jwt);
    await doc.loadInfo();
    for (const index of [NODE_DATA, AGGREGATE_DATA, ALERTS]) {
      headerMaps.set(index, await buildHeaderMap(doc.sheetsByIndex[index]));
    }
    sheetsReady = true;
    console.log(`✅ Connected to Google Sheets: ${doc.title}`);
  } catch (err) {
    console.error('❌ Google Sheets init failed:', err.message);
    /* istanbul ignore next */
    setTimeout(initSheet, 30000);
  }
}

/* istanbul ignore next */
if (process.env.NODE_ENV !== 'test') {
  initSheet();
}

// ── Helper: Read a tab as { column name: value } rows ─
// Google allows 60 reads a minute, so all requests share one read per tab for a short time.
// Failed reads are not kept, so the next request tries again.
let sheetCacheMs = parseInt(process.env.SHEET_CACHE_MS ?? '15000');
const rowCache = new Map();

function readRows(index) {
  const cached = rowCache.get(index);
  if (cached && Date.now() < cached.expires) return cached.rows;

  const entry = { rows: fetchRows(index), expires: Date.now() + sheetCacheMs };
  rowCache.set(index, entry);
  entry.rows.catch(() => {
    if (rowCache.get(index) === entry) rowCache.delete(index);
  });
  return entry.rows;
}

async function fetchRows(index) {
  const rows = await doc.sheetsByIndex[index].getRows();
  const columns = Object.entries(headerMaps.get(index) || {});
  return rows.map(row => row._rawData
    ? Object.fromEntries(columns.map(([name, position]) => [name, row._rawData[position]]))
    : row); // Test mocks are already keyed by column name
}

// ── Helper: Get value from row by header name ─────────
function getVal(row, name) {
  return row[name] ?? '';
}

// ── Helper: Check if row has valid data ───────────────
function isValidRow(row) {
  const nodeId = parseInt(getVal(row, 'Node ID'));
  return !isNaN(nodeId) && nodeId > 0;
}

// ── Helper: Parse battery charge ──────────────────────
// A node sends 255 when it cannot read its battery gauge. That is unknown (null), not a charge.
function parseCharge(value) {
  const charge = parseFloat(value);
  return charge >= 0 && charge <= 100 ? charge : null;
}

// ── Helper: Parse NodeData Row ────────────────────────
function parseNodeRow(row) {
  return {
    timestamp:     getVal(row, 'Timestamp'),
    nodeId:        parseInt(getVal(row, 'Node ID'))                || 0,
    online:        getVal(row, 'Online')                           === 'Online',
    temp680:       parseFloat(getVal(row, 'T680 (°C)'))            || 0,
    humidity680:   parseFloat(getVal(row, 'H680 (%)'))             || 0,
    pressure680:   parseFloat(getVal(row, 'P680 (hPa)'))           || 0,
    gasResistance: parseFloat(getVal(row, 'Gas R (Ω)'))            || 0,
    temp280:       parseFloat(getVal(row, 'T280 (°C)'))            || 0,
    humidity280:   parseFloat(getVal(row, 'H280 (%)'))             || 0,
    pressure280:   parseFloat(getVal(row, 'P280 (hPa)'))           || 0,
    pm25:          parseFloat(getVal(row, 'PM2.5 (µg/m³)'))        || 0,
    pm10:          parseFloat(getVal(row, 'PM10 (µg/m³)'))         || 0,
    tempFused:     parseFloat(getVal(row, 'Temp Fused (°C)'))      || 0,
    humidityFused: parseFloat(getVal(row, 'Humidity Fused (%)'))   || 0,
    pressureFused: parseFloat(getVal(row, 'Pressure Fused (hPa)')) || 0,
    gasRatio:      parseFloat(getVal(row, 'Gas Ratio'))            || 0,
    riskScore:     parseFloat(getVal(row, 'Risk Score'))           || 0,
    fireStage:     parseInt(getVal(row, 'Fire Stage'))             || 0,
    stageName:     getVal(row, 'Stage Name')                       || 'NORMAL',
    tempRate:      parseFloat(getVal(row, 'Temp Rate (°C/min)'))   || 0,
    humidityRate:  parseFloat(getVal(row, 'Humidity Rate (%/min)'))|| 0,
    gasRate:       parseFloat(getVal(row, 'Gas Rate (Ω/min)'))     || 0,
    soc:           parseCharge(getVal(row, 'SOC (%)')),
    rssi:          parseInt(getVal(row, 'RSSI (dBm)'))             || 0,
    interval:      parseFloat(getVal(row, 'Interval (min)'))       || 0,
    seq:           parseInt(getVal(row, 'Seq'))                    || 0
  };
}

// ── Helper: Parse timestamps ──────────────────────────
// Sheet timestamps look like "6/28/2026 22:50:41" and carry no timezone
const SHEET_UTC_OFFSET = process.env.SHEET_UTC_OFFSET || '+05:30';
const DATE_PATTERN = /^(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})$/;
// An unencoded "+" in a query string arrives as a space, so accept that as well
const TIME_PATTERN = /^(\d\d?:\d\d)(:\d\d)?(\.\d\d\d)?(Z|[+ -]\d\d:\d\d)?$/;

// Returns milliseconds since the epoch, or NaN when the value is not a valid timestamp
function parseTimestamp(value) {
  const text = String(value).trim();
  const split = text.search(/[T ]/);
  const datePart = split === -1 ? text : text.slice(0, split);
  const timePart = split === -1 ? '00:00:00' : text.slice(split + 1);
  const time = TIME_PATTERN.exec(timePart);
  if (!DATE_PATTERN.test(datePart) || !time) return NaN;

  let date = datePart;
  if (date.includes('/')) {
    const [month, day, year] = date.split('/');
    date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  const [, hourMinute, seconds = ':00', fraction = '', offset = SHEET_UTC_OFFSET] = time;
  return Date.parse(`${date}T${hourMinute.padStart(5, '0')}${seconds}${fraction}${offset.replace(' ', '+')}`);
}

// ── Middleware: optional ?since=<timestamp> filter ────
// Adds req.isInRange(row), which is true for rows at or after since, or for all rows without it
function parseSince(req, res, next) {
  const { since } = req.query;
  if (since === undefined) {
    req.isInRange = () => true;
    return next();
  }
  const sinceMs = parseTimestamp(since);
  if (Number.isNaN(sinceMs)) {
    return res.status(400).json({
      error: 'Invalid since parameter. Use a date or time such as 2026-07-01 or 2026-07-01T00:00:00Z'
    });
  }
  req.isInRange = row => parseTimestamp(getVal(row, 'Timestamp')) >= sinceMs;
  next();
}

// ── Helper: Drop rows that add nothing new ────────────
// The central node uploads a node's last reading again and again until a new one arrives.
// Keeps the first copy of each reading and the first row of each offline period.
const READING_COLUMNS = ['Seq', 'PM2.5 (µg/m³)', 'PM10 (µg/m³)', 'Gas R (Ω)', 'T680 (°C)', 'H680 (%)', 'RSSI (dBm)'];

function dropRepeats(rows) {
  const lastReading = new Map();
  const lastOnline = new Map();
  return rows.filter(row => {
    const nodeId = parseInt(getVal(row, 'Node ID'));
    const online = getVal(row, 'Online') === 'Online';
    const wasOnline = lastOnline.get(nodeId);
    lastOnline.set(nodeId, online);
    if (!online) return wasOnline !== false;

    const reading = JSON.stringify(READING_COLUMNS.map(name => getVal(row, name)));
    const isNew = reading !== lastReading.get(nodeId);
    lastReading.set(nodeId, reading);
    // After an offline period the same reading is still old news
    if (!isNew) lastOnline.set(nodeId, wasOnline);
    return isNew;
  });
}

// ── Helper: Last reading and last row of each node ────
function latestRows(rows) {
  const latest = new Map();
  rows.forEach(row => {
    const nodeId = parseInt(getVal(row, 'Node ID'));
    latest.set(`${nodeId} any`, row);
    if (getVal(row, 'Online') === 'Online') latest.set(`${nodeId} online`, row);
  });
  return new Set(latest.values());
}

// ── REST API Endpoints ────────────────────────────────

// Readings change all the time, so browsers and CloudFront must not keep them
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// With ?view=dashboard, repeated uploads are left out, and each node's last reading is always
// included, even when it is older than since, so the page can say when a node was last seen
app.get('/api/sensor-data', parseSince, async (req, res) => {
  if (!sheetsReady) {
    return res.status(503).json({ error: 'Service initializing' });
  }
  try {
    const rows = await readRows(NODE_DATA);
    console.log(`Fetched ${rows.length} rows from NodeData`);
    const validRows = rows.filter(row => isValidRow(row) && req.isInRange(row));
    console.log(`Valid rows: ${validRows.length}`);
    if (req.query.view === 'dashboard') {
      const distinct = dropRepeats(rows.filter(isValidRow));
      const latest = latestRows(distinct);
      return res.json(distinct.filter(row => latest.has(row) || req.isInRange(row)).map(parseNodeRow));
    }
    res.json(validRows.map(parseNodeRow));
  } catch (error) {
    console.error('Error fetching sensor data:', error);
    res.status(500).json({ error: READ_ERROR });
  }
});

app.get('/api/sensor-data/latest', async (req, res) => {
  if (!sheetsReady) {
    return res.status(503).json({ error: 'Service initializing' });
  }
  try {
    const rows = await readRows(NODE_DATA);

    let lastValidRow = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (isValidRow(rows[i])) {
        lastValidRow = rows[i];
        break;
      }
    }

    if (!lastValidRow) {
      return res.status(404).json({ error: 'No valid data found' });
    }

    res.json(parseNodeRow(lastValidRow));
  } catch (error) {
    console.error('Error fetching latest data:', error);
    res.status(500).json({ error: READ_ERROR });
  }
});

app.get('/api/aggregate', parseSince, async (req, res) => {
  if (!sheetsReady) {
    return res.status(503).json({ error: 'Service initializing' });
  }
  try {
    const rows = await readRows(AGGREGATE_DATA);
    const latestRow = rows.filter(req.isInRange).pop();
    if (!latestRow) {
      return res.status(404).json({ error: 'No valid data found' });
    }
    // When uploads stop, the last row stays in the sheet, so its nodes are no longer online.
    // Same limits as the central node: 35 minutes, or 125 in rain
    const limitMinutes = getVal(latestRow, 'Stage Name') === 'RAIN' ? 125 : 35;
    const stale = !(Date.now() - parseTimestamp(getVal(latestRow, 'Timestamp')) <= limitMinutes * 60000);
    const totalNodes = parseInt(getVal(latestRow, 'Total Nodes'))   || 0;
    res.json({
      timestamp:     getVal(latestRow, 'Timestamp'),
      stale,
      totalNodes,
      online:        stale ? 0 : parseInt(getVal(latestRow, 'Online')) || 0,
      offline:       stale ? totalNodes : parseInt(getVal(latestRow, 'Offline')) || 0,
      tempAvg:       parseFloat(getVal(latestRow, 'Temp Avg'))      || 0,
      humidityAvg:   parseFloat(getVal(latestRow, 'Humidity Avg'))  || 0,
      pm25Avg:       parseFloat(getVal(latestRow, 'PM2.5 Avg'))     || 0,
      gasRatioAvg:   parseFloat(getVal(latestRow, 'Gas Ratio Avg')) || 0,
      riskAvg:       parseFloat(getVal(latestRow, 'Risk Avg'))      || 0,
      riskMax:       parseFloat(getVal(latestRow, 'Risk Max'))      || 0,
      fireStage:     parseInt(getVal(latestRow, 'Fire Stage'))      || 0,
      stageName:     getVal(latestRow, 'Stage Name')               || 'NORMAL',
      normalCount:   parseInt(getVal(latestRow, 'Normal Count'))    || 0,
      alertCount:    parseInt(getVal(latestRow, 'Alert Count'))     || 0,
      elevatedCount: parseInt(getVal(latestRow, 'Elevated Count'))  || 0,
      criticalCount: parseInt(getVal(latestRow, 'Critical Count'))  || 0
    });
  } catch (error) {
    console.error('Error fetching aggregate:', error);
    res.status(500).json({ error: READ_ERROR });
  }
});

app.get('/api/alerts', parseSince, async (req, res) => {
  if (!sheetsReady) {
    return res.status(503).json({ error: 'Service initializing' });
  }
  try {
    const rows = await readRows(ALERTS);
    res.json(rows.filter(req.isInRange).map(row => ({
      timestamp: getVal(row, 'Timestamp'),
      nodeId:    parseInt(getVal(row, 'Node ID')) || 0,
      alertType: getVal(row, 'Alert Type')        || '',
      message:   getVal(row, 'Details')           || '',
      resolved:  getVal(row, 'Resolved')          === 'Yes'
    })));
  } catch (error) {
    console.error('Error fetching alerts:', error);
    res.status(500).json({ error: READ_ERROR });
  }
});

// ── 404 Handler ───────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// ── WebSocket Server ──────────────────────────────────
const WS_PORT = process.env.WS_PORT || 8080;

/* istanbul ignore next */
if (process.env.NODE_ENV !== 'test') {
  const wss = new WebSocket.Server({ port: WS_PORT });

  wss.on('connection', ws => {
    console.log(`WebSocket client connected. Total: ${wss.clients.size}`);
    ws.on('error', console.error);
    ws.on('close', () => {
      console.log(`Client disconnected. Total: ${wss.clients.size}`);
    });
  });

  setInterval(async () => {
    // Reading the sheet with nobody connected would only use up the Google quota
    if (!sheetsReady || wss.clients.size === 0) return;
    try {
      const nodeRows = await readRows(NODE_DATA);
      const aggRows  = await readRows(AGGREGATE_DATA);

      let lastValidNode = null;
      for (let i = nodeRows.length - 1; i >= 0; i--) {
        if (isValidRow(nodeRows[i])) {
          lastValidNode = nodeRows[i];
          break;
        }
      }

      if (!lastValidNode) return;

      const lastAgg = aggRows[aggRows.length - 1];
      const data = {
        node: parseNodeRow(lastValidNode),
        aggregate: {
          stageName:  getVal(lastAgg, 'Stage Name') || 'NORMAL',
          riskAvg:    parseFloat(getVal(lastAgg, 'Risk Avg'))     || 0,
          online:     parseInt(getVal(lastAgg, 'Online'))         || 0,
          totalNodes: parseInt(getVal(lastAgg, 'Total Nodes'))    || 0
        },
        broadcastTime: new Date().toISOString()
      };
      wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify(data));
        }
      });
    } catch (error) {
      console.error('WebSocket broadcast error:', error);
    }
  }, 5000);
}

// ── Graceful Shutdown ─────────────────────────────────
/* istanbul ignore next */
process.on('SIGTERM', () => {
  console.log('SIGTERM received - shutting down gracefully');
  process.exit(0);
});

// ── Start Server ──────────────────────────────────────
const PORT = process.env.PORT || 3000;

/* istanbul ignore next */
if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`✅ REST API running on port ${PORT}`);
    console.log(`✅ WebSocket running on port ${WS_PORT}`);
  });
}

// ── Test Helper ───────────────────────────────────────
app.setTestMode = (ready = true) => {
  sheetsReady = ready;
  if (ready) doc = new GoogleSpreadsheet();
};
app.getDoc = () => doc;
app.setSheetCacheForTest = ms => {
  sheetCacheMs = ms;
  rowCache.clear();
};
app.buildHeaderMapForTest = buildHeaderMap;
app.initSheetForTest = initSheet;

module.exports = app;