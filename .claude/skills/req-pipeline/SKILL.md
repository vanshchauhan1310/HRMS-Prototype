---
name: req-pipeline
description: Run a user prompt through the HRMS-Prototype requirements pipeline — req-interpreter → req-gatherer → req-verifier (docs) → req-coder → req-change-guard → req-verifier (code). Use when the user types /req-pipeline <prompt>, or asks to build or change an HRMS feature "through the agents" / "with the requirement agents".
---

# Requirements pipeline

Run the agents **in order**, one at a time, each with the Agent tool. Pass each agent the previous agent's summary plus the user's prompt verbatim (`$ARGUMENTS`, or the user's latest message).

1. **req-interpreter** — "Log and interpret this prompt: <prompt verbatim>".
2. **req-gatherer** — "Turn P-NNN into requirements." (P-id from step 1)
3. **req-verifier**, Mode A — "Doc check: verify REQUIREMENTS.md against all prompts and PLAN.md."
4. **Gate:** if any REQ touched by this prompt still has Open questions or is `draft`, STOP. Ask the user those questions (AskUserQuestion, 1–4 questions). Their answer is a new prompt: restart at step 1 with it.
5. **req-coder** — "Implement REQ-…, REQ-…" (only the `ready` ones from this prompt).
6. **req-change-guard** and **req-verifier** Mode B, in parallel (both read-only on code):
   - req-change-guard — "Change guard for REQ-…; files changed: <list from req-coder>". It sorts every changed hunk into required / supporting / unrequested / conflicting and lists criteria with no change (`missing`).
   - req-verifier Mode B — "Implementation check for REQ-…".
7. If the guard is `not clean` or Mode B sent any REQ back to `in-progress`, run req-coder once more with both lists (remove the unrequested hunks, add the missing ones), then both checks again. After 2 failed rounds, stop and report to the user. If the guard asks whether a side change was wanted, ask the user instead of deciding.

Finish with a short report to the user: what was understood, REQs and their final status, files changed, the change guard's verdict, test results, and open questions.

If the user says "only requirements" / "don't code yet", stop after step 3.
