// CSV reader/writer, import merge-by-key with diff, contract IDs, LinkedIn helpers.
import { parseCSV, rowsToObjects, toCSV, guardCell, unguardCell } from '../js/utils/csv.js';
import { planImport, SPECS, exportColumns } from '../js/utils/importers.js';
import { suggestContractId, CONTRACT_ID_RE, statusPatch, filterContracts, validateContract, needsApproval } from '../js/utils/contracts.js';
import { filterPosts, groupByDate, needsAttention, statusWarnings, validatePost } from '../js/utils/linkedin.js';

const T = '2026-03-18';
const lead = (o) => ({ id: 'L' + Math.random().toString(36).slice(2), company: 'Acme', priority: 2, ticket_over_5k: 'Unknown', ...o });

export const tests = [
  {
    name: 'csv: quotes, commas, doubled quotes and line breaks inside a cell, CRLF, BOM',
    run(a) {
      const rows = parseCSV('﻿a,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n1,2,3');
      a.eq(rows, [['a', 'b', 'c'], ['x, y', 'say "hi"', 'line1\nline2'], ['1', '2', '3']]);
    },
  },
  {
    name: 'csv: blank lines skipped, missing trailing cells become empty, no final newline needed',
    run(a) {
      const { headers, records } = rowsToObjects(parseCSV('a,b\n\n1\n2,3', { keepBlank: true }));
      a.eq(headers, ['a', 'b']);
      a.eq(records.map((r) => [r.a, r.b ?? '', r.__row]), [['1', '', 3], ['2', '3', 4]]);
    },
  },
  {
    name: 'csv: export then import gives the same data (commas, quotes, newlines, unicode)',
    run(a) {
      const cols = [{ key: 'company' }, { key: 'notes' }];
      const data = [{ company: 'Müller, "GmbH"', notes: 'a\nb' }, { company: 'Plain', notes: '' }];
      const back = rowsToObjects(parseCSV(toCSV(cols, data))).records;
      a.eq(back.map((r) => [r.company, r.notes]), [['Müller, "GmbH"', 'a\nb'], ['Plain', '']]);
    },
  },
  {
    name: 'csv: spreadsheet formulas are neutralised on export, phones and plain numbers are not touched',
    run(a) {
      a.eq(guardCell('=SUM(A1)'), "'=SUM(A1)");
      a.eq(guardCell('@cmd'), "'@cmd");
      a.eq(guardCell('+cmd|x'), "'+cmd|x");
      a.eq(guardCell('+447700900123'), '+447700900123');
      a.eq(guardCell('-5'), '-5');
      a.eq(guardCell('hello'), 'hello');
      a.eq(unguardCell("'=SUM(A1)"), '=SUM(A1)');
      a.eq(unguardCell("'quoted"), "'quoted");
    },
  },
  {
    name: 'import leads: matches by email (any case) and shows only the fields that change',
    run(a) {
      const ex = [lead({ id: 'x1', email: 'Jo@Example.com', phone: '447700900111', notes: 'old' })];
      const r = planImport('email,notes,priority\njo@example.com,new note,2', 'leads', ex);
      a.eq(r.add.length, 0);
      a.eq(r.update.length, 1);
      a.eq(r.update[0].changes, { notes: ['old', 'new note'] }); // priority 2 == 2: not a change
      a.eq(r.update[0].matchedBy, 'email');
    },
  },
  {
    name: 'import leads: falls back to phone, then company + contact; unknown people are added with defaults',
    run(a) {
      const ex = [lead({ id: 'p1', phone: '447700900222', company: 'PhoneCo' }), lead({ id: 'c1', company: 'Beta', contact: 'Sam' })];
      const csv = 'company,contact,phone\nWhatever,,+44 7700 900222\nbeta,SAM,\nBrand New,Kim,';
      const r = planImport(csv, 'leads', ex);
      a.eq(r.update.map((u) => [u.id, u.matchedBy]), [['p1', 'phone'], ['c1', 'company + contact']]);
      a.eq(r.update[0].changes, { company: ['PhoneCo', 'Whatever'] });
      a.eq(r.add.map((x) => [x.values.company, x.values.priority, x.values.ticket_over_5k]), [['Brand New', 2, 'Unknown']]);
    },
  },
  {
    name: 'import leads: blank cells never erase existing data',
    run(a) {
      const ex = [lead({ id: 'k', email: 'a@b.co', notes: 'keep me', phone: '447700900333' })];
      const r = planImport('email,notes,phone\na@b.co,,', 'leads', ex);
      a.eq(r.update.length, 0);
      a.eq(r.unchanged, 1);
    },
  },
  {
    name: 'import leads: new rows are added, bad cells are reported with the row number, nothing is half-applied',
    run(a) {
      const csv = 'company,email,phone,class,priority,next_action_date\nGood Co,g@co.com,+44 7700 900444,3a,1,2026-04-01\nBad Co,not-an-email,123,zz,9,01/04/2026\n';
      const r = planImport(csv, 'leads', []);
      a.eq(r.add.length, 1);
      a.eq(r.add[0].values.phone, '+447700900444');
      a.eq(r.add[0].values.class, '3a');
      a.eq(r.add[0].values.ticket_over_5k, 'Unknown');
      a.eq(r.errors.length, 1);
      a.eq(r.errors[0].row, 3);
      a.eq(r.errors[0].problems.length, 5);
    },
  },
  {
    name: 'import leads: the same person twice in one file is flagged, not duplicated; unknown columns are ignored and listed',
    run(a) {
      const r = planImport('Company,Email,Favourite colour\nA,x@y.com,red\nB,X@Y.com,blue', 'leads', []);
      a.eq(r.add.length, 1);
      a.eq(r.errors.length, 1);
      a.ok(r.errors[0].problems[0].includes('twice'));
      a.eq(r.ignoredColumns, ['Favourite colour']);
    },
  },
  {
    name: 'import: header names are forgiving (labels, case, spaces) and a file with no known headers says so',
    run(a) {
      const r = planImport('COMPANY,Next Action Date,Job Title\nZed,2026-05-05,CTO', 'leads', []);
      a.eq(r.add[0].values.next_action_date, '2026-05-05');
      a.eq(r.add[0].values.title, 'CTO');
      a.eq(planImport('foo,bar\n1,2', 'leads', []).errors.length, 1);
    },
  },
  {
    name: 'import contracts: merge by contract id; status and price changes shown; bad id rejected',
    run(a) {
      const id = 'LG260105AB12CD3001';
      const ex = [{ id: 'c1', contract_id: id, company: 'Deal', status: 'Sent', unit_price: '100.00', volume: 10 }];
      const r = planImport(`contract id,company,status,price,volume\n${id.toLowerCase()},Deal,Signed,100,10\nLG123,Other,Sent,1,1\nLG260106AB12CD3001,New Co,Promised,50,2`, 'contracts', ex);
      a.eq(r.update.length, 1);
      a.eq(r.update[0].changes, { status: ['Sent', 'Signed'] });
      a.eq(r.errors.length, 1);
      a.eq(r.add.length, 1);
      a.eq(r.add[0].values.status, 'Promised');
    },
  },
  {
    name: 'import linkedin posts: merge by date + time + account; time 9:30 equals 09:30:00; account must be valid',
    run(a) {
      const ex = [{ id: 'p1', post_date: '2026-03-20', post_time: '09:30:00', account: 'Company page', topic: 'Old' }];
      const r = planImport('date,time,account,topic,consent\n2026-03-20,9:30,Company page,New,\n2026-03-21,10:00,Nobody,X,\n2026-03-22,11:00,Aman profile,Fresh,yes', 'linkedin_posts', ex);
      a.eq(r.update.map((u) => u.changes), [{ topic: ['Old', 'New'] }]);
      a.eq(r.errors.length, 1);
      a.eq(r.add[0].values.needs_client_consent, true);
      a.eq(r.add[0].values.status, 'Draft');
    },
  },
  {
    name: 'export columns can be re-imported as-is (every exported header is understood)',
    run(a) {
      for (const k of Object.keys(SPECS)) {
        const csv = exportColumns(k).map((c) => c.key).join(',') + '\n';
        a.eq(planImport(csv, k, []).ignoredColumns, []);
      }
    },
  },
  {
    name: 'contract id: right shape, counter continues per day, never repeats an existing id',
    run(a) {
      let n = 0; const rand = () => ((n++ * 7) % 32) / 32;
      const first = suggestContractId(T, [], rand);
      a.ok(CONTRACT_ID_RE.test(first), first);
      a.eq(first.slice(0, 8), 'LG260318');
      a.eq(first.slice(-3), '001');
      const second = suggestContractId(T, [first], rand);
      a.eq(second.slice(-3), '002');
      a.ok(CONTRACT_ID_RE.test(second));
      a.eq(suggestContractId('2026-03-19', [first, second], rand).slice(-3), '001');
    },
  },
  {
    name: 'contract status: Sent fills today’s date only when empty',
    run(a) {
      a.eq(statusPatch({ sent_date: null }, 'Sent', T), { status: 'Sent', sent_date: T });
      a.eq(statusPatch({ sent_date: '2026-03-01' }, 'Sent', T), { status: 'Sent' });
      a.eq(statusPatch({ sent_date: null }, 'Lost', T), { status: 'Lost' });
    },
  },
  {
    name: 'contracts list: chips and search',
    run(a) {
      const cs = [
        { id: 1, company: 'Alpha', contract_id: 'LG260101AAAAAAA001', status: 'Promised', approved_to_send: false, created_at: '2026-03-01' },
        { id: 2, company: 'Beta', contract_id: 'LG260102BBBBBBB001', status: 'Sent', sent_date: '2026-03-01', created_at: '2026-03-02' },
        { id: 3, company: 'Gamma', contract_id: 'LG260103CCCCCCC001', status: 'Signed', created_at: '2026-03-03' },
      ];
      a.eq(filterContracts(cs, { filter: 'open' }, T).map((c) => c.id), [2, 1]);
      a.eq(filterContracts(cs, { filter: 'approval' }, T).map((c) => c.id), [1]);
      a.eq(filterContracts(cs, { filter: 'stuck' }, T).map((c) => c.id), [2]);
      a.eq(filterContracts(cs, { filter: 'all', q: 'gam' }, T).map((c) => c.id), [3]);
      a.ok(needsApproval(cs[0]) && !needsApproval(cs[1]));
    },
  },
  {
    name: 'contract form validation',
    run(a) {
      a.eq(Object.keys(validateContract({ contract_id: 'bad', company: '', unit_price: -1, volume: 1.5 })).sort(), ['company', 'contract_id', 'unit_price', 'volume']);
      a.eq(validateContract({ contract_id: 'LG260105AB12CD3001', company: 'X', unit_price: '12.5', volume: '10' }), {});
    },
  },
  {
    name: 'linkedin: filters, grouping by day, needs-attention rule',
    run(a) {
      const P = (id, d, t, status, consent = false) => ({ id, post_date: d, post_time: t, status, needs_client_consent: consent, account: 'Company page' });
      const ps = [P(1, '2026-03-19', '10:00:00', 'Draft'), P(2, '2026-03-19', '09:00:00', 'Hold for verification'), P(3, '2026-03-17', '09:00:00', 'Posted'),
        P(4, '2026-03-30', '09:00:00', 'Ready', true), P(5, '2026-03-10', '09:00:00', 'Draft')];
      a.eq(filterPosts(ps, { filter: 'upcoming' }, T).map((p) => p.id), [2, 1, 4]);
      a.eq(filterPosts(ps, { filter: 'attention' }, T).map((p) => p.id), [2, 4]);
      a.eq(filterPosts(ps, { filter: 'week' }, T).map((p) => p.id), [2, 1]);
      a.eq(filterPosts(ps, { filter: 'posted' }, T).map((p) => p.id), [3]);
      a.eq(groupByDate(filterPosts(ps, { filter: 'upcoming' }, T)).map((g) => [g.date, g.posts.length]), [['2026-03-19', 2], ['2026-03-30', 1]]);
      a.ok(needsAttention(ps[1]) && needsAttention(ps[3]) && !needsAttention(ps[0]));
    },
  },
  {
    name: 'linkedin: warnings when marking Ready/Posted; form validation',
    run(a) {
      a.eq(statusWarnings({ needs_client_consent: true, caption: '' }, 'Ready').length, 2);
      a.eq(statusWarnings({ caption: 'x' }, 'Posted'), ['No published link saved yet.']);
      a.eq(statusWarnings({ caption: 'x' }, 'Hold for verification'), []);
      a.eq(Object.keys(validatePost({ post_date: '', post_time: '', account: 'x', asset_url: 'ftp://a' })).sort(), ['account', 'asset_url', 'post_date', 'post_time']);
      a.eq(validatePost({ post_date: '2026-03-20', post_time: '09:30', account: 'Company page' }), {});
    },
  },
];
