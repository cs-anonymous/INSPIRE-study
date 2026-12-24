import { ScoreViewer } from './scoreViewer.js?v=20261217-mobile-score'
import { renderMidiAudio, waitForPiano } from './midiPlayback.js?v=20261218-standard-v2'


const manifest = await fetch('case-study/cases.json?v=20261218-standard-v2', { cache: 'no-store' }).then(response => {
  if (!response.ok) throw new Error('无法读取案例音频清单。')
  return response.json()
})
const examples = await fetch('case-study/listening-examples.json?v=20261217-phrase-excerpts', { cache: 'no-store' }).then(response => {
  if (!response.ok) throw new Error('无法读取试听样例清单。')
  return response.json()
})
const METHODS = manifest.methods
const LABELS = ['Audio A', 'Audio B', 'Audio C', 'Audio D', 'Audio E', 'Audio F']
const TOTAL_RESPONSES = manifest.works.length * METHODS.length
const TOTAL_QUESTIONS = manifest.works.length
const elements = Object.fromEntries([
  'startError', 'studyIntro', 'pianoExperience', 'introError', 'beginExamples', 'listeningExamples', 'examplesList', 'exampleTitle', 'exampleProgress', 'exampleScoreStage', 'previousExample', 'nextExample', 'beginFormal', 'ratingLayout', 'workProgress', 'questionError', 'previousWork', 'nextWork',
  'scoreCorpus', 'scoreTitle', 'scoreMeasures', 'fullScoreLink', 'scoreStage', 'recordingList', 'exampleMeasures',
  'doneView', 'completionCopy',
].map(id => [id, document.getElementById(id === 'scoreStage'
  ? 'case-score-stage'
  : id.replace(/[A-Z]/g, value => `-${value.toLowerCase()}`))]))

const scoreViewer = new ScoreViewer(elements.scoreStage, { responsive: true })
const exampleScoreViewer = new ScoreViewer(elements.exampleScoreStage, { responsive: true })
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
  const updateStars = (previewScore = track[field]) => {
    group.querySelectorAll('.star-button').forEach((star, index) => {
      star.classList.toggle('selected', track[field] === index + 1)
      star.classList.toggle('in-range', previewScore !== null && index + 1 <= previewScore)
      star.setAttribute('aria-checked', String(track[field] === index + 1))
    })
  }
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
    button.addEventListener('mouseenter', () => updateStars(score))
    button.addEventListener('focus', () => updateStars(score))
    button.addEventListener('click', () => {
      track[field] = score
      updateStars()
      persistLocalCopy()
      updateNavigation()
    })
    group.append(button)
  }
  group.addEventListener('mouseleave', () => updateStars())
  group.addEventListener('focusout', event => {
    if (!group.contains(event.relatedTarget)) updateStars()
  })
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
  document.querySelectorAll('.example-recording-row audio').forEach(audio => {
    audio.pause()
    if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src)
  })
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
    audio.preload = 'none'
    audio.setAttribute('aria-label', `${sample.label} 演奏音频`)
    let timeline
    let preparing = false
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
        try { await waitForPiano() } catch { return }
        if (!audio.isConnected) return
        document.querySelectorAll('.example-recording-row audio').forEach(other => {
          if (other !== audio) other.pause()
        })
        if (activeExampleAudio !== audio) {
          activeExampleAudio = audio
          exampleScoreViewer.resetPlayback()
        }
        if (preparing) return
        preparing = true
        play.disabled = true
        play.textContent = '…'
        try {
          if (!audio.src) {
            const [audioBlob, midiResponse] = await Promise.all([
              renderMidiAudio(sample.midiPath),
              fetch(`/${sample.midiPath}`),
            ])
            if (!midiResponse.ok) throw new Error('无法读取试听 MIDI。')
            const midi = await midiResponse.arrayBuffer()
            timeline = await exampleScoreViewer.timelineFromMidi(midi)
            if (!audio.isConnected || activeExampleAudio !== audio) return
            audio.src = URL.createObjectURL(audioBlob)
            audio.load()
          }
          await audio.play()
        } catch (error) {
          console.error('试听播放失败。', error)
        } finally {
          preparing = false
          play.disabled = false
          if (audio.paused) {
            play.textContent = '▶'
            play.classList.remove('is-playing')
            play.setAttribute('aria-label', `播放 ${sample.label}`)
          }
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
    const updateScore = () => {
      if (activeExampleAudio === audio && audio.isConnected && timeline && !audio.seeking) {
        exampleScoreViewer.highlight(timeline, audio.currentTime)
      }
    }
    const followPlayback = () => {
      updateScore()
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
      updateScore()
    })
    audio.addEventListener('seeked', () => {
      updateScore()
    })
    audio.addEventListener('ended', () => {
      activeExampleAudio = null
      exampleScoreViewer.resetPlayback()
    })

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
  elements.exampleProgress.textContent = `试听示例 ${exampleIndex + 1} / ${examples.works.length}`
  elements.exampleMeasures.textContent = `第 ${example.measureStart}–${example.measureEnd} 小节`
  elements.previousExample.disabled = exampleIndex === 0
  elements.nextExample.hidden = exampleIndex === examples.works.length - 1
  elements.beginFormal.hidden = exampleIndex !== examples.works.length - 1
  elements.exampleScoreStage.innerHTML = '<div class="case-score-placeholder">正在排版乐谱…</div>'
  void exampleScoreViewer.render(example.scorePath).catch(error => {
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
  const rows = selectedWork.tracks.map(track => {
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
    subtitle.textContent = track.saving ? '正在保存' : track.error || (track.saved ? '已保存' : '')
    identity.append(name, subtitle)

    const audio = document.createElement('audio')
    audio.preload = 'metadata'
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
    slider.disabled = true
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
        try { await waitForPiano() } catch { return }
        if (!audio.isConnected) return
        document.querySelectorAll('.recording-row audio').forEach(other => {
          if (other !== audio) other.pause()
        })
        activeAudio = audio
        play.disabled = true
        if (!audio.src) play.textContent = '…'
        try {
          if (!audio.src) {
            const [blob, alignment] = await Promise.all([
              renderMidiAudio(track.clip.midi, { cache: false }),
              loadAlignment(work, track),
            ])
            if (activeAudio !== audio || !audio.isConnected) return
            timeline = await scoreViewer.timeline(alignment)
            if (activeAudio !== audio || !audio.isConnected) return
            audio.src = URL.createObjectURL(blob)
            audio.currentTime = track.previousTime
            slider.disabled = false
          }
          scoreViewer.resetPlayback()
          track.error = ''
          updateRatingRow(track)
          await audio.play()
        } catch (error) {
          if (audio.isConnected) {
            track.error = '播放失败，请重试'
            updateRatingRow(track)
          }
          console.error('演奏播放失败。', error)
        } finally {
          play.disabled = false
          if (audio.paused) play.textContent = '▶'
        }
      } else {
        audio.pause()
      }
    })

    slider.value = String(track.previousTime)
    audio.addEventListener('play', () => {
      if (!audio.isConnected) return
      play.textContent = 'Ⅱ'
      play.classList.add('is-playing')
      play.setAttribute('aria-label', `暂停 ${track.label}`)
      document.querySelectorAll('.recording-row audio').forEach(other => {
        if (other !== audio) other.pause()
      })
      activeAudio = audio
      track.playCount++
      session.events.push({ type: 'audio-played', sampleId: work.id, audioLabel: track.label, at: new Date().toISOString() })
      updateScore()
    })
    audio.addEventListener('pause', () => {
      play.textContent = '▶'
      play.classList.remove('is-playing')
      play.setAttribute('aria-label', `播放 ${track.label}`)
      if (!audio.ended) session.events.push({ type: 'audio-paused', sampleId: work.id, audioLabel: track.label, at: new Date().toISOString() })
    })
    audio.addEventListener('ended', () => {
      track.playbackFinished = true
      if (activeAudio === audio) {
        activeAudio = null
        scoreViewer.resetPlayback()
      }
    })
    const updateScore = () => {
      if (audio === activeAudio && audio.isConnected && timeline && !audio.seeking) {
        scoreViewer.highlight(timeline, audio.currentTime)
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
      if (activeAudio === audio && audio.isConnected) updateScore()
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
    elements.questionError.textContent = '请完成本题六段音频的节奏自然度和表现力评分。'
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
  updateNavigation()
  updateRatingRows()
  try {
    await api('/api/responses', { participantId: session.id, responses, session: sessionPayload() })
    selectedWork.tracks.forEach(track => { track.saved = true })
    session.responses = session.responses.filter(item => item.sampleId !== selectedWork.work.id)
    session.responses.push(...responses)
    session.events.push({ type: 'question-submitted', sampleId: selectedWork.work.id, questionNumber: currentWorkIndex + 1, at: submittedAt })
    session.wallClockSeconds = (Date.parse(submittedAt) - Date.parse(session.startedAt)) / 1000
    persistLocalCopy()
    return true
  } catch (error) {
    elements.questionError.textContent = `本题提交失败：${error.message}。请重试。`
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
  const busy = session.status !== 'in progress' || selectedWork.tracks.some(track => track.saving)
  const questionComplete = selectedWork.tracks.every(track => track.rhythmRating !== null && track.expressionRating !== null)
  const isLastQuestion = currentWorkIndex === session.works.length - 1
  elements.previousWork.disabled = busy || currentWorkIndex === 0
  elements.nextWork.textContent = isLastQuestion ? '提交' : '下一题 →'
  elements.nextWork.disabled = busy || !questionComplete
}

async function selectWork(entry, index) {
  releaseRecordings()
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
    await scoreViewer.render(work.excerptScorePath)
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
  const response = await fetch(work.excerptAlignmentPath)
  if (!response.ok) throw new Error(`无法读取 ${track.label} 的谱面对齐数据。`)
  const data = await response.json()
  return data[track.method]
}

function releaseRecordings() {
  elements.recordingList.querySelectorAll('audio').forEach(audio => {
    audio.pause()
    if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src)
  })
  activeAudio = null
}

function ratingTable(rows, detailed) {
  const table = document.createElement('table')
  table.setAttribute('aria-label', detailed ? '逐曲评分与演奏来源' : '六首曲目的个人平均评分')
  const header = table.createTHead().insertRow()
  const columns = ['演奏版本', '节奏自然度', '表现力']
  if (detailed) columns.unshift('音频')
  for (const title of columns) {
    const th = document.createElement('th')
    th.scope = 'col'
    th.textContent = title
    header.append(th)
  }
  const body = table.createTBody()
  for (const entry of rows) {
    const row = body.insertRow()
    if (detailed) row.insertCell().textContent = entry.audioLabel.slice(-1)
    row.insertCell().textContent = entry.method === 'Human' ? '钢琴家（Human）' : entry.method
    for (const key of ['rhythmRating', 'expressionRating']) {
      const cell = row.insertCell()
      cell.textContent = entry[key].toFixed(detailed ? 0 : 2)
      cell.style.setProperty('--score', (entry[key] * 20) + '%')
    }
  }
  return table
}

function showPersonalResults() {
  const root = document.getElementById('personal-results')
  const means = METHODS.map(method => {
    const rows = session.responses.filter(row => row.method === method)
    const mean = field => rows.reduce((sum, row) => sum + row[field], 0) / rows.length
    return { method, rhythmRating: mean('rhythmRating'), expressionRating: mean('expressionRating') }
  })
  root.replaceChildren(ratingTable(means, false))
  session.works.forEach(({ work }, index) => {
    const detail = document.createElement('details')
    const heading = document.createElement('summary')
    heading.textContent = (index + 1) + ' · ' + work.title
    const rows = session.responses.filter(row => row.sampleId === work.id)
    detail.append(heading, ratingTable(rows, true))
    root.append(detail)
  })
}

async function finishSession() {
  if (!await saveQuestion()) return
  releaseRecordings()
  const now = new Date().toISOString()
  session.completedAt = now
  session.status = session.responses.length === TOTAL_RESPONSES ? 'complete' : 'incomplete'
  updateNavigation()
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
  if (session.status === 'complete') showPersonalResults()
  elements.doneView.querySelector('h1').focus()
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
elements.previousWork.addEventListener('click', () => {
  if (currentWorkIndex > 0) void selectWork(session.works[currentWorkIndex - 1], currentWorkIndex - 1)
})
elements.nextWork.addEventListener('click', async () => {
  if (currentWorkIndex >= session.works.length - 1) {
    await finishSession()
    return
  }
  if (!await saveQuestion()) return
  await selectWork(session.works[currentWorkIndex + 1], currentWorkIndex + 1)
})
document.addEventListener('keydown', event => {
  if (elements.ratingLayout.hidden || event.altKey || event.ctrlKey || event.metaKey || event.target.closest('audio, button, input, select, textarea')) return
  if (event.key === 'ArrowLeft') elements.previousWork.click()
  if (event.key === 'ArrowRight' && currentWorkIndex < session.works.length - 1) elements.nextWork.click()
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

