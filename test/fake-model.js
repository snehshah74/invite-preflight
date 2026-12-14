'use strict';
// Scripted stand-in for an OpenAI-compatible chat API, for tests. Not a real model.
// It reads everything, searches the portfolio system, checks a draft that has a guessed link, an invented household,
// an unsupported pilot advisor and an invented number, then submits the stored reading plus those same bad items.
const S = require('../lib/sample');
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const draft = Object.assign({}, S.READING, {
  resolutions: S.READING.resolutions.concat([{ household: 'Nguyen, Anh', portfolio_id: 'HH-1045', line: 6 }]),
  holds: S.READING.holds.concat([{ household: 'Smith Household', reason: 'x', line: 5 }]),
  pilot_advisors: S.READING.pilot_advisors.concat([{ advisor: 'Lena Ortiz', line: 2 }]),
  questions: S.READING.questions.concat([{ question: 'Is the Brennan plan worth $9M?' }]),
});
const steps = [[call('a1', 'get_overview', {}), call('a2', 'get_notes', {}), call('a3', 'list_households', {})], [call('a4', 'find_portfolio', { query: 'LQ Family Holdings' })], [call('a5', 'check_plan', draft)], [call('a6', 'submit_plan', draft)]];
function fetchImpl() {
  return async (url, o) => {
    const m = JSON.parse(o.body), nt = m.messages.filter(x => x.role === 'assistant').length;
    return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: steps[Math.min(nt, 3)] } }], usage: { prompt_tokens: 50, completion_tokens: 20 } }) };
  };
}
module.exports = { fetchImpl, draft };
