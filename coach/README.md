# Sgt. Iron AI Coach

An AI coach that answers questions about your plan, swaps exercises around pain and explains the app's decisions. It is built with retrieval (RAG) first and fine-tuning later.

## The core rule: the model proposes, the engine decides

The coach never changes the plan directly. It returns a structured answer (`reply`, `citations`, `actions`), and every action passes through the same safety engine that builds the plan (`js/engine/planner.js`, `injury.js`, `calc.js`). A suggested exercise that loads a problem area, or a goal faster than the safe pace, is rejected no matter what the model says. See `evals/grade.mjs` for the answer format.

## How a question flows

1. The app sends the question with a trimmed profile (level, problem areas, equipment, dumbbells, focus, minutes, days per week) and active pain reports. No name, weight, weigh-ins, pain notes or Fitbit data.
2. `api/coach.js` (Vercel) checks the access code and the calling site, then calls `askCoach()` in `core.mjs`.
3. `core.mjs` retrieves the 6 most relevant knowledge chunks and asks Claude (`claude-opus-5-5`, low effort) for an answer in a fixed JSON format (structured outputs).
4. `safety.mjs` checks every proposed action with the planner's own rules and drops anything unsafe. The app runs the same check again on the device, with the full profile, before applying anything.

Nothing is stored or logged on the server.

## What's here

| Path | What it does |
|---|---|
| `kb/rules.md` | Hand-written safety and plan rules, one chunk per `##` section |
| `kb/build.mjs` | Builds the knowledge base: the rules plus one chunk per exercise, generated from `js/data/exercises.js` so it can't drift |
| `retrieve.mjs` | Baseline keyword retriever (BM25), no dependencies |
| `evals/cases.json` | 21 test questions: swaps, pain, red flags, goals, plan explanations, form |
| `evals/grade.mjs` | Grades a coach answer against the safety engine and each case's expectations |
| `evals/run.mjs` | Retrieval score (recall@5), and answer grading when given a file of answers |
| `safety.mjs` | The safety gate shared by the server, the grader and (soon) the app |
| `core.mjs` | Retrieval, prompt, Claude call, safety gate |
| `../api/coach.js` | Vercel function: access code, allowed sites, rate limit, errors |
| `evals/live.mjs` | Runs all eval questions through the real coach and grades the raw answers (costs API credit) |

```bash
npm run coach:kb                      # build coach/kb/chunks.jsonl
npm run coach:eval                    # retrieval score per case
node coach/evals/run.mjs answers.json # also grade coach answers
npm run coach:live                    # real coach on every eval question (needs ANTHROPIC_API_KEY)
```

## Baseline

Keyword retrieval finds **58.7%** of the relevant chunks in its top 5. It misses paraphrases ("arm goes numb" vs "numbness", "barely losing weight" vs "food does most of the work"). That gap is what semantic (embedding) retrieval has to close. Don't tune `rules.md` to the eval questions; add new questions instead.

## Roadmap

1. ~~Knowledge base, baseline retriever, eval set~~
2. ~~Coach backend: Vercel endpoint, retrieval, structured answers, safety gate~~ (live eval pending an API key; target 100% on safety checks)
3. Better retrieval (semantic + keyword); target ≥ 90% recall@5
4. In-app chat with Sgt. Iron, plus a choice of what profile data is sent
5. Fine-tune a small model on reviewed coach answers for voice and format, compared against step 3 on the same evals

## Deploying on Vercel

1. vercel.com → **Add New → Project** → import `Iron-Form-Fitness` from GitHub → **Deploy** (no settings to change).
2. Project → **Settings → Environment Variables**, add:
   - `ANTHROPIC_API_KEY`: your Claude API key
   - `COACH_ACCESS_CODE`: a long random passcode you make up (the app asks for it once)
   - `ALLOWED_ORIGINS`: `https://nami1000.github.io`
3. **Deployments → Redeploy** so the variables take effect.
4. Test: `curl -X POST https://<project>.vercel.app/api/coach -H 'content-type: application/json' -H 'x-coach-code: <code>' -d '{"question":"How do I do a dead bug?","profile":{"level":1}}'`
