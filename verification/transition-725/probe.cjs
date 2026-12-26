// Run next to React 18, react-test-renderer 18 and esbuild. Pass the checkout as argv[2].
const path = require('node:path')
const assert = require('node:assert/strict')
const React = require('react')
const Renderer = require('react-test-renderer')
const { act } = Renderer
const { buildSync } = require('esbuild')
const base = path.resolve(process.argv[2] || '.', 'packages/vantui/src')
const result = buildSync({
  stdin: {
    contents:
      "export {useTransition} from './mixins/transition';export {Transition} from './transition'",
    resolveDir: base,
  },
  bundle: true,
  write: false,
  format: 'cjs',
  jsx: 'automatic',
  platform: 'node',
  external: ['react', '@tarojs/components', '@tarojs/taro'],
})
const out = {}
const load = (id) =>
  id === '@tarojs/components'
    ? { View: 'view' }
    : id === '@tarojs/taro'
    ? { pxTransform: String }
    : require(id)
Function('module', 'require', result.outputFiles[0].text)(out, load)
const { useTransition, Transition } = out.exports
const events = [
  'BeforeEnter',
  'Enter',
  'AfterEnter',
  'BeforeLeave',
  'Leave',
  'AfterLeave',
]
let failed = 0,
  passed = 0
function check(title, test, component = false) {
  const orig = {
    setTimeout: global.setTimeout,
    clearTimeout: global.clearTimeout,
    requestAnimationFrame: global.requestAnimationFrame,
  }
  let clock = 0,
    id = 0,
    app,
    current
  const pending = new Map(),
    log = []
  const delay = (fn, ms = 0) => {
    const n = ++id
    pending.set(n, { fn, time: clock + Number(ms) })
    return n
  }
  global.setTimeout = delay
  global.clearTimeout = (n) => pending.delete(n)
  global.requestAnimationFrame = (fn) => delay(() => fn(clock), 16)
  const callbacks = Object.fromEntries(
    events.map((event) => ['on' + event, () => log.push([event, clock])]),
  )
  const Probe = (props) => {
    current = useTransition(props)
    return null
  }
  function change(
    show,
    duration = { enter: 300, leave: 500 },
    name = 'slide-up',
  ) {
    const item = React.createElement(
      component ? Transition : Probe,
      { ...callbacks, show, duration, name },
      'Demo',
    )
    act(() => {
      if (app) app.update(item)
      else app = Renderer.create(item)
    })
  }
  function tick(to) {
    assert.ok(to >= clock)
    while (true) {
      const due = [...pending]
        .filter(([, t]) => t.time <= to)
        .sort((a, b) => a[1].time - b[1].time || a[0] - b[0])[0]
      if (!due) break
      clock = due[1].time
      pending.delete(due[0])
      act(() => {
        due[1].fn()
      })
    }
    clock = to
  }
  function unmount() {
    if (app) {
      act(() => app.unmount())
      app = null
    }
  }
  function visible() {
    if (!component) return current.display
    return !/display:\s*none/.test(app.toJSON().props.style)
  }
  function after() {
    return log.filter(([s]) => s.startsWith('After'))
  }
  try {
    test({
      change,
      tick,
      unmount,
      visible,
      after,
      log,
      pending,
      end: () => act(() => current.onTransitionEnd()),
      state: () => current,
    })
    console.log('PASS', title, JSON.stringify(after()))
    passed++
  } catch (e) {
    console.log('FAIL', title, JSON.stringify(log), e.message.split('\n')[0])
    failed++
  } finally {
    unmount()
    Object.assign(global, orig)
  }
}
for (const t of [100, 260, 299, 300, 301, 305, 317, 331, 332, 400]) {
  check(
    'Transition: hide at ' + t,
    ({ change, tick, visible, after }) => {
      change(true)
      tick(t)
      change(false)
      tick(t + 531)
      assert.equal(visible(), true)
      tick(t + 532)
      assert.equal(visible(), false)
      assert.deepEqual(after(), [
        ...(t >= 332 ? [['AfterEnter', 332]] : []),
        ['AfterLeave', t + 532],
      ])
    },
    true,
  )
}
check('Initially hidden', ({ change, tick, visible, log }) => {
  change(false)
  tick(2000)
  assert.equal(visible(), false)
  assert.deepEqual(log, [])
})
check('Hide before first frame', ({ change, tick, visible, after }) => {
  change(true)
  tick(4)
  change(false)
  tick(1000)
  assert.equal(visible(), false)
  assert.deepEqual(after(), [])
})
check(
  'Show hide show before any frame',
  ({ change, tick, after, visible, log }) => {
    change(true)
    tick(3)
    change(false)
    tick(7)
    change(true)
    tick(1000)
    assert.equal(visible(), true)
    assert.deepEqual(after(), [['AfterEnter', 339]])
    assert.deepEqual(
      log.filter((e) => e[0] === 'Enter'),
      [['Enter', 23]],
    )
  },
)
check('Interrupted leave', ({ change, tick, visible, after }) => {
  change(true)
  tick(400)
  change(false)
  tick(700)
  change(true)
  tick(2000)
  assert.equal(visible(), true)
  assert.deepEqual(after(), [
    ['AfterEnter', 332],
    ['AfterEnter', 1032],
  ])
})
check(
  'Repeated enter before leave frame',
  ({ change, tick, visible, after }) => {
    change(true)
    tick(400)
    change(false)
    tick(405)
    change(true)
    tick(1200)
    assert.equal(visible(), true)
    assert.deepEqual(after(), [
      ['AfterEnter', 332],
      ['AfterEnter', 737],
    ])
  },
)
check(
  'New render with equal show does not restart',
  ({ change, tick, after }) => {
    change(true)
    tick(101)
    change(true)
    tick(401)
    change(false)
    tick(501)
    change(false)
    tick(1000)
    assert.deepEqual(after(), [
      ['AfterEnter', 332],
      ['AfterLeave', 933],
    ])
  },
)
check(
  'Native end and fallback timer complete only once',
  ({ change, tick, end, after, visible }) => {
    change(true)
    tick(67)
    end()
    end()
    tick(400)
    change(false)
    tick(460)
    end()
    end()
    tick(1100)
    assert.deepEqual(after(), [
      ['AfterEnter', 67],
      ['AfterLeave', 460],
    ])
    assert.equal(visible(), false)
  },
)
check(
  'Outgoing end before next animation is armed',
  ({ change, tick, end, after, visible }) => {
    change(true)
    tick(180)
    change(false)
    tick(200)
    end()
    tick(701)
    assert.equal(visible(), true)
    tick(1000)
    assert.deepEqual(after(), [['AfterLeave', 712]])
    assert.equal(visible(), false)
  },
)
for (const ms of [0, 5, 18, 39, 405, 490]) {
  check('Unmount at ' + ms, ({ change, tick, unmount, log, pending }) => {
    change(true)
    if (ms >= 400) {
      tick(400)
      change(false)
    }
    tick(ms)
    unmount()
    const snapshot = JSON.stringify(log)
    tick(1700)
    assert.equal(JSON.stringify(log), snapshot)
    assert.equal(pending.size, 0)
  })
}
for (const duration of [0, '0', 50, '50', { enter: '20', leave: '90' }]) {
  check(
    'Duration ' + JSON.stringify(duration),
    ({ change, tick, after, visible }) => {
      change(true, duration)
      tick(400)
      change(false, duration)
      tick(1000)
      assert.equal(visible(), false)
      assert.deepEqual(after(), [
        ['AfterEnter', 32 + Number(duration.enter ?? duration)],
        ['AfterLeave', 432 + Number(duration.leave ?? duration)],
      ])
    },
  )
}
console.log('Tests:', passed, 'passed,', failed, 'failed')
process.exitCode = failed ? 1 : 0
