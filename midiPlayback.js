import { pianoBank } from './assets/audio/piano.js?v=standard-1'
import { initPiano, waitForPiano } from './assets/audio/pianoLoader.js?v=standard-1'
initPiano(new URL('./assets/audio/',import.meta.url))
export { waitForPiano }
const audioCache = new Map()


export function parseMidi(buffer) {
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
  let finalTick = 0
  for (let track = 0; track < tracks; track++) {
    if (text(offset, 4) !== 'MTrk') throw new Error('Invalid MIDI track.')
    const end = offset + 8 + view.getUint32(offset + 4)
    let position = offset + 8
    let tick = 0
    let running = 0
    while (position < end) {
      let delta = 0
      let byte
      do {
        byte = bytes[position++]
        delta = (delta << 7) | (byte & 0x7f)
      } while (byte & 0x80)
      tick += delta
      finalTick = Math.max(finalTick, tick)
      let status = bytes[position]
      if (status & 0x80) {
        position++
        running = status
      } else {
        status = running
      }
      if (status === 0xff) {
        const type = bytes[position++]
        let length = 0
        do {
          byte = bytes[position++]
          length = (length << 7) | (byte & 0x7f)
        } while (byte & 0x80)
        if (type === 0x51 && length === 3) {
          const tempo = (bytes[position] << 16) | (bytes[position + 1] << 8) | bytes[position + 2]
          events.push({ tick, type: 'tempo', tempo, sequence: sequence++ })
        }
        position += length
        if (type === 0x2f) break
        continue
      }
      if (status === 0xf0 || status === 0xf7) {
        let length = 0
        do {
          byte = bytes[position++]
          length = (length << 7) | (byte & 0x7f)
        } while (byte & 0x80)
        position += length
        continue
      }
      const kind = status & 0xf0
      const channel = status & 0x0f
      const pitch = bytes[position++]
      const velocity = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[position++]
      if (kind === 0x90 && velocity > 0) {
        events.push({ tick, type: 'on', pitch, velocity, channel, sequence: sequence++ })
      } else if (kind === 0x80 || kind === 0x90) {
        events.push({ tick, type: 'off', pitch, channel, sequence: sequence++ })
      }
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
      queue.push({ tick: event.tick, beat: event.tick / division, seconds: timeAt(event.tick), pitch: event.pitch, velocity: event.velocity })
      active.set(key, queue)
    } else {
      const queue = active.get(key)
      const note = queue?.shift()
      if (note) notes.push({ ...note, end: timeAt(event.tick) })
    }
  }
  for (const queue of active.values()) {
    for (const note of queue) notes.push({ ...note, end: timeAt(finalTick) })
  }
  notes.sort((a, b) => a.seconds - b.seconds || a.pitch - b.pitch)
  return { notes, duration: Math.max(timeAt(finalTick), ...notes.map(note => note.end), 0) }
}

export function renderMidiAudio(midiPath, { cache = true, signal, buffer } = {}) {
  if (cache && audioCache.has(midiPath)) return audioCache.get(midiPath)
  const request = buffer ? Promise.resolve(buffer) :
    fetch(`/${midiPath}`, {signal}).then(response => {
      if (!response.ok) throw new Error('无法读取试听 MIDI。')
      return response.arrayBuffer()
    })
  const rendering = request.then(async midi => {
    const {notes, duration} = parseMidi(midi)
    const soundFont = await pianoBank(notes, new URL('./assets/audio/', import.meta.url), signal)
    signal?.throwIfAborted()
    return new Promise((resolve, reject) => {
    const worker = new Worker('/assets/audio/synth-worker.js?v=2')
    worker.onmessage = ({ data }) => {
      worker.terminate()
      if (data.error) reject(new Error(data.error))
      else resolve(data.audio)
    }
    worker.onerror = error => {
      worker.terminate()
      reject(new Error(error.message || 'MIDI 合成失败。'))
    }
    const workerSoundFont = soundFont
    const durationSeconds = duration
    worker.postMessage({ midi, soundFont: workerSoundFont, durationSeconds }, [midi, workerSoundFont])
    })
  }).catch(error => {
    if (cache) audioCache.delete(midiPath)
    throw error
  })
  if (cache) audioCache.set(midiPath, rendering)
  return rendering
}
