import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  AGENT_LOCK_SCHEMA_VERSION,
  VSCODE_ADAPTER_SCHEMA_VERSION,
  buildVsCodeAgent,
  createNpmLocalArtifactPreparationDriver,
  createPreparationPlan,
  createReadinessPlan,
  isMaterializableResolvedNpmArtifact,
  prepareAgent,
  resolveAgentDefinition,
  serializePreparedAgentInstance,
  vscodeHostAdapter,
} from '@agent-tool-platform/agent-kit';
import {
  capabilityRegistrySchemaVersion,
  createCapabilityRegistryReader,
  loadFirstPartyCapabilityRegistry,
} from '@agent-tool-platform/capability-registry';
import { parse } from 'yaml';

import { loadAgentDefinition } from '../scripts/build-agent.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const registryDocument = await loadFirstPartyCapabilityRegistry();
const registry = createCapabilityRegistryReader(registryDocument);

const intendedCapabilityIds = [
  'ast-summarizer',
  'azure',
  'data-cruncher',
  'doc-rag',
  'document-optimizer',
  'git-optimizer',
  'vision',
];
const stageCCapabilityIds = intendedCapabilityIds.filter((id) => id !== 'azure');

const stageCapabilityIds = {
  A: ['ast-summarizer', 'git-optimizer', 'data-cruncher'],
  B: ['ast-summarizer', 'git-optimizer', 'data-cruncher', 'doc-rag'],
  C: [
    'ast-summarizer',
    'git-optimizer',
    'data-cruncher',
    'doc-rag',
    'vision',
    'document-optimizer',
  ],
  D: [
    'ast-summarizer',
    'git-optimizer',
    'data-cruncher',
    'doc-rag',
    'vision',
    'document-optimizer',
    'azure',
  ],
};

const stageDefinition = (stage) => ({
  schemaVersion: 1,
  id: `developer-optimization-stage-${stage.toLowerCase()}`,
  name: `Developer Optimization Stage ${stage}`,
  version: '1.0.0',
  instructions: 'Prefer compact, evidence-backed capability output before raw context.',
  capabilities: stageCapabilityIds[stage].map((id) => ({
    id,
    ...(id === 'vision' ? { profile: 'local-package' } : {}),
    ...(id === 'azure' ? { profile: 'hosted-read-only' } : {}),
  })),
});

const stageCache = new Map();
const getStage = async (stage) => {
  if (!stageCache.has(stage)) {
    stageCache.set(
      stage,
      (async () => {
        const definition = stageDefinition(stage);
        const resolution = await resolveAgentDefinition(definition, registry, vscodeHostAdapter);
        return {
          definition,
          resolution,
          readiness: createReadinessPlan(resolution),
        };
      })(),
    );
  }
  return stageCache.get(stage);
};

const resolvedSummary = (resolution) =>
  resolution.capabilities.map((capability) => ({
    id: capability.capability.id,
    version: capability.capability.version.value,
    status: capability.status,
    profile: capability.profile.id,
    binding:
      capability.status === 'resolved' ? capability.binding.id : capability.registryBinding.id,
    artifactAvailability:
      capability.status === 'resolved'
        ? capability.binding.artifact.availability
        : capability.artifact.availability,
    compatibility: capability.compatibility.state,
  }));

const adapterMcp = (build) => {
  const file = build.adapter.files.find((candidate) => candidate.path === '.vscode/mcp.json');
  assert.ok(file, 'Expected generated .vscode/mcp.json');
  return JSON.parse(file.content);
};

const astSummarizerLocalExecution = {
  schemaVersion: 1,
  kind: 'node-package-bin',
  bin: 'agent-tool-ast-summarizer',
  integrity:
    'sha512-KLP86c/Ylp+oqCTVHuZdHwql2GX4Xfai59UEXUjWrFpzq/l1vMlMPWz44jFgXNaavAmiVl07y73oplVwnKXRxw==',
  lifecycleScripts: 'forbidden',
};
const syntheticEnvironmentId = 'synthetic-h7-compatibility';
const syntheticClock = { now: () => new Date('2026-01-01T00:00:00.000Z') };
const generatedPaths = [
  'agent.lock',
  '.github/agents/developer-optimization.agent.md',
  '.vscode/mcp.json',
];
const readGeneratedOutputs = () =>
  Promise.all(
    generatedPaths.map((relativePath) =>
      readFile(path.join(repositoryRoot, ...relativePath.split('/')), 'utf8'),
    ),
  );
const isLocalArtifactAction = (action) =>
  action.kind === 'verify-local-artifact' || action.kind === 'make-local-artifact-available';
const canonicalBuild = async () =>
  buildVsCodeAgent(await loadAgentDefinition(repositoryRoot), { registry });

const expectedRegistry = {
  'ast-summarizer': {
    version: '0.1.1',
    status: 'released',
    artifacts: [['npm-package', 'npm', '@agent-tool-platform/ast-summarizer', 'published']],
    profiles: [['local-package', 'read-only', 'none', []]],
    bindings: [['local-stdio', 'local-package', 'stdio', 'local']],
  },
  azure: {
    version: '0.3.0',
    status: 'released',
    artifacts: [
      ['oci-container', 'oci', 'ghcr.io/ashergarland/agent-tool-server-azure', 'published'],
    ],
    profiles: [
      ['hosted-mutating', 'mutating', 'external', ['connector-api-key']],
      ['hosted-read-only', 'read-only', 'external', ['connector-api-key']],
    ],
    bindings: [
      ['hosted-mutating-http', 'hosted-mutating', 'http', 'remote'],
      ['hosted-read-only-http', 'hosted-read-only', 'http', 'remote'],
    ],
  },
  'data-cruncher': {
    version: '0.0.0-development',
    status: 'development',
    artifacts: [['npm-package', 'npm', 'agent-tool-server-data-cruncher', 'declared']],
    profiles: [['local-package', 'read-only', 'none', []]],
    bindings: [['local-stdio', 'local-package', 'stdio', 'local']],
  },
  'doc-rag': {
    version: '0.0.0-development',
    status: 'development',
    artifacts: [['npm-package', 'npm', 'agent-tool-server-doc-rag', 'declared']],
    profiles: [['local-filesystem-package', 'read-only', 'none', []]],
    bindings: [['local-stdio', 'local-filesystem-package', 'stdio', 'local']],
  },
  'document-optimizer': {
    version: '0.0.0-development',
    status: 'development',
    artifacts: [['npm-package', 'npm', 'agent-tool-server-document-optimizer', 'declared']],
    profiles: [['local-filesystem-package', 'read-only', 'none', []]],
    bindings: [['local-stdio', 'local-filesystem-package', 'stdio', 'local']],
  },
  'git-optimizer': {
    version: '0.1.0',
    status: 'declared',
    artifacts: [['npm-package', 'npm', 'agent-tool-server-git-optimizer', 'declared']],
    profiles: [['local-package', 'read-only', 'none', []]],
    bindings: [['local-stdio', 'local-package', 'stdio', 'local']],
  },
  vision: {
    version: '0.0.0-development',
    status: 'development',
    artifacts: [['npm-package', 'npm', 'agent-tool-server-vision', 'declared']],
    profiles: [
      ['hybrid-azure-package', 'mutating', 'external', ['AZURE_CLIENT_SECRET']],
      ['local-package', 'mutating', 'none', []],
    ],
    bindings: [
      ['hybrid-azure-stdio', 'hybrid-azure-package', 'stdio', 'hybrid'],
      ['local-stdio', 'local-package', 'stdio', 'local'],
    ],
  },
};

test('canonical identity and top-level instructions describe the real agent', async () => {
  const definition = await loadAgentDefinition(repositoryRoot);

  assert.equal(definition.id, 'developer-optimization');
  assert.equal(definition.name, 'Developer Optimization Agent');
  assert.equal(definition.version, '1.0.0');
  assert.match(definition.version, /^\d+\.\d+\.\d+$/u);
  assert.deepEqual(
    definition.capabilities.map((capability) => capability.id),
    intendedCapabilityIds,
  );
  assert.ok(
    definition.capabilities.every((capability) => !Object.hasOwn(capability, 'version')),
  );
  assert.deepEqual(
    definition.capabilities.find((capability) => capability.id === 'vision'),
    { id: 'vision', profile: 'local-package' },
  );
  assert.deepEqual(
    definition.capabilities.find((capability) => capability.id === 'azure'),
    { id: 'azure', profile: 'hosted-read-only' },
  );
  assert.ok(definition.instructions.length > 2_000);
  assert.match(definition.instructions, /smallest sufficient capability sequence/u);
  assert.match(definition.instructions, /targeted raw source/u);
  assert.match(definition.instructions, /Default to read-only investigation/u);
  assert.doesNotMatch(definition.instructions, /Use the available read-only repository capabilities/u);
});

test('Registry 0.5.0 exposes schema 1.2.0 and every intended capability', () => {
  assert.equal(capabilityRegistrySchemaVersion, '1.2.0');
  assert.equal(registryDocument.schemaVersion, '1.2.0');
  assert.deepEqual(
    registry.listCapabilities().map((capability) => capability.id),
    intendedCapabilityIds,
  );

  for (const id of intendedCapabilityIds) {
    const capability = registry.getCapability(id);
    const expected = expectedRegistry[id];
    assert.ok(capability, `Expected Registry entry ${id}`);
    assert.equal(capability.version.value, expected.version);
    assert.equal(capability.version.status, expected.status);
    assert.deepEqual(
      capability.artifacts.map((artifact) => [
        artifact.id,
        artifact.kind,
        artifact.identifier,
        artifact.availability,
      ]),
      expected.artifacts,
    );
    assert.deepEqual(
      capability.profiles.map((profile) => [
        profile.id,
        profile.dimensions.mutation,
        profile.dimensions.provider,
        profile.prerequisites.requiredSecrets,
      ]),
      expected.profiles,
    );
    assert.deepEqual(
      capability.bindings.map((binding) => [
        binding.id,
        binding.profileId,
        binding.interface,
        binding.availability,
      ]),
      expected.bindings,
    );
    for (const profile of capability.profiles) {
      assert.equal(profile.prerequisites.setupRequired, true);
      assert.ok(profile.readiness.signals.length > 0);
    }
  }

  assert.deepEqual(
    intendedCapabilityIds.filter((id) =>
      registry.getCapability(id)?.artifacts.some((artifact) => artifact.localExecution),
    ),
    ['ast-summarizer'],
  );
  assert.deepEqual(
    registry.getCapability('ast-summarizer')?.artifacts[0].localExecution,
    astSummarizerLocalExecution,
  );

  const azure = registry.getCapability('azure');
  assert.ok(azure);
  assert.equal(azure.artifacts[0].reference, 'v0.3.0');
  assert.equal(azure.source.revision, 'd036a12b5028c9d873a0fc6eec5ec450aebb8414');
  const binding = azure?.bindings.find(
    (candidate) => candidate.id === 'hosted-read-only-http',
  );
  assert.deepEqual(binding?.client, {
    http: {
      headers: [
        {
          name: 'x-api-key',
          value: {
            source: 'configuration',
            name: 'connector-api-key',
            prefix: '',
          },
        },
      ],
    },
  });
});

test('Stage A composes AST, Git, and Data through compatible local bindings', async () => {
  const { definition, resolution, readiness } = await getStage('A');
  const build = await buildVsCodeAgent(definition, { registry });

  assert.deepEqual(resolvedSummary(resolution), [
    {
      id: 'ast-summarizer',
      version: '0.1.1',
      status: 'resolved',
      profile: 'local-package',
      binding: 'local-stdio',
      artifactAvailability: 'published',
      compatibility: 'compatible',
    },
    {
      id: 'data-cruncher',
      version: '0.0.0-development',
      status: 'resolved',
      profile: 'local-package',
      binding: 'local-stdio',
      artifactAvailability: 'declared',
      compatibility: 'compatible',
    },
    {
      id: 'git-optimizer',
      version: '0.1.0',
      status: 'resolved',
      profile: 'local-package',
      binding: 'local-stdio',
      artifactAvailability: 'declared',
      compatibility: 'compatible',
    },
  ]);
  assert.ok(readiness.capabilities.every((capability) => capability.state === 'local-setup-required'));
  assert.deepEqual(Object.keys(adapterMcp(build).servers), [
    'ast-summarizer',
    'data-cruncher',
    'git-optimizer',
  ]);
});

test('Stage B adds Doc RAG and remains a compatible deterministic VS Code build', async () => {
  const { definition, resolution, readiness } = await getStage('B');
  const first = await buildVsCodeAgent(definition, { registry });
  const second = await buildVsCodeAgent(definition, { registry });

  assert.deepEqual(
    resolvedSummary(resolution).map(({ id, version, profile, binding, compatibility }) => ({
      id,
      version,
      profile,
      binding,
      compatibility,
    })),
    [
      {
        id: 'ast-summarizer',
        version: '0.1.1',
        profile: 'local-package',
        binding: 'local-stdio',
        compatibility: 'compatible',
      },
      {
        id: 'data-cruncher',
        version: '0.0.0-development',
        profile: 'local-package',
        binding: 'local-stdio',
        compatibility: 'compatible',
      },
      {
        id: 'doc-rag',
        version: '0.0.0-development',
        profile: 'local-filesystem-package',
        binding: 'local-stdio',
        compatibility: 'compatible',
      },
      {
        id: 'git-optimizer',
        version: '0.1.0',
        profile: 'local-package',
        binding: 'local-stdio',
        compatibility: 'compatible',
      },
    ],
  );
  assert.ok(readiness.capabilities.every((capability) => capability.state === 'local-setup-required'));
  assert.equal(first.lockText, second.lockText);
  assert.deepEqual(Object.keys(adapterMcp(first).servers), [
    'ast-summarizer',
    'data-cruncher',
    'doc-rag',
    'git-optimizer',
  ]);
});

test('Stage C adds local Vision and Document Optimizer and builds successfully', async () => {
  const { definition, resolution, readiness } = await getStage('C');
  const build = await buildVsCodeAgent(definition, { registry });
  const summary = resolvedSummary(resolution);

  assert.deepEqual(summary.map((capability) => capability.id), stageCCapabilityIds);
  assert.ok(summary.every((capability) => capability.status === 'resolved'));
  assert.ok(summary.every((capability) => capability.compatibility === 'compatible'));
  assert.deepEqual(
    summary.find((capability) => capability.id === 'vision'),
    {
      id: 'vision',
      version: '0.0.0-development',
      status: 'resolved',
      profile: 'local-package',
      binding: 'local-stdio',
      artifactAvailability: 'declared',
      compatibility: 'compatible',
    },
  );
  assert.ok(readiness.capabilities.every((capability) => capability.state === 'local-setup-required'));

  const mcp = adapterMcp(build);
  assert.equal(mcp.inputs, undefined);
  assert.deepEqual(Object.keys(mcp.servers), stageCCapabilityIds);
  assert.deepEqual(mcp.servers['ast-summarizer'].args, [
    '-y',
    '@agent-tool-platform/ast-summarizer@0.1.1',
  ]);
  for (const id of stageCCapabilityIds.filter((capability) => capability !== 'ast-summarizer')) {
    assert.equal(mcp.servers[id].args[0], '--offline');
  }
});

test('Stage D composes Azure through the authenticated read-only HTTP binding', async () => {
  const { definition, resolution, readiness } = await getStage('D');
  const build = await buildVsCodeAgent(definition, { registry });
  const azure = resolution.capabilities.find(
    (capability) => capability.capability.id === 'azure',
  );
  assert.ok(azure);
  assert.equal(azure.status, 'resolved');
  assert.equal(azure.capability.version.value, '0.3.0');
  assert.equal(azure.capability.version.status, 'released');
  assert.equal(azure.profile.id, 'hosted-read-only');
  assert.equal(azure.binding.id, 'hosted-read-only-http');
  assert.deepEqual(azure.binding.artifact, {
    id: 'oci-container',
    kind: 'oci',
    identifier: 'ghcr.io/ashergarland/agent-tool-server-azure',
    version: '0.3.0',
    availability: 'published',
    reference: 'v0.3.0',
    sourceRevision: 'd036a12b5028c9d873a0fc6eec5ec450aebb8414',
  });
  assert.deepEqual(azure.compatibility, {
    state: 'compatible',
    reasons: [],
  });
  assert.deepEqual(azure.binding.httpClient, {
    headers: [
      {
        name: 'x-api-key',
        configurationName: 'connector-api-key',
        prefix: '',
      },
    ],
  });

  const azureReadiness = readiness.capabilities.find((capability) => capability.id === 'azure');
  assert.ok(azureReadiness);
  assert.equal(azureReadiness.bindingMode, 'remote');
  assert.equal(azureReadiness.state, 'missing-configuration');
  assert.ok(
    azureReadiness.requirements.some(
      (requirement) =>
        requirement.kind === 'configuration' &&
        requirement.name === 'connector-api-key' &&
        requirement.state === 'missing',
    ),
  );
  assert.ok(
    azureReadiness.requirements.some(
      (requirement) =>
        requirement.kind === 'remote-connection' && requirement.state === 'setup-required',
    ),
  );
  assert.ok(
    azureReadiness.requirements.some(
      (requirement) =>
        requirement.kind === 'provider-prerequisite' &&
        requirement.id === 'azure-provider-registrations' &&
        requirement.state === 'setup-required',
    ),
  );
  assert.ok(
    azureReadiness.requirements.some(
      (requirement) =>
        requirement.kind === 'provider-prerequisite' &&
        requirement.id === 'azure-resource-manager' &&
        requirement.state === 'setup-required',
    ),
  );

  const mcp = adapterMcp(build);
  assert.deepEqual(Object.keys(mcp.servers), intendedCapabilityIds);
  const endpointInput = mcp.inputs.find((input) => input.id === 'azure-endpoint');
  const secretInput = mcp.inputs.find(
    (input) => input.id === 'azure-connector-api-key',
  );
  assert.deepEqual(endpointInput, {
    type: 'promptString',
    id: 'azure-endpoint',
    description: 'Azure Agent Tool Server MCP endpoint',
  });
  assert.deepEqual(secretInput, {
    type: 'promptString',
    id: 'azure-connector-api-key',
    description: 'Azure Agent Tool Server: connector-api-key',
    password: true,
  });
  assert.deepEqual(mcp.servers.azure, {
    type: 'http',
    url: '${input:azure-endpoint}',
    headers: {
      'x-api-key': '${input:azure-connector-api-key}',
    },
  });
});

test('canonical seven-capability build uses lock schema 3 and VS Code adapter schema 2', async () => {
  const build = await canonicalBuild();
  const lockText = await readFile(path.join(repositoryRoot, 'agent.lock'), 'utf8');
  const generatedLock = JSON.parse(lockText);
  const generatedMcp = JSON.parse(
    await readFile(path.join(repositoryRoot, '.vscode', 'mcp.json'), 'utf8'),
  );

  assert.equal(AGENT_LOCK_SCHEMA_VERSION, 3);
  assert.equal(VSCODE_ADAPTER_SCHEMA_VERSION, 2);
  assert.equal(build.lock.schemaVersion, 3);
  assert.equal(build.adapter.schemaVersion, 2);
  assert.equal(lockText, build.lockText);
  assert.equal(generatedLock.schemaVersion, 3);
  assert.equal(generatedLock.build.registrySchemaVersion, '1.2.0');
  assert.equal(build.capabilities.length, 7);
  assert.ok(
    build.capabilities.every(
      (capability) => capability.compatibility.state === 'compatible',
    ),
  );
  assert.deepEqual(
    generatedLock.capabilities
      .filter((capability) => isMaterializableResolvedNpmArtifact(capability.artifact))
      .map((capability) => [capability.id, capability.artifact.localExecution]),
    [['ast-summarizer', astSummarizerLocalExecution]],
  );
  assert.deepEqual(generatedMcp, adapterMcp(build));
  assert.equal(Object.keys(generatedMcp.servers).length, 7);
  assert.equal(
    generatedMcp.servers.azure.headers['x-api-key'],
    '${input:azure-connector-api-key}',
  );
});

test('canonical build produces a truthful deterministic H7 preparation plan', async () => {
  const build = await canonicalBuild();
  const options = {
    environmentId: syntheticEnvironmentId,
    readinessSnapshot: { schemaVersion: 1 },
  };
  const plan = createPreparationPlan(build, options);

  assert.deepEqual(plan, createPreparationPlan(build, options));
  assert.equal(plan.schemaVersion, 1);
  assert.equal(plan.kind, 'agent-preparation-plan');
  assert.equal(plan.instance.environmentId, syntheticEnvironmentId);
  assert.deepEqual(plan.agentDefinition, build.instanceIdentity.agentDefinition);
  assert.deepEqual(plan.build, build.instanceIdentity.build);
  assert.deepEqual(
    plan.actions
      .filter((action) => action.kind === 'make-local-artifact-available')
      .map((action) => [
        action.binding.capabilityId,
        isMaterializableResolvedNpmArtifact(action.artifact),
      ]),
    stageCCapabilityIds.map((id) => [id, id === 'ast-summarizer']),
  );
  assert.deepEqual(
    plan.actions
      .filter((action) => action.binding?.capabilityId === 'azure')
      .map((action) => [
        action.kind,
        action.configurationName ?? action.prerequisiteId ?? null,
      ]),
    [
      ['verify-configuration', 'connector-api-key'],
      ['verify-provider-prerequisite', 'azure-provider-registrations'],
      ['verify-provider-prerequisite', 'azure-resource-manager'],
      ['verify-remote-connection', null],
    ],
  );
  assert.deepEqual(
    plan.actions.find((action) => action.kind === 'prepare-host-integration')?.files.map(
      (file) => file.path,
    ),
    ['.github/agents/developer-optimization.agent.md', '.vscode/mcp.json'],
  );

  const prepared = await prepareAgent(build, { ...options, clock: syntheticClock });
  assert.equal(prepared.runnable, false);
  assert.equal(prepared.instance.state, 'NEEDS_SETUP');
  assert.equal(prepared.setupRequirements.length, plan.actions.length);
  assert.ok(
    prepared.actionResults.every((result) => result.status === 'setup-required'),
  );
  assert.deepEqual(prepared.artifactRealizations, []);
  assert.equal(prepared.hostIntegration.status, 'setup-required');
  assert.deepEqual(
    prepared.instance.bindings.map(({ capabilityId, readiness }) => ({
      capabilityId,
      readiness,
    })),
    [
      { capabilityId: 'ast-summarizer', readiness: 'local-setup-required' },
      { capabilityId: 'azure', readiness: 'missing-configuration' },
      { capabilityId: 'data-cruncher', readiness: 'local-setup-required' },
      { capabilityId: 'doc-rag', readiness: 'local-setup-required' },
      { capabilityId: 'document-optimizer', readiness: 'local-setup-required' },
      { capabilityId: 'git-optimizer', readiness: 'local-setup-required' },
      { capabilityId: 'vision', readiness: 'local-setup-required' },
    ],
  );
});

test('snapshot claims cannot replace verified AST Summarizer realization evidence', async () => {
  const build = await canonicalBuild();
  const azureBinding = build.instanceIdentity.bindings.find(
    (binding) => binding.capabilityId === 'azure',
  );
  assert.ok(azureBinding);

  // Hypothetical environment claims for every requirement, including coarse host evidence.
  const readinessSnapshot = {
    schemaVersion: 1,
    availableLocalBindings: build.instanceIdentity.bindings
      .filter((binding) => binding.mode === 'local')
      .map((binding) => binding.key),
    availableRemoteBindings: [azureBinding.key],
    availableProviderPrerequisites: [
      `${azureBinding.key}/azure-provider-registrations`,
      `${azureBinding.key}/azure-resource-manager`,
    ],
    configuration: [
      {
        bindingKey: azureBinding.key,
        availableNames: ['connector-api-key'],
      },
    ],
  };
  const options = {
    environmentId: syntheticEnvironmentId,
    readinessSnapshot,
    hostIntegration: 'available',
  };
  const plan = createPreparationPlan(build, options);
  assert.ok(
    plan.actions
      .filter((action) => action.binding?.mode === 'local')
      .every((action) => action.kind === 'verify-local-artifact'),
  );
  const before = await readGeneratedOutputs();
  const driverRequests = [];

  const prepared = await prepareAgent(build, {
    ...options,
    driver: {
      async execute(request) {
        driverRequests.push([request.action.kind, request.action.binding?.capabilityId]);
        return { status: 'setup-required', reason: 'synthetic-no-live-preparation' };
      },
    },
    clock: syntheticClock,
  });

  assert.deepEqual(prepared.plan, plan);
  assert.deepEqual(driverRequests, [['verify-local-artifact', 'ast-summarizer']]);
  assert.equal(prepared.runnable, false);
  assert.equal(prepared.disposition, 'created');
  assert.equal(prepared.instance.environmentId, syntheticEnvironmentId);
  assert.equal(prepared.instance.preparedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(prepared.instance.state, 'NEEDS_SETUP');
  assert.deepEqual(prepared.artifactRealizations, []);
  assert.deepEqual(
    prepared.setupRequirements.map(({ action, status }) => [
      action.kind,
      action.binding?.capabilityId,
      status,
    ]),
    [['verify-local-artifact', 'ast-summarizer', 'setup-required']],
  );
  assert.deepEqual(
    prepared.instance.bindings
      .filter((binding) => binding.capabilityId === 'ast-summarizer')
      .map(({ state, readiness }) => ({ state, readiness })),
    [{ state: 'NEEDS_SETUP', readiness: 'local-setup-required' }],
  );
  assert.deepEqual(await readGeneratedOutputs(), before);

  const serializedInstance = serializePreparedAgentInstance(prepared.instance);
  assert.doesNotMatch(serializedInstance, /connector-api-key|x-api-key|azure-endpoint/u);
  assert.doesNotMatch(serializedInstance, /(?:[A-Za-z]:\\Users\\|\/Users\/|\/home\/)/u);
});

test('released npm artifact driver keeps unpublished and unmaterialized artifacts blocked', async (context) => {
  const build = await canonicalBuild();
  const astBinding = build.instanceIdentity.bindings.find(
    (binding) => binding.capabilityId === 'ast-summarizer',
  );
  assert.ok(astBinding);
  const root = await mkdtemp(path.join(tmpdir(), 'developer-optimization-artifacts-'));
  context.after(async () => rm(root, { recursive: true, force: true }));
  const localArtifacts = createNpmLocalArtifactPreparationDriver({ root });
  const localResults = [];

  // Claiming only AST Summarizer selects in-place verification, so nothing is downloaded.
  const prepared = await prepareAgent(build, {
    environmentId: syntheticEnvironmentId,
    readinessSnapshot: { schemaVersion: 1, availableLocalBindings: [astBinding.key] },
    driver: {
      async execute(request) {
        if (!isLocalArtifactAction(request.action)) {
          return { status: 'setup-required' };
        }
        const result = await localArtifacts.execute(request);
        localResults.push([
          request.action.binding.capabilityId,
          request.action.kind,
          result.status,
          result.reason,
        ]);
        return result;
      },
    },
    clock: syntheticClock,
  });

  assert.deepEqual(localResults, [
    ...stageCCapabilityIds
      .filter((id) => id !== 'ast-summarizer')
      .map((id) => [
        id,
        'make-local-artifact-available',
        'setup-required',
        'artifact-not-materializable',
      ]),
    ['ast-summarizer', 'verify-local-artifact', 'setup-required', 'artifact-not-materialized'],
  ]);
  assert.deepEqual(await readdir(root), []);
  assert.deepEqual(prepared.artifactRealizations, []);
  assert.equal(prepared.runnable, false);
  assert.equal(prepared.instance.state, 'NEEDS_SETUP');
  assert.ok(prepared.instance.bindings.every((binding) => binding.state === 'NEEDS_SETUP'));
});

test('unavailable Azure provider evidence makes the canonical instance unavailable', async () => {
  const build = await canonicalBuild();

  const prepared = await prepareAgent(build, {
    environmentId: syntheticEnvironmentId,
    readinessSnapshot: { schemaVersion: 1 },
    driver: {
      async execute(request) {
        return request.action.kind === 'verify-provider-prerequisite' &&
          request.action.prerequisiteId === 'azure-resource-manager'
          ? { status: 'unavailable', reason: 'provider-unavailable' }
          : { status: 'setup-required' };
      },
    },
    clock: syntheticClock,
  });

  assert.equal(prepared.runnable, false);
  assert.equal(prepared.instance.state, 'UNAVAILABLE');
  assert.deepEqual(
    prepared.instance.bindings.map(({ capabilityId, state }) => [capabilityId, state]),
    intendedCapabilityIds.map((id) => [id, id === 'azure' ? 'UNAVAILABLE' : 'NEEDS_SETUP']),
  );
  assert.deepEqual(
    prepared.setupRequirements
      .filter(({ status }) => status === 'unavailable')
      .map(({ action, reason }) => [action.binding?.capabilityId, action.prerequisiteId, reason]),
    [['azure', 'azure-resource-manager', 'provider-unavailable']],
  );
  assert.deepEqual(prepared.artifactRealizations, []);
});

test('safe profile policy prefers local Vision and read-only Azure', async () => {
  const { resolution: stageC } = await getStage('C');
  const { resolution: stageD } = await getStage('D');
  const vision = stageC.capabilities.find(
    (capability) => capability.capability.id === 'vision',
  );
  const azure = stageD.capabilities.find(
    (capability) => capability.capability.id === 'azure',
  );

  assert.equal(vision?.profile.id, 'local-package');
  assert.equal(vision?.profile.dimensions.provider, 'none');
  assert.equal(azure?.profile.id, 'hosted-read-only');
  assert.equal(azure?.profile.dimensions.mutation, 'read-only');
});

test('all seven intended capability identities are canonical source and policy', async () => {
  const definition = await loadAgentDefinition(repositoryRoot);
  const routing = parse(
    await readFile(path.join(repositoryRoot, 'routing', 'workflows.yaml'), 'utf8'),
  );
  const benchmark = parse(
    await readFile(
      path.join(repositoryRoot, 'evaluations', 'pr-1842-checkout-api-deployment.yaml'),
      'utf8',
    ),
  );

  assert.deepEqual(Object.keys(routing.capabilityRoles).sort(), intendedCapabilityIds);
  assert.deepEqual([...benchmark.levels.L3.capabilities].sort(), intendedCapabilityIds);
  assert.deepEqual(
    definition.capabilities.map((capability) => capability.id),
    intendedCapabilityIds,
  );
  assert.deepEqual(
    definition.capabilities.find((capability) => capability.id === 'azure'),
    { id: 'azure', profile: 'hosted-read-only' },
  );
});

test('routing policy is complete source and explicitly not runtime-enforced', async () => {
  const routing = parse(
    await readFile(path.join(repositoryRoot, 'routing', 'workflows.yaml'), 'utf8'),
  );

  assert.equal(routing.agentId, 'developer-optimization');
  assert.equal(routing.runtimeEnforced, false);
  assert.match(routing.boundary, /Agent Kit 0\.5\.0 does not compile or enforce/u);
  assert.deepEqual(
    routing.routes.map((route) => route.id),
    [
      'pr-or-commit-review',
      'codebase-or-subsystem-understanding',
      'large-log-or-structured-output',
      'document-investigation',
      'image-or-screenshot-investigation',
      'azure-diagnosis',
    ],
  );
});

test('six compact workflow definitions carry the required policy seams', async () => {
  const workflowDirectory = path.join(repositoryRoot, 'workflows');
  const expectedFiles = [
    'codebase-subsystem-understanding.yaml',
    'document-investigation.yaml',
    'failing-deployment-diagnosis.yaml',
    'image-screenshot-investigation.yaml',
    'large-data-investigation.yaml',
    'pr-commit-review.yaml',
  ];
  assert.deepEqual((await readdir(workflowDirectory)).sort(), expectedFiles);

  for (const fileName of expectedFiles) {
    const workflow = parse(await readFile(path.join(workflowDirectory, fileName), 'utf8'));
    assert.equal(workflow.kind, 'developer-optimization-workflow');
    assert.equal(workflow.agentId, 'developer-optimization');
    assert.equal(workflow.runtimeEnforced, false);
    assert.ok(workflow.objective.length > 20);
    assert.ok(workflow.preferredProgression.length > 0);
    assert.ok(workflow.fallback.condition.length > 20);
    assert.ok(workflow.fallback.action.length > 20);
    assert.ok(workflow.evidenceExpectations.length > 0);
    assert.ok(workflow.stoppingCondition.length > 20);
    assert.ok(workflow.mutationBoundary.length > 20);
  }
});

test('benchmark source preserves the checkout-api ground-truth invariants', async () => {
  const benchmark = parse(
    await readFile(
      path.join(repositoryRoot, 'evaluations', 'pr-1842-checkout-api-deployment.yaml'),
      'utf8',
    ),
  );

  assert.equal(
    benchmark.scenario,
    'Review PR 1842 and diagnose why the checkout-api deployment is failing.',
  );
  assert.deepEqual(benchmark.groundTruth.applicationChange.before, {
    environmentVariable: 'APP_PORT',
    deployedDefault: 8080,
  });
  assert.deepEqual(benchmark.groundTruth.applicationChange.after, {
    environmentVariable: 'PORT',
    localDefault: 3000,
  });
  assert.deepEqual(benchmark.groundTruth.deploymentConfiguration, {
    environmentVariable: 'APP_PORT',
    value: 8080,
  });
  assert.equal(benchmark.groundTruth.runtime.effectiveListenPort, 3000);
  assert.deepEqual(benchmark.groundTruth.readiness, { protocol: 'TCP', port: 8080 });
  assert.equal(benchmark.groundTruth.ingress.port, 8080);
  assert.deepEqual(benchmark.groundTruth.remediation, {
    changeDeploymentEnvironmentName: { from: 'APP_PORT', to: 'PORT' },
    retainDeploymentValue: 8080,
    retainReadinessPort: 8080,
    retainIngressPort: 8080,
  });
  assert.equal(benchmark.groundTruth.falseLead.change, '/health -> /healthz');
  assert.match(benchmark.groundTruth.falseLead.reason, /readiness probe is TCP/u);
  assert.deepEqual(benchmark.levels.L1.capabilities, [
    'ast-summarizer',
    'git-optimizer',
    'data-cruncher',
  ]);
  assert.equal(
    benchmark.levels.L3.providerEvidence.path,
    'fixtures/checkout-api-azure-read-only.json',
  );
  assert.equal(benchmark.levels.L3.providerEvidence.liveMutation, false);
  assert.equal(
    benchmark.controlledEvaluationContract.validatedQuantitativeClaims
      .minimumAlternatingBaselineOptimizedPairs,
    5,
  );
  assert.match(
    benchmark.controlledEvaluationContract.validatedQuantitativeClaims.currentStatus,
    /No measurements or superiority claims/u,
  );

  const providerEvidence = JSON.parse(
    await readFile(
      path.join(
        repositoryRoot,
        'evaluations',
        'fixtures',
        'checkout-api-azure-read-only.json',
      ),
      'utf8',
    ),
  );
  assert.equal(providerEvidence.live, false);
  assert.equal(providerEvidence.mutationAllowed, false);
  assert.equal(providerEvidence.observations.environment.APP_PORT, '8080');
  assert.equal(providerEvidence.observations.readinessProbe.protocol, 'TCP');
  assert.equal(providerEvidence.observations.readinessProbe.port, 8080);
  assert.match(providerEvidence.observations.processLog, /listening on 3000/u);
});

test('stale repository-context product identity and adapter are absent', async () => {
  await assert.rejects(
    access(
      path.join(repositoryRoot, '.github', 'agents', 'repository-context.agent.md'),
    ),
    (error) => error.code === 'ENOENT',
  );

  const productFiles = [
    'README.md',
    'agent.yaml',
    'agent.lock',
    'package.json',
    'package-lock.json',
    'instructions/agent.md',
    'routing/workflows.yaml',
    '.github/agents/developer-optimization.agent.md',
    '.vscode/mcp.json',
  ];
  for (const relativePath of productFiles) {
    const content = await readFile(path.join(repositoryRoot, ...relativePath.split('/')), 'utf8');
    assert.doesNotMatch(content, /repository-context|Repository Context/u, relativePath);
  }
});

test('tracked product source contains no private or credential-shaped state', async () => {
  const sourceFiles = [
    'README.md',
    'agent.yaml',
    'agent.lock',
    'instructions/agent.md',
    'routing/workflows.yaml',
    '.github/agents/developer-optimization.agent.md',
    '.vscode/mcp.json',
    ...(await readdir(path.join(repositoryRoot, 'workflows'))).map(
      (fileName) => `workflows/${fileName}`,
    ),
    'evaluations/pr-1842-checkout-api-deployment.yaml',
    'evaluations/fixtures/checkout-api-azure-read-only.json',
  ];
  const forbidden = [
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/iu,
    /\/subscriptions\//iu,
    /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/u,
    /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/u,
    /(?:api[_ -]?key|client[_ -]?secret|password)\s*[=:]\s*["']?[A-Za-z0-9+/=_-]{8,}/iu,
    /https?:\/\/(?:localhost|127\.0\.0\.1|10\.\d|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/iu,
    /(?:[A-Za-z]:\\Users\\|\/Users\/|\/home\/)[^/\s\\]+/u,
  ];

  for (const relativePath of sourceFiles) {
    const content = await readFile(path.join(repositoryRoot, ...relativePath.split('/')), 'utf8');
    for (const pattern of forbidden) {
      assert.doesNotMatch(content, pattern, `${relativePath} matched ${pattern}`);
    }
  }
});

test('Platform packages resolve at exact versions from this repository node_modules', async () => {
  const packages = [
    ['@agent-tool-platform/agent-kit', 'agent-kit', '0.5.0'],
    ['@agent-tool-platform/capability-registry', 'capability-registry', '0.5.0'],
    ['@agent-tool-platform/runtime', 'runtime', '0.5.0'],
  ];

  for (const [packageName, directoryName, expectedVersion] of packages) {
    const resolved = fileURLToPath(import.meta.resolve(packageName));
    const expectedRoot = path.join(
      repositoryRoot,
      'node_modules',
      '@agent-tool-platform',
      directoryName,
    );
    assert.ok(resolved.startsWith(expectedRoot), `${packageName} resolved outside this repository`);
    const manifest = JSON.parse(
      await readFile(path.join(expectedRoot, 'package.json'), 'utf8'),
    );
    assert.equal(manifest.version, expectedVersion);
  }
});

test('CI retains Node 24, gates production dependencies, and checks stale outputs', async () => {
  const workflow = await readFile(
    path.join(repositoryRoot, '.github', 'workflows', 'ci.yml'),
    'utf8',
  );
  assert.match(workflow, /node-version:\s*24/u);
  const securityGate = 'npm audit --omit=dev --audit-level=high';
  assert.ok(workflow.includes(securityGate), 'CI must gate production dependency advisories');
  assert.ok(
    workflow.indexOf('npm ci') < workflow.indexOf(securityGate) &&
      workflow.indexOf(securityGate) < workflow.indexOf('npm test'),
    'the security gate must run after installation and before tests',
  );
  assert.doesNotMatch(workflow, /continue-on-error|\|\|\s*true|audit-level=critical/u);
  assert.ok(
    workflow.indexOf('npm run agent:check') < workflow.indexOf('npm run agent:build'),
    'agent:check must run before agent:build',
  );
  assert.match(
    workflow,
    /git diff --exit-code -- agent\.lock \.github\/agents \.vscode\/mcp\.json/u,
  );
  assert.match(workflow, /git diff --check/u);
});
