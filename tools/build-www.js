#!/usr/bin/env node
/*
 * build-www.js
 * 把「月度账单助手」微信小程序源码 (miniprogram/) 编译成可在 Android WebView 中运行的网页资源 (assets/www)。
 *   - JS    : 原样打包成 CommonJS 模块（不修改业务代码）
 *   - WXML  : 编译成 HTML 字符串渲染函数
 *   - WXSS  : rpx -> vw，并按页面加作用域前缀
 * 用法: node tools/build-www.js [--src <miniprogram 目录>] [--out <输出目录>]
 */
const fs = require('fs')
const path = require('path')

const argv = process.argv.slice(2)
const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : def }
const ROOT = path.resolve(__dirname, '..')
const SRC = opt('--src', path.join(ROOT, 'miniprogram'))
const OUT = opt('--out', path.join(ROOT, 'assets', 'www'))
const RUNTIME = path.join(ROOT, 'www_src')

const read = f => fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')
const exists = f => fs.existsSync(f)
const readJson = f => JSON.parse(read(f))

/* ------------------------------------------------------------------ WXML parser */
function parseWxml(src) {
  const root = { type: 'root', children: [] }
  const stack = [root]
  let i = 0
  const top = () => stack[stack.length - 1]
  const pushText = t => { if (t) top().children.push({ type: 'text', text: t }) }
  while (i < src.length) {
    if (src.startsWith('<!--', i)) { const e = src.indexOf('-->', i + 4); i = e < 0 ? src.length : e + 3; continue }
    if (src[i] === '<' && /[A-Za-z/]/.test(src[i + 1] || '')) {
      if (src[i + 1] === '/') {
        const e = src.indexOf('>', i)
        const name = src.slice(i + 2, e).trim()
        const t = top()
        if (t.name !== name) throw new Error(`WXML 标签不匹配: </${name}> 期望 </${t.name}>`)
        stack.pop(); i = e + 1; continue
      }
      // open tag
      let j = i + 1
      let name = ''
      while (j < src.length && /[^\s/>]/.test(src[j])) name += src[j++]
      const attrs = []
      let selfClose = false
      for (;;) {
        while (j < src.length && /\s/.test(src[j])) j++
        if (src[j] === '/' && src[j + 1] === '>') { selfClose = true; j += 2; break }
        if (src[j] === '>') { j++; break }
        if (j >= src.length) throw new Error('WXML 标签未闭合: ' + name)
        let an = ''
        while (j < src.length && /[^\s=/>]/.test(src[j])) an += src[j++]
        let av = 'true', explicit = false
        while (j < src.length && /\s/.test(src[j])) j++
        if (src[j] === '=') {
          j++
          while (j < src.length && /\s/.test(src[j])) j++
          const q = src[j]
          if (q === '"' || q === "'") { const e = src.indexOf(q, j + 1); av = src.slice(j + 1, e); j = e + 1 }
          else { av = ''; while (j < src.length && /[^\s>]/.test(src[j])) av += src[j++] }
          explicit = true
        }
        attrs.push({ name: an, value: av, explicit })
      }
      const node = { type: 'el', name, attrs, children: [] }
      top().children.push(node)
      if (!selfClose) stack.push(node)
      i = j; continue
    }
    // text (跳过 {{ }} 中的 < >)
    let j = i
    while (j < src.length) {
      if (src.startsWith('{{', j)) { const e = src.indexOf('}}', j + 2); j = e < 0 ? src.length : e + 2; continue }
      if (src[j] === '<' && (src.startsWith('<!--', j) || /[A-Za-z/]/.test(src[j + 1] || ''))) break
      j++
    }
    pushText(src.slice(i, j)); i = j
  }
  if (stack.length !== 1) throw new Error('WXML 存在未闭合的标签: ' + top().name)
  return root
}

/* ------------------------------------------------------------------ WXML -> JS */
const J = JSON.stringify
const MUSTACHE = /\{\{([\s\S]*?)\}\}/g

function splitMustache(str) {
  const parts = []
  let last = 0, m
  MUSTACHE.lastIndex = 0
  while ((m = MUSTACHE.exec(str))) {
    if (m.index > last) parts.push({ s: str.slice(last, m.index) })
    parts.push({ e: m[1].trim() })
    last = m.index + m[0].length
  }
  if (last < str.length) parts.push({ s: str.slice(last) })
  return parts
}
// 把属性值编译成 JS 表达式（字符串）
function strExpr(str, wrap = '__s') {
  const parts = splitMustache(str)
  if (!parts.length) return '""'
  if (parts.every(p => p.s !== undefined)) return J(str)
  return parts.map(p => (p.s !== undefined ? J(p.s) : `${wrap}(${E(p.e)})`)).join('+')
}
// 单个 {{expr}} 保留原始类型，其他情况拼成字符串
function valExpr(str) {
  const parts = splitMustache(str)
  if (parts.length === 1 && parts[0].e !== undefined) return `(${E(parts[0].e)})`
  return `(${strExpr(str)})`
}
const boolExpr = (v, explicit) => {
  if (!explicit) return 'true'
  const parts = splitMustache(v)
  if (parts.length === 1 && parts[0].e !== undefined) return `(${E(parts[0].e)})`
  return v === 'false' ? 'false' : 'true'
}

// WXML 表达式容错：访问 undefined 的属性时返回 undefined（与微信行为一致），而不是抛出异常
const E = e => (/[.\[(]/.test(e) ? `__t(function(){return (${e})})` : e)

const EVENT_RE = /^(bind|catch):?([a-z]+)$/

let uid = 0
function genNodes(nodes, depth) {
  let code = ''
  const list = nodes.filter((n, idx) => {
    if (n.type !== 'text') return true
    // 丢弃缩进、换行等纯空白文本
    return !(/^\s*$/.test(n.text) && /[\r\n]/.test(n.text))
  })
  const isWs = n => n.type === 'text' && /^\s*$/.test(n.text)
  for (let k = 0; k < list.length; k++) {
    const n = list[k]
    if (n.type === 'text') { code += genText(n.text); continue }
    const get = nm => n.attrs.find(a => a.name === nm)
    const wxFor = get('wx:for'), wxIf = get('wx:if')
    if (wxFor) { code += genFor(n, depth); continue }
    if (wxIf) {
      // 收集 elif / else 链
      const chain = [{ cond: valExpr(wxIf.value), node: n }]
      let m = k + 1
      for (;;) {
        let p = m
        while (p < list.length && isWs(list[p])) p++
        const nx = list[p]
        if (!nx || nx.type !== 'el') break
        const ei = nx.attrs.find(a => a.name === 'wx:elif'), ee = nx.attrs.find(a => a.name === 'wx:else')
        if (ei) { chain.push({ cond: valExpr(ei.value), node: nx }); m = p + 1 }
        else if (ee) { chain.push({ cond: null, node: nx }); m = p + 1; break }
        else break
      }
      chain.forEach((c, idx) => {
        const head = c.cond === null ? 'else' : idx === 0 ? `if(${c.cond})` : `else if(${c.cond})`
        code += `${head}{${genElement(c.node, depth)}}`
      })
      k = m - 1
      continue
    }
    code += genElement(n, depth)
  }
  return code
}

function genText(text) {
  const parts = splitMustache(text)
  let c = ''
  for (const p of parts) c += p.s !== undefined ? `__o+=${J(p.s)};` : `__o+=__e(${E(p.e)});`
  return c
}

function genFor(n, depth) {
  const f = n.attrs.find(a => a.name === 'wx:for')
  const itemName = (n.attrs.find(a => a.name === 'wx:for-item') || { value: 'item' }).value
  const idxName = (n.attrs.find(a => a.name === 'wx:for-index') || { value: 'index' }).value
  const d = ++uid
  const inner = genElement(n, depth + 1, true)
  return `var __l${d}=${valExpr(f.value)};__each(__l${d},function(__i${d},__k${d}){var __c${d}=__child(__sc${depth},{${J(itemName)}:__i${d},${J(idxName)}:__k${d}});with(__c${d}){var __sc${depth + 1}=__c${d};${inner}}});`
}

function genElement(n, depth, skipFor) {
  const tag = n.name
  const attrs = n.attrs.filter(a => !(skipFor && (a.name === 'wx:for' || a.name === 'wx:for-item' || a.name === 'wx:for-index' || a.name === 'wx:key')))
  // 去掉 wx:if/elif/else/key 等控制属性
  const plain = attrs.filter(a => !/^wx:/.test(a.name))
  const get = nm => plain.find(a => a.name === nm)
  const kids = () => genNodes(n.children, depth)
  // wx:for 内部元素若还带有 wx:if（与 for 同一元素），在 for 体内再判断
  if (skipFor) {
    const wi = attrs.find(a => a.name === 'wx:if')
    if (wi) { const rest = { ...n, attrs: attrs.filter(a => a.name !== 'wx:if') }; return `if(${valExpr(wi.value)}){${genElement(rest, depth, false)}}` }
  }

  if (tag === 'import') return ''
  if (tag === 'template') {
    const is = get('is')
    if (!is) return ''
    const data = get('data')
    const dataCode = data ? E(`({${stripBraces(data.value)}})`) : '({})'
    return `__o+=__T[${strExpr(is.value)}](${dataCode});`
  }
  if (tag === 'block') return kids()

  const A = [] // 属性片段 (JS 字符串表达式)
  const classPieces = []
  const stylePieces = []
  let el = 'div'
  let selfClosing = false
  let inner = null // 覆盖子节点输出
  const handled = new Set()
  const push = (nm, valueJs) => A.push(`" ${nm}=\\""+__a(${valueJs})+"\\""`)
  const pushStatic = (nm, v) => A.push(J(` ${nm}="${String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`))
  const pushBool = (nm, condJs) => A.push(`((${condJs})?${J(' ' + nm)}:"")`)
  const attrOf = nm => { const a = get(nm); handled.add(nm); return a }

  switch (tag) {
    case 'view': el = 'div'; break
    case 'text': el = 'span'; { const s = attrOf('selectable'); if (s) classPieces.push(`((${boolExpr(s.value, s.explicit)})?"wx-selectable":"")`); attrOf('space'); attrOf('decode') } break
    case 'label': el = 'label'; break
    case 'checkbox-group': el = 'div'; classPieces.push('"wx-cbg"'); break
    case 'scroll-view': {
      el = 'div'; classPieces.push('"wx-scroll"')
      const sy = attrOf('scroll-y'); if (sy) classPieces.push(`((${boolExpr(sy.value, sy.explicit)})?"wx-scroll-y":"")`)
      const sx = attrOf('scroll-x'); if (sx) classPieces.push(`((${boolExpr(sx.value, sx.explicit)})?"wx-scroll-x":"")`)
      break
    }
    case 'button': {
      el = 'div'; classPieces.push('"wx-btn"'); pushStatic('role', 'button')
      const sz = attrOf('size'); if (sz) classPieces.push(`(${strExpr(sz.value)}==="mini"?"wx-mini":"")`)
      const dis = attrOf('disabled'); if (dis) { classPieces.push(`((${boolExpr(dis.value, dis.explicit)})?"wx-disabled":"")`); pushBool('wx-disabled', boolExpr(dis.value, dis.explicit)) }
      attrOf('type'); attrOf('plain'); attrOf('open-type')
      break
    }
    case 'input': {
      el = 'input'; selfClosing = true; classPieces.push('"wx-input"')
      const type = attrOf('type'), pw = attrOf('password')
      const t = type ? strExpr(type.value) : '"text"'
      A.push(`" type=\\""+(((${pw ? boolExpr(pw.value, pw.explicit) : 'false'}))?"password":"text")+"\\""`)
      A.push(`((${t})==="digit"||(${t})==="number"?" inputmode=\\"decimal\\"":"")`)
      const v = attrOf('value'); if (v) push('value', valExpr(v.value))
      const ph = attrOf('placeholder'); if (ph) push('placeholder', strExpr(ph.value))
      const ml = attrOf('maxlength'); if (ml) push('maxlength', strExpr(ml.value))
      const ct = attrOf('confirm-type'); if (ct) push('enterkeyhint', strExpr(ct.value))
      const fo = attrOf('focus'); if (fo) pushBool('wx-focus', boolExpr(fo.value, fo.explicit))
      const di = attrOf('disabled'); if (di) pushBool('disabled', boolExpr(di.value, di.explicit))
      A.push('" autocomplete=\\"off\\" autocapitalize=\\"off\\" spellcheck=\\"false\\""')
      break
    }
    case 'textarea': {
      el = 'textarea'; classPieces.push('"wx-textarea"')
      const v = attrOf('value'); if (v) push('value', valExpr(v.value))
      const ph = attrOf('placeholder'); if (ph) push('placeholder', strExpr(ph.value))
      const ml = attrOf('maxlength'); if (ml) push('maxlength', strExpr(ml.value))
      const fo = attrOf('focus'); if (fo) pushBool('wx-focus', boolExpr(fo.value, fo.explicit))
      inner = ''
      break
    }
    case 'image': {
      el = 'img'; selfClosing = true; classPieces.push('"wx-image"')
      const s = attrOf('src'); if (s) push('src', strExpr(s.value))
      const m = attrOf('mode'); if (m) stylePieces.push(`(${strExpr(m.value)}==="aspectFill"?"object-fit:cover;":${strExpr(m.value)}==="aspectFit"?"object-fit:contain;":"")`)
      break
    }
    case 'checkbox': {
      el = 'input'; selfClosing = true; classPieces.push('"wx-checkbox"'); pushStatic('type', 'checkbox')
      const v = attrOf('value'); if (v) push('value', strExpr(v.value))
      const c = attrOf('checked'); if (c) pushBool('checked', boolExpr(c.value, c.explicit))
      attrOf('color')
      break
    }
    case 'switch': {
      el = 'input'; selfClosing = true; classPieces.push('"wx-switch"'); pushStatic('type', 'checkbox')
      const c = attrOf('checked'); if (c) pushBool('checked', boolExpr(c.value, c.explicit))
      attrOf('color')
      break
    }
    case 'picker': {
      el = 'div'; classPieces.push('"wx-picker"')
      const mode = attrOf('mode'); pushStatic('wx-mode', mode ? mode.value : 'selector')
      const range = attrOf('range'); if (range) A.push(`" wx-range=\\""+__a(__j(${valExpr(range.value)}))+"\\""`)
      for (const nm of ['value', 'fields', 'start', 'end']) { const a = attrOf(nm); if (a) push('wx-' + nm, valExpr(a.value)) }
      const di = attrOf('disabled'); if (di) pushBool('wx-disabled', boolExpr(di.value, di.explicit))
      break
    }
    case 'canvas': {
      el = 'canvas'; const id = attrOf('canvas-id'); if (id) push('wx-canvas-id', strExpr(id.value)); break
    }
    default: throw new Error('不支持的 WXML 标签: <' + tag + '>')
  }

  for (const a of plain) {
    if (handled.has(a.name)) continue
    if (a.name === 'class') { classPieces.push(strExpr(a.value)); continue }
    if (a.name === 'style') { stylePieces.push(`__st(${strExpr(a.value)})`); continue }
    const em = EVENT_RE.exec(a.name)
    if (em) { A.push(`__ev(${J('wx-ev' + (em[1] === 'catch' ? 'c' : '') + '-' + em[2])},${valExpr(a.value)})`); continue }
    if (/^data-/.test(a.name)) { push(a.name, valExpr(a.value)); continue }
    if (/^(hover-class|hover-stay-time|hover-start-time|id|name)$/.test(a.name)) { if (a.name === 'id') push('id', strExpr(a.value)); continue }
    throw new Error(`<${tag}> 存在未处理的属性: ${a.name}`)
  }

  const cls = classPieces.length ? classPieces.join('+" "+') : ''
  const head = [J('<' + el)]
  if (cls) head.push(`" class=\\""+__a(${cls})+"\\""`)
  if (stylePieces.length) head.push(`" style=\\""+__a(${stylePieces.join('+')})+"\\""`)
  const open = head.concat(A).join('+') + '+' + J('>')
  let code = `__o+=${open};`
  if (!selfClosing) {
    code += inner !== null ? inner : kids()
    code += `__o+=${J('</' + el + '>')};`
  }
  return code
}
const stripBraces = v => {
  const parts = splitMustache(v)
  return parts.map(p => (p.e !== undefined ? p.e : '')).join('')
}

function compileTemplateBody(root, wrapName) {
  return `function(__d){var __o="";var __sc0=__scope(__d);with(__sc0){${genNodes(root.children, 0)}}return __o}`
}

function compileWxml(src) {
  const ast = parseWxml(src)
  return compileTemplateBody(ast)
}

/* templates.wxml : 顶层 <template name="x"> 生成模板表 */
function compileTemplates(src) {
  const ast = parseWxml(src)
  const out = []
  for (const n of ast.children) {
    if (n.type !== 'el' || n.name !== 'template') continue
    const name = n.attrs.find(a => a.name === 'name')
    if (!name) continue
    out.push(`__T[${J(name.value)}]=${compileTemplateBody({ children: n.children })};`)
  }
  return out.join('\n')
}

/* ------------------------------------------------------------------ WXSS -> CSS */
function rpx2vw(css) {
  return css
    .replace(/(-?\d*\.?\d+)rpx/g, (m, n) => (parseFloat(n) === 0 ? '0' : `calc(${parseFloat(n)} * var(--rpx,.52px))`))
    .replace(/env\(safe-area-inset-(top|bottom|left|right)\)/g, 'env(safe-area-inset-$1,0px)')
}
// WXSS 里的组件标签选择器 -> 实际渲染出的 HTML 元素 / 类名
const TAG_MAP = { view: 'div', text: 'span', button: '.wx-btn', image: 'img.wx-image', picker: '.wx-picker', 'scroll-view': '.wx-scroll', checkbox: '.wx-checkbox', switch: '.wx-switch', 'checkbox-group': '.wx-cbg', input: '.wx-input', textarea: '.wx-textarea' }
function mapTags(sel) {
  return sel.replace(/(^|[\s>+~(])(view|text|button|image|picker|scroll-view|checkbox-group|checkbox|switch|input|textarea)(?=$|[\s>+~,.:#\[)])/g, (m, pre, tag) => pre + TAG_MAP[tag])
}
function splitTop(str, ch) {
  const out = []; let d = 0, cur = ''
  for (const c of str) {
    if (c === '(' || c === '[') d++
    if (c === ')' || c === ']') d--
    if (c === ch && d === 0) { out.push(cur); cur = '' } else cur += c
  }
  out.push(cur); return out
}
// 给每个选择器加前缀；`page` 选择器映射为前缀本身
function scopeCss(css, prefix) { // prefix 为空表示全局样式（仅把 page 映射为 body）
  css = css.replace(/\/\*[\s\S]*?\*\//g, '')
  let out = '', i = 0
  while (i < css.length) {
    const open = css.indexOf('{', i)
    if (open < 0) break
    const sel = css.slice(i, open).trim()
    // 找到匹配的 }
    let depth = 1, j = open + 1
    while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++ }
    const body = css.slice(open + 1, j - 1)
    if (sel.startsWith('@media') || sel.startsWith('@supports')) out += `${sel}{${scopeCss(body, prefix)}}\n`
    else if (sel.startsWith('@')) out += `${sel}{${body}}\n`
    else {
      const sels = splitTop(sel, ',').map(s => mapTags(s.trim())).filter(Boolean).map(s => {
        if (!prefix) return s === 'page' ? 'body' : s.startsWith('page ') ? 'body' + s.slice(4) : s
        return s === 'page' ? prefix : s.startsWith('page ') ? prefix + s.slice(4) : `${prefix} ${s}`
      })
      out += `${sels.join(',')}{${body}}\n`
    }
    i = j
  }
  return out
}

/* ------------------------------------------------------------------ main */
function walk(dir, filter, acc = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f)
    if (fs.statSync(p).isDirectory()) walk(p, filter, acc)
    else if (filter(p)) acc.push(p)
  }
  return acc
}
const rel = f => path.relative(SRC, f).replace(/\\/g, '/')

function main() {
  if (!exists(path.join(SRC, 'app.json'))) throw new Error('找不到小程序源码: ' + SRC)
  fs.mkdirSync(OUT, { recursive: true })
  const appJson = readJson(path.join(SRC, 'app.json'))

  let bundle = '/* 由 tools/build-www.js 自动生成，请勿手动修改 */\n'
  bundle += `__wx_config(${J({ window: appJson.window || {}, tabBar: appJson.tabBar || {}, pages: appJson.pages })});\n`

  // 1) JS 模块（app.js / utils / pages）
  const jsFiles = walk(SRC, f => f.endsWith('.js') && !/[\\/]tests?[\\/]/.test(f) && !/\.test\.js$/.test(f))
  for (const f of jsFiles) {
    const id = rel(f).replace(/\.js$/, '')
    bundle += `__wx_module(${J(id)},function(module,exports,require){\n${read(f)}\n});\n`
  }

  // 2) 模板
  const tplFile = path.join(SRC, 'templates.wxml')
  if (exists(tplFile)) bundle += compileTemplates(read(tplFile)) + '\n'

  // 3) 页面 (wxml + json + css)
  let css = ''
  const appWxss = path.join(SRC, 'app.wxss')
  if (exists(appWxss)) css += rpx2vw(scopeCss(read(appWxss), '')) // app 全局样式
  for (const p of appJson.pages) {
    const base = path.join(SRC, p)
    const wxml = base + '.wxml', json = base + '.json', wxss = base + '.wxss'
    const meta = exists(json) ? readJson(json) : {}
    const name = 'pg-' + p.split('/').pop()
    bundle += `__wx_page(${J(p)},${J({ cls: name, title: meta.navigationBarTitleText || '', navStyle: meta.navigationStyle || (appJson.window || {}).navigationStyle || 'default', disableScroll: !!meta.disableScroll })},${compileWxml(read(wxml))});\n`
    if (exists(wxss)) css += `/* ${p} */\n` + rpx2vw(scopeCss(read(wxss), '.' + name))
  }
  bundle += '__wx_boot();\n'

  fs.writeFileSync(path.join(OUT, 'bundle.js'), bundle)
  fs.writeFileSync(path.join(OUT, 'app.css'), css)

  // 4) 复制运行时
  for (const f of ['index.html', 'runtime.js', 'runtime.css']) fs.copyFileSync(path.join(RUNTIME, f), path.join(OUT, f))
  console.log(`[build-www] OK  pages=${appJson.pages.length} modules=${jsFiles.length}  bundle=${(bundle.length / 1024).toFixed(1)}KB css=${(css.length / 1024).toFixed(1)}KB`)
}

main()
