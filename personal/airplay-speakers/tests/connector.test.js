// Run with: node --test personal/airplay-speakers/tests/connector.test.js
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {house, run} from './fake.js';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const source = read('connector.js');
const start = async (speakers, options) => { const h = house(speakers), c = run(source, h, options); await c.poll(); return {h, c, id: name => h.out(name).id}; };
const three = [{name: 'A', on: true, vol: 40}, {name: 'B', on: true, vol: 80}, {name: 'C', vol: 30}];

test('shows every speaker, with ids too long for a number', async () => {
  const {c, id} = await start(three);
  assert.deepEqual(c.data.speakers.map(s => [s.name, s.on, s.vol, s.limit]), [['A', true, 40, 100], ['B', true, 80, 100], ['C', false, 30, 100]]);
  assert.equal(c.see('B').id, id('B'));
  assert.equal(c.data.playing, true);
  assert.equal(c.data.mac.on, true);
});

test('a fader sets one speaker, on or off, without switching it', async () => {
  const {h, c, id} = await start(three);
  await c.do('set', {id: id('C'), vol: 55});
  assert.deepEqual([h.out('C').volume, h.out('C').selected, h.out('A').volume], [55, false, 40]);
  await assert.rejects(c.do('set', {id: '1', vol: 5}), /gone/);
});

test('a speaker turns on at its fader, even when the others are quieter', async () => {
  const {h, c, id} = await start([{name: 'A', on: true, vol: 20}, {name: 'C', vol: 60}]);
  await c.do('switch', {id: id('C'), on: true});
  assert.equal(h.out('C').volume, 60);
  assert.equal(h.loudest.C, 60);
  assert.deepEqual(h.log, ['C 60', 'C on', 'C 60']);
});

test('nothing passes a limit: fader, switch, master, group or a change made elsewhere', async () => {
  const {h, c, id} = await start(three);
  await c.do('save', {name: 'Loud'});
  await c.do('speaker', {id: id('B'), limit: 50});
  assert.equal(h.out('B').volume, 50, 'a lower limit applies at once');
  h.loudest = {};
  await c.do('set', {id: id('B'), vol: 100});
  await c.do('master', {vol: 100});
  await c.do('group', {id: c.data.groups[0].id});
  await c.do('switch', {id: id('B'), on: false});
  await c.do('switch', {id: id('B'), on: true});
  assert.equal(h.loudest.B, 50);
  h.out('B').volume = 90;
  await c.poll();
  assert.equal(h.out('B').volume, 50);
});

test('limits only change when asked, and survive a restart', async () => {
  const {h, c, id} = await start(three);
  await c.do('speaker', {id: id('A'), limit: 45});
  await c.do('speaker', {id: id('A'), name: 'Attic', solo: true});
  const again = run(source, h, {stored: c.memory});
  await again.poll();
  assert.deepEqual([again.see('A').limit, again.see('A').name, again.see('A').solo], [45, 'Attic', true]);
  await again.do('speaker', {id: id('A'), name: ''});
  assert.equal(again.see('A').name, 'A');
});

test('a receiver that jumps up as it turns on is brought back', async () => {
  const {h, c, id} = await start(three);
  await c.do('switch', {id: id('C'), on: true});
  h.out('C').volume = 100;
  await c.poll();
  assert.equal(h.out('C').volume, 30);
});

test('the master keeps the balance, down to silence and back', async () => {
  const {h, c} = await start(three);
  for (const v of [40, 3, 0, 80]) await c.do('master', {vol: v});
  assert.deepEqual([h.out('A').volume, h.out('B').volume, h.out('C').volume], [40, 80, 30]);
  await c.do('master', {vol: 40});
  assert.deepEqual([h.out('A').volume, h.out('B').volume], [20, 40]);
});

test('the master stops where the first speaker reaches its limit', async () => {
  const {h, c, id} = await start(three);
  await c.do('speaker', {id: id('A'), limit: 45});
  assert.equal(c.data.master.most, 90);
  await c.do('master', {vol: 100});
  assert.deepEqual([h.out('A').volume, h.out('B').volume], [45, 90]);
});

test('a group turns on its speakers at their levels and the rest off', async () => {
  const {h, c, id} = await start(three);
  await c.do('save', {name: 'Party'});
  const g = c.data.groups[0];
  assert.equal(g.active, true);
  await c.do('off', {});
  assert.ok(h.outputs.every(o => !o.selected));
  await c.do('switch', {id: id('C'), on: true});
  await c.do('set', {id: id('A'), vol: 5});
  assert.equal(c.data.groups[0].active, false);
  h.log.length = 0;
  await c.do('group', {id: g.id});
  assert.deepEqual(h.outputs.map(o => [o.selected, o.volume]), [[true, 40], [true, 80], [false, 30]]);
  assert.equal(h.log.at(-1), 'C off', 'the old speakers stop last, so the music goes on');
  assert.equal(c.data.groups[0].active, true);
});

test('a group remembers whether this Mac plays', async () => {
  const {h, c} = await start(three);
  await c.do('mac', {on: false});
  await c.do('save', {name: 'Quiet desk'});
  await c.do('mac', {on: true});
  await c.do('group', {id: c.data.groups[0].id});
  assert.equal(h.mac, false);
});

test('groups can be updated, renamed, replaced and deleted, and survive a restart', async () => {
  const {h, c, id} = await start(three);
  await c.do('save', {name: 'One'});
  const g = c.data.groups[0].id;
  await c.do('save', {id: g, name: 'Two'});
  assert.deepEqual([c.data.groups[0].name, c.data.groups[0].levels[id('A')]], ['Two', 40]);
  await c.do('set', {id: id('A'), vol: 12});
  await c.do('save', {id: g});
  assert.equal(c.data.groups[0].levels[id('A')], 12);
  await c.do('save', {name: 'two'});
  assert.equal(c.data.groups.length, 1);
  const again = run(source, h, {stored: c.memory});
  await again.poll();
  assert.equal(again.data.groups.length, 1);
  await again.do('forget', {id: g});
  assert.deepEqual(again.data.groups, []);
  await again.do('off', {});
  await assert.rejects(again.do('save', {name: 'Empty'}), /Turn on/);
});

test('a missing or dead speaker does not stop the rest of a group', async () => {
  const {h, c} = await start(three);
  await c.do('save', {name: 'Party'});
  await c.do('off', {});
  h.out('A').dead = true;
  const reply = await c.do('group', {id: c.data.groups[0].id});
  assert.match(reply.note, /A did not turn on/);
  assert.equal(h.out('B').selected, true);
  h.outputs = h.outputs.filter(o => o.name !== 'A');
  await c.poll();
  assert.match((await c.do('group', {id: c.data.groups[0].id})).note, /A is not on the network/);
});

test('speakers marked one at a time never play together', async () => {
  const {h, c, id} = await start([{name: 'Bar', on: true, vol: 20}, {name: 'TV', vol: 20}, {name: 'C', on: true, vol: 20}]);
  const both = {id: 'g1', name: 'Old', levels: {[id('Bar')]: 20, [id('TV')]: 20}};
  for (const n of ['Bar', 'TV']) await c.do('speaker', {id: id(n), solo: true});
  h.log.length = 0;
  await c.do('switch', {id: id('TV'), on: true});
  assert.equal(h.log[0], 'Bar off', 'the other one stops first');
  assert.deepEqual(h.outputs.map(o => o.selected), [false, true, true]);
  const again = run(source, h, {stored: {...c.memory, groups: [both]}});
  await again.poll();
  assert.match((await again.do('group', {id: 'g1'})).note, /TV stayed off/);
  assert.deepEqual(h.outputs.map(o => o.selected), [true, false, false]);
});

test('says why a speaker did not turn on', async () => {
  const {c, id} = await start([{name: 'Dead', dead: true}]);
  await assert.rejects(c.do('switch', {id: id('Dead'), on: true}), /did not turn on/);
  assert.equal(c.see('Dead').busy, false);
});

test('a TV that wants a code shows it, pairs once, and starts at its fader', async () => {
  const {h, c, id} = await start([{name: 'A', on: true, vol: 40}, {name: 'TV', vol: 10, code: '0420'}]);
  assert.deepEqual(await c.do('switch', {id: id('TV'), on: true}), {pair: true});
  assert.equal(c.see('TV').busy, false);
  await assert.rejects(c.do('pair', {id: id('TV'), pin: '12'}), /4 to 8 digits/);
  assert.equal(h.log.includes('TV pin'), false);
  await assert.rejects(c.do('pair', {id: id('TV'), pin: '9999'}), /not accepted/);
  assert.equal(h.out('TV').shown, 2, 'a refused code brings up a new one');
  assert.equal(h.out('TV').selected, false);
  assert.deepEqual(await c.do('pair', {id: id('TV'), pin: '0420'}), {ok: true});
  assert.deepEqual([h.out('TV').selected, h.loudest.TV], [true, 10]);
  await c.do('switch', {id: id('TV'), on: false});
  assert.deepEqual(await c.do('switch', {id: id('TV'), on: true}), {ok: true});
  assert.equal(JSON.stringify(c.memory).includes('0420'), false, 'the code is not kept');
});

test('a timing correction reconnects a speaker that is on, at the same level', async () => {
  const {h, c, id} = await start(three);
  await c.do('timing', {id: id('A'), ms: -120});
  assert.deepEqual([h.out('A').heard, h.out('A').selected, h.out('A').volume, h.loudest.A, c.see('A').offset], [-120, true, 40, 40, -120]);
  h.log.length = 0;
  await c.do('timing', {id: id('A'), ms: -120});
  await c.do('timing', {id: id('C'), ms: -5000});
  assert.deepEqual([h.log, h.out('C').offset_ms, h.out('C').selected], [[], -1000, false]);
});

test('a group goes on without a TV that still wants its code', async () => {
  const {h, id, c} = await start([{name: 'A', vol: 20}, {name: 'TV', vol: 10, code: '0420'}]);
  const again = run(source, h, {stored: {...c.memory, groups: [{id: 'g1', name: 'All', levels: {[id('A')]: 20, [id('TV')]: 10}}]}});
  await again.poll();
  assert.match((await again.do('group', {id: 'g1'})).note, /TV needs its pairing code/);
  assert.equal(h.out('A').selected, true);
});

test('one missed answer keeps the faders; a real stop is reported and heals', async () => {
  const {h, c} = await start(three);
  h.down = true;
  await c.poll();
  assert.equal(c.data.speakers.length, 3);
  assert.match(c.data.sources[0].error, /not running/);
  await c.poll();
  assert.equal(c.data.speakers.length, 0);
  h.down = false;
  await c.poll();
  assert.deepEqual([c.data.speakers.length, c.data.sources[0].state], [3, 'ok']);
});

test('the speakers work without the helper', async () => {
  const {h, c, id} = await start(three);
  h.helperDown = true;
  await c.poll(); await c.poll();
  assert.equal(c.data.mac, null);
  await c.do('switch', {id: id('A'), on: false});
  assert.equal(h.out('A').selected, false);
  const alone = await start(three, {helper: false});
  assert.equal(alone.c.data.mac, null);
  await assert.rejects(alone.c.do('mac', {on: true}), /This Mac connection/);
});

test('damaged storage is ignored', async () => {
  const {c} = await start(three, {stored: {speakers: 'x', groups: {a: 1}}});
  assert.deepEqual([c.data.speakers.length, c.data.groups], [3, []]);
});

test('the manifest, connector and view agree', async () => {
  const {c} = await start(three), manifest = JSON.parse(read('widget.json')), view = read('view/view.js');
  assert.deepEqual(c.commands.sort(), [...manifest.connector.commands].sort());
  for (const [, name] of view.matchAll(/command\('([a-z]+)'/g)) assert.ok(manifest.connector.commands.includes(name), name);
  for (const [, id] of view.matchAll(/settings\.([a-z]+)\b(?!\()/g)) if (id !== 'onRefresh' && id !== 'on') assert.ok(manifest.settings.some(s => s.id === id), id);
  const html = read('view/index.html');
  for (const [, id] of view.matchAll(/\$\('([A-Za-z]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), id);
});
