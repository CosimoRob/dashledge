// Talks Matter to one thermostat on the home network, and plain JSON to Dashledge on this Mac.
//   GET  /v1/thermostat            what it reads now
//   POST /v1/thermostat            {mode?, heat?, cool?}  temperatures in Celsius
//   POST /v1/pair                  {code}
//   POST /v1/unpair
// It listens on 127.0.0.1 only, and every request needs the key install.sh made.
import {createServer} from 'node:http';
import {timingSafeEqual, createHash} from 'node:crypto';
import {readFileSync, mkdirSync, chmodSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';

const HOME = process.env.NEST_HELPER_HOME || join(homedir(), 'Library/Application Support/LightsNestHelper');
const PORT = Number(process.env.NEST_HELPER_PORT || 8377);
process.umask(0o077);
mkdirSync(join(HOME, 'matter'), {recursive: true, mode: 0o700});
chmodSync(HOME, 0o700);
const KEY = readFileSync(join(HOME, 'key'), 'utf8').trim();
if (KEY.length < 32) throw new Error('The key file is missing or too short. Run install.sh again.');

const {Environment, ServerNode, ControllerBehavior, Seconds, Logger} = await import('@matter/main');
const {FabricAuthority} = await import('@matter/main/protocol');
const {ThermostatClient} = await import('@matter/main/behaviors/thermostat');
const {BasicInformationClient} = await import('@matter/main/behaviors/basic-information');

Logger.level = process.env.NEST_HELPER_LOG || 'warn';
const environment = Environment.default;
environment.vars.set('storage.path', join(HOME, 'matter'));

// The widest range this helper will ever set, whatever the thermostat allows: 50 to 90 °F.
const FLOOR = 1000, CEILING = 3222;
const GAP = 150;   // smallest space between heat and cool in Auto, in hundredths of a degree C
const MODES = {off: 0, auto: 1, cool: 3, heat: 4};
const MODE_NAMES = {0: 'off', 1: 'auto', 3: 'cool', 4: 'heat', 5: 'heat', 6: 'cool'};

const controller = await ServerNode.create(ServerNode.RootEndpointWithoutGroupcast.with(ControllerBehavior), {
  environment, id: 'controller',
  commissioning: {enabled: false},
  controller: {adminFabricLabel: 'Dashledge'},
  subscriptions: {persistenceEnabled: false},
});
await (await controller.env.load(FabricAuthority)).defaultFabric({adminFabricLabel: 'Dashledge'});
await controller.start();

class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const peer = () => [...controller.peers.commissioned][0];
const thermostatOf = node => node && [...node.endpoints].find(e => e.maybeStateOf(ThermostatClient));
const known = v => typeof v === 'number' && Number.isFinite(v);
const celsius = v => (known(v) ? v / 100 : null);

function limits(t, kind) {
  const low = t[`min${kind}SetpointLimit`] ?? t[`absMin${kind}SetpointLimit`] ?? FLOOR;
  const high = t[`max${kind}SetpointLimit`] ?? t[`absMax${kind}SetpointLimit`] ?? CEILING;
  return [Math.max(FLOOR, low), Math.min(CEILING, high)];
}

function read() {
  const node = peer();
  if (!node) return {paired: false};
  const online = !!node.lifecycle.isConnected;
  const t = thermostatOf(node)?.maybeStateOf(ThermostatClient);
  const name = node.maybeStateOf(BasicInformationClient)?.nodeLabel || 'Thermostat';
  if (!t) return {paired: true, online: false, name};
  const canHeat = known(t.occupiedHeatingSetpoint), canCool = known(t.occupiedCoolingSetpoint);
  // Sequence 0/1 is cooling only, 2/3 heating only, 4/5 both. Auto needs both and a dead band.
  const seq = t.controlSequenceOfOperation;
  const heat = canHeat && seq !== 0 && seq !== 1, cool = canCool && seq !== 2 && seq !== 3;
  const modes = [heat && 'heat', cool && 'cool', heat && cool && known(t.minSetpointDeadBand) && 'auto', 'off'].filter(Boolean);
  const r = t.thermostatRunningState;
  const running = !r ? null : r.heat || r.heatStage2 ? 'heating' : r.cool || r.coolStage2 ? 'cooling' : r.fan ? 'fan' : 'idle';
  return {
    paired: true, online, name,
    temp: celsius(t.localTemperature),
    mode: MODE_NAMES[t.systemMode] || 'other',
    modes, running,
    heat: heat ? celsius(t.occupiedHeatingSetpoint) : null,
    cool: cool ? celsius(t.occupiedCoolingSetpoint) : null,
    limits: {heat: limits(t, 'Heat').map(celsius), cool: limits(t, 'Cool').map(celsius)},
  };
}

async function change({mode, heat, cool} = {}) {
  const now = read();
  if (!now.paired) throw new Problem(409, 'Pair the thermostat first.');
  if (!now.online) throw new Problem(503, 'The thermostat is not reachable right now.');
  const endpoint = thermostatOf(peer()), t = endpoint.stateOf(ThermostatClient);
  const values = {};
  if (mode !== undefined) {
    if (!now.modes.includes(mode)) throw new Problem(400, 'This thermostat does not offer that mode.');
    values.systemMode = MODES[mode];
  }
  const clamp = (v, [low, high]) => Math.min(high, Math.max(low, Math.round(v * 100)));
  if (heat !== undefined) {
    if (!known(heat) || now.heat === null) throw new Problem(400, 'That heat setting is not valid.');
    values.occupiedHeatingSetpoint = clamp(heat, limits(t, 'Heat'));
  }
  if (cool !== undefined) {
    if (!known(cool) || now.cool === null) throw new Problem(400, 'That cool setting is not valid.');
    values.occupiedCoolingSetpoint = clamp(cool, limits(t, 'Cool'));
  }
  if ((mode ?? now.mode) === 'auto') {
    const h = values.occupiedHeatingSetpoint ?? t.occupiedHeatingSetpoint, c = values.occupiedCoolingSetpoint ?? t.occupiedCoolingSetpoint;
    if (c - h < GAP) throw new Problem(400, 'Keep heat and cool at least 3 °F apart in Auto.');
  }
  if (!Object.keys(values).length) throw new Problem(400, 'Nothing to change.');
  await endpoint.setStateOf(ThermostatClient, values);
  return read();
}

let pairing = false;
async function pair({code} = {}) {
  if (pairing) throw new Problem(409, 'Pairing is already running.');
  if (peer()) throw new Problem(409, 'A thermostat is already paired. Run uninstall.sh first, then install again.');
  const text = String(code || '').trim(), digits = text.replace(/[\s-]/g, '');
  const pairingCode = /^MT:[A-Z0-9.-]+$/.test(text) ? text : /^(\d{11}|\d{21})$/.test(digits) ? digits : null;
  if (!pairingCode) throw new Problem(400, 'A pairing code has 11 digits. Check it and try again.');
  pairing = true;
  try {
    // The code itself proves this is the owner's device. Certificate findings are logged, not fatal,
    // because this helper does not download Matter's certificate registry.
    const node = await controller.peers.commission({pairingCode, timeout: Seconds(90), onAttestationFailure: f => { for (const x of f) console.log(`Certificate note (${x.level}): ${x.type}: ${x.message}`); return true; }});
    if (!thermostatOf(node)) {
      await node.decommission().catch(() => node.delete());
      throw new Problem(400, 'That code belongs to a device that is not a thermostat.');
    }
    return read();
  } catch (e) {
    if (e instanceof Problem) throw e;
    console.error('Pairing failed:', e?.message);
    throw new Problem(502, 'The thermostat did not pair. Get a fresh code, check that this Mac is on the same network, and try again.');
  } finally { pairing = false; }
}

async function unpair() {
  const node = peer();
  if (node) await node.decommission().catch(() => node.delete());
  return {paired: false};
}

const hash = s => createHash('sha256').update(s).digest();
const allowed = req => timingSafeEqual(hash(req.headers.authorization || ''), hash('Bearer ' + KEY));
const HOSTS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
const ROUTES = {'GET /v1/thermostat': async () => read(), 'POST /v1/thermostat': change, 'POST /v1/pair': pair, 'POST /v1/unpair': unpair};

async function body(req) {
  let text = '';
  for await (const chunk of req) if ((text += chunk).length > 4096) throw new Problem(413, 'Too large.');
  if (!text) return {};
  try { const v = JSON.parse(text); if (v && typeof v === 'object') return v; } catch { /* below */ }
  throw new Problem(400, 'Send JSON.');
}

const server = createServer(async (req, res) => {
  const reply = (status, data) => { res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(data)); };
  try {
    if (!HOSTS.includes(req.headers.host)) throw new Problem(403, 'Not allowed.');
    if (!allowed(req)) throw new Problem(401, 'Wrong key.');
    const route = ROUTES[`${req.method} ${req.url}`];
    if (!route) throw new Problem(404, 'Not found.');
    reply(200, await route(req.method === 'POST' ? await body(req) : undefined));
  } catch (e) {
    if (!(e instanceof Problem)) console.error('Request failed:', e?.message);
    reply(e instanceof Problem ? e.status : 502, {error: e instanceof Problem ? e.message : 'The thermostat did not accept that.'});
  }
});
server.requestTimeout = 150000;
server.on('error', e => { console.error('Could not listen:', e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => console.log(`Nest helper ready on 127.0.0.1:${PORT}`));

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { server.close(); await controller.close().catch(() => {}); process.exit(0); });
