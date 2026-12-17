// Importer upgrade: phones, ICP wording, email-first matching, last touch, contracts without ids, new-lead options.
// Uses only fake data.
import { planImport, normalizePhone } from '../js/utils/importers.js';
import { CONTRACT_ID_RE } from '../js/utils/contracts.js';

const T = '2026-03-18';
const plan = (csv, spec, ex = [], opts = {}) => planImport(csv, spec, ex, { today: T, ...opts });

export const tests = [
  {
    name: 'phone: "(0)" is dropped, separators removed, 00 becomes +',
    run(a) {
      a.eq(normalizePhone('+44 (0)7700 900123'), '+447700900123');
      a.eq(normalizePhone('0044 20 7946 0000'), '+442079460000');
      a.eq(normalizePhone('+1 (202) 555-0100'), '+12025550100');
    },
  },
  {
    name: 'phone: a missing country code is completed from the row\'s country, only when the shape is unambiguous',
    run(a) {
      a.eq(normalizePhone('07700 900123', 'United Kingdom'), '+447700900123');
      a.eq(normalizePhone('7700900123', 'United Kingdom'), '+447700900123');
      a.eq(normalizePhone('447700900123', 'United Kingdom'), '+447700900123');
      a.eq(normalizePhone('(202) 555-0100', 'United States'), '+12025550100');
      a.eq(normalizePhone('9876543210', 'India'), '+919876543210');
      a.eq(normalizePhone('0501234567', 'United Arab Emirates'), '+971501234567');
      a.eq(normalizePhone('91234567', 'Singapore'), '+6591234567');
      a.eq(normalizePhone('1234567', 'United Kingdom'), '1234567'); // odd length: left alone
      a.eq(normalizePhone('7700900123'), '7700900123');            // no country: left alone
    },
  },
  {
    name: 'phone: two numbers in one cell keep the first and note the rest (new leads only)',
    run(a) {
      const csv = 'company,email,phone,country\nAcme,a@x.com,07700 900123; 020 7946 0000,United Kingdom\nBeta,b@x.com,+12025550100 / +12025550101,United States';
      const r = plan(csv, 'leads');
      a.eq(r.errors.length, 0);
      a.eq(r.add[0].values.phone, '+447700900123');
      a.eq(r.add[0].values.notes, 'Other phone: 020 7946 0000');
      a.eq(r.add[1].values.phone, '+12025550100');
      a.eq(r.extraPhones, 2);
      // an existing lead is not given a note
      const u = plan(csv, 'leads', [{ id: 'l1', email: 'a@x.com', company: 'Acme', phone: '+441111111111', notes: 'keep me' }]);
      a.ok(!('notes' in u.update[0].changes));
    },
  },
  {
    name: 'phone: if the first is unusable but the second is fine, the second is used; if none work, the row is rejected',
    run(a) {
      const r = plan('company,email,phone\nA,a@x.com,12; +12025550100\nB,b@x.com,12; 34', 'leads');
      a.eq(r.add[0].values.phone, '+12025550100');
      a.eq(r.add[0].values.notes, 'Other phone: 12');
      a.eq(r.errors.length, 1);
    },
  },
  {
    name: 'ICP: "A - Good fit", "B - Possible" and "Exclude" are understood; the sheet\'s long header is recognised',
    run(a) {
      const r = plan('Company,Email,ICP fit (A/B/Exclude)\nA1,a@x.com,A - Good fit\nB1,b@x.com,B - Possible\nC1,c@x.com,Exclude\nD1,d@x.com,exclude\nE1,e@x.com,a', 'leads');
      a.eq(r.add.map((x) => x.values.icp_fit), ['A', 'B', 'Exclude', 'Exclude', 'A']);
      a.eq(r.ignoredColumns, []);
      const bad = plan('company,email,icp\nX,x@x.com,Maybe\nY,y@y.com,Another', 'leads');
      a.eq(bad.errors.length, 2); // "Another" must not be read as A
    },
  },
  {
    name: 'matching: a row with an email is matched by email only, so colleagues sharing a switchboard stay separate people',
    run(a) {
      const csv = 'company,contact,email,phone\nAcme,Ann,ann@acme.com,+442079460000\nAcme,Bob,bob@acme.com,+442079460000';
      const r = plan(csv, 'leads');
      a.eq(r.errors.length, 0);
      a.eq(r.add.length, 2);
      // against an existing colleague on the same number: still a new person
      const r2 = plan(csv, 'leads', [{ id: 'l1', email: 'ann@acme.com', company: 'Acme', contact: 'Ann', phone: '+442079460000' }]);
      a.eq(r2.add.length, 1);
      a.eq(r2.unchanged, 1);
    },
  },
  {
    name: 'matching: the same email twice in the file is still flagged; rows without an email fall back to phone, then company + contact',
    run(a) {
      const r = plan('company,email,phone\nA,x@x.com,\nA2,X@x.com,', 'leads');
      a.eq(r.add.length, 1);
      a.eq(r.errors.length, 1);
      const ex = [{ id: 'l1', email: 'e@x.com', phone: '+12025550100', company: 'Eco', contact: 'Eve' }];
      const byPhone = plan('company,phone,notes\nEco Ltd,+1 202 555 0100,hello', 'leads', ex);
      a.eq(byPhone.update[0].matchedBy, 'phone');
      const byName = plan('company,contact,notes\nEco,Eve,hi', 'leads', ex);
      a.eq(byName.update[0].matchedBy, 'company + contact');
      const twice = plan('company,phone\nA,+12025550100\nB,+1 202 555 0100', 'leads');
      a.eq(twice.errors.length, 1);
    },
  },
  {
    name: 'last touch: dates and timestamps are read; same day is "unchanged"; it never moves backwards',
    run(a) {
      const ex = [{ id: 'l1', email: 'a@x.com', company: 'A', last_touch: '2026-03-10T09:30:00+00:00' }, { id: 'l2', email: 'b@x.com', company: 'B', last_touch: '2026-03-10T09:30:00+00:00' }, { id: 'l3', email: 'c@x.com', company: 'C', last_touch: null }];
      const r = plan('email,last touch\na@x.com,2026-03-10\nb@x.com,2026-03-01\nc@x.com,2026-03-02\nnew@x.com,2026-02-02', 'leads', ex);
      a.eq(r.unchanged, 2);                       // same day, and older: both left alone
      a.eq(r.update.length, 1);
      a.eq(r.update[0].changes.last_touch[1], '2026-03-02T00:00:00.000Z');
      a.eq(r.add[0].values.last_touch, '2026-02-02T00:00:00.000Z');
      a.eq(plan('email,last touch\nx@x.com,yesterday', 'leads').errors.length, 1);
    },
  },
  {
    name: 'contracts: "A. ..." means Sent, "B. ..." means Promised; the app\'s own words still work',
    run(a) {
      const csv = 'Status,Company\n"A. Agreement confirmed sent, unsigned","One, Ltd"\n"B. Contract promised or discussed, send not confirmed",Two\nSigned,Three\nMaybe,Four';
      const r = plan(csv, 'contracts');
      a.eq(r.add.map((x) => x.values.status), ['Sent', 'Promised', 'Signed']);
      a.eq(r.errors.length, 1);
    },
  },
  {
    name: 'contracts: ids are generated for new rows (valid, unique, never clashing with existing ones)',
    run(a) {
      const ex = [{ id: 'c0', contract_id: 'LG260318AAAAAAA001', company: 'Old' }];
      const r = plan('Company,Status\nOne,Sent\nTwo,Sent\nThree,Promised', 'contracts', ex);
      const ids = r.add.map((x) => x.values.contract_id);
      a.eq(ids.length, 3);
      a.ok(ids.every((id) => CONTRACT_ID_RE.test(id)), ids.join());
      a.eq(new Set([...ids, 'LG260318AAAAAAA001']).size, 4);
      a.ok(ids.every((id) => id.slice(2, 8) === '260318'));
    },
  },
  {
    name: 'contracts: re-importing the same list does not duplicate (matched by company); a new contract needs a company',
    run(a) {
      const ex = [{ id: 'c1', contract_id: 'LG260310AAAAAAA001', company: 'One Ltd', status: 'Promised' }];
      const r = plan('Company,Status,Check / note\none ltd,Sent,chased Monday\nNew Co,Sent,', 'contracts', ex);
      a.eq(r.update.length, 1);
      a.eq(r.update[0].matchedBy, 'company');
      a.eq(r.update[0].changes.status, ['Promised', 'Sent']);
      a.eq(r.update[0].changes.notes, [null, 'chased Monday']);
      a.eq(r.add.length, 1);
      a.eq(plan('Status\nSent', 'contracts').errors.length, 1);
      const noStatus = plan('Company,Status\nLive Client,\nReal Deal,Sent', 'contracts');
      a.eq(noStatus.add.length, 1);
      a.eq(noStatus.errors.length, 1); // a blank status is not silently "Promised"
    },
  },
  {
    name: 'new-lead options: workable classes get a due date, others do not; priority can follow ICP; the file always wins',
    run(a) {
      const csv = 'company,email,class,icp,priority,next date\nA,a@x.com,3a Positive,A - Good fit,,\nB,b@x.com,9b Bounced,B - Possible,,\nC,c@x.com,,Exclude,,\nD,d@x.com,4 Booked,A,3,2026-04-01\nE,e@x.com,5b Cold,B,,';
      const off = plan(csv, 'leads');
      a.ok(off.add.every((x) => !x.values.next_action_date || x.values.next_action_date === '2026-04-01'));
      a.eq(off.scheduled, 0);
      const on = plan(csv, 'leads', [], { newLeadDue: 'today', priorityFromIcp: true });
      const by = Object.fromEntries(on.add.map((x) => [x.values.company, x.values]));
      a.eq(by.A.next_action_date, T);      // 3a: workable
      a.eq(by.B.next_action_date, undefined); // 9b: never called
      a.eq(by.C.next_action_date, T);      // no class yet
      a.eq(by.D.next_action_date, '2026-04-01'); // the file's date is kept
      a.eq(by.E.next_action_date, undefined);    // 5b: held but lost
      a.eq(on.scheduled, 2);
      a.eq([by.A.priority, by.B.priority, by.C.priority, by.D.priority], [1, 2, 3, 3]);
    },
  },
];

// ---- batching (appended) ----
import { insertInChunks } from '../js/utils/batch.js';

export const batchTests = [
  {
    name: 'batch: rows go in chunks of the given size, in order, with progress',
    async run(a) {
      const calls = [];
      const items = Array.from({ length: 5 }, (_, i) => ({ row: i + 2, label: `L${i}`, values: { n: i } }));
      const progress = [];
      const r = await insertInChunks(items, { size: 2, insertMany: async (rows) => { calls.push(rows.length); return rows.map((x) => ({ ...x, id: x.n })); }, insertOne: async () => { throw new Error('should not run'); }, onProgress: (n) => progress.push(n) });
      a.eq(calls, [2, 2, 1]);
      a.eq(r.saved.map((x) => x.n), [0, 1, 2, 3, 4]);
      a.eq(r.failed, []);
      a.eq(progress, [2, 4, 5]);
    },
  },
  {
    name: 'batch: a refused chunk is retried row by row; good rows are saved and bad ones named',
    async run(a) {
      const items = [0, 1, 2, 3, 4, 5].map((i) => ({ row: i + 2, label: `L${i}`, values: { n: i } }));
      const r = await insertInChunks(items, {
        size: 3,
        insertMany: async (rows) => { if (rows.some((x) => x.n === 4)) throw new Error('batch refused'); return rows.map((x) => ({ ...x, id: x.n })); },
        insertOne: async (x) => { if (x.n === 4) throw new Error('duplicate key'); return { ...x, id: x.n }; },
      });
      a.eq(r.saved.map((x) => x.n), [0, 1, 2, 3, 5]);
      a.eq(r.failed, [{ row: 6, label: 'L4', message: 'duplicate key' }]);
    },
  },
  {
    name: 'batch: nothing to save is fine',
    async run(a) {
      const r = await insertInChunks([], { insertMany: async () => { throw new Error('no'); }, insertOne: async () => { throw new Error('no'); } });
      a.eq(r, { saved: [], failed: [] });
    },
  },
];

// ---- Excel reading (appended) ----
import { openWorkbook, sheetToCsv, cellText } from '../js/utils/xlsx-read.js';
import { loadXlsx } from '../js/utils/xlsx-read.js';

export const xlsxTests = [
  {
    name: 'excel: sheets are listed with row counts; one sheet becomes CSV with dates as 2026-03-18, phones and quotes intact',
    async run(a) {
      const X = await loadXlsx();
      const wb = X.utils.book_new();
      const grid = [
        ['Company', 'Email', 'Phone', 'Last touch', 'Note'],
        ['Acme, Ltd', 'a@x.com', '+44 (0)7700 900123; 020 7946 0000', new Date(2026, 2, 18), 'said "call back"'],
        ['', '', '', '', ''],
        ['Beta', 'b@x.com', 447700900124, new Date(2026, 2, 19, 9, 30), 'line1\nline2'],
      ];
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(grid, { cellDates: true }), 'Leads');
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([['Only header']]), 'Empty');
      const bytes = X.write(wb, { type: 'array', bookType: 'xlsx', cellDates: true });
      const w = await openWorkbook(bytes);
      a.eq(w.sheets, [{ name: 'Leads', rows: 3 }, { name: 'Empty', rows: 1 }]); // blank lines are not counted
      const csv = sheetToCsv(w, 'Leads');
      const r = planImport(csv, 'leads', [], { today: '2026-03-20' });
      a.eq(r.errors.length, 0, JSON.stringify(r.errors));
      a.eq(r.add.length, 2);
      a.eq(r.add[0].values.company, 'Acme, Ltd');
      a.eq(r.add[0].values.phone, '+447700900123');
      a.eq(r.add[0].values.notes, 'said "call back"\nOther phone: 020 7946 0000');
      a.eq(r.add[0].values.last_touch, '2026-03-18T00:00:00.000Z');
      a.eq(r.add[1].values.phone, '447700900124');
      a.eq(sheetToCsv(w, 'Empty').split('\n').length >= 1, true);
    },
  },
  {
    name: 'excel: cell text for dates, whole numbers, decimals and blanks',
    run(a) {
      a.eq(cellText(new Date(2026, 0, 5)), '2026-01-05');
      a.eq(cellText(new Date(2026, 0, 5, 14, 5)), '2026-01-05T14:05:00');
      a.eq(cellText(44), '44');
      a.eq(cellText(1.5), '1.5');
      a.eq(cellText(null), '');
      a.eq(cellText(true), 'true');
    },
  },
];
