// AGNI GUARD - made-up places that show what the dashboard looks like with sites across the country.
// Off unless EXAMPLE_SITES_ENABLED is true. They come only from example-sites.json: nothing here reads
// or writes the sheet or the table, and only hierarchy.js uses this, on routes of their own.
const S = require('./structure');

const MINUTE = 60000;
const NUMBERS = ['riskScore', 'pm25', 'tempFused', 'humidityFused', 'soc', 'windMs', 'windGustMs'];
const SENT_STAGES = ['RAIN', 'NORMAL', 'ALERT', 'ELEVATED', 'CRITICAL'];

// The time in the file is an age, so the picture stays the same whenever it is opened
function toLiveNode(site, { node, reading }, now) {
  const { minutesAgo, stage, ...values } = reading;
  return { site, nodeId: node, stage, online: minutesAgo <= (stage === 'RAIN' ? 125 : 35), reading: { ...values, time: now - minutesAgo * MINUTE } };
}

function checkReading(site, { node, reading }) {
  if (reading === null) return; // Still waiting for its first one
  const values = new Map(Object.entries(reading || {}));
  if (!(Number.isFinite(values.get('minutesAgo')) && values.get('minutesAgo') >= 0 && SENT_STAGES.includes(values.get('stage')) && NUMBERS.every(name => Number.isFinite(values.get(name))))) {
    throw new Error(`example-sites.json: node ${node} of ${site} needs a complete reading, or null`);
  }
}

// Marks every region, village, site and node in an answer
function markExamples(value) {
  if (Array.isArray(value)) return value.map(markExamples);
  if (value === null || typeof value !== 'object') return value;
  const marked = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, markExamples(item)]));
  return ['id', 'code', 'node'].some(key => key in value) ? { ...marked, example: true } : marked;
}

function createExamples(env, file = require('./example-sites.json')) {
  const value = (env.EXAMPLE_SITES_ENABLED || 'false').toLowerCase();
  if (!['true', 'false'].includes(value)) throw new Error('EXAMPLE_SITES_ENABLED must be true or false');
  if (value === 'false') return { enabled: false };

  S.validate(file, { example: true });
  const nodes = file.regions.flatMap(region => region.villages).flatMap(village => village.sites).flatMap(({ code, nodes: own }) => own.map(node => ({ code, node })));
  nodes.forEach(({ code, node }) => checkReading(code, node));
  const structure = S.merge(file);
  return {
    enabled: true,
    getTree(now) {
      return S.buildTree(structure, nodes.filter(({ node }) => node.reading).map(({ code, node }) => toLiveNode(code, node, now)), now);
    }
  };
}

module.exports = { createExamples, markExamples };
