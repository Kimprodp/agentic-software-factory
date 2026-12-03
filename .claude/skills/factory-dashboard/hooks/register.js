// sw-factory 진행 대시보드 (Claude Code 모드)
//
// 팩토리가 쓰는 .factory/run-state.json 을 읽기만 해서 보여 준다. 아무것도 쓰지 않는다.
//   - 입력창 위 두 줄: 진행 위치(마일스톤, 슬라이스, 작업, 단계, 수준)와 지금 상태
//     멈췄으면 경고 색과 버튼(무엇이 문제인지 보기, 대시보드 열기)
//   - /factory-dashboard 패널: 진행(위치, 상태, 최근 이력), 실행 기록(.factory/run-log.jsonl), 설정(.factory/config.yaml)
// 진행 상태 파일이 없으면(팩토리를 쓰지 않는 프로젝트, 개발 프로세스 전) 아무것도 그리지 않는다.
// 터미널과 Desktop 앱에서 그려진다. VS Code 는 패널만, claude -p 와 클라우드 세션은 그리지 않는다.

const PANE = 'factory-dashboard'
const STATE = '.factory/run-state.json'
const LOG = '.factory/run-log.jsonl'
const CONFIG = '.factory/config.yaml'
const MODEL = '.claude/factory/model.yaml'
const STALE_MINUTES = 15

// 패널과 띠가 함께 쓰는 값
let stateText = null
let stepNames = null
let tab = 'progress'

// ---------- 순수 함수(시험한다) ----------

/** 팩토리 모델에서 단계 ID → 이름 */
export function parseStepNames(modelText) {
  const out = {}
  const re = /^ {2}(P[1-6]-\d+[ab]?):\s*\n {4}name:\s*(.+)$/gm
  let m
  while ((m = re.exec(modelText || ''))) out[m[1]] = m[2].trim()
  return out
}

/** 진행 상태 → 띠에 그릴 내용. 그릴 것이 없으면 null */
export function bandModel(state, names, nowMs) {
  if (!state || state.status === 'done') return null
  const step = state.step ? `${state.step}${names && names[state.step] ? ' ' + names[state.step] : ''}` : null
  const where = [
    state.milestone && state.milestone !== 'none' ? state.milestone : null,
    state.slice && state.slice !== 'none' ? '슬라이스 ' + state.slice : null,
    state.task && state.task !== 'none' ? '작업 ' + state.task : null,
  ].filter(Boolean)
  const level = state.level ? ' · ' + state.level : ''
  const ageMin = state.updated_at ? Math.max(0, Math.round((nowMs - Date.parse(state.updated_at)) / 60000)) : null
  const age = ageMin === null ? '' : ageMin === 0 ? '방금' : `${ageMin}분 전`
  let kind = 'info'
  let line2
  if (state.status === 'stopped') {
    kind = 'alert'
    line2 = `⚠ 확인이 필요합니다 · ${state.reason || '이유 없음'}`
  } else if (state.status === 'paused') {
    kind = 'warn'
    line2 = `⏸ 일시정지 · ${state.reason || ''}`.trim()
  } else if (state.status === 'running') {
    const stale = ageMin !== null && ageMin >= STALE_MINUTES
    kind = stale ? 'warn' : 'info'
    line2 = `▶ 진행 중 · ${state.next || ''} · 마지막 갱신 ${age}${stale ? ' · 오래 활동 없음' : ''}`
  } else {
    line2 = `● 다음 ${state.next || '없음'} · 마지막 갱신 ${age}`
  }
  return { line1: `◆ ${where.join(' › ') || '위치 없음'}${step ? '   ⚙ ' + step + level : ''}`, line2, kind }
}

/** run-log.jsonl 의 마지막 n 줄 */
export function lastLogEntries(text, n) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim())
  const out = []
  for (const l of lines.slice(-n)) {
    try {
      out.push(JSON.parse(l))
    } catch {
      // 깨진 줄은 건너뛴다
    }
  }
  return out
}

function shortTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const p = (x) => String(x).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function clip(s, n) {
  s = String(s || '').replace(/\s+/g, ' ')
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

// ---------- 모드 ----------

async function readText($, path) {
  try {
    if (!(await $.fs.exists(path))) return null
    return await $.fs.read(path)
  } catch {
    return null
  }
}

function parseState(text) {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    stateText = await readText($, STATE)
    stepNames = parseStepNames(await readText($, MODEL))
    // 진행 상태 파일이 바뀌면 다시 그린다. 파일 변경 알림이 없어 몇 초마다 읽는다
    $.clock.every(3000, async () => {
      const t = await readText($, STATE)
      if (t !== stateText) {
        stateText = t
        $.ui.invalidate('ui.render')
      }
    })
    // 멈춘 지 오래됐는지 보이도록 분마다 다시 그린다
    $.clock.every(60000, () => $.ui.invalidate('ui.render'))
    try {
      await $.command.register({ name: 'factory-dashboard', description: '팩토리 진행 대시보드 열기' })
    } catch {
      // 이름이 이미 쓰이면 명령 없이 띠만 그린다
    }
    return next(e)
  })

  on('command.run', { command: 'factory-dashboard' }, async ($) => {
    await $.ui.open({ id: PANE, title: '팩토리', focus: true, closeOnEscape: true })
    return {}
  }).catch(() => ({ text: '대시보드를 열지 못했습니다' }))

  // 입력창 위 두 줄
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const band = bandModel(parseState(stateText), stepNames, await $.clock.now())
    if (!band) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const color = band.kind === 'alert' ? 'red' : band.kind === 'warn' ? 'yellow' : 'cyan'
    const buttons = [
      Button({ key: 'fd-open', label: '대시보드', plain: true, onPress: () => $.ui.open({ id: PANE, title: '팩토리', focus: true, closeOnEscape: true }) }),
    ]
    if (band.kind === 'alert') {
      const st = parseState(stateText) || {}
      buttons.unshift(
        Button({
          key: 'fd-why',
          label: '무엇이 문제인지 보기',
          plain: true,
          onPress: () => {
            $.prompt.submit({
              text: `팩토리 실행이 멈췄습니다(단계 ${st.step || '?'}, 이유: ${st.reason || '없음'}). .factory/run-state.json 과 .factory/run-log.jsonl 의 마지막 줄을 보고, 무엇이 문제이고 사람이 무엇을 정해야 하는지 설명해 주세요.`,
              asUser: true,
            })
          },
        })
      )
    }
    return Box({
      flexDirection: 'column',
      children: [
        Text({ color: 'magenta', children: [clip(band.line1, 200)] }),
        Box({
          flexDirection: 'row',
          columnGap: 2,
          children: [Text({ color, children: [clip(band.line2, 160)] }), ...buttons],
        }),
      ],
    })
  })

  // /factory-dashboard 패널
  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== PANE) return next(e)
    const { Box, Text, Button, Code } = $.ui.resolve(e)
    const st = parseState(stateText)
    const redraw = () => $.ui.invalidate('ui.render')
    const tabButton = (name, label, hotkey) =>
      Button({ key: 'fd-tab-' + name, label, hotkey, plain: true, dimColor: tab !== name, onPress: () => { tab = name; redraw() } })
    const head = Box({ flexDirection: 'row', columnGap: 3, children: [tabButton('progress', '진행', '1'), tabButton('log', '실행 기록', '2'), tabButton('config', '설정', '3')] })

    if (!st) {
      return Box({ flexDirection: 'column', children: [head, Text({ children: [' '] }), Text({ dimColor: true, children: ['진행 상태가 없습니다. 개발 프로세스(/milestone-start)를 시작하면 여기에 보입니다.'] })] })
    }

    const body = []
    if (st.status === 'stopped') {
      body.push(
        Box({
          borderStyle: 'round',
          borderColor: 'red',
          flexDirection: 'column',
          paddingX: 1,
          children: [Text({ color: 'red', children: ['⚠ 확인 필요'] }), Text({ children: [clip(st.reason, 600)] })],
        })
      )
    }

    if (tab === 'progress') {
      const name = stepNames && st.step ? stepNames[st.step] : ''
      const rows = [
        ['마일스톤', st.milestone],
        ['자율 수준', st.level],
        ['슬라이스', st.slice],
        ['작업', st.task],
        ['마친 단계', st.step ? `${st.step} ${name || ''}` : ''],
        ['다음 커맨드', st.next],
        ['상태', st.status],
        ['마지막 갱신', shortTime(st.updated_at)],
      ].filter(([, v]) => v && v !== 'none')
      for (const [k, v] of rows) body.push(Box({ flexDirection: 'row', columnGap: 2, children: [Text({ dimColor: true, children: [k.padEnd(8, ' ')] }), Text({ children: [String(v)] })] }))
      const hist = Array.isArray(st.history) ? st.history.slice(-10).reverse() : []
      if (hist.length) {
        body.push(Text({ children: [' '] }), Text({ weight: 'semibold', children: ['최근 이력'] }))
        for (const h of hist) {
          body.push(Text({ dimColor: h.status !== 'stopped', color: h.status === 'stopped' ? 'red' : undefined, children: [clip(`${shortTime(h.at)}  ${h.step || ''} → ${h.next || ''}  ${h.status || ''}${h.reason ? '  ' + h.reason : ''}`, 160)] }))
        }
      }
    } else if (tab === 'log') {
      const entries = lastLogEntries(await readText($, LOG), 12).reverse()
      if (!entries.length) body.push(Text({ dimColor: true, children: ['실행 기록이 없습니다. /factory-run 으로 무인 실행을 하면 남습니다.'] }))
      for (const j of entries) {
        const mins = j.ms ? Math.round(j.ms / 60000) + '분' : ''
        const denied = j.denied && j.denied.length ? ` · 거절 ${j.denied.length}` : ''
        body.push(Text({ color: j.exit === 0 ? undefined : 'red', children: [clip(`${shortTime(j.at)}  ${j.command}  ${mins}${denied}  ${j.factory_version || ''}`, 160)] }))
      }
    } else {
      const cfg = await readText($, CONFIG)
      body.push(cfg ? Code({ source: cfg, language: 'yaml' }) : Text({ dimColor: true, children: ['.factory/config.yaml 이 없습니다'] }))
      body.push(Text({ dimColor: true, children: ['바꿀 때는 /factory-config'] }))
    }

    return Box({ flexDirection: 'column', children: [head, Text({ children: [' '] }), ...body] })
  })
}
