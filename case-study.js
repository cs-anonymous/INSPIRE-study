import { bindLanguage, t } from './language.js'
import { ScoreViewer } from './scoreViewer.js?v=20261217-mobile-score'
import { renderMidiAudio, waitForPiano } from './midiPlayback.js?v=20261218-standard-v2'


const manifest = await fetch('case-study/cases.json?v=20261218-standard-v2', { cache: 'no-store' }).then(response => {
  if (!response.ok) throw new Error(t('Unable to load excerpts.', '无法读取案例音频清单。'))
  return response.json()
})
const examples = await fetch('case-study/listening-examples.json?v=20261217-phrase-excerpts', { cache: 'no-store' }).then(response => {
  if (!response.ok) throw new Error(t('Unable to load practice examples.', '无法读取试听样例清单。'))
  return response.json()
})
const METHODS = manifest.methods
const LABELS = ['Audio A', 'Audio B', 'Audio C', 'Audio D', 'Audio E', 'Audio F']
const elements = Object.fromEntries([
  'studyIntro', 'beginExamples', 'listeningExamples', 'examplesList', 'exampleTitle', 'exampleProgress', 'exampleScoreStage', 'previousExample', 'nextExample', 'beginFormal', 'ratingLayout', 'workProgress', 'previousWork', 'nextWork',
  'scoreCorpus', 'scoreTitle', 'scoreMeasures', 'fullScoreLink', 'scoreStage', 'recordingList', 'exampleMeasures',
  'doneView',
].map(id => [id, document.getElementById(id === 'scoreStage'
  ? 'case-score-stage'
  : id.replace(/[A-Z]/g, value => `-${value.toLowerCase()}`))]))

const scoreViewer = new ScoreViewer(elements.scoreStage, { responsive: true })
const exampleScoreViewer = new ScoreViewer(elements.exampleScoreStage, { responsive: true })
let session
let selectedWork = null
let activeAudio = null
let currentWorkIndex = 0
let exampleIndex = 0
let activeExampleAudio = null

function shuffle(items) {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1))
    ;[result[index], result[other]] = [result[other], result[index]]
  }
  return result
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
        previousTime: 0,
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
    button.setAttribute('aria-label', `${score}${t(' stars',' 星')}`)
    button.setAttribute('aria-checked', String(track[field] === score))
    button.setAttribute('role', 'radio')
    button.classList.toggle('selected', track[field] === score)
    button.classList.toggle('in-range', track[field] !== null && score <= track[field])
    button.addEventListener('mouseenter', () => updateStars(score))
    button.addEventListener('focus', () => updateStars(score))
    button.addEventListener('click', () => {
      track[field] = score
      updateStars()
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
  track.previousTime = audio.currentTime
  if (slider) slider.value = String(audio.currentTime)
  if (timeLabel) timeLabel.textContent = `${formatClock(audio.currentTime)} / ${formatClock(audio.duration || track.clip.duration)}`
}

function updateRatingRow(track) {
  const row = elements.recordingList.querySelector(`[data-track-id="${CSS.escape(track.clip.id)}"]`)
  if (!row) return
  row.querySelector('.audio-subtitle').textContent = track.error
}

function formatClock(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0))
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`
}

function createExampleRating(label, score) {
  const stars = document.createElement('span')
  stars.className = 'star-rating example-stars'
  stars.setAttribute('role', 'img')
  stars.setAttribute('aria-label', `${label} ${score}${t(' out of 5',' 星，共 5 星')}`)
  for (let value = 1; value <= 5; value++) {
    const star = document.createElement('span')
    star.className = `star-button${value <= score ? ' in-range' : ''}`
    star.textContent = '★'
    stars.append(star)
  }
  return stars
}

function scrollToStart() {
  document.querySelector('.study-main').scrollTop = 0
  window.scrollTo(0, 0)
}

function renderListeningExamples() {
  scrollToStart()
  document.querySelectorAll('.example-recording-row audio').forEach(audio => {
    audio.pause()
    if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src)
  })
  activeExampleAudio = null
  exampleScoreViewer.resetPlayback()
  const example = examples.works[exampleIndex]
  const header = document.createElement('div')
  header.className = 'matrix-header'
  for (const label of [t('Clip', '音频'), t('Playback', '播放'), t('Rhythm', '节奏自然度'), t('Expression', '表现力'), t('Notes', '评分原因')]) {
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
    name.textContent = t(sample.label, '音频 ' + sample.label.slice(-1))
    identity.append(name)

    const audio = document.createElement('audio')
    audio.preload = 'none'
    audio.setAttribute('aria-label', `${sample.label}${t(' performance',' 演奏音频')}`)
    let timeline
    let preparing = false
    const play = document.createElement('button')
    play.type = 'button'
    play.className = 'play-method'
    play.textContent = '▶'
    play.setAttribute('aria-label', `${t('Play','播放')} ${sample.label}`)
    const slider = document.createElement('input')
    slider.type = 'range'
    slider.min = '0'
    slider.max = '30'
    slider.step = '.05'
    slider.value = '0'
    slider.className = 'clip-seek method-progress'
    slider.setAttribute('aria-label', `${sample.label}${t(' playback position',' 播放位置')}`)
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
              fetch(sample.midiPath),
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
            play.setAttribute('aria-label', `${t('Play','播放')} ${sample.label}`)
          }
        }
      } else {
        audio.pause()
      }
    })
    audio.addEventListener('play', () => {
      play.textContent = 'Ⅱ'
      play.classList.add('is-playing')
      play.setAttribute('aria-label', `${t('Pause','暂停')} ${sample.label}`)
      document.querySelectorAll('.example-recording-row audio').forEach(other => {
        if (other !== audio) other.pause()
      })
    })
    audio.addEventListener('pause', () => {
      play.textContent = '▶'
      play.classList.remove('is-playing')
      play.setAttribute('aria-label', `${t('Play','播放')} ${sample.label}`)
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
    rhythm.append(createExampleRating(t('Rhythm', '节奏自然度'), sample.rhythmRating))
    const expression = document.createElement('div')
    expression.className = 'rating-cell example-rating-cell'
    expression.append(createExampleRating(t('Expression', '表现力'), sample.expressionRating))
    const reason = document.createElement('div')
    reason.className = 'example-reason-cell'
    reason.textContent = t(sample.reasonEn, sample.reason)
    row.append(identity, player, rhythm, expression, reason)
    return row
  })
  elements.examplesList.replaceChildren(header, ...rows)
  elements.exampleTitle.textContent = example.title
  elements.exampleProgress.textContent = `${t('Practice', '试听示例')} ${exampleIndex + 1} / ${examples.works.length}`
  elements.exampleMeasures.textContent = `${t('Measures', '小节')} ${example.measureStart}–${example.measureEnd}`
  elements.previousExample.disabled = exampleIndex === 0
  elements.nextExample.hidden = exampleIndex === examples.works.length - 1
  elements.beginFormal.hidden = exampleIndex !== examples.works.length - 1
  elements.exampleScoreStage.innerHTML = '<div class="case-score-placeholder">'+ t('Preparing score…', '正在排版乐谱…') +'</div>'
  void exampleScoreViewer.render(example.scorePath).catch(error => {
    console.error('无法排版试听示例乐谱。', error)
    const message = document.createElement('div')
    message.className = 'case-score-placeholder'
    message.textContent = t('Score unavailable.', '无法显示乐谱。')
    elements.exampleScoreStage.replaceChildren(message)
  })
}

function renderRecordings() {
  if (!selectedWork) return
  const header = document.createElement('div')
  header.className = 'matrix-header'
  for (const label of [t('Clip', '试听'), t('Playback', '播放'), t('Rhythm', '节奏自然度'), t('Expression', '表现力')]) {
    const heading = document.createElement('span')
    heading.textContent = label
    header.append(heading)
  }
  const rows = selectedWork.tracks.map(track => {
    const work = selectedWork.work
    let timeline
    const row = document.createElement('article')
    row.className = 'recording-row'
    row.dataset.trackId = track.clip.id

    const identity = document.createElement('div')
    identity.className = 'audio-identity'
    const name = document.createElement('span')
    name.className = 'audio-label'
    name.textContent = t(track.label, '音频 ' + track.label.slice(-1))
    const subtitle = document.createElement('span')
    subtitle.className = 'audio-subtitle'
    subtitle.textContent = track.error
    identity.append(name, subtitle)

    const audio = document.createElement('audio')
    audio.preload = 'metadata'
    audio.setAttribute('aria-label', `${track.label}${t(' performance',' 演奏音频')}`)
    const play = document.createElement('button')
    play.type = 'button'
    play.className = 'play-method'
    play.textContent = '▶'
    play.setAttribute('aria-label', `${t('Play','播放')} ${track.label}`)
    const slider = document.createElement('input')
    slider.type = 'range'
    slider.min = '0'
    slider.max = String(track.clip.duration)
    slider.step = '.05'
    slider.value = '0'
    slider.disabled = true
    slider.className = 'clip-seek method-progress'
    slider.setAttribute('aria-label', `${track.label}${t(' playback position',' 播放位置')}`)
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
            track.error = t('Playback failed. Try again.', '播放失败，请重试')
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
      play.setAttribute('aria-label', `${t('Pause','暂停')} ${track.label}`)
      document.querySelectorAll('.recording-row audio').forEach(other => {
        if (other !== audio) other.pause()
      })
      activeAudio = audio
      updateScore()
    })
    audio.addEventListener('pause', () => {
      play.textContent = '▶'
      play.classList.remove('is-playing')
      play.setAttribute('aria-label', `${t('Play','播放')} ${track.label}`)
    })
    audio.addEventListener('ended', () => {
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
    audio.addEventListener('seeked', () => {
      track.previousTime = audio.currentTime
      if (activeAudio === audio && audio.isConnected) updateScore()
    })

    const rhythm = document.createElement('div')
    rhythm.className = 'rating-cell'
    rhythm.append(createStarRating(track, 'rhythmRating', t('Rhythm', '节奏自然度')))
    const expression = document.createElement('div')
    expression.className = 'rating-cell'
    expression.append(createStarRating(track, 'expressionRating', t('Expression', '表现力')))

    row.append(identity, player, rhythm, expression)
    return row
  })
  elements.recordingList.replaceChildren(header, ...rows)
}

function complete(entry) {
  return entry.tracks.every(track => track.rhythmRating && track.expressionRating)
}

function updateNavigation() {
  const count = session.works.length
  const progress = (currentWorkIndex + 1) + ' / ' + count
  elements.workProgress.textContent = t('Excerpt ', '第 ') + progress + t('', ' 题')
  elements.previousWork.disabled = currentWorkIndex === 0
  elements.nextWork.textContent = currentWorkIndex === count - 1
    ? t('See my ratings →', '查看我的评分 →') : t('Next →', '下一题 →')
  elements.nextWork.disabled = !complete(selectedWork)
}

function measureLabel(work) {
  return work.measureStart == null
    ? t('Beats ', '拍 ') + work.scoreStartBeat + '–' + work.scoreEndBeat
    : t('Measures ', '小节 ') + work.measureStart + '–' + (work.measureEndExclusive - 1)
}

async function selectWork(entry, index) {
  scrollToStart()
  releaseRecordings()
  activeAudio = null
  currentWorkIndex = index
  selectedWork = entry
  const work = entry.work
  elements.scoreCorpus.textContent = `${work.corpus} · ${String(work.rank).padStart(2, '0')}`
  elements.scoreTitle.textContent = work.title
  elements.scoreMeasures.textContent = measureLabel(work)
  elements.fullScoreLink.href = `index.html?${new URLSearchParams({ corpus: work.corpus, rank: String(work.rank) })}`
  updateNavigation()
  renderRecordings()
  elements.scoreStage.innerHTML = '<div class="case-score-placeholder">'+ t('Preparing score…', '正在排版乐谱…') +'</div>'
  try {
    await scoreViewer.render(work.excerptScorePath)
  } catch (error) {
    if (selectedWork !== entry) return
    const message = document.createElement('div')
    message.className = 'case-score-placeholder'
    message.textContent = t('Score unavailable.', '无法显示乐谱。')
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
  const header = table.createTHead().insertRow()
  const columns = [t('Performance', '演奏版本'), t('Rhythm', '节奏自然度'), t('Expression', '表现力')]
  if (detailed) columns.unshift(t('Clip', '音频'))
  for (const title of columns) {
    const th = document.createElement('th')
    th.scope = 'col'
    th.textContent = title
    header.append(th)
  }
  const body = table.createTBody()
  for (const entry of rows) {
    const row = body.insertRow()
    if (detailed) row.insertCell().textContent = entry.label.slice(-1)
    row.insertCell().textContent = entry.method === 'Human' ? t('Pianist', '钢琴家') : entry.method
    for (const key of ['rhythmRating', 'expressionRating']) {
      const cell = row.insertCell()
      cell.textContent = entry[key].toFixed(detailed ? 0 : 2)
      cell.style.setProperty('--score', (entry[key] * 20) + '%')
    }
  }
  return table
}

function showResults() {
  const root = document.getElementById('personal-results')
  const expanded = [...root.querySelectorAll('details')].map(detail => detail.open)
  const means = METHODS.map(method => {
    const rows = session.works.map(entry => entry.tracks.find(row => row.method === method))
    const mean = field => rows.reduce((sum, item) => sum + item[field], 0) / rows.length
    return { method, rhythmRating: mean('rhythmRating'), expressionRating: mean('expressionRating') }
  })
  root.replaceChildren(ratingTable(means, false))
  session.works.forEach(({ work, tracks }, i) => {
    const detail = document.createElement('details')
    detail.open = expanded[i] ?? false
    const heading = document.createElement('summary')
    heading.textContent = (i + 1) + ' · ' + work.title
    detail.append(heading, ratingTable(tracks, true))
    root.append(detail)
  })
}

function finishSession() {
  if (!session.works.every(complete)) return
  releaseRecordings()
  elements.ratingLayout.hidden = true
  elements.doneView.hidden = false
  showResults()
  scrollToStart()
  elements.doneView.querySelector('h1').focus()
}

async function startSession() {
  elements.examplesList.querySelectorAll('audio').forEach(audio => {
    audio.pause()
    if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src)
  })
  elements.examplesList.replaceChildren()
  activeExampleAudio = null
  session = { works: buildWorkStates() }
  elements.listeningExamples.hidden = true
  elements.studyIntro.hidden = true
  elements.doneView.hidden = true
  elements.ratingLayout.hidden = false
  await selectWork(session.works[0], 0)
}

elements.beginFormal.addEventListener('click', () => { void startSession() })
elements.beginExamples.addEventListener('click', () => {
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
  await selectWork(session.works[currentWorkIndex + 1], currentWorkIndex + 1)
})
document.addEventListener('keydown', event => {
  if (elements.ratingLayout.hidden || event.altKey || event.ctrlKey || event.metaKey || event.target.closest('audio, button, input, select, textarea')) return
  if (event.key === 'ArrowLeft') elements.previousWork.click()
  if (event.key === 'ArrowRight' && currentWorkIndex < session.works.length - 1) elements.nextWork.click()
})

bindLanguage(() => {
  if (!elements.listeningExamples.hidden) renderListeningExamples()
  if (!elements.ratingLayout.hidden) {
    releaseRecordings()
    renderRecordings()
    updateNavigation()
    elements.scoreMeasures.textContent = measureLabel(selectedWork.work)
  }
  if (!elements.doneView.hidden) showResults()
})
