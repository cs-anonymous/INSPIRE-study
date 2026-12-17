import createVerovioModule from './vendor/verovio/verovio-module-hum.mjs'
import { VerovioToolkit } from './vendor/verovio/verovio.mjs'
import { performanceTimeline } from './performanceTimeline.js'
import { alignMidiNotesToScore } from './scoreNoteAlignment.js?v=20261217-midi-score-sync-4'
import { parseMidi } from './midiPlayback.js?v=20261217-midi-score-sync-4'

export class ScoreViewer {
  constructor(stage, { responsive = false } = {}) {
    this.stage = stage
    this.revision = 0
    this.cursor = null
    this.resetPlayback()
    if (responsive) {
      this.resizeObserver = new ResizeObserver(() => {
        const width = this.pageWidth()
        const spacing = this.spacingOptions()
        if (!this.layoutToolkit || !width || (width === this.layoutWidth && spacing.scale === this.layoutScale)) return
        this.layoutWidth = width
        this.layoutScale = spacing.scale
        this.layoutToolkit.setOptions({ pageWidth: width, ...spacing })
        this.layoutToolkit.redoLayout()
        this.drawScore(this.layoutToolkit, this.lastNote?.element.id)
      })
      this.resizeObserver.observe(stage)
    }
  }

  cancel() {
    this.revision++
    this.layoutToolkit = null
    this.resetPlayback()
  }

  pageWidth() {
    if (!this.stage.clientWidth) return 0
    const style = getComputedStyle(this.stage)
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
    const { scale } = this.spacingOptions()
    return Math.max(700, Math.floor((this.stage.clientWidth - padding - 12) * 100 / scale))
  }

  spacingOptions() {
    const compact = this.resizeObserver && this.stage.clientWidth < 620
    return compact
      ? { scale: 32, spacingStaff: 7, spacingBraceGroup: 7, spacingSystem: 4 }
      : { scale: 42, spacingStaff: 12, spacingBraceGroup: 12, spacingSystem: 8 }
  }

  async render(scorePath, startBeat = 0, endBeat = Infinity) {
    this.cancel()
    const revision = this.revision
    this.ready = this.renderScore(scorePath, startBeat, endBeat, revision)
    return this.ready
  }

  async renderScore(scorePath, startBeat, endBeat, revision) {
    this.toolkit ??= createVerovioModule().then(module => new VerovioToolkit(module))
    const [response, toolkit] = await Promise.all([fetch(scorePath), this.toolkit])
    if (!response.ok) throw new Error('Could not load the score.')
    const kern = await response.text()
    if (revision !== this.revision) return

    const pageWidth = this.pageWidth() || 700
    const spacing = this.spacingOptions()
    const verticalMargin = this.resizeObserver ? 30 : 100
    toolkit.setOptions({
      breaks: 'auto', pageWidth, pageHeight: 60000, ...spacing, adjustPageHeight: true,
      justifyVertically: false, header: 'none', footer: 'none',
      pageMarginTop: verticalMargin, pageMarginBottom: verticalMargin,
    })
    if (!toolkit.loadData(kern)) throw new Error('Verovio could not engrave this Kern score.')
    this.timemap = toolkit.renderToTimemap({ includeMeasures: true })
    this.notes = []
    for (const event of this.timemap) {
      for (const id of event.on ?? []) {
        const { pitch } = toolkit.getMIDIValuesForElement(id) ?? {}
        if (!Number.isFinite(pitch) || !Number.isFinite(event.qstamp) || !Number.isFinite(event.tstamp)) continue
        const notationId = toolkit.getNotatedIdForElement(id) || id
        this.notes.push([event.qstamp, pitch, event.tstamp, notationId])
      }
    }

    this.excerptStartBeat = startBeat
    this.excerptEndBeat = endBeat
    if (Number.isFinite(endBeat)) this.layoutExcerpt(toolkit, startBeat, endBeat)
    this.layoutToolkit = toolkit
    this.layoutWidth = pageWidth
    this.layoutScale = spacing.scale
    return this.drawScore(toolkit)
  }

  drawScore(toolkit, currentId) {
    const wrapper = document.createElement('div')
    wrapper.className = 'score-pages'
    const pages = toolkit.getPageCount()
    for (let page = 1; page <= pages; page++) {
      const holder = document.createElement('div')
      holder.className = 'score-page-svg'
      holder.dataset.page = String(page)
      holder.innerHTML = toolkit.renderToSVG(page)
      wrapper.append(holder)
    }
    this.stage.replaceChildren(wrapper)
    this.systems = [...wrapper.querySelectorAll('.system')]
    this.notesById = new Map()
    for (const [, , milliseconds, id] of this.notes) {
      if (this.notesById.has(id)) continue
      const element = wrapper.querySelector(`#${CSS.escape(id)}`)
      const system = this.systems.indexOf(element?.closest('.system'))
      if (system >= 0) this.notesById.set(id, { element, system, milliseconds })
    }
    wrapper.querySelector('.measure')?.classList.add('active-measure')
    this.followedSystem = -1
    this.lastNote = this.notesById.get(currentId) ?? null
    const start = this.notes.find(([beat, , , id]) => beat >= this.excerptStartBeat && this.notesById.has(id))
    this.setCurrentNote(this.lastNote?.element.id ?? start?.[3])
    return pages
  }

  layoutExcerpt(toolkit, startBeat, endBeat) {
    const measures = this.timemap.flatMap(event => event.measureOn && Number.isFinite(event.qstamp)
      ? [[toolkit.getNotatedIdForElement(event.measureOn) || event.measureOn, event.qstamp]]
      : [])
    if (!measures.length) return
    const first = Math.max(0, measures.findLastIndex(([, beat]) => beat <= startBeat))
    const last = Math.max(first, measures.findLastIndex(([, beat]) => beat < endBeat))
    const excerptIds = new Set(measures.slice(first, last + 1).map(([id]) => id))
    const score = new DOMParser().parseFromString(toolkit.getMEI(), 'application/xml')
    const notated = [...score.getElementsByTagName('measure')]
    const inExcerpt = measure => excerptIds.has(measure.getAttribute('xml:id'))
    const firstMeasure = notated.findIndex(inExcerpt)
    if (firstMeasure < 0) return
    const lastMeasure = notated.findLastIndex(inExcerpt)
    // Keep the full playback timemap and engrave the excerpt with two context measures.
    const measureRange = `${Math.max(1, firstMeasure - 1)}-${Math.min(notated.length, lastMeasure + 3)}`
    if (toolkit.select({ measureRange })) toolkit.redoLayout()
  }

  async timeline(alignment) {
    const revision = this.revision
    await this.ready
    if (revision !== this.revision || !this.notes?.length) return
    return performanceTimeline(alignment, this.timemap, this.notes)
  }

  async timelineFromMidi(buffer) {
    const revision = this.revision
    await this.ready
    if (revision !== this.revision || !this.notes?.length) return

    const performance = parseMidi(buffer)
    const scoreNotes = this.notes
      .filter(([, , , id]) => this.notesById.has(id))
      .map(([beat, pitch, , id]) => [beat, pitch, id])
    const matches = alignMidiNotesToScore(scoreNotes, performance.notes)
    const matchedNotes = new Map()
    const midiNoteIds = new Map()
    for (const [scoreIndex, midiIndex] of matches) {
      const [, , id] = scoreNotes[scoreIndex]
      const midiNote = performance.notes[midiIndex]
      matchedNotes.set(midiIndex, { midiNote, id })
      midiNoteIds.set(midiNote, id)
    }
    if (!matchedNotes.size) throw new Error('试听 MIDI 与当前 kern 乐谱没有匹配音符。')

    const anchors = [...matchedNotes.values()]
      .map(({ midiNote, id }) => [midiNote.seconds, this.notesById.get(id).milliseconds])
      .sort((left, right) => left[0] - right[0])
      .filter((point, index, points) => index === 0 || point[0] > points[index - 1][0])
    const lastScoreNote = this.notes.findLast(([beat, , , id]) =>
      beat <= this.excerptEndBeat && this.notesById.has(id)
    )
    const scoreEnd = lastScoreNote && this.notesById.get(lastScoreNote[3]).milliseconds
    if (anchors.length && scoreEnd > anchors.at(-1)[1] && performance.duration > anchors.at(-1)[0]) {
      anchors.push([performance.duration, scoreEnd])
    }
    const scoreMillisecondsAt = seconds => {
      if (seconds <= anchors[0][0]) return anchors[0][1]
      for (let index = 1; index < anchors.length; index++) {
        const [rightSeconds, rightMilliseconds] = anchors[index]
        if (seconds > rightSeconds) continue
        const [leftSeconds, leftMilliseconds] = anchors[index - 1]
        const progress = (seconds - leftSeconds) / (rightSeconds - leftSeconds)
        return leftMilliseconds + progress * (rightMilliseconds - leftMilliseconds)
      }
      return anchors.at(-1)[1]
    }
    const timelineNotes = performance.notes.filter(note => midiNoteIds.has(note))
    return {
      coverage: matchedNotes.size / performance.notes.length,
      atPerformanceTime(seconds) {
        const active = timelineNotes.filter(note => note.seconds <= seconds && note.end > seconds)
        return {
          milliseconds: scoreMillisecondsAt(seconds),
          ids: active.map(note => midiNoteIds.get(note)),
        }
      },
    }
  }

  resetPlayback() {
    this.lastMilliseconds = -Infinity
    this.lastNote = null
    this.followedSystem = -1
    this.stage.querySelectorAll('.active-note').forEach(note => note.classList.remove('active-note'))
    this.cursor?.remove()
    this.cursor = null
  }

  setCurrentNote(id) {
    const note = id ? this.notesById.get(id) : null
    if (!note) return
    this.stage.querySelectorAll('.active-note').forEach(element => element.classList.remove('active-note'))
    note.element.classList.add('active-note')
    this.moveCursor(note)
    this.showSystem(note.system, true)
  }

  moveCursor(note) {
    const system = note.element.closest('.system')
    const layer = system?.parentNode
    const transform = layer?.getScreenCTM?.()
    const bounds = note.element.getBoundingClientRect()
    const systemBounds = system?.getBoundingClientRect()
    if (!system || !layer || !transform?.a || !bounds.width || !systemBounds?.height) return
    if (!this.cursor || this.cursor.parentNode !== layer) {
      this.cursor?.remove()
      this.cursor = document.createElementNS(layer.namespaceURI, 'rect')
      this.cursor.setAttribute('class', 'score-cursor')
      this.cursor.setAttribute('aria-hidden', 'true')
      layer.append(this.cursor)
    }
    const inverse = transform.inverse()
    const x = bounds.left + bounds.width / 2
    const top = new DOMPoint(x, systemBounds.top).matrixTransform(inverse)
    const bottom = new DOMPoint(x, systemBounds.bottom).matrixTransform(inverse)
    const noteWidth = bounds.width / Math.abs(transform.a)
    const width = Math.max(180, Math.min(420, noteWidth * 1.55))
    this.cursor.setAttribute('x', String(top.x - width / 2))
    this.cursor.setAttribute('y', String(top.y - 80))
    this.cursor.setAttribute('width', String(width))
    this.cursor.setAttribute('height', String(bottom.y - top.y + 160))
    this.cursor.setAttribute('rx', String(width * .14))
  }

  highlight(timeline, seconds) {
    const position = timeline.atPerformanceTime(seconds)
    if (position.milliseconds < this.lastMilliseconds) return
    this.lastMilliseconds = position.milliseconds
    const active = (position.ids ?? []).map(id => this.notesById.get(id)).filter(Boolean)
    const current = active.reduce((latest, note) => {
      if (!latest || note.system > latest.system) return note
      return note.system === latest.system && note.milliseconds > latest.milliseconds ? note : latest
    }, null)
    const atPosition = this.notes.findLast(([, , time, id]) => time <= position.milliseconds && this.notesById.has(id))
    const target = current ?? this.notesById.get(atPosition?.[3])
    if (target && target.system >= this.followedSystem) {
      // A sustaining note can outlast the next attack. Only follow forward.
      if (!this.lastNote || target.milliseconds >= this.lastNote.milliseconds) {
        this.lastNote = target
        this.showSystem(target.system)
      }
    }
    if (this.lastNote) this.moveCursor(this.lastNote)
    const highlighted = new Set(active.filter(note =>
      note.system === this.lastNote?.system && note.milliseconds === this.lastNote.milliseconds
    ).map(note => note.element))
    if (!position.ids && this.lastNote) highlighted.add(this.lastNote.element)
    this.stage.querySelectorAll('.active-note').forEach(note => {
      if (!highlighted.has(note)) note.classList.remove('active-note')
    })
    highlighted.forEach(note => note.classList.add('active-note'))
  }

  showSystem(index, immediate = false) {
    const system = this.systems[index]
    if (!system) return
    if (this.followedSystem !== index) {
      const bounds = system.getBoundingClientRect()
      const stage = this.stage.getBoundingClientRect()
      const top = this.stage.scrollTop + bounds.top - stage.top + (bounds.height - this.stage.clientHeight) / 2
      this.stage.scrollTo({ top: Math.max(0, top), behavior: immediate ? 'instant' : 'smooth' })
    }
    this.followedSystem = index
  }
}
