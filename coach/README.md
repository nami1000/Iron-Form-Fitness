# Sgt. Iron AI Coach

An AI coach that answers questions about your plan, swaps exercises around pain and explains the app's decisions. It is built with retrieval (RAG) first and fine-tuning later.

## The core rule: the model proposes, the engine decides

The coach never changes the plan directly. It returns a structured answer (`reply`, `citations`, `actions`), and every action passes through the same safety engine that builds the plan (`js/engine/planner.js`, `injury.js`, `calc.js`). A suggested exercise that loads a problem area, or a goal faster than the safe pace, is rejected no matter what the model says. See `evals/grade.mjs` for the answer format.

## What's here (step 1: knowledge and measurement)

| Path | What it does |
|---|---|
| `kb/rules.md` | Hand-written safety and plan rules, one chunk per `##` section |
| `kb/build.mjs` | Builds the knowledge base: the rules plus one chunk per exercise, generated from `js/data/exercises.js` so it can't drift |
| `retrieve.mjs` | Baseline keyword retriever (BM25), no dependencies |
| `evals/cases.json` | 21 test questions: swaps, pain, red flags, goals, plan explanations, form |
| `evals/grade.mjs` | Grades a coach answer against the safety engine and each case's expectations |
| `evals/run.mjs` | Retrieval score (recall@5), and answer grading when given a file of answers |

```bash
npm run coach:kb                      # build coach/kb/chunks.jsonl
npm run coach:eval                    # retrieval score per case
node coach/evals/run.mjs answers.json # also grade coach answers
```

## Baseline

Keyword retrieval finds **58.7%** of the relevant chunks in its top 5. It misses paraphrases ("arm goes numb" vs "numbness", "barely losing weight" vs "food does most of the work"). That gap is what semantic (embedding) retrieval has to close. Don't tune `rules.md` to the eval questions; add new questions instead.

## Roadmap

1. ~~Knowledge base, baseline retriever, eval set~~ (this step)
2. Embedding + keyword hybrid retrieval; target ≥ 90% recall@5
3. Coach backend: one endpoint, LLM with retrieval and the structured answer format, actions validated by the engine; target 100% on safety checks
4. In-app chat with Sgt. Iron, plus a choice of what profile data is sent
5. Fine-tune a small model on reviewed coach answers for voice and format, compared against step 3 on the same evals
