import createVerovioModule from './vendor/verovio/verovio-module-hum.mjs'
import { VerovioToolkit } from './vendor/verovio/verovio.mjs'
import { matchRenderedScoreNotes } from './scoreNoteAlignment.js'
import { performanceTimeline } from './performanceTimeline.js'

const METHODS = ['Human', 'Score MIDI', 'ScorePerformer', 'DExter', 'VirtuosoNet', 'PianoTransformer', 'PianoFlow', 'INSPIRE']
const METHOD_INFO = {
  Human: { zh: '真实钢琴家的录音，保留了演奏者在速度、力度、时值和踏板上的自然变化。它作为人工演奏参考，用来衡量模型生成结果与真实演奏之间的接近程度。', en: 'A recording by a human pianist, preserving natural variation in timing, dynamics, note duration, and pedal use. It serves as the reference for comparing generated performances.' },
  'Score MIDI': { zh: '直接按照乐谱事件生成的基线 MIDI，使用记谱节奏和默认力度。它不包含演奏者的表现力变化，用来说明仅复现音符与节拍时的基础水平。', en: 'A direct score rendering with written timing and default velocities. It contains no performer variation and provides a basic symbolic rendering baseline.' },
  ScorePerformer: { zh: '以符号乐谱为条件的神经网络模型，学习训练数据中的速度和力度模式。这里展示它根据同一份乐谱生成的完整 MIDI 演奏。', en: 'A score conditioned neural model that learns timing and dynamics from performance data. This row shows its complete MIDI rendering for the selected score.' },
  DExter: { zh: '面向表现力钢琴演奏的符号生成模型，根据乐谱预测音符的时间、力度和持续时值。它代表早期的显式演奏生成路线。', en: 'A symbolic expressive performance generator that predicts timing, velocity, and duration from the score. It represents an earlier explicit generation approach.' },
  VirtuosoNet: { zh: '融合乐谱信息和演奏风格的表现力生成模型，尝试从结构与上下文中恢复更接近真人的演奏细节。', en: 'An expressive generation model combining score information with performance style, aiming to recover human like details from musical context.' },
  PianoTransformer: { zh: '基于 Transformer 的乐谱到钢琴演奏模型，通过序列建模预测连续的节奏、力度和时值变化。网页名称沿用 PianoTransformer。', en: 'A Transformer based score to piano performance model that predicts sequential timing, dynamics, and duration changes. The web label follows PianoTransformer.' },
  PianoFlow: { zh: '基于条件流模型的表现力演奏生成器，从乐谱条件出发采样符号化演奏事件。网页名称沿用 PianoFlow。', en: 'A conditional flow based expressive performance generator that samples symbolic performance events from score conditions. The web label follows PianoFlow.' },
  INSPIRE: { zh: '本文提出的自回归模型，将 MusicXML 中的多类乐谱表达信息在同点打包后输入模型。它联合预测节奏、力度、时值和踏板，生成与当前乐谱对应的完整演奏。', en: 'Our autoregressive model packs multiple MusicXML expression cues at each score position. It jointly predicts timing, dynamics, duration, and pedal for the selected score.' },
}
const I18N = {
  zh: { brandSubtitle: '乐谱驱动的表现力演奏', methodCount: '8 种方法', trackHeading: '曲目列表', composerWork: '作曲家 / 曲目', duration: '时长', performanceMetrics: '演奏指标', metricDirection: '相关性 ↑ · 误差 ↓', listeningComparison: '演奏试听对比', fullComparison: '全曲对比', works: '首曲目', chooseWork: '请选择曲目', selectWork: '请选择曲目', scoreFollows: '乐谱会跟随所选演奏同步显示。', ready: '准备播放', playing: '播放中', paused: '已暂停', metricHelpTitle: '指标与数据说明', metricHelpButton: '指标说明', metricHelpClose: '关闭', metricFormulaTitle: '计算公式', metricFormula: '<b>Pearson r</b> = Σ((xᵢ − x̄)(yᵢ − ȳ)) / √(Σ(xᵢ − x̄)² · Σ(yᵢ − ȳ)²)。beat tempo r 和 beat velocity r 分别在拍级 tempo、拍级 velocity 序列上计算。<br><b>MAE</b> = (1 / N) Σ |ŷᵢ − yᵢ|。IOI MAE 和 Duration MAE 以毫秒报告，Velocity MAE 使用 MIDI velocity 单位，Pedal MAE 使用踏板控制值单位。每首曲目先对每个生成结果与 human reference 计算指标，再对曲目取平均。方差为 0 或有效配对不足时，Pearson 记为缺失值。', leakageTitle: '结果解释', leakageBody: '<b>PianoFlow</b> 在部分曲目上异常优秀、在另一些曲目上明显较差，这种强烈的曲目间波动提示其结果可能受到训练数据泄露或作品重叠的影响。网页中的现象本身不能单独证明泄露，因此相关结果应谨慎解释。其他外部方法也可能存在不同程度的训练集重叠，当前页面不把它们视为已完成泄露审计。<br><br><b>INSPIRE</b> 完全没有使用 PC50 或 ASAP23 进行训练。这里的两套数据对 INSPIRE 都是未见谱面，因此结果反映未知谱面上的演奏生成与泛化能力。INSPIRE 在曲目之间表现更均衡，没有出现同样明显的极端失效曲目。' },
  en: { brandSubtitle: 'Score driven expressive performance', methodCount: '8 methods', trackHeading: 'Works', composerWork: 'COMPOSER / WORK', duration: 'DURATION', performanceMetrics: 'Performance metrics', metricDirection: 'Correlation ↑ · Error ↓', listeningComparison: 'Listening comparison', fullComparison: 'Full score comparison', works: 'works', chooseWork: 'Choose a work', selectWork: 'Choose a work', scoreFollows: 'The score follows the selected performance.', ready: 'Ready to play', playing: 'Playing', paused: 'Paused', metricHelpTitle: 'Metrics and data notes', metricHelpButton: 'Metric notes', metricHelpClose: 'Close', metricFormulaTitle: 'Formulas', metricFormula: '<b>Pearson r</b> = Σ((xᵢ − x̄)(yᵢ − ȳ)) / √(Σ(xᵢ − x̄)² · Σ(yᵢ − ȳ)²). Beat tempo r and beat velocity r are computed on the beat level tempo and velocity sequences. <br><b>MAE</b> = (1 / N) Σ |ŷᵢ − yᵢ|. IOI MAE and Duration MAE are reported in milliseconds, Velocity MAE uses MIDI velocity units, and Pedal MAE uses controller value units. Each generated result is compared with the human reference first, then scores are averaged across works. Pearson is missing when either sequence has zero variance or too few valid pairs.', leakageTitle: 'Interpreting the results', leakageBody: '<b>PianoFlow</b> is exceptionally strong on some pieces and substantially weaker on others. This sharp variation across works is consistent with a possible effect from training data leakage or work overlap, although the pattern alone cannot prove leakage. Other external methods may also have different degrees of training overlap, and this page does not treat them as fully audited for leakage.<br><br><b>INSPIRE</b> was trained without PC50 or ASAP23. Both datasets are unseen scores for INSPIRE, so these results measure generation and generalization on unknown scores. INSPIRE is more balanced across works and does not show the same kind of extreme failures.' },
}
const COLORS = ['#3155D9', '#E4572E', '#009E73', '#C2185B', '#7B2CBF', '#0077B6', '#D99800', '#008577']
const FIELDS = [
  { key: 'beat_velocity_r', label: 'Beat velocity r ↑', short: 'Beat Vel r ↑', shortZh: '拍力度 r ↑', direction: 1, digits: 3 },
  { key: 'beat_tempo_r', label: 'Beat tempo r ↑', short: 'Beat Temp r ↑', shortZh: '拍速度 r ↑', direction: 1, digits: 3 },
  { key: 'ioi_mae_ms', label: 'IOI MAE · ms ↓', short: 'IOI MAE · ms ↓', shortZh: 'IOI MAE · ms ↓', direction: -1, digits: 1 },
  { key: 'duration_mae_ms', label: 'Duration MAE · ms ↓', short: 'Duration MAE ↓', shortZh: '时值 MAE ↓', direction: -1, digits: 1 },
  { key: 'velocity_mae', label: 'Velocity MAE ↓', short: 'Velocity MAE ↓', shortZh: '力度 MAE ↓', direction: -1, digits: 2 },
  { key: 'pedal_mae', label: 'Pedal MAE ↓', short: 'Pedal MAE ↓', shortZh: '踏板 MAE ↓', direction: -1, digits: 2 },
]
const DATA = await fetch('study-data.json').then(response => {
  if (!response.ok) throw new Error('Could not load the score and metric catalog.')
  return response.json()
})
const BY_CORPUS = Object.fromEntries(['PC50', 'ASAP23'].map(corpus => [
  corpus,
  DATA.works.filter(work => work.corpus === corpus).sort((a, b) => a.rank - b.rank),
]))
const state = { corpus: 'PC50', work: null, view: 'radar', barMetric: 'beat_velocity_r', activeMethod: null, loading: false, language: 'en' }
const el = Object.fromEntries([
  'trackList', 'datasetCaption', 'metricScope', 'metricsContent', 'metricLegend',
  'barMetric', 'scoreHeading', 'scoreStage', 'scorePage', 'kernDownload',
  'methodList', 'playerStatus', 'playerDot', 'toast',
].map(key => [key, document.getElementById(key.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`))]))
const metricHelp = {
  panel: document.getElementById('metric-help'),
  title: document.getElementById('metric-help-title'),
  body: document.getElementById('metric-help-body'),
  open: document.getElementById('metric-help-button'),
  close: document.getElementById('metric-help-close'),
}

let toolkit
let kernEvents = []
let renderedScoreNotes = []
let renderedScoreMillisecondsById = new Map()
let scoreMatch = null
let audio = new Audio()
let audioUrl = null
let playerAbort = null
let scoreWorkKey = null
let highlightedId = ''
let toastTimer
let scorePageObserver
let lastFollowSystem = null
let lastCursorSeconds = null
let lastCursorMilliseconds = null
let lastFollowSystemOrder = -1

function toast(message) {
  el.toast.textContent = message
  el.toast.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2400)
}

function displayTitle(work) {
  if (!work) return 'Choose a work'
  const parts = work.title.split('/').filter(Boolean).map(part => part.replaceAll('_', ' ').replace(/,\s*/g, ', '))
  return `${parts[0] ?? ''}  /  ${parts.slice(1).join(' · ')}`
}

function languageText(key) { return I18N[state.language][key] ?? key }

function renderMetricHelp() {
  metricHelp.title.textContent = languageText('metricHelpTitle')
  metricHelp.open.title = languageText('metricHelpButton')
  metricHelp.open.setAttribute('aria-label', languageText('metricHelpButton'))
  metricHelp.close.setAttribute('aria-label', languageText('metricHelpClose'))
  metricHelp.body.innerHTML = `<h3>${languageText('metricFormulaTitle')}</h3><p>${languageText('metricFormula')}</p><h3>${languageText('leakageTitle')}</h3><p>${languageText('leakageBody')}</p>`
}

function applyLanguage() {
  document.documentElement.lang = state.language === 'zh' ? 'zh-CN' : 'en'
  document.documentElement.dataset.language = state.language
  document.querySelectorAll('[data-i18n]').forEach(node => { node.textContent = languageText(node.dataset.i18n) })
  document.querySelectorAll('.language-button').forEach(button => button.classList.toggle('active', button.dataset.language === state.language))
  document.querySelectorAll('.view-button').forEach(button => { button.title = state.language === 'zh' ? button.dataset.titleZh : button.dataset.titleEn })
  el.kernDownload.title = state.language === 'zh' ? '下载乐谱' : 'Download score'
  el.kernDownload.setAttribute('aria-label', el.kernDownload.title)
  renderTracks()
  renderMetrics()
  renderMethodRows()
  renderMetricHelp()
  updatePlayerStatus()
  if (!state.work) {
    el.scoreHeading.textContent = languageText('selectWork')
    emptyScoreMessage()
  }
}

function formatValue(value, field) {
  return value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toFixed(field.digits)
}

function currentMetricRows() {
  if (state.work) return METHODS.map(method => state.work.metrics[method] ?? {})
  return METHODS.map(method => DATA.aggregates[state.corpus][method] ?? {})
}

function renderTracks() {
  const works = BY_CORPUS[state.corpus]
  el.datasetCaption.textContent = `${state.corpus} · ${languageText('fullComparison')}`
  el.trackList.replaceChildren(...works.map(work => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `track-row${state.work === work ? ' selected' : ''}`
    button.setAttribute('role', 'option')
    button.setAttribute('aria-selected', String(state.work === work))
    const main = document.createElement('span')
    main.className = 'track-main'
    const rank = document.createElement('span')
    rank.className = 'track-rank'
    rank.textContent = String(work.rank).padStart(2, '0')
    const title = document.createElement('span')
    title.className = 'track-title'
    title.textContent = displayTitle(work)
    main.append(rank, title)
    const score = document.createElement('span')
    score.className = 'track-score'
    score.textContent = formatDuration(work.duration_sec)
    button.append(main, score)
    button.addEventListener('click', () => selectWork(state.work === work ? null : work))
    return button
  }))
}

function formatDuration(seconds) {
  if (!Number.isFinite(Number(seconds))) return '—'
  const value = Math.max(0, Math.round(Number(seconds)))
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

function emptyScoreMessage() {
  const title = languageText('selectWork')
  const subtitle = languageText('scoreFollows')
  el.scoreStage.innerHTML = `<div class="score-empty"><span class="empty-glyph">♩</span><strong>${title}</strong><span>${subtitle}</span></div>`
}

function renderLegend() {
  el.metricLegend.replaceChildren(...METHODS.map((method, index) => {
    const item = document.createElement('span')
    item.className = 'legend-item'
    item.dataset.method = method
    item.innerHTML = `<i class="metric-swatch" style="background:${COLORS[index]}"></i>${method}`
    item.addEventListener('pointerenter', () => focusMetricMethod(method))
    item.addEventListener('pointerleave', () => focusMetricMethod(null))
    return item
  }))
}

function focusMetricMethod(method) {
  document.querySelectorAll('#metrics-content [data-method], #method-list .method-row[data-method]').forEach(item => {
    const matches = method && item.dataset.method === method
    item.classList.toggle('method-highlight', Boolean(matches))
    item.classList.toggle('method-dim', Boolean(method && !matches))
  })
}

function normalizeMetric(values, direction) {
  const finite = values.filter(Number.isFinite)
  if (!finite.length) return values.map(() => 0)
  const low = Math.min(...finite)
  const high = Math.max(...finite)
  if (high - low < 1e-12) return values.map(value => Number.isFinite(value) ? .68 : 0)
  return values.map(value => Number.isFinite(value)
    ? (direction > 0 ? (value - low) / (high - low) : (high - value) / (high - low))
    : 0)
}

function renderRadar() {
  const width = 600
  const height = 240
  const cx = width / 2
  const cy = 119
  const radius = 77
  const angles = FIELDS.map((_, index) => -Math.PI / 2 + index * Math.PI * 2 / FIELDS.length)
  const series = currentMetricRows()
  const normalized = FIELDS.map((field, index) => normalizeMetric(series.map(row => Number(row[field.key])), field.direction))
  const pointAt = (index, value, scale = 1) => {
    const r = radius * value * scale
    return [cx + Math.cos(angles[index]) * r, cy + Math.sin(angles[index]) * r]
  }
  const rings = [.25, .5, .75, 1].map(scale => {
    const points = angles.map((_, index) => pointAt(index, 1, scale).join(',')).join(' ')
    return `<polygon class="radar-grid" points="${points}"/>`
  }).join('')
  const axes = angles.map((angle, index) => {
    const [x, y] = pointAt(index, 1)
    const [lx, ly] = pointAt(index, 1.23)
    const anchor = Math.abs(lx - cx) < 12 ? 'middle' : lx > cx ? 'start' : 'end'
    const label = FIELDS[index].short
    return `<line class="radar-axis" x1="${cx}" y1="${cy}" x2="${x}" y2="${y}"/><text class="radar-label" x="${lx}" y="${ly}" text-anchor="${anchor}" dominant-baseline="middle">${label}</text>`
  }).join('')
  const polygons = METHODS.map((method, methodIndex) => {
    const points = FIELDS.map((_, fieldIndex) => pointAt(fieldIndex, normalized[fieldIndex][methodIndex]))
    const pointString = points.map(point => point.join(',')).join(' ')
    const dots = points.map(([x, y], fieldIndex) => `<circle class="radar-dot" cx="${x}" cy="${y}" r="2.7" fill="${COLORS[methodIndex]}"><title>${method} · ${FIELDS[fieldIndex].label}: ${formatValue(series[methodIndex][FIELDS[fieldIndex].key], FIELDS[fieldIndex])}</title></circle>`).join('')
    return `<g class="metric-series" data-method="${method}"><polygon class="radar-series" points="${pointString}" stroke="${COLORS[methodIndex]}" fill="${COLORS[methodIndex]}"><title>${method}</title></polygon>${dots}</g>`
  }).join('')
  el.metricsContent.innerHTML = `<svg class="radar-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Normalized comparison of six performance metrics"><g>${rings}${axes}${polygons}</g></svg>`
}

function renderBars() {
  const field = FIELDS.find(item => item.key === state.barMetric) ?? FIELDS[0]
  const values = currentMetricRows().map(row => Number(row[field.key]))
  const normalized = normalizeMetric(values, field.direction)
  const width = 620
  const height = 225
  const left = 33
  const right = 13
  const top = 15
  const bottom = 48
  const chartW = width - left - right
  const chartH = height - top - bottom
  const groupW = chartW / METHODS.length
  const grid = [.25, .5, .75, 1].map(value => {
    const y = top + chartH * (1 - value)
    return `<line class="bar-grid" x1="${left}" y1="${y}" x2="${width-right}" y2="${y}"/><text class="bar-label" x="${left-7}" y="${y+3}" text-anchor="end">${value.toFixed(2)}</text>`
  }).join('')
  const bars = METHODS.map((method, index) => {
    const barW = Math.min(36, groupW * .55)
    const x = left + groupW * index + (groupW - barW) / 2
    const h = chartH * normalized[index]
    const y = top + chartH - h
    const actual = formatValue(values[index], field)
    const label = method === 'PianoTransformer' ? 'Piano\nTransformer' : method === 'ScorePerformer' ? 'Score\nPerformer' : method
    return `<g class="metric-series" data-method="${method}"><rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="4" fill="${COLORS[index]}"/><text class="bar-value" x="${x+barW/2}" y="${Math.max(10,y-5)}" text-anchor="middle">${actual}</text><text class="bar-label" x="${x+barW/2}" y="${height-bottom+13}" text-anchor="middle">${label.split('\n').map((line,i)=>`<tspan x="${x+barW/2}" dy="${i===0?0:10}">${line}</tspan>`).join('')}</text></g>`
  }).join('')
  el.metricsContent.innerHTML = `<svg class="bars-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${field.label} by method"><g>${grid}<line class="bars-axis" x1="${left}" y1="${top+chartH}" x2="${width-right}" y2="${top+chartH}"/>${bars}</g></svg>`
}

function renderMetricTable() {
  const rows = currentMetricRows()
  const header = FIELDS.map(field => `<th title="${field.label}">${state.language === 'zh' ? field.shortZh : field.short}</th>`).join('')
  const body = METHODS.map((method, index) => `<tr data-method="${method}"><td><span class="metric-method"><i class="metric-swatch" style="background:${COLORS[index]}"></i>${method}</span></td>${FIELDS.map(field => `<td>${formatValue(rows[index][field.key], field)}</td>`).join('')}</tr>`).join('')
  el.metricsContent.innerHTML = `<div class="metric-table-wrap"><table class="metric-table"><thead><tr><th>${state.language === 'zh' ? '方法' : 'METHOD'}</th>${header}</tr></thead><tbody>${body}</tbody></table></div>`
}

function renderMetrics() {
  el.metricScope.textContent = state.work
    ? `${state.corpus} · ${String(state.work.rank).padStart(2, '0')} · ${state.language === 'zh' ? '当前曲目' : 'This work'}`
    : `${state.corpus} · ${state.language === 'zh' ? '平均 ' : 'mean across '}${BY_CORPUS[state.corpus].length} ${languageText('works')}`
  el.barMetric.hidden = state.view !== 'bars'
  if (state.view === 'radar') renderRadar()
  else if (state.view === 'bars') renderBars()
  else renderMetricTable()
}

function renderMethodRows() {
  el.methodList.replaceChildren(...METHODS.map((method, index) => {
    const row = document.createElement('div')
    row.className = 'method-row'
    row.dataset.method = method
    const copy = document.createElement('div')
    copy.className = 'method-copy'
    copy.innerHTML = `<span class="method-name"><i class="metric-swatch" style="display:inline-block;vertical-align:1px;margin-right:5px;background:${COLORS[index]}"></i>${method}</span><span class="method-description">${METHOD_INFO[method][state.language]}</span>`
    const controls = document.createElement('div')
    controls.className = 'method-controls'
    const play = document.createElement('button')
    play.className = `play-method${state.activeMethod === method ? ' is-playing' : ''}`
    play.dataset.method = method
    play.type = 'button'
    play.disabled = !state.work || state.loading
    play.setAttribute('aria-label', `${state.activeMethod === method ? 'Pause' : 'Play'} ${method}`)
    play.title = state.activeMethod === method ? 'Pause' : `Play ${method}`
    play.textContent = state.loading && state.activeMethod === method ? '…' : state.activeMethod === method ? 'Ⅱ' : '▶'
    play.addEventListener('click', () => toggleMethod(method))
    const progress = document.createElement('input')
    progress.type = 'range'
    progress.min = '0'
    const duration = state.work?.audioDurations?.[method] ?? 0
    progress.max = String(duration)
    progress.step = '.05'
    progress.value = String(state.activeMethod === method ? audio.currentTime || 0 : 0)
    progress.className = 'method-progress'
    progress.dataset.method = method
    progress.setAttribute('aria-label', `${method} playback position`)
    progress.disabled = !state.work
    progress.addEventListener('input', () => { if (state.activeMethod === method) audio.currentTime = Number(progress.value) })
    const time = document.createElement('span')
    time.className = 'midi-time'
    time.dataset.method = method
    time.textContent = `${state.activeMethod === method ? clock(audio.currentTime) : '0:00'} / ${clock(duration)}`
    const download = document.createElement('a')
    download.className = 'download-midi'
    download.href = state.work?.midiFiles?.[method] ?? '#'
    download.download = `${method.replaceAll(' ', '-')}.mid`
    download.textContent = '↓'
    download.title = `Download ${method} MIDI`
    download.setAttribute('aria-label', `Download ${method} MIDI`)
    if (!state.work) download.setAttribute('aria-disabled', 'true')
    controls.append(play, progress, time, download)
    row.append(copy, controls)
    return row
  }))
}

function renderAll() {
  renderTracks()
  renderMetrics()
  renderMethodRows()
}

function stopPlayback() {
  playerAbort?.abort()
  playerAbort = null
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  if (audioUrl?.startsWith('blob:')) URL.revokeObjectURL(audioUrl)
  audioUrl = null
  state.activeMethod = null
  state.loading = false
  state.alignment = null
  lastCursorSeconds = null
  lastCursorMilliseconds = null
  lastFollowSystem = null
  lastFollowSystemOrder = -1
  updatePlayerStatus()
  renderMethodRows()
  clearScoreHighlight()
  scorePageObserver?.disconnect()
}

function updatePlayerStatus() {
  const playing = state.activeMethod && !audio.paused
  el.playerStatus.textContent = state.loading ? (state.language === 'zh' ? '生成 MIDI…' : 'Rendering MIDI…') : playing ? `${state.activeMethod} · ${clock(audio.currentTime)}` : state.activeMethod ? `${state.activeMethod} · ${languageText('paused')}` : state.work ? languageText('ready') : languageText('chooseWork')
  el.playerDot.classList.toggle('playing', Boolean(playing))
  el.playerStatus.parentElement.classList.toggle('playing', Boolean(playing))
}

function clock(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0))
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

async function loadMidiAlignment(midiPath, alignmentPath, signal) {
  const [midiResponse, alignmentResponse] = await Promise.all([
    fetch(midiPath, { signal }), fetch(alignmentPath, { signal }),
  ])
  if (!midiResponse.ok || !alignmentResponse.ok) throw new Error('Could not load the MIDI or its note alignment.')
  const midiBuffer = await midiResponse.arrayBuffer()
  const performance = parseMidi(midiBuffer.slice(0))
  const alignment = await alignmentResponse.json()
  signal.throwIfAborted()
  return { performance, alignment }
}

async function toggleMethod(method) {
  if (!state.work) return
  if (state.activeMethod === method && state.loading) {
    stopPlayback()
    return
  }
  if (state.activeMethod === method && !audio.paused) {
    audio.pause()
    updatePlayerStatus()
    renderMethodRows()
    return
  }
  if (state.activeMethod === method && audioUrl) {
    await audio.play()
    updatePlayerStatus()
    renderMethodRows()
    return
  }
  stopPlayback()
  state.activeMethod = method
  state.loading = true
  renderMethodRows()
  updatePlayerStatus()
  const request = new AbortController()
  playerAbort = request
  try {
    const result = await loadMidiAlignment(state.work.midiFiles[method], state.work.alignmentFiles[method], request.signal)
    request.signal.throwIfAborted()
    scoreMatch ??= matchRenderedScoreNotes(
      result.alignment.scoreNotes,
      renderedScoreNotes.map(note => [note.qstamp, note.pitch, note.milliseconds, note.id]),
    )
    state.alignment = performanceTimeline(
      result.alignment,
      kernEvents,
      renderedScoreNotes.map(note => [note.qstamp, note.pitch, note.milliseconds, note.id]),
      scoreMatch,
    )
    audioUrl = state.work.audio[method]
    audio.src = audioUrl
    await audio.play()
    if (state.work) {
      state.loading = false
      updatePlayerStatus()
      renderMethodRows()
    }
  } catch (error) {
    if (!request.signal.aborted) {
      console.error('MIDI playback failed.', error)
      state.loading = false
      state.activeMethod = null
      updatePlayerStatus()
      renderMethodRows()
      toast(error.message || 'MIDI playback failed.')
    }
  }
}

function parseMidi(buffer) {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  const text = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length))
  if (text(0, 4) !== 'MThd') throw new Error('Invalid MIDI file.')
  const tracks = view.getUint16(10)
  const division = view.getUint16(12)
  if (division & 0x8000) throw new Error('SMPTE timecode MIDI is not supported.')
  const events = []
  let offset = 14
  let sequence = 0
  for (let track = 0; track < tracks; track++) {
    if (text(offset, 4) !== 'MTrk') throw new Error('Invalid MIDI track.')
    const end = offset + 8 + view.getUint32(offset + 4)
    let pos = offset + 8
    let tick = 0
    let running = 0
    while (pos < end) {
      let delta = 0
      let byte
      do { byte = bytes[pos++]; delta = (delta << 7) | (byte & 0x7f) } while (byte & 0x80)
      tick += delta
      let status = bytes[pos]
      if (status & 0x80) { pos++; running = status } else status = running
      if (status === 0xff) {
        const type = bytes[pos++]
        let length = 0
        do { byte = bytes[pos++]; length = (length << 7) | (byte & 0x7f) } while (byte & 0x80)
        if (type === 0x51 && length === 3) {
          const tempo = (bytes[pos] << 16) | (bytes[pos + 1] << 8) | bytes[pos + 2]
          events.push({ tick, type: 'tempo', tempo, sequence: sequence++ })
        }
        pos += length
        if (type === 0x2f) break
        continue
      }
      if (status === 0xf0 || status === 0xf7) {
        let length = 0
        do { byte = bytes[pos++]; length = (length << 7) | (byte & 0x7f) } while (byte & 0x80)
        pos += length
        continue
      }
      const kind = status & 0xf0
      const channel = status & 0x0f
      const first = bytes[pos++]
      const second = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[pos++]
      if (kind === 0x90 && second > 0) events.push({ tick, type: 'on', pitch: first, velocity: second, channel, sequence: sequence++ })
      else if (kind === 0x80 || kind === 0x90) events.push({ tick, type: 'off', pitch: first, channel, sequence: sequence++ })
    }
    offset = end
  }
  events.sort((a, b) => a.tick - b.tick || a.sequence - b.sequence)
  const tempos = events.filter(event => event.type === 'tempo')
  let tempo = 500000
  let previousTick = 0
  let seconds = 0
  let tempoIndex = 0
  const timeAt = tick => {
    while (tempoIndex < tempos.length && tempos[tempoIndex].tick <= tick) {
      const change = tempos[tempoIndex++]
      seconds += (change.tick - previousTick) * tempo / division / 1e6
      previousTick = change.tick
      tempo = change.tempo
    }
    return seconds + (tick - previousTick) * tempo / division / 1e6
  }
  const active = new Map()
  const notes = []
  for (const event of events) {
    if (event.type !== 'on' && event.type !== 'off') continue
    const key = `${event.channel}:${event.pitch}`
    if (event.type === 'on') {
      const queue = active.get(key) ?? []
      queue.push({ tick: event.tick, seconds: timeAt(event.tick), pitch: event.pitch })
      active.set(key, queue)
    } else {
      const queue = active.get(key)
      const note = queue?.shift()
      if (note) notes.push({ ...note, end: timeAt(event.tick) })
    }
  }
  const finalTick = events.at(-1)?.tick ?? previousTick
  for (const queue of active.values()) for (const note of queue) notes.push({ ...note, end: timeAt(finalTick) })
  notes.sort((a, b) => a.seconds - b.seconds || a.pitch - b.pitch)
  return { notes, duration: Math.max(timeAt(finalTick), ...notes.map(note => note.end), 0) }
}

function cursorAt(seconds) {
  if (!kernEvents.length || !state.alignment) return
  const position = state.alignment.atPerformanceTime(seconds)
  if (!position) return
  if (lastCursorMilliseconds !== null && position.milliseconds < lastCursorMilliseconds) {
    return
  }
  const ids = new Set((position.ids ?? []).filter(id => {
    const milliseconds = renderedScoreMillisecondsById.get(id)
    return milliseconds === undefined || lastCursorMilliseconds === null || milliseconds >= lastCursorMilliseconds
  }))
  if (lastCursorSeconds !== null && seconds >= lastCursorSeconds) {
    for (const note of state.alignment.notes) {
      if (note.start > lastCursorSeconds && note.start <= seconds && note.id
        && (lastCursorMilliseconds === null || note.milliseconds >= lastCursorMilliseconds)) ids.add(note.id)
    }
  }
  lastCursorSeconds = seconds
  lastCursorMilliseconds = position.milliseconds
  updateScoreCursor(ids, position.milliseconds)
}

function updateScoreCursor(ids, milliseconds) {
  const next = new Set(ids)
  const old = el.scoreStage.querySelectorAll('.active-note')
  old.forEach(note => { if (!next.has(note.id)) note.classList.remove('active-note') })
  let target = null
  for (const id of next) {
    const note = el.scoreStage.querySelector(`#${CSS.escape(id)}`)
    if (!note) continue
    note.classList.add('active-note')
    if (!target) target = note
  }
  if (!target) {
    const last = renderedScoreNotes.reduce((best, note) => Math.abs(note.milliseconds - milliseconds) < Math.abs(best.milliseconds - milliseconds) ? note : best, renderedScoreNotes[0])
    if (last) target = el.scoreStage.querySelector(`#${CSS.escape(last.id)}`)
  }
  if (!target) return
  const system = target.closest('.system') ?? target.closest('.measure')
  if (!system) return
  const systems = [...el.scoreStage.querySelectorAll('.system')]
  const systemOrder = systems.indexOf(system)
  if (systemOrder <= lastFollowSystemOrder) return
  lastFollowSystemOrder = systemOrder
  lastFollowSystem = system
  const systemBounds = system.getBoundingClientRect()
  const stageBounds = el.scoreStage.getBoundingClientRect()
  const targetTop = systemBounds.top - stageBounds.top + el.scoreStage.scrollTop
    + systemBounds.height / 2 - el.scoreStage.clientHeight / 2
  el.scoreStage.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
}

function clearScoreHighlight() {
  el.scoreStage.querySelectorAll('.active-note').forEach(note => note.classList.remove('active-note'))
}

function audioTick() {
  if (!state.activeMethod || audio.paused) return
  cursorAt(audio.currentTime)
  const slider = el.methodList.querySelector(`[data-method="${CSS.escape(state.activeMethod)}"] .method-progress`)
  const time = el.methodList.querySelector(`[data-method="${CSS.escape(state.activeMethod)}"] .midi-time`)
  if (slider) slider.value = String(audio.currentTime)
  if (time) time.textContent = `${clock(audio.currentTime)} / ${clock(state.work.audioDurations?.[state.activeMethod] ?? audio.duration)}`
  updatePlayerStatus()
  requestAnimationFrame(audioTick)
}

async function loadKern(work) {
  scoreWorkKey = `${work.corpus}/${work.rank}`
  scoreMatch = null
  state.alignment = null
  kernEvents = []
  renderedScoreNotes = []
  renderedScoreMillisecondsById = new Map()
  lastFollowSystem = null
  lastFollowSystemOrder = -1
  lastCursorMilliseconds = null
  clearScoreHighlight()
  el.scoreHeading.textContent = displayTitle(work)
  el.kernDownload.href = work.scorePath
  el.kernDownload.download = `${work.work.split('/').at(-1).replace(/\.mid$/, '')}.krn`
  el.scoreStage.innerHTML = '<div class="loading">Engraving score…</div>'
  el.scorePage.textContent = 'Rendering'
  try {
    const response = await fetch(work.scorePath)
    if (!response.ok) throw new Error('Kern score could not be loaded.')
    const kern = await response.text()
    if (!toolkit) {
      const module = await createVerovioModule()
      toolkit = new VerovioToolkit(module)
    }
    if (scoreWorkKey !== `${work.corpus}/${work.rank}`) return
    const pageWidth = Math.max(700, Math.floor(el.scoreStage.clientWidth / .42))
    toolkit.setOptions({ breaks: 'auto', pageWidth, pageHeight: 60000, scale: 42, adjustPageHeight: true, justifyVertically: false, header: 'none', footer: 'none', spacingStaff: 12, spacingBraceGroup: 12, spacingSystem: 8, pageMarginTop: 100, pageMarginBottom: 100 })
    if (!toolkit.loadData(kern)) throw new Error('Verovio could not engrave this Kern score.')
    const map = toolkit.renderToTimemap({ includeMeasures: true })
    kernEvents = map
    for (const event of map) {
      for (const id of event.on ?? []) {
        let values = {}
        try { values = toolkit.getMIDIValuesForElement(id) ?? {} } catch {}
        let notationId = id
        try { notationId = toolkit.getNotatedIdForElement(id) || id } catch {}
        const note = { id: notationId, pitch: Number(values.pitch), qstamp: Number(event.qstamp), milliseconds: Number(event.tstamp) }
        if (Number.isFinite(note.pitch) && Number.isFinite(note.qstamp) && Number.isFinite(note.milliseconds)) renderedScoreNotes.push(note)
      }
    }
    renderedScoreMillisecondsById = new Map(renderedScoreNotes.map(note => [note.id, note.milliseconds]))
    const pages = toolkit.getPageCount()
    const wrapper = document.createElement('div')
    wrapper.className = 'score-pages'
    el.scoreStage.replaceChildren(wrapper)
    for (let page = 1; page <= pages; page++) {
      if (scoreWorkKey !== `${work.corpus}/${work.rank}`) return
      const holder = document.createElement('div')
      holder.className = 'score-page-svg'
      holder.dataset.page = String(page)
      holder.innerHTML = toolkit.renderToSVG(page)
      wrapper.append(holder)
      if (page % 2 === 0) await new Promise(requestAnimationFrame)
    }
    el.scorePage.textContent = pages > 1 ? `${pages} ${state.language === 'zh' ? '行' : 'systems'}` : ''
    scorePageObserver = new IntersectionObserver(entries => {
      const visible = entries.filter(entry => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
      if (visible) el.scorePage.textContent = `${visible.target.dataset.page} / ${pages}`
    }, { root: el.scoreStage, threshold: [.2, .5, .8] })
    wrapper.querySelectorAll('.score-page-svg').forEach(page => scorePageObserver.observe(page))
    const firstMeasure = el.scoreStage.querySelector('.measure')
    if (firstMeasure) firstMeasure.classList.add('active-measure')
  } catch (error) {
    el.scoreStage.innerHTML = `<div class="score-empty"><strong>Score unavailable</strong><span>${escapeHTML(error.message)}</span></div>`
    toast(error.message || 'Kern rendering failed.')
  }
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

async function selectWork(work) {
  stopPlayback()
  scoreMatch = null
  state.work = work
  state.alignment = null
  state.corpus = work?.corpus ?? state.corpus
  renderAll()
  updatePlayerStatus()
  if (work) await loadKern(work)
  else {
    scoreWorkKey = null
    el.scoreHeading.textContent = languageText('selectWork')
    el.kernDownload.href = '#'
    el.kernDownload.removeAttribute('download')
    el.scorePage.textContent = '—'
    emptyScoreMessage()
    renderedScoreNotes = []
  }
}

function changeCorpus(corpus) {
  if (state.corpus === corpus) return
  stopPlayback()
  state.corpus = corpus
  state.work = null
  scoreWorkKey = null
  scoreMatch = null
  document.querySelectorAll('.dataset-button').forEach(button => button.classList.toggle('active', button.dataset.dataset === corpus))
  renderAll()
  updatePlayerStatus()
  el.scoreHeading.textContent = languageText('selectWork')
  el.kernDownload.href = '#'
  el.kernDownload.removeAttribute('download')
  el.scorePage.textContent = '—'
  emptyScoreMessage()
}

function setView(view) {
  state.view = view
  document.querySelectorAll('.view-button').forEach(button => {
    const active = button.dataset.view === view
    button.classList.toggle('active', active)
    button.setAttribute('aria-selected', String(active))
  })
  renderMetrics()
}

function init() {
  const barOptions = FIELDS.map(field => `<option value="${field.key}">${field.label}</option>`).join('')
  el.barMetric.innerHTML = barOptions
  el.barMetric.value = state.barMetric
  el.barMetric.addEventListener('change', () => { state.barMetric = el.barMetric.value; renderMetrics() })
  document.querySelectorAll('.dataset-button').forEach(button => button.addEventListener('click', () => {
    changeCorpus(button.dataset.dataset)
    document.querySelectorAll('.dataset-button').forEach(item => item.classList.toggle('active', item === button))
  }))
  document.querySelectorAll('.view-button').forEach(button => button.addEventListener('click', () => setView(button.dataset.view)))
  document.querySelectorAll('.language-button').forEach(button => button.addEventListener('click', () => { state.language = button.dataset.language; applyLanguage() }))
  metricHelp.open.addEventListener('click', () => { metricHelp.panel.hidden = false })
  metricHelp.close.addEventListener('click', () => { metricHelp.panel.hidden = true })
  metricHelp.panel.addEventListener('click', event => { if (event.target === metricHelp.panel) metricHelp.panel.hidden = true })
  document.addEventListener('keydown', event => { if (event.key === 'Escape') metricHelp.panel.hidden = true })
  audio.addEventListener('play', () => { updatePlayerStatus(); renderMethodRows(); requestAnimationFrame(audioTick) })
  audio.addEventListener('durationchange', () => { if (state.work) renderMethodRows() })
  audio.addEventListener('pause', () => { updatePlayerStatus(); if (state.activeMethod) renderMethodRows() })
  audio.addEventListener('ended', () => { state.activeMethod = null; state.alignment = null; updatePlayerStatus(); renderMethodRows(); clearScoreHighlight() })
  audio.addEventListener('seeking', () => {
    lastCursorSeconds = null
    lastCursorMilliseconds = null
    lastFollowSystem = null
    lastFollowSystemOrder = -1
  })
  document.addEventListener('keydown', event => {
    if (event.code !== 'Space' || event.target.matches('input,select,textarea,button,a')) return
    event.preventDefault()
    if (!state.activeMethod) toggleMethod('INSPIRE')
    else if (audio.paused) audio.play()
    else audio.pause()
  })
  renderLegend()
  applyLanguage()
  renderAll()
}

init()

const route = new URLSearchParams(location.search)
const routeCorpus = route.get('corpus')
const routeRank = Number(route.get('rank'))
if (['PC50', 'ASAP23'].includes(routeCorpus) && Number.isInteger(routeRank)) {
  if (routeCorpus !== state.corpus) changeCorpus(routeCorpus)
  const routeWork = BY_CORPUS[routeCorpus].find(work => work.rank === routeRank)
  if (routeWork) void selectWork(routeWork)
}
