import createVerovioModule from './vendor/verovio/verovio-module-hum.mjs'
import { VerovioToolkit } from './vendor/verovio/verovio.mjs'
import { performanceTimeline } from './performanceTimeline.js'

export class ScoreViewer {
  constructor(stage) {
    this.stage = stage
    this.revision = 0
    this.cursor = null
    this.resetPlayback()
  }

  cancel() {
    this.revision++
    this.resetPlayback()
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

    const pageWidth = Math.max(700, Math.floor(this.stage.clientWidth / .42))
    toolkit.setOptions({
      breaks: 'auto', pageWidth, pageHeight: 60000, scale: 42, adjustPageHeight: true,
      justifyVertically: false, header: 'none', footer: 'none', spacingStaff: 12,
      spacingBraceGroup: 12, spacingSystem: 8, pageMarginTop: 100, pageMarginBottom: 100,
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
    if (Number.isFinite(endBeat)) this.filterExcerpt(wrapper, startBeat, endBeat)
    this.excerptStartBeat = startBeat
    this.excerptEndBeat = endBeat
    this.systems = [...wrapper.querySelectorAll('.system')]
    this.notesById = new Map()
    for (const [, , milliseconds, id] of this.notes) {
      if (this.notesById.has(id)) continue
      const element = wrapper.querySelector(`#${CSS.escape(id)}`)
      const system = this.systems.indexOf(element?.closest('.system'))
      if (system >= 0) this.notesById.set(id, { element, system, milliseconds })
    }
    wrapper.querySelector('.measure')?.classList.add('active-measure')
    const start = this.notes.find(([beat, , , id]) => beat >= startBeat && this.notesById.has(id))
    this.setCurrentNote(start?.[3])
    return pages
  }

  filterExcerpt(wrapper, startBeat, endBeat) {
    const measures = this.timemap.flatMap(event => event.measureOn && Number.isFinite(event.qstamp)
      ? [[event.measureOn, event.qstamp]]
      : [])
    if (!measures.length) return
    const first = Math.max(0, measures.findLastIndex(([, beat]) => beat <= startBeat) - 2)
    const lastAtEnd = measures.findIndex(([, beat]) => beat > endBeat)
    const last = Math.min(measures.length - 1, (lastAtEnd < 0 ? measures.length - 1 : lastAtEnd) + 1)
    const visibleIds = new Set(measures.slice(first, last + 1).map(([id]) => id))
    const visibleSystems = new Set()
    for (const [id] of measures) {
      const measure = wrapper.querySelector(`#${CSS.escape(id)}`)
      if (!measure) continue
      if (visibleIds.has(id)) visibleSystems.add(measure.closest('.system'))
      else measure.remove()
    }
    wrapper.querySelectorAll('.system').forEach(system => {
      if (!visibleSystems.has(system)) system.remove()
    })
  }

  async timeline(alignment) {
    const revision = this.revision
    await this.ready
    if (revision !== this.revision || !this.notes?.length) return
    return performanceTimeline(alignment, this.timemap, this.notes)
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
    const holder = note.element.closest('.score-page-svg')
    const system = note.element.closest('.system')
    if (!holder || !system) return
    if (!this.cursor || this.cursor.parentElement !== holder) {
      this.cursor?.remove()
      this.cursor = document.createElement('div')
      this.cursor.className = 'score-cursor'
      holder.append(this.cursor)
    }
    const holderBounds = holder.getBoundingClientRect()
    const systemBounds = system.getBoundingClientRect()
    const noteBounds = note.element.getBoundingClientRect()
    this.cursor.style.left = `${noteBounds.left + noteBounds.width / 2 - holderBounds.left}px`
    this.cursor.style.top = `${systemBounds.top - holderBounds.top}px`
    this.cursor.style.height = `${systemBounds.height}px`
  }

  highlightProgress(progress) {
    if (!this.notesById?.size) return
    const range = this.notes.filter(([beat, , , id]) =>
      beat >= this.excerptStartBeat && beat <= this.excerptEndBeat && this.notesById.has(id)
    )
    if (!range.length) return
    const position = Math.min(range.length - 1, Math.floor(Math.max(0, Math.min(1, progress)) * range.length))
    const note = this.notesById.get(range[position][3])
    if (!note) return
    this.stage.querySelectorAll('.active-note').forEach(element => element.classList.remove('active-note'))
    note.element.classList.add('active-note')
    this.moveCursor(note)
    if (note.system >= this.followedSystem) this.showSystem(note.system)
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
      if (!this.lastNote || target.system > this.lastNote.system || target.milliseconds >= this.lastNote.milliseconds) {
        this.lastNote = target
        this.showSystem(target.system)
      }
    }
    if (target) this.moveCursor(target)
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
