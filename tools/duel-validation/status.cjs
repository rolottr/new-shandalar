const fs = require('node:fs'),
  catalog = require('../../.validation/catalog.json'),
  ids = new Set();
for (let f of fs.readdirSync(__dirname).filter((x) => x.endsWith('.cases.cjs')))
  require('./' + f)({
    ...require('./helpers.cjs')({}),
    lands: (n) => Array(n).fill('Island'),
    add: (list) =>
      list.forEach((id) => {
        if (ids.has(id)) throw Error('duplicate ' + id);
        ids.add(id);
      }),
  });
const ledger = JSON.parse(
  fs.readFileSync(
    '.validation/' + (process.env.RUN || 'initial') + '/ledger.json',
  ),
);
console.log(
  ids.size,
  'scenarios',
  Object.entries(Object.groupBy(ledger, (c) => c.status)).map(([k, v]) => [
    k,
    v.length,
  ]),
);
for (let e of ledger.filter((c) => ['blocked', 'review'].includes(c.status)))
  console.log(
    e.id,
    e.name,
    e.history.at(-1).error?.slice(0, 100) ||
      e.history.at(-1).checks.filter((c) => !c.ok),
  );
if (process.argv.includes('--missing'))
  console.log(
    catalog
      .filter((c) => !ids.has(c.id))
      .map((c) => c.id + ' ' + c.name)
      .join(', '),
  );
