// Context imports ./read/index.ts so it never depends on the publication side.
export { getPublicLore, searchPublicLore } from './read/index.ts';
export { publishSeedBundle, seedWorldMaster, SeedError } from './write/publish-seed.ts';
export type { SeedPublication } from './write/publish-seed.ts';
export { CanonImportError, runCanonImport, runWorldBuild } from './write/canon-import.ts';
export type { CanonImportOptions, CanonImportReport } from './write/canon-import.ts';
export {
  DEFAULT_EMBEDDING_DIM, DEFAULT_EMBEDDING_MODEL, readWorldEmbeddingMeta, rebuildWorldVectorBridges,
  runWorldEmbed, syncWorldVectorBridges, WorldEmbedError,
} from './write/embed-world.ts';
export type { VectorBridgeSyncReport, WorldEmbedBatchCall, WorldEmbedOptions, WorldEmbedReport } from './write/embed-world.ts';
export { composeWorld } from './write/compose-world.ts';
export type { ComposeInput, ComposeReport } from './write/compose-world.ts';
export { DEFAULT_PACK_ROOT, loadPacks, readPackIndexInput, readPackSources } from './packs/load.ts';
export type { LoadedPack, PackIndexFiles } from './packs/load.ts';
export { mergeBatch, PackDataError } from './packs/merge.ts';
export { buildPackIndex } from './packs/index-build.ts';
export { validatePacks } from './packs/validate.ts';
export type { PackValidationReady, ValidateFiles, ValidateOptions } from './packs/validate.ts';
export { PackValidationInputError } from './packs/validation-input.ts';
export type { BatchAudit, Gate, Issue, ValidateReport } from './packs/validation-types.ts';
