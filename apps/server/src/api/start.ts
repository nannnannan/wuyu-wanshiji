import { createRuntime } from './index.ts';
import { listenLoopback, serverPort, SERVER_HOST } from './listen/index.ts';

async function main() {
  const port = serverPort();
  const dev = process.argv.includes('--dev') && process.env.NODE_ENV !== 'production';
  const runtime = createRuntime({ dev });
  let server: Awaited<ReturnType<typeof listenLoopback>>;
  try { server = await listenLoopback((request) => runtime.app.fetch(request), port); }
  catch (error) { runtime.close(); throw error; }

  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    server.close();
    try { runtime.close(); }
    catch { process.exitCode = 1; }
    finally { server.closeAllConnections(); }
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.on('error', () => { process.exitCode = 1; stop(); });
  process.stdout.write('五域万世纪已监听 http://' + SERVER_HOST + ':' + port + (dev ? '/debug' : '') + '\n');
}

void main().catch(() => {
  process.stderr.write('无法启动本机服务器。请检查 WUYU_PORT 是否有效、端口是否被占用，以及本地数据是否可读。\n');
  process.exitCode = 1;
});
