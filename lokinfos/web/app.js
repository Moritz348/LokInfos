'use strict';

/* ---------- small helpers ---------- */

const $main = document.getElementById('main');
let loks = [];
let unreadable = [];
let draft = null;        // the loco being edited
let savedDraft = '';     // its state when editing began, to detect unsaved changes
let currentHash = location.hash;
const view = { search: '', filter: 'all', sort: 'name' };

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'value') el.value = value;
    else if (key === 'style') Object.assign(el.style, value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter(c => c != null && c !== false && c !== ''));
  return el;
}

// Not crypto.randomUUID: browsers only offer that on https and on this computer itself.
const newId = () => [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const showDate = iso => /^\d{4}-\d\d-\d\d$/.test(iso || '') ? iso.split('-').reverse().join('.') : (iso || '');

/** Read a number; German decimal commas are fine. NaN when it is not one. */
function num(text) {
  const s = String(text ?? '').trim().replace(',', '.');
  return /^\d*\.?\d+$|^\d+\.$/.test(s) ? Number(s) : NaN;
}

function toast(message, bad) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = bad ? 'show bad' : 'show';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.className = ''; }, bad ? 7000 : 2600);
}

const onThisPc = ['127.0.0.1', 'localhost'].includes(location.hostname);

async function api(method, path, body, type = 'application/json', headers = {}) {
  let reply;
  try {
    reply = await fetch(path, {
      method, body,
      headers: { 'X-LokInfos': '1', ...(body ? { 'Content-Type': type } : {}), ...headers },
    });
  } catch {
    throw new Error(onThisPc ? 'LokInfos läuft nicht mehr. Starte es mit LokInfos.bat neu.' : 'Home Assistant ist gerade nicht erreichbar. Prüfe das WLAN und versuche es noch einmal.');
  }
  const data = await reply.json().catch(() => ({}));
  if (reply.status === 401) throw new Error('Deine Anmeldung bei Home Assistant ist abgelaufen. Öffne LokInfos in der Seitenleiste neu.');
  if (!reply.ok) throw Object.assign(new Error(data.error || 'Das hat nicht geklappt. Bitte versuche es noch einmal.'), { status: reply.status, now: data.now });
  return data;
}

/* ---------- options ---------- */

const SYSTEMS = [['digital', 'Digital'], ['analog-dc', 'Analog Gleichstrom (2-Leiter)'], ['analog-ac', 'Analog Wechselstrom (Märklin)']];
const KINDS = [['', '–'], ['electric', 'Elektrolok'], ['diesel', 'Diesellok'], ['steam', 'Dampflok'], ['railcar', 'Triebwagen / Triebzug'], ['other', 'Sonstige']];
const PROTOCOLS = ['DCC', 'DCC + RailCom', 'mfx', 'Motorola (MM)', 'Selectrix'];
const INTERFACES = ['NEM 651 (6-polig)', 'NEM 652 (8-polig)', '21MTC', 'PluX12', 'PluX16', 'PluX22', 'Next18', 'mSD', 'Verlötet / ohne Stecker'];
const MAKERS = ['Märklin', 'Trix', 'Roco', 'Fleischmann', 'Piko', 'Brawa', 'ESU', 'Liliput', 'Tillig', 'Minitrix', 'Arnold', 'Rivarossi', 'Lima', 'Jouef', 'Gützold', 'LGB'];
const DECODER_MAKERS = ['ESU', 'Zimo', 'Märklin', 'Trix', 'Lenz', 'Kühn', 'Uhlenbrock', 'D&H', 'Tams', 'Viessmann', 'Piko', 'Roco'];
const SCALES = ['H0 (1:87)', 'TT (1:120)', 'N (1:160)', 'Z (1:220)', '0 (1:45)', '1 (1:32)', 'G (1:22.5)'];
const OUTPUTS = ['Licht vorne', 'Licht hinten', 'AUX1', 'AUX2', 'AUX3', 'AUX4', 'AUX5', 'AUX6', 'Sound', 'Decoder intern'];
const F_KEYS = Array.from({ length: 32 }, (_, i) => 'F' + i);
const FUNCTION_IDEAS = ['Spitzenlicht', 'Schlusslicht', 'Führerstandsbeleuchtung', 'Maschinenraumbeleuchtung', 'Innenbeleuchtung', 'Rangierlicht', 'Rangiergang', 'Fernlicht', 'Fahrgeräusch', 'Horn', 'Pfeife', 'Glocke', 'Kupplung', 'Rauchgenerator', 'Stromabnehmer', 'Anfahr-/Bremsverzögerung aus', 'Lautstärke'];

const POSITIONS = [['front', 'Vorne'], ['rear', 'Hinten'], ['cab', 'Führerstand'], ['interior', 'Innenraum'], ['other', 'Andere Stelle']];
const DIRECTIONS = [['forward', 'an bei Vorwärtsfahrt'], ['reverse', 'an bei Rückwärtsfahrt'], ['both', 'an in beiden Richtungen']];
const LAMPS = [['led', 'LED'], ['bulb', 'Glühlampe']];
const WIRINGS = [
  ['series', 'Alle in Reihe, ein Widerstand'],
  ['own', 'Parallel, jede LED mit eigenem Widerstand'],
  ['shared', 'Parallel, ein gemeinsamer Widerstand'],
];
// Typical forward voltages, filled in when a colour is picked.
const LED_COLORS = {
  'Warmweiß': [3.0, '#ffd98a'], 'Kaltweiß': [3.0, '#eaf3ff'], 'Gelb': [2.0, '#ffd21f'], 'Orange': [2.0, '#ff8a1f'],
  'Rot': [1.8, '#ff2d2d'], 'Grün': [2.8, '#22c55e'], 'Blau': [3.0, '#3b82f6'],
};
const COLOR_OPTIONS = [['', '–'], ...Object.keys(LED_COLORS).map(c => [c, c]), ['Weiß / Rot', 'Weiß / Rot (zweifarbig)']];
const RATINGS = ['1/16 W', '1/10 W', '1/8 W', '1/4 W', '1/2 W', '1 W', '2 W'];
// Lead colours of the NEM 650 / NMRA standard. Märklin leads differ, so not used there.
const NEM_WIRES = { 'Licht vorne': 'weiß', 'Licht hinten': 'gelb', 'AUX1': 'grün', 'AUX2': 'violett' };

const SEVERITIES = [['minor', 'Fährt noch, hat aber einen Fehler'], ['stopped', 'Fährt nicht']];
const label = (options, value) => (options.find(o => o[0] === value) || ['', ''])[1];

/* ---------- loco facts ---------- */

const isDigital = lok => lok.system === 'digital';
const isMaerklin = lok => /märklin|maerklin|trix/i.test(lok.decoder?.maker || '');
const openIssues = lok => (lok.log || []).filter(e => e.kind === 'issue' && !e.fixed);
const lokName = lok => lok.name || lok.number || 'Lok ohne Namen';

/** The state comes from the open problems, so it can never disagree with them. */
function state(lok) {
  const open = openIssues(lok);
  if (open.some(e => e.severity === 'stopped')) return ['stopped', 'Außer Betrieb'];
  if (open.length) return ['minor', open.length === 1 ? '1 offenes Problem' : `${open.length} offene Probleme`];
  return ['ok', 'Einsatzbereit'];
}

const sameAddress = (lok, address = lok.address) => !address || !isDigital(lok) ? [] :
  loks.filter(o => o.id !== lok.id && isDigital(o) && String(o.address || '').trim() === String(address).trim());

/* ---------- resistors ---------- */

/** "470", "4k7", "1,5k", "2M2", "4R7" -> ohms */
function parseOhm(text) {
  const s = String(text ?? '').trim().replace(/\s|Ω|ohms?/gi, '').replace(',', '.');
  let m = s.match(/^(\d+)([RkKM])(\d+)$/);
  if (m) return Number(`${m[1]}.${m[3]}`) * { R: 1, K: 1e3, M: 1e6 }[m[2].toUpperCase()];
  m = s.match(/^(\d*\.?\d+)([RkKM]?)$/);
  return m ? Number(m[1]) * { '': 1, R: 1, K: 1e3, M: 1e6 }[m[2].toUpperCase()] : NaN;
}

function showOhm(ohm) {
  const tidy = n => String(Number(n.toPrecision(4))).replace('.', ',');
  if (ohm >= 1e6) return tidy(ohm / 1e6) + ' MΩ';
  if (ohm >= 1e3) return tidy(ohm / 1e3) + ' kΩ';
  return tidy(ohm) + ' Ω';
}

const BANDS = [['schwarz', '#1a1a1a'], ['braun', '#7a4419'], ['rot', '#d11f1f'], ['orange', '#f07c13'], ['gelb', '#f5d90a'],
  ['grün', '#1f9d4d'], ['blau', '#2563eb'], ['violett', '#8b3fc7'], ['grau', '#8d9296'], ['weiß', '#ffffff']];
const MULTIPLIERS = { '-1': ['gold', '#c9a227'], '-2': ['silber', '#c0c5c9'] };

/** Colour rings without the tolerance ring; null if the value has no ring code. */
function bands(ohm) {
  if (!(ohm >= 0.1)) return null;
  for (const digits of [2, 3]) {
    let power = Math.floor(Math.log10(ohm) + 1e-9) - (digits - 1);
    const figure = Math.round(ohm / 10 ** power);
    if (Math.abs(figure * 10 ** power - ohm) > ohm * 1e-6) continue;
    const multiplier = power < 0 ? MULTIPLIERS[power] : BANDS[power];
    return multiplier ? [...String(figure)].map(d => BANDS[d]).concat([multiplier]) : null;
  }
  return null;
}

function resistor(ohm) {
  const rings = bands(ohm);
  if (!rings) return null;
  const names = rings.map(r => r[0]).join(', ');
  return h('span', { class: 'rings' },
    h('span', { class: 'resistor', 'aria-hidden': 'true' }, rings.map(r => h('i', { style: { background: r[1] } }))),
    h('span', { class: 'muted' }, names));
}

const E24 = [10, 11, 12, 13, 15, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91, 100];

/** Works out the resistor for an LED group. Returns null while values are missing. */
function ledMath(light) {
  if (light.lamp !== 'led') return null;
  const supply = num(light.supply), vf = num(light.vf), target = num(light.current);
  const count = Math.max(1, Math.round(num(light.count)) || 1);
  if (!(supply > 0 && vf > 0)) return null;
  const wiring = count === 1 ? 'series' : light.wiring;
  const drop = supply - (wiring === 'series' ? count * vf : vf);
  if (drop <= 0) return { tooLow: true };
  const branches = wiring === 'shared' ? count : 1;   // LEDs whose current runs through one resistor
  const out = { wiring, count };
  if (target > 0) {
    const exact = drop / (target / 1000 * branches);
    const power = Math.floor(Math.log10(exact)) - 1;
    out.exact = exact;
    out.pick = Number((E24.find(v => v * 10 ** power >= exact * 0.999999) * 10 ** power).toPrecision(3));
    out.pickWatts = drop * drop / out.pick;
  }
  const installed = parseOhm(light.resistor);
  if (installed > 0) {
    out.actual = drop / installed / branches * 1000;
    out.watts = drop * drop / installed;
    out.over = target > 0 && out.actual > target * 1.1;
  }
  return out;
}

const showMa = ma => `${ma < 10 ? ma.toFixed(1).replace('.', ',') : Math.round(ma)} mA`;
const showWatts = w => w < 1 ? `${Math.max(1, Math.round(w * 1000))} mW` : `${w.toFixed(1).replace('.', ',')} W`;
const defaultSupply = system => ({ digital: '16', 'analog-dc': '12', 'analog-ac': '24' }[system]);

/* ---------- list ---------- */

function silhouette() {
  const span = h('span', { class: 'nophoto' });
  span.innerHTML = '<svg viewBox="0 0 200 90" aria-hidden="true"><path d="M62 18l14-9h22l14 9M22 24h156l10 24v18H12V48z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M27 32h17v13H21zM156 32h17l6 13h-23zM62 32h22v12H62zM116 32h22v12h-22z" fill="currentColor" opacity=".35"/><g fill="none" stroke="currentColor" stroke-width="3"><circle cx="42" cy="71" r="8"/><circle cx="66" cy="71" r="8"/><circle cx="134" cy="71" r="8"/><circle cx="158" cy="71" r="8"/></g><path d="M0 82h200" stroke="currentColor" stroke-width="3"/></svg>';
  return span;
}

const photo = (lok, alt = '') => lok.photos?.[0]
  ? h('img', { src: 'images/' + lok.photos[0], alt, loading: 'lazy' }) : silhouette();

const addressPlate = lok => isDigital(lok)
  ? h('span', { class: 'plate', title: 'Digitaladresse' }, h('small', {}, 'Adr.'), lok.address || (/^mfx/i.test(lok.protocol || '') ? 'mfx' : '?'))
  : h('span', { class: 'plate analog' }, 'Analog');

const stateBadge = lok => {
  const [cls, text] = state(lok);
  return h('span', { class: 'state ' + cls }, text);
};

const FILTERS = [
  ['all', 'Alle', () => true],
  ['digital', 'Digital', isDigital],
  ['analog', 'Analog', l => !isDigital(l)],
  ['repair', 'Reparatur nötig', l => openIssues(l).length > 0],
];

function matches(lok, text) {
  const hay = JSON.stringify([lok.name, lok.number, lok.maker, lok.article, lok.railway, lok.scale, lok.epoch, lok.address,
    lok.location, lok.notes, label(KINDS, lok.kind), lok.decoder, lok.log, lok.functions, lok.lights]).toLowerCase();
  return text.toLowerCase().split(/\s+/).every(word => hay.includes(word));
}

/** On the first start in Home Assistant: take over the data folder from the PC. */
function restoreBox() {
  const status = h('p', { role: 'status' });
  const input = h('input', { type: 'file', webkitdirectory: true, onchange: () => restore([...input.files]) });
  const restore = async files => {
    // "LokInfos/data/loks/x.json" and "data/loks/x.json" both work.
    const found = files.map(file => ({ file, name: file.webkitRelativePath.match(/^(?:.*\/)?data\/(anlage\.json|(?:loks|images|models)\/[^/]+)$/)?.[1] })).filter(f => f.name);
    if (!found.some(f => f.name.startsWith('loks/'))) {
      status.textContent = 'In diesem Ordner sind keine Loks. Wähle den Ordner „data“ aus deinem LokInfos-Ordner.';
      return;
    }
    // Locos last, so that their pictures are already there.
    found.sort((a, b) => a.name.startsWith('loks/') - b.name.startsWith('loks/'));
    input.disabled = true;
    writing++;
    const failed = [];
    for (const [i, { file, name }] of found.entries()) {
      status.textContent = `Datei ${i + 1} von ${found.length} wird übernommen…`;
      try {
        await api('POST', 'api/restore/' + name, file, 'application/octet-stream');
      } catch (err) {
        failed.push(`${name}: ${err.message}`);
      }
    }
    writing--;
    writes++;
    input.disabled = false;
    try {
      ({ loks, unreadable } = await api('GET', 'api/loks'));
    } catch (err) {
      failed.push(err.message);
    }
    loks.forEach(remember);
    anlage = null;
    if (failed.length) {
      input.value = '';
      status.textContent = `Nicht übernommen: ${failed.join(' ')} Du kannst den Ordner einfach noch einmal auswählen.`;
      return;
    }
    route();
    toast(`${loks.length} Loks übernommen.`);
  };
  return h('div', { class: 'restore' }, h('h2', {}, 'LokInfos schon auf dem PC benutzt?'),
    h('p', {}, 'Wähle dort den Ordner „LokInfos“ oder „data“ aus. Loks, Fotos, 3D-Modelle und die Anlage werden übernommen, auf dem PC bleibt alles erhalten.'),
    h('label', { class: 'drop' }, input, h('b', {}, 'Ordner auswählen')), status);
}

function renderList() {
  document.title = 'LokInfos';
  if (!loks.length) {
    $main.replaceChildren(unreadableNote(), h('section', { class: 'empty' }, silhouette(),
      h('h1', {}, 'Noch keine Loks'),
      h('p', {}, 'Lege deine erste Lok mit Foto, Decoder, Beleuchtung und Funktionen an. Für den Anfang reicht ein Name.'),
      h('div', { class: 'actions' }, h('a', { class: 'btn primary', href: '#/new' }, 'Lok hinzufügen'),
        h('a', { class: 'btn', href: '#/ecos' }, 'Von der ECoS importieren')),
      !onThisPc && restoreBox()));
    return;
  }
  const grid = h('div', { class: 'grid' });
  const tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': 'Anzeigen' });

  const refresh = () => {
    tabs.replaceChildren(...FILTERS.map(([id, text, test]) => h('button', {
      type: 'button', 'aria-pressed': String(view.filter === id),
      onclick: () => { view.filter = id; refresh(); },
    }, text, h('b', {}, String(loks.filter(test).length)))));
    const test = FILTERS.find(f => f[0] === view.filter)[2];
    const byName = (a, b) => lokName(a).localeCompare(lokName(b), 'de', { numeric: true });
    const order = {
      name: byName,
      address: (a, b) => (num(a.address) || Infinity) - (num(b.address) || Infinity) || byName(a, b),
      repair: (a, b) => ['stopped', 'minor', 'ok'].indexOf(state(a)[0]) - ['stopped', 'minor', 'ok'].indexOf(state(b)[0]) || byName(a, b),
    };
    // Infinity - Infinity is NaN, which falls through to the name order.
    const shown = loks.filter(l => test(l) && matches(l, view.search.trim())).sort(order[view.sort]);
    grid.replaceChildren(...(shown.length ? shown.map(card) : [h('p', { class: 'muted nothing' }, 'Keine Lok passt zu dieser Suche.')]));
  };

  $main.replaceChildren(unreadableNote(), h('div', { class: 'toolbar' },
    tabs,
    h('input', {
      type: 'search', placeholder: 'Name, Nummer, Decoder suchen…', 'aria-label': 'Suchen', value: view.search,
      oninput: e => { view.search = e.target.value; refresh(); },
    }),
    select([['name', 'Nach Name'], ['address', 'Nach Adresse'], ['repair', 'Reparaturen zuerst']], view.sort,
      v => { view.sort = v; refresh(); }, { 'aria-label': 'Sortieren' })), grid);
  refresh();
}

const unreadableNote = () => unreadable.length
  ? h('p', { class: 'warn' }, `Diese Dateien in data/loks konnten nicht gelesen werden und fehlen hier: ${unreadable.join(', ')}`) : h('span');

const card = lok => h('a', { class: 'card', href: '#/lok/' + lok.id },
  h('div', { class: 'pic' }, photo(lok), addressPlate(lok)),
  h('div', { class: 'cardtext' },
    h('h2', {}, lokName(lok)),
    h('p', { class: 'muted' }, [lok.name && lok.number, lok.maker, lok.article].filter(Boolean).join(' · ') || ' '),
    stateBadge(lok)));

/* ---------- detail ---------- */

const facts = pairs => {
  const rows = pairs.filter(p => p[1]);
  return rows.length ? h('dl', {}, rows.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))) : null;
};

const section = (title, action, ...content) => h('section', { class: 'panel' },
  h('div', { class: 'panelhead' }, h('h2', {}, title), action), content);

function renderLok(lok) {
  document.title = lokName(lok) + ' – LokInfos';
  const d = lok.decoder || {};
  const clash = sameAddress(lok);
  const edit = part => h('a', { class: 'link', href: `#/edit/${lok.id}/${part}` }, 'Bearbeiten');
  const big = h('div', { class: 'bigpic' });
  const showPhoto = name => big.replaceChildren(name ? h('img', { src: 'images/' + name, alt: lokName(lok) }) : photo(lok, lokName(lok)));
  const views = [
    (lok.photos?.length || !(lok.spin?.length || lok.model)) && ['Foto', () => showPhoto()],
    lok.spin?.length && ['360°', () => showSpin(big, lok.spin)],
    lok.model && ['3D-Modell', () => show3d(big, lok.model)],
  ].filter(Boolean);
  const viewTabs = h('div', { class: 'tabs viewtabs', role: 'group', 'aria-label': 'Ansicht' }, views.length > 1 && views.map(([text, open], i) =>
    h('button', { type: 'button', 'aria-pressed': String(i === 0), onclick: () => openView(i) }, text)));
  const openView = i => {
    [...viewTabs.children].forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
    views[i][1]();
  };
  const thumbs = (lok.photos || []).length > 1 && h('div', { class: 'thumbs' }, lok.photos.map((name, i) =>
    h('button', { type: 'button', 'aria-label': `Foto ${i + 1}`, onclick: () => { openView(0); showPhoto(name); } },
      h('img', { src: 'images/' + name, alt: '' }))));

  $main.replaceChildren(...[
    h('div', { class: 'crumbs' }, h('a', { class: 'link', href: '#/' }, '← Alle Loks'),
      h('span', { class: 'actions' },
        h('button', { type: 'button', class: 'btn quiet', onclick: () => removeLok(lok) }, 'Löschen'),
        h('a', { class: 'btn', href: '#/edit/' + lok.id }, 'Lok bearbeiten'))),
    h('div', { class: 'hero' },
      h('div', {}, big, viewTabs, thumbs),
      h('div', { class: 'herotext' },
        h('h1', {}, lokName(lok)),
        lok.name && lok.number && h('p', { class: 'number' }, lok.number),
        h('div', { class: 'row' }, addressPlate(lok), stateBadge(lok)),
        clash.length > 0 && h('p', { class: 'warn' }, `Adresse ${lok.address} ist mehrfach vergeben, auch an: ${clash.map(lokName).join(', ')}. Diese Loks reagieren gleichzeitig.`),
        facts([
          ['System', label(SYSTEMS, lok.system)], ['Hersteller', lok.maker], ['Artikelnummer', lok.article], ['Spur / Maßstab', lok.scale],
          ['Bauart', lok.kind && label(KINDS, lok.kind)], ['Bahngesellschaft', lok.railway], ['Epoche', lok.epoch], ['Motor', lok.motor],
          ['Haftreifen', lok.tyres], ['Kupplung', lok.coupler], ['Aufbewahrt', lok.location], ['Gekauft', showDate(lok.bought)], ['Preis', lok.price],
        ]))),
    workshop(lok),
    section('Beleuchtung und Widerstände', edit('lights'), lightsView(lok)),
    section('Funktionen und Anschlüsse', edit('functions'), functionsView(lok)),
    isDigital(lok) && section('Decoder', edit('decoder'),
      facts([
        ['Adresse', lok.address], ['Protokoll', lok.protocol], ['Hersteller', d.maker], ['Decodertyp', d.model], ['Schnittstelle', d.plug],
        ['Sound', d.sound], ['Lautsprecher', d.speaker], ['Firmware', d.firmware],
      ]) || h('p', { class: 'muted' }, 'Noch keine Decoderdaten eingetragen.'),
      (lok.cvs || []).length > 0 && table(['CV', 'Wert', 'Funktion'], lok.cvs.map(c => [h('b', {}, c.cv), c.value, c.note]))),
    lok.notes && section('Notizen', edit('notes'), h('p', { class: 'pre' }, lok.notes)),
  ].filter(Boolean));
  openView(0);
}

const table = (heads, rows) => h('div', { class: 'scroll' }, h('table', {},
  h('thead', {}, h('tr', {}, heads.map(t => h('th', { scope: 'col' }, t)))),
  h('tbody', {}, rows.map(r => h('tr', {}, r.map(c => h('td', {}, c || h('span', { class: 'muted' }, '–'))))))));

function lampDot(light) {
  const color = light.color === 'Weiß / Rot' ? 'linear-gradient(90deg,#fff 50%,#ff2d2d 50%)' : LED_COLORS[light.color]?.[1] || '#ffe2a8';
  return h('i', { class: 'lamp', style: { background: color }, 'aria-hidden': 'true' });
}

function lightsView(lok) {
  const lights = lok.lights || [];
  if (!lights.length) return h('p', { class: 'muted' }, 'Noch keine Beleuchtung eingetragen.');
  return h('div', { class: 'lights' }, lights.map(l => {
    const count = Math.max(1, Math.round(num(l.count)) || 1);
    const ohm = parseOhm(l.resistor);
    const m = ledMath(l);
    const led = l.lamp === 'led';
    return h('article', { class: 'light' },
      h('h3', {}, lampDot(l), label(POSITIONS, l.position), l.name && ` – ${l.name}`),
      h('p', {}, `${count} × ${[label(LAMPS, l.lamp), l.color].filter(Boolean).join(' in ')}, ${label(DIRECTIONS, l.direction)}`),
      h('div', { class: 'ohm' },
        h('strong', {}, ohm > 0 ? showOhm(ohm) : l.resistor || (led ? 'Kein Widerstand eingetragen' : 'Kein Widerstand')),
        ohm > 0 && l.rating && h('span', { class: 'muted' }, l.rating),
        ohm > 0 && resistor(ohm)),
      m?.over && h('p', { class: 'warn' }, `Etwa ${showMa(m.actual)} pro LED, mehr als die geplanten ${l.current} mA.`),
      facts([
        ['Widerstand sitzt in', l.resistorPlace], ['Schaltung', led && count > 1 && label(WIRINGS, l.wiring)],
        ['LED-Strom', m?.actual && `etwa ${showMa(m.actual)} bei ${l.supply} V`],
        ['Angeschlossen an', [l.output, l.wire && `Kabel ${l.wire}`].filter(Boolean).join(', ')], ['Geschaltet mit', l.key], ['Notiz', l.note],
      ]));
  }));
}

function functionsView(lok) {
  const list = lok.functions || [];
  if (!list.length) return h('p', { class: 'muted' }, 'Noch keine Funktionen oder Anschlüsse eingetragen.');
  const digital = isDigital(lok);
  return table([...(digital ? ['Taste'] : []), 'Funktion', digital ? 'Decoderausgang' : 'Angeschlossen an', 'Kabel', 'Notiz'],
    list.map(f => [...(digital ? [f.key && h('span', { class: 'key' }, f.key)] : []), f.what, f.output, f.wire, f.note]));
}

/* ---------- workshop (for locos and for switches) ---------- */

const isArticle = owner => 'route' in owner;
const severities = owner => isArticle(owner) ? [['minor', 'Schaltet noch, hat aber einen Fehler'], ['stopped', 'Schaltet nicht']] : SEVERITIES;
const saveLog = (owner, log) => isArticle(owner) ? saveArticle({ ...owner, log }) : saveLok({ ...owner, log });

function workshop(lok) {
  const entries = [...(lok.log || [])];
  const open = entries.filter(e => e.kind === 'issue' && !e.fixed).sort((a, b) => b.date.localeCompare(a.date));
  const dateOf = e => e.fixed || e.date;
  const done = entries.filter(e => e.kind !== 'issue' || e.fixed).sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
  const change = e => h('button', { type: 'button', class: 'link', onclick: () => entryDialog(lok, e.kind, e) }, 'Bearbeiten');
  return section('Werkstatt',
    h('span', { class: 'actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => entryDialog(lok, 'service') }, 'Arbeit eintragen'),
      h('button', { type: 'button', class: 'btn alert', onclick: () => entryDialog(lok, 'issue') }, 'Problem melden')),
    open.map(e => h('article', { class: 'issue ' + e.severity },
      h('div', {},
        h('h3', {}, e.title),
        h('p', { class: 'muted' }, `${label(severities(lok), e.severity)} · seit ${showDate(e.date)}`),
        e.details && h('p', { class: 'pre' }, e.details)),
      h('span', { class: 'actions' }, change(e),
        h('button', { type: 'button', class: 'btn primary', onclick: () => entryDialog(lok, 'fix', e) }, 'Repariert')))),
    done.length > 0 && h('ol', { class: 'history' }, done.map(e => h('li', {},
      h('time', { datetime: dateOf(e) }, showDate(dateOf(e))),
      h('div', {},
        h('h3', {}, e.title),
        e.details && h('p', { class: 'pre muted' }, e.details),
        e.kind === 'issue' && h('p', { class: 'pre' }, h('b', {}, 'Behoben: '), e.fix),
        e.parts && h('p', {}, h('b', {}, 'Teile: '), e.parts)),
      change(e)))),
    !entries.length && h('p', { class: 'muted' }, 'Bisher keine Probleme und keine Reparaturen.'));
}

/** mode: issue (report), fix (close a problem) or service (work without a problem) */
function entryDialog(lok, mode, entry) {
  const e = entry ? { ...entry } : {
    id: newId(), kind: mode, title: '', details: '', date: today(), ...(mode === 'issue' ? { severity: 'minor' } : { parts: '' }),
  };
  if (mode === 'fix') { e.fixed = today(); e.fix = ''; e.parts = ''; }
  const heading = {
    issue: entry ? 'Eintrag bearbeiten' : 'Problem melden', fix: 'Wie hast du es repariert?', service: entry ? 'Eintrag bearbeiten' : 'Arbeit eintragen',
  }[mode];
  const error = h('p', { class: 'warn', hidden: true });

  const save = async log => {
    try {
      await saveLog(lok, log);
      dialog.close();
      route();
      return true;
    } catch (err) {
      error.hidden = false;
      error.textContent = err.message;
    }
  };
  const others = () => (lok.log || []).filter(x => x.id !== e.id);

  const dialog = h('dialog', { onclose: () => dialog.remove() }, h('form', {
    onsubmit: async ev => {
      ev.preventDefault();
      if (await save([...others(), e])) toast(mode === 'fix' ? 'Als repariert eingetragen.' : 'Gespeichert.');
    },
  },
    h('h2', {}, heading),
    mode === 'fix' ? h('p', { class: 'muted' }, `Problem: ${e.title}`) : [
      field(e, 'title', mode === 'issue' ? 'Was ist kaputt?' : 'Was hast du gemacht?', { required: true, ph: isArticle(lok) ? (mode === 'issue' ? 'z. B. Weichenzunge klemmt' : 'z. B. Antrieb gereinigt') : mode === 'issue' ? 'z. B. Licht vorne bleibt aus' : 'z. B. Getriebe geölt, neue Haftreifen' }),
      mode === 'issue' && field(e, 'severity', 'Wie schlimm ist es?', { options: severities(lok) }),
      field(e, 'details', 'Details', { area: true }),
      field(e, 'date', 'Datum', { type: 'date', required: true }),
    ],
    e.fixed && field(e, 'fix', 'Was du gemacht hast', { area: true, required: true, ph: isArticle(lok) ? 'z. B. Weichenantrieb ersetzt' : 'z. B. Defekte LED und ihren 1-kΩ-Widerstand ersetzt' }),
    (e.fixed || mode === 'service') && field(e, 'parts', 'Verwendete Teile'),
    e.fixed && field(e, 'fixed', 'Repariert am', { type: 'date', required: true }),
    error,
    h('div', { class: 'dialogfoot' },
      entry && mode !== 'fix' && h('button', {
        type: 'button', class: 'btn quiet',
        onclick: async () => { if (confirm('Diesen Eintrag löschen?') && await save(others())) toast('Eintrag gelöscht.'); },
      }, 'Löschen'),
      entry && mode !== 'fix' && e.fixed && h('button', {
        type: 'button', class: 'btn quiet',
        onclick: async () => {
          // Keep what was tried before, it helps when the fault comes back.
          const { fixed, fix, parts, ...rest } = e;
          rest.details = [rest.details, `Frühere Reparatur (${showDate(fixed)}): ${fix}${parts ? `, Teile: ${parts}` : ''}`].filter(Boolean).join('\n');
          if (await save([...others(), rest])) toast('Das Problem ist wieder offen.');
        },
      }, 'Wieder kaputt'),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Abbrechen'),
      h('button', { class: 'btn primary' }, mode === 'fix' ? 'Als repariert eintragen' : 'Speichern'))));
  document.body.append(dialog);
  dialog.showModal();
}

/* ---------- editor ---------- */

function select(options, value, onchange, props = {}) {
  const el = h('select', { ...props, onchange: e => onchange(e.target.value) },
    options.map(([v, text]) => h('option', { value: v }, text)));
  el.value = value ?? options[0][0];
  return el;
}

/** A labelled input that writes straight into obj[key]. */
function field(obj, key, text, o = {}) {
  const set = value => { obj[key] = value; o.then?.(value); };
  let input, list;
  if (o.options) input = select(o.options, obj[key], set);
  else if (o.area) input = h('textarea', { rows: 3, required: o.required, placeholder: o.ph, value: obj[key] ?? '', oninput: e => set(e.target.value) });
  else {
    if (o.list) list = h('datalist', { id: 'l' + newId() }, o.list.map(v => h('option', { value: v })));
    input = h('input', {
      type: o.type || 'text', required: o.required, placeholder: o.ph, inputmode: o.mode, list: list?.id,
      autocomplete: 'off', value: obj[key] ?? '', oninput: e => set(e.target.value),
    });
  }
  return h('label', { class: 'field' + (o.wide || o.area ? ' wide' : '') }, h('span', {}, text), input, list);
}

const blankLok = () => ({
  id: newId(), name: '', number: '', system: 'digital', address: '', protocol: '', photos: [], spin: [], model: '',
  decoder: {}, functions: [], lights: [], cvs: [], log: [],
});

function renderEditor(part) {
  const lok = draft;
  const isNew = !loks.some(l => l.id === lok.id);
  document.title = isNew ? 'Neue Lok – LokInfos' : `${lokName(lok)} bearbeiten – LokInfos`;
  const digital = isDigital(lok);
  const clash = h('p', { class: 'warn wide', hidden: true });
  const checkAddress = () => {
    const same = sameAddress(lok);
    clash.hidden = !same.length;
    clash.textContent = same.length ? `Adresse ${lok.address} ist schon vergeben an: ${same.map(lokName).join(', ')}.` : '';
  };
  checkAddress();
  const block = (id, title, ...content) => h('section', { class: 'panel', id }, h('h2', {}, title), content);
  const back = isNew ? '#/' : '#/lok/' + lok.id;

  $main.replaceChildren(h('form', { class: 'editor', onsubmit: e => { e.preventDefault(); submitDraft(e.submitter); } },
    h('div', { class: 'savebar' },
      h('h1', {}, isNew ? 'Neue Lok' : lokName(lok)),
      h('span', { class: 'actions' }, h('a', { class: 'btn', href: back }, 'Abbrechen'), h('button', { class: 'btn primary' }, 'Lok speichern'))),
    block('basics', 'Lok',
      photoEditor(lok),
      h('div', { class: 'fields' },
        field(lok, 'name', 'Name', { required: true, ph: 'z. B. BR 103 TEE' }),
        field(lok, 'number', 'Betriebsnummer', { ph: 'z. B. 103 113-7' }),
        field(lok, 'system', 'System', { options: SYSTEMS, then: () => renderEditor() }),
        field(lok, 'kind', 'Bauart', { options: KINDS }),
        field(lok, 'maker', 'Hersteller', { list: MAKERS }),
        field(lok, 'article', 'Artikelnummer'),
        field(lok, 'scale', 'Spur / Maßstab', { list: SCALES }),
        field(lok, 'railway', 'Bahngesellschaft', { ph: 'z. B. DB, ÖBB, SBB' }),
        field(lok, 'epoch', 'Epoche', { list: ['I', 'II', 'III', 'IV', 'V', 'VI'] }),
        field(lok, 'motor', 'Motor'),
        field(lok, 'tyres', 'Haftreifen', { ph: 'Größe oder Teilenummer' }),
        field(lok, 'coupler', 'Kupplung'),
        field(lok, 'location', 'Aufbewahrungsort'),
        field(lok, 'bought', 'Gekauft am', { type: 'date' }),
        field(lok, 'price', 'Preis'))),
    block('views', '360°-Ansicht und 3D-Modell', viewsEditor(lok)),
    digital && block('decoder', 'Decoder',
      h('div', { class: 'fields' },
        field(lok, 'address', 'Digitaladresse', { mode: 'numeric', ph: 'Nummer in deiner Zentrale', then: checkAddress }),
        field(lok, 'protocol', 'Protokoll', { list: PROTOCOLS }),
        clash,
        field(lok.decoder, 'maker', 'Decoderhersteller', { list: DECODER_MAKERS }),
        field(lok.decoder, 'model', 'Decodertyp', { ph: 'z. B. LokPilot 5' }),
        field(lok.decoder, 'plug', 'Schnittstelle', { list: INTERFACES }),
        field(lok.decoder, 'sound', 'Sound', { ph: 'z. B. keiner oder Projekt' }),
        field(lok.decoder, 'speaker', 'Lautsprecher'),
        field(lok.decoder, 'firmware', 'Firmware')),
      h('h3', {}, 'CV-Werte'),
      rows(lok.cvs, () => ({ cv: '', value: '', note: '' }), 'CV hinzufügen', c => [
        field(c, 'cv', 'CV', { mode: 'numeric' }), field(c, 'value', 'Wert'), field(c, 'note', 'Funktion')], 'cvrow')),
    block('lights', 'Beleuchtung und Widerstände',
      rows(lok.lights, () => ({
        position: lok.lights.some(l => l.position === 'front') ? 'rear' : 'front', name: '',
        direction: lok.lights.some(l => l.position === 'front') ? 'reverse' : 'forward',
        lamp: 'led', count: '1', color: 'Warmweiß', wiring: 'own', supply: defaultSupply(lok.system), vf: '3', current: '5',
        resistor: '', rating: '', resistorPlace: '', output: '', wire: '', key: digital ? 'F0' : '', note: '',
      }), 'Licht hinzufügen', (l, redraw) => lightFields(lok, l, redraw), 'lightrow')),
    block('functions', 'Funktionen und Anschlüsse',
      h('p', { class: 'muted' }, digital ? 'Welche Taste was schaltet und an welchem Decoderausgang und Kabel es hängt. Bei Motor- oder Schleiferkabeln die Taste einfach leer lassen.'
        : 'Was wo angeschlossen ist: Motor, Stromabnahme, Rauchgenerator und so weiter.'),
      rows(lok.functions, () => ({ key: digital ? nextKey(lok) : '', what: '', output: '', wire: '', note: '' }),
        digital ? 'Funktion hinzufügen' : 'Anschluss hinzufügen', (f, redraw) => [
          digital && field(f, 'key', 'Taste', { options: [['', '–'], ...F_KEYS.map(k => [k, k])] }),
          field(f, 'what', 'Funktion', { list: FUNCTION_IDEAS }),
          field(f, 'output', digital ? 'Decoderausgang' : 'Angeschlossen an', { list: digital ? OUTPUTS : [], then: v => fillWire(lok, f, v, redraw) }),
          field(f, 'wire', 'Kabelfarbe'),
          field(f, 'note', 'Notiz')], digital ? 'fnrow' : 'fnrow nokey')),
    block('notes', 'Notizen', field(lok, 'notes', 'Sonstiges', { area: true })),
    h('div', { class: 'endsave' }, h('button', { class: 'btn primary' }, 'Lok speichern'))));
  if (part) document.getElementById(part)?.scrollIntoView();
}

function nextKey(lok) {
  const used = new Set(lok.functions.map(f => f.key));
  return F_KEYS.find(k => !used.has(k)) || '';
}

function fillWire(lok, item, output, redraw) {
  if (!isDigital(lok) || item.wire || isMaerklin(lok) || !NEM_WIRES[output]) return;
  item.wire = NEM_WIRES[output];
  redraw('Decoderausgang');
}

/** An editable list. make() builds a new item, cells(item, redraw) its inputs. */
function rows(items, make, addText, cells, cls) {
  const box = h('div', { class: 'rows' });
  const build = item => {
    const row = h('div', { class: 'erow ' + cls });
    const redraw = focus => {
      row.replaceChildren(...cells(item, redraw).flat().filter(Boolean),
        h('button', {
          type: 'button', class: 'link remove', onclick: () => { items.splice(items.indexOf(item), 1); row.remove(); },
        }, 'Entfernen'));
      const el = focus && [...row.querySelectorAll('.field')].find(f => f.firstChild.textContent === focus)?.querySelector('input,select');
      if (!el) return;
      el.focus();
      if (el.tagName === 'INPUT') el.setSelectionRange(el.value.length, el.value.length);  // keep typing at the end
    };
    redraw();
    return row;
  };
  box.append(...items.map(build));
  return [box, h('button', {
    type: 'button', class: 'btn',
    onclick: () => {
      const item = make();
      items.push(item);
      const row = build(item);
      box.append(row);
      row.querySelector('input,select').focus();
    },
  }, addText)];
}

function lightFields(lok, l, redraw) {
  const digital = isDigital(lok);
  const led = l.lamp === 'led';
  const many = num(l.count) > 1;
  const result = h('div', { class: 'calc', 'aria-live': 'polite' });
  const calc = () => result.replaceChildren(...calcView(lok, l, calc, redraw));
  const parts = [
    h('div', { class: 'fields' },
      field(l, 'position', 'Wo', { options: POSITIONS }),
      field(l, 'name', 'Name', { ph: 'z. B. oberes Spitzenlicht' }),
      field(l, 'direction', 'Wann es leuchtet', { options: DIRECTIONS }),
      field(l, 'lamp', 'Leuchtmittel', { options: LAMPS, then: () => redraw('Leuchtmittel') }),
      field(l, 'count', 'Anzahl', {
        mode: 'numeric', then: () => { if ((num(l.count) > 1) !== many) redraw('Anzahl'); else calc(); },
      }),
      field(l, 'color', 'Farbe', {
        options: COLOR_OPTIONS, then: c => { if (LED_COLORS[c]) l.vf = String(LED_COLORS[c][0]).replace('.', ','); redraw('Farbe'); },
      }),
      led && many && field(l, 'wiring', 'LED-Schaltung', { options: WIRINGS, then: calc }),
      digital && field(l, 'output', 'Decoderausgang', { list: OUTPUTS, then: v => fillWire(lok, l, v, redraw) }),
      !digital && field(l, 'output', 'Angeschlossen an'),
      field(l, 'wire', 'Kabelfarbe'),
      digital && field(l, 'key', 'Funktionstaste', { options: [['', '–'], ...F_KEYS.map(k => [k, k])] }),
      field(l, 'note', 'Notiz')),
    h('div', { class: 'fields ohmfields' },
      field(l, 'resistor', 'Eingebauter Widerstand', { ph: 'z. B. 470, 4k7, 1,5k', then: calc }),
      field(l, 'rating', 'Belastbarkeit', { list: RATINGS }),
      field(l, 'resistorPlace', 'Widerstand sitzt in', { ph: 'z. B. blaues Kabel' }),
      led && field(l, 'supply', 'Versorgungsspannung (V)', { mode: 'decimal', then: calc }),
      led && field(l, 'vf', 'LED-Spannung (V)', { mode: 'decimal', then: calc }),
      led && field(l, 'current', 'Gewünschter LED-Strom (mA)', { mode: 'decimal', then: calc })),
    result];
  calc();
  return parts;
}

function calcView(lok, l, calc, redraw) {
  const out = [];
  const ohm = parseOhm(l.resistor);
  if (l.resistor && !(ohm > 0)) out.push(h('p', { class: 'warn' }, 'Widerstandswert nicht erkannt. Schreibe ihn zum Beispiel als 470, 4k7 oder 1,5k.'));
  if (ohm > 0) out.push(h('p', { class: 'ohm' }, 'Eingebaut: ', h('strong', {}, showOhm(ohm)), resistor(ohm)));
  if (l.lamp !== 'led') return out;
  const m = ledMath(l);
  if (!m) return [...out, h('p', { class: 'muted' }, 'Gib Versorgungsspannung und LED-Spannung ein, um den Widerstand zu berechnen.')];
  if (m.tooLow) return [...out, h('p', { class: 'warn' }, 'Die Versorgungsspannung reicht für diese LEDs nicht aus.')];
  if (m.actual) {
    out.push(h('p', { class: m.over ? 'warn' : 'muted' },
      `Mit diesem Widerstand bekommt jede LED etwa ${showMa(m.actual)}${m.over ? `, mehr als die gewünschten ${l.current} mA` : ''}. Der Widerstand gibt ${showWatts(m.watts)} als Wärme ab.`));
  }
  if (m.pick && m.pick !== ohm) {
    out.push(h('p', { class: 'ohm' }, `Berechnet für ${l.current} mA${m.wiring === 'own' ? ', je LED' : ''}: `, h('strong', {}, showOhm(m.pick)), resistor(m.pick),
      h('button', { type: 'button', class: 'btn small', onclick: () => { l.resistor = showOhm(m.pick).replace(' Ω', '').replace(/ (k|M)Ω/, '$1'); redraw('Eingebauter Widerstand'); } }, 'Übernehmen')));
    if (m.pickWatts > 0.06) out.push(h('p', { class: 'muted' }, `Er würde ${showWatts(m.pickWatts)} als Wärme abgeben. Nimm mindestens die doppelte Belastbarkeit.`));
  }
  if (m.wiring === 'shared') out.push(h('p', { class: 'muted' }, 'Mit einem gemeinsamen Widerstand können die LEDs unterschiedlich hell sein. Fällt eine aus, bekommen die anderen mehr Strom.'));
  if (lok.system === 'analog-ac') out.push(h('p', { class: 'muted' }, 'Bei Wechselstrom braucht eine LED zusätzlich eine Diode gegen die Sperrspannung. Rechne mit der Spitzenspannung, nicht mit den 16 V, die auf dem Trafo stehen.'));
  return out;
}

/* ---------- photos ---------- */

function photoEditor(lok) {
  const strip = h('div', { class: 'photostrip' });
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, onchange: () => { add(input.files); input.value = ''; } });
  const draw = () => strip.replaceChildren(
    ...lok.photos.map((p, i) => h('figure', {},
      h('img', { src: p.startsWith('data:') ? p : 'images/' + p, alt: `Foto ${i + 1}` }),
      h('figcaption', {},
        i === 0 ? h('span', { class: 'muted' }, 'Hauptfoto')
          : h('button', { type: 'button', class: 'link', onclick: () => { lok.photos.unshift(...lok.photos.splice(i, 1)); draw(); } }, 'Als Hauptfoto'),
        h('button', { type: 'button', class: 'link remove', onclick: () => { lok.photos.splice(i, 1); draw(); } }, 'Entfernen')))),
    h('label', {
      class: 'drop',
      ondragover: e => { e.preventDefault(); },
      ondrop: e => { e.preventDefault(); add(e.dataTransfer.files); },
    }, input, h('b', {}, 'Fotos hinzufügen'), h('span', { class: 'muted' }, 'Klicken oder Bilder hierher ziehen')));
  const add = async files => {
    for (const file of [...files]) {
      try {
        lok.photos.push(await shrink(file));
      } catch {
        toast(`${file.name} konnte nicht geöffnet werden. Nimm ein Bild als JPG, PNG oder WebP.`, true);
      }
    }
    draw();
  };
  draw();
  return strip;
}

/** Scale a picture down to 1800 px so the folder stays small. */
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
  const canvas = h('canvas', { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.86);
}

/* ---------- 360° view and 3D model ---------- */

const SPIN_FRAMES = 48;
const fileType = file => file.name.split('.').pop().toLowerCase();

/** One turn of the loco as single pictures; dragging across the box is one full turn. */
function showSpin(box, frames) {
  const images = frames.map(p => { const i = new Image(); i.src = p.startsWith('data:') ? p : 'images/' + p; return i; });
  const img = h('img', { src: images[0].src, alt: '360°-Ansicht', draggable: 'false' });
  const slider = h('input', { type: 'range', min: 0, max: frames.length - 1, value: 0, 'aria-label': 'Lok drehen', oninput: e => show(Number(e.target.value)) });
  let at = 0, start = null;
  const show = n => {
    at = ((n % frames.length) + frames.length) % frames.length;
    img.src = images[at].src;
    slider.value = at;
  };
  const stage = h('div', {
    class: 'spin',
    onpointerdown: e => { start = { x: e.clientX, at }; stage.setPointerCapture(e.pointerId); },
    onpointermove: e => { if (start) show(start.at + Math.round((e.clientX - start.x) / stage.clientWidth * frames.length)); },
    onpointerup: () => { start = null; },
    onpointercancel: () => { start = null; },
  }, img);
  box.replaceChildren(stage, slider);
}

async function show3d(box, name) {
  const stage = h('div', { class: 'stage' }, h('p', { class: 'muted' }, '3D-Modell wird geladen…'));
  box.replaceChildren(stage);
  try {
    const { showModel } = await import('./viewer.js');
    const viewer = await showModel(stage, 'models/' + name);
    box.append(h('span', { class: 'stagetools' },
      h('button', { type: 'button', class: 'btn small', onclick: viewer.tilt }, 'Kippen'),
      h('button', { type: 'button', class: 'btn small', onclick: viewer.reset }, 'Zurücksetzen')));
  } catch (err) {
    console.warn(err);
    stage.replaceChildren(h('p', { class: 'warn' }, 'Dieses 3D-Modell lässt sich nicht anzeigen. Exportiere es am besten noch einmal als GLB.'));
  }
}

/** Take evenly spread pictures out of a video. The video itself is not stored. */
async function videoFrames(file, progress) {
  const video = h('video', { preload: 'auto' });
  video.muted = true;
  const event = (name, start) => new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('timeout')), 15000);
    video.addEventListener(name, () => { clearTimeout(timer); done(); }, { once: true });
    video.addEventListener('error', () => { clearTimeout(timer); fail(new Error('video')); }, { once: true });
    start();
  });
  const url = URL.createObjectURL(file);
  try {
    await event('loadeddata', () => { video.src = url; });
    if (!Number.isFinite(video.duration) || !video.videoWidth) throw new Error('video');
    const scale = Math.min(1, 1100 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = h('canvas', { width: Math.round(video.videoWidth * scale), height: Math.round(video.videoHeight * scale) });
    const ctx = canvas.getContext('2d');
    const frames = [];
    for (let i = 0; i < SPIN_FRAMES; i++) {
      progress(i + 1);
      await event('seeked', () => { video.currentTime = video.duration * (i + 0.5) / SPIN_FRAMES; });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(canvas.toDataURL('image/jpeg', 0.82));
    }
    return frames;
  } finally {
    video.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

function viewsEditor(lok) {
  const spinBox = h('div', { class: 'viewbox' });
  const modelBox = h('div', { class: 'viewbox' });
  const picker = (text, hint, accept, use) => {
    const input = h('input', { type: 'file', accept, onchange: () => { if (input.files[0]) use(input.files[0]); input.value = ''; } });
    return h('label', {
      class: 'drop', ondragover: e => { e.preventDefault(); },
      ondrop: e => { e.preventDefault(); if (e.dataTransfer.files[0]) use(e.dataTransfer.files[0]); },
    }, input, h('b', {}, text), h('span', { class: 'muted' }, hint));
  };
  const remove = action => h('button', { type: 'button', class: 'link remove', onclick: action }, 'Entfernen');

  const drawSpin = () => {
    const preview = h('div', { class: 'bigpic' });
    if (lok.spin.length) showSpin(preview, lok.spin);
    spinBox.replaceChildren(h('h3', {}, 'Video → 360°-Ansicht'), ...(lok.spin.length
      ? [preview, remove(() => { lok.spin = []; drawSpin(); })]
      : [picker('Video hochladen', 'MP4, MOV oder WebM', 'video/*', useVideo),
        h('p', { class: 'muted' }, 'Am besten steht das Handy fest und die Lok dreht sich genau einmal auf einem Drehteller. Danach kannst du sie hier mit der Maus drehen.')]));
  };
  const useVideo = async file => {
    const status = h('p', { role: 'status' });
    const saves = [...$main.querySelectorAll('.editor .btn.primary')];
    saves.forEach(b => { b.disabled = true; });
    spinBox.replaceChildren(h('h3', {}, 'Video → 360°-Ansicht'), status);
    try {
      lok.spin = await videoFrames(file, n => { status.textContent = `Bild ${n} von ${SPIN_FRAMES} wird erstellt…`; });
    } catch (err) {
      console.warn(err);
      toast('Dieses Video lässt sich nicht lesen. Stell die Handykamera auf „Maximale Kompatibilität“ (H.264) oder wandle das Video in MP4 um.', true);
    }
    saves.forEach(b => { b.disabled = false; });
    drawSpin();
  };

  const drawModel = () => {
    const name = lok.model instanceof File ? `${lok.model.name} (wird beim Speichern hochgeladen)` : `${(lok.model || '').split('.').pop().toUpperCase()}-Modell gespeichert`;
    modelBox.replaceChildren(h('h3', {}, 'Fertiges 3D-Modell'), ...(lok.model
      ? [h('p', {}, h('b', {}, name)), remove(() => { lok.model = ''; drawModel(); })]
      : [picker('3D-Modell hochladen', 'GLB, STL oder OBJ', '.glb,.stl,.obj', useModel),
        h('p', { class: 'muted' }, 'Ein echtes 3D-Modell aus Fotos oder Video erstellt dir eine Scan-App am Handy, zum Beispiel KIRI Engine oder Polycam. Dort als GLB exportieren, dann bleiben die Farben erhalten.')]));
  };
  const useModel = file => {
    if (!['glb', 'stl', 'obj'].includes(fileType(file))) {
      toast('Bitte nimm eine GLB-, STL- oder OBJ-Datei.', true);
      return;
    }
    if (file.size > 300 * 1024 * 1024) {
      toast('Das 3D-Modell ist größer als 300 MB. Exportiere es kleiner.', true);
      return;
    }
    lok.model = file;
    drawModel();
  };
  drawSpin();
  drawModel();
  return h('div', { class: 'views' }, spinBox, modelBox);
}

/* ---------- saving ---------- */

/* Two people can work at the same time. Everything from the server carries a _rev.
   If it is out of date when saving, the server refuses and both edits are merged here:
   only when both changed the very same field is the user asked. */

const versions = new Map();   // _rev -> the state as it was loaded
const remember = state => { if (state?._rev) versions.set(state._rev, structuredClone(state)); return state; };

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const byId = v => Array.isArray(v) && v.every(x => isPlain(x) && x.id);
/** For comparing: a field that is missing and one that is empty are the same. */
const canon = v => {
  const s = JSON.stringify(v, (k, x) => isPlain(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x) ?? '';
  return ['""', '[]', '{}', 'null'].includes(s) ? '' : s;
};

/** Three-way merge. Mine wins where both changed the same; those fields are added to clashes. */
function merge(base, mine, theirs, clashes, name = '') {
  if (canon(mine) === canon(theirs) || canon(theirs) === canon(base)) return mine;
  if (canon(mine) === canon(base)) return theirs;
  if (isPlain(mine) && isPlain(theirs)) {
    const out = {};
    for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const value = merge(base?.[key], mine[key], theirs[key], clashes, name || key);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  // Workshop entries and switches have an id, so they are merged one by one.
  if (byId(mine) && byId(theirs) && byId(base || []) && mine.length + theirs.length) {
    const find = (list, id) => (list || []).find(x => x.id === id);
    const ids = new Set([...theirs, ...mine].map(x => x.id));
    return [...ids].map(id => merge(find(base, id), find(mine, id), find(theirs, id), clashes, name)).filter(Boolean);
  }
  clashes.push(name);
  return mine;
}

const FIELD_NAMES = {
  name: 'Name', number: 'Nummer', address: 'Adresse', photos: 'Fotos', spin: '360°-Ansicht', model: '3D-Modell', functions: 'Funktionen und Anschlüsse',
  lights: 'Beleuchtung', cvs: 'CVs', decoder: 'Decoder', log: 'Werkstatt', notes: 'Notizen', items: 'Weichen', pages: 'Stellpult', place: 'Ort',
};

/** Save and, if someone else was faster, merge both edits. */
async function put(path, state) {
  let next = state;
  for (let attempt = 0; attempt < 5; attempt++) {
    writing++;
    try {
      return remember(await api('PUT', path, JSON.stringify(next)));
    } catch (err) {
      if (err.status !== 409) throw err;
      const theirs = err.now;
      if (!theirs) {
        if (!confirm('Das wurde inzwischen von jemand anderem gelöscht. Mit deinen Änderungen wiederherstellen?')) throw new Error('Nicht gespeichert, weil es inzwischen gelöscht wurde.');
        const { _rev, ...rest } = next;
        next = rest;
        continue;
      }
      const clashes = [];
      const { _rev: a, ...base } = versions.get(next._rev) || {};
      const { _rev: b, ...mine } = next;
      const { _rev, ...other } = remember(theirs);
      const merged = merge(base, mine, other, clashes);
      const fields = [...new Set(clashes)].map(k => FIELD_NAMES[k] || 'weitere Angaben');
      if (clashes.length && !confirm(`Jemand anderes hat gerade dasselbe geändert: ${[...new Set(fields)].join(', ')}.\n\nOK: deine Fassung davon speichern. Alle anderen Änderungen bleiben erhalten.\nAbbrechen: nicht speichern.`)) {
        throw new Error('Nicht gespeichert, weil jemand anderes dasselbe geändert hat.');
      }
      next = { ...merged, _rev };
    } finally {
      writing--;
      writes++;
    }
  }
  throw new Error('Gerade wird zu viel gleichzeitig geändert. Bitte versuche es noch einmal.');
}

async function saveLok(lok) {
  const saved = await put('api/loks/' + lok.id, lok);
  loks = [...loks.filter(l => l.id !== saved.id), saved];
  return saved;
}

/* ---------- show what the other person changed ---------- */

let writing = 0;   // saves on their way
let writes = 0;    // saves done, to throw away an answer that is older than the last one

const busy = () => writing > 0 || draft !== null || document.hidden || !!document.querySelector('dialog[open]');

async function lookForNews() {
  const [page, id] = location.hash.replace(/^#\//, '').split('/');
  if (busy() || page === 'ecos') return;
  const before = writes;
  const hash = location.hash;
  const onLayout = page === 'anlage';
  let fresh;
  try {
    fresh = await api('GET', onLayout ? 'api/anlage' : 'api/loks');
  } catch {
    return;   // the next save or the next look will tell
  }
  if (busy() || before !== writes || location.hash !== hash) return;
  if (onLayout) {
    if (!anlage || fresh._rev === anlage._rev) return;
    anlage = remember(fresh);
    if (!document.querySelector('.tabs [aria-pressed=true]')) route(true);   // not while a route is marked
    return;
  }
  const revs = list => list.map(l => l.id + l._rev).sort().join();
  if (revs(fresh.loks) === revs(loks)) return;
  const shown = page === 'lok' && loks.find(l => l.id === id)?._rev;
  loks = fresh.loks.map(remember);
  unreadable = fresh.unreadable;
  const typing = document.activeElement?.matches('input, select');
  if (page === 'lok') {
    const now = loks.find(l => l.id === id);
    if (shown && !now) toast('Diese Lok wurde gerade von jemand anderem gelöscht.');
    if (now?._rev !== shown) route(true);
  } else if (!typing) route(true);
}
if (!onThisPc) setInterval(lookForNews, 10000);
document.addEventListener('visibilitychange', lookForNews);
addEventListener('focus', lookForNews);

async function submitDraft(button) {
  const lok = draft;
  if (button) button.disabled = true;
  try {
    for (const pictures of [lok.photos, lok.spin]) {
      for (let i = 0; i < pictures.length; i++) {
        if (!pictures[i].startsWith('data:')) continue;
        const blob = await (await fetch(pictures[i])).blob();
        pictures[i] = (await api('POST', 'api/images', blob, 'image/jpeg')).name;
      }
    }
    if (lok.model instanceof File) {
      lok.model = (await api('POST', 'api/models/' + fileType(lok.model), lok.model, 'application/octet-stream')).name;
    }
    await saveLok(lok);
    draft = null;
    toast('Lok gespeichert.');
    location.hash = '#/lok/' + lok.id;
  } catch (err) {
    toast(err.message, true);
    if (button) button.disabled = false;
  }
}

async function removeLok(lok) {
  if (!confirm(`${lokName(lok)} löschen? Daten und Fotos werden in den Ordner data/trash verschoben.`)) return;
  try {
    writing++;
    try {
      await api('DELETE', 'api/loks/' + lok.id, null, '', { 'X-Rev': lok._rev });
    } finally {
      writing--;
      writes++;
    }
    loks = loks.filter(l => l.id !== lok.id);
    toast('Lok gelöscht.');
    location.hash = '#/';
  } catch (err) {
    if (err.status === 409) {
      loks = [...loks.filter(l => l.id !== lok.id), remember(err.now)];
      route(true);
      toast('Nicht gelöscht: Jemand anderes hat diese Lok gerade geändert. Sieh dir die Änderung erst an.', true);
      return;
    }
    toast(err.message, true);
  }
}

/* ---------- ECoS import ---------- */

/** The loco here that an ECoS loco belongs to, if there is one. */
const knownLok = e => loks.find(l => l.ecosId === e.ecosId && (l.name === e.name || (l.address || '') === e.address))
  || loks.find(l => !l.ecosId && isDigital(l) && e.address && String(l.address || '').trim() === e.address);

function renderEcos() {
  document.title = 'ECoS-Import – LokInfos';
  const form = { host: localStorage.getItem('ecosHost') || '' };
  const message = h('p', { class: 'warn', hidden: true, role: 'alert' });
  const result = h('div');
  const host = field(form, 'host', 'IP-Adresse der ECoS', { ph: 'z. B. 192.168.1.50' });
  const input = host.querySelector('input');
  const ask = (what, data = {}) => api('POST', 'api/ecos/' + what, JSON.stringify({ host: form.host.trim(), ...data }));
  const buttons = () => [...$main.querySelectorAll('button')];

  /** Run one step with the buttons locked, and show what went wrong. */
  const step = async (button, busy, work) => {
    const text = button.textContent;
    const locked = buttons().filter(b => !b.disabled);
    locked.forEach(b => { b.disabled = true; });
    button.textContent = busy;
    message.hidden = true;
    try {
      await work(button);
    } catch (err) {
      message.textContent = err.message;
      message.hidden = false;
    }
    button.textContent = text;
    locked.forEach(b => { b.disabled = false; });
  };

  const load = async () => {
    result.replaceChildren();
    const found = (await ask('loks')).loks;
    localStorage.setItem('ecosHost', form.host.trim());
    showFound(found);
  };

  const showFound = found => {
    if (!found.length) {
      result.replaceChildren(h('section', { class: 'panel' }, h('p', {}, 'Auf der ECoS sind keine Loks gespeichert.')));
      return;
    }
    const items = found.map(e => {
      const known = knownLok(e);
      return { e, known, box: h('input', { type: 'checkbox', checked: !known, onchange: () => count() }) };
    });
    const go = h('button', { type: 'button', class: 'btn primary', onclick: () => step(go, 'Importiere…', () => importLoks(items, go)) });
    const count = () => {
      const n = items.filter(i => i.box.checked).length;
      go.textContent = n === 1 ? '1 Lok importieren' : `${n} Loks importieren`;
      go.disabled = !n;
    };
    count();
    result.replaceChildren(section(found.length === 1 ? '1 Lok gefunden' : `${found.length} Loks gefunden`, go,
      h('div', { class: 'ecoslist' }, items.map(({ e, known, box }) => h('label', {}, box, h('b', {}, e.name),
        h('span', {}, e.address ? `Adresse ${e.address}` : '–'), h('span', {}, e.protocol),
        h('span', { class: 'muted' }, known ? `schon vorhanden: ${lokName(known)}` : 'neu'))))));
  };

  const importLoks = async (items, button) => {
    const chosen = items.filter(i => i.box.checked);
    let done = 0;
    try {
      for (const { e } of chosen) {
        button.textContent = `Importiere ${done + 1} von ${chosen.length}…`;
        const { functions } = await ask('functions', { id: e.ecosId });
        await saveLok({ ...blankLok(), ...e, functions });
        done++;
      }
    } catch (err) {
      showFound(items.map(i => i.e));   // what is already imported is now marked as such
      throw new Error(`${done} von ${chosen.length} Loks importiert. ${err.message}`);
    }
    toast(done === 1 ? '1 Lok importiert.' : `${done} Loks importiert.`);
    if (location.hash === '#/ecos') location.hash = '#/';
  };

  const search = h('button', {
    type: 'button', class: 'btn',
    onclick: () => step(search, 'Suche läuft…', async () => {
      const { hosts } = await ask('find');
      if (!hosts.length) throw new Error('Keine ECoS gefunden. Trag die IP-Adresse von Hand ein, sie steht in den Netzwerkeinstellungen der ECoS.');
      form.host = input.value = hosts[0];
      await load();
    }),
  }, 'ECoS suchen');
  const read = h('button', { class: 'btn primary' }, 'Loks auslesen');

  $main.replaceChildren(
    h('div', { class: 'crumbs' }, h('a', { class: 'link', href: '#/' }, '← Alle Loks')),
    h('section', { class: 'panel' },
      h('h1', {}, 'Loks von der ECoS importieren'),
      h('p', { class: 'ecosinfo' }, 'Übernimmt Name, Adresse, Protokoll und Funktionstasten. Die ECoS muss eingeschaltet und im selben Netzwerk sein. Auf der ECoS wird nichts verändert.'),
      h('form', { class: 'ecosform', onsubmit: ev => { ev.preventDefault(); step(read, 'Lese…', load); } }, host, read, search),
      message),
    result);
}

/* ---------- layout: switches, signals and routes ---------- */

let anlage = null;   // { items, pages, read }, loaded when the page is first opened

const SYMBOLS = {
  0: 'Weiche links', 1: 'Weiche rechts', 2: 'Dreiwegweiche', 3: 'Doppelkreuzungsweiche', 4: 'Doppelkreuzungsweiche (4 Stellungen)',
  5: 'Formsignal', 6: 'Formsignal', 7: 'Formsignal', 8: 'Sperrsignal', 9: 'Lichtsignal', 10: 'Lichtsignal', 11: 'Lichtsignal', 12: 'Lichtsignal',
  13: 'Sperrsignal', 14: 'Gittermastleuchte', 15: 'Straßenlampe', 16: 'Beleuchtung', 17: 'Entkupplungsgleis', 18: 'Schaltfunktion',
  19: 'Bogenweiche links', 20: 'Bogenweiche rechts', 27: 'Schranke', 28: 'Lokschuppen', 29: 'Vorsignal', 30: 'Vorsignal', 31: 'Vorsignal', 32: 'Vorsignal',
  33: 'Doppelte Gleisverbindung', 34: 'Doppelte Gleisverbindung', 35: 'Doppelte Gleisverbindung', 36: 'Schaltgleis',
};
const symbolName = item => item.route ? 'Fahrstraße' : SYMBOLS[item.symbol] || (item.symbol >= 21 && item.symbol <= 26 ? 'Lichtsignal' : 'Magnetartikel');

/** Drawn like on the ECoS: the single end of a switch points down, then turned clockwise. */
function symbolIcon(item, turn = 0) {
  const s = item.symbol;
  const cross = 'M11 4L29 36M29 4L11 36';
  const paths = {
    0: 'M23 4V36M23 27L11 6', 1: 'M17 4V36M17 27L29 6', 2: 'M20 4V36M20 27L8 6M20 27L32 6', 3: cross, 4: cross + 'M13 20H27',
    17: 'M4 20H36M10 13L4 20L10 27M30 13L36 20L30 27', 19: 'M27 36C27 24 25 13 20 4M26.5 28C24 18 17 11 8 8', 20: 'M13 36C13 24 15 13 20 4M13.5 28C16 18 23 11 32 8',
    33: cross, 34: cross, 35: cross,
  };
  const signal = (s >= 5 && s <= 13) || (s >= 21 && s <= 26) || (s >= 29 && s <= 32);
  const body = item.route ? 'M6 30H15L25 10H34M28 4L34 10L28 16' : paths[s]
    || (signal ? 'M13 5H27V25H13ZM20 25V36M20 11V11.1M20 19V19.1' : 'M20 6A14 14 0 1 0 20 34A14 14 0 1 0 20 6M20 13V21');
  const span = h('span', { class: 'symbol', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 40 40"><path d="${body}" transform="rotate(${Number(turn) || 0} 20 20)" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return span;
}

const article = id => anlage.items.find(i => i.id === id);
const routesWith = item => anlage.items.filter(r => r.route && r.members.includes(item.id));
const articleName = item => item.route ? [item.name, item.name2].filter(Boolean).join(' ') : item.name;
const twins = item => item.route ? [] : anlage.items.filter(i => i !== item && !i.route && !i.gone && !item.gone && i.address.some(a => item.address.includes(a)));

async function saveAnlage(next) {
  anlage = await put('api/anlage', next);
}
const saveArticle = item => saveAnlage({ ...anlage, items: anlage.items.map(i => i.id === item.id ? item : i) });

/** Take the new list from the ECoS but keep everything entered here. */
function mergeAnlage(old, fresh) {
  const own = ['log', 'decoder', 'place', 'notes'];
  const entered = i => own.some(k => i[k]?.length);
  const left = new Set(old?.items || []);
  const take = (item, test) => {
    const match = [...left].find(test);
    if (!match) return false;
    left.delete(match);
    own.forEach(k => { if (match[k]?.length) item[k] = match[k]; });
    return true;
  };
  const same = (a, b) => a.route === b.route && a.name === b.name && a.name2 === b.name2;
  const items = fresh.items.map(i => ({ ...i }));
  // Same ECoS number first; a renamed article keeps its address, a readdressed one its name.
  const open = items.filter(i => !take(i, o => o.id === i.id && o.route === i.route && (o.name === i.name || (!i.route && String(o.address) === String(i.address)))));
  open.forEach(i => take(i, o => same(o, i) && String(o.address) === String(i.address)));
  const ids = new Set(items.map(i => i.id));
  const gone = [...left].filter(entered).map(i => ({ ...i, gone: true, id: ids.has(i.id) ? newId() : i.id }));
  return { items: [...items, ...gone], pages: fresh.pages, read: today(), _rev: old?._rev };
}

async function readAnlage(button) {
  const text = button.textContent;
  button.disabled = true;
  button.textContent = 'Lese von der ECoS…';
  try {
    const ask = (what, host) => api('POST', 'api/ecos/' + what, JSON.stringify({ host }));
    let host = localStorage.getItem('ecosHost');
    let fresh;
    try {
      if (host) fresh = await ask('layout', host);
    } catch {
      host = '';   // perhaps the router gave the ECoS a new address
    }
    if (!host) {
      [host] = (await ask('find', '')).hosts;
      if (!host) throw new Error('Keine ECoS gefunden. Schalte sie ein. Hilft das nicht, trag ihre IP-Adresse einmal unter „ECoS-Import“ ein.');
      fresh = await ask('layout', host);
      localStorage.setItem('ecosHost', host);
    }
    if (!fresh.items.length) throw new Error('Auf der ECoS sind keine Weichen oder Fahrstraßen gespeichert.');
    await saveAnlage(mergeAnlage(anlage, fresh));
    toast('Anlage ausgelesen.');
    if (location.hash === '#/anlage') renderAnlage();
  } catch (err) {
    toast(err.message, true);
  }
  button.disabled = false;
  button.textContent = text;
}

async function renderAnlage(id) {
  document.title = 'Anlage – LokInfos';
  if (!anlage) {
    try {
      anlage = remember(await api('GET', 'api/anlage'));
    } catch (err) {
      $main.replaceChildren(h('p', { class: 'warn' }, err.message));
      return;
    }
    if (!location.hash.startsWith('#/anlage')) return;   // the user has moved on meanwhile
  }
  const read = h('button', { type: 'button', class: 'btn', onclick: () => readAnlage(read) }, anlage.items ? 'Neu auslesen' : 'Von der ECoS auslesen');
  if (!anlage.items) {
    read.classList.add('primary');
    $main.replaceChildren(h('section', { class: 'empty' }, h('h1', {}, 'Deine Anlage'),
      h('p', {}, 'Holt Weichen, Signale und Fahrstraßen von der ECoS, so angeordnet wie auf ihrem Stellpult. Es wird nur gelesen, nichts geschaltet.'), read));
    return;
  }
  const item = id && article(id);
  if (item) renderArticle(item);
  else renderPanel(read);
}

function tile(item, turn) {
  const [cls, text] = state(item);
  const hurt = item.route && item.members.some(m => article(m) && openIssues(article(m)).length);
  return h('a', {
    class: `tile ${cls}`, href: '#/anlage/' + item.id, 'data-id': item.id,
    title: `${symbolName(item)}${cls === 'ok' ? '' : ', ' + text}${hurt ? ', enthält eine defekte Weiche' : ''}`,
  }, symbolIcon(item, turn), h('b', {}, item.name), h('small', {}, item.name2), (cls !== 'ok' || hurt) && h('i', { class: 'dot ' + (cls === 'ok' ? 'minor' : cls) }));
}

function renderPanel(read) {
  const placed = new Set(anlage.pages.flatMap(p => p.links.map(l => l.id)));
  const broken = anlage.items.filter(i => openIssues(i).length);
  const routes = anlage.items.filter(i => i.route && !i.gone);
  const loose = anlage.items.filter(i => !placed.has(i.id));
  const panel = h('div', { class: 'pages' }, anlage.pages.map(p => {
    const rows = Math.floor(Math.max(...p.links.map(l => l.pos)) / 8) + 1;
    return h('section', { class: 'panel' }, h('h2', {}, `Stellpult Seite ${p.page + 1}`),
      h('div', { class: 'keys' }, Array.from({ length: rows * 8 }, (_, pos) => {
        const link = p.links.find(l => l.pos === pos);
        const item = link && article(link.id);
        return item ? tile(item, link.turn) : h('span', { class: 'tile none' });
      })));
  }));
  const mark = members => panel.querySelectorAll('.tile').forEach(t => t.classList.toggle('lit', !!members?.includes(t.dataset.id)));
  let chosen = null;
  const routeButtons = routes.map(r => h('button', {
    type: 'button', 'aria-pressed': 'false',
    onclick: () => {
      chosen = chosen === r ? null : r;
      routeButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(routes[i] === chosen)));
      mark(chosen?.members);
    },
  }, articleName(r)));
  const count = anlage.items.filter(i => !i.route && !i.gone).length;
  $main.replaceChildren(...[
    h('div', { class: 'crumbs' }, h('div', {}, h('h1', {}, 'Anlage'),
      h('p', { class: 'muted' }, `${count} Magnetartikel, ${routes.length} Fahrstraßen, ausgelesen am ${showDate(anlage.read)}`)), read),
    broken.length > 0 && section('Offene Probleme', null, h('div', { class: 'keys' }, broken.map(i => tile(i)))),
    routes.length > 0 && section('Fahrstraßen', h('span', { class: 'muted' }, 'Anklicken zeigt, welche Weichen dazugehören'), h('div', { class: 'tabs' }, routeButtons)),
    panel,
    loose.length > 0 && section('Nicht auf dem Stellpult', null, h('div', { class: 'keys' }, loose.map(i => tile(i)))),
  ].filter(Boolean));
}

function renderArticle(item) {
  document.title = `${articleName(item)} – LokInfos`;
  const place = anlage.pages.flatMap(p => p.links.map(l => ({ ...l, page: p.page }))).find(l => l.id === item.id);
  const others = twins(item);
  const list = items => h('div', { class: 'keys' }, items.map(i => tile(i)));
  const members = item.route && item.members.map(article).filter(Boolean);
  const routes = routesWith(item);
  $main.replaceChildren(...[
    h('div', { class: 'crumbs' }, h('a', { class: 'link', href: '#/anlage' }, '← Anlage'),
      h('button', { type: 'button', class: 'btn', onclick: () => articleDialog(item) }, 'Angaben bearbeiten')),
    h('section', { class: 'panel articlehead' }, symbolIcon(item, place?.turn), h('div', { class: 'herotext' },
      h('h1', {}, articleName(item)),
      h('div', { class: 'row' }, item.address?.length > 0 && h('span', { class: 'plate' }, h('small', {}, 'Adr.'), item.address.join(' + ')), stateBadge(item)),
      item.gone && h('p', { class: 'warn' }, 'Diesen Eintrag gibt es auf der ECoS nicht mehr. Deine Notizen und Reparaturen bleiben hier erhalten.'),
      others.length > 0 && h('p', { class: 'warn' }, `Dieselbe Adresse haben auch: ${others.map(i => `${i.name} (ECoS-Nr. ${i.id})`).join(', ')}.`),
      facts([
        ['Art', symbolName(item)], ['Anschluss', !item.route && item.name2], ['Zusatzname', item.name3], ['Protokoll', item.protocol],
        ['Stellpult', place ? `Seite ${place.page + 1}, Platz ${place.pos + 1}` : 'nicht platziert'], ['ECoS-Nr.', item.gone ? '' : item.id],
        ['Decoder', item.decoder], ['Ort auf der Anlage', item.place],
      ]),
      item.notes && h('p', { class: 'pre' }, item.notes))),
    workshop(item),
    members && section('Weichen in dieser Fahrstraße', null, members.length ? list(members) : h('p', { class: 'muted' }, 'Keine.')),
    routes.length > 0 && section('Kommt in diesen Fahrstraßen vor', null, list(routes)),
  ].filter(Boolean));
}

function articleDialog(item) {
  const e = { decoder: item.decoder || '', place: item.place || '', notes: item.notes || '' };
  const dialog = h('dialog', { onclose: () => dialog.remove() }, h('form', {
    onsubmit: async ev => {
      ev.preventDefault();
      try {
        await saveArticle({ ...item, ...e });
        dialog.close();
        route();
        toast('Gespeichert.');
      } catch (err) {
        toast(err.message, true);
        dialog.close();
      }
    },
  },
    h('h2', {}, articleName(item)),
    h('p', { class: 'muted' }, 'Name, Adresse und Symbol kommen von der ECoS. Änderst du sie dort, klick danach auf „Neu auslesen“.'),
    field(e, 'decoder', 'Decoder', { ph: 'z. B. SwitchPilot, m83' }),
    field(e, 'place', 'Ort auf der Anlage', { ph: 'z. B. Bahnhofseinfahrt links' }),
    field(e, 'notes', 'Notizen', { area: true }),
    h('div', { class: 'dialogfoot' }, h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Abbrechen'),
      h('button', { class: 'btn primary' }, 'Speichern'))));
  document.body.append(dialog);
  dialog.showModal();
}

/* ---------- navigation ---------- */

const unsaved = () => draft !== null && JSON.stringify(draft) !== savedDraft;

function route(stay) {
  const [page, id, part] = location.hash.replace(/^#\//, '').split('/');
  const lok = loks.find(l => l.id === id);
  draft = null;
  if (page === 'new' || (page === 'edit' && lok)) {
    draft = { ...blankLok(), ...(lok ? structuredClone(lok) : {}) };
    savedDraft = JSON.stringify(draft);
    renderEditor(part);
  } else if (page === 'lok' && lok) renderLok(lok);
  else if (page === 'ecos') renderEcos();
  else if (page === 'anlage') renderAnlage(id);
  else renderList();
  if (!part && !stay) scrollTo(0, 0);
}

addEventListener('hashchange', () => {
  if (location.hash === currentHash) return;
  if (unsaved() && !confirm('Seite verlassen, ohne die Änderungen zu speichern?')) {
    history.replaceState(null, '', currentHash || '#/');
    return;
  }
  currentHash = location.hash;
  route();
  lookForNews();
});
addEventListener('beforeunload', e => { if (unsaved()) e.preventDefault(); });
// A picture dropped beside the photo box must not replace the whole page.
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => e.preventDefault());

(async () => {
  try {
    ({ loks, unreadable } = await api('GET', 'api/loks'));
    loks.forEach(remember);
    route();
  } catch (err) {
    $main.replaceChildren(h('p', { class: 'warn' }, err.message));
  }
})();
