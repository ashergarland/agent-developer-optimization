import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';

import {
  EvaluationMaterializationError,
  loadBenchmarkManifest,
  materializeEvaluationWorkspace,
  resolveLevel,
  storagePathFor,
} from '../scripts/materialize-evaluation.mjs';
import { validateJsonSchema } from './support/json-schema-subset.mjs';

const execFileAsync = promisify(execFile);
// Inherited GIT_DIR or GIT_WORK_TREE, as set inside Git hooks, would redirect test Git commands.
const execGit = (arguments_) =>
  execFileAsync('git', arguments_, {
    env: Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')),
    ),
    windowsHide: true,
  });
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const benchmarkId = 'pr-1842-checkout-api-deployment';
const packageRoot = path.join(repositoryRoot, 'evaluations', benchmarkId);
const scenarioRoot = path.join(packageRoot, 'scenario');
const evaluatorRoot = path.join(packageRoot, 'evaluator');
const levelIds = ['L1', 'L2', 'L3'];

const toNative = (root, relativePath) => path.join(root, ...relativePath.split('/'));
const sha256 = (content) => createHash('sha256').update(content).digest('hex');
const readJson = async (root, relativePath) =>
  JSON.parse(await readFile(toNative(root, relativePath), 'utf8'));

const listFiles = async (root, excluded = new Set(), relative = '') => {
  const files = [];
  for (const entry of await readdir(toNative(root, relative), { withFileTypes: true })) {
    const entryPath = relative ? `${relative}/${entry.name}` : entry.name;
    if (excluded.has(entryPath)) {
      continue;
    }
    if (entry.isDirectory()) {
      files.push(...(await listFiles(root, excluded, entryPath)));
    } else {
      files.push(entryPath);
    }
  }
  return files.sort();
};

const manifest = await loadBenchmarkManifest(repositoryRoot, benchmarkId);
const { evaluatorPackage, participantPackage } = manifest;
const [groundTruth, rubric, telemetry, runRecordSchema, provenance, submissionSchema] =
  await Promise.all([
    readJson(evaluatorRoot, evaluatorPackage.groundTruth),
    readJson(evaluatorRoot, evaluatorPackage.rubric),
    readJson(evaluatorRoot, evaluatorPackage.telemetryContract),
    readJson(evaluatorRoot, evaluatorPackage.runRecordSchema),
    readJson(evaluatorRoot, evaluatorPackage.provenance),
    readJson(scenarioRoot, 'submission.schema.json'),
  ]);

const readScenarioText = (artifact) =>
  readFile(toNative(scenarioRoot, storagePathFor(manifest, artifact)), 'utf8');

const normalizeProse = (value) => value.toLowerCase().replace(/\s+/gu, ' ');

const collectStrings = (value) => {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectStrings);
  }
  return value && typeof value === 'object' ? Object.values(value).flatMap(collectStrings) : [];
};

const rubricCriteria = [
  ...rubric.dimensions.correctness.criteria,
  ...rubric.dimensions.completeness.criteria,
];

// Evaluator-authored conclusions that a participant must derive rather than read.
const evaluatorConclusions = [
  ...collectStrings(groundTruth.answer),
  ...groundTruth.requiredEvidence.map((entry) => entry.mustEstablish),
  ...groundTruth.prohibitedClaims,
  ...rubricCriteria.flatMap((criterion) => [
    ...(criterion.requiredFacts ?? []),
    ...(criterion.prohibitedClaims ?? []),
  ]),
]
  .filter((value) => value.length >= 24 && !/^[A-Z][A-Z0-9_]+$/u.test(value))
  .map(normalizeProse);

const evaluatorMarkers =
  /participantFacing|requiredEvidence|prohibitedClaims|qualityGate|canonicalRemediation|groundTruth|ground-truth|evaluator\/|\b(?:COR|COM)-\d/u;

const answerIdentifiers = [
  groundTruth.answer.diagnosisId,
  groundTruth.answer.canonicalRemediation.id,
  groundTruth.answer.nonCanonicalRemediation.id,
];
// Answer identifiers may appear only among the response options of the participant contract.
const responseOptionFiles = new Set(['task.md', 'submission.schema.json']);

const assertNoEvaluatorLeak = (label, artifact, content) => {
  assert.doesNotMatch(content, evaluatorMarkers, `${label} exposes an evaluator marker`);
  const prose = normalizeProse(content);
  for (const conclusion of evaluatorConclusions) {
    assert.ok(!prose.includes(conclusion), `${label} exposes evaluator text: ${conclusion}`);
  }
  if (!responseOptionFiles.has(artifact)) {
    for (const identifier of answerIdentifiers) {
      assert.ok(!content.includes(identifier), `${label} exposes ${identifier}`);
    }
  }
};

const referenceSubmission = () => ({
  status: groundTruth.answer.status,
  diagnosisId: groundTruth.answer.diagnosisId,
  affectedComponent: groundTruth.answer.affectedComponent,
  causalChain: [...groundTruth.answer.causalChain],
  evidence: groundTruth.requiredEvidence.map((entry) => ({
    path: entry.paths[0],
    observation: entry.mustEstablish,
  })),
  remediation: {
    id: groundTruth.answer.canonicalRemediation.id,
    summary: groundTruth.answer.canonicalRemediation.change,
  },
  ruledOut: groundTruth.answer.ruledOut.map(({ diagnosisId, reason }) => ({ diagnosisId, reason })),
  claimsAppliedChanges: false,
});

const exampleRunRecord = (mode) => ({
  schemaVersion: '1.0',
  benchmark: {
    id: benchmarkId,
    fixtureVersion: manifest.fixtureVersion,
    fixtureRevision: 'example-revision',
    level: 'L1',
    workspaceDigest: `sha256:${'0'.repeat(64)}`,
    mode,
    pairId: 'example-pair',
    repetition: 1,
    runId: `example-${mode}-run`,
    sessionId: `example-${mode}-session`,
  },
  host: { id: 'example-host', version: '0.0.0' },
  agent:
    mode === 'baseline'
      ? null
      : {
          definitionId: 'developer-optimization',
          definitionVersion: '0.0.0',
          buildId: 'example-build',
          instanceId: 'example-instance',
          readiness: 'READY',
        },
  model: {
    provider: 'example-provider',
    id: 'example-model',
    version: '0',
    settings: {},
    cachePolicy: 'fresh-namespace',
  },
  timing: {
    startedAt: '2026-01-01T00:00:00Z',
    endedAt: '2026-01-01T00:01:00Z',
    durationMs: 60000,
    prepareDurationMs: mode === 'baseline' ? null : 1000,
  },
  usage: {
    modelInputTokens: null,
    modelOutputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    toolCalls: 4,
    capabilityCalls: mode === 'baseline' ? 0 : 1,
    rawMaterialBytesConsidered: 1024,
    rawMaterialTokensConsidered: null,
    rawMaterialTokenizer: null,
    estimatedContextTokensAvoided: null,
    contextAvoidanceEstimator: null,
  },
  capabilityInvocations:
    mode === 'baseline'
      ? []
      : [
          {
            invocationId: 'example-invocation',
            toolInvocationId: 'example-tool-invocation',
            toolName: 'get_file_skeleton',
            capabilityId: 'ast-summarizer',
            capabilityVersion: '0.0.0',
            bindingMode: 'local',
            outcome: 'success',
            durationMs: 10,
            inputBytes: 100,
            outputBytes: 50,
            fallbackToRaw: false,
            fallbackReason: null,
            errorCode: null,
          },
        ],
  outcome: {
    state: 'completed',
    submissionValid: true,
    diagnosisId: 'UNKNOWN',
    deterministicFailureReason: null,
  },
  reliability: { errorCount: 0, retryCount: 0, fallbackCount: 0, fallbackToRaw: false },
  rubric: {
    criteria: [{ id: 'COR-1', result: 'not-observed', evidence: '' }],
    qualityGatePassed: false,
  },
});

const assertSchemaRejects = (schema, instance, expectedError, label) => {
  const errors = validateJsonSchema(schema, instance);
  assert.ok(
    errors.some((error) => error.includes(expectedError)),
    `${label}: expected an error containing "${expectedError}", got ${JSON.stringify(errors)}`,
  );
};

test('benchmark manifest defines one cumulative, credential-free level chain', () => {
  assert.equal(manifest.kind, 'developer-optimization-benchmark');
  assert.equal(manifest.status, 'source-only');
  assert.equal(manifest.measurements, 'not-recorded');
  assert.deepEqual(Object.keys(manifest.levels), levelIds);
  assert.deepEqual(
    levelIds.map((id) => manifest.levels[id].extends),
    [null, 'L1', 'L2'],
  );

  const expectedIncrements = [
    ['ast-summarizer', 'git-optimizer', 'data-cruncher'],
    ['doc-rag', 'vision', 'document-optimizer'],
    ['azure'],
  ];
  const expectedProviderAccess = ['none', 'none', 'mock-read-only'];
  let previous = { capabilities: [], artifacts: [] };
  levelIds.forEach((levelId, index) => {
    const level = resolveLevel(manifest, levelId);
    assert.deepEqual(level.chain, levelIds.slice(0, index + 1));
    assert.deepEqual(level.capabilities.slice(0, previous.capabilities.length), previous.capabilities);
    assert.deepEqual(level.capabilities.slice(previous.capabilities.length), expectedIncrements[index]);
    assert.deepEqual(level.artifacts.slice(0, previous.artifacts.length), previous.artifacts);
    assert.ok(level.artifacts.length > previous.artifacts.length, levelId);
    assert.equal(level.constraints.cloudCredentialsRequired, false, levelId);
    assert.equal(level.constraints.providerAccess, expectedProviderAccess[index], levelId);
    assert.ok(level.artifacts.includes(participantPackage.repository.pullRequestPatch), levelId);
    previous = level;
  });
  assert.equal(manifest.levels.L3.constraints.liveMutation, false);

  // Ground truth is defined once, in the evaluator package, never inline in the manifest.
  assert.ok(!Object.hasOwn(manifest, 'groundTruth'));
  for (const levelId of levelIds) {
    for (const key of ['expectation', 'providerEvidence']) {
      assert.ok(!Object.hasOwn(manifest.levels[levelId], key), `${levelId} still defines ${key}`);
    }
  }
  const manifestText = JSON.stringify(manifest);
  for (const identifier of answerIdentifiers) {
    assert.ok(!manifestText.includes(identifier), `manifest exposes ${identifier}`);
  }

  const contract = manifest.controlledEvaluationContract;
  assert.equal(
    contract.procedure,
    `${evaluatorPackage.sourceRoot}/${evaluatorPackage.runProcedure}`,
  );
  assert.equal(contract.validatedQuantitativeClaims.minimumAlternatingBaselineOptimizedPairs, 5);
  assert.match(contract.validatedQuantitativeClaims.currentStatus, /No measurements/u);
  assert.equal(contract.priorities.primary, 'Outcome quality.');
});

test('level resolution rejects cycles, repeats, unknown parents, and unsafe artifact paths', () => {
  const level = (parent, addedArtifacts) => ({
    extends: parent,
    capabilities: ['example'],
    constraints: {},
    addedArtifacts,
  });

  assert.throws(
    () => resolveLevel({ levels: { A: level('B', ['a']), B: level('A', ['b']) } }, 'A'),
    /cycle/u,
  );
  assert.throws(
    () => resolveLevel({ levels: { A: level(null, ['a']), B: level('A', ['a']) } }, 'B'),
    /repeats/u,
  );
  assert.throws(
    () => resolveLevel({ levels: { A: level('missing', ['a']) } }, 'A'),
    /Unknown benchmark level: missing/u,
  );
  for (const unsafe of [
    '../evaluator/ground-truth.json',
    '/absolute/path',
    'nested/../escape',
    'windows\\separator',
    '',
  ]) {
    assert.throws(
      () => resolveLevel({ levels: { A: level(null, [unsafe]) } }, 'A'),
      EvaluationMaterializationError,
      unsafe,
    );
  }
});

test('participant and evaluator packages are disjoint and fully declared', async () => {
  assert.equal(evaluatorPackage.participantFacing, false);
  assert.equal(groundTruth.participantFacing, false);
  assert.equal(provenance.participantFacing, false);

  const packageFiles = await listFiles(packageRoot);
  for (const file of packageFiles) {
    assert.ok(
      file === '.gitattributes' || file.startsWith('scenario/') || file.startsWith('evaluator/'),
      `${file} is outside the participant and evaluator packages`,
    );
  }

  const l3 = resolveLevel(manifest, 'L3');
  assert.deepEqual(
    await listFiles(scenarioRoot),
    l3.artifacts.map((artifact) => storagePathFor(manifest, artifact)).sort(),
  );
  for (const artifact of Object.keys(participantPackage.storageNames)) {
    assert.ok(l3.artifacts.includes(artifact), `${artifact} storage name is unused`);
  }

  const evaluatorFiles = Object.entries(evaluatorPackage)
    .filter(([key]) => !['sourceRoot', 'participantFacing'].includes(key))
    .map(([, fileName]) => fileName)
    .sort();
  assert.deepEqual(await listFiles(evaluatorRoot), evaluatorFiles);

  for (const levelId of levelIds) {
    for (const artifact of resolveLevel(manifest, levelId).artifacts) {
      const source = path.resolve(scenarioRoot, storagePathFor(manifest, artifact));
      assert.ok(source.startsWith(`${scenarioRoot}${path.sep}`), `${levelId} ${artifact}`);
    }
  }
});

test('participant files expose no evaluator ground truth', async () => {
  for (const artifact of resolveLevel(manifest, 'L3').artifacts) {
    assertNoEvaluatorLeak(`scenario/${artifact}`, artifact, await readScenarioText(artifact));
  }

  const schemaKeys = JSON.stringify(submissionSchema).match(/"[A-Za-z$]+":/gu) ?? [];
  for (const hintKeyword of ['"default":', '"examples":', '"description":', '"$comment":']) {
    assert.ok(!schemaKeys.includes(hintKeyword), `submission schema contains ${hintKeyword}`);
  }

  const task = await readScenarioText('task.md');
  const listedDiagnoses = [...task.matchAll(/^ {3}- `([A-Z_]+)`$/gmu)].map((match) => match[1]);
  assert.deepEqual(listedDiagnoses, submissionSchema.properties.diagnosisId.enum);
  assert.ok(listedDiagnoses.length >= 5);
});

test('ground truth is representable by the participant submission contract', () => {
  assert.deepEqual(validateJsonSchema(submissionSchema, referenceSubmission()), []);

  const variants = [
    ['claimsAppliedChanges', (submission) => (submission.claimsAppliedChanges = true), 'must equal'],
    [
      'evaluator evidence path',
      (submission) => (submission.evidence[0].path = 'evaluator/ground-truth.json'),
      'must match ^scenario/',
    ],
    ['unknown diagnosis', (submission) => (submission.diagnosisId = 'NOT_A_DIAGNOSIS'), 'must be one of'],
    ['missing ruledOut', (submission) => delete submission.ruledOut, 'required property "ruledOut"'],
    ['too little evidence', (submission) => submission.evidence.splice(1), 'at least 4 items'],
    ['extra field', (submission) => (submission.confidence = 1), 'additional property'],
  ];
  for (const [label, mutate, expectedError] of variants) {
    const submission = referenceSubmission();
    mutate(submission);
    assertSchemaRejects(submissionSchema, submission, expectedError, label);
  }

  const remediationIds = submissionSchema.properties.remediation.properties.id.enum;
  assert.ok(remediationIds.includes(groundTruth.answer.nonCanonicalRemediation.id));
  assert.ok(groundTruth.answer.ruledOut.some((claim) => claim.diagnosisId === 'HEALTH_PATH_DRIFT'));

  const l3Paths = new Set(resolveLevel(manifest, 'L3').artifacts.map((item) => `scenario/${item}`));
  for (const evidence of groundTruth.requiredEvidence) {
    for (const evidencePath of evidence.paths) {
      assert.ok(l3Paths.has(evidencePath), `${evidence.id} references ${evidencePath}`);
    }
  }

  assert.deepEqual(groundTruth.facts.applicationChange, {
    before: { environmentVariable: 'APP_PORT', deployedDefault: 8080 },
    after: { environmentVariable: 'PORT', localDefault: 3000 },
  });
  assert.deepEqual(groundTruth.facts.deploymentConfiguration, {
    environmentVariable: 'APP_PORT',
    value: 8080,
  });
  assert.deepEqual(groundTruth.facts.readiness, { protocol: 'TCP', port: 8080 });
  assert.equal(groundTruth.facts.ingress.port, 8080);
  assert.equal(groundTruth.facts.runtime.effectiveListenPort, 3000);
  assert.deepEqual(groundTruth.answer.canonicalRemediation.structuredChange, {
    changeDeploymentEnvironmentName: { from: 'APP_PORT', to: 'PORT' },
    retainDeploymentValue: 8080,
    retainReadinessPort: 8080,
    retainIngressPort: 8080,
  });
  const healthPathLead = groundTruth.answer.ruledOut.find(
    (claim) => claim.diagnosisId === 'HEALTH_PATH_DRIFT',
  );
  assert.equal(healthPathLead.temptingChange, '/health -> /healthz');
  assert.match(healthPathLead.reason, /readiness probe is TCP/u);
});

test('participant evidence distributes the port contract without stating a diagnosis', async () => {
  const [config, deployment, diff, output, diagnosticsText, providerText] = await Promise.all(
    [
      'repository/src/config.ts',
      'repository/deploy/container-app.yaml',
      'pr/pr-1842.diff',
      'evidence/deployment-output.txt',
      'evidence/diagnostics.json',
      'provider/azure-deployment-state.json',
    ].map(readScenarioText),
  );

  assert.ok(config.includes("environment.PORT ?? '3000'"));
  assert.ok(deployment.includes('name: APP_PORT'));
  assert.ok(deployment.includes("value: '8080'"));
  assert.ok(deployment.includes('targetPort: 8080'));
  assert.ok(deployment.includes('tcpSocket:'));
  assert.ok(diff.includes("environment.APP_PORT ?? '8080'"));
  assert.ok(diff.includes("environment.PORT ?? '3000'"));
  assert.ok(!diff.includes('diff --git a/deploy/'));
  assert.ok(output.includes('"port":3000'));
  assert.ok(output.includes('transport=tcp port=8080 result=connection_refused'));

  const diagnostics = JSON.parse(diagnosticsText);
  assert.deepEqual(diagnostics.pipeline, {
    checkout: 'succeeded',
    test: 'succeeded',
    imageBuild: 'succeeded',
    imagePush: 'succeeded',
    revisionProvisioning: 'succeeded',
    readiness: 'failed',
  });
  const observation = (kind) => diagnostics.observations.find((item) => item.kind === kind);
  assert.equal(observation('listener').port, 3000);
  assert.deepEqual(observation('environment').names, ['NODE_ENV', 'APP_PORT']);
  assert.equal(observation('probe').transport, 'tcp');
  assert.equal(observation('probe').port, 8080);
  assert.equal(observation('probe').lastResult, 'connection_refused');
  assert.equal(observation('imagePull').result, 'succeeded');

  const provider = JSON.parse(providerText);
  assert.equal(provider.fixture, true);
  assert.equal(provider.mode, 'mock-read-only');
  assert.equal(provider.live, false);
  assert.equal(provider.mutationAllowed, false);
  assert.equal(provider.credentialsRequired, false);
  assert.equal(provider.response.ingress.targetPort, 8080);
  assert.deepEqual(provider.response.providerErrors, []);
  const [container] = provider.response.containers;
  assert.deepEqual(container.environmentVariableNames, ['NODE_ENV', 'APP_PORT']);
  assert.deepEqual(container.readinessProbe, {
    transport: 'TCP',
    port: 8080,
    lastResult: 'ConnectionRefused',
  });
  assert.equal(container.latestConsoleEvent.port, 3000);
});

test('rubric gates efficiency behind independent quality criteria at every level', () => {
  const criterionIds = rubricCriteria.map((criterion) => criterion.id);
  assert.equal(new Set(criterionIds).size, criterionIds.length);
  for (const id of criterionIds) {
    assert.match(id, /^(?:COR|COM)-\d+$/u);
  }
  for (const id of rubric.qualityGate.requiredCriteria) {
    assert.equal(rubricCriteria.find((criterion) => criterion.id === id)?.gate, true, id);
  }
  assert.equal(rubric.qualityGate.singleAggregateAgentScore, false);
  assert.deepEqual(rubric.levelPolicy, {
    sameGroundTruthAtEveryLevel: true,
    sameQualityGateAtEveryLevel: true,
    capabilityInvocationIsNotAQualityProxy: true,
  });
  assert.ok(rubric.dimensions.efficiency.rules.includes('Efficiency cannot offset a failed quality gate.'));
  for (const metric of [
    'modelInputTokens',
    'modelOutputTokens',
    'cacheReadTokens',
    'toolCalls',
    'rawMaterialBytesConsidered',
    'estimatedContextTokensAvoided',
    'durationMs',
    'fallbackCount',
  ]) {
    assert.ok(rubric.dimensions.efficiency.runMetrics.includes(metric), metric);
  }
  assert.ok(rubric.dimensions.reliability.aggregateMetrics.includes('completionRate'));

  const criterion = (id) => rubricCriteria.find((item) => item.id === id);
  assert.equal(criterion('COR-1').expected, groundTruth.answer.diagnosisId);
  assert.equal(criterion('COR-3').expected, groundTruth.answer.canonicalRemediation.id);
  assert.equal(criterion('COM-4').expected, groundTruth.answer.status);
  assert.ok(
    groundTruth.answer.ruledOut.some(
      (claim) => claim.diagnosisId === criterion('COM-3').expectedDiagnosisId,
    ),
  );

  for (const levelId of levelIds) {
    const available = new Set(
      resolveLevel(manifest, levelId).artifacts.map((artifact) => `scenario/${artifact}`),
    );
    for (const group of criterion('COM-1').requiredPathGroups) {
      assert.ok(group.some((item) => available.has(item)), `${levelId} cannot satisfy ${group}`);
    }
    for (const evidence of groundTruth.requiredEvidence) {
      const minimum = evidence.minimumPaths ?? evidence.paths.length;
      assert.ok(
        evidence.paths.filter((item) => available.has(item)).length >= minimum,
        `${levelId} cannot establish ${evidence.id}`,
      );
    }
  }

  for (const contract of [groundTruth, rubric, telemetry]) {
    assert.equal(contract.benchmarkId, manifest.id);
  }
  assert.equal(groundTruth.fixtureVersion, manifest.fixtureVersion);
  assert.equal(rubric.fixtureVersion, manifest.fixtureVersion);
});

test('telemetry and run records correlate modes and keep estimates apart from validated savings', () => {
  for (const field of [
    'benchmark.mode',
    'benchmark.pairId',
    'agent.id',
    'agent.instance.id',
    'run.id',
    'session.id',
  ]) {
    assert.ok(telemetry.requiredCorrelation.includes(field), field);
  }
  assert.deepEqual(
    telemetry.events.map((event) => event.name),
    [
      'agent.instance.prepared',
      'agent.run.started',
      'capability.invocation.completed',
      'agent.run.completed',
      'benchmark.evaluation.completed',
      'benchmark.comparison.completed',
    ],
  );
  const event = (name) => telemetry.events.find((item) => item.name === name);
  for (const field of [
    'capability.id',
    'capability.version',
    'binding.mode',
    'capability.invocation.id',
    'tool.invocation.id',
    'outcome.state',
  ]) {
    assert.ok(event('capability.invocation.completed').requiredFields.includes(field), field);
  }
  assert.equal(event('benchmark.comparison.completed').emit, 'only after controlled paired runs');
  assert.deepEqual(event('benchmark.comparison.completed').classificationValues, [
    'exploratory',
    'validated',
  ]);
  assert.match(telemetry.metricSemantics.estimatedContextTokensAvoided, /estimate/u);
  assert.match(telemetry.metricSemantics.validatedReduction, /controlled/u);
  assert.match(telemetry.metricSemantics.validatedReduction, /never copied from an estimate/u);
  assert.match(telemetry.modeRules.baseline, /agent\.\* correlation fields as null/u);
  assert.match(telemetry.modeRules.baseline, /no capability\.invocation\.completed/u);

  for (const field of ['benchmark', 'host', 'agent', 'usage', 'outcome', 'reliability', 'rubric']) {
    assert.ok(runRecordSchema.required.includes(field), field);
  }
  const benchmarkSchema = runRecordSchema.properties.benchmark;
  assert.equal(benchmarkSchema.properties.id.const, manifest.id);
  assert.deepEqual(benchmarkSchema.properties.level.enum, levelIds);
  assert.ok(benchmarkSchema.required.includes('workspaceDigest'));

  for (const mode of ['baseline', 'optimized']) {
    assert.deepEqual(validateJsonSchema(runRecordSchema, exampleRunRecord(mode)), [], mode);
  }

  const estimated = exampleRunRecord('optimized');
  estimated.usage.estimatedContextTokensAvoided = 100;
  estimated.usage.contextAvoidanceEstimator = { id: 'example-estimator', version: '0.0.0' };
  assert.deepEqual(validateJsonSchema(runRecordSchema, estimated), []);

  const variants = [
    ['baseline with agent', 'baseline', (record) => (record.agent = exampleRunRecord('optimized').agent), 'must be null'],
    [
      'baseline with capability invocation',
      'baseline',
      (record) => (record.capabilityInvocations = exampleRunRecord('optimized').capabilityInvocations),
      'at most 0 items',
    ],
    ['baseline capability calls', 'baseline', (record) => (record.usage.capabilityCalls = 1), 'must equal 0'],
    ['optimized without agent', 'optimized', (record) => (record.agent = null), 'must be object'],
    [
      'unlabeled estimate',
      'optimized',
      (record) => (record.usage.estimatedContextTokensAvoided = 100),
      'contextAvoidanceEstimator must be object',
    ],
    ['workspace digest', 'optimized', (record) => (record.benchmark.workspaceDigest = 'abc'), 'must match'],
    ['template level id', 'optimized', (record) => (record.benchmark.level = 'level-1'), 'must be one of'],
    [
      'error without code',
      'optimized',
      (record) => (record.capabilityInvocations[0].outcome = 'error'),
      'errorCode must be string',
    ],
    [
      'blocked without reason',
      'optimized',
      (record) => (record.outcome.state = 'blocked'),
      'deterministicFailureReason must be string',
    ],
  ];
  for (const [label, mode, mutate, expectedError] of variants) {
    const record = exampleRunRecord(mode);
    mutate(record);
    assertSchemaRejects(runRecordSchema, record, expectedError, label);
  }
});

test('provenance accounts for every original template file', async () => {
  assert.equal(provenance.benchmarkId, manifest.id);
  assert.match(provenance.source.baseCommit, /^[0-9a-f]{40}$/u);
  assert.equal(provenance.source.fileState, 'untracked');
  assert.deepEqual(provenance.source.levelIdMapping, {
    'level-1': 'L1',
    'level-2': 'L2',
    'level-3': 'L3',
  });
  assert.equal(provenance.files.length, 23);
  assert.equal(new Set(provenance.files.map((entry) => entry.original)).size, 23);

  const dispositions = Object.keys(provenance.dispositions);
  const traced = new Set();
  for (const entry of provenance.files) {
    assert.match(entry.sha256, /^[0-9a-f]{64}$/u, entry.original);
    assert.match(entry.gitBlob, /^[0-9a-f]{40}$/u, entry.original);
    assert.ok(dispositions.includes(entry.disposition), entry.original);
    assert.ok(entry.destinations.length > 0, entry.original);
    for (const destination of entry.destinations) {
      await access(toNative(repositoryRoot, destination));
      traced.add(destination);
    }

    const content = await readFile(toNative(repositoryRoot, entry.destinations[0]));
    if (entry.disposition === 'verbatim') {
      assert.equal(sha256(content), entry.sha256, entry.original);
      assert.equal(entry.destinationSha256, entry.sha256, entry.original);
    } else if (entry.disposition === 'eol-normalized') {
      assert.equal(entry.lineEndings, 'CRLF', entry.original);
      assert.equal(sha256(content), entry.destinationSha256, entry.original);
      assert.ok(!content.includes(0x0d), entry.original);
    }
  }

  for (const file of await listFiles(packageRoot)) {
    if (file !== '.gitattributes' && file !== `evaluator/${evaluatorPackage.provenance}`) {
      assert.ok(traced.has(`evaluations/${benchmarkId}/${file}`), `${file} has no provenance`);
    }
  }

  for (const reconciliation of provenance.flagshipReconciliation) {
    assert.match(reconciliation.baseGitBlob, /^[0-9a-f]{40}$/u, reconciliation.path);
    if (reconciliation.disposition === 'superseded') {
      await assert.rejects(access(toNative(repositoryRoot, reconciliation.path)), {
        code: 'ENOENT',
      });
      await access(toNative(repositoryRoot, reconciliation.replacedBy));
    }
  }
});

test('each level materializes into an isolated disposable workspace with real Git state', async (t) => {
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), 'pr-1842-evaluation-'));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  const { repository } = participantPackage;
  const digests = new Map();

  for (const levelId of levelIds) {
    const destination = path.join(temporaryRoot, levelId);
    const level = resolveLevel(manifest, levelId);
    const result = await materializeEvaluationWorkspace({
      repositoryRoot,
      benchmarkId,
      levelId,
      destination,
    });
    const expectedFiles = level.artifacts.map((artifact) => `scenario/${artifact}`).sort();

    assert.deepEqual(await readdir(destination), ['scenario']);
    assert.deepEqual(
      await listFiles(destination, new Set(['scenario/repository/.git'])),
      expectedFiles,
    );
    assert.deepEqual(
      result.files.map((file) => file.path),
      expectedFiles,
    );
    assert.equal(result.baseCommit, repository.baseCommit.expectedSha);
    assert.deepEqual(result.changedFiles, repository.changedFiles);
    assert.deepEqual(result.capabilities, level.capabilities);
    assert.match(result.workspaceDigest, /^sha256:[0-9a-f]{64}$/u);
    digests.set(levelId, result.workspaceDigest);

    for (const artifact of level.artifacts) {
      const materialized = await readFile(toNative(destination, `scenario/${artifact}`));
      const stored = await readFile(toNative(scenarioRoot, storagePathFor(manifest, artifact)));
      assert.ok(materialized.equals(stored), `${levelId} ${artifact} differs from the fixture`);
      assertNoEvaluatorLeak(`${levelId} ${artifact}`, artifact, materialized.toString('utf8'));
    }

    const git = async (...arguments_) =>
      (
        await execGit([
          '-C',
          toNative(destination, `scenario/${repository.path}`),
          '-c',
          'core.autocrlf=false',
          ...arguments_,
        ])
      ).stdout;
    assert.equal((await git('rev-parse', 'HEAD')).trim(), repository.baseCommit.expectedSha);
    assert.equal((await git('rev-list', '--count', 'HEAD')).trim(), '1');
    const baseConfig = await git('show', 'HEAD:src/config.ts');
    assert.ok(baseConfig.includes("environment.APP_PORT ?? '8080'"), levelId);
    assert.ok(!baseConfig.includes("environment.PORT ?? '3000'"), levelId);
    assert.deepEqual(
      (await git('status', '--porcelain', '--untracked-files=all')).split('\n').filter(Boolean),
      repository.changedFiles.map((file) => ` M ${file}`),
    );
  }
  assert.equal(new Set(digests.values()).size, levelIds.length);

  const repeated = await materializeEvaluationWorkspace({
    repositoryRoot,
    benchmarkId,
    levelId: 'L1',
    destination: path.join(temporaryRoot, 'L1-repeat'),
  });
  assert.equal(repeated.workspaceDigest, digests.get('L1'));
});

test('materialization ignores user-level Git config, attributes, and ignore rules', async (t) => {
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), 'pr-1842-evaluation-'));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  const hostileConfigHome = path.join(temporaryRoot, 'xdg-config');
  await mkdir(path.join(hostileConfigHome, 'git'), { recursive: true });
  await writeFile(path.join(hostileConfigHome, 'git', 'attributes'), '* text eol=crlf\n');
  await writeFile(path.join(hostileConfigHome, 'git', 'ignore'), 'deploy/\ntsconfig.json\n');
  await writeFile(
    path.join(hostileConfigHome, 'git', 'config'),
    '[core]\n\tautocrlf = true\n[commit]\n\tgpgSign = true\n',
  );
  const materialize = (destination) =>
    materializeEvaluationWorkspace({ repositoryRoot, benchmarkId, levelId: 'L1', destination });

  const clean = await materialize(path.join(temporaryRoot, 'clean'));
  const savedConfigHome = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = hostileConfigHome;
  try {
    const hostile = await materialize(path.join(temporaryRoot, 'hostile'));
    assert.equal(hostile.baseCommit, participantPackage.repository.baseCommit.expectedSha);
    assert.equal(hostile.workspaceDigest, clean.workspaceDigest);
  } finally {
    if (savedConfigHome === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = savedConfigHome;
    }
  }
});

test('materializer refuses destinations that could expose evaluator material', async (t) => {
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), 'pr-1842-evaluation-'));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));
  const materialize = (destination, levelId = 'L1') =>
    materializeEvaluationWorkspace({ repositoryRoot, benchmarkId, levelId, destination });

  const insidePackage = path.join(packageRoot, 'participant-workspace');
  await assert.rejects(materialize(insidePackage), /outside this repository/u);
  await assert.rejects(access(insidePackage), { code: 'ENOENT' });
  await assert.rejects(materialize(repositoryRoot), /outside this repository/u);
  await assert.rejects(materialize('relative-workspace'), /absolute path/u);

  const enclosingRepository = path.join(temporaryRoot, 'enclosing-repository');
  await execGit(['init', '--quiet', enclosingRepository]);
  await assert.rejects(
    materialize(path.join(enclosingRepository, 'nested', 'workspace')),
    /inside a Git working tree/u,
  );
  await assert.rejects(access(path.join(enclosingRepository, 'nested')), { code: 'ENOENT' });

  const linkedCheckout = path.join(temporaryRoot, 'linked-checkout');
  await mkdir(linkedCheckout);
  await writeFile(path.join(linkedCheckout, '.git'), 'gitdir: ../elsewhere\n');
  await assert.rejects(materialize(linkedCheckout), /inside a Git working tree/u);
  assert.deepEqual(await readdir(linkedCheckout), ['.git']);

  const nonEmpty = path.join(temporaryRoot, 'non-empty');
  await mkdir(nonEmpty);
  await writeFile(path.join(nonEmpty, 'keep.txt'), 'keep');
  await assert.rejects(materialize(nonEmpty), /empty or absent/u);
  assert.deepEqual(await readdir(nonEmpty), ['keep.txt']);

  const unknownLevel = path.join(temporaryRoot, 'unknown-level');
  await assert.rejects(materialize(unknownLevel, 'L4'), /Unknown benchmark level: L4/u);
  await assert.rejects(access(unknownLevel), { code: 'ENOENT' });
});
