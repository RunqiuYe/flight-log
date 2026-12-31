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
  'CAI NBO ADD BNE HNL ANC KEF DOH SVO HEL ARN YYC YUL BOS DEN LAS MSP IAH IAD DEN MUC LIS ' +
  'CMN LOS JED TLV CGK KIX MEL MNL DPS DME UBN TAS DAC KHI ZRH GIG PTY YEG CUN EWR LGA ORY NRT').split(' ');

const labels = [
  ['NORTH AMERICA', -105, 51], ['SOUTH AMERICA', -58, -12], ['EUROPE', 22, 52],
  ['AFRICA', 18, 10], ['ASIA', 91, 51], ['AUSTRALIA', 134, -25],
  ['Atlantic Ocean', -39, 27, true], ['Indian Ocean', 77, -20, true],
  ['Pacific Ocean', -143, -11, true], ['Pacific Ocean', 166, 13, true]
];

// Rasterize geography once. The surface is redrawn only when toggling terrain.
function makeSurface(world, relief, terrain) {
  const image = document.createElement('canvas');
  image.width = 4200;
  image.height = Math.ceil(image.width * miller(Math.PI / 2) / Math.PI);
  const context = image.getContext('2d');
  const projection = d3.geoProjection((lambda, phi) => [lambda, miller(phi)])
    .scale(image.width / (2 * Math.PI)).translate([image.width / 2, image.height / 2]);
  const path = d3.geoPath(projection, context);
  const land = topojson.feature(world, world.objects.land);
  context.save();
  context.beginPath();
  path(land);
  context.fillStyle = '#f5f7f4';
  context.fill();
  context.clip();
  if (terrain) {
    // Natural Earth relief is equirectangular. Reproject each row to match the outlines.
    context.globalCompositeOperation = 'multiply';
    context.globalAlpha = .32;
    // Draw to an unclipped buffer to avoid reapplying the complex coastline
    // clipping path for every scanline.
    const buffer = document.createElement('canvas');
    buffer.width = image.width;
    buffer.height = image.height;
    const raster = buffer.getContext('2d');
    for (let y = 0; y < image.height; y++) {
      const phi = Math.atan(Math.sinh(.8 * (image.height / 2 - y) * 2 * Math.PI / image.width)) / .8;
      const sy = (.5 - phi / Math.PI) * relief.height;
      raster.drawImage(relief, 0, sy, relief.width, 1, 0, y, image.width, 1);
    }
    context.drawImage(buffer,0,0);
    buffer.width = 0;
  }
  context.restore();
  context.strokeStyle = '#b4c8cf';
  context.lineWidth = 2.2;
  context.beginPath();
  path(topojson.mesh(world, world.objects.countries, (a, b) => a !== b));
  context.stroke();
  context.strokeStyle = '#9bbed2';
  context.lineWidth = 1.7;
  context.beginPath();
  path(land);
  context.stroke();
  return image;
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

export async function createMap(airports, onAirport, onRoute) {
  const $ = id => document.getElementById(id);
  const canvas = document.querySelector('canvas');
  const context = canvas.getContext('2d');
  const relief = new Image();
  relief.src = 'geo/relief.jpg';
  const [world] = await Promise.all([fetch('geo/countries-50m.json').then(r => r.json()), relief.decode()]);
  let surface = makeSurface(world, relief, true);
  const byCode = new Map(airports.map(a => [a.code,a]));
  const major = hubs.map(code => byCode.get(code)).filter(Boolean);
  // Search includes every airport. At map scale prioritize major scheduled airports.
  const candidates = [...new Set([...major, ...airports.filter(a => a.rank > 0)])];
  let w, h, size, stretch, zoom = 1, cx = .015, cy = -.047;
  let routes = [], marked = [], pins = [], paths = [], focus = null;
  let callback = 0, autoFit = true;
  const schedule = () => { if (!callback) callback = requestAnimationFrame(draw); };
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
  function zoomAt(next, x = w / 2, y = h / 2) {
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
    const sea = context.createLinearGradient(0,0,0,h);
    sea.addColorStop(0,'#bcd9ef');
    sea.addColorStop(.48,'#cce6f6');
    sea.addColorStop(1,'#b5d6ef');
    context.fillStyle = sea;
    context.fillRect(0,0,w,h);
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
    context.strokeStyle = '#f4fcff55'; context.lineWidth = .8; context.stroke();
    for (let i = -1; i <= 1; i++) {
      context.drawImage(surface, left + i * width(), h / 2 - cy * height() - landHeight / 2, width(), landHeight);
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
        context.fillStyle = ocean ? '#618dab' : '#82959f';
        context.fillText(name,x,y);
      }
      context.letterSpacing = '0px';
    }

    paths = [];
    context.lineJoin = 'round';
    const highlight = routes.some(r => r.active);
    for (const route of routes) {
      const path = new Path2D();
      let previous;
      for (const p of route.points) {
        const [x,y] = screen(p);
        if (previous === undefined || Math.abs(previous-x) > width()/2) path.moveTo(x,y);
        else path.lineTo(x,y);
        previous = x;
      }
      const dim = highlight && !route.active;
      context.strokeStyle = dim ? '#ffffff55' : '#ffffffdf';
      context.lineWidth = route.active ? 6 : 4.5; context.stroke(path);
      context.strokeStyle = dim ? '#5176b961' : route.active ? '#1754eb' : '#266deeeb';
      context.lineWidth = route.active ? 3.5 : 2.4; context.stroke(path);
      paths.push({path,route});
    }

    pins = [];
    function pin(a, visited) {
      const [x,y] = screen(project(point(a)));
      if (x < 0 || y < 0 || x > w || y > h) return;
      const label = a.code;
      context.font = visited ? '720 12px Inter,sans-serif' : '620 11px Inter,sans-serif';
      const length = context.measureText(label).width;
      const dir = x + length + 14 > w ? -1 : 1;
      const tx = x + dir * (length / 2 + 9);
      const show = reserve(tx,y,length/2 + (visited ? 5 : 14),visited ? 10 : 16);
      if (!show && !visited) return;
      context.fillStyle = visited ? '#195bec' : '#45658b';
      context.strokeStyle = '#fff'; context.lineWidth = visited ? 2.3 : 1.5;
      context.beginPath(); context.arc(x,y,visited ? 5.5 : 3.5,0,Math.PI*2); context.fill(); context.stroke();
      if (visited || show) {
        context.textAlign = 'center'; context.lineWidth = 3.5;
        context.strokeStyle = '#ffffffed';
        context.fillStyle = visited ? '#123e9f' : '#3c5674';
        const ty = visited && !show ? y - 12 : y;
        context.strokeText(label,tx,ty+4); context.fillText(label,tx,ty+4);
      }
      pins.push({a,x,y,tx,length});
    }
    for (const a of featured.values()) pin(a,true);
    if ($('showAirports').checked) {
      const max = zoom < 1.65 ? 26 : zoom < 3 ? 67 : zoom < 6 ? 1200 : zoom < 12 ? 4500 : candidates.length;
      for (let j = 0; j < max; j++) {
        const a = candidates[j];
        if (!featured.has(a.id)) pin(a,false);
      }
    }
  }

  const tip = $('mapTip');
  function hit(x,y) {
    const marker = pins.find(p => (Math.hypot(p.x-x,p.y-y)<10) ||
      (Math.abs(p.tx-x)<p.length/2+3 && Math.abs(p.y-y)<10));
    if (marker) return {a:marker.a, text:marker.a.code + ' · ' + marker.a.name};
    context.lineWidth = 13;
    const ratio = context.getTransform().a;
    const route = paths.findLast(p => context.isPointInStroke(p.path,x*ratio,y*ratio))?.route;
    if (route && route.ids.length) {
      const reverse = routes.find(r => r.from.id === route.to.id && r.to.id === route.from.id);
      const ids = route.ids.concat(reverse?.ids || []);
      const pair = route.from.code+(reverse ? ' ↔ ' : ' → ')+route.to.code;
      return {route:{ids}, text:pair+' · '+ids.length+(ids.length>1?' flights':' flight')};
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
      else if (found?.route) onRoute(found.route.ids);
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
  $('showTerrain').onchange = () => {surface=makeSurface(world,relief,$('showTerrain').checked); schedule();};
  new ResizeObserver(resize).observe(canvas);
  resize();
  return {
    show(flights,selected,preview,refit) {
      const grouped = new Map(), stops = new Map();
      for (const f of flights) {
        const {from,to} = f;
        const key = from.id+'-'+to.id;
        if (!grouped.has(key)) grouped.set(key,{from,to,points:arc(from,to),ids:[],active:false});
        const group = grouped.get(key);
        group.ids.push(f.id);
        if (selected === f.id && !preview) group.active = true;
        stops.set(from.id,from); stops.set(to.id,to);
      }
      if (preview) {
        const {from,to} = preview;
        if (from) stops.set(from.id,from);
        if (to) stops.set(to.id,to);
        if (from && to && from.id !== to.id) grouped.set('draft',{from,to,points:arc(from,to),active:true,ids:[]});
      }
      routes = [...grouped.values()].sort((a,b) => Number(a.active)-Number(b.active));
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
