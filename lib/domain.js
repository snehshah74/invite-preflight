'use strict';
// Client import pre-flight for a white-label client app at a wealth management firm (RIA).
// Input: the firm's CRM contact export, its portfolio-system account export, the advisor roster, and the
// implementation lead's kickoff notes. This file does every check and every number: who can get an app invite,
// which portfolio household each CRM household links to, which advisor desktop each household lands on, the fix list
// for the firm, the invite waves, and the import file. The model only reads the notes and proposes decisions;
// nothing it proposes is applied without passing validate().

const S = require('./sample');

const clean = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n || 120);
const key = s => clean(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dlabel = iso => MON[+iso.slice(5, 7) - 1] + ' ' + (+iso.slice(8, 10));
function dateOf(v) {
  v = clean(v); const m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (!m) return null;
  const x = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return x.getUTCMonth() === +m[2] - 1 ? x.toISOString().slice(0, 10) : null;
}
function money(n) {
  n = Math.round(+n || 0);
  if (n >= 1e6) return '$' + String(Math.round(n / 1e4) / 100) + 'M';
  if (n >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
  return '$' + n;
}
const amountOf = v => { const t = clean(v).replace(/[$,\s]/g, ''); return /^-?\d+(\.\d+)?$/.test(t) ? Math.round(+t) : null; };
const plural = (n, a, b) => n + ' ' + (n === 1 ? a : (b || a + 's'));

// Common nicknames, so "Jim Sullivan" and "James Sullivan" in one household read as one person.
const NICK = { jim: 'james', jimmy: 'james', bob: 'robert', rob: 'robert', bill: 'william', will: 'william', liz: 'elizabeth', beth: 'elizabeth', kate: 'katherine', katie: 'katherine', kathy: 'katherine', mike: 'michael', tom: 'thomas', dan: 'daniel', danny: 'daniel', dave: 'david', chris: 'christopher', jen: 'jennifer', jenny: 'jennifer', joe: 'joseph', steve: 'steven', sue: 'susan', pat: 'patricia', meg: 'margaret', peggy: 'margaret', rich: 'richard', dick: 'richard', tony: 'anthony', andy: 'andrew', ed: 'edward', ted: 'edward' };
const firstKey = f => { const k = key(f); return NICK[k] || k; };
// Words that say nothing about who a household is.
const STOP = new Set(['the', 'and', 'household', 'family', 'hh', 'trust', 'revocable', 'irrevocable', 'living', 'plan', 'inc', 'llc', 'lp', 'jtwros', 'joint', 'jt', 'ira', 'roth', 'sep', 'individual', 'brokerage', 'account', 'acct', 'estate', 'of', 'holdings', 'tod', 'ten', 'com', 'ttee', 'trustee', 'dtd', 'ua', 'fbo', 'co', 'group']);
const words = s => clean(s, 300).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(w => w.length >= 2 && !/\d/.test(w) && !STOP.has(w));
const EMAIL = /^[^\s@.]+(\.[^\s@.]+)*@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

function splitCSV(text) {
  text = String(text || '').replace(/^﻿/, ''); const first = text.split(/\r?\n/)[0] || '';
  const cnt = c => first.split(c).length - 1; const d = [',', '\t', '|', ';'].sort((a, b) => cnt(b) - cnt(a))[0];
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === d) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x.trim())) rows.push(row); row = []; if (rows.length > 20001) break; }
    else cur += c;
  }
  row.push(cur); if (row.some(x => x.trim())) rows.push(row);
  return rows;
}
function columns(header, want) {
  const h = header.map(x => clean(x).toLowerCase()); const idx = {}; const used = new Set();
  for (const [name, res, required] of want) {
    let f = -1; for (const re of res) { f = h.findIndex((x, i) => !used.has(i) && re.test(x)); if (f >= 0) break; }
    if (f >= 0) { idx[name] = f; used.add(f); } else if (required) idx[name] = -1;
  }
  return { idx, headers: header.map(x => clean(x)), missing: Object.keys(idx).filter(k => idx[k] === -1) };
}
const CRM_COLS = [['id', [/contact ?id|^id$|record/], 0], ['first', [/first/], 1], ['last', [/last|surname/], 1], ['household', [/household|family|^hh/], 1], ['role', [/role|relationship/], 0],
  ['type', [/type|status|category|stage/], 0], ['email', [/e-?mail/], 1], ['mobile', [/mobile|cell|phone/], 0], ['advisor', [/advisor|servicing|owner|rep(?! ?code)/], 1], ['birth', [/birth|dob/], 0]];
const PORT_COLS = [['account', [/account ?(id|number|#)|^acct/], 0], ['hhId', [/household ?id|hh ?id|group ?id/], 1], ['hhName', [/household ?name|^household$|group ?name/], 1],
  ['reg', [/registration|title|owner|account ?name/], 0], ['rep', [/rep|advisor/], 1], ['value', [/market ?value|value|balance|aum/], 0]];
const ADV_COLS = [['name', [/advisor|^name/], 1], ['email', [/e-?mail/], 0], ['rep', [/rep|code/], 1], ['status', [/status|active/], 0]];

const ISSUE = {
  not_client: { label: 'Not a current client', kind: 'excluded' },
  minor: { label: 'Under 18', kind: 'excluded' },
  duplicate: { label: 'Duplicate contact', kind: 'excluded' },
  no_email: { label: 'No email', kind: 'blocked' },
  bad_email: { label: 'Email is not valid', kind: 'blocked' },
  shared_email_household: { label: 'Shares an email with another person in the household', kind: 'blocked' },
  shared_email_other: { label: 'Email also used in another household', kind: 'blocked' },
  no_mobile: { label: 'No mobile number', kind: 'warn' },
  advisor_unknown: { label: 'CRM advisor is not on the roster', kind: 'review' },
  advisor_mismatch: { label: 'CRM and portfolio system name different advisors', kind: 'review' },
  advisor_leaving: { label: 'Advisor is leaving', kind: 'review' },
  ambiguous_portfolio: { label: 'More than one portfolio household could match', kind: 'review' },
  no_portfolio: { label: 'No portfolio household found', kind: 'review' },
};

// Reads the four inputs. An empty body means the sample firm.
function prepare(body) {
  body = body || {};
  const same = (a, b) => String(a || '').replace(/\r/g, '').trim() === String(b).trim();
  const isSample = (!clean(body.crm) && !clean(body.portfolio)) || (same(body.crm, S.CRM) && same(body.portfolio, S.PORTFOLIO) && (!clean(body.advisors) || same(body.advisors, S.ADVISORS)) && (!clean(body.notes) || same(body.notes, S.NOTES)));
  const crmText = isSample ? S.CRM : String(body.crm || ''), portText = isSample ? S.PORTFOLIO : String(body.portfolio || '');
  const advText = isSample && !clean(body.advisors) ? S.ADVISORS : String(body.advisors || '');
  const notesText = isSample && !clean(body.notes) ? S.NOTES : String(body.notes || '');
  if (!clean(crmText)) return { error: 'Add the CRM contact export.' };
  if (!clean(portText)) return { error: 'Add the portfolio account export (Orion, Addepar, Black Diamond or similar).' };
  const problems = [];

  const cr = splitCSV(crmText); if (cr.length < 2) return { error: 'The CRM export needs a header row and at least one contact.' };
  const cc = columns(cr[0], CRM_COLS);
  if (cc.missing.length) return { error: 'The CRM export is missing these columns: ' + cc.missing.join(', ') + '. Found: ' + cc.headers.join(', ') + '.' };
  const contacts = []; const ids = new Set();
  cr.slice(1).forEach((r, i) => {
    const g = k => cc.idx[k] >= 0 && cc.idx[k] !== undefined ? clean(r[cc.idx[k]]) : '';
    const first = g('first'), last = g('last'), hh = g('household') || (last ? last + ' (no household)' : '');
    if (!first || !last) { if (problems.length < 20) problems.push('CRM row ' + (i + 2) + ' skipped: needs a first and last name.'); return; }
    let id = g('id') || 'row-' + (i + 2); if (ids.has(id)) id = id + '-' + (i + 2); ids.add(id);
    const by = parseInt(g('birth').slice(-4), 10);
    contacts.push({ id, first, last, name: first + ' ' + last, household: hh, role: g('role') || '', type: g('type') || 'Client', email: g('email').toLowerCase(), mobile: g('mobile'), advisor: g('advisor'), birthYear: by > 1890 && by < 2100 ? by : null, row: i + 2 });
  });
  if (!contacts.length) return { error: 'No usable contacts in the CRM export.' };

  const pr = splitCSV(portText); if (pr.length < 2) return { error: 'The portfolio export needs a header row and at least one account.' };
  const pc = columns(pr[0], PORT_COLS);
  if (pc.missing.length) return { error: 'The portfolio export is missing these columns: ' + pc.missing.join(', ') + '. Found: ' + pc.headers.join(', ') + '.' };
  const accounts = [];
  pr.slice(1).forEach((r, i) => {
    const g = k => pc.idx[k] >= 0 && pc.idx[k] !== undefined ? clean(r[pc.idx[k]], 200) : '';
    if (!g('hhId') && !g('hhName')) { if (problems.length < 20) problems.push('Portfolio row ' + (i + 2) + ' skipped: no household.'); return; }
    accounts.push({ account: g('account') || 'row-' + (i + 2), hhId: g('hhId') || g('hhName'), hhName: g('hhName') || g('hhId'), reg: g('reg'), rep: g('rep').toUpperCase(), value: amountOf(g('value')) || 0 });
  });
  if (!accounts.length) return { error: 'No usable accounts in the portfolio export.' };

  const advisors = [];
  if (clean(advText)) {
    const ar = splitCSV(advText); const ac = ar.length ? columns(ar[0], ADV_COLS) : { missing: ['name'] };
    if (ar.length < 2 || ac.missing.length) return { error: 'The advisor roster needs Advisor and Rep Code columns. Found: ' + (ac.headers || []).join(', ') + '.' };
    ar.slice(1).forEach(r => { const g = k => ac.idx[k] >= 0 && ac.idx[k] !== undefined ? clean(r[ac.idx[k]]) : ''; if (g('name')) advisors.push({ name: g('name'), email: g('email'), rep: g('rep').toUpperCase(), status: g('status') || 'Active', leaving: /leav|retir|depart|inactive|terminat/i.test(g('status')) }); });
  } else {
    // No roster: use CRM advisor names, and leave rep codes unmatched.
    [...new Set(contacts.map(c => c.advisor).filter(Boolean))].forEach(n => advisors.push({ name: n, email: '', rep: '', status: 'Active', leaving: false }));
    problems.push('No advisor roster was given, so advisor names come from the CRM and rep codes cannot be checked.');
  }

  const asOf = dateOf(body.asOf) || (isSample ? S.AS_OF : new Date().toISOString().slice(0, 10));
  const lines = String(notesText).split(/\r?\n/).map(x => clean(x, 400)).filter(Boolean).slice(0, 60).map((text, i) => ({ line: i + 1, text }));
  const ctx = { contacts, accounts, advisors, lines, asOf, firm: clean(body.firm, 60) || (isSample ? S.FIRM : 'this firm'), problems, isSample };
  analyze(ctx);
  return { ctx };
}

// Everything that does not depend on the notes: households, portfolio candidates, contact checks.
function analyze(ctx) {
  const pmap = new Map();
  ctx.accounts.forEach(a => {
    if (!pmap.has(a.hhId)) pmap.set(a.hhId, { id: a.hhId, name: a.hhName, accounts: [], value: 0, reps: {} });
    const p = pmap.get(a.hhId); p.accounts.push(a); p.value += a.value; p.reps[a.rep] = (p.reps[a.rep] || 0) + a.value;
  });
  ctx.portfolios = [...pmap.values()].map(p => {
    const rep = Object.keys(p.reps).sort((x, y) => p.reps[y] - p.reps[x])[0] || '';
    const adv = ctx.advisors.find(a => a.rep && a.rep === rep);
    return Object.assign(p, { rep, advisor: adv ? adv.name : '', words: new Set(words(p.name + ' ' + p.accounts.map(a => a.reg).join(' '))), core: words(p.name).sort().join(' ') });
  });

  const hmap = new Map();
  ctx.contacts.forEach(c => { const k = key(c.household); if (!hmap.has(k)) hmap.set(k, { id: c.household, members: [] }); hmap.get(k).members.push(c); });
  ctx.households = [...hmap.values()];
  const ageOf = c => c.birthYear ? +ctx.asOf.slice(0, 4) - c.birthYear : null;

  // Contact checks, household by household.
  ctx.households.forEach(h => {
    const firsts = new Set(h.members.map(c => firstKey(c.first)));
    h.isClient = h.members.some(c => /client|active/i.test(c.type) && !/former|prospect|past|closed|lost/i.test(c.type));
    h.crmAdvisorName = mode(h.members.map(c => c.advisor).filter(Boolean)) || '';
    h.core = words(h.id).filter(w => !firsts.has(firstKey(w))).sort().join(' ');
    h.words = new Set((h.core ? h.core.split(' ') : []).concat(h.members.map(c => key(c.last))));
    h.members.forEach(c => { c.issues = []; c.hh = h; });
    h.members.forEach(c => {
      if (!/client|active/i.test(c.type) || /former|prospect|past|closed|lost|deceased/i.test(c.type)) c.issues.push('not_client');
      const age = ageOf(c); if (age != null && age < 18) c.issues.push('minor');
    });
    // Duplicates: same person twice in a household (nicknames count).
    const seen = new Map();
    h.members.forEach(c => {
      const k = firstKey(c.first) + '|' + key(c.last);
      if (seen.has(k)) { const o = seen.get(k); const keepNew = !o.email && c.email; const dup = keepNew ? o : c; dup.issues.push('duplicate'); dup.dupOf = (keepNew ? c : o).id; if (keepNew) seen.set(k, c); }
      else seen.set(k, c);
    });
  });
  const live = c => !c.issues.some(i => ISSUE[i].kind === 'excluded');
  // Email checks across the whole book.
  const byEmail = new Map();
  ctx.contacts.filter(live).forEach(c => {
    if (!c.email) { c.issues.push('no_email'); return; }
    if (!EMAIL.test(c.email) || /\.\./.test(c.email)) { c.issues.push('bad_email'); return; }
    if (!byEmail.has(c.email)) byEmail.set(c.email, []); byEmail.get(c.email).push(c);
  });
  byEmail.forEach(list => {
    if (list.length < 2) return;
    const hhs = new Set(list.map(c => key(c.household)));
    if (hhs.size > 1) { list.forEach(c => { c.issues.push('shared_email_other'); c.sharedWith = list.filter(x => x !== c).map(x => x.id); }); return; }
    const primary = list.find(c => /head|primary|client 1/i.test(c.role)) || list[0];
    list.filter(c => c !== primary).forEach(c => { c.issues.push('shared_email_household'); c.sharedWith = [primary.id]; });
  });
  ctx.contacts.filter(live).forEach(c => { if (!c.mobile) c.issues.push('no_mobile'); });

  // Portfolio candidates for each client household.
  ctx.households.forEach(h => {
    const firsts = h.members.map(c => firstKey(c.first));
    h.candidates = ctx.portfolios.map(p => {
      const surname = [...h.words].some(w => w.length >= 3 && p.words.has(w));
      if (!surname) return null;
      const firstHit = firsts.some(f => f.length >= 2 && [...p.words].some(w => firstKey(w) === f));
      const nameEq = !!h.core && h.core === p.core;
      return { id: p.id, name: p.name, advisor: p.advisor, rep: p.rep, value: p.value, score: 1 + (firstHit ? 2 : 0) + (nameEq ? 2 : 0), firstHit, nameEq };
    }).filter(Boolean).sort((a, b) => b.score - a.score || b.value - a.value);
    const c = h.candidates;
    h.codeMatch = c.length && c[0].score >= 3 && (c.length === 1 || c[1].score < c[0].score) ? c[0].id : '';
    if (!h.codeMatch && c.length === 1 && c[0].score >= 2) h.codeMatch = c[0].id;
  });
  // A portfolio household claimed by two CRM households by code is ambiguous for both.
  const claims = {}; ctx.households.forEach(h => { if (!h.isClient) h.codeMatch = ''; if (h.codeMatch) (claims[h.codeMatch] = claims[h.codeMatch] || []).push(h); });
  Object.values(claims).forEach(l => { if (l.length > 1) l.forEach(h => { h.codeMatch = ''; }); });
  ctx.households.forEach(h => {
    h.crmAdvisor = findAdvisor(ctx, h.crmAdvisorName);
    h.suggest = h.crmAdvisor ? '' : closestAdvisor(ctx, h.crmAdvisorName);
  });
}
function mode(arr) { const m = {}; arr.forEach(x => (m[x] = (m[x] || 0) + 1)); return Object.keys(m).sort((a, b) => m[b] - m[a])[0]; }
function findAdvisor(ctx, name) { const k = key(name); if (!k) return null; return ctx.advisors.find(a => key(a.name) === k) || null; }
function lev(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
function closestAdvisor(ctx, name) { const k = key(name); if (!k) return ''; let best = '', bd = 99; ctx.advisors.forEach(a => { const d = lev(k, key(a.name)); if (d < bd) { bd = d; best = a.name; } }); return bd <= 3 ? best : ''; }

// ---------- Decisions from the notes, and the checks that keep them honest ----------
// A decision must cite a note line, and that line must name what the decision is about. This is the main guard
// against the model inventing a rule: it can only act on what the firm actually wrote down.
const mentions = (text, name) => { const t = ' ' + clean(text, 400).toLowerCase().replace(/[^a-z0-9]/g, ' ') + ' '; return words(name).some(w => w.length >= 3 && t.includes(' ' + w + ' ')); };
const surnameOf = h => { const l = mode(h.members.map(c => c.last)); return l || h.id; };

function findHousehold(ctx, name) { const k = key(name); if (!k) return null; return ctx.households.find(h => key(h.id) === k) || null; }
function findPortfolio(ctx, id) { const k = key(id); if (!k) return null; return ctx.portfolios.find(p => key(p.id) === k) || ctx.portfolios.find(p => key(p.name) === k) || null; }

function validate(sub, ctx) {
  sub = sub || {}; const rejected = [], d = { resolutions: [], reassign: [], holds: [], pilot: [], source: null };
  const arr = x => Array.isArray(x) ? x.filter(y => y && typeof y === 'object') : [];
  const lineOf = n => ctx.lines.find(l => l.line === +n);
  const cite = (n, what) => { const l = lineOf(n); if (!l) { rejected.push(what + ': cites no note line, so it was not applied.'); return null; } return l; };

  if (sub.advisor_source && typeof sub.advisor_source === 'object') {
    const src = /port|orion|addepar|black|rep/i.test(sub.advisor_source.source) ? 'portfolio' : /crm|redtail|wealthbox|salesforce/i.test(sub.advisor_source.source) ? 'crm' : '';
    const l = cite(sub.advisor_source.line, 'Which system to trust for advisors');
    if (l && src && /orion|addepar|black diamond|tamarac|portfolio|rep code|redtail|wealthbox|salesforce|crm/i.test(l.text)) d.source = { source: src, line: l.line };
    else if (l) rejected.push('Which system to trust for advisors: note line ' + l.line + ' does not say which system, so it was not applied.');
  }
  arr(sub.reassign).forEach(r => {
    const to = findAdvisor(ctx, r.to_advisor), what = 'Move ' + clean(r.household || r.from_advisor, 40) + ' to ' + clean(r.to_advisor, 40);
    if (!to) { rejected.push(what + ': "' + clean(r.to_advisor, 40) + '" is not on the advisor roster.'); return; }
    if (to.leaving) { rejected.push(what + ': ' + to.name + ' is leaving.'); return; }
    const l = cite(r.line, what); if (!l) return;
    if (!mentions(l.text, to.name)) { rejected.push(what + ': note line ' + l.line + ' does not name ' + to.name + '.'); return; }
    if (r.household) {
      const h = findHousehold(ctx, r.household); if (!h) { rejected.push(what + ': there is no household by that name in the CRM.'); return; }
      if (!mentions(l.text, surnameOf(h))) { rejected.push(what + ': note line ' + l.line + ' does not name the ' + surnameOf(h) + ' household.'); return; }
      d.reassign.push({ household: h.id, to: to.name, line: l.line });
    } else {
      const from = findAdvisor(ctx, r.from_advisor); if (!from) { rejected.push(what + ': "' + clean(r.from_advisor, 40) + '" is not on the advisor roster.'); return; }
      if (!mentions(l.text, from.name)) { rejected.push(what + ': note line ' + l.line + ' does not name ' + from.name + '.'); return; }
      d.reassign.push({ from: from.name, to: to.name, line: l.line });
    }
  });
  arr(sub.holds).forEach(r => {
    const h = findHousehold(ctx, r.household), what = 'Hold ' + clean(r.household, 40);
    if (!h) { rejected.push(what + ': there is no household by that name in the CRM.'); return; }
    const l = cite(r.line, what); if (!l) return;
    if (!mentions(l.text, surnameOf(h)) && !mentions(l.text, h.id)) { rejected.push(what + ': note line ' + l.line + ' does not name that household.'); return; }
    if (!d.holds.some(x => x.household === h.id)) d.holds.push({ household: h.id, reason: clean(r.reason, 160), line: l.line });
  });
  arr(sub.pilot_advisors).forEach(r => {
    const a = findAdvisor(ctx, r.advisor), what = 'Pilot with ' + clean(r.advisor, 40);
    if (!a) { rejected.push(what + ': not on the advisor roster.'); return; }
    const l = cite(r.line, what); if (!l) return;
    if (!mentions(l.text, a.name)) { rejected.push(what + ': note line ' + l.line + ' does not name ' + a.name + '.'); return; }
    if (!d.pilot.some(x => x.advisor === a.name)) d.pilot.push({ advisor: a.name, line: l.line });
  });
  const taken = new Set();
  arr(sub.resolutions).forEach(r => {
    const h = findHousehold(ctx, r.household), p = findPortfolio(ctx, r.portfolio_id), what = 'Link ' + clean(r.household, 40) + ' to ' + clean(r.portfolio_id, 40);
    if (!h) { rejected.push(what + ': there is no household by that name in the CRM.'); return; }
    if (!p) { rejected.push(what + ': there is no portfolio household with that id.'); return; }
    if (h.codeMatch) { if (h.codeMatch !== p.id) rejected.push(what + ': code already linked it to ' + h.codeMatch + ' by name, so that link stands.'); return; }
    if (taken.has(p.id) || ctx.households.some(x => x.codeMatch === p.id)) { rejected.push(what + ': ' + p.id + ' is already linked to another household.'); return; }
    const l = cite(r.line, what); if (!l) return;
    // The line must name the household, and must pick out this portfolio household: by its name, or by the advisor
    // whose rep code it carries when two candidates share a name.
    if (!mentions(l.text, surnameOf(h))) { rejected.push(what + ': note line ' + l.line + ' does not name the ' + surnameOf(h) + ' household.'); return; }
    const isCand = h.candidates.some(c => c.id === p.id);
    const others = h.candidates.filter(c => c.id !== p.id);
    const lt = ' ' + l.text.toLowerCase().replace(/[^a-z0-9]/g, ' ') + ' ', pn = p.name.toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
    const byName = (pn && lt.includes(' ' + pn + ' ')) || lt.includes(' ' + key(p.id) + ' ') || l.text.toLowerCase().includes(p.id.toLowerCase()) || words(p.name).filter(w => !h.words.has(w) && w.length >= 2).some(w => lt.includes(' ' + w + ' '));
    // A same-name tiebreak by advisor also needs the CRM to agree, so a line that names two advisors cannot link the wrong one.
    const byAdvisor = isCand && p.advisor && mentionsAdvisor(l.text, p.advisor) && !others.some(o => o.advisor === p.advisor) && (!h.crmAdvisor || h.crmAdvisor.name === p.advisor);
    if (!isCand && !byName) { rejected.push(what + ': ' + p.id + ' (' + p.name + ') does not share a name with the household and note line ' + l.line + ' does not name it.'); return; }
    if (isCand && others.length && !byName && !byAdvisor) { rejected.push(what + ': ' + p.id + ' is one of ' + h.candidates.length + ' look-alikes and note line ' + l.line + ' does not say which. Ask the firm.'); return; }
    taken.add(p.id); d.resolutions.push({ household: h.id, portfolio: p.id, line: l.line });
  });
  return { d, rejected };
}
// Matches "Tom" or "Tom's" or "Becker" to Tom Becker.
function mentionsAdvisor(text, name) { const t = ' ' + clean(text, 400).toLowerCase().replace(/'s\b/g, '').replace(/[^a-z0-9]/g, ' ') + ' '; return name.toLowerCase().split(/\s+/).some(w => w.length >= 3 && t.includes(' ' + w + ' ')); }

// ---------- Applying decisions: statuses, waves, desktops, fix list ----------
function plan(ctx, d) {
  d = d || { resolutions: [], reassign: [], holds: [], pilot: [], source: null };
  const res = new Map(d.resolutions.map(r => [r.household, r]));
  const holds = new Map(d.holds.map(r => [r.household, r]));
  const hh = ctx.households.map(h => {
    const out = { id: h.id, surname: surnameOf(h), isClient: h.isClient, crmAdvisorName: h.crmAdvisorName, issues: [], decided: [], members: h.members.map(c => c.id) };
    const r = res.get(h.id);
    out.portfolio = h.codeMatch || (r ? r.portfolio : '');
    out.portfolioBy = h.codeMatch ? 'name' : r ? 'note line ' + r.line : '';
    if (r) out.decided.push({ what: 'Linked to ' + r.portfolio, line: r.line });
    const p = out.portfolio ? ctx.portfolios.find(x => x.id === out.portfolio) : null;
    out.portfolioName = p ? p.name : ''; out.value = p ? p.value : 0; out.portfolioAdvisor = p ? p.advisor : '';
    out.candidates = h.candidates.map(c => ({ id: c.id, name: c.name, advisor: c.advisor, value: c.value }));
    if (h.isClient) {
      if (!p) out.issues.push(h.candidates.length ? 'ambiguous_portfolio' : 'no_portfolio');
      // Advisor: the CRM's, the portfolio system's, or the one the notes say to trust.
      const crm = h.crmAdvisor ? h.crmAdvisor.name : '', prt = p ? p.advisor : '';
      let adv = '';
      if (crm && prt && crm !== prt) {
        if (d.source) { adv = d.source.source === 'portfolio' ? prt : crm; out.decided.push({ what: 'Advisor from the ' + (d.source.source === 'portfolio' ? 'portfolio system' : 'CRM') + ' (' + adv + ')', line: d.source.line }); out.crmFix = 'advisor'; }
        else out.issues.push('advisor_mismatch');
      } else if (!crm && h.crmAdvisorName && prt) {
        if (d.source && d.source.source === 'portfolio') { adv = prt; out.decided.push({ what: 'Advisor from the portfolio system (' + prt + ')', line: d.source.line }); out.crmFix = 'advisor'; }
        else out.issues.push('advisor_unknown');
      } else if (!crm && !prt) { out.issues.push('advisor_unknown'); }
      else adv = crm || prt;
      const hr = d.reassign.find(x => x.household === h.id);
      const a = adv ? ctx.advisors.find(x => x.name === adv) : null;
      if (hr) { out.decided.push({ what: 'Moved to ' + hr.to, line: hr.line }); adv = hr.to; }
      else if (a && a.leaving) {
        const br = d.reassign.find(x => x.from === a.name);
        if (br) { out.decided.push({ what: 'Moved from ' + a.name + ' to ' + br.to, line: br.line }); adv = br.to; }
        else out.issues.push('advisor_leaving');
      }
      out.advisor = out.issues.some(i => /^advisor_/.test(i)) ? '' : adv;
      out.suggest = h.suggest;
      const hd = holds.get(h.id); if (hd) { out.held = { reason: hd.reason, line: hd.line }; out.decided.push({ what: 'Held' + (hd.reason ? ': ' + hd.reason : ''), line: hd.line }); }
    }
    return out;
  });
  const hById = new Map(hh.map(h => [h.id, h]));
  const pilot = new Set(d.pilot.map(p => p.advisor));
  const contacts = ctx.contacts.map(c => {
    const h = hById.get(c.household) || hById.get(ctx.households.find(x => x.members.includes(c)).id);
    const own = c.issues.slice(), kinds = own.map(i => ISSUE[i].kind);
    let status;
    if (kinds.includes('excluded') || !h.isClient) status = 'excluded';
    else if (h.held) status = 'held';
    else if (kinds.includes('blocked')) status = 'blocked';
    else if (h.issues.length) status = 'review';
    else status = 'ready';
    const wave = status !== 'ready' ? '' : pilot.size ? (pilot.has(h.advisor) ? 1 : 2) : 1;
    return { id: c.id, name: c.name, first: c.first, last: c.last, household: h.id, role: c.role, type: c.type, email: c.email, mobile: c.mobile, advisor: h.advisor || '', crmAdvisor: c.advisor, portfolio: h.portfolio, issues: own, householdIssues: h.issues.slice(), status, wave, dupOf: c.dupOf || '', sharedWith: c.sharedWith || [] };
  });
  hh.forEach(h => {
    const cs = contacts.filter(c => c.household === h.id);
    h.ready = cs.filter(c => c.status === 'ready').length; h.invitable = cs.filter(c => c.status !== 'excluded').length;
    h.status = !h.isClient ? 'not a client' : h.held ? 'held' : h.issues.length ? 'needs a decision' : cs.some(c => c.status === 'blocked') ? (h.ready ? 'partly ready' : 'needs a fix') : 'ready';
    h.wave = h.ready ? Math.min(...cs.filter(c => c.wave).map(c => c.wave)) : 0;
  });
  return { hh, contacts, d };
}

// The simple approach: import every CRM contact that has an email and invite them all, on the CRM's advisor.
function naive(ctx, pl) {
  const invites = ctx.contacts.filter(c => c.email);
  const hById = new Map(pl.hh.map(h => [h.id, h]));
  const counts = {}, kinds = [['not_client', 'are prospects, former clients or deceased'], ['minor', 'go to children under 18'], ['duplicate', 'are second invites to the same person'], ['shared', 'go to an email someone else also uses, so two people share one login'], ['bad_email', 'go to an address that is not valid'], ['advisor', 'land on a leaving, unknown or disputed advisor\'s desktop'], ['no_portfolio', 'open to an empty portfolio screen'], ['held', 'go to households the firm said to hold']];
  kinds.forEach(k => (counts[k[0]] = 0));
  let bad = 0;
  invites.forEach(c => {
    const h = ctx.households.find(x => x.members.includes(c)), ph = hById.get(h.id), f = new Set();
    c.issues.forEach(i => { if (i === 'shared_email_household' || i === 'shared_email_other') f.add('shared'); else if (counts[i] !== undefined) f.add(i); });
    if (c.issues.includes('shared_email_household')) { /* counted */ }
    if (!ph.isClient && !f.has('not_client')) f.add('not_client');
    if (ph.isClient) {
      const crm = h.crmAdvisor; const p = ph.portfolio ? ctx.portfolios.find(x => x.id === h.codeMatch) : null;
      if (!crm || crm.leaving || (p && p.advisor && p.advisor !== crm.name)) f.add('advisor');
      if (!h.codeMatch) f.add('no_portfolio');
      if (ph.held) f.add('held');
    }
    // A shared address: the first person keeps it, so count every holder of an address used twice.
    f.forEach(k => counts[k]++); if (f.size) bad++;
  });
  return { invites: invites.length, withProblem: bad, clean: invites.length - bad, kinds: kinds.map(k => ({ id: k[0], text: k[1], n: counts[k[0]] })).filter(k => k.n) };
}

// What the firm has to fix, grouped so ops can work down it.
function fixes(ctx, pl) {
  const out = [], by = id => pl.contacts.find(c => c.id === id);
  const group = (id, title, ask, items) => { if (items.length) out.push({ id, title, ask, n: items.length, items }); };
  const cs = pl.contacts.filter(c => c.status !== 'excluded' && c.status !== 'held');
  group('no_email', 'Add an email', 'Each client needs their own email to get an app login.', cs.filter(c => c.issues.includes('no_email')).map(c => ({ contact: c.id, name: c.name, household: c.household, detail: 'No email in the CRM' })));
  group('bad_email', 'Fix an email that is not valid', 'These would bounce.', cs.filter(c => c.issues.includes('bad_email')).map(c => ({ contact: c.id, name: c.name, household: c.household, detail: c.email })));
  group('shared_email_household', 'Give a spouse their own email', 'Two people cannot share one login. The first person keeps the address.', cs.filter(c => c.issues.includes('shared_email_household')).map(c => ({ contact: c.id, name: c.name, household: c.household, detail: 'Shares ' + c.email + ' with ' + by(c.sharedWith[0]).name })));
  group('shared_email_other', 'Replace an email used in more than one household', 'Often an assistant\'s or a CPA\'s address entered by mistake.', cs.filter(c => c.issues.includes('shared_email_other')).map(c => ({ contact: c.id, name: c.name, household: c.household, detail: c.email + ' is also on ' + c.sharedWith.length + ' other contact' + (c.sharedWith.length === 1 ? '' : 's') })));
  group('duplicate', 'Merge a duplicate contact', 'The same person is in the CRM twice. The invite goes to one record.', pl.contacts.filter(c => c.issues.includes('duplicate')).map(c => ({ contact: c.id, name: c.name, household: c.household, detail: 'Same person as ' + c.dupOf })));
  const hs = pl.hh.filter(h => h.isClient && !h.held);
  group('advisor', 'Confirm the advisor', 'The household cannot go on an advisor desktop until this is settled.', hs.filter(h => h.issues.some(i => /^advisor_/.test(i))).map(h => ({ household: h.id, detail: h.issues.includes('advisor_mismatch') ? 'CRM says ' + h.crmAdvisorName + ', portfolio system says ' + h.portfolioAdvisor : h.issues.includes('advisor_leaving') ? (h.crmAdvisorName || h.portfolioAdvisor) + ' is leaving and no one is named to take over' : '"' + h.crmAdvisorName + '" is not on the roster' + (h.suggest ? ' (did you mean ' + h.suggest + '?)' : '') })));
  group('portfolio', 'Confirm the portfolio household', 'Without a link the client\'s portfolio screen is empty.', hs.filter(h => h.issues.includes('ambiguous_portfolio') || h.issues.includes('no_portfolio')).map(h => ({ household: h.id, detail: h.issues.includes('ambiguous_portfolio') ? 'Could be ' + h.candidates.map(c => c.id + ' ' + c.name + (c.advisor ? ' (' + c.advisor + ')' : '')).join(' or ') : 'No portfolio household shares a name with it. Planning-only client, or a different name in the portfolio system?' })));
  group('crm_advisor', 'Update the advisor in the CRM', 'Settled for the app from the notes, but the CRM still disagrees and will sync back.', hs.filter(h => h.crmFix === 'advisor').map(h => ({ household: h.id, detail: 'CRM: ' + (h.crmAdvisorName || 'blank') + '. Use ' + h.advisor + (h.suggest && h.suggest === h.portfolioAdvisor ? ' (looks like a typo)' : '') })));
  return out;
}

function desktops(ctx, pl) {
  return ctx.advisors.map(a => {
    const hs = pl.hh.filter(h => h.isClient && h.advisor === a.name && !h.held);
    const cs = pl.contacts.filter(c => c.advisor === a.name && c.status !== 'excluded' && c.status !== 'held');
    return { advisor: a.name, rep: a.rep, status: a.status, leaving: a.leaving, households: hs.length, clients: cs.length, ready: cs.filter(c => c.status === 'ready').length, value: hs.reduce((s, h) => s + h.value, 0), pilot: pl.d.pilot.some(p => p.advisor === a.name) };
  });
}

function summarize(ctx, pl) {
  const cl = pl.contacts.filter(c => c.status !== 'excluded'), n = s => pl.contacts.filter(c => c.status === s).length;
  const hs = pl.hh.filter(h => h.isClient);
  const valueOf = list => list.reduce((s, h) => s + h.value, 0);
  return {
    contacts: ctx.contacts.length, households: ctx.households.length, clientHouseholds: hs.length, clients: cl.length,
    ready: n('ready'), blocked: n('blocked'), review: n('review'), held: n('held'), excluded: n('excluded'),
    wave1: pl.contacts.filter(c => c.wave === 1).length, wave2: pl.contacts.filter(c => c.wave === 2).length,
    readyHouseholds: hs.filter(h => h.ready).length, decisionHouseholds: hs.filter(h => !h.held && h.issues.length).length, heldHouseholds: hs.filter(h => h.held).length,
    linked: hs.filter(h => h.portfolio).length, linkedByNotes: hs.filter(h => h.portfolio && h.portfolioBy !== 'name').length,
    aum: valueOf(ctx.portfolios), aumReady: valueOf(hs.filter(h => h.ready)), aumLinked: valueOf(hs.filter(h => h.portfolio)),
    noMobile: pl.contacts.filter(c => c.status === 'ready' && c.issues.includes('no_mobile')).length,
    portfolioUnlinked: ctx.portfolios.filter(p => !pl.hh.some(h => h.portfolio === p.id)).map(p => ({ id: p.id, name: p.name, value: p.value, advisor: p.advisor })),
  };
}

// Numbers the model may use: everything in the notes and everything code computed for this plan.
function tokens(s, raw) {
  const out = []; const re = /(\$)?\s?(\d[\d,]*(?:\.\d+)?)\s*(%|percent\b|k\b|m\b|mm\b|million\b|thousand\b|b\b|billion\b)?/gi; let m;
  while ((m = re.exec(String(s)))) {
    let v = +m[2].replace(/,/g, ''); if (!isFinite(v)) continue; const u = (m[3] || '').toLowerCase();
    if (/^(k|thousand)$/.test(u)) v *= 1e3; else if (/^(m|mm|million)$/.test(u)) v *= 1e6; else if (/^(b|billion)$/.test(u)) v *= 1e9;
    v = Math.round(v * 100) / 100;
    const canon = u === '%' || u === 'percent' ? v + '%' : m[1] || (u && u !== '%') ? '$' + v : String(v);
    out.push(raw ? { canon, raw: m[0].trim() } : canon);
  }
  return out;
}
function allowedNumbers(ctx, r) {
  const set = new Set(); for (let i = 0; i <= 10; i++) set.add(String(i));
  const add = s => tokens(s).forEach(t => { set.add(t); set.add(t.replace(/[$%]/g, '')); });
  ctx.lines.forEach(l => add(l.text)); add(dlabel(ctx.asOf) + ' ' + ctx.asOf); ctx.portfolios.forEach(p => add(p.id + ' ' + money(p.value)));
  if (r) {
    const m = r.metrics; Object.keys(m).forEach(k => { if (typeof m[k] === 'number') { add(String(m[k])); add(money(m[k])); } });
    add(money(m.aumReady) + ' ' + money(m.aum) + ' ' + Math.round(100 * m.aumReady / (m.aum || 1)) + '%');
    add(r.naive.invites + ' ' + r.naive.withProblem + ' ' + r.naive.clean + ' ' + r.naive.kinds.map(k => k.n).join(' '));
    r.fixes.forEach(f => add(String(f.n))); r.desktops.forEach(x => add(x.households + ' ' + x.clients + ' ' + x.ready + ' ' + money(x.value)));
    r.households.forEach(h => add(money(h.value) + ' ' + h.ready + ' ' + (h.portfolio || '')));
  }
  return set;
}
const invented = (text, set) => tokens(text, true).filter(t => !set.has(t.canon)).map(t => t.raw);

// Rule-only reading for data the model has not read: no decisions from the notes.
const NONE = { resolutions: [], reassign: [], holds: [], pilot_advisors: [] };

function build(ctx, sub, source) {
  sub = sub || {};
  const v = validate(sub, ctx), pl = plan(ctx, v.d);
  const r = {
    source, firm: ctx.firm, asOf: ctx.asOf, rejected: v.rejected.slice(),
    decisions: decisionList(ctx, v.d), households: pl.hh, contacts: pl.contacts, metrics: summarize(ctx, pl),
    desktops: desktops(ctx, pl), fixes: fixes(ctx, pl), problems: ctx.problems,
  };
  r.naive = naive(ctx, pl);
  // Without the notes, for comparison.
  r.codeOnly = summarize(ctx, plan(ctx, null));
  const ok = allowedNumbers(ctx, r);
  const txt = (s, n, what) => { s = clean(s, n); const bad = s ? invented(s, ok) : []; if (bad.length) { r.rejected.push('The ' + what + ' used numbers not in the data (' + bad.join(', ') + '), so it was dropped.'); return ''; } return s; };
  r.summary = txt(sub.summary, 500, 'summary'); r.emailIntro = txt(sub.email_intro, 500, 'email opening');
  r.questions = (Array.isArray(sub.questions) ? sub.questions : []).slice(0, 8).map(q => typeof q === 'object' && q ? { question: clean(q.question, 300), lines: lineList(ctx, q.lines != null ? q.lines : q.line) } : { question: clean(q, 300), lines: [] })
    .filter(q => q.question).filter(q => { const bad = invented(q.question, ok); if (bad.length) r.rejected.push('A question used numbers not in the data (' + bad.join(', ') + '), so it was dropped.'); return !bad.length; });
  ctx.problems.slice(0, 3).forEach(p => r.questions.push({ question: p + ' Can the firm send a clean export?', lines: [], from: 'data' }));
  r.gate = gate(r);
  r.planText = planText(ctx, r); r.email = emailText(ctx, r); r.fixCsv = fixCsv(r); r.importCsv = importCsv(r);
  return r;
}
const lineList = (ctx, a) => (Array.isArray(a) ? a : a == null ? [] : [a]).map(n => +n).filter(n => ctx.lines.some(l => l.line === n));
function decisionList(ctx, d) {
  const t = n => (ctx.lines.find(l => l.line === n) || {}).text || '';
  const out = [];
  if (d.source) out.push({ kind: 'source', text: 'When the CRM and portfolio system disagree on the advisor, use the ' + (d.source.source === 'portfolio' ? 'portfolio system' : 'CRM'), line: d.source.line, note: t(d.source.line) });
  d.reassign.forEach(r => out.push({ kind: 'reassign', text: r.household ? 'Move ' + r.household + ' to ' + r.to : 'Move ' + r.from + '\'s households to ' + r.to, line: r.line, note: t(r.line) }));
  d.holds.forEach(r => out.push({ kind: 'hold', text: 'Hold ' + r.household + (r.reason ? ': ' + r.reason : ''), line: r.line, note: t(r.line) }));
  d.resolutions.forEach(r => out.push({ kind: 'link', text: 'Link ' + r.household + ' to ' + r.portfolio + ' ' + ((ctx.portfolios.find(p => p.id === r.portfolio) || {}).name || ''), line: r.line, note: t(r.line) }));
  if (d.pilot.length) out.push({ kind: 'pilot', text: 'Wave 1 is ' + d.pilot.map(p => p.advisor).join(' and ') + '\'s clients', line: d.pilot[0].line, note: t(d.pilot[0].line) });
  return out;
}
function gate(r) {
  const m = r.metrics, open = r.fixes.filter(f => f.id !== 'crm_advisor').reduce((s, f) => s + f.n, 0);
  return { ready: m.wave1 > 0, wave1: m.wave1, openFixes: open, text: m.wave1 ? plural(m.wave1, 'client') + ' can be invited in wave 1' + (open ? ' while the firm works through ' + plural(open, 'fix', 'fixes') : '') + '.' : 'No client is ready to invite yet.' };
}
function base(ctx) { return ctx.isSample && S.READING && Object.keys(S.READING).length ? build(ctx, S.READING, 'sample') : build(ctx, NONE, 'rules'); }

// ---------- Text outputs ----------
function planText(ctx, r) {
  const m = r.metrics, L = [];
  L.push('Client import pre-flight: ' + r.firm + ', ' + dlabel(r.asOf));
  L.push('');
  L.push('Ready to invite: ' + m.ready + ' of ' + m.clients + ' clients in ' + plural(m.readyHouseholds, 'household') + ' (' + money(m.aumReady) + ' of ' + money(m.aum) + ' in assets).');
  L.push('Wave 1: ' + m.wave1 + '. Wave 2: ' + m.wave2 + '. Held: ' + m.held + '. Waiting on a fix: ' + m.blocked + '. Waiting on a decision: ' + m.review + '.');
  L.push('A plain import of everyone with an email would send ' + r.naive.invites + ' invites, and ' + r.naive.withProblem + ' of them have a problem.');
  if (r.summary) { L.push(''); L.push(r.summary); }
  if (r.decisions.length) { L.push(''); L.push('Applied from the kickoff notes'); r.decisions.forEach(d => L.push('- ' + d.text + ' (line ' + d.line + ')')); }
  L.push(''); L.push('Advisor desktops');
  r.desktops.forEach(x => L.push('- ' + x.advisor + (x.leaving ? ' (leaving)' : '') + (x.pilot ? ' [wave 1]' : '') + ': ' + plural(x.households, 'household') + ', ' + x.ready + ' of ' + plural(x.clients, 'client') + ' ready, ' + money(x.value)));
  if (r.fixes.length) { L.push(''); L.push('Fix list for the firm'); r.fixes.forEach(f => { L.push(f.title + ' (' + f.n + ')'); f.items.slice(0, 12).forEach(i => L.push('  - ' + (i.name ? i.name + ', ' : '') + i.household + ': ' + i.detail)); if (f.items.length > 12) L.push('  - and ' + (f.items.length - 12) + ' more'); }); }
  if (m.portfolioUnlinked.length) { L.push(''); L.push('Portfolio households with no CRM household'); m.portfolioUnlinked.forEach(p => L.push('- ' + p.id + ' ' + p.name + ', ' + money(p.value))); }
  if (r.questions.length) { L.push(''); L.push('Questions for the firm'); r.questions.forEach((q, i) => L.push((i + 1) + '. ' + q.question)); }
  return L.join('\n') + '\n';
}
function emailText(ctx, r) {
  const m = r.metrics, L = ['Subject: Client import check before invites go out', '', 'Hi,', ''];
  L.push(r.emailIntro || 'I ran your CRM and portfolio exports through our pre-import check. Here is where things stand before any client gets an invite.');
  L.push('');
  L.push('- ' + m.ready + ' of ' + m.clients + ' clients are ready to invite' + (m.wave2 ? ', ' + m.wave1 + ' of them in the first wave' : '') + '.');
  const nf = r.fixes.filter(f => f.id !== 'crm_advisor' && f.id !== 'advisor' && f.id !== 'portfolio');
  if (nf.length) L.push('- ' + plural(nf.reduce((s, f) => s + f.n, 0), 'contact needs', 'contacts need') + ' a fix in the CRM: ' + nf.map(f => f.title.toLowerCase() + ' (' + f.n + ')').join(', ') + '.');
  const dec = r.fixes.filter(f => f.id === 'advisor' || f.id === 'portfolio');
  if (dec.length) L.push('- ' + plural(dec.reduce((s, f) => s + f.n, 0), 'household needs', 'households need') + ' a decision from you: ' + dec.map(f => f.title.toLowerCase() + ' (' + f.n + ')').join(', ') + '.');
  const crm = r.fixes.find(f => f.id === 'crm_advisor'); if (crm) L.push('- ' + plural(crm.n, 'household has', 'households have') + ' a different advisor in the CRM than the one we are using. Updating the CRM keeps the two-way sync from switching them back.');
  if (r.questions.length) { L.push(''); L.push('A few questions:'); r.questions.slice(0, 5).forEach((q, i) => L.push((i + 1) + '. ' + q.question)); }
  L.push(''); L.push('The attached fix list has one row per record. Send it back with the changes and I will rerun the check.');
  return L.join('\n') + '\n';
}
const csvCell = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function fixCsv(r) { const rows = [['Fix', 'Contact ID', 'Name', 'Household', 'Detail', 'Corrected value']]; r.fixes.forEach(f => f.items.forEach(i => rows.push([f.title, i.contact || '', i.name || '', i.household, i.detail, '']))); return rows.map(x => x.map(csvCell).join(',')).join('\n') + '\n'; }
function importCsv(r) { const rows = [['Wave', 'Contact ID', 'First Name', 'Last Name', 'Email', 'Mobile', 'Household', 'Advisor', 'Portfolio Household ID']]; r.contacts.filter(c => c.status === 'ready').sort((a, b) => a.wave - b.wave || (a.advisor < b.advisor ? -1 : a.advisor > b.advisor ? 1 : 0) || (a.household < b.household ? -1 : 1)).forEach(c => rows.push([c.wave, c.id, c.first, c.last, c.email, c.mobile, c.household, c.advisor, c.portfolio])); return rows.map(x => x.map(csvCell).join(',')).join('\n') + '\n'; }

module.exports = { ISSUE, NONE, clean, key, dlabel, money, splitCSV, words, firstKey, prepare, validate, plan, naive, fixes, build, base, tokens, invented, allowedNumbers, mentions, mentionsAdvisor };
