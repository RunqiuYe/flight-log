// Each NASA layer has four levels, from 10,800 to 86,400 pixels across.
// BuildMap.java already projects the images onto the same Miller grid as the map.
export function tileLevel(pixelWidth) {
  if (pixelWidth <= 4200) return -1;
  return Math.min(3, Math.max(0, Math.round(Math.log2(pixelWidth / 10800))));
}

// left/top locate the unwrapped world. Only longitude repeats. Snap shared
// edges to physical pixels to avoid gaps when panning or zooming fractionally.
export function visibleTiles(level, {left,top,width,height,w,h,ratio}) {
  if (level < 0) return [];
  const columns = 20 << level, rows = 10 << level;
  const dx = width / columns, dy = height / rows;
  const startX = Math.floor(-left / dx), endX = Math.ceil((w-left) / dx);
  const startY = Math.max(0, Math.floor(-top / dy)), endY = Math.min(rows, Math.ceil((h-top) / dy));
  const snap = x => Math.round(x * ratio) / ratio;
  const tiles = [];
  for (let j = startY; j < endY; j++) {
    const y = snap(top + j*dy), bottom = snap(top + (j+1)*dy);
    for (let i = startX; i < endX; i++) {
      const x = snap(left + i*dx), right = snap(left + (i+1)*dx);
      if (right <= 0 || x >= w || bottom <= 0 || y >= h) continue;
      tiles.push({
        col: ((i % columns) + columns) % columns, row: j,
        x, y, width:right-x, height:bottom-y,
        distance: (x+right-w)**2 + (y+bottom-h)**2
      });
    }
  }
  return tiles.sort((a,b) => a.distance - b.distance);
}

const url = (style,z,x,y) => '/tiles/' + style + '/' + z + '/' + x + '/' + y + '.jpg';

export function createTileLayer(schedule) {
  const cache = new Map(), pending = new Map();
  let available = false;
  fetch('/api/map-tiles').then(r => r.json()).then(info => {
    available = info.available;
    if (available) schedule();
  }).catch(() => { /* The bundled overview works independently. */ });

  async function load(path) {
    const controller = new AbortController();
    pending.set(path,controller);
    try {
      const response = await fetch(path, {signal:controller.signal});
      if (!response.ok) throw new Error('Missing tile');
      const bitmap = await createImageBitmap(await response.blob());
      if (controller.signal.aborted) bitmap.close();
      else cache.set(path,bitmap);
    } catch {
      // Remember failed tiles so a missing image cannot trigger a redraw loop.
      if (!controller.signal.aborted) cache.set(path,null);
    } finally {
      if (pending.get(path) === controller) {
        pending.delete(path);
        schedule();
      }
    }
  }

  return function paint(ctx, style, view) {
    if (!available) return;
    const level = style ? tileLevel(view.width * view.ratio) : -1;
    const tiles = visibleTiles(level,view);
    const wanted = new Set(tiles.map(t => url(style,level,t.col,t.row)));
    for (const [path,controller] of pending) {
      if (!wanted.has(path)) {
        controller.abort();
        pending.delete(path);
      }
    }
    for (const path of wanted) {
      if (!cache.has(path) && !pending.has(path) && pending.size < 6) load(path);
    }
    for (const {col,row,x,y,width,height} of tiles) {
      // Keep the previous, coarser image visible until the sharper one arrives.
      for (let z = level; z >= 0; z--) {
        const scale = 2 ** (level-z);
        const path = url(style,z,Math.floor(col/scale),Math.floor(row/scale));
        const image = cache.get(path);
        if (!image) continue;
        const sw = image.width/scale, sh = image.height/scale;
        ctx.drawImage(image, col%scale*sw, row%scale*sh, sw, sh, x, y, width, height);
        break;
      }
    }
    // Keep the viewport and a small recent history. Release decoded pixels
    // explicitly, including when switching to another style.
    const limit = level < 0 ? 0 : Math.max(wanted.size,48);
    for (const [path,bitmap] of cache) {
      if (cache.size <= limit) break;
      if (wanted.has(path)) continue;
      bitmap?.close();
      cache.delete(path);
    }
  };
}
