# Developer Optimization Agent

Developer Optimization Agent is a reusable Agent Tool Platform composition for software-engineering
work. Its thesis is simple: prefer specialized, bounded, evidence-preserving representations before
loading expensive raw context, while preserving task quality and falling back to raw evidence when
the optimized view is insufficient.

This repository is an **agent composition**. It defines purpose, behavior, capability selection,
routing policy, workflows, and evaluation source. It is not an MCP server, Runtime, Capability
Registry, Agent Kit, Prepare implementation, Agent Instance, or telemetry system.

## Behavior specification

This specification describes the reviewed base `0e2babb80695df2e3e84b4bf7c2df857eca3b4f9`.
Rules marked **supported** describe repository policy and checked-in evidence, not guaranteed host
execution. **Proposed** behavior needs a separate decision and implementation. An **unresolved**
item is not an approved product decision. The [shared standards issue](https://github.com/ashergarland/agent-tool-platform/issues/34)
is a coordination reference, not a dependency on unpublished standards.

The purpose is evidence-preserving developer assistance, not context reduction at the expense of
correctness. This repository owns composition and routing intent; Platform owns build, registry,
preparation and adapter contracts, and each capability owner owns its implementation, permissions,
and tool contract. No capability implementation is specified here.

### Coverage map

| Public surface and owner | Controlling source | Representative checks | Gap |
| --- | --- | --- | --- |
| Composition, this repository | [`agent.yaml`](./agent.yaml), [`instructions/agent.md`](./instructions/agent.md) | [source validation and build tests](./tests/build-agent.test.mjs) | Build does not establish a running instance. |
| Routing and six outcomes, this repository | [`routing/workflows.yaml`](./routing/workflows.yaml), [`workflows/`](./workflows/) | [routing and workflow policy tests](./tests/developer-optimization.test.mjs) | Policy is not runtime-enforced; no host routing trace. |
| Resolved capabilities and adapter, Platform and capability owners | [`agent.lock`](./agent.lock), [MCP configuration](./.vscode/mcp.json), [build script](./scripts/build-agent.mjs) | [profile, adapter and offline preparation tests](./tests/developer-optimization.test.mjs), [determinism tests](./tests/build-agent.test.mjs) | Compatibility and generated launch configuration do not prove installation, readiness, or execution. |
| Evaluation, this repository | [manifest](./evaluations/pr-1842-checkout-api-deployment.yaml), [run procedure](./evaluations/pr-1842-checkout-api-deployment/evaluator/run-procedure.md) | [benchmark tests](./tests/evaluation-benchmark.test.mjs) | No recorded paired runs, host traces, or measured savings. |

#### DEVOPT-COMP-001 — Composition and roles

**Supported.** For a software-engineering task, select only relevant capabilities after establishing
the decision and evidence required. The seven roles are AST Summarizer (code structure and local
dependencies), Git Optimizer (bounded changes), Data Cruncher (logs and structured data), Doc RAG
(documentation retrieval), Document Optimizer (progressive PDF/DOCX representations), Vision
(visual evidence and OCR), and Azure (provider state). See [role and route definitions](./routing/workflows.yaml)
and [capability selections](./agent.yaml). Capability setup and permissions are prerequisites; a
failed or unavailable capability is not evidence that it ran. Report the limitation and use
sufficient authorized raw evidence where available. Selection itself does not mutate anything;
actual calls have capability-specific effects. Example: a code review starts with bounded Git
evidence, adds AST orientation if needed, and does not mechanically invoke all seven. The
[composition tests](./tests/developer-optimization.test.mjs) check identities and profiles, not
the quality of a live response.

#### DEVOPT-ROUTE-001 — Routing, evidence, and escalation

**Supported policy.** Narrow scope first, preserve source, scope and freshness for material claims,
distinguish observation from inference, and progressively inspect targeted raw/native evidence
when compact output is incomplete, conflicting, stale, or ambiguous. Stop when the conclusion is
supported and remaining uncertainty is explicit. Applies to investigations with accessible evidence;
reads and capability-specific derived artifacts can have effects as described by their contracts.
If decisive evidence is unavailable, state that rather than asserting a conclusion. Example: a
summary omits a changed condition, so inspect that raw diff region and cite the compared revisions.
See [agent instructions](./instructions/agent.md), [routing policy](./routing/workflows.yaml),
and [policy tests](./tests/developer-optimization.test.mjs). These test policy structure, not
actual decisions by a host.

#### DEVOPT-MUT-001 — Authorization and side effects

**Supported policy.** Investigate read-only by default. A mutation requires an explicit user request,
an authorizing selected profile, satisfied prerequisites, and confirmation of the intended effect;
prefer a preview or plan where available. Failure of any condition means do not mutate; report what
is missing. For example, a request to diagnose a deployment is not permission to change it, and
the selected Azure profile is read-only. Vision's selected profile has `artifact-write` permission:
local execution does **not** make it read-only. Derived artifacts are subject to the same agent
authorization conditions and capability contract; do not modify the source image. See
[instructions](./instructions/agent.md), [image workflow](./workflows/image-screenshot-investigation.yaml),
[Azure route](./routing/workflows.yaml), [locked permissions](./agent.lock), and
[safe-profile tests](./tests/developer-optimization.test.mjs). Host enforcement of authorization
is not demonstrated here.

#### DEVOPT-FLOW-001 — Workflow outcomes

**Supported policy, not executable orchestration.** The following outcomes apply when the relevant
task and evidence are available. The [routing policy](./routing/workflows.yaml) and each linked
workflow specify the prerequisites, progression, fallback and evidence. All begin read-only and
follow DEVOPT-MUT-001; if the stopping condition cannot be met, report the missing or conflicting
evidence instead of inventing an outcome. The [workflow tests](./tests/developer-optimization.test.mjs)
verify required policy fields, not end-to-end execution.

| Workflow | Acceptance example and stopping outcome | Failure and recovery |
| --- | --- | --- |
| [PR/commit review](./workflows/pr-commit-review.yaml) | A finding cites the compared revisions and changed region; stop with supported findings and non-findings. | If the summary cannot verify an edge case, inspect the targeted diff and source. |
| [Codebase understanding](./workflows/codebase-subsystem-understanding.yaml) | Trace entry points and dependencies to explain the requested boundary. | If structure and docs omit control flow, inspect targeted implementation. |
| [Deployment diagnosis](./workflows/failing-deployment-diagnosis.yaml) | Correlate revision, configuration, symptoms and provider evidence into a supported causal chain and bounded remediation. | Label provider evidence live, mocked, stale, or unavailable; inspect targeted raw evidence when needed. |
| [Large data](./workflows/large-data-investigation.yaml) | Report filters, time range, counts and records supporting or rejecting a hypothesis. | If reduction hides ordering or a value, inspect the smallest raw range and preserve offsets or timestamps. |
| [Documents](./workflows/document-investigation.yaml) | Cite sufficient-fidelity page, section, table or figure evidence. | If wording or formatting is material, inspect the targeted native section; report unreadable content. |
| [Images](./workflows/image-screenshot-investigation.yaml) | Identify source and regions, extract relevant facts and disclose remaining ambiguity. | If derived evidence leaves a material detail uncertain, inspect that native region; see DEVOPT-VIS-001 for unavailable execution. |

#### DEVOPT-VIS-001 — Local Vision selection and evidence

**Supported selection and policy.** [`agent.yaml`](./agent.yaml) explicitly selects Vision
`local-package`; [`agent.lock`](./agent.lock) resolves `agent-tool-server-vision@0.0.0-development`,
source revision `833d97c76d92ca833650d826fb1348090df1d5a8`, local `stdio`, provider `none`,
and setup required. The [VS Code MCP adapter](./.vscode/mcp.json) specifies
`npx --offline agent-tool-server-vision@0.0.0-development`. This is a declared, unpublished
artifact, not proof it is installed, launched, ready, or has analyzed an image. The
[Stage C and safe-profile tests](./tests/developer-optimization.test.mjs) verify selection,
compatibility, setup status and offline adapter form, not OCR output or a host invocation.

For an accessible image and prepared capability, [agent instructions](./instructions/agent.md)
prefer bounded visual/OCR evidence, then native context for uncertain details. The
[image workflow](./workflows/image-screenshot-investigation.yaml) gives the same progression and
specifies source/region provenance, limitations and a source-image mutation boundary. Its
derived-artifact permission does not override DEVOPT-MUT-001. Examples:

- Available evidence: cite the screenshot and region, quote visible text separately from an
  interpretation, and stop once the relevant fact and uncertainty are clear.
- Ambiguous OCR: say the reading is uncertain and inspect the specific native region if available;
  if it remains unreadable, report the ambiguity rather than guessing.
- Requested crop or other artifact: create it only when the explicit request, profile authorization,
  prerequisites and intended-effect confirmation are satisfied; otherwise explain what is missing.
  Never alter the source image. Capability-owned artifact semantics remain authoritative.

**Proposed, not implemented or approved:** if Vision execution is unavailable, explicitly report
the failure or missing setup and, when the host and authorization allow it, inspect the relevant
native image region directly; otherwise request accessible evidence or leave the answer unresolved.
Existing instructions require disclosure of unavailable capabilities and raw/native escalation for
insufficient evidence, but the workflow names uncertainty in derived evidence, not failure to
execute Vision. Whether direct native inspection is the approved unavailable-execution fallback is
an **unresolved discrepancy**. No checked-in host trace proves either fallback, actual OCR, or
artifact authorization in a live session. The [L2 fixture manifest](./evaluations/pr-1842-checkout-api-deployment.yaml)
includes a synthetic portal snapshot; [benchmark tests](./tests/evaluation-benchmark.test.mjs)
check fixture and materialization integrity, not visual analysis.

#### DEVOPT-READY-001 — Build, preparation, and pins

**Supported.** A valid build resolves compatible profiles and generates a lock and host configuration;
it does not prepare an instance or execute capabilities. As recorded in
[`package-lock.json`](./package-lock.json), Agent Kit, Capability Registry and transitive Runtime
are each `0.5.0`, and `yaml` is `2.9.1`. The [lock](./agent.lock) records Registry schema `1.2.0`,
adapter schema `2`, and these exact capability resolutions:

| Capability | Version | Profile / binding | Artifact state |
| --- | --- | --- | --- |
| AST Summarizer | `0.1.1` | `local-package` / `local-stdio` | published; verified realization required |
| Git Optimizer | `0.1.0` | `local-package` / `local-stdio` | declared |
| Data Cruncher | `0.0.0-development` | `local-package` / `local-stdio` | declared |
| Doc RAG | `0.0.0-development` | `local-filesystem-package` / `local-stdio` | declared |
| Vision | `0.0.0-development` | `local-package` / `local-stdio` | declared |
| Document Optimizer | `0.0.0-development` | `local-filesystem-package` / `local-stdio` | declared |
| Azure | `0.3.0` | `hosted-read-only` / `hosted-read-only-http` | published |

All require setup. Without environment evidence local bindings remain `local-setup-required`;
AST needs driver-verified realization, while the other local artifacts are not materializable by the
released npm driver. Azure additionally needs an endpoint, named secret configuration, connection,
provider registrations and Azure Resource Manager access. Missing provider evidence makes the
instance `UNAVAILABLE`. Recovery is to obtain authorized preparation and readiness evidence from
the owning platform and environment, not infer readiness from generated prompt references. For
example, a successful build with no setup must not be reported as `READY`. The
[offline preparation tests](./tests/developer-optimization.test.mjs) exercise synthetic evidence;
they do not prove a real deployment or provider connection. See
[readiness boundaries](#readiness-prepare-and-m7-boundaries) for details.

#### DEVOPT-EVAL-001 — Evaluation and claims

**Supported procedure.** The [manifest](./evaluations/pr-1842-checkout-api-deployment.yaml)
defines cumulative L1–L3 synthetic, credential-free levels; L2 adds Vision and L3 a fixture-backed
Azure response. For each run, materialize a fresh external workspace, isolate evaluator material,
freeze model/host/budgets and level restrictions, and record the workspace digest. Compare baseline
and prepared optimized sessions with raw fallback recorded; score quality before efficiency.
Validated quantitative claims require at least five fresh alternating pairs per level. Missing
telemetry is `null`, not zero; incomplete or out-of-level runs cannot support a validated claim.
See the [full procedure](./evaluations/pr-1842-checkout-api-deployment/evaluator/run-procedure.md),
[rubric](./evaluations/pr-1842-checkout-api-deployment/evaluator/rubric.json), and
[run-record schema](./evaluations/pr-1842-checkout-api-deployment/evaluator/run-record.schema.json).
Example: a single pair is exploratory, not validated; a failed quality gate is not compensated by
lower token use. Materialization creates disposable local files and Git state, not live provider
state. [Benchmark checks](./tests/evaluation-benchmark.test.mjs) establish fixture isolation,
integrity and materialization, not benchmark outcomes. No measurements or paired host traces are
recorded.

## Lifecycle position

```text
Reusable Capabilities
  -> Capability Registry
  -> Canonical Agent Source (this repository)
  -> Agent Kit Build (this repository)
  -> agent.lock / bindings / VS Code adapter (this repository)
  -> Prepare / Agent Instance downstream
  -> M7 measurement and observability later
```

The repository was generated from
[`ashergarland/agent-composition-template`](https://github.com/ashergarland/agent-composition-template)
at source commit `1744b888d4de46158f02567e1727dde9981ec070`. Its generated initial `main`
commit is `eed4695e631b6035d0f79a2a63a2cb058070be35`; the initial content tree exactly
matches the template snapshot.

## Optimization policy

The agent operates as one developer assistant rather than a menu of MCP servers:

- gather evidence before making claims;
- narrow the decision, path, revision, symbol, data range, document, or image region first;
- prefer compact capability output before complete diffs, trees, logs, corpora, documents, or
  images;
- use only the capabilities needed for the task;
- preserve provenance and identify uncertainty or unavailable evidence;
- escalate to targeted raw source or native context when compact representations omit required
  detail;
- optimize context only when doing so preserves correctness and outcome quality; and
- investigate read-only before crossing an explicitly requested and authorized mutation boundary.

Capability-owned instructions, permissions, prerequisites, readiness, and tool contracts remain
authoritative for how each capability works. This repository owns the policy for when and why to
combine them.

## Seven-capability composition

The canonical agent composes all seven intended first-party capabilities. The installed
`@agent-tool-platform/capability-registry@0.5.0` (Registry schema `1.2.0`) is authoritative:

| Capability | Registry version/status | Artifact | Preferred profile and binding | Build/readiness result |
| --- | --- | --- | --- | --- |
| AST Summarizer | `0.1.1` / `released` | published npm package with a locked `localExecution` contract | `local-package` / `local-stdio` | compatible; verified local realization required |
| Git Optimizer | `0.1.0` / `declared` | declared npm package | `local-package` / `local-stdio` | compatible; setup required |
| Data Cruncher | `0.0.0-development` / `development` | declared npm package | `local-package` / `local-stdio` | compatible; setup required |
| Doc RAG | `0.0.0-development` / `development` | declared npm package | `local-filesystem-package` / `local-stdio` | compatible; setup required |
| Vision | `0.0.0-development` / `development` | declared npm package | `local-package` / `local-stdio` | compatible; setup required |
| Document Optimizer | `0.0.0-development` / `development` | declared npm package | `local-filesystem-package` / `local-stdio` | compatible; setup required |
| Azure | `0.3.0` / `released` | published OCI container | `hosted-read-only` / `hosted-read-only-http` | compatible; configuration, connection, and provider setup required |

Vision explicitly selects `local-package`: it avoids the Azure-backed profile and provider secret,
although the capability contract still permits creation of principal-scoped derived artifacts.
Azure explicitly selects `hosted-read-only`; the default agent does not select
`hosted-mutating`.

[`agent.yaml`](./agent.yaml) contains:

1. `ast-summarizer`
2. `git-optimizer`
3. `data-cruncher`
4. `doc-rag`
5. `vision` with explicit `local-package`
6. `document-optimizer`
7. `azure` with explicit `hosted-read-only`

### Azure authenticated HTTP

Platform 0.5.0 Registry schema 1.2.0 declares the Azure binding's generic HTTP client mapping from
the named `connector-api-key` configuration to the `x-api-key` request header. Agent Kit resolves
that contract and generates:

- an `azure-endpoint` prompt input;
- a password-protected `azure-connector-api-key` prompt input;
- an Azure remote HTTP server whose URL references the endpoint input; and
- an `x-api-key` header that references the secret input.

The generated adapter contains prompt references, not endpoint or credential values. Host
compatibility does not mean preparation: without a readiness snapshot Azure remains
`missing-configuration`, with its remote connection and Azure provider prerequisites still
requiring setup. Do not hand-edit [`.vscode/mcp.json`](./.vscode/mcp.json), add credentials, or
duplicate the Platform's generic HTTP adapter logic.

## Canonical source

Human-edited source:

- [`agent.yaml`](./agent.yaml) — canonical identity, version, and compatible capability selections;
- [`instructions/agent.md`](./instructions/agent.md) — agent-level behavior and orchestration;
- [`routing/workflows.yaml`](./routing/workflows.yaml) — versioned routing policy;
- [`workflows/`](./workflows/) — six compact workflow definitions; and
- [`evaluations/`](./evaluations/) — synthetic benchmark manifest, participant fixture, and
  evaluator-only scoring package.

[`agent.yaml`](./agent.yaml) is the only Agent Kit definition. Routing, workflows, and evaluations
are agent-owned policy/evaluation source, not competing definitions or executable orchestration.

Agent Kit 0.5.0 does **not** compile or enforce [`routing/workflows.yaml`](./routing/workflows.yaml)
or [`workflows/`](./workflows/). They exist for human review, future Builder/routing work,
evaluations, and later M7 analysis. This repository does not add a routing engine.

## Workflow source

- [`workflows/pr-commit-review.yaml`](./workflows/pr-commit-review.yaml) — bounded change review;
- [`workflows/codebase-subsystem-understanding.yaml`](./workflows/codebase-subsystem-understanding.yaml)
  — structure-first codebase orientation;
- [`workflows/failing-deployment-diagnosis.yaml`](./workflows/failing-deployment-diagnosis.yaml) —
  correlated code, configuration, provider, and operational diagnosis;
- [`workflows/large-data-investigation.yaml`](./workflows/large-data-investigation.yaml) — bounded
  reduction of logs and structured data;
- [`workflows/document-investigation.yaml`](./workflows/document-investigation.yaml) —
  progressive-fidelity document investigation; and
- [`workflows/image-screenshot-investigation.yaml`](./workflows/image-screenshot-investigation.yaml)
  — bounded OCR and visual evidence.

Each records an objective, preferred capability progression, fallback, evidence expectations,
stopping condition, and mutation boundary. None is executable orchestration machinery.

## Evaluation source

[`evaluations/pr-1842-checkout-api-deployment.yaml`](./evaluations/pr-1842-checkout-api-deployment.yaml)
is the single benchmark manifest for the approved scenario: review PR 1842 and diagnose why
`checkout-api` is failing. It declares the participant package, the evaluator package, the
deterministic base commit, and three cumulative levels:

- L1: AST Summarizer + Git Optimizer + Data Cruncher over source, the PR diff, the deployment
  template, a text deployment log, and structured diagnostics;
- L2: L1 + Doc RAG + Vision + Document Optimizer, adding a runbook, a release evidence packet, and
  a portal snapshot; and
- L3: L2 + Azure, adding a checked-in synthetic read-only provider response. No level requires
  credentials or contacts a live provider.

The package under
[`evaluations/pr-1842-checkout-api-deployment/`](./evaluations/pr-1842-checkout-api-deployment/)
is split by audience:

- `scenario/` — participant-visible task, submission schema, synthetic service repository,
  PR diff, evidence, and provider mock; and
- `evaluator/` — evaluator-only ground truth, rubric, run procedure, telemetry contract, run-record
  schema, and provenance for material recovered from the original benchmark worktree.

Participants never work inside this repository. Materialize a fresh, disposable workspace outside
it for each run:

```powershell
node scripts/materialize-evaluation.mjs --level L1 --destination <new-directory-outside-this-repository>
```

The materializer copies only the selected level's `scenario/` artifacts, commits the deterministic
pre-PR base in `scenario/repository`, applies the PR as uncommitted working-tree changes, and prints
a `workspaceDigest`. It refuses non-empty destinations and destinations inside any Git working tree,
and isolates Git from user-level configuration so every level materializes byte-identically.
[`tests/evaluation-benchmark.test.mjs`](./tests/evaluation-benchmark.test.mjs) verifies fixture
integrity, provenance, participant/evaluator isolation, and materialization for every level.

No benchmark runs, measurements, or superiority claims are recorded. The evaluator
[run procedure](./evaluations/pr-1842-checkout-api-deployment/evaluator/run-procedure.md) defines the
controlled comparison: hold model, version, host, relevant instructions, budgets, cache conditions,
and tool-call limits constant; use fresh workspaces and sessions; alternate baseline and optimized
runs; record raw fallback; score quality before efficiency; and require at least five pairs per
level before making validated quantitative claims.

## Generated outputs

Run Agent Kit through the repository build script to generate:

- [`agent.lock`](./agent.lock) — lock schema 3: exact releases, profiles, bindings, artifacts
  (including AST Summarizer's `localExecution` contract), source revisions, requirements,
  Registry schema and Registry-entry digests, and adapter version;
- [`.github/agents/developer-optimization.agent.md`](./.github/agents/developer-optimization.agent.md)
  — generated VS Code agent; and
- [`.vscode/mcp.json`](./.vscode/mcp.json) — generated VS Code MCP configuration.

Do not hand-author their semantic contents. Edit canonical source and run:

```powershell
npm run agent:build
```

The generator owns `*.agent.md` under [`.github/agents/`](./.github/agents/) and removes stale
adapters after an identity change.

## Build, test, and check

Node.js 24 is the CI target.

```powershell
npm ci
npm audit --omit=dev --audit-level=high
npm audit signatures
npm test
npm run agent:check
npm run agent:build
npm run agent:check
git diff --check
```

`agent:check` is intentionally non-mutating and runs before `agent:build` in CI so stale generated
artifacts cannot be repaired before validation. Repeated builds from identical source and lockfile
must be byte-identical.

## Dependency security gate

CI runs `npm audit --omit=dev --audit-level=high` immediately after `npm ci` and fails on any
production advisory of high or critical severity. The gate has no suppressions, allowlists, or
exceptions: remediate by upgrading to fixed published releases rather than ignoring advisories.
The expected state is zero production vulnerabilities at every severity. CI also runs
`npm audit signatures` to verify registry signatures and provenance attestations for the installed
tree.

## Platform dependency boundary

This independent consumer pins:

- `@agent-tool-platform/agent-kit@0.5.0`;
- `@agent-tool-platform/capability-registry@0.5.0`; and
- transitive `@agent-tool-platform/runtime@0.5.0`.

All resolve from this repository's own [`node_modules/`](./node_modules/) after `npm ci`. Platform
dependencies must never use `workspace:`, `file:`, or `link:` protocols or require a sibling
Platform checkout.

Perform future lockstep upgrades explicitly:

```powershell
npm install --save-exact @agent-tool-platform/agent-kit@X.Y.Z `
  @agent-tool-platform/capability-registry@X.Y.Z
npm test
npm run agent:check
npm run agent:build
```

Agent Kit and the Registry remain authoritative for schema validation, capability resolution,
compatibility, lock/readiness semantics, and host adapter generation. This repository copies none
of their implementation or any capability implementation. Agent Kit 0.5.0 accepts only lock
schema 3, so after an upgrade regenerate [`agent.lock`](./agent.lock) with `npm run agent:build`
rather than transforming it by hand.

## Readiness, Prepare, and M7 boundaries

Among the selected local capabilities, only AST Summarizer has a published, materializable artifact
in Registry 0.5.0. Its locked `localExecution` contract (package bin, tarball integrity, and
forbidden lifecycle scripts) describes how a preparation driver may realize it; it is not proof
that the package exists in any environment. Agent Kit 0.5.0 ignores snapshot claims for such an
artifact: it becomes ready only from a driver-verified artifact realization that host integration
then consumes. This repository implements neither. The generated MCP configuration still launches
it through the portable `npx` package form, which is Build-time intent rather than readiness.

Other selected local artifacts are declared but unpublished, so the generated MCP configuration uses
Agent Kit's offline launch form and the released npm preparation driver reports them as
`artifact-not-materializable`. Without environment evidence every local binding remains
`local-setup-required`; composition metadata is not proof that a capability is runnable.

Azure is host-compatible but unprepared: its endpoint, `connector-api-key`, remote connection,
provider registrations, and Azure Resource Manager access are not configured here. Its released
OCI artifact does not make those environment requirements ready, and unavailable provider evidence
makes the whole instance `UNAVAILABLE`.

Platform 0.5.0 exposes `createPreparationPlan()`, `prepareAgent()`, Prepared Agent Instance APIs,
and the released npm local-artifact preparation driver. Focused tests drive this canonical
seven-capability Build through those APIs with synthetic, offline evidence and prove that it
cannot report full-agent readiness: unpublished artifacts, an unrealized AST Summarizer artifact,
missing host realization evidence, and unavailable providers each keep it from becoming `READY`.
This repository remains a composition rather than a Prepare implementation: it does not install
capabilities, materialize or export workspaces, launch servers, configure roots, make live Azure
calls, provision Azure, configure credentials, deploy providers, or persist operator-specific
Agent Instance state.

The repository also does not collect telemetry, calculate token savings, claim equivalent context
windows, implement Agent Management, or publish benchmark results. It provides clean policy,
workflow, and evaluation source for later M7 measurement and observability work.

## Public repository safety

Only reusable, account-neutral source belongs here. Do not add tenant, subscription, client, or
resource identifiers; private endpoints; production URLs; credentials; secret values; local user
paths; or operator-specific desired state. Generic secret names already present in public
capability contracts may be documented, but private/live state belongs outside this repository.
