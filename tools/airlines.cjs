// Usage: node tools/airlines.cjs path/to/extracted/airlines-logo
// Source: https://github.com/spydogenesis/airlines-logo/tree/8c5f1ae3d25538bd1b649a7ad85b902528c612b6
const fs = require('node:fs');
const path = require('node:path');

const source = process.argv[2];
const airlines = JSON.parse(fs.readFileSync(path.join(source, 'airlines.json'), 'utf8'));
const directory = path.join(source, 'airlines-logo', '200x200_v2');
const placeholder = fs.readFileSync(path.join(directory, '1A.png'));
const byCode = Object.create(null);
const icao = Object.create(null);
for (const {iata_code: code, icao_code: alias, name} of airlines) {
  if (!/^[A-Z0-9]{2}$/.test(code)) continue;
  const file = path.join(directory, code + '.png');
  if (!fs.existsSync(file)) continue;
  const image = fs.readFileSync(file);
  if (image.equals(placeholder)) continue;
  byCode[code] = {name, png:image.toString('base64')};
  if (/^[A-Z]{3}$/.test(alias)) icao[alias] = code;
}

// Passenger airline corrections for this snapshot.
delete icao.FTT;
icao.FFT = 'F9';
icao.DLH = 'LH';
byCode.LH.name = 'Lufthansa';

const entries = Object.entries(byCode).map(([code,a]) => JSON.stringify(code)+':'+JSON.stringify(a));
fs.writeFileSync('static/vendor/airlines.json',
  '{"icao":'+JSON.stringify(icao)+',\n"airlines":{\n'+entries.join(',\n')+'\n}}\n');
console.log(entries.length+' airline logos');
