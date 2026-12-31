import {createMap,miles} from './map.js';

const $ = id => document.getElementById(id);
const main = document.querySelector('main');
let flights = [], airports = [], map, selected = null, routeFilter = null, draft = null;
let airlineCatalog;
let editing = null, airport = null, metric = false, pending = false, toastTimer;
const pickers = {};
const fmt = new Intl.DateTimeFormat('en-US', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'});
const dateLabel = d => fmt.format(new Date(d + 'T00:00:00Z'));
const normalize = s => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const fmtNumber = new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
const location = a => [a.city || a.name,a.country].filter(Boolean).join(', ');
const label = a => a.code+' · '+(a.city || a.name);
const today = () => {
  const d = new Date();
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
};

function node(tag,text,cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const use = document.createElementNS(svg.namespaceURI,'use');
  use.setAttribute('href','#'+id);
  svg.setAttribute('aria-hidden','true');
  svg.append(use);
  return svg;
}
function notify(text) {
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden=true,3400);
}
async function api(path='', method='GET', body) {
  let response;
  try {
    response = await fetch('/api/flights'+path, {
      method, headers:body ? {'Content-Type':'application/json'} : {},
      body:body ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new Error('Cannot reach the local server. Restart Flightlog and try again.');
  }
  if (response.status === 204) return;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The request failed.');
  return result;
}

function search(query) {
  const q = normalize(query);
  if (!q) return [];
  const matches = [];
  for (const a of airports) {
    let score;
    if (a.code.toLowerCase() === q || a.icao.toLowerCase() === q) score = 100;
    else if (a.cityKey === q) score = 80;
    else if (a.code.toLowerCase().startsWith(q)) score = 70;
    else if (a.cityKey.startsWith(q) || a.nameKey.startsWith(q)) score = 63;
    else if (a.key.includes(q)) score = 45;
    else continue;
    matches.push([a,score + a.rank*4]);
  }
  return matches.sort((a,b)=>b[1]-a[1]).slice(0,8).map(pair=>pair[0]);
}

// One keyboard-accessible combobox for both form fields and the map search.
function setupPicker(id, choose) {
  const input = $(id), menu = input.nextElementSibling;
  menu.id = id+'Options';
  menu.setAttribute('role','listbox');
  input.setAttribute('role','combobox');
  input.setAttribute('aria-autocomplete','list');
  input.setAttribute('aria-controls',menu.id);
  input.setAttribute('aria-expanded','false');
  input.autocomplete = 'off';
  input.spellcheck = false;
  let results = [], active = 0;
  function close() {
    menu.hidden = true;
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
  }
  function activate(index) {
    active = index;
    [...menu.children].forEach((row,i) => row.setAttribute('aria-selected',String(index===i)));
    if (results.length) {
      input.setAttribute('aria-activedescendant',menu.children[index].id);
      menu.children[index].scrollIntoView({block:'nearest'});
    }
  }
  function pick(a) {
    close();
    input.value = id === 'mapSearch' ? '' : label(a);
    choose(a);
  }
  function show() {
    if (!input.value.trim() || draft?.[id]) return close();
    results = search(input.value);
    menu.replaceChildren();
    for (const a of results) {
      const option = node('div',null,'option');
      option.setAttribute('role','option');
      option.id = id+'-'+a.id;
      const caption = node('div');
      caption.append(node('span',location(a)+(a.rank === 0?' · Closed':'')),node('small',a.name));
      option.append(node('b',a.code),caption);
      option.addEventListener('pointerdown',e=>e.preventDefault());
      option.onclick = () => pick(a);
      menu.append(option);
    }
    if (!results.length) menu.append(node('div','No matching airports','option'));
    menu.hidden = false;
    input.setAttribute('aria-expanded','true');
    const rect = input.getBoundingClientRect();
    const remaining = (id === 'mapSearch' ? $('map') : $('editor')).getBoundingClientRect().bottom-rect.bottom;
    menu.classList.toggle('up', id !== 'mapSearch' && remaining < 230 && rect.top > 235);
    menu.scrollTop = 0;
    activate(0);
  }
  function exact() {
    const q = input.value.trim().toUpperCase();
    return q && airports.find(a=>a.code===q || a.icao===q);
  }
  input.addEventListener('input', () => {
    if (draft && id !== 'mapSearch') {
      draft[id] = null;
      input.title = '';
      $('formError').textContent = '';
      updatePreview();
    }
    show();
  });
  input.addEventListener('focus', () => {
    if (draft?.[id]) input.select(); else show();
  });
  input.addEventListener('blur', () => {
    if (id !== 'mapSearch' && draft && !draft[id]) {
      const match = exact();
      if (match) pick(match);
    }
    close();
  });
  input.addEventListener('keydown', e => {
    if (menu.hidden) return;
    if (e.key === 'Escape') {
      e.stopPropagation(); close(); return;
    }
    if (!results.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      activate((active+results.length+(e.key==='ArrowDown'?1:-1))%results.length);
    }
    if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
      if (e.key === 'Enter' || id !== 'mapSearch') e.preventDefault();
      pick(results[active]);
      if (id === 'from') $('to').focus();
      if (id === 'to') $('save').focus();
    }
  });
  pickers[id] = {close,exact};
}

function visibleFlights() {
  const q = normalize($('filter').value).replace(/\s/g,'');
  return flights.filter(f => (!$('year').value || f.date.startsWith($('year').value))
    && (!routeFilter || routeFilter.includes(f.id))
    && (!q || normalize([f.number,f.date,f.from.code,f.to.code,f.from.city,f.to.city,f.from.name,f.to.name]
      .join(' ')).replace(/\s/g,'').includes(q)));
}
function drawMap(refit) {
  map?.show(draft ? flights.filter(f => f.id !== editing) : visibleFlights(),selected,draft,refit);
}

function airlineLogo(number) {
  // IATA codes may contain digits (F9, 3U). ICAO prefixes have three letters.
  const prefix = number.match(/^[A-Z]{3}(?=\d)/)?.[0] || number.slice(0,2);
  const code = airlineCatalog?.icao[prefix] || prefix;
  const airline = airlineCatalog?.airlines[code];
  const mark = node('span',null,'airline');
  if (!airline) {
    mark.textContent = prefix;
    return mark;
  }
  const img = node('img');
  img.src = 'data:image/png;base64,' + airline.png;
  img.alt = mark.title = airline.name;
  img.draggable = false;
  img.onerror = () => mark.textContent = prefix;
  mark.append(img);
  return mark;
}

function cityLabel(airport) {
  // Some municipality fields include a region or island after the city.
  return airport.city?.split(',')[0].trim() || airport.code;
}

const flightMenu = $('flightMenu');
let menuTarget = null;
function closeFlightMenu(restoreFocus=false) {
  if (!menuTarget) return;
  const {button} = menuTarget;
  menuTarget = null;
  flightMenu.hidden = true;
  button.setAttribute('aria-expanded','false');
  if (restoreFocus) button.focus({preventScroll:true});
}
function openFlightMenu(button,flight,x,y) {
  closeFlightMenu();
  menuTarget = {button,flight};
  button.setAttribute('aria-expanded','true');
  flightMenu.hidden = false;
  flightMenu.style.left = Math.max(6,Math.min(x,innerWidth-flightMenu.offsetWidth-6))+'px';
  flightMenu.style.top = Math.max(6,Math.min(y,innerHeight-flightMenu.offsetHeight-6))+'px';
  $('editFlight').focus({preventScroll:true});
}
function bindFlightMenu(button,flight) {
  button.setAttribute('aria-haspopup','menu');
  button.setAttribute('aria-expanded','false');
  button.setAttribute('aria-keyshortcuts','Shift+F10');
  button.oncontextmenu = e => {
    e.preventDefault();
    openFlightMenu(button,flight,e.clientX,e.clientY);
  };
  button.onkeydown = e => {
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
    e.preventDefault();
    const box = button.getBoundingClientRect();
    openFlightMenu(button,flight,box.left+box.width/2,box.top+box.height/2);
  };
  // Some touch browsers have no native contextmenu event for buttons.
  let hold;
  button.ontouchstart = e => {
    if (e.touches.length !== 1) return;
    const {clientX,clientY} = e.touches[0];
    hold = setTimeout(()=>openFlightMenu(button,flight,clientX,clientY),550);
  };
  button.ontouchmove = button.ontouchcancel = () => clearTimeout(hold);
  button.ontouchend = e => {
    clearTimeout(hold);
    if (menuTarget?.button === button && e.cancelable) e.preventDefault();
  };
}
$('editFlight').onclick = () => {
  const {flight} = menuTarget;
  closeFlightMenu();
  startForm(flight);
};
$('removeFlight').onclick = () => {
  const {flight} = menuTarget;
  closeFlightMenu(true);
  confirmRemoval(flight);
};
flightMenu.onkeydown = e => {
  if (e.key === 'Tab') {closeFlightMenu(true); return;}
  if (!['Escape','ArrowDown','ArrowUp','Home','End'].includes(e.key)) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') return closeFlightMenu(true);
  const last = e.key === 'End' || (e.key !== 'Home' && e.target === $('editFlight'));
  $(last ? 'removeFlight' : 'editFlight').focus();
};
document.addEventListener('pointerdown',e=>{
  if (!flightMenu.contains(e.target)) closeFlightMenu();
});
window.addEventListener('blur',()=>closeFlightMenu());
window.addEventListener('resize',()=>closeFlightMenu());
$('list').addEventListener('scroll',()=>closeFlightMenu());

function flightRow(f) {
  const row = node('div',null,'row'+(selected===f.id?' active':''));
  const pick = node('button',null,'choose');
  const trip = node('span',null,'trip');
  trip.append(node('span',cityLabel(f.from),'city'),icon('plane'),node('span',cityLabel(f.to),'city'));
  const meta = node('span',null,'meta');
  meta.append(node('b',f.number),node('span',f.from.code+' → '+f.to.code),node('span',dateLabel(f.date)));
  const logo = airlineLogo(f.number);
  pick.append(logo,trip,meta);
  pick.title = f.from.name+' ('+f.from.code+') → '+f.to.name+' ('+f.to.code+')';
  pick.setAttribute('aria-label',[logo.title,f.number,dateLabel(f.date),f.from.city,pick.title,f.to.city].filter(Boolean).join(', '));
  pick.setAttribute('aria-pressed',String(selected===f.id));
  bindFlightMenu(pick,f);
  pick.onclick = () => {
    selected = selected===f.id ? null : f.id;
    dismissAirport();
    for (const r of $('list').querySelectorAll('.row')) {
      const current = r === row && selected !== null;
      r.classList.toggle('active',current);
      r.firstChild.setAttribute('aria-pressed',String(current));
    }
    drawMap(true);
  };
  row.append(pick);
  return row;
}
function render(refit=true) {
  closeFlightMenu();
  const years = [...new Set(flights.map(f=>f.date.slice(0,4)))];
  const year = $('year').value;
  $('year').replaceChildren(new Option('All years',''), ...years.map(y=>new Option(y,y)));
  $('year').value = years.includes(year) ? year : '';
  $('year').disabled = !years.length;
  const visible = visibleFlights();
  $('empty').hidden = flights.length > 0;
  $('logged').hidden = !flights.length;
  $('flightCount').textContent = visible.length;
  $('airportCount').textContent = new Set(visible.flatMap(f=>[f.from.id,f.to.id])).size;
  const distance = visible.reduce((sum,f)=>sum+miles(f.from,f.to),0) * (metric ? 1.609344 : 1);
  $('total').textContent = fmtNumber.format(distance);
  $('total').style.fontSize = distance >= 999999 ? '16px' : distance >= 99999 ? '19px' : '';
  $('unit').textContent = metric ? 'Kilometers' : 'Miles';
  $('match').hidden = !routeFilter;
  if (routeFilter) $('match').firstElementChild.textContent = 'Selected route';
  const list = $('list');
  list.replaceChildren();
  let month = '';
  for (const f of visible) {
    if (f.date.slice(0,7) !== month) {
      month = f.date.slice(0,7);
      const date = new Date(f.date+'T00:00:00Z');
      list.append(node('div',date.toLocaleString('en-US',{month:'long',year:'numeric',timeZone:'UTC'}),'group'));
    }
    list.append(flightRow(f));
  }
  if (!visible.length) list.append(node('div','No flights match this filter.','noMatch'));
  drawMap(refit);
}
function dismissAirport() {
  airport = null;
  $('airportInfo').hidden = true;
  map?.focus(null);
}
function selectAirport(a) {
  if (draft) {
    const field = !draft.from ? 'from' : 'to';
    setAirport(field,a);
    return;
  }
  airport = a;
  $('airportInfo').hidden = false;
  $('airportInfo').querySelector('strong').textContent = label(a);
  $('airportInfo').querySelector('p').textContent = a.name+' · '+a.country;
  map?.focus(a);
}
function selectRoute(ids) {
  if (!ids.length || draft) return;
  main.classList.remove('full');
  routeFilter = ids;
  selected = ids.length === 1 ? ids[0] : null;
  render(false);
  $('list').scrollTop = 0;
}
function setAirport(field,a) {
  draft[field] = a;
  $(field).value = a ? label(a) : '';
  $(field).title = a?.name || '';
  $('formError').textContent = '';
  updatePreview();
}
function updatePreview() {
  const ready = draft.from && draft.to && draft.from.id !== draft.to.id;
  $('routeHint').textContent = ready
    ? draft.from.code+' → '+draft.to.code+'  ·  '+fmtNumber.format(miles(draft.from,draft.to)*(metric?1.609344:1))+(metric?' km':' mi')
    : 'Search by city, airport name or code, or select airports on the map.';
  drawMap(!!ready);
}
function startForm(f=null,origin=null,repeatDate=null) {
  main.classList.remove('full');
  main.classList.add('editing');
  dismissAirport();
  editing = f?.id ?? null;
  draft = {from:null,to:null};
  $('history').hidden = true;
  $('editor').hidden = false;
  $('formTitle').textContent = f ? 'Edit flight' : 'Add flight';
  $('save').textContent = f ? 'Save changes' : 'Save flight';
  $('repeatLabel').hidden = !!f;
  $('repeat').checked = !!repeatDate;
  $('number').value = f?.number || '';
  $('date').value = f?.date || repeatDate || today();
  setAirport('from',f?.from || origin);
  setAirport('to',f?.to || null);
  $('editor').scrollTop = 0;
  $('number').focus();
}
function finishForm() {
  editing = null;
  draft = null;
  main.classList.remove('editing');
  $('editor').hidden = true;
  $('history').hidden = false;
  render();
}
function clearFilters() {
  $('year').value = '';
  $('filter').value = '';
  routeFilter = selected = null;
}
async function saveFlight(e) {
  e.preventDefault();
  if (pending) return;
  const number = $('number').value.trim(), date = $('date').value;
  for (const field of ['from','to']) {
    const match = !draft[field] && pickers[field].exact();
    if (match) setAirport(field,match);
  }
  const {from,to} = draft;
  for (const [field,error] of [
    [!number && 'number','Enter a flight number.'],
    [!date && 'date','Choose the local departure date.'],
    [!from && 'from','Select the departure airport from the list.'],
    [!to && 'to','Select the arrival airport from the list.'],
    [from && from.id===to?.id && 'to','Choose two different airports.']
  ]) {
    if (field) {
      $(field).focus();
      $('formError').textContent = error;
      return;
    }
  }
  pending = true;
  $('save').disabled = true;
  try {
    const flight = await api(editing ? '/'+editing : '',editing?'PUT':'POST',{number,date,from:from.id,to:to.id});
    flights = [...flights.filter(f=>f.id!==flight.id),flight].sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id);
    clearFilters();
    const repeat = !editing && $('repeat').checked;
    notify(flight.number + (editing ? ' updated' : ' saved'));
    if (repeat) startForm(null,null,date);
    else {
      finishForm();
      const row = $('list').querySelectorAll('.row')[flights.findIndex(f=>f.id===flight.id)];
      row?.scrollIntoView({block:'nearest'});
    }
  } catch (error) {
    $('formError').textContent = error.message;
  } finally {
    pending = false;
    $('save').disabled = false;
  }
}
function confirmRemoval(f) {
  const dialog = $('confirmDelete');
  dialog.querySelector('p').textContent = 'Remove '+f.number+' from '+f.from.code+' to '+f.to.code+' on '+dateLabel(f.date)+' from your history?';
  $('delete').onclick = async () => {
    $('delete').disabled = true;
    try {
      await api('/'+f.id,'DELETE');
      flights = flights.filter(item=>item.id!==f.id);
      if (selected===f.id) selected = null;
      if (routeFilter && !flights.some(item=>routeFilter.includes(item.id))) routeFilter = null;
      if (!flights.length) clearFilters();
      render(); notify('Flight deleted');
    } catch (error) {notify(error.message);}
    finally {dialog.close(); $('delete').disabled=false;}
  };
  dialog.showModal();
}

$('helpButton').onclick = () => $('about').showModal();
$('keep').onclick = () => $('confirmDelete').close();
$('togglePanel').onclick = () => main.classList.toggle('full');
$('layerButton').onclick = () => {
  $('layersPanel').hidden = !$('layersPanel').hidden;
  $('layerButton').setAttribute('aria-expanded',String(!$('layersPanel').hidden));
};
document.addEventListener('click',e=>{
  if (!e.target.closest('#layerButton,#layersPanel') && !$('layersPanel').hidden) $('layerButton').click();
});
$('distance').onclick = () => {metric=!metric;render(false);};
$('year').onchange = $('filter').oninput = () => {selected=routeFilter=null; dismissAirport(); render();};
$('match').lastElementChild.onclick = () => {selected=routeFilter=null;render();};
$('dismissAirport').onclick = dismissAirport;
$('startHere').onclick = () => startForm(null,airport);
$('swapButton').onclick = () => {
  const {from,to} = draft;
  const text = [$('from').value,$('to').value];
  setAirport('from',to);
  setAirport('to',from);
  [$('from').value,$('to').value] = text.reverse();
};
$('editor').onsubmit = saveFlight;
document.querySelectorAll('.add').forEach(b=>b.onclick = () => startForm());
document.querySelectorAll('.cancel').forEach(b=>b.onclick = () => { if (!pending) finishForm(); });
document.addEventListener('keydown',e=>{
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    if (!$('layersPanel').hidden) {
      $('layerButton').click();
      $('layerButton').focus();
    }
    else if (main.classList.contains('full')) main.classList.remove('full');
    else if (airport) dismissAirport();
    else if (draft && !pending) finishForm();
    else {selected=routeFilter=null; render();}
  }
});

async function init() {
  try {
    [flights,airports,airlineCatalog] = await Promise.all([
      api(), fetch('geo/airports.json').then(r=>r.json()),
      fetch('vendor/airlines.json').then(r=>r.ok ? r.json() : null).catch(()=>null)
    ]);
    for (const a of airports) {
      a.cityKey = normalize(a.city);
      a.nameKey = normalize(a.name);
      a.key = [a.cityKey,a.nameKey,normalize(a.aliases),normalize(a.icao)].join(' ');
    }
    setupPicker('from',a=>setAirport('from',a));
    setupPicker('to',a=>setAirport('to',a));
    setupPicker('mapSearch',selectAirport);
    $('status').textContent = 'Saved locally on this Mac';
    render();
  } catch (error) {
    $('loadError').hidden=false;
    $('loadError').textContent = 'Could not load your flight log. '+error.message;
    return;
  }
  try {
    map = await createMap(airports,selectAirport,selectRoute,notify);
    drawMap(true);
  } catch (error) {
    console.error(error);
    notify('Map unavailable. Reload to try again.');
  }
}
init();
