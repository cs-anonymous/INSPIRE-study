import { ScoreViewer } from './scoreViewer.js'


const manifest = await fetch('case-study/cases.json').then(response => {
  if (!response.ok) throw new Error('无法读取案例音频清单。')
  return response.json()
})
const examples = await fetch('case-study/listening-examples.json').then(response => {
  if (!response.ok) throw new Error('无法读取试听样例清单。')
  return response.json()
})
const METHODS = manifest.methods
const LABELS = ['Audio A', 'Audio B', 'Audio C', 'Audio D', 'Audio E', 'Audio F']
const TOTAL_RESPONSES = manifest.works.length * METHODS.length
const TOTAL_QUESTIONS = manifest.works.length
const elements = Object.fromEntries([
  'startError', 'studyIntro', 'pianoExperience', 'introError', 'beginExamples', 'listeningExamples', 'examplesList', 'exampleTitle', 'exampleProgress', 'exampleScoreStage', 'previousExample', 'nextExample', 'beginFormal', 'ratingLayout', 'workProgress', 'questionError', 'finishStudy', 'previousWork', 'nextWork',
  'scoreCorpus', 'scoreTitle', 'scoreMeasures', 'fullScoreLink', 'scoreStage', 'recordingList',
  'doneView', 'completionCopy',
].map(id => [id, document.getElementById(id === 'scoreStage'
  ? 'case-score-stage'
  : id.replace(/[A-Z]/g, value => `-${value.toLowerCase()}`))]))

const scoreViewer = new ScoreViewer(elements.scoreStage)
const exampleScoreViewer = new ScoreViewer(elements.exampleScoreStage)
let session
let selectedWork = null
let activeAudio = null
let questionOpenedAt = new Map()
let currentWorkIndex = 0
let exampleIndex = 0
let exampleExperience = ''
let activeExampleAudio = null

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
    totalQuestions: TOTAL_QUESTIONS,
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
        alignment: null,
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
    button.disabled = track.saving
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
      persistLocalCopy()
      updateNavigation()
    })
    group.append(button)
  }
  return group
}

function updateTrackProgress(track, audio, slider, timeLabel) {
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
}

function updateRatingRow(track) {
  const row = elements.recordingList.querySelector(`[data-track-id="${CSS.escape(track.clip.id)}"]`)
  if (!row) return
  row.classList.toggle('is-saved', track.saved)
  row.querySelector('.audio-subtitle').textContent = track.saving ? '正在保存' : track.error || (track.saved ? '已保存' : '')
  row.querySelectorAll('.star-button').forEach(button => { button.disabled = track.saving })
}

function formatClock(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0))
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

function createExampleRating(label, score) {
  const stars = document.createElement('span')
  stars.className = 'star-rating example-stars'
  stars.setAttribute('role', 'img')
  stars.setAttribute('aria-label', `${label} ${score} 星，共 5 星`)
  for (let value = 1; value <= 5; value++) {
    const star = document.createElement('span')
    star.className = `star-button${value <= score ? ' in-range' : ''}`
    star.textContent = '★'
    stars.append(star)
  }
  return stars
}

function renderListeningExamples() {
  document.querySelectorAll('.example-recording-row audio').forEach(audio => audio.pause())
  activeExampleAudio = null
  exampleScoreViewer.resetPlayback()
  const example = examples.works[exampleIndex]
  const header = document.createElement('div')
  header.className = 'matrix-header'
  for (const label of ['音频', '播放', '节奏自然度', '表现力', '评分原因']) {
    const heading = document.createElement('span')
    heading.textContent = label
    header.append(heading)
  }
  const rows = example.audio.map(sample => {
    const row = document.createElement('article')
    row.className = 'recording-row example-recording-row'
    const identity = document.createElement('div')
    identity.className = 'audio-identity'
    const name = document.createElement('span')
    name.className = 'audio-label'
    name.textContent = sample.label
    identity.append(name)

    const audio = document.createElement('audio')
    audio.preload = 'metadata'
    audio.src = `/${sample.path}`
    audio.setAttribute('aria-label', `${sample.label} 演奏音频`)
    const play = document.createElement('button')
    play.type = 'button'
    play.className = 'play-method'
    play.textContent = '▶'
    play.setAttribute('aria-label', `播放 ${sample.label}`)
    const slider = document.createElement('input')
    slider.type = 'range'
    slider.min = '0'
    slider.max = '30'
    slider.step = '.05'
    slider.value = '0'
    slider.className = 'clip-seek method-progress'
    slider.setAttribute('aria-label', `${sample.label} 播放位置`)
    const time = document.createElement('span')
    time.className = 'clip-time'
    time.textContent = '0:00 / 0:00'
    const player = document.createElement('div')
    player.className = 'case-audio-control'
    player.append(audio, play, slider, time)
    play.addEventListener('click', async () => {
      if (audio.paused) {
        document.querySelectorAll('.example-recording-row audio').forEach(other => {
          if (other !== audio) other.pause()
        })
        if (activeExampleAudio !== audio) {
          activeExampleAudio = audio
          exampleScoreViewer.resetPlayback()
        }
        try {
          await audio.play()
        } catch (error) {
          console.error('试听播放失败。', error)
        }
      } else {
        audio.pause()
      }
    })
    audio.addEventListener('play', () => {
      play.textContent = 'Ⅱ'
      play.classList.add('is-playing')
      play.setAttribute('aria-label', `暂停 ${sample.label}`)
      document.querySelectorAll('.example-recording-row audio').forEach(other => {
        if (other !== audio) other.pause()
      })
    })
    audio.addEventListener('pause', () => {
      play.textContent = '▶'
      play.classList.remove('is-playing')
      play.setAttribute('aria-label', `播放 ${sample.label}`)
    })
    slider.addEventListener('input', () => { audio.currentTime = Number(slider.value) })
    const followPlayback = () => {
      if (activeExampleAudio === audio) {
        exampleScoreViewer.highlightProgress(audio.currentTime / (audio.duration || 25))
      }
      if (!audio.paused && audio.isConnected) frame = requestAnimationFrame(followPlayback)
    }
    let frame
    audio.addEventListener('playing', () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(followPlayback)
    })
    audio.addEventListener('pause', () => cancelAnimationFrame(frame))
    audio.addEventListener('timeupdate', () => {
      slider.value = String(audio.currentTime)
      slider.max = String(audio.duration || 30)
      time.textContent = `${formatClock(audio.currentTime)} / ${formatClock(audio.duration)}`
      if (activeExampleAudio === audio) {
        exampleScoreViewer.highlightProgress(audio.currentTime / (audio.duration || 25))
      }
    })
    audio.addEventListener('seeking', () => exampleScoreViewer.resetPlayback())
    audio.addEventListener('seeked', () => {
      if (activeExampleAudio === audio) {
        exampleScoreViewer.highlightProgress(audio.currentTime / (audio.duration || 25))
      }
    })
    audio.addEventListener('ended', () => { activeExampleAudio = null })

    const rhythm = document.createElement('div')
    rhythm.className = 'rating-cell example-rating-cell'
    rhythm.append(createExampleRating('节奏自然度', sample.rhythmRating))
    const expression = document.createElement('div')
    expression.className = 'rating-cell example-rating-cell'
    expression.append(createExampleRating('表现力', sample.expressionRating))
    const reason = document.createElement('div')
    reason.className = 'example-reason-cell'
    reason.textContent = sample.reason
    row.append(identity, player, rhythm, expression, reason)
    return row
  })
  elements.examplesList.replaceChildren(header, ...rows)
  elements.exampleTitle.textContent = example.title
  elements.exampleProgress.textContent = `${exampleIndex + 1} / ${examples.works.length}`
  elements.previousExample.disabled = exampleIndex === 0
  elements.nextExample.hidden = exampleIndex === examples.works.length - 1
  elements.beginFormal.hidden = exampleIndex !== examples.works.length - 1
  elements.exampleScoreStage.innerHTML = '<div class="case-score-placeholder">正在排版乐谱…</div>'
  void exampleScoreViewer.render(example.scorePath, example.scoreStartBeat, example.scoreEndBeat).catch(error => {
    console.error('无法排版试听示例乐谱。', error)
    const message = document.createElement('div')
    message.className = 'case-score-placeholder'
    message.textContent = '无法显示乐谱。'
    elements.exampleScoreStage.replaceChildren(message)
  })
}

function renderRecordings() {
  if (!selectedWork) return
  const header = document.createElement('div')
  header.className = 'matrix-header'
  for (const label of ['试听', '播放', '节奏自然度', '表现力']) {
    const heading = document.createElement('span')
    heading.textContent = label
    header.append(heading)
  }
  const rows = selectedWork.tracks.map((track, index) => {
    const work = selectedWork.work
    let timeline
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
  subtitle.textContent = track.saving ? '正在保存' : track.error ? track.error : track.saved ? '已保存' : ''
    identity.append(name, subtitle)

    const audio = document.createElement('audio')
    audio.preload = 'metadata'
    audio.src = `/${track.clip.audio}`
    audio.setAttribute('aria-label', `${track.label} 演奏音频`)
    const play = document.createElement('button')
    play.type = 'button'
    play.className = 'play-method'
    play.textContent = '▶'
    play.setAttribute('aria-label', `播放 ${track.label}`)
    const slider = document.createElement('input')
    slider.type = 'range'
    slider.min = '0'
    slider.max = String(track.clip.duration)
    slider.step = '.05'
    slider.value = '0'
    slider.className = 'clip-seek method-progress'
    slider.setAttribute('aria-label', `${track.label} 播放位置`)
    slider.addEventListener('input', () => { audio.currentTime = Number(slider.value) })
    const timeLabel = document.createElement('span')
    timeLabel.className = 'clip-time'
    timeLabel.textContent = `0:00 / ${formatClock(track.clip.duration)}`
    const player = document.createElement('div')
    player.className = 'case-audio-control'
    player.append(audio, play, slider, timeLabel)

    play.addEventListener('click', async () => {
      if (audio.paused) {
        document.querySelectorAll('.recording-row audio').forEach(other => {
          if (other !== audio) other.pause()
        })
        try {
          await audio.play()
        } catch (error) {
          console.error('演奏播放失败。', error)
        }
      } else {
        audio.pause()
      }
    })

    audio.currentTime = track.previousTime
    slider.value = String(track.previousTime)
    audio.addEventListener('play', async () => {
      if (!audio.isConnected) return
      play.textContent = 'Ⅱ'
      play.classList.add('is-playing')
      play.setAttribute('aria-label', `暂停 ${track.label}`)
      document.querySelectorAll('.recording-row audio').forEach(other => {
        if (other !== audio) other.pause()
      })
      if (activeAudio !== audio || audio.currentTime === 0) scoreViewer.resetPlayback()
      activeAudio = audio
      track.playCount++
      session.events.push({ type: 'audio-played', sampleId: work.id, audioLabel: track.label, at: new Date().toISOString() })
      try {
        if (!timeline) {
          const revision = scoreViewer.revision
          track.alignment ??= loadAlignment(work, track)
          const alignment = await track.alignment
          if (revision !== scoreViewer.revision || activeAudio !== audio || !audio.isConnected) return
          timeline = await scoreViewer.timeline(alignment)
        }
        updateScore()
      } catch (error) {
        track.alignment = null
        if (activeAudio === audio) console.error('无法读取谱面对齐数据。', error)
      }
    })
    audio.addEventListener('pause', () => {
      play.textContent = '▶'
      play.classList.remove('is-playing')
      play.setAttribute('aria-label', `播放 ${track.label}`)
      if (!audio.ended) session.events.push({ type: 'audio-paused', sampleId: work.id, audioLabel: track.label, at: new Date().toISOString() })
    })
    audio.addEventListener('ended', () => { track.playbackFinished = true })
    const updateScore = () => {
      if (audio === activeAudio && audio.isConnected && timeline && !audio.seeking) {
        scoreViewer.highlight(timeline, track.clip.start + audio.currentTime)
      }
    }
    let frame
    const followPlayback = () => {
      updateScore()
      if (!audio.paused && audio.isConnected) frame = requestAnimationFrame(followPlayback)
    }
    audio.addEventListener('playing', () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(followPlayback)
    })
    audio.addEventListener('pause', () => cancelAnimationFrame(frame))
    audio.addEventListener('timeupdate', () => updateTrackProgress(track, audio, slider, timeLabel))
    audio.addEventListener('durationchange', () => updateTrackProgress(track, audio, slider, timeLabel))
    audio.addEventListener('seeking', () => { track.seeking = true })
    audio.addEventListener('seeked', () => {
      track.previousTime = audio.currentTime
      track.seeking = false
      if (activeAudio === audio && audio.isConnected) {
        scoreViewer.resetPlayback()
        updateScore()
      }
    })

    const rhythm = document.createElement('div')
    rhythm.className = 'rating-cell'
    rhythm.append(createStarRating(track, 'rhythmRating', '节奏自然度'))
    const expression = document.createElement('div')
    expression.className = 'rating-cell'
    expression.append(createStarRating(track, 'expressionRating', '表现力'))

    row.append(identity, player, rhythm, expression)
    return row
  })
  elements.recordingList.replaceChildren(header, ...rows)
}

async function saveQuestion() {
  if (!selectedWork.tracks.every(track => track.rhythmRating !== null && track.expressionRating !== null)) {
    elements.questionError.textContent = '请完成本题六段音频的节奏自然度和表现力评分，再进入下一题。'
    elements.questionError.hidden = false
    return false
  }
  elements.questionError.hidden = true
  const openedAt = questionOpenedAt.get(selectedWork.work.id) ?? new Date().toISOString()
  const submittedAt = new Date().toISOString()
  const responses = selectedWork.tracks.map(track => ({
    questionNumber: currentWorkIndex + 1,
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
  }))
  selectedWork.tracks.forEach(track => { track.saving = true; track.error = '' })
  elements.nextWork.disabled = true
  elements.finishStudy.disabled = true
  updateRatingRows()
  try {
    await api('/api/responses', { participantId: session.id, responses, session: sessionPayload() })
    selectedWork.tracks.forEach(track => { track.saved = true })
    session.responses = session.responses.filter(item => item.sampleId !== selectedWork.work.id)
    session.responses.push(...responses)
    session.events.push({ type: 'question-submitted', sampleId: selectedWork.work.id, questionNumber: currentWorkIndex + 1, at: submittedAt })
    session.wallClockSeconds = (Date.parse(submittedAt) - Date.parse(session.startedAt)) / 1000
    persistLocalCopy()
    updateNavigation()
    return true
  } catch (error) {
    elements.questionError.textContent = `本题提交失败：${error.message}。请重试后再进入下一题。`
    elements.questionError.hidden = false
    return false
  } finally {
    selectedWork.tracks.forEach(track => { track.saving = false })
    updateRatingRows()
    updateNavigation()
  }
}

function updateRatingRows() {
  selectedWork?.tracks.forEach(updateRatingRow)
}

function updateNavigation() {
  const completedQuestions = new Set(session.responses.map(response => response.sampleId)).size
  elements.workProgress.textContent = `第 ${currentWorkIndex + 1} / ${session.works.length} 题 · 已提交 ${completedQuestions} / ${session.works.length} 题`
  elements.previousWork.disabled = currentWorkIndex === 0
  const questionComplete = selectedWork?.tracks.every(track => track.rhythmRating !== null && track.expressionRating !== null)
  elements.nextWork.disabled = currentWorkIndex >= session.works.length - 1 || !questionComplete
  elements.finishStudy.disabled = !questionComplete
}

async function selectWork(entry, index) {
  document.querySelectorAll('.recording-row audio').forEach(audio => audio.pause())
  activeAudio = null
  currentWorkIndex = index
  selectedWork = entry
  const work = entry.work
  const openedAt = new Date().toISOString()
  session.events.push({ type: 'sample-opened', sampleId: work.id, position: index + 1, at: openedAt })
  questionOpenedAt.set(work.id, openedAt)
  elements.scoreCorpus.textContent = `${work.corpus} · ${String(work.rank).padStart(2, '0')}`
  elements.scoreTitle.textContent = work.title
  elements.scoreMeasures.textContent = work.measureStart == null
    ? `Score beat ${work.scoreStartBeat}–${work.scoreEndBeat}`
    : `小节 ${work.measureStart}–${work.measureEndExclusive - 1}`
  elements.fullScoreLink.href = `test.html?${new URLSearchParams({ corpus: work.corpus, rank: String(work.rank) })}`
  updateNavigation()
  renderRecordings()
  elements.scoreStage.innerHTML = '<div class="case-score-placeholder">正在排版乐谱…</div>'
  try {
    await scoreViewer.render(work.scorePath, work.scoreStartBeat, work.scoreEndBeat)
  } catch (error) {
    if (selectedWork !== entry) return
    const message = document.createElement('div')
    message.className = 'case-score-placeholder'
    message.textContent = '无法显示乐谱。'
    elements.scoreStage.replaceChildren(message)
    console.error(error)
  }
}

async function loadAlignment(work, track) {
  const path = `${work.corpus}/${String(work.rank).padStart(2, '0')}/${track.method}.alignment.json`
  const response = await fetch(path)
  if (!response.ok) throw new Error(`无法读取 ${track.label} 的谱面对齐数据。`)
  return response.json()
}

async function finishSession() {
  if (!await saveQuestion()) return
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
  const completedQuestions = new Set(session.responses.map(response => response.sampleId)).size
  elements.completionCopy.textContent = `已提交 ${completedQuestions} / ${session.works.length} 题（共 ${session.responses.length} 条音频评分）。本次用时 ${minutes} 分 ${seconds} 秒。`
}

async function startSession() {
  elements.startError.hidden = true
  document.querySelectorAll('.example-recording-row audio').forEach(audio => audio.pause())
  activeExampleAudio = null
  const now = new Date().toISOString()
  session = {
    id: randomId(), schemaVersion: 1, status: 'in progress', startedAt: now,
    completedAt: null, wallClockSeconds: 0, experience: exampleExperience,
    works: buildWorkStates(), responses: [], events: [{ type: 'session-started', at: now }],
  }
  persistLocalCopy()
  elements.listeningExamples.hidden = true
  elements.studyIntro.hidden = true
  elements.doneView.hidden = true
  elements.ratingLayout.hidden = false
  await selectWork(session.works[0], 0)
}

elements.beginFormal.addEventListener('click', () => { void startSession() })
elements.beginExamples.addEventListener('click', () => {
  exampleExperience = elements.pianoExperience.value
  elements.introError.hidden = Boolean(exampleExperience)
  if (!exampleExperience) return
  elements.studyIntro.hidden = true
  elements.listeningExamples.hidden = false
  exampleIndex = 0
  renderListeningExamples()
})
elements.previousExample.addEventListener('click', () => {
  if (exampleIndex > 0) {
    exampleIndex--
    renderListeningExamples()
  }
})
elements.nextExample.addEventListener('click', () => {
  if (exampleIndex < examples.works.length - 1) {
    exampleIndex++
    renderListeningExamples()
  }
})
elements.finishStudy.addEventListener('click', finishSession)
elements.previousWork.addEventListener('click', () => {
  if (currentWorkIndex > 0) void selectWork(session.works[currentWorkIndex - 1], currentWorkIndex - 1)
})
elements.nextWork.addEventListener('click', async () => {
  if (currentWorkIndex >= session.works.length - 1 || !await saveQuestion()) return
  await selectWork(session.works[currentWorkIndex + 1], currentWorkIndex + 1)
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

