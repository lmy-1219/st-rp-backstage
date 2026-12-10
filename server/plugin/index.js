// ST 服务端插件：把 /api/plugins/rp-emergence/* 原样转给本机后台。
// 浏览器只跟 ST 同一个地址说话 ⇒ 远程/手机玩也能用，且继承 ST 自己的登录保护（白皮书 §9.1-1）。
// 配置在同目录 config.json：{ "port": <后台端口>, "autoStart": { "entry": "<仓库>/core/main.mjs", "home": "<数据目录>" }, "update": { "follow": "origin/main" } }
// 后台没起来时，只是这些接口返回 503；ST 本身不受影响（N-40）。
// 先拉后台；旧布局跟版本在后台进行，新布局由酒馆更新代码。
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const info = {
    id: 'rp-emergence',
    name: 'rp_emergence',
    description: '转发到本机 rp_emergence 后台',
};

// 插件独立部署，不能 import core；此默认值须和 core/local.mjs 保持一致。
const DEFAULT_PORT = 8019;
const here = path.dirname(fileURLToPath(import.meta.url));
export function pluginPaths(dir=here) {
    const root=path.resolve(dir,'..','..');
    let layout2=false;
    try{layout2=JSON.parse(fs.readFileSync(path.join(root,'release.json'),'utf8')).layout===2;}catch{}
    return {repo:layout2?root:path.resolve(dir,'..'),stRoot:layout2?path.resolve(root,'..','..'):path.resolve(dir,'..','..'),config:layout2?path.join(root,'config.json'):path.join(dir,'config.json'),fallbackConfig:path.join(dir,'config.json'),entry:path.resolve(dir,'..','core','main.mjs'),layout2};
}
const stRoot = pluginPaths().stRoot;
// 接口名只认小写字母和连字符，其余由后台自己认（以后加接口不用改插件、不用重启 ST）
const ROUTE = /^[a-z][a-z-]{0,39}$/;
const SHORT_TIMEOUT = 30000;
const LONG_TIMEOUT = 240000;
const LONG = new Set(['slot', 'fresh', 'stage-probe', 'update', 'arrive', 'leave']);   // 要等模型或要拉代码的，多等一会儿（后台连着一分半没动静才算模型卡住，这里得等得更久）

function forwardTimeout(route, body) {
    if (route === 'turn' && body.peek !== true) {
        const { timeoutMs } = body;
        return Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, LONG_TIMEOUT) : LONG_TIMEOUT;
    }
    return LONG.has(route) ? LONG_TIMEOUT : SHORT_TIMEOUT;
}

export function readConfig() {
    const paths=pluginPaths();let config={};
    const file=fs.existsSync(paths.config)?paths.config:paths.fallbackConfig;
    try { config=JSON.parse(fs.readFileSync(file,'utf8')); } catch {}
    if(paths.layout2||fs.existsSync(paths.entry))config={...config,autoStart:{entry:paths.entry,home:path.join(stRoot,'data','rp-emergence'),...config.autoStart}};
    return config;
}
function codeRepo(entry) {const parent=path.resolve(path.dirname(entry),'..');return path.basename(parent)==='server'&&fs.existsSync(path.join(parent,'..','release.json'))?path.resolve(parent,'..'):parent;}

async function health(base) {
    try { return (await fetch(`${base}/v1/health`, { signal: AbortSignal.timeout(5000) })).ok; }
    catch { return false; }
}

// ST 自己出网用的代理（config.yaml 的 requestProxy，或者启动 ST 时的 --requestProxyEnabled/--requestProxyUrl）：后台调模型也走它。
// 试玩 9/30：代理只写在 ST 的配置里、不在系统环境变量里；后台以前碰巧从带代理的窗口继承到，重启一次换成双击 ST 拉起的那份，就直连不上中转了。
// 配置里写了 "proxy" 就用它（写 "off" 就不走代理）。只认 http(s) 代理（Node 自带的 fetch 不认 socks）。
export function stProxy(config) {
    if (typeof config.proxy === 'string') return config.proxy === 'off' ? null : config.proxy;
    const argv = process.argv.join(' ');
    let on = false, url = null;
    try {
        const text = fs.readFileSync(path.join(stRoot, 'config.yaml'), 'utf8');
        const block = /^requestProxy:[^\n]*\n((?:[ \t#].*\n?|\s*\n)*)/m.exec(text)?.[1] ?? '';
        on = /^\s+enabled:\s*true\b/m.test(block);
        url = /^\s+url:\s*["']?([^"'\s#]+)/m.exec(block)?.[1] ?? null;
    } catch {}
    if (/--requestProxyEnabled(?![= ]false)/.test(argv)) on = true;
    url = /--requestProxyUrl[= ](\S+)/.exec(argv)?.[1] ?? url;
    return on && url && /^https?:\/\//.test(url) ? url : null;
}

// 后台没在跑就把它作为独立进程拉起来；它和 ST 互不牵连。
let lastStart = 0;
export function openCoreLog(config) {
    const home = path.resolve(config.autoStart?.home ?? path.join(stRoot, 'data', 'rp-emergence'));
    fs.mkdirSync(home, { recursive: true });
    const file = path.join(home, '后台日志.txt');
    if (fs.existsSync(file) && fs.statSync(file).size > 1024 * 1024) {
        const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size, tail = Buffer.alloc(200 * 1024);
        try { fs.readSync(fd, tail, 0, tail.length, size - tail.length); } finally { fs.closeSync(fd); }
        let start = 0; while (start < tail.length && (tail[start] & 0xc0) === 0x80) start++;
        fs.writeFileSync(file, tail.subarray(start));
    }
    const fd = fs.openSync(file, 'a', 0o600);
    fs.writeSync(fd, `\n[${new Date().toISOString()}] Node ${process.versions.node}；入口 ${config.autoStart.entry}；端口 ${config.port ?? DEFAULT_PORT}\n`);
    return fd;
}
export async function ensureCore(base, config) {
    if (!config.autoStart?.entry || Date.now() - lastStart < 10000 || await health(base)) return;
    lastStart = Date.now();
    const args = ['--disable-warning=ExperimentalWarning', config.autoStart.entry, '--port', String(config.port ?? DEFAULT_PORT), '--st', stRoot];
    if (config.autoStart.home) args.push('--home', config.autoStart.home);
    if (config.update?.follow) args.push('--follow', config.update.follow);
    const proxy = stProxy(config);
    if (proxy) args.push('--proxy', proxy);
    let logFd;
    try {
        // 本机若经 HTTP(S)_PROXY 出网（比如本地代理软件），Node 自带的 fetch 要这个开关才会走代理。
        const env = { ...process.env, NODE_USE_ENV_PROXY: '1', ...(proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: 'localhost,127.0.0.1,::1' } : {}) };
        logFd = openCoreLog(config);
        const child = spawn(process.execPath, args, { detached: true, stdio: ['ignore', logFd, logFd], windowsHide: true, env });
        child.once('error', error => console.warn('[rp-emergence] 后台启动失败：', error.message));
        child.unref();
        console.log(`[rp-emergence] 已启动本机后台（pid ${child.pid}）`);
    } catch (error) {
        console.warn('[rp-emergence] 后台启动失败：', error.message);
    } finally { if (logFd !== undefined) fs.closeSync(logFd); }
}

function firstFollow(repo, follow) {
    const run = args => new Promise(resolve => execFile('git', ['-C', repo, ...args], { timeout: 30000, windowsHide: true }, () => resolve()));
    return run(['fetch', '--quiet', follow.split('/')[0]]).then(() => run(['merge', '--ff-only', '--quiet', follow]));
}

// 跟上正本（D-117）：拉取已推送的最新版、快进、把扩展和插件文件拷进这个 ST。调不通就用眼下这份，照常开。
export async function followRelease(config) {
    if (!config.update?.follow || !config.autoStart?.entry) return;
    const repo = codeRepo(config.autoStart.entry);
    if (pluginPaths().layout2) {
        // 酒馆已经更新两份克隆；这里只比本地清单，不再 fetch 或复制。
        try {
            const version = JSON.parse(fs.readFileSync(path.join(repo, 'release.json'), 'utf8')).version;
            const candidates = [path.join(stRoot, 'public', 'scripts', 'extensions', 'third-party', 'st-rp-backstage', 'release.json'), path.join(stRoot, 'data', 'default-user', 'extensions', 'st-rp-backstage', 'release.json')];
            const file = candidates.find(f => fs.existsSync(f));
            if (file && JSON.parse(fs.readFileSync(file, 'utf8')).version !== version) console.warn('[rp-emergence] 扩展和后台版本还没对上：在面板“设置 → 检查更新”里更新一次，或重启酒馆。');
        } catch (error) { console.warn('[rp-emergence] 没读到本地版本：', error.message); }
        return;
    }
    const updater = path.join(path.dirname(config.autoStart.entry), 'update.mjs');
    try {
        // 代码比"跟着正本"这套还旧（还没有 update.mjs）：先自己拉取、快进一次，有了再往下走
        if (!fs.existsSync(updater)) await firstFollow(repo, config.update.follow);
        const { applyRelease } = await import(pathToFileURL(updater).href);
        let timer;
        const r = await Promise.race([applyRelease({ repo, stRoot, follow: config.update.follow }), new Promise(resolve => {timer=setTimeout(() => resolve({ ok: false, error: '超时' }), 45000);})]).finally(()=>clearTimeout(timer));
        if (!r.ok) console.warn(`[rp-emergence] 没跟上正本：${r.error}`);
        else console.log(`[rp-emergence] ${r.updated ? `已跟上正本（${r.target}，${r.behind} 个提交）` : `已是正本最新（${r.head}）`}${r.copied ? `，装了 ${r.copied} 个文件` : ''}${r.needsStRestart ? '；这次改到了转发插件，再重启一次 ST 才用上' : ''}`);
    } catch (error) {
        console.warn('[rp-emergence] 跟正本时出错：', error.message);
    }
}

// 后台还开着（ST 关了它不跟着关，D-163）：代码刚快进过，它内存里还是旧的。问它是用哪个版本起来的，和磁盘上的对不上就让它更新（会自己重启）。
// 更老的后台不报版本、也不会因为这个重启：只提示一句。
async function restartIfStale(base, config) {
    if (!config.update?.follow || !config.autoStart?.entry || !(await health(base))) return;
    const repo = codeRepo(config.autoStart.entry);
    const disk = await new Promise(resolve => execFile('git', ['-C', repo, 'rev-parse', 'HEAD'], { timeout: 10000, windowsHide: true }, (e, out) => resolve(e ? null : String(out).trim())));
    let code = null;
    try { code = (await (await fetch(`${base}/v1/health`, { signal: AbortSignal.timeout(3000) })).json())?.code ?? null; } catch {}
    if (!disk || code === disk) return;
    try {
        const r = await (await fetch(`${base}/v1/update`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ apply: true }), signal: AbortSignal.timeout(90000) })).json();
        console.log(r?.restarted ? '[rp-emergence] 后台还在用旧代码，已让它重启' : '[rp-emergence] 后台还在用旧代码，没能让它自己重启：在面板上点"更新"，或者结束那个后台进程');
    } catch (error) { console.warn('[rp-emergence] 让后台重启时出错：', error.message); }
}

export async function init(router, { loadConfig = readConfig, startCore = ensureCore, follow = followRelease, restart = restartIfStale } = {}) {
    const config = loadConfig();
    const base = `http://127.0.0.1:${config.port ?? DEFAULT_PORT}`;
    await startCore(base, config);
    // 网络检查不挡后台或酒馆；开发、试玩旧布局仍按原次序跟版再核重启。
    void Promise.resolve().then(() => follow(config)).then(() => restart(base, config)).catch(error => console.warn('[rp-emergence] 后台版本检查失败：', error.message));

    router.get('/health', async (_req, res) => {
        const ok = await health(base);
        res.status(ok ? 200 : 503).json({ ok });
    });
    router.post('/:route', async (req, res) => {
        const { route } = req.params, body = req.body ?? {};
        if (!ROUTE.test(route)) return res.status(404).json({ error: 'not_found' });
        const signal = AbortSignal.timeout(forwardTimeout(route, body));
        try {
            const upstream = await fetch(`${base}/v1/${route}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
                signal,
            });
            res.status(upstream.status).type('application/json').send(await upstream.text());
        } catch {
            const reason = signal.aborted ? 'forward_timeout' : 'core_offline';
            if (reason === 'core_offline' && route !== 'presence-check') startCore(base, loadConfig());
            res.status(503).json({ error: 'core_unavailable', reason });
        }
    });
}

export async function exit() {}
