Reference solutions: one known-good output per task. They are never shown to the agent.
`apps/api/src/catalog/suite-selftest.spec.ts` stages each task's fixtures, overlays `files/`, uses `answer.md`
as the final answer and asserts every deterministic grader passes. This proves each task is solvable and
that its graders accept a correct answer (and the fixture-only workspace is rejected).
