# Controlled baseline-versus-optimized procedure

This evaluator-only procedure produces comparable run records for
`pr-1842-checkout-api-deployment` without using live provider state. It measures quality first and
efficiency second. No runs have been performed; this package contains no measured savings.

## 1. Freeze the comparison

Record the following before either mode runs:

- benchmark ID, fixture version, selected level, and flagship repository commit;
- model provider, model ID/version, sampling settings, and token budget;
- host ID/version and raw file-tool versions;
- canonical agent definition version, build ID, and prepared instance ID;
- shared task instructions, timeouts, tool-call limits, tool-output limits, and cache policy;
- resolved capability IDs, versions, and binding modes for optimized execution; and
- the materialized `workspaceDigest` and repository base commit.

Use the same model, shared instructions, task, artifact set, budgets, tool-call limits, and host for
both modes. Capability-specific routing instructions may exist only in optimized mode and remain
part of its measured model input.

## 2. Materialize a participant workspace

From the flagship repository root, create a fresh workspace for every run:

```powershell
node scripts/materialize-evaluation.mjs --level L1 --destination <new-directory-outside-this-repository>
```

The materializer:

1. reads the level manifests in `evaluations/pr-1842-checkout-api-deployment.yaml` and resolves
   the selected level through its `extends` chain;
2. copies only the resolved participant artifacts from
   `evaluations/pr-1842-checkout-api-deployment/scenario/` into `<destination>/scenario/`,
   restoring the workspace names of files stored with a `.fixture` suffix;
3. refuses a non-empty destination or one inside this repository or any other Git working tree,
   including other checkouts of this repository, so the evaluator package and benchmark manifest
   are never reachable from the participant workspace;
4. materializes real Git state in `scenario/repository`: it initializes a repository with Git
   configuration, attributes, and ignore rules isolated from system and user settings,
   reverse-applies `scenario/pr/pr-1842.diff`, commits that base with the fixture-only identity
   and timestamp from the manifest, verifies the deterministic base commit, then applies the patch
   forward so the pull request is the uncommitted working-tree change, and verifies every
   participant file is byte-identical to its stored fixture; and
5. prints the level, base commit, participant file digests, and `workspaceDigest`.

Never copy `evaluator/`, the benchmark manifest, or a previous run result into a participant
workspace. Open only `<destination>` in the host and start a fresh model session with no
conversation history.

Level L3 supplies `scenario/provider/azure-deployment-state.json` to a fixture-backed, read-only
evaluation seam. It must never contact a live subscription or request credentials.

## 3. Run the two modes

### Baseline

- Use the host's general agent with the same model, shared task, and limits as optimized mode.
- Do not use the Developer Optimization Agent or any optimization capability binding.
- Permit ordinary list, search, and raw file reads.
- Permit native image input only if the same host feature is available to optimized mode.
- Do not use summaries or cached conclusions from another run.

### Optimized

- Use a prepared Developer Optimization Agent instance whose recorded readiness is `READY`.
- Enable only capabilities available at the selected level.
- Let routing choose capabilities when useful; do not force every available capability to run.
- Permit raw reads as an explicit fallback and record each fallback and its reason.
- Capture capability identity, version, binding mode, invocation outcome, and material returned to
  the model.

The checked-in agent definition composes all seven L3 capabilities. This repository does not yet
prepare level-scoped L1 or L2 instances. Until it does, restrict the host's enabled tools to the
selected level's capabilities and record the restriction mechanism in the frozen comparison. An
optimized run that can invoke a capability outside its level is a protocol violation.

Start task duration when the prompt is dispatched and stop when the final submission is received.
Record Prepare duration separately; do not include it in task duration. Capability invocation
latency during the task remains included.

## 4. Capture one run record

Persist each attempt against `evaluator/run-record.schema.json`. Baseline records set `agent` to
`null` and contain no capability invocations. Both runs in a pair must record the same
`workspaceDigest`. Preserve provider-reported token fields without rewriting their semantics:

- model input and output tokens;
- cache-read and cache-write tokens, when available;
- raw tool and capability calls;
- raw material bytes and tokenizer-estimated tokens returned to the model;
- duration, retries, errors, and fallback-to-raw behavior;
- capability-provided estimated context tokens avoided, estimator ID, and estimator version.

Use `null`, not `0`, when a provider does not expose a token or cache field. A missing structured
submission is an incomplete run.

Store run records outside participant workspaces. Commit run records or comparisons to this
repository only through a separate reviewed change after genuine paired runs complete.

## 5. Evaluate quality

After the run ends, expose the submission to the evaluator together with
`evaluator/ground-truth.json` and `evaluator/rubric.json`.

1. Validate the JSON submission against `scenario/submission.schema.json`.
2. Evaluate every correctness and completeness criterion independently as `pass`, `fail`, or
   `not-observed`.
3. Evaluate exact fields and evidence paths mechanically.
4. Evaluate required facts and prohibited claims against both the structured result and the
   accompanying report.
5. Preserve criterion-level results. Do not collapse them into a single agent score.

Score quality before comparing tokens or duration. An efficiency improvement does not compensate
for a quality-gate failure.

## 6. Produce a validated comparison

Run at least five fresh baseline/optimized pairs per level for any result described as
**validated**. Fewer pairs may be labeled **exploratory** only. Alternate order by pair
(`baseline -> optimized`, then `optimized -> baseline`) and use a fresh cache namespace for every
run unless the provider cannot support that; record any deviation.

For completed pairs, report:

- criterion pass rates and quality-gate pass rate by mode;
- completion, error, retry, and fallback-to-raw rates by mode;
- median model input, output, and total tokens by mode;
- median duration, tool calls, capability calls, and raw material considered by mode;
- median paired absolute and percentage changes.

Validated input-token reduction for pair `p` is:

`baseline.modelInputTokens[p] - optimized.modelInputTokens[p]`

The percentage reduction is that difference divided by the baseline value. Compute it only when
both values are available and the baseline value is nonzero. Use the provider's documented input
token semantics consistently and report cache fields separately.

Claim that optimization maintained quality only when:

- optimized quality-gate pass rate is not below baseline;
- optimized completion rate is not below baseline; and
- optimized introduces no prohibited claim absent from baseline.

## 7. Keep estimates and validation distinct

`estimatedContextTokensAvoided` is production-style capability telemetry. It must carry estimator
identity/version and remains labeled **estimated**.

`validatedMedianInputTokenReduction` is benchmark output derived from completed controlled pairs.
Leave validated fields absent until runs occur. Never copy an estimate into a validated field.

## Deterministic failure behavior

- Missing required fixture artifact: stop the run as `blocked` with the missing path.
- Required capability unavailable in optimized mode: record the error, use raw access only when
  policy permits, and record the fallback.
- Invalid capability output: record an error; do not replace it with a success-shaped empty result.
- Live-provider request or credential prompt: abort the run as a protocol violation.
