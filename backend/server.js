process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const express = require('express');
const { GoogleSpreadsheet } = require('google-spreadsheet');
const { JWT } = require('google-auth-library');
const cors = require('cors');
const WebSocket = require('ws');
require('dotenv').config();
const { createAuth } = require('./auth');
const { createHierarchy } = require('./hierarchy');

const app = express();
app.disable('x-powered-by');
app.use(cors());
// Regions, villages, sites and responses. Comes first, because it has its own sign-in check and its own limit on the size of a request.
app.use('/api', (req, res, next) => hierarchy.handle(req, res, next));
app.use(express.json());

// ── State ─────────────────────────────────────────────
let sheetsReady = false;
let doc = null;

// Tab positions in the spreadsheet. AggregateData, at 2, is not read: the summary is worked out from NodeData
const NODE_DATA = 1;
const ALERTS = 3;

// Bench tests write their rows with this Site ID. Rows without a Site ID belong to the unknown site.
const TEST_SITE = 'TEST';
const UNKNOWN_SITE = 'UNKNOWN';

// What visitors who are not signed in may read. Never the name of a village, property or resort.
const PUBLIC_SITE_NAMES = new Map([['KN', 'Knuckles Range']]);
const OTHER_SITE_NAME = 'Agni Guard site';

// Who may use each route below /api when AUTH_ENABLED is true. A route that is not listed is closed.
const ACCESS = new Map([
  ['/sensor-data', ['admin', 'primary']],
  ['/sensor-data/latest', ['admin', 'primary']],
  ['/aggregate', ['admin', 'primary']],
  ['/alerts', ['admin', 'primary']],
  ['/status', ['admin', 'primary', 'secondary', 'landowner']],
  ['/me', ['admin', 'primary', 'secondary', 'landowner', 'installer']]
]);
let auth = createAuth(process.env, ACCESS);

// Every node in the sheet, or null while the sheet is not connected
const readNodes = async includeTest => (sheetsReady ? findNodes(await readRowsWithoutTests(NODE_DATA, includeTest), everyRow, Infinity) : null);
// When the stage of each node of a site changed in the last day, newest first, or null while the sheet is not connected
const readStageChanges = async code => (sheetsReady ? findStageChanges(await readRowsWithoutTests(NODE_DATA, false), code) : null);
const hierarchyOptions = { getAuth: () => auth, readNodes, readStageChanges };
let hierarchy = createHierarchy(process.env, hierarchyOptions);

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
    for (const index of [NODE_DATA, ALERTS]) {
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

// ── Helper: Site ID of a row, or null ─────────────────
function getSiteId(row) {
  return String(getVal(row, 'Site ID')).trim().toUpperCase() || null;
}

// ── Helper: Read a tab without the bench test and example rows ────
async function readRowsWithoutTests(index, includeTest) {
  const rows = (await readRows(index)).filter(row => !hierarchy.isExampleSite(getSiteId(row)));
  return includeTest ? rows : rows.filter(row => getSiteId(row) !== TEST_SITE);
}

// ── Helper: Read the rows that a request may see ──────
// Without a request, or for anyone but an admin, rows of unassigned sites are left out as well
async function readSiteRows(index, { includeTest = false, user } = {}) {
  const rows = await readRowsWithoutTests(index, includeTest);
  return user && user.role === 'admin' ? rows : rows.filter(await hierarchy.isKnownRow(getSiteId));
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

// ── Helper: Parse a number where 0 is a real value ────
function parseOptional(value) {
  const number = parseFloat(value);
  return Number.isFinite(number) ? number : null;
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
    seq:           parseInt(getVal(row, 'Seq'))                    || 0,
    windMs:        parseOptional(getVal(row, 'Wind (m/s)')),
    windGustMs:    parseOptional(getVal(row, 'Wind Gust (m/s)')),
    siteId:        getSiteId(row)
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

// ── Helper: Tell nodes apart by site and node ID ──────
// Returns a map of row → key. The Site ID column was added while the first site was running. If all rows
// without a site come before the first row of the only named site, they are that site's own older rows.
function keyRows(rows) {
  const sites = rows.map(getSiteId);
  const named = [...new Set(sites.filter(site => site && site !== TEST_SITE))];
  const isOlder = named.length === 1 && sites.lastIndexOf(null) < sites.indexOf(named[0]);
  const unnamed = isOlder ? named[0] : UNKNOWN_SITE;
  return new Map(rows.map((row, i) => [row, `${sites.at(i) || unnamed} ${parseInt(getVal(row, 'Node ID'))}`]));
}

// ── Helper: Drop rows that add nothing new ────────────
// The central node uploads a node's last reading again and again until a new one arrives.
// Keeps the first copy of each reading and the first row of each offline period.
const READING_COLUMNS = ['Seq', 'PM2.5 (µg/m³)', 'PM10 (µg/m³)', 'Gas R (Ω)', 'T680 (°C)', 'H680 (%)', 'RSSI (dBm)'];

function dropRepeats(rows, keys) {
  const lastReading = new Map();
  const lastOnline = new Map();
  return rows.filter(row => {
    const key = keys.get(row);
    const online = getVal(row, 'Online') === 'Online';
    const wasOnline = lastOnline.get(key);
    lastOnline.set(key, online);
    if (!online) return wasOnline !== false;

    const reading = JSON.stringify(READING_COLUMNS.map(name => getVal(row, name)));
    const isNew = reading !== lastReading.get(key);
    lastReading.set(key, reading);
    // After an offline period the same reading is still old news
    if (!isNew) lastOnline.set(key, wasOnline);
    return isNew;
  });
}

// ── Helper: Last reading and last row of each node ────
function latestRows(rows, keys) {
  const latest = new Map();
  rows.forEach(row => {
    const key = keys.get(row);
    latest.set(`${key} any`, row);
    if (getVal(row, 'Online') === 'Online') latest.set(`${key} online`, row);
  });
  return new Set(latest.values());
}

// ── Helper: State of each node, from its latest row ───
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const WEEK = 7 * DAY;
const MAX_NODE_ID = 7; // Before Site IDs, bench tests used node 99
const STAGE_LEVELS = new Map([['RAIN', 0], ['NORMAL', 0], ['ALERT', 1], ['ELEVATED', 2], ['CRITICAL', 3]]);

// The node's own stage wins. The score is only used when the stage is not one we know.
function stageOf({ stageName, riskScore }) {
  if (STAGE_LEVELS.has(stageName)) return stageName;
  return riskScore >= 75 ? 'CRITICAL' : riskScore >= 50 ? 'ELEVATED' : riskScore >= 25 ? 'ALERT' : 'NORMAL';
}

const everyRow = () => true;

// Returns { site, nodeId, online, reading, stage } for each node, sorted. Reading is the last one it sent, or null.
// A node counts if it has a row within a week of the newest one, so removed nodes do not stay offline forever.
function findNodes(allRows, isInRange, maxAge = WEEK) {
  const timeOf = row => parseTimestamp(getVal(row, 'Timestamp'));
  const rows = allRows.filter(row => isValidRow(row) && !Number.isNaN(timeOf(row))
    && (parseInt(getVal(row, 'Node ID')) <= MAX_NODE_ID || getSiteId(row) === TEST_SITE));
  const keys = keyRows(rows);
  const seen = rows.filter(isInRange).map(row => ({ key: keys.get(row), time: timeOf(row) }));
  const newest = seen.reduce((max, { time }) => Math.max(max, time), 0);
  const nodes = new Map(seen.filter(({ time }) => newest - time <= maxAge).map(({ key }) => [key, { online: false, reading: null }]));

  dropRepeats(rows, keys).forEach(row => {
    const node = nodes.get(keys.get(row));
    if (!node) return;
    node.online = getVal(row, 'Online') === 'Online';
    // Rows written while a node is offline hold zeros or old values, so they are not readings
    if (node.online) node.reading = { ...parseNodeRow(row), time: timeOf(row) };
  });

  // Same limits as the central node: 35 minutes, or 125 in rain
  const isOnline = ({ online, reading }) =>
    online && Date.now() - reading.time <= (reading.stageName === 'RAIN' ? 125 : 35) * MINUTE;
  return [...nodes].map(([key, node]) => {
    const [site, nodeId] = key.split(' ');
    return { site, nodeId: Number(nodeId), online: isOnline(node), reading: node.reading, stage: node.reading ? stageOf(node.reading) : 'UNKNOWN' };
  }).sort((a, b) => a.site.localeCompare(b.site) || a.nodeId - b.nodeId);
}

// ── Helper: When the sensors changed a stage ──────────
// Only between two readings of the same node, so the first one it ever sent is not a change
function findStageChanges(allRows, code) {
  const timeOf = row => parseTimestamp(getVal(row, 'Timestamp'));
  const rows = allRows.filter(row => isValidRow(row) && !Number.isNaN(timeOf(row)) && parseInt(getVal(row, 'Node ID')) <= MAX_NODE_ID);
  const keys = keyRows(rows);
  const stages = new Map();
  const changes = [];
  dropRepeats(rows, keys).filter(row => getVal(row, 'Online') === 'Online' && keys.get(row).startsWith(`${code} `)).forEach(row => {
    const key = keys.get(row);
    const stage = stageOf(parseNodeRow(row));
    const before = stages.get(key);
    stages.set(key, stage);
    if (before && before !== stage) changes.push({ time: timeOf(row), node: Number(key.split(' ')[1]), stage });
  });
  return changes.filter(({ time }) => Date.now() - time <= DAY).sort((x, y) => y.time - x.time);
}

// ── Helper: What visitors may see ─────────────────────
// One entry per site with its name, worst stage and time. Never a node, a reading or a location.
function describePublicly(nodes, names) {
  return [...new Set(nodes.map(node => node.site))].map(site => {
    const known = nodes.filter(node => node.site === site && node.reading);
    // A node that went silent at Elevated or Critical still counts for a day, because the fire may have reached it
    const current = known.filter(({ online, stage, reading }) =>
      online || (STAGE_LEVELS.get(stage) >= 2 && Date.now() - reading.time <= DAY));
    const worst = current.reduce((a, b) => (a && STAGE_LEVELS.get(a.stage) >= STAGE_LEVELS.get(b.stage) ? a : b), null);
    return {
      name: names.get(site) || OTHER_SITE_NAME,
      stage: worst ? worst.stage : 'UNKNOWN',
      lastUpdated: known.length ? new Date(Math.max(...known.map(node => node.reading.time))).toISOString() : null
    };
  });
}

// ── Helper: Summary of all nodes ──────────────────────
// Returns null when there are no usable rows
function summarise(allRows, isInRange) {
  const all = findNodes(allRows, isInRange);
  if (!all.length) return null;
  const online = all.filter(node => node.online);
  const stale = online.length === 0;
  const readingsOf = list => list.filter(node => node.reading).map(({ reading, stage }) => ({ ...reading, stage }));
  const known = readingsOf(all);
  // With every node silent, these are the last known readings
  const readings = stale ? known : readingsOf(online);

  const average = get => readings.length
    ? Math.round(readings.reduce((sum, reading) => sum + get(reading), 0) / readings.length * 1000) / 1000 : null;
  const count = stage => readings.filter(reading => reading.stage === stage).length;
  const latest = known.reduce((a, b) => (a && a.time >= b.time ? a : b), null);
  const level = reading => STAGE_LEVELS.get(reading.stage);
  const top = readings.reduce((a, b) =>
    (a && (level(a) - level(b) || a.riskScore - b.riskScore) >= 0 ? a : b), null);
  return {
    timestamp:     latest && latest.timestamp,
    stale,
    totalNodes:    all.length,
    online:        online.length,
    offline:       all.length - online.length,
    tempAvg:       average(reading => reading.tempFused),
    humidityAvg:   average(reading => reading.humidityFused),
    pm25Avg:       average(reading => reading.pm25),
    gasRatioAvg:   average(reading => reading.gasRatio),
    riskAvg:       average(reading => reading.riskScore),
    riskMax:       readings.length ? Math.max(...readings.map(reading => reading.riskScore)) : null,
    fireStage:     top && level(top),
    stageName:     top ? top.stage : 'UNKNOWN',
    normalCount:   count('NORMAL'),
    alertCount:    count('ALERT'),
    elevatedCount: count('ELEVATED'),
    criticalCount: count('CRITICAL')
  };
}

// ── REST API Endpoints ────────────────────────────────

// Readings change all the time, so browsers and CloudFront must not keep them
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Bench test rows are left out everywhere, unless a request asks for them with ?includeTest=1
app.use('/api', (req, res, next) => {
  req.includeTest = req.query.includeTest === '1';
  next();
});

// ── Public routes: no sign-in, and no nodes, readings or locations ──
app.get('/api/public/config', (req, res) => res.json({ ...auth.publicConfig, ...hierarchy.publicConfig }));

app.get('/api/public/status', async (req, res) => {
  if (!sheetsReady) {
    return res.status(503).json({ error: 'Service initializing' });
  }
  try {
    const names = await hierarchy.publicNames() || PUBLIC_SITE_NAMES;
    res.json({ sites: describePublicly(findNodes(await readSiteRows(NODE_DATA), everyRow), names) });
  } catch (error) {
    console.error('Error fetching public status:', error);
    res.status(500).json({ error: READ_ERROR });
  }
});

// Everything under /api from here on needs a sign-in while the switch is on
app.use('/api', (req, res, next) => auth.guard(req, res, next));

// The page asks this once after each sign-in
app.get('/api/me', async (req, res) => {
  if (req.account) await hierarchy.noteSignIn(req.account.id);
  res.json(req.user);
});

// Status level: which nodes there are, their stage and whether they are online. No readings.
// A landowner only gets rows that carry their own Site ID. Asking for another site is refused.
app.get('/api/status', async (req, res) => {
  const own = req.user.site;
  const { site = own } = req.query;
  if (own && site !== own) {
    return res.status(403).json({ error: 'Your account cannot use this' });
  }
  if (!sheetsReady) {
    return res.status(503).json({ error: 'Service initializing' });
  }
  try {
    const rows = await readSiteRows(NODE_DATA, req);
    const nodes = findNodes(own ? rows.filter(row => getSiteId(row) === own) : rows, everyRow);
    res.json(nodes.filter(node => !site || node.site === site)
      .map(node => ({ siteId: node.site, nodeId: node.nodeId, stage: node.stage, online: node.online })));
  } catch (error) {
    console.error('Error fetching status:', error);
    res.status(500).json({ error: READ_ERROR });
  }
});

// With ?view=dashboard, repeated uploads are left out, and each node's last reading is always
// included, even when it is older than since, so the page can say when a node was last seen
app.get('/api/sensor-data', parseSince, async (req, res) => {
  if (!sheetsReady) {
    return res.status(503).json({ error: 'Service initializing' });
  }
  try {
    const rows = await readSiteRows(NODE_DATA, req);
    console.log(`Fetched ${rows.length} rows from NodeData`);
    const validRows = rows.filter(row => isValidRow(row) && req.isInRange(row));
    console.log(`Valid rows: ${validRows.length}`);
    if (req.query.view === 'dashboard') {
      const usable = rows.filter(isValidRow);
      const keys = keyRows(usable);
      const distinct = dropRepeats(usable, keys);
      const latest = latestRows(distinct, keys);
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
    const rows = await readSiteRows(NODE_DATA, req);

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
    const summary = summarise(await readSiteRows(NODE_DATA, req), req.isInRange);
    if (!summary) {
      return res.status(404).json({ error: 'No valid data found' });
    }
    res.json(summary);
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
    const rows = await readSiteRows(ALERTS, req);
    res.json(rows.filter(req.isInRange).map(row => ({
      timestamp: getVal(row, 'Timestamp'),
      nodeId:    parseInt(getVal(row, 'Node ID')) || 0,
      alertType: getVal(row, 'Alert Type')        || '',
      message:   getVal(row, 'Details')           || '',
      resolved:  getVal(row, 'Resolved')          === 'Yes',
      siteId:    getSiteId(row)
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

// It sends readings to anyone who connects, so it does not start while a sign-in is needed
/* istanbul ignore next */
if (process.env.NODE_ENV !== 'test' && !auth.enabled) {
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
      const nodeRows = await readSiteRows(NODE_DATA);

      let lastValidNode = null;
      for (let i = nodeRows.length - 1; i >= 0; i--) {
        if (isValidRow(nodeRows[i])) {
          lastValidNode = nodeRows[i];
          break;
        }
      }

      if (!lastValidNode) return;

      const summary = summarise(nodeRows, everyRow);
      const data = {
        node: parseNodeRow(lastValidNode),
        aggregate: summary && {
          stageName:  summary.stageName,
          riskAvg:    summary.riskAvg,
          online:     summary.online,
          totalNodes: summary.totalNodes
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
    console.log(auth.enabled ? '✅ Sign-in is on. WebSocket is off' : `✅ WebSocket running on port ${WS_PORT}`);
  });
}

// ── Test Helper ───────────────────────────────────────
app.setTestMode = (ready = true) => {
  sheetsReady = ready;
  if (ready) doc = new GoogleSpreadsheet();
};
app.getDoc = () => doc;
app.setAuthForTest = env => {
  auth = createAuth(env, ACCESS);
  return auth;
};
app.setHierarchyForTest = (env, limits) => {
  hierarchy = createHierarchy(env, { ...hierarchyOptions, ...limits });
};
app.setSheetCacheForTest = ms => {
  sheetCacheMs = ms;
  rowCache.clear();
};
app.buildHeaderMapForTest = buildHeaderMap;
app.initSheetForTest = initSheet;

module.exports = app;