import { RULES } from '/shared/rules.js';
import { averageSignatures } from '/shared/identity.js';
import { Camera } from './camera.js';
import { Motion } from './motion.js';
import { Vision } from './vision.js';
import { Scene } from './scene.js';
import { Net } from './net.js';
import { sound, unlockAudio } from './audio.js';

const $ = (sel) => document.querySelector(sel);
const HIP_ZOOM = 1, AIM_ZOOM = 2.4;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

const camera = new Camera($('#video'));
const motion = new Motion();
const vision = new Vision();
const scene = new Scene($('#scene'), motion);
const net = new Net();

let state = null; // latest picture of the room from the server
let screenName = 'home';
let scanning = null; // { id, name, samples } while scanning a player
let target = null, targetAt = 0; // who is under the crosshair, and when we looked
let aiming = false, zoom = HIP_ZOOM;
let turn = 0; // degrees the match is turned on an upright page
let seq = 0, inFlight = [], nextShotAt = 0;
let startsAt = 0, lastCount = null;
let wakeLock = null;

const me = () => state?.players.find((p) => p.id === state.you.id);
const byId = (id) => state?.players.find((p) => p.id === id);
const colorVar = (p) => `var(--${p.color})`;

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}
function restart(node) { node.classList.remove('go'); void node.offsetWidth; node.classList.add('go'); }

function show(name) {
  if (screenName === name) return;
  screenName = name;
  document.body.dataset.screen = name;
  target = null;
  setAim(false);
  zoom = HIP_ZOOM;
  camera.video.style.transform = '';
  if (name === 'home') scene.setColor(null);
  setTurn();
  if (name === 'game') keepAwake();
}

// The match is always landscape. Android can switch the page itself; iPhones
// cannot, and often have rotation locked, so there the match is drawn sideways.
function setTurn() {
  const upright = innerHeight > innerWidth;
  if (screenName !== 'game' || !upright) turn = 0;
  else if (Math.abs(motion.rightSideUp) > 0.5) turn = motion.rightSideUp > 0 ? 90 : -90;
  else if (!turn) turn = 90;
  if (document.body.dataset.turn === String(turn)) return;
  document.body.dataset.turn = turn;
  scene.setTurn(turn);
}
addEventListener('resize', setTurn);

function goLandscape() {
  if (!matchMedia('(pointer: coarse)').matches || !document.documentElement.requestFullscreen) return;
  document.documentElement.requestFullscreen({ navigationUI: 'hide' })
    .then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
}
function endLandscape() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed right now */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && screenName === 'game') keepAwake(); });

// ---- title screen ----

const nameInput = $('#name'), codeInput = $('#code');
nameInput.value = localStorage.getItem('name') ?? '';
codeInput.value = (new URLSearchParams(location.search).get('room') ?? '').slice(0, 4).toUpperCase();
codeInput.addEventListener('input', () => { codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z]/g, ''); });

function identity() {
  let device = localStorage.getItem('device');
  if (!device) localStorage.setItem('device', device = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''));
  const name = nameInput.value.trim();
  localStorage.setItem('name', name);
  return { name, device };
}
function needName() {
  $('#homeError').textContent = '';
  if (nameInput.value.trim()) return false;
  $('#homeError').textContent = 'Enter your name first.';
  nameInput.focus();
  return true;
}
$('#create').onclick = () => { if (needName()) return; unlockAudio(); vision.load().catch(() => {}); net.send('create', identity()); };
$('#joinForm').onsubmit = (e) => {
  e.preventDefault();
  if (needName()) return;
  if (codeInput.value.length !== 4) { $('#homeError').textContent = 'Room codes have four letters.'; return codeInput.focus(); }
  codeInput.blur();
  unlockAudio();
  vision.load().catch(() => {});
  net.send('join', { ...identity(), code: codeInput.value });
};
$('#practice').onclick = async () => {
  const b = $('#practice');
  $('#homeError').textContent = '';
  b.disabled = true; b.textContent = 'Getting ready…';
  goLandscape();
  try { await turnOn(); net.send('create', { ...identity(), practice: true }); }
  catch (err) { $('#homeError').textContent = err.message; }
  b.disabled = false; b.textContent = 'Practice alone';
};

/** Camera, motion sensors, sound and detection. Must be called from a tap. */
async function turnOn() {
  unlockAudio();
  const loading = vision.load();
  loading.catch(() => {}); // reported below, after any camera problem
  const moving = motion.start();
  await camera.start();
  document.body.classList.add('live');
  await moving;
  await loading;
}

// ---- lobby ----

let turningOn = false;
$('#ready').onclick = async () => {
  $('#lobbyError').textContent = '';
  if (camera.on && vision.ready) {
    if (!me().ready) goLandscape();
    return net.send('ready', { ready: !me().ready });
  }
  turningOn = true;
  renderLobby();
  try { await turnOn(); } catch (err) { $('#lobbyError').textContent = err.message; }
  turningOn = false;
  if (state) renderLobby();
};
$('#invite').onclick = async () => {
  const url = `${location.origin}/?room=${state.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Last Light', text: `Join my room: ${state.code}`, url });
    else { await navigator.clipboard.writeText(url); $('#invite').textContent = 'Link copied'; setTimeout(() => { $('#invite').textContent = 'Invite'; }, 1500); }
  } catch { /* closed the share sheet */ }
};
function leave() {
  net.leave();
  state = null; scanning = null;
  camera.stop();
  document.body.classList.remove('counting', 'out', 'resuming', 'live');
  endLandscape();
  show('home');
}
$('#leaveLobby').onclick = $('#leaveOver').onclick = leave;

function renderLobby() {
  const isHost = state.host === state.you.id, mine = me(), on = camera.on && vision.ready;
  $('#roomCode').textContent = state.code;
  $('#players').replaceChildren(
    ...state.players.map((p) => {
      const li = el('li');
      li.style.setProperty('--c', colorVar(p));
      const who = el('div', 'who');
      const notes = [p.id === state.you.id && 'You', p.id === state.host && 'Host', !p.connected ? 'Reconnecting' : p.ready ? 'Ready' : 'Not ready'];
      who.append(el('b', '', p.name), el('span', '', notes.filter(Boolean).join(', ')));
      li.append(el('span', 'pip'), who);
      if (p.tint && state.scansNeeded) { const s = el('span', 'shirt'); s.style.background = p.tint; li.append(s); }
      if (p.id !== state.you.id && state.scansNeeded) {
        const b = el('button', '', p.scanned ? 'Rescan' : 'Scan');
        b.disabled = !on;
        b.onclick = () => startScan(p);
        li.append(b);
      }
      if (isHost && p.id !== state.you.id) {
        const b = el('button', 'icon');
        b.append(icon('close'));
        b.setAttribute('aria-label', `Remove ${p.name}`);
        b.onclick = () => net.send('kick', { id: p.id });
        li.append(b);
      }
      return li;
    }),
    ...Array.from({ length: RULES.maxPlayers - state.players.length }, () => {
      const li = el('li', 'open');
      li.append(el('span', 'pip'), el('span', '', 'Open spot'));
      return li;
    }),
  );
  $('#alike').textContent = state.alikes.map(([a, b]) => `${a} and ${b} are dressed too much alike. One of them should change a layer, then be scanned again.`).join(' ');
  $('#hint').textContent = lobbyHint(on);
  const b = $('#ready');
  b.disabled = turningOn;
  b.textContent = turningOn ? 'Getting ready…' : !on ? 'Turn on camera' : mine.ready ? 'Ready. Tap to undo' : "I'm ready";
  b.classList.toggle('on', on && mine.ready);
}
function lobbyHint(on) {
  const names = (list) => list.map((p) => (p.id === state.you.id ? 'you' : p.name)).join(' and ');
  if (state.players.length < 2) return 'Share the code. You need at least one more player.';
  const unscanned = state.scansNeeded ? state.players.filter((p) => !p.scanned) : [];
  if (unscanned.length) {
    return `With 3 or more players, the game tells you apart by your shirts. Still to scan: ${names(unscanned)}. ${on ? 'Any other player can do it.' : 'Turn on your camera to help.'}`;
  }
  if (!on) return 'The game needs your camera to see other players. The picture never leaves your phone.';
  const waiting = state.players.filter((p) => !p.ready || !p.connected);
  return waiting.length ? `The match starts when everyone is ready. Waiting for ${names(waiting)}.` : '';
}

// ---- scanning a player's shirt ----

function startScan(p) {
  scanning = { id: p.id, name: p.name, samples: null };
  $('#scanTitle').textContent = `Point at ${p.name}'s chest from a few steps away`;
  $('#scanGo').textContent = `Scan ${p.name}`;
  show('scan');
}
$('#scanCancel').onclick = () => { scanning = null; show('lobby'); renderLobby(); };
$('#scanGo').onclick = () => { scanning.samples = []; $('#scanGo').textContent = 'Hold still…'; };

function onScanLook() {
  $('#scanGo').disabled = !target || !!scanning.samples;
  $('#scanSwatch').style.background = target?.tint ?? '';
  if (!scanning.samples || !target) return;
  scanning.samples.push(target.sig);
  if (scanning.samples.length < 6) return;
  net.send('scan', { id: scanning.id, sig: averageSignatures(scanning.samples), tint: target.tint });
  sound.pickup();
  scanning = null;
  show('lobby');
  renderLobby();
}

// ---- in the match ----

const cells = $('#health .cells');
cells.append(...Array.from({ length: 10 }, () => el('i')));

/** Rounds left, counting shots the server has not answered yet. */
const ammoLeft = () => Math.max(0, state.you.ammo - inFlight.length);

function renderGame() {
  const mine = me(), playing = state.phase === 'playing';
  $('#rivals').replaceChildren(...state.players.filter((p) => p !== mine).map((p) => {
    const d = el('div', `rival glass${p.alive ? '' : ' gone'}`);
    d.style.setProperty('--c', colorVar(p));
    d.style.setProperty('--hp', `${p.health}%`);
    d.append(el('span', '', p.name), el('i'));
    return d;
  }));
  [...cells.children].forEach((c, i) => c.classList.toggle('on', mine.health > i * 10));
  $('#health strong').textContent = mine.health;
  $('#health').setAttribute('aria-valuenow', mine.health);
  $('#game').classList.toggle('low', mine.health <= 30);
  renderAmmo();
  document.body.classList.toggle('counting', !playing);
  document.body.classList.toggle('out', playing && !mine.alive);
  $('#count').hidden = playing;
  $('#outCard').hidden = !(playing && !mine.alive);
  $('#resume').hidden = camera.on && vision.ready;
  document.body.classList.toggle('resuming', !$('#resume').hidden);
  $('#count p').textContent = state.practice ? 'Anyone in view is a target' : 'Spread out';
}
function renderAmmo() {
  const n = ammoLeft();
  $('#ammo strong').textContent = n;
  $('#ammo .rounds').style.setProperty('--left', `${(n / RULES.maxAmmo) * 100}%`);
  $('#ammo').classList.toggle('low', n <= 3);
}
function feed(text, className) {
  const p = el('p', className, text);
  p.addEventListener('animationend', () => p.remove());
  $('#feed').prepend(p);
  while ($('#feed').children.length > 2) $('#feed').lastChild.remove();
}

const canPlay = () => state?.phase === 'playing' && screenName === 'game' && me()?.alive && camera.on && vision.ready;

async function fire() {
  const now = performance.now();
  if (!canPlay() || now < nextShotAt) return;
  nextShotAt = now + RULES.fireCooldownMs;
  const supply = scene.caseInSights();
  if (!supply && ammoLeft() <= 0) {
    sound.empty();
    feed('Out of ammo. Shoot a supply case');
    return;
  }
  const seenAt = targetAt, seen = target;
  scene.fire();
  sound.shot();
  navigator.vibrate?.(25);
  const id = ++seq;
  if (supply) {
    scene.takeCase(supply);
    net.send('shoot', { seq: id, target: 'crate', crate: supply });
    return;
  }
  inFlight.push(id);
  renderAmmo();
  // Judge the shot by where the phone pointed as the trigger was pulled. The
  // last look is normally recent enough; if not, wait for the current one.
  const hit = now - seenAt < 150 ? seen : await vision.look(camera, zoom, turn);
  net.send('shoot', { seq: id, ...(hit ? { target: 'person', zone: hit.zone, sig: hit.sig } : { target: 'miss' }) });
}

function setAim(on) { aiming = on; $('#aim').classList.toggle('on', on); }

// Hold Aim to zoom, or tap it to keep the zoom on.
let aimDownAt = 0;
$('#aim').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  $('#aim').setPointerCapture(e.pointerId);
  aimDownAt = aiming ? -Infinity : performance.now();
  setAim(true);
});
for (const t of ['pointerup', 'pointercancel']) {
  $('#aim').addEventListener(t, () => { if (performance.now() - aimDownAt > 300) setAim(false); });
}
$('#fire').addEventListener('pointerdown', (e) => { e.preventDefault(); unlockAudio(); fire(); });
addEventListener('keydown', (e) => {
  if (screenName !== 'game' || e.repeat) return;
  if (e.code === 'Space') { e.preventDefault(); fire(); }
  if (e.code === 'ShiftLeft') setAim(true);
});
addEventListener('keyup', (e) => { if (e.code === 'ShiftLeft') setAim(false); });
addEventListener('contextmenu', (e) => { if (screenName !== 'home') e.preventDefault(); });

let quitTimer = 0;
$('#quit').onclick = () => {
  const b = $('#quit');
  clearTimeout(quitTimer);
  if (state.practice || b.classList.contains('sure')) { b.classList.remove('sure'); return leave(); }
  b.classList.add('sure');
  quitTimer = setTimeout(() => b.classList.remove('sure'), 2500);
};
$('#resume').onclick = async () => {
  const b = $('#resume');
  b.disabled = true; b.textContent = 'Getting ready…';
  try { await turnOn(); b.textContent = 'Rejoin the match'; }
  catch (err) { b.textContent = err.message; }
  b.disabled = false;
  if (state && screenName === 'game') renderGame();
};

// ---- results ----

function renderOver() {
  const winner = byId(state.winner), mine = me(), isHost = state.host === state.you.id;
  $('#over').style.setProperty('--c', winner ? colorVar(winner) : 'var(--light)');
  scene.setColor(winner?.color);
  $('#overLabel').textContent = winner === mine ? 'You are the last one standing.' : 'Last one standing.';
  $('#overName').textContent = winner?.name ?? 'Nobody';
  $('#scores').replaceChildren(...[...state.players].sort((a, b) => (b === winner) - (a === winner) || b.outs - a.outs || b.hits - a.hits).map((p) => {
    const tr = el('tr');
    tr.append(el('td', '', p.name), el('td', '', p.outs), el('td', '', p.hits), el('td', '', p.shots ? `${Math.round((p.hits / p.shots) * 100)}%` : '–'));
    return tr;
  }));
  $('#again').hidden = !isHost;
  $('#overWait').textContent = isHost ? '' : `Waiting for ${byId(state.host)?.name ?? 'the host'} to start another round.`;
}
$('#again').onclick = () => net.send('again');

// ---- messages from the server ----

net.on('state', (s) => {
  const before = state?.phase;
  state = s;
  inFlight = inFlight.filter((id) => id > s.you.ack);
  const mine = me();
  scene.setColor(mine.color);
  scene.setCases(s.you.crates);
  if (s.phase !== before) {
    inFlight = [];
    if (s.phase === 'playing') { seq = Math.max(seq, s.you.ack); if (before === 'countdown') sound.go(); }
    if (s.phase === 'over') (s.winner === s.you.id ? sound.win : sound.out)();
  }
  if (s.phase === 'over' && before !== 'over') endLandscape();
  if (s.phase === 'countdown') startsAt = performance.now() + s.startsIn;
  if (scanning && (s.phase !== 'lobby' || !byId(scanning.id))) scanning = null;
  if (s.phase === 'lobby') { document.body.classList.remove('counting', 'out'); if (!scanning) show('lobby'); renderLobby(); }
  else if (s.phase === 'over') { document.body.classList.remove('counting', 'out'); show('over'); renderOver(); }
  else { show('game'); renderGame(); }
});
net.on('hit', ({ by, id, amount, zone, health }) => {
  if (by === state.you.id) {
    restart($('#cross em'));
    $('#cross em').classList.toggle('kill', health === 0);
    if (zone === 'head') sound.headshot(); else sound.hit();
    feed(`${byId(id)?.name} −${amount}${zone === 'head' ? ', headshot' : ''}`);
  }
  if (id === state.you.id) {
    restart($('#hurt'));
    sound.hurt();
    navigator.vibrate?.([70, 40, 70]);
    feed(`${byId(by)?.name} hit you −${amount}`);
  }
});
net.on('nohit', ({ reason }) => feed(reason === 'out' ? 'They are already out' : 'Not a player'));
net.on('pickup', ({ amount }) => { sound.pickup(); feed(amount ? `+${amount} ammo` : 'Ammo is full'); });
net.on('out', ({ id, by }) => {
  const who = byId(id), from = byId(by);
  if (id === state.you.id) {
    $('#outCard p').textContent = from ? `${from.name} got you. Lower your phone and stay clear.` : 'You lost connection.';
    sound.out();
    navigator.vibrate?.(400);
  } else if (state.practice) feed('Target down', 'kill');
  else feed(by === state.you.id ? `${who.name} eliminated` : from ? `${from.name} eliminated ${who.name}` : `${who.name} left`, by === state.you.id ? 'kill' : '');
});
net.on('error', ({ message }) => { $('#homeError').textContent = message; });
net.on('kicked', () => { leave(); $('#homeError').textContent = 'The host removed you from the room.'; });
net.on('gone', () => { if (state) { leave(); $('#homeError').textContent = 'You lost your place in that room.'; } });
net.on('online', (on) => document.body.classList.toggle('offline', !on));

// ---- every frame ----

let last = performance.now(), nextLook = 0;
const arrows = $('#arrows'), cross = $('#cross');

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;

  if (screenName === 'home' || screenName === 'over' || (screenName === 'lobby' && !camera.on)) return scene.renderStage(dt, { still });
  if (screenName !== 'game' && screenName !== 'scan') return;

  if (screenName === 'game') setTurn();
  zoom += ((aiming ? AIM_ZOOM : HIP_ZOOM) - zoom) * (1 - Math.exp(-14 * dt));
  camera.video.style.transform = zoom > 1.005 ? `scale(${zoom})` : '';

  // Look for people often, with a breather so the phone does not run hot.
  const looking = screenName === 'scan' || canPlay();
  if (!looking) target = null;
  else if (!vision.pending && now >= nextLook) look();

  if (screenName === 'game') {
    const armed = state.phase === 'playing' && me().alive;
    scene.renderGame(dt, { fov: camera.viewFov(zoom), aiming: aiming ? 1 : 0, armed });
    if (state.phase === 'countdown') tickCountdown();
    drawArrows(armed ? scene.hiddenCases() : []);
    $('#turnHint').hidden = !(turn && motion.active && Math.abs(motion.rightSideUp) < 0.5);
    watchSpeed(now);
  }
  const found = screenName === 'game' && scene.caseInSights();
  cross.className = found ? 'case' : target ? 'person' : '';
}

async function look() {
  const at = performance.now(), on = screenName;
  const found = await vision.look(camera, zoom, turn);
  if (screenName !== on) return;
  target = found;
  targetAt = at;
  nextLook = performance.now() + Math.max(12, vision.cost * 0.35);
  if (scanning) onScanLook();
}

// Phones that cannot hold a smooth picture lose the frosted glass first.
let frames = 0, since = 0;
function watchSpeed(now) {
  if (now - since > 4000) { frames = 0; since = now; return; }
  frames++;
  if (now - since < 2500) return;
  if ((frames * 1000) / (now - since) < 38 && !document.body.classList.contains('lite')) {
    document.body.classList.add('lite');
    scene.lighten();
  }
  frames = 0; since = now;
}
requestAnimationFrame(frame);

function tickCountdown() {
  const n = Math.max(1, Math.ceil((startsAt - performance.now()) / 1000));
  if (n === lastCount) return;
  lastCount = n;
  $('#count strong').textContent = n;
  if (n <= 3) sound.beep();
}

function drawArrows(angles) {
  while (arrows.children.length > angles.length) arrows.lastChild.remove();
  while (arrows.children.length < angles.length) { const a = el('div', 'arrow'); a.append(el('span', '', 'Ammo'), icon('point')); arrows.append(a); }
  const wide = turn ? innerHeight : innerWidth, high = turn ? innerWidth : innerHeight;
  angles.forEach((onPage, i) => {
    const angle = onPage - (turn * Math.PI) / 180;
    const x = Math.cos(angle) * Math.min(wide / 2 - 170, 230), y = Math.sin(angle) * Math.min(high / 2 - 104, 120);
    const [label, tip] = arrows.children[i].children;
    label.style.left = `${x}px`; label.style.top = `${y}px`;
    tip.style.left = `${x + Math.cos(angle) * 32}px`; tip.style.top = `${y + Math.sin(angle) * 19}px`;
    tip.style.transform = `rotate(${angle}rad)`;
  });
}
