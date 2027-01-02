// The real dashboard in a pretend browser, talking to the real backend. Only Cognito, the sheet and the table are stand-ins.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto } = require('crypto');
const { JSDOM, VirtualConsole } = require('jsdom');
const request = require('supertest');

const FRONTEND = path.join(__dirname, '../../../frontend');
const read = name => fs.readFileSync(path.join(FRONTEND, name), 'utf8');
const HTML = read('index.html');
const SCRIPTS = [...HTML.matchAll(/<script src="(js\/[\w-]+\.js)">/g)].map(([, name]) => name);
const compiled = new Map();
const compile = name => {
  if (!compiled.has(name)) compiled.set(name, new vm.Script(read(name), { filename: path.join(FRONTEND, name) }));
  return compiled.get(name);
};

// options: token signs in with it, hash is the address, phone makes the screen narrow, cognito(url, options) answers requests to Cognito
function openPage(app, { token, hash = '', phone = false, cognito, geolocation } = {}) {
  const search = token ? '?code=c1&state=s1' : '';
  const virtualConsole = new VirtualConsole();
  const errors = [];
  virtualConsole.on('jsdomError', error => errors.push(error));
  // jsdom loads no scripts or styles by itself
  const dom = new JSDOM(HTML, { url: `https://site.example.com/${search}${hash && `#${hash}`}`, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  const { window } = dom;
  const { document } = window;
  if (token) window.sessionStorage.setItem('agniSignIn', JSON.stringify({ state: 's1', verifier: 'v1', pool: 'user' }));

  // What jsdom does not have
  const nothing = () => {};
  const canvas = new Proxy({}, { get: () => () => ({ addColorStop: nothing }), set: () => true });
  window.HTMLCanvasElement.prototype.getContext = () => canvas;
  window.matchMedia = query => ({ matches: query.includes('reduce') || (phone && query.includes('max-width')), addEventListener: nothing });
  window.IntersectionObserver = class { observe() {} };
  window.scrollTo = nothing;
  window.Element.prototype.scrollIntoView = nothing;
  Object.defineProperty(window, 'crypto', { value: webcrypto });
  if (geolocation) Object.defineProperty(window.navigator, 'geolocation', { value: geolocation });

  // An answer that comes after the page was closed never reaches it, as in a browser
  let closed = false;
  const whileOpen = value => (closed ? new Promise(() => {}) : value);
  const answer = (status, body) => whileOpen({ ok: status < 400, status, json: async () => whileOpen(body) });
  const sent = [];
  window.fetch = async (url, options = {}) => {
    sent.push({ url, options });
    if (url.endsWith('/oauth2/token')) return answer(200, { access_token: token, refresh_token: 'r', expires_in: 900 });
    if (!url.startsWith('/')) return cognito(url, options);
    const call = request(app)[(options.method || 'GET').toLowerCase()](url).set(options.headers || {});
    const response = await (options.body === undefined ? call : call.send(options.body));
    return answer(response.status, response.body);
  };

  const context = dom.getInternalVMContext();
  SCRIPTS.forEach(name => compile(name).runInContext(context));

  const visible = node => {
    for (let at = node; at; at = at.parentElement) if (at.hidden) return false;
    return true;
  };
  const page = {
    window, document, sent, errors,
    $: selector => document.querySelector(selector),
    all: selector => [...document.querySelectorAll(selector)].filter(visible),
    // Text a visitor can see, without what is hidden
    text: (selector = 'body') => {
      const copy = document.querySelector(selector).cloneNode(true);
      copy.querySelectorAll('[hidden], script').forEach(node => node.remove());
      return copy.textContent.replace(/\s+/g, ' ').trim();
    },
    button: name => page.all('button, a').find(node => node.textContent.trim() === name),
    fill: (node, value) => {
      node.value = value;
      node.dispatchEvent(new window.Event('change', { bubbles: true }));
    },
    submit: form => form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })),
    go: address => { window.location.hash = address; },
    // Waits until check returns something, and says what was on the page if it never does
    async until(check) {
      for (let i = 0; i < 300; i++) {
        const found = check();
        if (found) return found;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`Never happened: ${check}\nThe page says: ${page.text()}`);
    },
    headline: text => page.until(() => page.$('#headline').textContent === text),
    close: () => {
      closed = true;
      window.close();
    }
  };
  return page;
}

module.exports = { openPage };
