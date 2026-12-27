// A pretend OwnTone and Spotify helper, with the real ones' habits, for the tests.
export function house(speakers) {
  const h = {outputs: speakers.map((s, i) => ({id: String(9007199254740993n + BigInt(i)), name: s.name, selected: !!s.on, volume: s.vol ?? 10, offset_ms: 0, heard: 0, needs_auth_key: false, requires_auth: false, code: s.code, shown: 0, dead: !!s.dead})),
    state: 'play', mac: true, down: false, helperDown: false, log: [], loudest: {}};
  const heard = o => { if (o.selected) h.loudest[o.name] = Math.max(h.loudest[o.name] || 0, o.volume); };
  const reply = (status, body) => ({ok: status < 300, status, json: async () => { if (body === undefined) throw new Error('empty'); return structuredClone(body); }});
  h.fetch = async (url, {method = 'GET', body} = {}) => {
    const u = new URL(url), json = body === undefined ? {} : JSON.parse(body);
    if (u.port === '8378') {
      if (h.helperDown) throw new Error('refused');
      if (method === 'POST') { h.mac = json.mac; h.log.push('mac ' + json.mac); }
      return reply(200, {mac: h.mac, playing: true, error: ''});
    }
    if (h.down) throw new Error('refused');
    const one = method === 'GET' && h.outputs.find(x => u.pathname.endsWith('/' + x.id));
    if (one) return reply(200, one);
    if (method === 'GET') return reply(200, u.pathname === '/api/player' ? {state: h.state} : {outputs: h.outputs});
    if (u.pathname === '/api/outputs/set') { for (const o of h.outputs) o.selected = json.outputs.includes(o.id); h.log.push('set'); return reply(204); }
    const o = h.outputs.find(x => u.pathname.endsWith('/' + x.id));
    if (!o) return reply(400);
    if ('selected' in json) {
      h.log.push(`${o.name} ${json.selected ? 'on' : 'off'}`);
      if (json.selected && o.dead) return reply(400);
      if (json.selected && o.code && !o.paired) { o.needs_auth_key = true; o.shown++; return reply(400); }
      // OwnTone lowers a new speaker to the loudest one already playing.
      const top = Math.max(0, ...h.outputs.filter(x => x.selected).map(x => x.volume));
      if (json.selected && h.state === 'play') o.volume = Math.min(o.volume, top);
      o.selected = json.selected;
      if (o.selected) o.heard = o.offset_ms;   // read only as it connects
    }
    if ('offset_ms' in json) o.offset_ms = json.offset_ms;
    if ('pin' in json) {
      h.log.push(o.name + ' pin');
      // A code works once, and only while it is on the screen.
      const good = o.shown > (o.spent || 0) && json.pin === o.code;
      o.spent = o.shown;
      if (!good) return reply(400);
      o.paired = true; o.needs_auth_key = false;
    }
    if ('volume' in json) { o.volume = json.volume; h.log.push(`${o.name} ${o.volume}`); }
    heard(o);
    return reply(204);
  };
  h.out = name => h.outputs.find(o => o.name === name);
  return h;
}

// Runs connector.js the way Dashledge does, with its timers in the test's hands.
export function run(source, h, {stored = {}, helper = true} = {}) {
  const commands = {}, ticks = [], memory = structuredClone(stored), c = {data: null, memory};
  const dashledge = {
    connections: [{type: 'owntone', address: 'http://localhost:3689/'}, ...(helper ? [{type: 'helper', address: 'http://127.0.0.1:8378/'}] : [])],
    storage: {get: k => structuredClone(memory[k]), set: (k, v) => { memory[k] = JSON.parse(JSON.stringify(v)); }},
    emit: d => { c.data = JSON.parse(JSON.stringify(d)); c.onEmit?.(c.data); },
    onCommand: (name, fn) => { commands[name] = fn; },
  };
  new Function('dashledge', 'fetch', 'setInterval', source)(dashledge, h.fetch, fn => ticks.push(fn));
  c.do = (name, args) => commands[name](args);
  c.poll = () => commands.refresh();
  c.tick = () => ticks.forEach(f => f());
  c.commands = Object.keys(commands);
  c.see = name => c.data.speakers.find(s => s.own === name);
  return c;
}
