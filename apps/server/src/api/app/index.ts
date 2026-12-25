import { Hono } from 'hono';
import { createDiagnostics, type Diagnostics } from '../../infra/diagnostics/index.ts';
import { StoryArcCatalogQuerySchema, StoryArcCatalogSchema, type DiagnosticInput } from '@wuyu/shared';
import type { StoryEngine } from '../../engine/index.ts';
import { debugPage } from '../debug/index.ts';
import { ApiFault, apiError, errorResponse, jsonRoute, localOnly, readInputs } from '../http/index.ts';
import type { ErrorCode } from '../http/index.ts';
import { createLocalRoutes } from '../local/index.ts';

/** The HTTP layer delegates story operations to the engine's public interface. */
export type StoryRoutes = Pick<StoryEngine, 'createSave' | 'createOpening' | 'listSaves' | 'save' | 'state' | 'tree' | 'turn' | 'abort' | 'retryTurn'
  | 'swipe' | 'select' | 'continue' | 'edit' | 'hide' | 'switchBranch' | 'checkpoint' | 'inspector' | 'inspectorDiff' | 'advance' | 'yearStatus' | 'dial'
  | 'publicReceipt' | 'dailySummaryTarget' | 'listDailySummaries' | 'generateDailySummary' | 'patchDailySummary' | 'deleteDailySummary' | 'contextManagement'
  | 'dynamicLore' | 'editDynamicLore' | 'deleteDynamicLore' | 'runLoreScribe' | 'updateObsession' | 'compilePlayerBook' | 'updatePlayerBook'
  | 'presets' | 'patchPresets' | 'castMemory' | 'memoryTasks' | 'dailyVersions' | 'restoreDaily' | 'promptLens' | 'previewLens'
  | 'codex' | 'codexDetail'
  | 'retryMemory' | 'patchContextManagement' | 'crisisCatalog' | 'storyArcCatalog' | 'activeStorySpines' | 'listCrises' | 'drawCrisis' | 'patchCrisisConfig' | 'patchCrisis'>;

type AppOptions = Parameters<typeof createLocalRoutes>[0] & {
  diagnostics?: Diagnostics;
  story: StoryRoutes;
  dev: boolean;
  turnStream(turnId: string, lastEventId: string | undefined, request: Request): Response;
  globalStream(request: Request): Response;
  storyError(error: unknown): ErrorCode | undefined;
};

function actionFor(route: string, method: string): DiagnosticInput['action'] {
  if (route.endsWith('/probe')) return '通道测试';
  if (route.includes('/settings/')) return '设置';
  if (route.includes('/codex')) return '图鉴';
  if (/presets|npc-patches/u.test(route)) return '预设';
  if (route.includes('/lens')) return '提示词';
  if (route.endsWith('/opening')) return '开场';
  if (route.endsWith('/continue')) return '续写';
  if (route.endsWith('/swipe')) return '换稿';
  if (route.includes('/turns')) return '对话';
  if (/memory|summaries|dynamic-lore|player-lore/u.test(route)) return '记忆';
  if (/year|season/u.test(route)) return '年度推演';
  if (route.includes('/saves')) return '存档';
  return method === 'GET' ? '读取' : '写入';
}

export function createApp(options: AppOptions) {
  const { story, dev } = options;
  const diagnostics = options.diagnostics ?? createDiagnostics(options.dataDirectory);
  const app = new Hono();
  app.use('*', localOnly);
  app.use('*', async (c, next) => {
    if (options.signal.aborted) return errorResponse(c, 'UNAVAILABLE');
    await next();
  });
  app.onError((error, c) => {
    const code = error instanceof ApiFault ? error.code : options.storyError(error) ?? 'INTERNAL_ERROR';
    const { status, body } = apiError(code);
    if (code !== 'CROSS_ORIGIN' && c.req.routePath !== '/api/diagnostics') diagnostics.record({
      source:'api', level:status >= 500 ? 'error' : 'warning', code, status,
      ...(error instanceof ApiFault && error.upstreamStatus ? {upstreamStatus:error.upstreamStatus}:{}),
      action:actionFor(c.req.routePath,c.req.method),
    });
    // Use the route pattern and the public error catalog, never untrusted URLs, headers or upstream text.
    if (status >= 500 || code.startsWith('UPSTREAM_')) console.error('[api]', c.req.method, c.req.routePath, status, code, body.message);
    return errorResponse(c, code, 'latest' in error ? error.latest : undefined);
  });
  app.notFound((c) => errorResponse(c, 'NOT_FOUND'));

  const devOnly = () => { if (!dev) throw new ApiFault('NOT_FOUND'); };
  const inspector = (id: string) => {
    const snap = story.inspector(id);
    if (!snap) throw new ApiFault('NOT_FOUND');
    return snap;
  };

  return app.route('/', createLocalRoutes(options))
    .get('/api/diagnostics', jsonRoute('GET /api/diagnostics', () => diagnostics.read()))
    .delete('/api/diagnostics', jsonRoute('DELETE /api/diagnostics', () => {
      if (!diagnostics.clear()) throw new ApiFault('INTERNAL_ERROR');
      return {ok:true};
    }))
    .get('/debug', (c) => {
      devOnly();
      return c.html(debugPage, 200, {
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        'Referrer-Policy': 'no-referrer',
      });
    })
    .post('/api/saves', jsonRoute('POST /api/saves', async ({ body }, c) => {
      if (!body.generateOpening) return story.createSave(body);
      const created = story.createSave({ name: body.name, mode: body.mode, character: body.character, ...(body.pack?{pack:body.pack}:{}) });
      const opening = await story.createOpening(
        created.saveId,
        { mode: body.openingMode ?? 'curated' },
        AbortSignal.any([options.signal, c.req.raw.signal]),
      );
      return { saveId: created.saveId, opening };
    }))
    .post('/api/saves/:id/opening', jsonRoute('POST /api/saves/:id/opening', ({ params, body }, c) =>
      story.createOpening(params.id, body, AbortSignal.any([options.signal, c.req.raw.signal]))))
    .get('/api/saves', jsonRoute('GET /api/saves', () => story.listSaves()))
    .get('/api/saves/:id', jsonRoute('GET /api/saves/:id', ({ params }) => story.save(params.id)))
    .get('/api/saves/:id/state', jsonRoute('GET /api/saves/:id/state', ({ params, query }) => story.state(params.id, query.head)))
    .get('/api/saves/:id/tree', jsonRoute('GET /api/saves/:id/tree', ({ params, query }) => story.tree(params.id, query)))
    .post('/api/saves/:id/turns', jsonRoute('POST /api/saves/:id/turns', ({ params, body }) => story.turn(params.id, body)))
    .get('/api/turns/:turnId/stream', async (c) => {
      if (c.req.method === 'HEAD') return c.body(null, 204);
      const { params, headers } = await readInputs(c, 'GET /api/turns/:turnId/stream');
      return options.turnStream(params.turnId, headers['last-event-id'], c.req.raw);
    })
    .post('/api/turns/:turnId/abort', jsonRoute('POST /api/turns/:turnId/abort', ({ params }) => story.abort(params.turnId)))
    .post('/api/turns/:id/retry', jsonRoute('POST /api/turns/:id/retry', ({ params }) => story.retryTurn(params.id)))
    .post('/api/saves/:id/memory-tasks/:taskId/retry', jsonRoute('POST /api/saves/:id/memory-tasks/:taskId/retry',
      ({ params }) => story.retryMemory(params.id, params.taskId)))
    .post('/api/nodes/:nodeId/swipe', jsonRoute('POST /api/nodes/:nodeId/swipe', ({ params, body }) => story.swipe(params.nodeId, body)))
    .post('/api/nodes/:nodeId/select', jsonRoute('POST /api/nodes/:nodeId/select', ({ params }) => story.select(params.nodeId)))
    .post('/api/nodes/:nodeId/continue', jsonRoute('POST /api/nodes/:nodeId/continue', ({ params }) => story.continue(params.nodeId)))
    .post('/api/nodes/:nodeId/edit', jsonRoute('POST /api/nodes/:nodeId/edit', ({ params, body }) => story.edit(params.nodeId, body.text)))
    .post('/api/nodes/:nodeId/hide', jsonRoute('POST /api/nodes/:nodeId/hide', ({ params, body }) => story.hide(params.nodeId, body.hidden)))
    .post('/api/saves/:id/branches/switch', jsonRoute('POST /api/saves/:id/branches/switch', ({ params, body }) =>
      story.switchBranch(params.id, body.nodeId)))
    .post('/api/saves/:id/checkpoints', jsonRoute('POST /api/saves/:id/checkpoints', ({ params, body }) => story.checkpoint(params.id, body)))
    .get('/api/nodes/:nodeId/receipt', jsonRoute('GET /api/nodes/:nodeId/receipt', ({ params }) => story.publicReceipt(params.nodeId)))
    .get('/api/inspector/:turnId', (c) => {
      devOnly();
      return jsonRoute('GET /api/inspector/:turnId', ({ params, query }) =>
        query.diff ? story.inspectorDiff(params.turnId, query.diff) : inspector(params.turnId))(c);
    })
    .get('/api/crises/catalog', jsonRoute('GET /api/crises/catalog',
      ({ query }) => story.crisisCatalog(query)))
    .get('/api/story-arcs', (c) => {
      const params = new URL(c.req.url).searchParams;
      const fields = Object.fromEntries(params);
      if ([...params].length !== Object.keys(fields).length) throw new ApiFault('INVALID_REQUEST');
      const parsed = StoryArcCatalogQuerySchema.safeParse(fields);
      if (!parsed.success) throw new ApiFault('INVALID_REQUEST');
      const catalog = story.storyArcCatalog({
        ...(parsed.data.region ? { region: parsed.data.region } : {}),
        ...(parsed.data.scope ? { scope: parsed.data.scope } : {}),
      });
      const activeSpines = parsed.data.saveId ? story.activeStorySpines(parsed.data.saveId) : undefined;
      return c.json(StoryArcCatalogSchema.parse({
        ...catalog,
        ...(activeSpines === undefined ? {} : { activeSpines }),
      }));
    })
    .get('/api/saves/:id/crises', jsonRoute('GET /api/saves/:id/crises',
      ({ params }) => story.listCrises(params.id)))
    .post('/api/saves/:id/crises/draw', jsonRoute('POST /api/saves/:id/crises/draw',
      ({ params, body }) => story.drawCrisis(params.id, body)))
    .patch('/api/saves/:id/crises/config', jsonRoute('PATCH /api/saves/:id/crises/config',
      ({ params, body }) => story.patchCrisisConfig(params.id, body)))
    .patch('/api/saves/:id/crises/:crisisId', jsonRoute('PATCH /api/saves/:id/crises/:crisisId',
      ({ params, body }) => story.patchCrisis(params.id, params.crisisId, body)))
    .get('/api/saves/:id/daily-summary-target', jsonRoute('GET /api/saves/:id/daily-summary-target',
      ({ params, query }) => story.dailySummaryTarget(params.id, query)))
    .get('/api/saves/:id/daily-summaries', jsonRoute('GET /api/saves/:id/daily-summaries',
      ({ params, query }) => story.listDailySummaries(params.id, query)))
    .post('/api/saves/:id/daily-summaries', jsonRoute('POST /api/saves/:id/daily-summaries',
      ({ params, body }) => story.generateDailySummary(params.id, body)))
    .post('/api/saves/:id/daily-summaries/generate', jsonRoute('POST /api/saves/:id/daily-summaries/generate',
      ({ params, body }) => story.generateDailySummary(params.id, body)))
    .patch('/api/saves/:id/daily-summaries/:summaryId', jsonRoute('PATCH /api/saves/:id/daily-summaries/:summaryId',
      ({ params, body }) => story.patchDailySummary(params.id, params.summaryId, body)))
    .delete('/api/saves/:id/daily-summaries/:summaryId', jsonRoute('DELETE /api/saves/:id/daily-summaries/:summaryId',
      ({ params, body }) => story.deleteDailySummary(params.id, params.summaryId, body)))
    .get('/api/saves/:id/presets', jsonRoute('GET /api/saves/:id/presets', ({params}) => story.presets(params.id)))
    .get('/api/saves/:id/lens', jsonRoute('GET /api/saves/:id/lens', ({params,query}) => story.promptLens(params.id,query.nodeId)))
    .post('/api/saves/:id/lens/preview', jsonRoute('POST /api/saves/:id/lens/preview', ({params,body}) => story.previewLens(params.id,body)))
    .patch('/api/saves/:id/presets', jsonRoute('PATCH /api/saves/:id/presets', ({params,body}) => story.patchPresets(params.id,body)))
    .put('/api/saves/:id/npc-patches/:npcId', jsonRoute('PUT /api/saves/:id/npc-patches/:npcId',
      ({params,body:{note,...guard}}) => story.patchPresets(params.id,{...guard,patches:[{npcId:params.npcId,note}]})))
    .get('/api/saves/:id/cast-memory', jsonRoute('GET /api/saves/:id/cast-memory', ({params}) => story.castMemory(params.id)))
    .get('/api/saves/:id/codex', jsonRoute('GET /api/saves/:id/codex', ({ params, query }) => story.codex(params.id, query)))
    .get('/api/saves/:id/codex/:loreId', jsonRoute('GET /api/saves/:id/codex/:loreId',
      ({ params, query }) => story.codexDetail(params.id, params.loreId, query)))
    .get('/api/saves/:id/dynamic-lore', jsonRoute('GET /api/saves/:id/dynamic-lore', ({params}) => story.dynamicLore(params.id)))
    .post('/api/saves/:id/player-lore/compile',jsonRoute('POST /api/saves/:id/player-lore/compile',
      ({params,body},c)=>story.compilePlayerBook(params.id,body,c.req.raw.signal)))
    .patch('/api/saves/:id/player-lore',jsonRoute('PATCH /api/saves/:id/player-lore',
      ({params,body})=>story.updatePlayerBook(params.id,body)))
    .patch('/api/saves/:id/dynamic-lore/:loreId', jsonRoute('PATCH /api/saves/:id/dynamic-lore/:loreId',
      ({params, body}) => story.editDynamicLore(params.id, params.loreId, body)))
    .delete('/api/saves/:id/dynamic-lore/:loreId', jsonRoute('DELETE /api/saves/:id/dynamic-lore/:loreId',
      ({params}) => story.deleteDynamicLore(params.id, params.loreId)))
    .post('/api/saves/:id/lore-scribe/run', jsonRoute('POST /api/saves/:id/lore-scribe/run',
      ({params, body}) => story.runLoreScribe(params.id, body.nodeId)))
    .patch('/api/saves/:id/obsession', jsonRoute('PATCH /api/saves/:id/obsession',
      ({params, body}) => story.updateObsession(params.id, body)))
    .get('/api/saves/:id/memory-tasks', jsonRoute('GET /api/saves/:id/memory-tasks', ({params}) => story.memoryTasks(params.id)))
    .get('/api/saves/:id/daily-summaries/:summaryId/versions', jsonRoute('GET /api/saves/:id/daily-summaries/:summaryId/versions',
      ({params}) => story.dailyVersions(params.id,params.summaryId)))
    .post('/api/saves/:id/daily-summaries/:summaryId/restore', jsonRoute('POST /api/saves/:id/daily-summaries/:summaryId/restore',
      ({params,body}) => story.restoreDaily(params.id,params.summaryId,body)))
    .get('/api/saves/:id/context-management', jsonRoute('GET /api/saves/:id/context-management',
      ({ params }) => story.contextManagement(params.id)))
    .patch('/api/saves/:id/context-management', jsonRoute('PATCH /api/saves/:id/context-management',
      ({ params, body }) => story.patchContextManagement(params.id, body)))
    .get('/api/saves/:id/year/status', jsonRoute('GET /api/saves/:id/year/status', ({ params }) => story.yearStatus(params.id)))
    .post('/api/saves/:id/year/advance', jsonRoute('POST /api/saves/:id/year/advance', ({ params }) => story.advance(params.id)))
    .post('/api/saves/:id/season/advance', jsonRoute('POST /api/saves/:id/season/advance', ({ params }) => story.advance(params.id)))
    .post('/api/saves/:id/sandbox/dial', jsonRoute('POST /api/saves/:id/sandbox/dial', ({ params, body }) => story.dial(params.id, body.seasons)))
    .get('/api/events', (c) => c.req.method === 'HEAD' ? c.body(null, 204) : options.globalStream(c.req.raw));
}

export type AppType = ReturnType<typeof createApp>;
