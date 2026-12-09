import { Hono } from 'hono';
import type { StoryEngine } from '../../engine/index.ts';
import { debugPage } from '../debug/index.ts';
import { ApiFault, errorResponse, jsonRoute, localOnly, readInputs } from '../http/index.ts';
import type { ErrorCode } from '../http/index.ts';
import { createLocalRoutes } from '../local/index.ts';

/** The HTTP layer delegates story operations to the engine's public interface. */
export type StoryRoutes = Pick<StoryEngine, 'createSave' | 'createOpening' | 'listSaves' | 'save' | 'state' | 'tree' | 'turn' | 'abort' | 'retryTurn'
  | 'swipe' | 'select' | 'continue' | 'edit' | 'hide' | 'switchBranch' | 'checkpoint' | 'inspector' | 'inspectorDiff' | 'advance' | 'dial'>;

type AppOptions = Parameters<typeof createLocalRoutes>[0] & {
  story: StoryRoutes;
  dev: boolean;
  turnStream(turnId: string, lastEventId: string | undefined, request: Request): Response;
  globalStream(request: Request): Response;
  storyError(error: unknown): ErrorCode | undefined;
};

export function createApp(options: AppOptions) {
  const { story, dev } = options;
  const app = new Hono();
  app.use('*', localOnly);
  app.use('*', async (c, next) => {
    if (options.signal.aborted) return errorResponse(c, 'UNAVAILABLE');
    await next();
  });
  app.onError((error, c) => errorResponse(c, error instanceof ApiFault ? error.code : options.storyError(error) ?? 'INTERNAL_ERROR'));
  app.notFound((c) => errorResponse(c, 'NOT_FOUND'));

  const devOnly = () => { if (!dev) throw new ApiFault('NOT_FOUND'); };
  const inspector = (id: string) => {
    const snap = story.inspector(id);
    if (!snap) throw new ApiFault('NOT_FOUND');
    return snap;
  };

  return app.route('/', createLocalRoutes(options))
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
      const created = story.createSave({ name: body.name, mode: body.mode, character: body.character });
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
    .post('/api/nodes/:nodeId/swipe', jsonRoute('POST /api/nodes/:nodeId/swipe', ({ params }) => story.swipe(params.nodeId)))
    .post('/api/nodes/:nodeId/select', jsonRoute('POST /api/nodes/:nodeId/select', ({ params }) => story.select(params.nodeId)))
    .post('/api/nodes/:nodeId/continue', jsonRoute('POST /api/nodes/:nodeId/continue', ({ params }) => story.continue(params.nodeId)))
    .post('/api/nodes/:nodeId/edit', jsonRoute('POST /api/nodes/:nodeId/edit', ({ params, body }) => story.edit(params.nodeId, body.text)))
    .post('/api/nodes/:nodeId/hide', jsonRoute('POST /api/nodes/:nodeId/hide', ({ params, body }) => story.hide(params.nodeId, body.hidden)))
    .post('/api/saves/:id/branches/switch', jsonRoute('POST /api/saves/:id/branches/switch', ({ params, body }) =>
      story.switchBranch(params.id, body.nodeId)))
    .post('/api/saves/:id/checkpoints', jsonRoute('POST /api/saves/:id/checkpoints', ({ params, body }) => story.checkpoint(params.id, body)))
    .get('/api/inspector/:turnId', (c) => {
      devOnly();
      return jsonRoute('GET /api/inspector/:turnId', ({ params, query }) =>
        query.diff ? story.inspectorDiff(params.turnId, query.diff) : inspector(params.turnId))(c);
    })
    .post('/api/saves/:id/season/advance', jsonRoute('POST /api/saves/:id/season/advance', ({ params }) => story.advance(params.id)))
    .post('/api/saves/:id/sandbox/dial', jsonRoute('POST /api/saves/:id/sandbox/dial', ({ params, body }) => story.dial(params.id, body.seasons)))
    .get('/api/events', (c) => c.req.method === 'HEAD' ? c.body(null, 204) : options.globalStream(c.req.raw));
}

export type AppType = ReturnType<typeof createApp>;
