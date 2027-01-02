// AGNI GUARD - regions, villages, sites and nodes, and how the stage of a node rolls up to them.
// Nothing here reads the sheet, the table or a request.

const SITE_CODE = /^[A-Z0-9]{2,4}$/;
const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’()&/-]{1,59}$/u;
// TEST marks bench tests and OLD marks retired rows, so neither can be a real site
const RESERVED_CODES = ['TEST', 'OLD'];
const MAX_NODE = 7;
// Codes that start with X and ids that start with example- belong to the made-up places in example-sites.json
const EXAMPLE_ID = 'example-';
const isExample = value => typeof value === 'string' && (value.startsWith('X') || value.startsWith(EXAMPLE_ID));

const isId = value => typeof value === 'string' && value.split('-').every(part => /^[a-z0-9]+$/.test(part));
const isCode = value => typeof value === 'string' && SITE_CODE.test(value) && !RESERVED_CODES.includes(value) && !isExample(value);
const isName = value => typeof value === 'string' && NAME.test(value);
const isNode = value => Number.isInteger(value) && value >= 1 && value <= MAX_NODE;
const isBetween = (value, low, high) => typeof value === 'number' && value >= low && value <= high;
// Sri Lanka only, which also catches a latitude and longitude that were swapped
const isLat = value => isBetween(value, 5, 10.5);
const isLon = value => isBetween(value, 79, 82.5);
// A phone can give a height well below zero at the coast, because it measures from a smooth model of the Earth
const isHeight = value => isBetween(value, -150, 3000);
// A phone number with its country code
const isPhone = value => typeof value === 'string' && /^\+[1-9]\d{7,14}$/.test(value);
const CENTRAL = 'central'; // Stands in for the number of a central node
const isMapPosition = value => Array.isArray(value) && value.length === 2 && isLat(value[0]) && isLon(value[1]);

// ── The file ──────────────────────────────────────────
// Throws an error that says what is wrong, so that a broken file stops the server at the start.
// example is for example-sites.json, where every id and code must be one of a made-up place, and for no other file.
function validate(data, { example = false } = {}) {
  const file = example ? 'example-sites.json' : 'structure.json';
  const isOwnCode = value => (example ? SITE_CODE.test(value) && isExample(value) : isCode(value));
  const seen = new Set();
  const check = (fine, message) => {
    if (!fine) throw new Error(`${file}: ${message}`);
  };
  const once = (kind, id) => {
    check(!seen.has(`${kind} ${id}`), `${kind} ${id} is there twice`);
    seen.add(`${kind} ${id}`);
  };
  const named = (kind, item) => {
    check(item && isId(item.id), `a ${kind} needs an id of small letters, digits and hyphens`);
    check(isExample(item.id) === example, `the id of ${kind} ${item.id} must ${example ? '' : 'not '}start with ${EXAMPLE_ID}`);
    check(isName(item.name), `${kind} ${item.id} needs a name`);
    once(kind, item.id);
  };

  check(data && Array.isArray(data.regions), 'regions must be a list');
  data.regions.forEach(region => {
    named('region', region);
    check(region.mapPosition === null || isMapPosition(region.mapPosition), `region ${region.id} needs a mapPosition of [lat, lon] in Sri Lanka, or null`);
    check(Array.isArray(region.villages), `region ${region.id} needs a list of villages`);
    region.villages.forEach(village => {
      named('village', village);
      check(Array.isArray(village.sites), `village ${village.id} needs a list of sites`);
      village.sites.forEach(site => {
        check(site && isOwnCode(site.code), `a site in ${village.id} needs a code of 2 to 4 capital letters or digits, ${example ? 'and it must start with X' : 'not TEST or OLD, and not one that starts with X'}`);
        check(isName(site.name), `site ${site.code} needs a name`);
        once('site', site.code);
        check(Array.isArray(site.nodes), `site ${site.code} needs a list of nodes`);
        site.nodes.forEach(({ node, place, position }) => {
          check(isNode(node), `a node of ${site.code} needs a node number from 1 to ${MAX_NODE}`);
          once('node', `${site.code} ${node}`);
          check(place === null || isName(place), `node ${node} of ${site.code} needs a place name, or null`);
          check(position === null || (Array.isArray(position) && position.length === 3 && isLat(position[0]) && isLon(position[1]) && isHeight(position[2])),
            `node ${node} of ${site.code} needs a position of [lat, lon, height] in Sri Lanka, or null`);
        });
      });
    });
  });
}

// ── The file and the additions from the table ─────────
// The file is the base: an addition never replaces or removes what it has. Returns copies.
function merge(file, additions = [], positions = []) {
  const regions = new Map();
  const villages = new Map();
  const sites = new Map();

  const addRegion = ({ id, name, mapPosition = null }) => {
    if (!regions.has(id)) regions.set(id, { id, name, mapPosition, villages: [] });
  };
  const addVillage = ({ id, name, regionId }) => {
    const region = regions.get(regionId);
    if (!region || villages.has(id)) return;
    const village = { id, name, region, sites: [] };
    villages.set(id, village);
    region.villages.push(village);
  };
  const addSite = ({ code, name, villageId }) => {
    const village = villages.get(villageId);
    if (!village || sites.has(code)) return;
    const site = { code, name, village, region: village.region, nodes: [] };
    sites.set(code, site);
    village.sites.push(site);
  };
  const addNode = ({ site: code, node, place, position = null }) => {
    const site = sites.get(code);
    if (site && !site.nodes.some(item => item.node === node)) site.nodes.push({ node, place, position });
  };

  file.regions.forEach(region => {
    addRegion(region);
    region.villages.forEach(village => {
      addVillage({ ...village, regionId: region.id });
      village.sites.forEach(site => {
        addSite({ ...site, villageId: village.id });
        site.nodes.forEach(({ node, place, position }) => {
          const [lat, lon, height] = position || [];
          addNode({ site: site.code, node, place, position: position && { lat, lon, height } });
        });
      });
    });
  });
  // Parents first, whatever order the table gives
  [['REGION', addRegion], ['VILLAGE', addVillage], ['SITE', addSite], ['NODE', addNode]].forEach(([type, add]) =>
    additions.filter(item => item.type === type && !isExample(item.code || item.id)).forEach(add));

  additions.filter(({ type }) => type === 'CONTACT').forEach(({ site: code, phone }) => {
    if (sites.has(code)) sites.get(code).contact = phone;
  });

  positions.forEach(({ site: code, node, lat, lon, height }) => {
    if (node === CENTRAL && sites.has(code)) sites.get(code).central = { lat, lon, height };
    const found = sites.has(code) && sites.get(code).nodes.find(item => item.node === node);
    if (found) found.position = { lat, lon, height };
  });
  sites.forEach(site => site.nodes.sort((a, b) => a.node - b.node));
  return { regions: [...regions.values()], villages, sites };
}

// ── Roll-up ───────────────────────────────────────────
// Mildest first. A node that is silent or still to report ranks above Alert, because nobody knows if it is safe there.
const STAGES = ['RAIN', 'NORMAL', 'ALERT', 'WAITING', 'NO SIGNAL', 'ELEVATED', 'CRITICAL'];
const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;

const rankOf = stage => STAGES.indexOf(stage);
// With nothing below it there is nothing to go by, so that is not all clear either
const worstStage = stages => stages.reduce((a, b) => (a && rankOf(a) >= rankOf(b) ? a : b), null) || 'WAITING';
const nodeName = (site, node) => `${site}-${String(node).padStart(2, '0')}`;

// live is the node as worked out from the sheet, or undefined when the sheet has no row of it
function describeNode(site, { node, place, position }, live, now) {
  const base = { id: nodeName(site, node), node, place, position };
  if (!live || !live.reading) return { ...base, state: 'WAITING', stage: 'WAITING', lastStage: null, lastCheckIn: null, reading: null };
  const { online, stage, reading } = live;
  // A node that went silent at Elevated or Critical still counts for a day, because the fire may have reached it
  const counts = online || (['ELEVATED', 'CRITICAL'].includes(stage) && now - reading.time <= DAY);
  return { ...base, state: online ? 'REPORTING' : 'SILENT', stage: counts ? stage : 'NO SIGNAL', lastStage: stage, lastCheckIn: reading.time, reading };
}

const latest = times => times.reduce((a, b) => Math.max(a, b), 0) || null;
const sum = numbers => numbers.reduce((a, b) => a + b, 0);

function describeSite(site, nodes) {
  const stage = worstStage(nodes.map(node => node.stage));
  const worst = nodes.find(node => node.stage === stage);
  const reporting = nodes.filter(node => node.state === 'REPORTING').length;
  return {
    ...site, nodes, stage, lastCheckIn: latest(nodes.map(node => node.lastCheckIn)),
    worst: worst ? { site: site.code, siteName: site.name, node: worst.node, stage, state: worst.state } : null,
    counts: { nodes: nodes.length, nodesReporting: reporting }
  };
}

// A village or region, from what is directly below it
function describeGroup(group, children, sites) {
  const stage = worstStage(children.map(child => child.stage));
  const worst = children.find(child => child.stage === stage && child.worst);
  return {
    ...group, stage, lastCheckIn: latest(children.map(child => child.lastCheckIn)), worst: worst ? worst.worst : null,
    counts: {
      sites: sites.length, sitesReporting: sites.filter(site => site.counts.nodesReporting > 0).length,
      nodes: sum(sites.map(site => site.counts.nodes)), nodesReporting: sum(sites.map(site => site.counts.nodesReporting))
    }
  };
}

// liveNodes: { site, nodeId, online, stage, reading } of every node in the sheet
function buildTree(structure, liveNodes, now) {
  const live = new Map(liveNodes.map(node => [`${node.site} ${node.nodeId}`, node]));
  const describeKnown = site => {
    // A node that works at this site but was never added must not hide a fire. Long gone ones are left out.
    const extra = liveNodes.filter(node => node.site === site.code && !site.nodes.some(item => item.node === node.nodeId)
      && node.reading && now - node.reading.time <= WEEK).map(node => ({ node: node.nodeId, place: null, position: null }));
    return describeSite(site, [...site.nodes, ...extra].map(node => describeNode(site.code, node, live.get(`${site.code} ${node.node}`), now)));
  };

  const villages = new Map();
  const sites = new Map();
  const regions = structure.regions.map(region => {
    const inRegion = region.villages.map(village => {
      const inVillage = village.sites.map(describeKnown);
      inVillage.forEach(site => sites.set(site.code, site));
      const described = { ...describeGroup(village, inVillage, inVillage), sites: inVillage };
      villages.set(village.id, described);
      return described;
    });
    const described = describeGroup(region, inRegion, inRegion.flatMap(village => village.sites));
    return { ...described, villages: inRegion, counts: { villages: inRegion.length, ...described.counts } };
  });

  const others = [...new Set(liveNodes.map(node => node.site))].filter(code => !structure.sites.has(code));
  const unassigned = others.map(code => describeSite({ code, name: code },
    liveNodes.filter(node => node.site === code).map(node => describeNode(code, { node: node.nodeId, place: null, position: null }, node, now))));
  return { regions, villages, sites, unassigned };
}

// ── Distance between two positions, by haversine ──────
function distanceMetres(a, b) {
  const radians = degrees => degrees * Math.PI / 180;
  const half = (from, to) => Math.sin(radians(to - from) / 2) ** 2;
  const h = half(a.lat, b.lat) + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * half(a.lon, b.lon);
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
}

module.exports = { validate, merge, buildTree, worstStage, distanceMetres, nodeName, isCode, isName, isNode, isLat, isLon, isHeight, isMapPosition, isPhone, isExample, MAX_NODE, CENTRAL };
