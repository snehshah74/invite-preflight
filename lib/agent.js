'use strict';
// The agent plays the implementation lead in the week before client invites go out. Code has already checked every
// contact and matched what it could by name. The agent reads the firm's kickoff notes and turns them into decisions
// code can't make: which system to trust for advisors, whose book moves where, which households to hold, which
// look-alike portfolio household belongs to whom, and who goes in the first wave. Every decision must cite a note
// line that names what it is about; validate() drops anything else. It checks its draft with check_plan, fixes what
// was rejected, then submits. Counts, waves, the fix list and the import file all come from code.
const { makeClient } = require('./llm'); const D = require('./domain');

const LINE = { type: 'integer', description: 'The note line this rests on' };
const DRAFT = {
  advisor_source: { type: 'object', description: 'Which system wins when the CRM and portfolio system name different advisors, if the notes say', properties: { source: { type: 'string', enum: ['portfolio', 'crm'] }, line: LINE } },
  reassign: { type: 'array', description: 'Advisor changes the notes ask for. Use from_advisor to move a whole book, or household for one household.', items: { type: 'object', properties: { from_advisor: { type: 'string' }, household: { type: 'string' }, to_advisor: { type: 'string' }, line: LINE }, required: ['to_advisor', 'line'] } },
  holds: { type: 'array', description: 'Households the notes say not to invite now', items: { type: 'object', properties: { household: { type: 'string', description: 'CRM household name, exactly as listed' }, reason: { type: 'string' }, line: LINE }, required: ['household', 'line'] } },
  resolutions: { type: 'array', description: 'Portfolio links for households code could not match, when a note line settles it', items: { type: 'object', properties: { household: { type: 'string' }, portfolio_id: { type: 'string' }, line: LINE }, required: ['household', 'portfolio_id', 'line'] } },
  pilot_advisors: { type: 'array', description: 'Advisors whose clients go in wave 1, if the notes say', items: { type: 'object', properties: { advisor: { type: 'string' }, line: LINE }, required: ['advisor', 'line'] } },
};
const QUESTION = { type: 'object', properties: { question: { type: 'string' }, lines: { type: 'array', items: { type: 'integer' } } }, required: ['question'] };

const TOOLS = [
  { name: 'get_overview', description: 'The firm, the advisor roster with status, counts from the code checks (clients, ready, waiting on a fix, waiting on a decision), the fix list sizes, and what a plain import of every contact with an email would do.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_notes', description: 'The implementation lead\'s kickoff notes, one numbered line each.', input_schema: { type: 'object', properties: {} } },
  { name: 'list_households', description: 'Client households that need a decision (advisor conflict, leaving advisor, unknown advisor, look-alike or missing portfolio household), with their CRM advisor, portfolio candidates and members. Use filter "all" for every client household.', input_schema: { type: 'object', properties: { filter: { type: 'string', enum: ['decisions', 'all'] } } } },
  { name: 'find_portfolio', description: 'Search the portfolio system\'s households by any word in the household name or account registrations. Use it when a note names a portfolio household that is not a candidate.', input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { name: 'check_plan', description: 'Checks a draft of decisions. Returns what was rejected and why, and the counts the plan would give.', input_schema: { type: 'object', properties: DRAFT } },
  { name: 'submit_plan', description: 'Submit once, at the end. Same fields as check_plan plus "questions" for the firm, an "email_intro" of one or two sentences to the firm\'s contact, and a one to three sentence "summary".', input_schema: { type: 'object', properties: Object.assign({}, DRAFT, { questions: { type: 'array', items: QUESTION }, email_intro: { type: 'string' }, summary: { type: 'string' } }) } },
];

const SYSTEM = `You are the implementation lead getting a wealth management firm ready to invite its clients to a new branded client app. Before any invite goes out, each client must have their own valid email, sit on the right advisor's desktop, and be linked to the right household in the portfolio system, or they open the app to an empty or wrong portfolio screen.

Code has already checked every contact and linked every household it could by name. Your job is the part code can't do: read the firm's kickoff notes and turn them into decisions.
- advisor_source: if the notes say which system to trust when the CRM and portfolio system name different advisors.
- reassign: advisor changes the notes ask for, such as a retiring advisor's book moving to someone.
- holds: households the notes say not to invite now.
- resolutions: a portfolio link for a household code could not match, only when a note line settles which portfolio household it is. Use find_portfolio when a note names one by a different name.
- pilot_advisors: whose clients go first, if the notes say.
Then write questions for the firm about anything still open, a short email opening to the firm's contact, and a short summary.

Rules:
- Every decision cites the note line it rests on, and that line must name the household or advisor. If no line settles something, do not decide it: ask the firm instead. Linking the wrong portfolio household would show one client another client's money.
- Use household names, advisor names and portfolio ids exactly as the tools give them.
- Use only numbers and dates that appear in the tool results or the notes. Code fills in every count.
- Call check_plan before you submit and fix anything it rejected.
- Plain language, no exclamation marks, no promises. Finish by calling submit_plan once.`;

function runTool(name, input, ctx) {
  input = input || {};
  if (name === 'get_overview') {
    const r = D.build(ctx, D.NONE, 'rules'), m = r.metrics;
    return { firm: ctx.firm, as_of: ctx.asOf, advisors: ctx.advisors.map(a => ({ name: a.name, rep_code: a.rep, status: a.status })), crm_contacts: m.contacts, households: m.households, client_households: m.clientHouseholds, clients: m.clients,
      ready_now: m.ready, waiting_on_a_fix: m.blocked, waiting_on_a_decision: m.review, not_invited: m.excluded, households_needing_a_decision: m.decisionHouseholds, assets_total: D.money(m.aum), assets_ready: D.money(m.aumReady),
      fix_list: r.fixes.map(f => ({ fix: f.title, count: f.n })), plain_import: { invites: r.naive.invites, with_a_problem: r.naive.withProblem, problems: r.naive.kinds.map(k => k.n + ' ' + k.text) },
      portfolio_households_with_no_crm_match: m.portfolioUnlinked.map(p => p.id + ' ' + p.name) };
  }
  if (name === 'get_notes') return { lines: ctx.lines };
  if (name === 'list_households') {
    const pl = D.plan(ctx, null), all = input.filter === 'all';
    return { households: pl.hh.filter(h => h.isClient && (all || h.issues.length)).slice(0, 80).map(h => ({ household: h.id, crm_advisor: h.crmAdvisorName, portfolio: h.portfolio || null, portfolio_advisor: h.portfolioAdvisor || null, issues: h.issues.map(i => D.ISSUE[i].label), candidates: h.candidates.map(c => ({ id: c.id, name: c.name, advisor: c.advisor })), members: ctx.contacts.filter(c => key(c.household) === key(h.id)).map(c => c.name + ' (' + c.type + ')') })) };
  }
  if (name === 'find_portfolio') {
    // Rank by how much of the query each household's name and registrations contain, the whole phrase first.
    const raw = String(input.query || '').toLowerCase().trim(), q = [...new Set(D.words(raw).concat(raw.split(/\s+/).filter(w => w.length >= 2)))];
    const scored = ctx.portfolios.map(p => { const txt = (p.name + ' ' + p.accounts.map(a => a.reg).join(' ')).toLowerCase(); return { p, s: (raw && txt.includes(raw) ? 100 : 0) + q.filter(w => txt.includes(w)).length + (D.words(raw).some(w => txt.includes(w)) ? 10 : 0) }; }).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
    return { matches: scored.slice(0, 8).map(({ p }) => ({ id: p.id, name: p.name, advisor: p.advisor, registrations: p.accounts.map(a => a.reg), linked_to: (ctx.households.find(h => h.codeMatch === p.id) || {}).id || null })) };
  }
  if (name === 'check_plan') {
    const r = D.build(ctx, input, 'agent'), m = r.metrics;
    return { rejected: r.rejected, applied: r.decisions.map(d => d.text + ' (line ' + d.line + ')'), ready: m.ready, wave_1: m.wave1, wave_2: m.wave2, held: m.held, waiting_on_a_fix: m.blocked, waiting_on_a_decision: m.review, still_open: r.households.filter(h => h.isClient && !h.held && h.issues.length).map(h => h.id + ': ' + h.issues.map(i => D.ISSUE[i].label).join(', ')) };
  }
  return { error: 'Unknown tool.' };
}
const key = D.key;
const describe = (n, i, o) => n === 'get_overview' ? 'Read the checks: ' + o.ready_now + ' of ' + o.clients + ' clients ready before the notes, ' + o.households_needing_a_decision + ' households need a decision'
  : n === 'get_notes' ? 'Read ' + o.lines.length + ' note lines'
  : n === 'list_households' ? 'Listed ' + o.households.length + ' households'
  : n === 'find_portfolio' ? 'Searched the portfolio system for "' + String(i.query || '').slice(0, 40) + '": ' + o.matches.length + ' found'
  : n === 'check_plan' ? 'Checked a draft: ' + o.applied.length + ' decisions applied, ' + o.rejected.length + ' rejected, ' + o.ready + ' clients ready' : n;

async function runAgent(o) {
  const ctx = o.ctx, client = o.client || makeClient(o.llm, { fetchImpl: o.fetchImpl, sleep: o.sleep }), maxTurns = o.maxTurns || 12;
  client.start(SYSTEM, TOOLS, 'Firm: ' + ctx.firm + ', ' + ctx.asOf + '. ' + ctx.contacts.length + ' CRM contacts, ' + ctx.portfolios.length + ' portfolio households, ' + ctx.advisors.length + ' advisors, ' + ctx.lines.length + ' note lines.\n\nRead the overview, the notes and the households that need a decision, check your draft, then submit it.');
  const trace = [], usage = { input: 0, output: 0 }; let sub = null;
  for (let t = 0; t < maxTurns && !sub; t++) {
    if (t === maxTurns - 2) client.nudge('You are almost out of turns. Call submit_plan now with your best draft.');
    const x = await client.step(); usage.input += x.usage.input; usage.output += x.usage.output;
    if (!x.calls.length) { client.nudge('Call a tool. When you are done, call submit_plan.'); continue; }
    const results = [];
    for (const c of x.calls) {
      if (c.name === 'submit_plan') { sub = c.input || {}; trace.push({ tool: 'submit_plan', note: 'Plan submitted' }); results.push({ id: c.id, content: 'Received.' }); continue; }
      const out = runTool(c.name, c.input || {}, ctx); trace.push({ tool: c.name, note: describe(c.name, c.input || {}, out) }); results.push({ id: c.id, content: JSON.stringify(out).slice(0, 16000) });
    }
    client.addResults(results);
  }
  if (!sub) { const b = D.build(ctx, D.NONE, 'rules'); b.note = 'The agent did not finish, so this is the code check without the notes.'; return { result: b, trace, usage }; }
  return { result: D.build(ctx, sub, 'agent'), trace, usage, model: client.label };
}

module.exports = { TOOLS, SYSTEM, runTool, runAgent };
