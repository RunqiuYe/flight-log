import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tileLevel, visibleTiles, createTileLayer} from '../static/tiles.js';

test('overview and four levels follow the displayed world width in device pixels', () => {
  assert.deepEqual([2400,4200,10800,21600,43200,86400,160000].map(tileLevel), [-1,-1,0,1,2,3,3]);
  assert.deepEqual(visibleTiles(-1, {}), []);
});

test('only visible columns are drawn across the antimeridian, with no polar wrap', () => {
  const view = {width:10800, height:7920, w:540, h:792, left:270, top:396, ratio:1};
  const coords = view => visibleTiles(0,view).map(t=>[t.col,t.row]);
  assert.deepEqual(coords(view), [[19,0],[0,0]]);
  assert.deepEqual(coords({...view,left:270-10800}), [[19,0],[0,0]]);
  assert.deepEqual(coords({...view,top:396-7920}), [[19,9],[0,9]]);
  assert.deepEqual(coords({...view,left:0,top:0}), [[0,0]]);
  assert.deepEqual(coords({...view,top:793}), []);
});

test('fractional zoom levels share tile boundaries on a Retina display', () => {
  const view = {width:47101.5,height:34602.1,w:1200,h:880,left:-71.4,top:-100.22,ratio:2};
  const tiles = visibleTiles(3,view);
  assert.equal(tiles.length,15);
  for (const tile of tiles) {
    const right = tiles.find(t=>t.row===tile.row && t.col===tile.col+1);
    const below = tiles.find(t=>t.col===tile.col && t.row===tile.row+1);
    assert.ok(Number.isInteger(tile.x * view.ratio));
    assert.ok(Number.isInteger(tile.y * view.ratio));
    if (right) assert.equal(tile.x+tile.width,right.x);
    if (below) assert.equal(tile.y+tile.height,below.y);
  }
});

test('switching styles cancels obsolete requests and a missing tile retains the overview', async t => {
  const requests = [];
  const next = () => new Promise(resolve=>setImmediate(resolve));
  t.mock.method(globalThis,'fetch',async (path,options) => {
    if (path==='/api/map-tiles') return {json:async()=>({available:true})};
    requests.push({path,signal:options.signal});
    if (path.includes('night')) return new Promise((_,reject)=>options.signal.addEventListener('abort',reject));
    return {ok:false};
  });
  const layer = createTileLayer(()=>{});
  await next();
  const view = {width:86400,height:63360,w:540,h:792,left:0,top:0,ratio:1};
  const ctx = {drawImage:()=>assert.fail('unexpected bitmap')};
  layer(ctx,'night',view);
  layer(ctx,'satellite',view);
  assert.equal(requests[0].signal.aborted,true);
  await next();
  layer(ctx,'satellite',view);
  assert.deepEqual(requests.map(r=>r.path), ['/tiles/night/3/0/0.jpg','/tiles/satellite/3/0/0.jpg']);
});

test('a cached parent covers the correct quadrant while the next level loads', async t => {
  const next = () => new Promise(resolve=>setImmediate(resolve));
  const image = {width:540,height:792,close:t.mock.fn()};
  const saved = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => image;
  t.after(()=>{
    if (saved) globalThis.createImageBitmap = saved;
    else delete globalThis.createImageBitmap;
  });
  t.mock.method(globalThis,'fetch',async path => {
    if (path==='/api/map-tiles') return {json:async()=>({available:true})};
    if (path==='/tiles/night/0/0/0.jpg') return {ok:true,blob:async()=>({})};
    return {ok:false};
  });
  const layer = createTileLayer(()=>{});
  const ctx = {drawImage:t.mock.fn()};
  const view = {width:10800,height:7920,w:540,h:792,left:0,top:0,ratio:1};
  await next();
  layer(ctx,'night',view);
  await next();
  layer(ctx,'night',{...view,width:21600,height:15840,left:-540,top:-792});
  assert.deepEqual(ctx.drawImage.mock.calls[0].arguments,[image,270,396,270,396,0,0,540,792]);
  layer(ctx,null,view);
  assert.equal(image.close.mock.callCount(),1);
});
