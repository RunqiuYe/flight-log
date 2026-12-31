// Optional maintenance step. Pass the OurAirports airports.csv file to regenerate the local index.
const fs = require('node:fs');
const {csvParse} = require('../static/vendor/d3.min.js');
const airports = [];
for (const r of csvParse(fs.readFileSync(process.argv[2], 'utf8'))) {
  const closed = r.type === 'closed' || r.type === 'closed_airport';
  // Closed fields often have only former codes in keywords. Keep their stable
  // identifier instead of guessing which code in that text is valid.
  const code = r.iata_code || r.icao_code || (closed && r.keywords && r.ident);
  if (!code) continue;
  airports.push({
    id: +r.id, code, icao: r.icao_code, name: r.name, city: r.municipality,
    country: r.iso_country, lon: +r.longitude_deg, lat: +r.latitude_deg,
    rank: closed ? 0 : r.scheduled_service === 'yes' ? (r.type === 'large_airport' ? 4 : 3) : r.iata_code ? 2 : 1,
    aliases: r.keywords
  });
}
airports.sort((a, b) => b.rank - a.rank || a.code.localeCompare(b.code));
fs.writeFileSync('static/geo/airports.json', JSON.stringify(airports));
console.log(airports.length, 'airports');
