# Contributor and agent guidance

For behavior changes, first locate the controlling contract and record the proposed specification
delta and concrete acceptance examples in the change; then implement and verify against them. Keep
documentation, examples, and operational guidance current in the same PR. For internal-only
changes, explain why observable behavior is unchanged.

Identify affected owners and versions for cross-repository changes; capability and Platform
contracts remain owned upstream. Do not edit generated outputs by hand. Follow the
[behavior specification and checks](./README.md#behavior-specification) and the existing
[build and test guidance](./README.md#build-test-and-check). Report evidence, gaps, and any
unverified behavior without presenting a proposal as an approved decision.

## Proposed documentation-impact rule (local mapping only)

Owner: Developer Optimization Agent maintainers (@ashergarland). The proposed
[local map](./.github/documentation-impact.json) associates literal files and directory prefixes
(ending in `/`) with exact Markdown guides:

- Agent selection, instructions, routing, workflows and mutation policy map to the current
  [README contract](./README.md#behavior-specification).
- The evaluation manifest, materializer, evaluator package and harness checks map separately to
  the [evaluation run procedure](./evaluations/pr-1842-checkout-api-deployment/evaluator/run-procedure.md).
- Offline Vision evaluation checks map to the
  [Vision evaluation guidance](./evaluations/vision-routing-evaluation.md).

Proposed rule: a change to a mapped path without its corresponding guide change should receive an
advisory finding for human review, not block merging. A generic README edit does not satisfy the
evaluation mappings. A guide change supplies review evidence, not proof of semantic correctness;
reviewers must assess the actual impact. Explain internal-only changes in the PR without suppressing
mapped findings. Unmapped changes still need human documentation-impact review.

Acceptance examples (proposed, not results from an installed checker):

| Changed paths | Expected review evidence |
| --- | --- |
| `routing/workflows.yaml` and `README.md` | Routing guide is present; review its accuracy. |
| `instructions/agent.md` or `workflows/image-screenshot-investigation.yaml`, without `README.md` | Advisory finding for routing/workflow/mutation policy. |
| `scripts/materialize-evaluation.mjs` and `evaluations/pr-1842-checkout-api-deployment/evaluator/run-procedure.md` | Harness guide is present; review its accuracy. |
| `tests/evaluation-benchmark.test.mjs` and only `README.md` | Advisory finding remains for the harness guide. |
| `tests/vision-routing-evaluation.test.mjs` and `evaluations/vision-routing-evaluation.md` | Vision evaluation guide is present; review its accuracy. |
| `tests/vision-routing-evaluation.test.mjs` and only `README.md` | Advisory finding remains for Vision evaluation guidance. |
| `scripts/build-agent.mjs` alone | No mapped finding; build contracts still require human review. |

This PR changes only contributor guidance and declarative mapping, not agent or harness behavior.
No checker or workflow is installed here, and no integration pass is claimed. Platform owns the
shared checker contract ([pilot #37](https://github.com/ashergarland/agent-tool-platform/pull/37),
[consumer extension #39](https://github.com/ashergarland/agent-tool-platform/pull/39)); the coordinator
will attach the workflow after verifying an immutable Platform commit. No Platform revision is
selected by this mapping.
