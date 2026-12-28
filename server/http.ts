import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { Platform, cookieName, groupPath } from './platform.ts'
import { providerId } from './providers.ts'
import { equal, rememberSeconds } from './accounts.ts'
import { ZodError } from 'zod'
import { mcp } from './mcp.ts'
import { AppError, type Store } from './store.ts'

function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
async function read(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new AppError('Expected JSON.', 415)
  const chunks: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > 256 * 1024) throw new AppError('Request too large.', 413)
    chunks.push(part)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new AppError('Invalid JSON.') }
}

const types: Record<string, string> = {
  '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.html': 'text/html'
}

export function makeServer(store: Store, setupKey = '', appOrigin = '') {
  const configured = appOrigin ? new URL(appOrigin) : null
  if (configured && !setupKey) throw new Error('Set PACEPINE_PASSWORD when configuring PACEPINE_ORIGIN.')
  const platform = new Platform(store,setupKey)
  const server = createServer(async (req, res) => {
    try {
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
      const host = req.headers.host ?? ''
      const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
      const origin = req.headers.origin
      if ((!local && host !== configured?.host) ||
          (origin && origin !== (host === configured?.host ? configured.origin : 'http://' + host))) {
        throw new AppError('Unrecognized host or origin.', 403)
      }
      const url = new URL(req.url!, 'http://localhost')
      const method=req.method, path=url.pathname
      const base=host===configured?.host ? configured.origin : 'http://'+host
      const secure=base.startsWith('https:') ? '; Secure' : ''
      function getCookie(key:string) {
        const value=req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith(key+'='))?.slice(key.length+1)
        return value && /^[a-f0-9]{64}$/.test(value) ? value : ''
      }
      const sessionCookie=(slug:string,value:string,remember=false)=>cookieName(slug)+'='+value+
        '; HttpOnly; Path=/; SameSite=Strict'+(!value?'; Max-Age=0':remember?'; Max-Age='+rememberSeconds:'')+secure
      if (path === '/health') return json(res, { ok: true })
      const endpoint=path.match(/^\/mcp(?:\/([a-z0-9-]+))?$/)
      if (endpoint) {
        const slug=endpoint[1] || 'main'
        const validToken=()=> equal(req.headers.authorization ?? '', 'Bearer ' + platform.space(slug).store.token())
        if (!validToken()) {
          res.setHeader('WWW-Authenticate', 'Bearer')
          throw new AppError('Use the bearer token from MCP server settings.', 401)
        }
        if (method !== 'POST') {
          res.setHeader('Allow', 'POST')
          throw new AppError('Use Streamable HTTP POST.', 405)
        }
        const body=await read(req)
        if (!validToken()) throw new AppError('Token changed.',401)
        return await mcp(platform.space(slug).store,req,res,body)
      }
      if (path==='/api/register' && method==='POST') {
        const {slug,sid}=await platform.register(await read(req))
        res.setHeader('Set-Cookie',sessionCookie(slug,sid))
        return json(res,{path:groupPath(slug)},201)
      }
      if (path==='/api/registration' && method==='GET') return json(res,{registration:platform.registration()})
      if (/^\/api\/oidc\/[a-z]+\/callback$/.test(path) && method==='GET') {
        const callback=new URL(path+url.search,base)
        const flow=platform.providers.take(getCookie('pp_oidc'),callback)
        const cookies=['pp_oidc=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'+secure]
        let result='failed'
        try {
          const identity=await platform.providers.finish(flow,callback)
          const auth=flow.slug==='system'?platform.system:platform.space(flow.slug).accounts
          if (flow.linkSid) {
            auth.link(flow.linkSid,identity)
            result='linked'
          } else {
            const next=auth.federatedLogin(identity,flow.remember)
            cookies.push(sessionCookie(flow.slug,next,auth.remembered(next)))
            result='signed-in'
          }
        } catch (err) {
          if (err instanceof AppError && err.status===403) result='unlinked'
        }
        res.writeHead(303,{'Set-Cookie':cookies,Location:groupPath(flow.slug)+'?sso='+result,
          'Cache-Control':'no-store','Referrer-Policy':'no-referrer'})
        return res.end()
      }
      if (path.startsWith('/api/')) {
        const scoped=path.match(/^\/api\/(system|w\/([a-z0-9-]+))\/(.*)$/)
        if (scoped?.[2]==='system') throw new AppError('Unknown workspace.',404)
        const slug=scoped ? scoped[2] || 'system' : 'main'
        const system=slug==='system'
        const route=scoped ? '/api/'+scoped[3] : path
        const data=method==='GET'?undefined:await read(req)
        const space=system?null:platform.space(slug)
        const accounts=space?.accounts ?? platform.system
        const sid=getCookie(cookieName(slug))
        if (route==='/api/session' && method==='GET') {
          const info=accounts.status(sid)
          return json(res,{...info,setup:!system && slug==='main' && info.setup,
            pending:accounts.pending(sid),providers:platform.providers.active(),
            workspace:system?'System administration':platform.group(slug).name,registration:platform.registration()})
        }
        const cookie = (value: string) => {
          accounts.logout(sid)
          res.setHeader('Set-Cookie',sessionCookie(slug,value,accounts.remembered(value)))
        }
        if (method==='POST' && (route==='/api/login' || (route==='/api/setup' && slug==='main'))) {
          const next=route==='/api/setup'?await accounts.setup(data):await accounts.login(data,req.socket.remoteAddress??'local')
          if (!next) return json(res,{mustChange:true})
          cookie(next)
          return json(res,{ok:true,pending:accounts.pending(next)})
        }
        if (route==='/api/verify' && method==='POST') {
          cookie(accounts.verify(sid,data))
          return json(res,{ok:true})
        }
        if (route==='/api/logout' && method==='POST') {
          cookie('')
          return json(res,{ok:true})
        }
        if (route==='/api/sso/start' && method==='POST') {
          const provider=providerId.parse(data?.provider)
          const link=data?.link===true
          if (link) await accounts.confirm(sid,data)
          const start=await platform.providers.begin(provider,base,slug,link?sid:undefined,data?.remember===true)
          res.setHeader('Set-Cookie','pp_oidc='+start.browser+'; HttpOnly; Path=/; SameSite=Lax; Max-Age=300'+secure)
          return json(res,{url:start.url})
        }
        const adminOnly=system || /^\/api\/(token|samples|accounts|categories)(\/|$)/.test(route)
        const user=accounts.authorize(sid,adminOnly)
        if (route==='/api/security' && method==='GET') return json(res,{...accounts.security(sid),providers:platform.providers.active()})
        if (route==='/api/sso/unlink' && method==='POST') {
          await accounts.unlink(sid,data,providerId.parse(data?.provider))
          return json(res,{ok:true})
        }
        if (route==='/api/mfa/enroll' && method==='POST') return json(res,await accounts.enroll(sid,data,slug))
        if (route==='/api/mfa/activate' && method==='POST') return json(res,accounts.activate(sid,data))
        if (route==='/api/mfa/disable' && method==='POST') {
          await accounts.disableMfa(sid,data)
          return json(res,{ok:true})
        }
        if (route==='/api/username' && method==='POST') {
          return json(res,{username:await accounts.changeUsername(sid,data)})
        }
        if (route==='/api/password' && method==='POST') {
          cookie(await accounts.changePassword(sid,data))
          return json(res,{ok:true})
        }
        const managed=system && route.match(/^\/api\/workspaces\/([a-z0-9-]+)(\/accounts(?:\/.*)?)$/)
        const accountRoute=(managed ? managed[2] : system ? '' : route.slice(4)).match(/^\/accounts(?:\/([\w-]+)(\/reset)?)?$/)
        if (accountRoute) {
          const [,id,reset]=accountRoute
          const target=managed ? platform.space(managed[1],true).accounts : accounts
          const actor=system ? {system:platform.system,sid} : sid
          if (!id && method==='GET') return json(res,target.list(actor))
          if (!id && method==='POST') return json(res,await target.add(actor,data),201)
          if (id && reset && method==='POST') return json(res,await target.reset(actor,id))
          if (id && !reset && method==='PATCH') {
            target.update(actor,id,data)
            return json(res,{ok:true})
          }
          throw new AppError('Unknown account operation.',404)
        }
        if (system || !space) {
          if (route==='/api/overview' && method==='GET') return json(res,platform.summary())
          const target=route.match(/^\/api\/workspaces\/([a-z0-9-]+)$/)
          const provider=route.match(/^\/api\/providers\/([a-z]+)$/)
          if (method==='PATCH' && target) platform.edit(target[1],data)
          else if (method==='PATCH' && provider) platform.providers.save(providerId.parse(provider[1]),data)
          else if (method==='PATCH' && route==='/api/registration') platform.setRegistration(data)
          else throw new AppError('Unknown system operation.',404)
          return json(res,{ok:true})
        }
        const store=space.store
        if (route==='/api/state' && method==='GET') return json(res,{...await store.cachedState(),user,workspace:platform.group(slug).name})
        if (route === '/api/token') {
          if (method === 'POST') store.rotate()
          if (method === 'GET' || method === 'POST') return json(res, { token: store.token() })
        }
        if (route === '/api/samples' && method === 'DELETE') {
          store.clearExamples()
          return json(res, { ok: true })
        }
        if (route === '/api/goals' && method === 'POST') return json(res, store.write(data), 201)
        const goal = route.match(/^\/api\/goals\/([\w-]+)$/)?.[1]
        if (goal && method === 'PATCH') return json(res, store.write(data, goal))
        if (goal && method === 'DELETE') {
          store.remove(goal, data?.version)
          return json(res, { ok: true })
        }
        if (route === '/api/categories' && method === 'POST') return json(res, store.category(data), 201)
        const category = route.match(/^\/api\/categories\/([\w-]+)$/)?.[1]
        if (category && method === 'PATCH') return json(res, store.category(data, category))
        throw new AppError('Endpoint not found.', 404)
      }
      const appRoute=['/','/login','/signup','/admin'].includes(path) || /^\/w\/[a-z0-9-]+$/.test(path)
      if (method === 'GET' && (appRoute || path === '/mark.svg' || /^\/assets\/[\w.-]+$/.test(path))) {
        const file = appRoute ? '/index.html' : path
        const data = await readFile('dist' + file).catch(() => { throw new AppError('File not found.', 404) })
        res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream',
          'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
        return res.end(data)
      }
      throw new AppError('Not found.', 404)
    } catch (e) {
      if (res.headersSent) return res.end()
      if (e instanceof AppError) return json(res, { error: e.message }, e.status)
      if (e instanceof ZodError) {
        const issue = e.issues[0]
        return json(res, { error: [issue.path.join('.'), issue.message].filter(Boolean).join(' – ') }, 400)
      }
      console.error(e)
      json(res, { error: 'Unexpected server error.' }, 500)
    }
  })
  server.on('close',()=>platform.close())
  return server
}
