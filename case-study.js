import createVerovioModule from './vendor/verovio/verovio-module-hum.mjs'
import { VerovioToolkit } from './vendor/verovio/verovio.mjs'

const manifest = await fetch('case-study/cases.json').then(response => {
  if (!response.ok) throw new Error('无法读取案例音频清单。')
  return response.json()
})
const METHODS = manifest.methods
const LABELS = ['Audio A', 'Audio B', 'Audio C', 'Audio D', 'Audio E', 'Audio F']
const TOTAL_RESPONSES = manifest.works.length * METHODS.length
const elements = Object.fromEntries([
  'startError', 'ratingLayout', 'workProgress', 'finishStudy', 'previousWork', 'nextWork',
  'scoreCorpus', 'scoreTitle', 'scoreMeasures', 'fullScoreLink', 'scoreStage', 'recordingList',
  'doneView', 'completionCopy',
].map(id => [id, document.getElementById(id.replace(/[A-Z]/g, value => `-${value.toLowerCase()}`))]))

let toolkit
let session
let selectedWork = null
let scoreRequest = 0
let questionOpenedAt = new Map()
let currentWorkIndex = 0

function shuffle(items) {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1))
    ;[result[index], result[other]] = [result[other], result[index]]
  }
  return result
}

function randomId() {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function api(path, payload, options = {}) {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: Boolean(options.keepalive),
  }).then(async response => {
    if (!response.ok) {
      const detail = await response.json().catch(() => null)
      throw new Error(detail?.detail || '服务器暂时无法保存记录。')
    }
    return response.json()
  })
}

function sessionPayload(status = session.status) {
  return {
    id: session.id,
    status,
    experience: session.experience,
    startedAt: session.startedAt,
    completedAt: session.completedAt,
    wallClockSeconds: session.wallClockSeconds,
    totalQuestions: TOTAL_RESPONSES,
    events: session.events,
  }
}

function persistLocalCopy() {
  try {
    localStorage.setItem(`inspire-rating-draft-${session.id}`, JSON.stringify(session))
  } catch (error) {
    console.warn('Could not save a local draft of the current session.', error)
  }
}

function buildWorkStates() {
  return shuffle(manifest.works).map(work => {
    const methods = shuffle(METHODS)
    return {
      work,
      tracks: methods.map((method, methodIndex) => ({
        method,
        label: LABELS[methodIndex],
        clip: work.clips[method],
        rhythmRating: null,
        expressionRating: null,
        listenedSeconds: 0,
        playbackSeconds: 0,
        playCount: 0,
        playbackFinished: false,
        previousTime: 0,
        seeking: false,
        saved: false,
        saving: false,
        error: '',
      })),
    }
  })
}

function createStarRating(track, field, label) {
  const group = document.createElement('div')
  group.className = 'star-rating'
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', `${track.label} · ${label}`)
  for (let score = 1; score <= 5; score++) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'star-button'
    button.textContent = '★'
    button.title = `${score} / 5`
    button.setAttribute('aria-label', `${score} 星`)
    button.setAttribute('aria-checked', String(track[field] === score))
    button.setAttribute('role', 'radio')
    button.disabled = track.listenedSeconds < 10 || track.saving
    button.classList.toggle('selected', track[field] === score)
    button.classList.toggle('in-range', track[field] !== null && score <= track[field])
    button.addEventListener('click', () => {
      track[field] = score
      group.querySelectorAll('.star-button').forEach((star, index) => {
        const selected = index + 1 === score
        star.classList.toggle('selected', selected)
        star.classList.toggle('in-range', index + 1 <= score)
        star.setAttribute('aria-checked', String(selected))
      })
      void saveTrack(track)
    })
    group.append(button)
  }
  return group
}

function updateTrackProgress(track, audio, slider, timeLabel, status) {
  let listened = 0
  for (let index = 0; index < audio.played.length; index++) {
    listened += audio.played.end(index) - audio.played.start(index)
  }
  track.listenedSeconds = listened
  if (!track.seeking && audio.currentTime > track.previousTime) {
    track.playbackSeconds += audio.currentTime - track.previousTime
  }
  track.previousTime = audio.currentTime
  if (slider) slider.value = String(audio.currentTime)
  if (timeLabel) timeLabel.textContent = `${formatClock(audio.currentTime)} / ${formatClock(audio.duration || track.clip.duration)}`
  if (status && !track.saved && !track.saving && !track.error) {
    status.textContent = listened >= 10 ? '可评分' : `还需 ${Math.max(0, 10 - listened).toFixed(0)} 秒`
  }
  document.querySelectorAll(`[data-track-id="${CSS.escape(track.clip.id)}"] .star-button`).forEach(button => {
    button.disabled = listened < 10 || track.saving
  })
}

function formatClock(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0))
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

function renderRecordings() {
  if (!selectedWork) return
  const header = document.createElement('div')
  header.className = 'matrix-header'
  for (const label of ['匿名音频', '播放', '节奏自然度', '表现力', '状态']) {
    const heading = document.createElement('span')
    heading.textContent = label
    header.append(heading)
  }
  const rows = selectedWork.tracks.map((track, index) => {
    const row = document.createElement('article')
    row.className = `recording-row${track.saved ? ' is-saved' : ''}`
    row.dataset.trackId = track.clip.id

    const identity = document.createElement('div')
    identity.className = 'audio-identity'
    const name = document.createElement('span')
    name.className = 'audio-label'
    name.textContent = track.label
    const subtitle = document.createElement('span')
    subtitle.className = 'audio-subtitle'
    subtitle.textContent = `${index + 1} / ${METHODS.length} · ${track.clip.duration.toFixed(1)} 秒`
    identity.append(name, subtitle)

    const audio = document.createElement('audio')
    audio.controls = true
    audio.preload = 'metadata'
    audio.src = `/${track.clip.audio}`
    audio.setAttribute('aria-label', `${track.label} 演奏音频`)
    const slider = document.createElement('input')
    slider.type = 'range'
    slider.min = '0'
    slider.max = String(track.clip.duration)
    slider.step = '.05'
    slider.value = '0'
    slider.className = 'clip-seek'
    slider.setAttribute('aria-label', `${track.label} 播放位置`)
    slider.addEventListener('input', () => { audio.currentTime = Number(slider.value) })
    const timeLabel = document.createElement('span')
    timeLabel.className = 'clip-time'
    timeLabel.textContent = `0:00 / ${formatClock(track.clip.duration)}`
    const player = document.createElement('div')
    player.className = 'case-audio-control'
    player.append(audio, slider, timeLabel)

  audio.currentTime = track.previousTime
  slider.value = String(track.previousTime)
  audio.addEventListener('play', () => {
      document.querySelectorAll('.recording-row audio').forEach(other => {
        if (other !== audio) other.pause()
      })
      track.playCount++
      session.events.push({ type: 'audio-played', sampleId: selectedWork.work.id, audioLabel: track.label, at: new Date().toISOString() })
    })
    audio.addEventListener('pause', () => {
      if (!audio.ended) session.events.push({ type: 'audio-paused', sampleId: selectedWork.work.id, audioLabel: track.label, at: new Date().toISOString() })
    })
    audio.addEventListener('ended', () => { track.playbackFinished = true })
    audio.addEventListener('timeupdate', () => updateTrackProgress(track, audio, slider, timeLabel, status))
    audio.addEventListener('durationchange', () => updateTrackProgress(track, audio, slider, timeLabel, status))
    audio.addEventListener('seeking', () => { track.seeking = true })
    audio.addEventListener('seeked', () => { track.previousTime = audio.currentTime; track.seeking = false })

    const rhythm = document.createElement('div')
    rhythm.className = 'rating-cell'
    rhythm.append(createStarRating(track, 'rhythmRating', '节奏自然度'))
    const expression = document.createElement('div')
    expression.className = 'rating-cell'
    expression.append(createStarRating(track, 'expressionRating', '表现力'))

    const status = document.createElement('div')
    status.className = `recording-status${track.saved ? ' saved' : ''}${track.error ? ' error' : ''}`
    status.textContent = track.saving ? '正在保存…' : track.error ? track.error : track.saved ? '已保存' : track.listenedSeconds >= 10 ? '可评分' : `还需 ${Math.max(0, 10 - track.listenedSeconds).toFixed(0)} 秒`
    row.append(identity, player, rhythm, expression, status)
    return row
  })
    elements.recordingList.replaceChildren(header, ...rows)
}

async function saveTrack(track) {
  if (track.rhythmRating === null || track.expressionRating === null || track.listenedSeconds < 10 || track.saving) return
  track.saving = true
  track.error = ''
  renderRecordings()
  const openedAt = questionOpenedAt.get(track.clip.id) ?? new Date().toISOString()
  const submittedAt = new Date().toISOString()
  const response = {
    questionNumber: currentWorkIndex * METHODS.length + selectedWork.tracks.indexOf(track) + 1,
    corpus: selectedWork.work.corpus,
    rank: selectedWork.work.rank,
    sampleId: selectedWork.work.id,
    title: selectedWork.work.title,
    excerpt: selectedWork.work.excerpt,
    audioLabel: track.label,
    method: track.method,
    rhythmRating: track.rhythmRating,
    expressionRating: track.expressionRating,
    clipDurationSeconds: track.clip.duration,
    playbackSeconds: Number(Math.max(track.playbackSeconds, track.listenedSeconds).toFixed(3)),
    distinctListenedSeconds: Number(track.listenedSeconds.toFixed(3)),
    playbackFinished: track.playbackFinished,
    playCount: Math.max(1, track.playCount),
    questionOpenedAt: openedAt,
    submittedAt,
    responseSeconds: Math.max(0, (Date.parse(submittedAt) - Date.parse(openedAt)) / 1000),
  }
  try {
    await api('/api/responses', { participantId: session.id, response })
    track.saved = true
    track.error = ''
    session.responses = session.responses.filter(item => item.sampleId !== response.sampleId || item.audioLabel !== response.audioLabel)
    session.responses.push(response)
    session.events.push({ type: 'rating-saved', sampleId: response.sampleId, audioLabel: response.audioLabel, at: submittedAt })
    session.wallClockSeconds = (Date.parse(submittedAt) - Date.parse(session.startedAt)) / 1000
    persistLocalCopy()
    await api('/api/sessions', sessionPayload()).catch(() => {})
    updateNavigation()
  } catch (error) {
    track.error = '保存失败 · 重试'
  } finally {
    track.saving = false
    renderRecordings()
  }
}

function updateNavigation() {
  const savedCount = session.responses.length
  elements.workProgress.textContent = `${currentWorkIndex + 1} / ${session.works.length} · ${savedCount} / ${TOTAL_RESPONSES}`
  elements.previousWork.disabled = currentWorkIndex === 0
  elements.nextWork.disabled = currentWorkIndex >= session.works.length - 1
}

async function selectWork(entry, index) {
  document.querySelectorAll('.recording-row audio').forEach(audio => audio.pause())
  currentWorkIndex = index
  selectedWork = entry
  const work = entry.work
  const openedAt = new Date().toISOString()
  session.events.push({ type: 'sample-opened', sampleId: work.id, position: index + 1, at: openedAt })
  for (const track of entry.tracks) {
    if (!track.saved) questionOpenedAt.set(track.clip.id, openedAt)
  }
  elements.scoreCorpus.textContent = `${work.corpus} · ${String(work.rank).padStart(2, '0')}`
  elements.scoreTitle.textContent = work.title
  elements.scoreMeasures.textContent = work.measureStart == null
    ? `Score beat ${work.scoreStartBeat}–${work.scoreEndBeat}`
    : `小节 ${work.measureStart}–${work.measureEndExclusive - 1}`
  elements.fullScoreLink.href = `test.html?${new URLSearchParams({ corpus: work.corpus, rank: String(work.rank) })}`
  updateNavigation()
  void api('/api/sessions', sessionPayload()).catch(() => {})
  renderRecordings()
  await renderScore(work)
}

async function renderScore(work) {
  const request = ++scoreRequest
  elements.scoreStage.innerHTML = '<div class="case-score-placeholder">正在排版乐谱…</div>'
  try {
    const response = await fetch(work.scorePath)
    if (!response.ok) throw new Error('无法读取乐谱文件。')
    const kern = await response.text()
    if (!toolkit) toolkit = new VerovioToolkit(await createVerovioModule())
    if (request !== scoreRequest) return
    const pageWidth = Math.max(900, Math.floor(elements.scoreStage.clientWidth / .48))
    toolkit.setOptions({
      breaks: 'auto', pageWidth, pageHeight: 60000, scale: 42, adjustPageHeight: true,
      justifyVertically: false, header: 'none', footer: 'none', spacingStaff: 12,
      spacingBraceGroup: 12, spacingSystem: 8, pageMarginTop: 100, pageMarginBottom: 100,
    })
    if (!toolkit.loadData(kern)) throw new Error('Verovio 无法排版这份乐谱。')
    const timemap = toolkit.renderToTimemap({ includeMeasures: true })
    const pages = toolkit.getPageCount()
    const wrapper = document.createElement('div')
    wrapper.className = 'case-score-pages'
    elements.scoreStage.replaceChildren(wrapper)
    for (let page = 1; page <= pages; page++) {
      if (request !== scoreRequest) return
      const holder = document.createElement('div')
      holder.className = 'score-page-svg'
      holder.innerHTML = toolkit.renderToSVG(page)
      wrapper.append(holder)
    }
    highlightExcerpt(timemap, work)
  } catch (error) {
    if (request === scoreRequest) elements.scoreStage.innerHTML = `<div class="case-score-placeholder">${error.message}</div>`
  }
}

function highlightExcerpt(timemap, work) {
  const start = Number(work.scoreStartBeat)
  const end = Number(work.scoreEndBeat)
  for (const event of timemap) {
    if (event.qstamp < start || event.qstamp >= end) continue
    for (const id of event.on ?? []) {
      let notationId = id
      try { notationId = toolkit.getNotatedIdForElement(id) || id } catch {}
      const note = elements.scoreStage.querySelector(`#${CSS.escape(notationId)}`)
      note?.classList.add('active-note')
    }
  }
}

async function finishSession() {
  document.querySelectorAll('.recording-row audio').forEach(audio => audio.pause())
  const now = new Date().toISOString()
  session.completedAt = now
  session.status = session.responses.length === TOTAL_RESPONSES ? 'complete' : 'incomplete'
  session.wallClockSeconds = (Date.parse(now) - Date.parse(session.startedAt)) / 1000
  session.events.push({ type: 'session-ended', at: now })
  persistLocalCopy()
  try {
    await api('/api/sessions', sessionPayload())
  } catch {
    session.events.push({ type: 'session-end-sync-failed', at: new Date().toISOString() })
    persistLocalCopy()
  }
  elements.ratingLayout.hidden = true
  elements.doneView.hidden = false
  const minutes = Math.floor(session.wallClockSeconds / 60)
  const seconds = Math.round(session.wallClockSeconds % 60)
  elements.completionCopy.textContent = `已保存 ${session.responses.length} / ${TOTAL_RESPONSES} 条评分。本次用时 ${minutes} 分 ${seconds} 秒。记录可在结果页查看和下载。`
}

async function startSession() {
  elements.startError.hidden = true
  const now = new Date().toISOString()
  session = {
    id: randomId(), schemaVersion: 1, status: 'in progress', startedAt: now,
    completedAt: null, wallClockSeconds: 0, experience: 'unspecified',
    works: buildWorkStates(), responses: [], events: [{ type: 'session-started', at: now }],
  }
  try {
    await api('/api/sessions', sessionPayload())
  } catch (error) {
    session = null
    elements.startError.textContent = `${error.message} 请检查服务器连接后重试。`
    elements.startError.hidden = false
    return
  }
  persistLocalCopy()
  elements.doneView.hidden = true
  elements.ratingLayout.hidden = false
  await selectWork(session.works[0], 0)
}

elements.finishStudy.addEventListener('click', finishSession)
elements.previousWork.addEventListener('click', () => {
  if (currentWorkIndex > 0) void selectWork(session.works[currentWorkIndex - 1], currentWorkIndex - 1)
})
elements.nextWork.addEventListener('click', () => {
  if (currentWorkIndex < session.works.length - 1) void selectWork(session.works[currentWorkIndex + 1], currentWorkIndex + 1)
})
document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest('audio, button, input, select, textarea')) return
  if (event.key === 'ArrowLeft' && currentWorkIndex > 0) void selectWork(session.works[currentWorkIndex - 1], currentWorkIndex - 1)
  if (event.key === 'ArrowRight' && currentWorkIndex < session.works.length - 1) void selectWork(session.works[currentWorkIndex + 1], currentWorkIndex + 1)
})

document.addEventListener('visibilitychange', () => {
  if (!session || !document.hidden) return
  const at = new Date().toISOString()
  session.events.push({ type: 'page-hidden', sampleId: selectedWork?.work.id ?? null, at })
  session.wallClockSeconds = (Date.parse(at) - Date.parse(session.startedAt)) / 1000
  persistLocalCopy()
  void api('/api/sessions', sessionPayload(), { keepalive: true }).catch(() => {})
})

window.addEventListener('pagehide', () => {
  if (!session || session.status !== 'in progress') return
  const at = new Date().toISOString()
  session.events.push({ type: 'page-hidden', sampleId: selectedWork?.work.id ?? null, at })
  session.wallClockSeconds = (Date.parse(at) - Date.parse(session.startedAt)) / 1000
  persistLocalCopy()
  void api('/api/sessions', sessionPayload(), { keepalive: true }).catch(() => {})
})

void startSession()
