const server = '^apps/server/src/';
const db = server + 'infra/db/';
const project = '^(?:apps|packages)/';
const layers = ['infra', 'domain', 'context', 'engine'];
const entryPoints = [server + '(?!(?:infra|domain|context|engine)/)', '^apps/web(?:/|$)'];
const ledger = server + 'engine/ledger-writer\\.ts$';
const stateWrite = server + 'domain/state/write(?:/|\\.[cm]?[jt]s$)';
const loreWrite = server + 'domain/lore/write(?:/|\\.[cm]?[jt]s$)';
const secretRead = server + 'domain/lore/read/secret\\.ts$';
const selfSecretClients = [server + 'engine/pipeline/npc-intent\\.ts$', server + 'engine/(?:life|companion)/'];
// The read and write facades share the adapter and its private transaction helper.
// Those internals are guarded by private-db-adapter, not by capability reachability.
const dbWrite = db + '(?:index\\.ts$|migrations/|write(?:[/.]|$))';
const writeCapabilities = [
  ledger, stateWrite, loreWrite, dbWrite,
  server + 'domain/(?:write|writer|mutate|mutation)s?(?:[/.]|[-_]|$)',
  server + 'domain/.*(?:/|[-_])(?:write|writer|mutate|mutation)s?(?:[/.]|[-_]|$)',
];
const rule = (name, from, to, comment) => ({ name, severity: 'error', from, to, comment });

const sameLayer = ['infra', 'domain', 'context', 'engine', 'api', 'cli', 'web'].flatMap((name) => {
  const layer = name === 'web' ? '^apps/web/src/' : server + name + '/';
  const indexes = [layer + 'index\\.ts$', layer + '[^/]+/index\\.ts$'];
  if (name === 'infra') indexes.push(db + 'read/index\\.ts$');
  if (name === 'domain') indexes.push(server + 'domain/(?:lore|state)/read/index\\.ts$');
  return [
    rule('same-layer-index-' + name, { path: layer + '([^/]+)/' },
      { path: layer, pathNot: [...indexes, layer + '$1/'] },
      'Cross-module imports in the same layer must use public index.ts entry points.'),
    rule('same-layer-flat-' + name, { path: layer + '(?!index\\.ts$)[^/]+\\.[cm]?[jt]s$' },
      { path: layer, pathNot: indexes }, 'Flat modules must use another module’s public index.ts.'),
    rule('same-layer-barrel-' + name, { path: layer + 'index\\.ts$' },
      { path: layer + '[^/]+/', pathNot: indexes }, 'A layer barrel also uses module public entry points.'),
  ];
});

module.exports = {
  forbidden: [
    rule('no-upward', { path: '^packages/shared(?:/|$)' }, { path: '^apps(?:/|$)' },
      'L0 shared must not import any app or CLI.'),
    ...layers.map((name, i) => rule(
      'no-upward-l' + (i + 1), { path: server + name + '/' },
      { path: [...layers.slice(i + 1).map((upper) => server + upper + '/'), ...entryPoints] },
      'Backend layers can only depend on lower layers or a same-layer public module.'
    )),
    ...sameLayer,
    rule('same-layer-l5-index', { path: server + '(api|cli)/' }, {
      path: [server + '(api|cli)/', '^apps/web/src/'],
      pathNot: [server + '$1/', server + '(?:api|cli)/index\\.ts$', '^apps/web/src/index\\.ts$'],
    }, 'L5 entry modules do not import one another’s internals.'),
    rule('same-layer-l5-web-index', { path: '^apps/web/src/' }, {
      path: server + '(api|cli)/', pathNot: server + '(?:api|cli)/index\\.ts$',
    }, 'A Web entry uses public entry points in the same layer.'),
    rule('context-readonly', { path: server + 'context/' }, {
      path: writeCapabilities,
      reachable: true,
    }, 'Context cannot reach any write-side domain module or DB capability, even through a barrel.'),
    rule('private-db-adapter', { path: project, pathNot: db }, {
      path: db, pathNot: db + '(?:read/)?index\\.ts$',
    }, 'Only the DB module may import its adapter or internals.'),
    rule('native-sqlite-only-adapter', { path: project, pathNot: db + 'node-sqlite\\.ts$' },
      { path: '^(?:node:)?sqlite$' }, 'Use the native adapter, not node:sqlite directly.'),
    rule('single-ledger-writer', { path: project, pathNot: [ledger, stateWrite] }, { path: stateWrite },
      'Only engine/ledger-writer.ts may import the state writer from outside that module.'),
    rule('single-ledger-writer-raw-db', { path: project, pathNot: [db, ledger, stateWrite, loreWrite] }, { path: dbWrite },
      'API, CLI, Web and other callers must use a mediated operation instead of a writable DB handle.'),
    rule('single-ledger-writer-no-reexport', { path: ledger }, {
      path: [stateWrite, dbWrite], dependencyTypes: ['export', 'dynamic-import', 'require', 'import-equals'],
    },
      'The ledger is the policy boundary, not a barrel for raw state writers.'),
    rule('narrator-no-write', { path: server + 'engine/narrator(?:[./_-]|$)' }, {
      path: writeCapabilities, reachable: true,
    }, 'Narrator cannot reach the ledger, a write-side domain module or a writable DB capability.'),
    rule('secret-capability-allowlist', { path: project, pathNot: [
      server + 'engine/judge\\.ts$', server + 'engine/pipeline/undercurrent\\.ts$', server + 'engine/world/', ...selfSecretClients,
    ] }, { path: secretRead }, 'Only authorized engine roles may directly import private lore capabilities.'),
    rule('public-context-no-secret-capability', { path: [
      server + 'context/layout/', server + 'engine/narrator(?:[./_-]|$)',
      server + 'engine/pipeline/(?:probe-lore|probe-memory|scene)\\.ts$',
    ] }, { path: secretRead, reachable: true }, 'Public windows cannot reach the private lore capability module, even indirectly.'),
    rule('no-unresolved', { path: project }, { couldNotResolve: true },
      'Unresolved edges cannot be checked for boundary violations.'),
  ],
  options: {
    exclude: '(^|/)(?:node_modules|dist|build)/',
    doNotFollow: { path: '(^|/)node_modules/' },
    tsPreCompilationDeps: 'specify',
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'node', 'types', 'default'],
    },
  },
};
