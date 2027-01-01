import {createTileLayer} from './tiles.js';

// Map coordinates are fractions of one world width. Longitude wraps freely.
const radians = Math.PI / 180;
const wrap = x => x - Math.round(x);
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const miller = phi => Math.asinh(Math.tan(.8 * phi)) / .8;
const project = ([lon, lat]) => [lon / 360, -miller(lat * radians) / (2 * Math.PI)];
const point = a => [a.lon, a.lat];
export const miles = (a, b) => d3.geoDistance(point(a), point(b)) * 3958.76;

const hubs = ('JFK LHR HND SIN LAX SYD DXB GRU CPT PEK SFO YVR ORD MEX ATL MIA AMS MAD CDG IST ' +
  'FRA JNB SCL LIM EZE BOG DEL BOM BKK HKG ICN PVG KUL TPE AKL PER SEA YYZ DFW DUB ATH FCO OSL ' +
  'CAI NBO ADD BNE HNL ANC KEF DOH SVO HEL ARN YYC YUL BOS DEN LAS MSP IAH IAD MUC LIS ' +
  'CMN LOS JED TLV CGK KIX MEL MNL DPS DME UBN TAS DAC KHI ZRH GIG PTY YEG CUN EWR LGA ORY NRT').split(' ');

// The airport index assigns rank 4 to large airports with scheduled service.
// Hubs get first choice of label space. Flight stops and search use the full index.
export function majorAirports(airports) {
  const major = airports.filter(a => a.rank === 4);
  const byCode = new Map(major.map(a => [a.code,a]));
  const priority = hubs.map(code => byCode.get(code)).filter(Boolean);
  return [...new Set([...priority, ...major])];
}

const labels = [
  ['NORTH AMERICA', -105, 51], ['SOUTH AMERICA', -58, -12], ['EUROPE', 22, 52],
  ['AFRICA', 18, 10], ['ASIA', 91, 51], ['AUSTRALIA', 134, -25],
  ['Atlantic Ocean', -39, 27, true], ['Indian Ocean', 77, -20, true],
  ['Pacific Ocean', -143, -11, true], ['Pacific Ocean', 166, 13, true]
];

const styles = {
  light: {
    sea: ['#c2def2','#d3ebf8','#bbdced'], grid: '#f4fcff66',
    land: '#f8faf8', border: '#beced5', coast: '#9bbed2',
    route: '#266deeeb', active: '#1754eb', dim: '#5176b961', halo: '#ffffffed',
    pin: '#195bec', code: '#123e9f', airport: '#3c5674', label: '#778b96', ocean: '#527f9e'
  },
  dark: {
    sea: ['#101f38','#112e4b','#0a1b32'], grid: '#7cb7ec25',
    land: '#263f5b', border: '#3b5572', coast: '#52738e',
    route: '#3edcff', active: '#a4f6ff', dim: '#52bfde66', halo: '#0a1b32ed',
    pin: '#55e6ff', code: '#ccf8ff', airport: '#afc5db', label: '#91a8bf', ocean: '#79a0c0'
  },
  satellite: {
    image: 'geo/blue-marble.jpg', sea: ['#071828','#11385d','#071828'],
    tint: '#081f3838', border: '#e2efff58',
    route: '#87edff', active: '#ffffff', dim: '#aedaff80', halo: '#061c39d9',
    pin: '#87edff', code: '#ffffff', airport: '#d2e4f3', label: '#e3eefa', ocean: '#b5d2eb'
  },
  night: {
    image: 'geo/black-marble.jpg', sea: ['#050b17','#0b1927','#050b17'],
    tint: '#05163530', border: '#a0b7d52e',
    route: '#ffba50', active: '#fff2b8', dim: '#eead5e73', halo: '#100e1ded',
    pin: '#ffca66', code: '#fff2c7', airport: '#d0d8ea', label: '#adb4c7', ocean: '#899cb7'
  }
};

const surfaceWidth = 4200;
const mapAspect = miller(Math.PI / 2) / Math.PI;
const surfaceHeight = Math.ceil(surfaceWidth * mapAspect);

// Reuse the same coastline and border paths for all styles.
function geography(world) {
  const projection = d3.geoProjection((lambda, phi) => [lambda, miller(phi)])
    .scale(surfaceWidth / (2 * Math.PI)).translate([surfaceWidth / 2, surfaceHeight / 2]);
  const land = new Path2D(), borders = new Path2D();
  d3.geoPath(projection, land)(topojson.feature(world, world.objects.land));
  d3.geoPath(projection, borders)(topojson.mesh(world, world.objects.countries, (a,b) => a !== b));
  return {land, borders};
}

async function loadImage(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

// The local image maps are equirectangular. Invert Miller at each row's center
// so the pixels line up with the vector coastlines, airports and routes.
function paintRaster(context, image) {
  for (let y = 0; y < surfaceHeight; y++) {
    const phi = Math.atan(Math.sinh(.8 * (surfaceHeight / 2 - y - .5) * 2 * Math.PI / surfaceWidth)) / .8;
    const sy = clamp((.5 - phi / Math.PI) * image.height - .5, 0, image.height - 1);
    context.drawImage(image, 0, sy, image.width, 1, 0, y, surfaceWidth, 1);
  }
}

function paintSurface(surface, {land, borders}, style, image) {
  const context = surface.getContext('2d');
  context.clearRect(0,0,surfaceWidth,surfaceHeight);
  if (style.image) {
    // Apply the tint and borders once, after drawing the detail tiles.
    paintRaster(context, image);
    return;
  } else {
    context.fillStyle = style.land;
    context.fill(land);
    if (image) {
      // Clip the relief once, instead of clipping every scanline.
      const buffer = document.createElement('canvas');
      buffer.width = surfaceWidth;
      buffer.height = surfaceHeight;
      paintRaster(buffer.getContext('2d'), image);
      context.save();
      context.clip(land);
      context.globalCompositeOperation = 'multiply';
      context.globalAlpha = .32;
      context.drawImage(buffer,0,0);
      context.restore();
      buffer.width = 0;
    }
    context.strokeStyle = style.coast;
    context.lineWidth = 1.7;
    context.stroke(land);
  }
  context.strokeStyle = style.border;
  context.lineWidth = 2.2;
  context.stroke(borders);
}

// Show the same Mediterranean area and sample route on each style swatch.
async function previewStyle(input, {land, borders}) {
  const style = styles[input.value];
  const canvas = input.nextElementSibling;
  const ctx = canvas.getContext('2d');
  const {width:w, height:h} = canvas;
  ctx.fillStyle = style.sea[1];
  ctx.fillRect(0,0,w,h);
  if (style.image) {
    try {
      const image = await loadImage(style.image);
      ctx.drawImage(image, image.width * 162/360, image.height * 36/180,
        image.width * 56/360, image.height * 26/180, 0,0,w,h);
    } catch {
      // Keep the swatch's solid background if its image is unavailable.
    }
  } else {
    const [x,y] = project([10,41]);
    const scale = w * 360 / (56 * surfaceWidth);
    ctx.save();
    ctx.translate(w/2,h/2);
    ctx.scale(scale,scale * .84);
    ctx.translate(-surfaceWidth * (.5 + x), -surfaceHeight/2 - y * surfaceWidth);
    ctx.fillStyle = style.land;
    ctx.fill(land);
    ctx.strokeStyle = style.border;
    ctx.lineWidth = 3;
    ctx.stroke(borders);
    ctx.restore();
  }
  ctx.strokeStyle = style.halo;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(36,62);
  ctx.quadraticCurveTo(111,5,188,52);
  ctx.stroke();
  ctx.strokeStyle = style.route;
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.strokeStyle = style.halo;
  ctx.lineWidth = 3;
  ctx.fillStyle = style.pin;
  for (const [x,y] of [[36,62],[188,52]]) {
    ctx.beginPath();
    ctx.arc(x,y,7,0,2*Math.PI);
    ctx.fill();
    ctx.stroke();
  }
}

function arc(a, b) {
  const interpolate = d3.geoInterpolate(point(a), point(b));
  let previous = a.lon / 360;
  return Array.from({length: 121}, (_, i) => {
    const [x,y] = project(interpolate(i / 120));
    previous += wrap(x - previous);
    return [previous,y];
  });
}

// The map has one arc per airport pair. Keep each saved leg for the list.
export function flightCurves(flights, selected, preview) {
  const groups = new Map();
  const entries = [...flights];
  if (preview?.from && preview.to && preview.from.id !== preview.to.id) entries.push(preview);
  for (const flight of entries) {
    const {from,to} = flight;
    const [a,b] = from.id < to.id ? [from,to] : [to,from];
    const key = a.id + '-' + b.id;
    if (!groups.has(key)) groups.set(key, {points:arc(a,b), trips:[], active:false});
    const group = groups.get(key);
    if (flight !== preview) group.trips.push(flight);
    if (preview ? flight === preview : flight.id === selected) group.active = true;
  }
  return [...groups.values()].sort((a,b) => Number(a.active) - Number(b.active));
}

// Adjacent curves have overlapping click targets. Pick the closest segment
// in CSS pixels, skipping breaks where the map wraps around the world.
export function nearestCurve(paths, x, y, worldWidth) {
  let best = 7 * 7, match;
  for (const {points,route} of paths) {
    if (!route.trips.length) continue;
    for (let i=1; i<points.length; i++) {
      const [ax,ay] = points[i-1], [bx,by] = points[i];
      if (x < Math.min(ax,bx)-7 || x > Math.max(ax,bx)+7 ||
          y < Math.min(ay,by)-7 || y > Math.max(ay,by)+7 || Math.abs(bx-ax)>worldWidth/2) continue;
      const dx = bx-ax, dy = by-ay;
      const t = clamp(((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy || 1), 0, 1);
      const distance = (x-ax-t*dx)**2 + (y-ay-t*dy)**2;
      if (distance <= best) {best = distance; match = route;}
    }
  }
  return match;
}

export async function createMap(airports, onAirport, onRoute, notify) {
  const $ = id => document.getElementById(id);
  const canvas = document.querySelector('#map > canvas');
  const context = canvas.getContext('2d');
  const shapes = geography(await fetch('geo/countries-50m.json').then(r => r.json()));
  const surface = document.createElement('canvas');
  surface.width = surfaceWidth;
  surface.height = surfaceHeight;
  const choices = [...$('mapStyles').querySelectorAll('input')];
  const terrain = $('showTerrain');
  const styleKey = 'flightlog.mapStyle';
  let style, styleRequest = 0;
  async function applyStyle(name) {
    const request = ++styleRequest;
    const src = styles[name].image || (terrain.checked && 'geo/relief.jpg');
    let image;
    terrain.parentElement.hidden = !!styles[name].image;
    if (src) {
      try {
        image = await loadImage(src);
      } catch {
        if (request !== styleRequest) return;
        if (styles[name].image) {
          notify('Map image unavailable. Showing Light.');
          return applyStyle('light');
        }
        terrain.checked = false;
        notify('Terrain image unavailable.');
      }
    }
    // A slower image decode must never override a more recent choice.
    if (request !== styleRequest) return;
    style = styles[name];
    paintSurface(surface, shapes, style, image);
    choices.find(input => input.value === name).checked = true;
    $('map').dataset.style = name;
    $('imageCredit').hidden = !style.image;
    try { localStorage.setItem(styleKey, name); } catch { /* Storage is optional. */ }
    schedule();
  }
  const major = majorAirports(airports);
  let w, h, size, stretch, zoom = 1, cx = .015, cy = -.047;
  let routes = [], marked = [], pins = [], paths = [], focus = null;
  let callback = 0, autoFit = true;
  const schedule = () => { if (!callback) callback = requestAnimationFrame(draw); };
  const paintTiles = createTileLayer(schedule);
  const width = () => size * zoom;
  const minimumZoom = () => w / size;
  const height = () => width() * stretch;
  const screen = ([x,y]) => [w / 2 + wrap(x - cx) * width(), h / 2 + (y - cy) * height()];
  function constrain() {
    cx = wrap(cx);
    const extent = Math.max(.046, surface.height / surface.width / 2 - h / height() / 2);
    cy = clamp(cy, -extent, extent);
    schedule();
  }
  function resize() {
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    size = Math.max(w, Math.min(w * 1.16, h * 1.56));
    stretch = clamp(h / size * 1.84, 1.05, 1.4);
    if (autoFit) fit();
    else {
      zoom = Math.max(zoom,minimumZoom());
      constrain();
    }
  }
  function zoomAt(next, x, y) {
    // Buttons and keyboard keep the focused airport in place. The wheel
    // provides its own pointer coordinates.
    if (x === undefined) {
      const anchor = focus && pins.find(pin => pin.a.id === focus.id);
      x = anchor?.x ?? w / 2;
      y = anchor?.y ?? h / 2;
    }
    autoFit = false;
    const old = width();
    zoom = clamp(next, minimumZoom(), 80);
    cx += (x - w / 2) * (1 / old - 1 / width());
    cy += (y - h / 2) * (1 / old - 1 / width()) / stretch;
    constrain();
  }
  function fit() {
    autoFit = true;
    const selected = routes.filter(r => r.active);
    const points = (selected.length ? selected : routes).flatMap(r => r.points);
    if (!points.length) {
      zoom = 1; cx = .015; cy = -.047;
    } else {
      // Put the longitude seam in the largest gap between sampled route points.
      const xs = points.map(p => p[0] - Math.floor(p[0])).sort((a,b) => a-b);
      let gap = -1, start = xs[0];
      for (let i = 0; i < xs.length; i++) {
        const distance = xs[i] - (i ? xs[i-1] : xs.at(-1) - 1);
        if (distance > gap) { gap = distance; start = xs[i]; }
      }
      const [top,bottom] = d3.extent(points, p => p[1]);
      cx = start + (1 - gap) / 2;
      cy = (top + bottom) / 2;
      zoom = clamp(Math.min((w * .76) / (size * (1 - gap)), (h * .68) / (size * stretch * (bottom - top))), minimumZoom(), 32);
    }
    constrain();
  }
  function draw() {
    callback = 0;
    if (!w || !h) return;
    const landHeight = height() * surface.height / surface.width;
    const left = w / 2 - (cx + .5) * width();
    const middle = h / 2 - cy * height();
    const sea = context.createLinearGradient(0,0,0,h);
    sea.addColorStop(0,style.sea[0]);
    sea.addColorStop(.48,style.sea[1]);
    sea.addColorStop(1,style.sea[2]);
    context.fillStyle = sea;
    context.fillRect(0,0,w,h);
    if (style.grid) {
      context.beginPath();
      const step = zoom < 2 ? 15 : zoom < 5 ? 10 : zoom < 12 ? 5 : 1;
      for (let i = -180; i < 180; i += step) {
        const x = screen([i / 360,0])[0];
        context.moveTo(x,0); context.lineTo(x,h);
        if (Math.abs(i) < 90) {
          const y = screen(project([0,i]))[1];
          context.moveTo(0,y); context.lineTo(w,y);
        }
      }
      context.strokeStyle = style.grid; context.lineWidth = .8; context.stroke();
    }
    for (let i = -1; i <= 1; i++) {
      context.drawImage(surface, left + i * width(), middle - landHeight / 2, width(), landHeight);
    }
    const worldHeight = height() * mapAspect;
    const top = middle - worldHeight / 2;
    paintTiles(context, style.image && $('map').dataset.style, {
      left, top, width:width(), height:worldHeight, w, h, ratio:context.getTransform().a
    });
    if (style.image) {
      context.fillStyle = style.tint;
      context.fillRect(0,top,w,worldHeight);
      // Draw crisp country boundaries over the imagery at any zoom.
      const scale = width() / surfaceWidth;
      for (let i = -1; i <= 1; i++) {
        const x = left + i * width();
        if (x >= w || x + width() <= 0) continue;
        context.save();
        context.translate(x, middle - landHeight / 2);
        context.scale(scale, height() / surfaceWidth);
        context.lineWidth = clamp(2.2*scale, .55, 1.2) / scale;
        context.strokeStyle = style.border;
        context.stroke(shapes.borders);
        context.restore();
      }
    }
    const occupied = [];
    function reserve(x,y,rx,ry,force=false) {
      if (!force && occupied.some(b => Math.abs(x-b.x) < b.rx + rx && Math.abs(y-b.y) < b.ry + ry)) return false;
      occupied.push({x,y,rx,ry});
      return true;
    }
    const featured = new Map(marked.map(a => [a.id,a]));
    if (focus) featured.set(focus.id,focus);
    const stopPositions = [...featured.values()].map(a => screen(project(point(a))));
    if ($('showLabels').checked && zoom < 3) {
      const placed = new Set();
      context.textAlign = 'center';
      for (const [name,lon,lat,ocean] of labels) {
        if (placed.has(name)) continue;
        const [x,y] = screen(project([lon,lat]));
        if (x < 25 || x > w - 25 || y < 16 || y > h - 10) continue;
        context.font = ocean ? 'italic 15px Georgia, serif' : '640 11px Inter, sans-serif';
        context.letterSpacing = ocean ? '1.4px' : '2.1px';
        const half = context.measureText(name).width/2;
        if (x < half || x > w-half || stopPositions.some(([px,py]) => Math.abs(x-px)<half+40 && Math.abs(y-py)<21)) continue;
        if (!reserve(x,y,half + 4,10)) continue;
        placed.add(name);
        if (style.image) {
          context.strokeStyle = style.halo;
          context.lineWidth = 3;
          context.strokeText(name,x,y);
        }
        context.fillStyle = ocean ? style.ocean : style.label;
        context.fillText(name,x,y);
      }
      context.letterSpacing = '0px';
    }

    paths = [];
    context.lineJoin = 'round';
    const highlight = routes.some(r => r.active);
    for (const route of routes) {
      const points = route.points.map(screen);
      const path = new Path2D();
      let previous;
      for (const [x,y] of points) {
        if (previous === undefined || Math.abs(previous-x) > width()/2) path.moveTo(x,y);
        else path.lineTo(x,y);
        previous = x;
      }
      const dim = highlight && !route.active;
      const weight = route.active ? 3.5 : 2.4;
      context.globalAlpha = dim ? .4 : 1;
      context.strokeStyle = style.halo;
      context.lineWidth = weight * 1.8; context.stroke(path);
      context.globalAlpha = 1;
      context.strokeStyle = dim ? style.dim : route.active ? style.active : style.route;
      context.lineWidth = weight; context.stroke(path);
      paths.push({points,route});
    }

    pins = [];
    function pin(a, visited) {
      const [x,y] = screen(project(point(a)));
      if (x < 0 || y < 0 || x > w || y > h) return;
      const label = a.code;
      context.font = visited ? '720 12px Inter,sans-serif' : '620 11px Inter,sans-serif';
      const length = context.measureText(label).width;
      const offset = (x + length + 14 > w ? -1 : 1) * (length / 2 + 9);
      // Try both sides before moving a visited airport's label above its pin.
      const positions = visited
        ? [[x+offset,y], [x-offset,y], [x,y-17], [x,y+17]]
        : [[x+offset,y]];
      const position = positions.find(([tx,ty]) => tx > length/2 && tx < w-length/2 &&
        ty >= 8 && ty <= h-8 && reserve(tx,ty,length/2 + (visited ? 5 : 34),visited ? 9 : 36));
      if (!position && !visited) return;
      context.fillStyle = visited ? style.pin : style.airport;
      context.strokeStyle = style.halo; context.lineWidth = visited ? 2.3 : 1.5;
      context.beginPath(); context.arc(x,y,visited ? 5.5 : 3.5,0,Math.PI*2); context.fill(); context.stroke();
      if (position) {
        const [tx,ty] = position;
        context.textAlign = 'center'; context.lineWidth = 3.5;
        context.fillStyle = visited ? style.code : style.airport;
        context.strokeText(label,tx,ty+4); context.fillText(label,tx,ty+4);
      }
      pins.push({a,x,y,position,length});
    }
    for (const a of featured.values()) pin(a,true);
    if ($('showAirports').checked) {
      const nearby = zoom < 3 ? major.slice(0, zoom < 1.65 ? 26 : 67) : major;
      for (const a of nearby) {
        if (!featured.has(a.id)) pin(a,false);
      }
    }
  }

  const tip = $('mapTip');
  function hit(x,y) {
    const marker = pins.find(p => (Math.hypot(p.x-x,p.y-y)<10) ||
      (p.position && Math.abs(p.position[0]-x)<p.length/2+3 && Math.abs(p.position[1]-y)<10));
    if (marker) return {a:marker.a, text:marker.a.code + ' · ' + marker.a.name};
    const route = nearestCurve(paths,x,y,width());
    if (route) {
      const {number,date,from,to} = route.trips[0];
      const bothWays = route.trips.some(f => f.from.id !== from.id);
      const pair = from.code + (bothWays ? ' ↔ ' : ' → ') + to.code;
      const text = route.trips.length === 1
        ? number+' · '+pair+' · '+date
        : pair+' · '+route.trips.length+' flights';
      return {route, text};
    }
  }

  let down;
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    down = {x:e.offsetX,y:e.offsetY,cx,cy,moved:false};
    tip.hidden = true;
  });
  canvas.addEventListener('pointermove', e => {
    const x = e.offsetX, y = e.offsetY;
    if (down) {
      if (Math.hypot(down.x-x,down.y-y) > 3) down.moved = true;
      if (down.moved) {
        autoFit = false;
        cx = down.cx + (down.x-x)/width();
        cy = down.cy + (down.y-y)/height();
        constrain();
      }
      return;
    }
    const found = hit(x,y);
    canvas.style.cursor = found ? 'pointer' : 'grab';
    tip.hidden = !found;
    if (found) {
      tip.textContent = found.text;
      tip.style.left = clamp(x+10,6,w-tip.offsetWidth-6)+'px';
      tip.style.top = (y>55 ? y-46 : y+19)+'px';
    }
  });
  canvas.addEventListener('pointerup', e => {
    if (down && !down.moved) {
      const found = hit(e.offsetX,e.offsetY);
      if (found?.a) onAirport(found.a);
      else if (found?.route) onRoute(found.route.trips.map(f => f.id));
    }
    down = null;
  });
  canvas.addEventListener('pointercancel', () => down = null);
  canvas.addEventListener('pointerleave', () => tip.hidden = true);
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); tip.hidden = true;
    zoomAt(zoom * Math.exp(-e.deltaY * (e.ctrlKey ? .014 : .0025)),e.offsetX,e.offsetY);
  },{passive:false});
  canvas.addEventListener('keydown', e => {
    if (e.key === '+' || e.key === '=') zoomAt(zoom * 1.5);
    else if (e.key === '-') zoomAt(zoom / 1.5);
    else if (e.key.startsWith('Arrow')) {
      autoFit = false;
      cx += (e.key === 'ArrowRight' ? 70 : e.key === 'ArrowLeft' ? -70 : 0) / width();
      cy += (e.key === 'ArrowDown' ? 70 : e.key === 'ArrowUp' ? -70 : 0) / height();
      constrain();
    } else return;
    e.preventDefault();
  });
  $('zoomIn').onclick = () => zoomAt(zoom * 1.6);
  $('zoomOut').onclick = () => zoomAt(zoom / 1.6);
  $('fitButton').onclick = () => {focus=null; $('airportInfo').hidden=true; fit();};
  $('showLabels').onchange = $('showAirports').onchange = schedule;
  let saved;
  try { saved = localStorage.getItem(styleKey); } catch { /* Use the default if storage is unavailable. */ }
  await applyStyle(Object.hasOwn(styles,saved) ? saved : choices.find(input => input.defaultChecked).value);
  $('mapStyles').onchange = terrain.onchange = () => applyStyle(choices.find(input => input.checked).value);
  $('layerButton').addEventListener('click', () => {
    for (const input of choices) previewStyle(input, shapes);
  }, {once:true});
  $('layerButton').disabled = false;
  new ResizeObserver(resize).observe(canvas);
  resize();
  return {
    show(flights,selected,preview,refit) {
      routes = flightCurves(flights,selected,preview);
      const stops = new Map();
      for (const {from,to} of preview ? [...flights,preview] : flights) {
        if (from) stops.set(from.id,from);
        if (to) stops.set(to.id,to);
      }
      marked = [...stops.values()];
      if (refit) fit(); else schedule();
    },
    focus(a) {
      focus = a;
      if (a) {
        autoFit = false;
        [cx,cy] = project(point(a));
        zoom = Math.max(zoom,4);
        cy += Math.min(45,h*.12)/height();
      }
      constrain();
    }
  };
}
