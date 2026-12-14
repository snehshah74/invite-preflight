# Client import pre-flight

For the implementation lead launching a branded client app at a wealth management firm. Before the first invite goes out, the firm's client roster has to come out of the CRM, match the right household in the portfolio system and land on the right advisor's desktop. Exports rarely line up: spouses share one email, a CPA's address sits on three clients, an advisor is retiring, a household goes by a trust name in one system and a surname in the other. This agent checks the exports against each other and against your kickoff notes, and hands back the invite waves, the import file and a fix list for the firm.

Give it four things:
- **CRM contacts:** one row per contact (first and last name, household, type, email, mobile, advisor, birth year). A Redtail or Wealthbox export works after renaming columns, if needed.
- **Portfolio accounts:** one row per account (household id and name, registration, rep code, value). An Orion, Addepar or Black Diamond export works the same way.
- **Advisor roster:** advisor, email, rep code, status.
- **Kickoff notes:** your own notes from the kickoff call and emails, one per line.

It returns:
- **Ready to invite:** each client contact that passed every check, in waves (a pilot wave first when the notes name one), with the portfolio household to link.
- **Decisions from the notes:** advisor reassignments, holds, links between households the names alone can't make, the pilot group, and which system wins when the CRM and portfolio system disagree. Each one cites the note line it rests on.
- **Fix list for the firm:** grouped by kind of fix (missing or invalid email, shared email, duplicate contact, advisor to confirm, portfolio to link, CRM advisor to update), as a CSV to send.
- **Advisor desktops:** households, ready clients and assets per advisor.
- **Questions for the firm**, a **cover email draft** and a plain-text **plan** to copy or download.

## How the agent works
Code does the checks: it parses the exports, works out each household's advisor from its portfolio rep codes, flags prospects, former clients, the deceased, minors, duplicates (with nicknames), missing, invalid and shared emails, links CRM households to portfolio households by surname and first name when only one fits, and counts everything.

The agent has six tools: `get_overview`, `get_notes`, `list_households`, `find_portfolio`, `check_plan` and `submit_plan`. It reads the notes and the households code couldn't settle, looks up portfolio candidates, drafts its decisions, checks them, fixes what was rejected, then submits.

The server rebuilds the plan from the submission. A decision has to cite a note line, and that line has to name the household or advisor it acts on. A link to a portfolio household that another household already holds, a reassignment to an advisor who isn't on the roster or is leaving, or a number in the summary, email or questions that isn't in the data or the notes is dropped and listed under "Checks". Every count and dollar figure comes from code.

With no model key it still works: the sample shows a stored agent reading, and any other data gets the code checks without the notes.

## Try it
`demo/` holds a made-up firm, Kestrel Bay Wealth: 117 CRM contacts in 55 households, 49 portfolio households worth $85.15M, 5 advisors (one retiring), and 12 kickoff note lines. All names are invented and every email is on a reserved example domain. The page loads it by default.

On the sample:
- **Importing everyone with an email** sends 107 invites, and 59 of them have a problem: prospects, former clients and the deceased, children, shared logins, bad addresses, the wrong advisor's desktop, empty portfolio screens and households the firm asked to hold.
- **Code checks alone** clear 51 clients ($45.59M) and leave 18 households waiting on a decision.
- **Checks plus the notes** clear 74 of 96 clients ($72.51M), 37 of them in the pilot wave, hold the two households the firm named, and leave 3 households (two Nguyen, one Ferreira) as questions for the firm.

```
npm test           # 22 check tests, 18 agent tests, no network
npm start          # http://localhost:3000
```
To run the agent locally, set a key first: `GEMINI_API_KEY=... npm start` (or `GROQ_API_KEY`). Both have free tiers.

## Deploy on Cloudflare
```
npm run build
npx wrangler secret put GEMINI_API_KEY     # or GROQ_API_KEY
npx wrangler secret put ACCESS_CODE        # optional, gates agent runs
npx wrangler deploy
```
The Worker serves the page from `docs/` and the agent at `/api/agent`. Optional vars: `LLM_PROVIDER`, `LLM_MODEL`, `ALLOWED_ORIGIN`, `RUNS_PER_HOUR` (default 12 per address). Keys are never committed; see `.env.example`. The `docs/` folder also works on GitHub Pages; set `apiBase` in `docs/config.js` to the Worker's address to run the agent from there.

## Limits
- It prepares the import for the implementation lead. It doesn't import anyone, send invites or contact the firm.
- Column names are matched loosely. An export with very different headers may need renaming first.
- Household links rest on names and the notes. It doesn't see account numbers, tax ids or anything else that would prove two records are the same people.
- Client data in a real run goes to the model provider you configure. Use the code checks alone (no key) if the firm hasn't approved that.
