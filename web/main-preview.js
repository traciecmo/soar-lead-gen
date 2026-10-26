// Preview entry: runs the real service layer in the browser on an in-memory store with synthetic data.
// No network calls, no credentials, simulated providers only.
import { startApp } from './app.js';
import { Platform } from '../src/core/services.js';
import { MemoryStore } from '../src/store/memory.js';
import { MockProvider } from '../src/core/adapters/providers.js';
import { SimulatedCrm } from '../src/core/adapters/ghl.js';
import { seed, USERS } from '../src/core/seed.js';

const store = new MemoryStore();
const platform = new Platform({ store, providers: { mock: new MockProvider() }, crm: { simulated: new SimulatedCrm() }, vault: null, config: { allowPaidProviders: false, allowLiveCrm: false } });
const ready = (async () => {
  const s = await seed(platform);
  // A few prospects in motion so the pipeline is not empty on first load.
  const o = { user: s.users.owner }, ws = s.workspaces.internal.id;
  const [ria, law, , recruit] = s.icps;
  const contacts = (await platform.searchContacts(o, ws, { pageSize: 100 })).results;
  const by = (n) => contacts.find((c) => c.name === n)?.id;
  const P = s.users.prospector, R = s.users.reviewer;
  const save = async (name, icp) => (by(name) ? platform.saveProspect({ user: P }, ws, { contactId: by(name), icpId: icp.id }) : null);
  const renee = await save('Renee Calloway', ria);
  const theo = await save('Theo Ashford', ria);
  const dana = await save('Dana Whitfield', law);
  await save('Priya Sorensen', law);
  const avery = await save('Avery Lancaster', recruit);
  await save('Jordan Pike', recruit);
  for (const p of [renee, dana, avery].filter(Boolean)) await platform.qualifyProspect({ user: P }, ws, p.id, { decision: 'qualified', reason: 'Matches profile on role, location and size (demo).' });
  if (renee) await platform.approveProspect({ user: R }, ws, renee.id, { decision: 'approved' });
  if (theo) await platform.createTask({ user: P }, ws, { prospectId: theo.id, title: 'Confirm COO role on firm website', due: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10) });
  if (dana) await platform.addNote({ user: P }, ws, dana.id, { body: 'Met briefly at a Dallas bar association event (demo note).' });
  const ids = { owner: s.users.owner.id };
  for (const u of USERS.slice(1)) ids[u.key] = s.users[u.key].id;
  return { users: s.users };
})();
let current = null;
setInterval(() => { platform.runAllJobs().catch(() => {}); }, 1500);
const clone = (x) => (x === undefined ? null : JSON.parse(JSON.stringify(x)));
const api = {
  mode: 'preview',
  async session() { const { users } = await ready; current ||= users.owner; return { user: current, server: { allowPaidProviders: false, allowLiveCrm: false } }; },
  async login() { return this.session(); },
  async logout() {},
  async call(method, ...args) {
    await ready;
    if (method === 'setCredential') throw new Error('The preview cannot store real API keys. Run the server version to connect Hunter or GoHighLevel.');
    if (typeof platform[method] !== 'function') throw new Error('Unknown operation');
    return clone(await platform[method]({ user: current }, ...clone(args)));
  },
  userSwitcher(onChange) {
    const sel = document.createElement('select');
    sel.id = 'viewing-as'; sel.setAttribute('aria-label', 'Viewing as');
    ready.then(({ users }) => {
      for (const u of USERS) { const o = document.createElement('option'); o.value = u.key; o.textContent = `${u.name}`; o.selected = users[u.key].id === current?.id; sel.append(o); }
      sel.onchange = async () => { current = users[sel.value]; await onChange(); };
    });
    const wrap = document.createElement('label'); wrap.className = 'field'; wrap.append('Viewing as', sel);
    return wrap;
  },
};
startApp(api);
