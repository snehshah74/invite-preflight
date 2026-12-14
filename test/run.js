'use strict';
const assert = require('assert'); const D = require('../lib/domain'); const S = require('../lib/sample');
let n = 0; const t = (name, f) => { f(); n++; console.log('ok  ' + name); };
const CTX = D.prepare({}).ctx, OUT = D.base(CTX), M = OUT.metrics, RULES = D.build(CTX, D.NONE, 'rules');
const C = id => CTX.contacts.find(c => c.id === id), byName = n => CTX.contacts.filter(c => c.name === n);
const H = (r, id) => r.households.find(h => h.id === id);
const v = sub => D.validate(sub, CTX);

t('the sample reads cleanly: 117 contacts, 55 households, 49 portfolio households, 5 advisors, 12 note lines', () => { assert.equal(CTX.contacts.length, 117); assert.equal(CTX.households.length, 55); assert.equal(CTX.portfolios.length, 49); assert.equal(CTX.advisors.length, 5); assert.equal(CTX.lines.length, 12); assert.deepEqual(CTX.problems, []); assert(CTX.isSample); });
t('contact checks: missing, invalid, shared and CPA emails are caught', () => {
  const has = i => CTX.contacts.filter(c => c.issues.includes(i)).map(c => c.name).sort();
  assert.equal(has('no_email').filter(x => !byName(x)[0].issues.includes('minor')).length, 4); assert.deepEqual(has('bad_email'), ['Dahlia Vance', 'Neil Garrity']);
  assert.deepEqual(has('shared_email_household'), ['Ada Okafor', 'Greta Fischer', 'Katherine Moreau', 'Leila Haddad'], 'the head keeps the address, the spouse needs their own');
  assert.deepEqual(has('shared_email_other'), ['Anders Halvorsen', 'Rafael Quintero', 'Reid Carrow'], 'a CPA address on three households blocks all three'); });
t('duplicates: nicknames in one household count as the same person, and the record with an email is kept', () => { const d = CTX.contacts.filter(c => c.issues.includes('duplicate')); assert.deepEqual(d.map(c => c.name).sort(), ['Dan Sullivan', 'Kate Moreau']); assert.equal(C(d.find(c => c.first === 'Dan').dupOf).first, 'Daniel'); });
t('not invited: prospects, former clients, the deceased and children under 18', () => { assert.equal(M.excluded, 21); assert(byName('Frank Castellano')[0].issues.includes('not_client')); assert(byName('Nate Ashby')[0].issues.includes('not_client')); const kids = CTX.contacts.filter(c => c.issues.includes('minor')); assert.equal(kids.length, 10); assert(kids.every(k => k.birthYear >= 2009)); assert.equal(kids.filter(k => k.email).length, 5); });
t('portfolio matching by name: unique names link, look-alikes and odd names do not', () => {
  const hh = id => CTX.households.find(h => h.id === id);
  assert.equal(hh('The Okafor Family').codeMatch, 'HH-1001'); assert.equal(hh('Brennan & Sons 401(k)').codeMatch, 'HH-1042'); assert.equal(hh('Sullivan, Daniel & Claire').codeMatch, 'HH-1003', 'a prospect named Daniel does not steal it');
  ['Patel, Raj & Meera', 'Patel, Vikram', 'Nguyen, Anh', 'Nguyen, Bao & Linh', 'Lindqvist Household', 'Ferreira Household'].forEach(id => assert.equal(hh(id).codeMatch, '', id));
  assert.equal(hh('Patel, Vikram').candidates.length, 2); assert.equal(hh('Lindqvist Household').candidates.length, 0); });
t('the simple approach: inviting every contact with an email sends 107 invites, 59 with a problem', () => {
  const k = Object.fromEntries(OUT.naive.kinds.map(x => [x.id, x.n])); assert.equal(OUT.naive.invites, 107); assert.equal(OUT.naive.withProblem, 59);
  assert.deepEqual(k, { not_client: 8, minor: 5, duplicate: 2, shared: 7, bad_email: 2, advisor: 24, no_portfolio: 10, held: 5 }); });
t('code checks alone: 51 of 96 clients ready, 18 households waiting on a decision', () => { const m = RULES.metrics; assert.equal(m.clients, 96); assert.equal(m.ready, 51); assert.equal(m.decisionHouseholds, 18); assert.equal(m.wave1, 51); assert.equal(m.wave2, 0); assert.equal(RULES.decisions.length, 0); });
t('with the notes: 74 ready ($72.51M of $85.15M), 37 in wave 1, 4 held, 5 waiting on a decision', () => {
  assert.deepEqual(OUT.rejected, []); assert.equal(M.ready, 74); assert.equal(D.money(M.aumReady), '$72.51M'); assert.equal(D.money(M.aum), '$85.15M');
  assert.equal(M.wave1, 37); assert.equal(M.wave2, 37); assert.equal(M.held, 4); assert.equal(M.review, 5); assert.equal(M.blocked, 13); assert.equal(M.linkedByNotes, 3); assert.equal(OUT.decisions.length, 8); });
t('decisions land where the notes say', () => {
  assert.equal(H(OUT, 'Pruitt Household').advisor, 'Marcus Hale'); assert.equal(H(OUT, 'The Nakamura Family').advisor, 'Marcus Hale'); assert.equal(H(OUT, 'Ostrowski Household').advisor, 'Tom Becker');
  assert.equal(H(OUT, 'Patel, Raj & Meera').portfolio, 'HH-1043'); assert.equal(H(OUT, 'Lindqvist Household').portfolio, 'HH-1047'); assert.equal(H(OUT, 'Castellano Household').status, 'held');
  assert(OUT.contacts.filter(c => c.household === 'Brennan & Sons 401(k)').every(c => c.status === 'held'));
  assert(OUT.desktops.find(d => d.advisor === 'Dana Whitfield').households === 0); });
t('waves: wave 1 is the pilot advisors\' ready clients, and nobody unready gets a wave', () => { const w1 = OUT.contacts.filter(c => c.wave === 1); assert(w1.every(c => ['Priya Raman', 'Tom Becker'].includes(c.advisor))); assert(OUT.contacts.filter(c => c.status !== 'ready').every(c => !c.wave)); });
t('advisor source: without a rule a disagreement waits; with "crm" the CRM wins', () => {
  assert(H(RULES, 'The Nakamura Family').issues.includes('advisor_mismatch')); assert(H(RULES, 'Ostrowski Household').issues.includes('advisor_unknown')); assert.equal(H(RULES, 'Ostrowski Household').suggest, 'Tom Becker');
  const r = D.build(CTX, { advisor_source: { source: 'crm', line: 4 } }, 'agent'); assert.equal(H(r, 'The Nakamura Family').advisor, 'Lena Ortiz'); assert(H(r, 'Ostrowski Household').issues.includes('advisor_unknown'), 'a typo in the CRM is not on the roster'); });
t('validate: every decision needs a note line that names what it is about', () => {
  const x = v({ holds: [{ household: 'The Okafor Family', line: 5 }, { household: 'Castellano Household' }, { household: 'Smith Household', line: 5 }], pilot_advisors: [{ advisor: 'Lena Ortiz', line: 2 }, { advisor: 'Jane Doe', line: 2 }] });
  assert.equal(x.d.holds.length, 0); assert.equal(x.d.pilot.length, 0); assert.equal(x.rejected.length, 5);
  assert(x.rejected.some(r => /does not name that household/.test(r))); assert(x.rejected.some(r => /cites no note line/.test(r))); assert(x.rejected.some(r => /no household by that name/.test(r))); assert(x.rejected.some(r => /does not name Lena Ortiz/.test(r))); });
t('validate: reassignments go only to active advisors the line names', () => {
  const x = v({ reassign: [{ from_advisor: 'Dana Whitfield', to_advisor: 'Lena Ortiz', line: 3 }, { from_advisor: 'Tom Becker', to_advisor: 'Dana Whitfield', line: 3 }, { household: 'Pruitt Household', to_advisor: 'Marcus Hale', line: 3 }] });
  assert.equal(x.d.reassign.length, 0); assert(x.rejected.some(r => /does not name Lena Ortiz/.test(r))); assert(x.rejected.some(r => /is leaving/.test(r))); assert(x.rejected.some(r => /does not name the Pruitt household/.test(r))); });
t('validate: a look-alike link needs a line that picks it, and the CRM advisor must agree', () => {
  const x = v({ resolutions: [{ household: 'Nguyen, Anh', portfolio_id: 'HH-1045', line: 6 }, { household: 'Patel, Raj & Meera', portfolio_id: 'HH-1044', line: 6 }, { household: 'Patel, Vikram', portfolio_id: 'HH-1044', line: 6 }, { household: 'The Okafor Family', portfolio_id: 'HH-1002', line: 1 }, { household: 'Ferreira Household', portfolio_id: 'HH-1047', line: 7 }, { household: 'Lindqvist Household', portfolio_id: 'HH-1044', line: 7 }] });
  assert.deepEqual(x.d.resolutions.map(r => r.household), ['Patel, Vikram']);
  assert(x.rejected.some(r => /Nguyen.*does not name the Nguyen household/.test(r))); assert(x.rejected.some(r => /Raj.*look-alikes/.test(r))); assert(x.rejected.some(r => /Okafor.*already linked it/.test(r))); assert(x.rejected.some(r => /Ferreira.*does not name the Ferreira/.test(r))); assert(x.rejected.some(r => /Lindqvist.*already linked to another|Lindqvist.*does not share/.test(r))); });
t('validate: a portfolio household can only be linked once', () => { const x = v({ resolutions: [{ household: 'Patel, Raj & Meera', portfolio_id: 'HH-1043', line: 6 }, { household: 'Patel, Vikram', portfolio_id: 'HH-1043', line: 6 }] }); assert.equal(x.d.resolutions.length, 1); assert(x.rejected.some(r => /already linked/.test(r))); });
t('the summary, email opening and questions cannot carry numbers that are not in the data', () => {
  const r = D.build(CTX, Object.assign({}, S.READING, { summary: 'This saves the firm $2.4M and 30 days.', email_intro: 'We found 74 ready clients.', questions: [{ question: 'Is the 401(k) worth $9M?' }, { question: 'Can ops fix these by Jan 4?' }] }), 'agent');
  assert.equal(r.summary, ''); assert.equal(r.emailIntro, 'We found 74 ready clients.'); assert.deepEqual(r.questions.map(q => q.question), ['Can ops fix these by Jan 4?']); assert.equal(r.rejected.length, 2); });
t('fix list: one group per kind, with the advisor typo flagged for the CRM', () => {
  const f = Object.fromEntries(OUT.fixes.map(x => [x.id, x.n])); assert.deepEqual(f, { no_email: 4, bad_email: 2, shared_email_household: 4, shared_email_other: 3, duplicate: 2, portfolio: 3, crm_advisor: 5 });
  assert(OUT.fixes.find(x => x.id === 'crm_advisor').items.some(i => /Tom Baker.*Tom Becker \(looks like a typo\)/.test(i.detail))); assert.equal(OUT.gate.openFixes, 18); });
t('import file: ready clients only, wave 1 first, each with its portfolio household id', () => {
  const rows = OUT.importCsv.trim().split('\n'); assert.equal(rows.length, 75); assert(/^Wave,Contact ID/.test(rows[0])); assert(rows[1].startsWith('1,')); assert(rows[rows.length - 1].startsWith('2,'));
  assert(rows.slice(1).every(r => /,HH-\d+$/.test(r))); assert(!/Castellano|Brennan|Nguyen/.test(OUT.importCsv)); assert.equal(OUT.fixCsv.trim().split('\n').length, 24); });
t('texts: the plan, email and fix list name the decisions and the line each rests on', () => { assert(/Move Dana Whitfield's households to Marcus Hale \(line 3\)/.test(OUT.planText)); assert(/74 of 96 clients are ready/.test(OUT.email)); assert(/107 invites, and 59/.test(OUT.planText)); });
t('other data: tabs, odd headers, no roster', () => {
  const crm = 'Record\tFirst\tLast\tFamily\tStatus\tE-mail\tServicing Advisor\n1\tAl\tGore\tGore HH\tActive Client\tal@example.com\tMs. X\n2\tTipper\tGore\tGore HH\tActive Client\tal@example.com\tMs. X\n';
  const port = 'Household ID,Household Name,Registration,Rep Code,Market Value\nG1,Gore Family,Al Gore IRA,X1,"$1,200,000"\n';
  const p = D.prepare({ crm, portfolio: port }); assert(!p.error, p.error); const r = D.base(p.ctx);
  assert.equal(r.source, 'rules'); assert.equal(H(r, 'Gore HH').portfolio, 'G1'); assert(r.contacts[1].issues.includes('shared_email_household')); assert(/No advisor roster/.test(p.ctx.problems[0])); assert.equal(r.metrics.ready, 1); });
t('missing inputs and columns give a plain error', () => { assert(/CRM/.test(D.prepare({ portfolio: 'a,b\n1,2' }).error)); assert(/missing/.test(D.prepare({ crm: 'Name,Phone\nA,1', portfolio: 'x\n1' }).error)); assert(/portfolio export is missing/.test(D.prepare({ crm: S.CRM, portfolio: 'Foo,Bar\n1,2' }).error)); });
t('age is checked against the as-of year: 17 is a minor, 18 is not', () => { const crm = 'First,Last,Household,Email,Advisor,Birth Year\nA,Lee,Lee,a@example.com,Z,2009\nB,Lee,Lee,b@example.com,Z,2008\n'; const c = D.prepare({ crm, portfolio: 'Household ID,Household Name,Rep Code\nL,Lee Household,Z1', asOf: '2026-12-14' }).ctx; assert(c.contacts[0].issues.includes('minor')); assert(!c.contacts[1].issues.includes('minor')); });
console.log(n + ' check tests passed');
