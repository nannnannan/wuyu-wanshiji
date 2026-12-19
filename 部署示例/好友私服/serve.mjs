/**
 * Optional single-player HTTPS ingress behind Tailscale Serve.
 * One instance per OS account. Never expose its loopback port or give players a shell.
 * No side effects on import. The usual pnpm dev and localOnly guard do not change.
 */
import { createReadStream, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createRuntime } from '../../apps/server/src/api/index.ts';
import { listenLoopback, serverPort } from '../../apps/server/src/api/listen/index.ts';

const project=fileURLToPath(new URL('../../',import.meta.url));
const publicRoot=join(project,'apps','web','dist');
const mime={
  js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',html:'text/html; charset=utf-8',
  svg:'image/svg+xml',webp:'image/webp',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',
  woff2:'font/woff2',txt:'text/plain; charset=utf-8',
};
const common={
  'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store','Referrer-Policy':'same-origin',
  'X-Frame-Options':'DENY','Cross-Origin-Resource-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const failure=(status)=>new Response(null,{status,headers:common});

function staticFiles(){
  const files=new Map();
  const root=realpathSync(publicRoot);
  for(const entry of readdirSync(root,{withFileTypes:true,recursive:true})){
    if(!entry.isFile())continue;
    const path=join(entry.parentPath,entry.name);
    const rel=relative(root,path).split(sep).join('/');
    const ext=entry.name.split('.').at(-1);
    if(rel.split('/').some(name=>name.startsWith('.'))||!Object.hasOwn(mime,ext)||realpathSync(path)!==path)continue;
    files.set('/'+rel,{path,type:mime[ext],size:statSync(path).size});
  }
  if(!files.has('/index.html'))throw new Error('没有生产前端，请先构建 apps/web/dist');
  return files;
}

export function validateDeployment(env){
  if(!env.WUYU_PORT||!env.WUYU_DATA_DIR||!isAbsolute(env.WUYU_DATA_DIR))throw new Error('需要独立的数据目录和本机端口');
  const data=realpathSync(env.WUYU_DATA_DIR);
  if(data===realpathSync(project)||data===join(realpathSync(project),'data')||!relative(publicRoot,data).startsWith('..'))
    throw new Error('请使用独立于原存档和前端的目录');
  const login=env.WUYU_LOGIN?.trim();
  if(!login||!/^[a-zA-Z0-9_.@+-]{1,180}$/.test(login)
    ||readFileSync(join(data,'owner.txt'),'utf8').trim()!==login)throw new Error('登录身份与数据目录不符');
  const site=new URL(env.WUYU_SITE_ORIGIN);
  if(site.protocol!=='https:'||!site.hostname.endsWith('.ts.net')||site.origin!==env.WUYU_SITE_ORIGIN)
    throw new Error('请使用准确的 Tailscale HTTPS 来源，结尾不要写斜杠');
  if(!statSync(join(data,'world_master.db')).size||!statSync(join(data,'config.json')).size)
    throw new Error('缺少完整的世界库或独立配置');
  const destinations=new Set();
  for(const value of (env.WUYU_MODEL_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean)){
    const url=new URL(value);
    if(url.protocol!=='https:'||url.origin!==value||!/^[a-zA-Z0-9.-]+\.[a-z]{2,}$/.test(url.hostname))
      throw new Error('模型白名单只接受 HTTPS 域名来源，不含路径');
    destinations.add(url.origin);
  }
  return {data,login,site,port:serverPort(env),destinations};
}

export function restrictedFetch(destinations){
  return async (url,init)=>{
    const target=new URL(url);
    if(!destinations.has(target.origin)||target.username||target.password||target.protocol!=='https:')
      throw new Error('模型目的地不在服主白名单内');
    return fetch(target,{...init,redirect:'error'});
  };
}

const MAX_BODY=4*1024*1024;
async function readBody(req){
  if(!req.body)return;
  const reader=req.body.getReader();
  const chunks=[];let size=0;
  try {
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_BODY){void reader.cancel().catch(()=>{});throw new RangeError();}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  return size?Buffer.concat(chunks,size):undefined;
}

export function privateHandler({site,login,port},app){
  const files=staticFiles();
  const local='http://127.0.0.1:'+port;
  return async request=>{
    const headers=request.headers;
    // Serve strips client-supplied identity headers and supplies the authenticated login.
    // This trust boundary requires a dedicated host and a loopback-only listener.
    if(headers.get('Tailscale-User-Login')!==login)return failure(403);
    const url=new URL(request.url);
    if(![site.host,'127.0.0.1:'+port,'localhost:'+port].includes(url.host))return failure(403);
    const method=request.method;
    const read=method==='GET'||method==='HEAD';
    const path=url.pathname;
    if(!path.startsWith('/api/')){
      if(!read)return failure(405);
      let key;
      try{key=path==='/'?'/index.html':decodeURIComponent(path);}catch{return failure(400);}
      const asset=files.get(key);
      if(!asset)return failure(404);
      const output={...common,'Content-Type':asset.type,'Content-Length':String(asset.size)};
      if(key.startsWith('/assets/'))output['Cache-Control']='private, max-age=3600, must-revalidate';
      return new Response(method==='HEAD'?null:Readable.toWeb(createReadStream(asset.path)),{headers:output});
    }
    const origin=headers.get('Origin'),referer=headers.get('Referer'),siteType=headers.get('Sec-Fetch-Site');
    if((!read||origin!==null)&&origin!==site.origin)return failure(403);
    if(siteType!==null&&siteType!=='same-origin'&&!(read&&siteType==='none'))return failure(403);
    if(referer!==null){
      try{if(new URL(referer).origin!==site.origin)return failure(403);}catch{return failure(403);}
    }
    if(path.startsWith('/api/inspector/')||(!read&&!/^\/api\/(?:saves|nodes|turns)(?:\/|$)/.test(path)
      &&!(method==='POST'&&path==='/api/lore/search')&&!(method==='DELETE'&&path==='/api/diagnostics')))return failure(403);
    if(Number(headers.get('Content-Length'))>MAX_BODY)return failure(413);
    let body;
    try{if(!read)body=await readBody(request);}catch(error){return failure(error instanceof RangeError?413:400);}
    // Forward a new request after authentication and CSRF validation. Never forward
    // browser credentials, identity headers, redirect hints or an arbitrary upstream URL.
    const internal=new Headers();
    for(const key of ['Accept','Content-Type','Last-Event-ID']){
      if(headers.has(key))internal.set(key,headers.get(key));
    }
    const call=new Request(local+path+url.search,{method,headers:internal,body,signal:request.signal});
    const response=await app.fetch(call);
    const output=new Headers(response.headers);
    for(const [key,value] of Object.entries(common))output.set(key,value);
    return new Response(response.body,{status:response.status,headers:output});
  };
}

export async function startFriend(env=process.env){
  const limits=validateDeployment(env);
  const runtime=createRuntime({dataDirectory:limits.data,dev:false,fetch:restrictedFetch(limits.destinations)});
  try{
    const server=await listenLoopback(privateHandler(limits,runtime.app),limits.port);
    const close=()=>{server.close();runtime.close();server.closeAllConnections();};
    return {server,close};
  }catch(error){runtime.close();throw error;}
}
if(import.meta.main){
  startFriend().then(({close})=>{
    process.once('SIGINT',close);
    process.once('SIGTERM',close);
    console.log('好友实例已在本机启动，等待 Tailscale Serve。');
  }).catch(()=>{console.error('好友实例启动失败。请检查目录、属主、配置、构建产物和端口。');process.exitCode=1;});
}
