import {test} from 'node:test';
import assert from 'node:assert/strict';
import d3 from '../static/vendor/d3.min.js';
import {flightCurves, spreadCurve, nearestCurve} from '../static/map.js';
globalThis.d3 = d3;

const a = {id:1, lon:-122.38, lat:37.62};
const b = {id:2, lon:139.78, lat:35.55};
const trips = Array.from({length:8}, (_,i) => ({
  id:i+1, from:i%2 ? a : b, to:i%2 ? b : a
}));
const width = 1600, height = 2050;
function pixels(route) {
  return spreadCurve(route,width,height).points.map(([x,y])=>[x*width,y*height]);
}

test('single flights keep the unmodified great-circle geometry', () => {
  const [one] = flightCurves([trips[0]],null,null);
  assert.equal(spreadCurve(one,width,height).points, one.points);
});

test('repeat and reverse flights stay separate across the date line and share both endpoints', () => {
  const routes = flightCurves(trips,null,null);
  assert.equal(routes.length,8);
  const lines = routes.map(pixels);
  for (const points of lines) {
    assert.deepEqual(points[0],lines[0][0]);
    assert.deepEqual(points.at(-1),lines[0].at(-1));
    for (let i=1; i<points.length; i++) {
      assert.ok(Math.abs(points[i][0]-points[i-1][0]) < width/2);
    }
  }
  for (let i=1; i<lines.length; i++) {
    const [x,y] = lines[i][60], [u,v] = lines[i-1][60];
    assert.ok(Math.abs(Math.hypot(x-u,y-v)-6)<1e-6);
  }
});

test('the closest line selects the correct trip and highlighting never changes its position', () => {
  const routes = flightCurves(trips,null,null);
  const paths = routes.map(route=>({route, points:pixels(route)}));
  for (const {route,points} of paths) {
    const id = route.flight.id;
    for (const [x,y] of [points[20],points[60],points[95]]) {
      assert.equal(nearestCurve(paths,x,y,width).flight.id,id);
    }
    const selected = flightCurves([...trips].reverse(),id,null).filter(r=>r.active);
    assert.equal(selected.length,1);
    assert.equal(selected[0].flight.id,id);
    assert.deepEqual(pixels(selected[0]),points);
    assert.equal(selected[0].ids.length,trips.length);
  }
});

test('a draft gets a separate preview and does not become a saved click target', () => {
  const routes = flightCurves([trips[0]],trips[0].id,{from:a,to:b});
  assert.equal(routes.length,2);
  assert.equal(routes[0].active,false);
  assert.equal(routes[1].active,true);
  assert.deepEqual(routes[0].ids,[trips[0].id]);
  assert.notDeepEqual(pixels(routes[0])[60],pixels(routes[1])[60]);
});

test('short routes scale down separation and seam breaks do not intercept clicks', () => {
  const route = flightCurves(trips,null,null)[0];
  assert.ok(spreadCurve(route,100,100).gap < spreadCurve(route,width,height).gap);
  const paths = [{route,points:[[1,100],[1599,100]]}];
  assert.equal(nearestCurve(paths,800,100,width),undefined);
});
