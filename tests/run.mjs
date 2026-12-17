// Run all tests in Node:  node tests/run.mjs   (or: npm test)
// The same tests run in a browser at /tests/ when you start the local server.
import { tests as queueTests } from './queue.test.js';
import { tests as filterTests } from './leadfilter.test.js';
import { tests as founderTests } from './founder.test.js';
import { tests as csvTests } from './csv.test.js';
import { tests as digestTests } from './digest.test.js';
import { tests as demoTests } from './demo.test.js';
import { tests as import2Tests, batchTests, xlsxTests } from './import2.test.js';

const all = [...queueTests, ...filterTests, ...founderTests, ...csvTests, ...digestTests, ...demoTests, ...import2Tests, ...batchTests, ...xlsxTests];

const fmt = (v) => JSON.stringify(v);
const assert = {
  ok(v, msg) { if (!v) throw new Error(msg || 'expected truthy'); },
  eq(actual, expected) {
    if (fmt(actual) !== fmt(expected)) throw new Error(`expected ${fmt(expected)}, got ${fmt(actual)}`);
  },
  near(actual, expected, eps = 1e-9) {
    if (Math.abs(actual - expected) > eps) throw new Error(`expected ~${expected}, got ${actual}`);
  },
};

let failed = 0;
for (const t of all) {
  try { await t.run(assert); console.log('PASS', t.name); }
  catch (e) { failed++; console.log('FAIL', t.name, '\n     ', e.message); }
}
console.log(`\n${all.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
