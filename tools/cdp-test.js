#!/usr/bin/env node
/*
 * cdp-test.js —— 用 Edge/Chrome 无头模式 + CDP 在“手机尺寸”下加载 assets/www，执行场景脚本并截图。
 * 用法: node tools/cdp-test.js <scenario.js> [outDir]
 * 场景脚本导出 async function(t)，t 提供: eval(expr) / shot(name) / sleep(ms) / click(sel) / type(sel,text) / errors()
 */
const { spawn } = require('child_process')
const path = require('path')
const fs = require('fs')
const http = require('http')

const BROWSERS = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe']
const browser = BROWSERS.find(fs.existsSync)
const scenario = require(path.resolve(process.argv[2]))
const outDir = path.resolve(process.argv[3] || path.join(__dirname, '..', 'build', 'shots'))
fs.mkdirSync(outDir, { recursive: true })
const wwwDir = path.resolve(__dirname, '..', 'assets', 'www')
const PORT = 9333 + Math.floor(Math.random() * 500)
const userData = path.join(require('os').tmpdir(), 'mba-cdp-' + Date.now())

const PICK = 'const vh=document.querySelector(".wx-host[style*=flex]");const pickAll=s=>{const a=vh?[...vh.querySelectorAll(s)]:[];return a.length?a:[...document.querySelectorAll(s)]};'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const getJson = url => new Promise((res, rej) => http.get(url, r => { let b = ''; r.on('data', d => (b += d)); r.on('end', () => { try { res(JSON.parse(b)) } catch (e) { rej(e) } }) }).on('error', rej))

;(async () => {
  const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`, '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' })
  let targets
  for (let i = 0; i < 50; i++) { try { targets = await getJson(`http://127.0.0.1:${PORT}/json`); if (targets.length) break } catch (e) { /* wait */ } await sleep(200) }
  const page = targets.find(t => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise(r => (ws.onopen = r))
  let id = 0; const pending = {}; const logs = []
  ws.onmessage = m => {
    const d = JSON.parse(m.data)
    if (d.id && pending[d.id]) { pending[d.id](d); delete pending[d.id] }
    else if (d.method === 'Runtime.consoleAPICalled') logs.push(`[console.${d.params.type}] ` + d.params.args.map(a => a.value !== undefined ? a.value : a.description).join(' '))
    else if (d.method === 'Runtime.exceptionThrown') logs.push('[exception] ' + (d.params.exceptionDetails.exception ? d.params.exceptionDetails.exception.description : d.params.exceptionDetails.text))
  }
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending[i] = r; ws.send(JSON.stringify({ id: i, method, params })) })
  await send('Runtime.enable'); await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 2, mobile: true })
  await send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const url = 'file:///' + wwwDir.replace(/\\/g, '/') + '/index.html'
  await send('Page.navigate', { url })
  await sleep(800)

  const t = {
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
      if (r.result.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description))
      return r.result.result.value
    },
    async shot(name, full) {
      const r = await send('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(path.join(outDir, name + '.png'), Buffer.from(r.result.data, 'base64'))
      console.log('shot', name)
    },
    sleep,
    async click(sel) { const ok = await t.eval(`(()=>{${PICK}const e=pickAll(${JSON.stringify(sel)})[0];if(!e)return false;e.click();return true})()`); if (!ok) throw new Error('click: not found ' + sel); await sleep(250) },
    async clickText(text, sel = '*') { const ok = await t.eval(`(()=>{${PICK}const els=pickAll(${JSON.stringify(sel)}).filter(e=>e.children.length===0||e.classList.contains('wx-btn'));const e=els.find(x=>x.textContent.trim()===${JSON.stringify(text)});if(!e)return false;e.click();return true})()`); if (!ok) throw new Error('clickText: not found ' + text); await sleep(250) },
    async type(sel, text) {
      const [s0, ix = 0] = sel.split('@'); const ok = await t.eval(`(()=>{${PICK}const e=pickAll(${JSON.stringify(s0)})[${ix}];if(!e)return false;e.focus();e.value=${JSON.stringify(text)};e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`)
      if (!ok) throw new Error('type: not found ' + sel); await sleep(150)
    },
    errors: () => logs.filter(l => /exception|error/i.test(l)),
    logs
  }
  let failed = false
  try { await scenario(t) } catch (e) { failed = true; console.error('SCENARIO FAILED:', e.message) }
  const errs = t.errors()
  if (errs.length) { console.log('--- errors ---'); errs.forEach(e => console.log(e)) }
  ws.close(); proc.kill()
  process.exit(failed || errs.length ? 1 : 0)
})()
