import {test} from 'node:test';
import assert from 'node:assert/strict';
import d3 from '../static/vendor/d3.min.js';
import {flightCurves, majorAirports, nearestCurve} from '../static/map.js';
globalThis.d3 = d3;

const a = {id:1, lon:-122.38, lat:37.62};
const b = {id:2, lon:139.78, lat:35.55};
const c = {id:3, lon:-73.78, lat:40.64};
const trips = Array.from({length:8}, (_,i) => ({
  id:i+1, from:i%2 ? a : b, to:i%2 ? b : a
}));

test('background markers prioritize hubs and include only large scheduled airports', () => {
  const airports = [
    {code:'ALB',rank:4}, {code:'ACK',rank:3}, {code:'FRG',rank:2},
    {code:'JFK',rank:4}, {code:'AAA',rank:1}, {code:'LHR',rank:0}
  ];
  assert.deepEqual(majorAirports(airports).map(a=>a.code), ['JFK','ALB']);
  assert.equal(airports.length,6);
});

test('repeat and return flights share one unmodified great-circle arc', () => {
  const [single] = flightCurves([trips[0]],null,null);
  const routes = flightCurves(trips,null,null);
  assert.equal(routes.length,1);
  assert.deepEqual(routes[0].trips,trips);
  assert.deepEqual(routes[0].points,single.points);
  const {points} = single;
  for (let i=1; i<points.length; i++) {
    assert.ok(Math.abs(points[i][0]-points[i-1][0]) < .5);
  }
});

test('selecting any leg highlights only its shared route', () => {
  const other = {id:9,from:a,to:c};
  for (const trip of trips) {
    const routes = flightCurves([...trips,other],trip.id,null);
    assert.equal(routes.length,2);
    assert.equal(routes[0].active,false);
    assert.deepEqual(routes[0].trips,[other]);
    assert.equal(routes[1].active,true);
    assert.deepEqual(routes[1].trips,trips);
  }
});

test('filtered routes contain only the visible flights', () => {
  const outbound = trips.filter(f => f.from.id === a.id);
  const routes = flightCurves(outbound,null,null);
  assert.equal(routes.length,1);
  assert.deepEqual(routes[0].trips,outbound);
});

test('draft previews reuse existing arcs without adding to the saved count', () => {
  const routes = flightCurves(trips,null,{from:a,to:b});
  assert.equal(routes.length,1);
  assert.equal(routes[0].active,true);
  assert.deepEqual(routes[0].trips,trips);
  const [draft] = flightCurves([],null,{from:a,to:c});
  assert.equal(nearestCurve([{route:draft,points:[[10,50],[30,50]]}],20,50,1600),undefined);
});

test('clicking the shared arc finds all flights and skips the map seam', () => {
  const [route] = flightCurves(trips,null,null);
  const points = route.points.map(([x,y])=>[x*1600,y*2050]);
  const [x,y] = points[60];
  assert.deepEqual(nearestCurve([{points,route}],x,y,1600).trips,trips);
  const paths = [{route,points:[[1,100],[1599,100]]}];
  assert.equal(nearestCurve(paths,800,100,1600),undefined);
});
