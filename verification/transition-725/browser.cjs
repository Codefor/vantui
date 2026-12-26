const fs = require('node:fs'),
  path = require('node:path')
const { chromium } = require('playwright')
const less = require('less')
const esbuild = require('esbuild')
const root = process.cwd()
const esm = path.join(root, 'node_modules/@tarojs/components/dist/esm')
const cases = ['orig', 'modified']
const builds = {}
async function prepare(mode) {
  const dir = path.resolve(mode, 'packages/vantui/src')
  const src = String.raw`import React from 'react'
 import {createRoot} from 'react-dom/client'
 import {Transition} from './transition'

 const root=createRoot(document.getElementById('app'))
 const event=(key)=>window.log.push([key,Math.round(performance.now()-window.base)])
 const listeners=Object.fromEntries(['BeforeEnter','BeforeLeave','Enter','Leave','AfterEnter','AfterLeave'].map(k=>['on'+k,()=>event(k)]))
 const duration={enter:300,leave:500}
 function App({sequence}){
   const [show,setShow]=React.useState(sequence[0][1])
   React.useEffect(()=>{
     const ids=sequence.slice(1).map(([at,value])=>setTimeout(()=>setShow(value),at))
     return ()=>ids.forEach(id=>clearTimeout(id))
   },[sequence])
   return <><Transition show={show} className="report" name="slide-up" duration={duration} {...listeners}><span>正在加载…</span></Transition><section>订单列表</section></>}
 let run=0
 window.demo=sequence=>{
  window.log=[]
  window.base=performance.now()
  root.render(<App key={++run} sequence={sequence}/>)
 }
 window.ready=true`
  const pkg = await esbuild.build({
    stdin: { contents: src, resolveDir: dir, loader: 'jsx' },
    write: false,
    bundle: true,
    jsx: 'automatic',
    platform: 'browser',
    alias: {
      '@tarojs/components': path.join(
        root,
        'node_modules/@tarojs/components/dist-h5/react/index.js',
      ),
    },
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.TARO_ENV': '"h5"',
    },
    treeShaking: true,
    logLevel: 'silent',
  })
  const css = (
    await less.render(
      fs.readFileSync(path.join(dir, 'transition/index.less'), 'utf8'),
    )
  ).css
  builds[mode] = pkg.outputFiles[0].text
  return (
    '<!doctype html><html lang="zh-CN"><meta charset=utf-8><title>Transition replay</title><style>' +
    css +
    'body{margin:0;background:#f4f6fa;font:18px system-ui}main{margin:50px auto;width:300px;background:#fff;overflow:hidden;min-height:130px;border-radius:10px}section{padding:15px;color:#273448}taro-view-core{color:#273448;background:#e1ebfc;padding:15px}.report span{font-size:15px}</style><main id=app></main><script type="module">import {defineCustomElements} from "/esm/loader.js";await defineCustomElements(window);await import("/app.js");</script></html>'
  )
}
;(async () => {
  const chrome = await chromium.launch({ headless: true, channel: 'chrome' })
  try {
    for (const mode of cases) {
      const html = await prepare(mode)
      const page = await chrome.newPage({
        viewport: { width: 375, height: 250 },
        locale: 'zh-CN',
      })
      page.on('pageerror', (e) => {
        console.error(mode, 'page error', e.message.slice(0, 160))
        process.exitCode = 1
      })
      await page.route('**/*', async (r) => {
        const u = new URL(r.request().url())
        if (u.origin !== 'http://test.local') return r.abort()
        if (u.pathname === '/')
          return r.fulfill({
            contentType: 'text/html;charset=utf-8',
            body: html,
          })
        if (u.pathname === '/app.js')
          return r.fulfill({
            contentType: 'application/javascript',
            body: builds[mode],
          })
        if (/^\/esm\/[A-Za-z0-9_.-]+\.js$/.test(u.pathname))
          return r.fulfill({
            contentType: 'application/javascript',
            path: path.join(esm, path.basename(u.pathname)),
          })
        return r.abort()
      })
      await page.goto('http://test.local/', { waitUntil: 'load' })
      await page.waitForFunction(() => window.ready, undefined, {
        timeout: 4200,
      })
      await page.evaluate(() => window.demo([[0, false]]))
      await page.waitForFunction(
        () =>
          document
            .querySelector('taro-view-core')
            ?.classList.contains('hydrated'),
        undefined,
        { timeout: 3600 },
      )
      for (const [test, seq] of Object.entries({
        early: [
          [0, true],
          [180, false],
        ],
        quick: [
          [0, true],
          [290, false],
        ],
        same: [
          [0, true],
          [300, false],
        ],
        ordinary: [
          [0, true],
          [450, false],
        ],
        rapid: [
          [0, true],
          [120, false],
          [300, true],
        ],
      })) {
        await page.evaluate((seq) => window.demo(seq), seq)
        if (test === 'early') await page.waitForTimeout(95)
        if (test === 'early')
          await page.screenshot({ path: mode + '-entry.png' })
        await page.waitForTimeout(test === 'early' ? 870 : 1150)
        const report = await page.evaluate(() => {
          const host = document.querySelector('taro-view-core')
          return {
            tag: host.localName,
            hydrated: host.classList.contains('hydrated'),
            display: getComputedStyle(host).display,
            events: window.log,
            rect: host.getBoundingClientRect().height,
          }
        })
        console.log(mode, test, JSON.stringify(report))
        if (test === 'early')
          await page.screenshot({ path: mode + '-leave.png' })
        if (!report.hydrated || report.tag !== 'taro-view-core')
          throw Error('Taro View did not hydrate')
        if (mode === 'modified') {
          const reopens = test === 'rapid'
          const ends = report.events.filter(([name]) =>
            name.startsWith('After'),
          )
          const leaves = ends.filter(([name]) => name === 'AfterLeave')
          const enters = ends.filter(([name]) => name === 'AfterEnter')
          const hidden = report.display === 'none' && report.rect === 0
          if (
            hidden === reopens ||
            leaves.length !== (reopens ? 0 : 1) ||
            enters.length > 1 ||
            (reopens && enters.length !== 1)
          ) {
            throw Error('Unexpected visibility or event sequence in ' + test)
          }
        }
      }
      await page.close()
    }
  } finally {
    await chrome.close()
  }
})().catch((e) => {
  console.error(e.message.slice(0, 500))
  process.exitCode = 1
})
