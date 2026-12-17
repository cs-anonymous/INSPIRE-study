const BEAT_TOLERANCE = 1 / 24
const LOCAL_RADIUS = 12

function lowerBound(notes, beat) {
  let start = 0
  let end = notes.length
  while (start < end) {
    const middle = (start + end) >> 1
    if (notes[middle][0] < beat) start = middle + 1
    else end = middle
  }
  return start
}

function groupOnsets(notes) {
  const groups = []
  for (const [beat, pitch] of notes) {
    if (groups.at(-1)?.[0] !== beat) groups.push([beat, new Set()])
    groups.at(-1)[1].add(pitch)
  }
  return groups.map(([beat, pitches]) => [beat, [...pitches].sort((a, b) => a - b).join(',')])
}

function indexPatterns(onsets, length) {
  const patterns = new Map()
  for (let start = 0; start + length <= onsets.length; start++) {
    const beat = onsets[start][0]
    let key = onsets[start][1]
    for (let i = start + 1; i < start + length; i++) {
      const [onset, pitches] = onsets[i]
      key += ' ' + pitches + '/' + Math.round((onset - beat) * 8)
    }
    if (!patterns.has(key)) patterns.set(key, [])
    patterns.get(key).push(beat)
  }
  return patterns
}

function patternVotes(scoreNotes, renderedNotes) {
  const source = groupOnsets(scoreNotes)
  const rendered = groupOnsets(renderedNotes)
  const votes = []
  for (let length = 4; length <= 8; length++) {
    const patterns = indexPatterns(rendered, length)
    for (const [key, targets] of indexPatterns(source, length)) {
      const candidates = patterns.get(key)
      if (!candidates || candidates.length * targets.length > 20) continue
      for (const beat of targets) {
        for (const renderedBeat of candidates) {
          votes.push([beat, Math.round((renderedBeat - beat) * 48) / 48, length / candidates.length])
        }
      }
    }
  }
  return votes.sort((a, b) => a[0] - b[0])
}

function offsetWeights(votes, lower, upper, beat) {
  const totals = new Map()
  for (let i = lower; i < upper; i++) {
    const [onset, offset, weight] = votes[i]
    const distance = beat === undefined ? 0 : Math.abs(beat - onset)
    totals.set(offset, (totals.get(offset) ?? 0) + weight / (1 + distance))
  }
  return [...totals].sort((a, b) => b[1] - a[1] || Math.abs(a[0]) - Math.abs(b[0]))
}

function continuousOffsets(beats, votes, globalOffsets) {
  let previous = []
  for (const beat of beats) {
    const local = offsetWeights(
      votes, lowerBound(votes, beat - LOCAL_RADIUS), lowerBound(votes, beat + LOCAL_RADIUS), beat,
    ).slice(0, 6)
    const weights = new Map(local)
    const offsets = new Set([...weights.keys(), ...globalOffsets])
    const strongest = local[0]?.[1] || 1
    const states = []
    for (const offset of offsets) {
      const strength = (weights.get(offset) || 0) / strongest
      let best = -Infinity
      let back = null
      for (const state of previous) {
        const change = Math.abs(offset - state.offset)
        const penalty = change > 1 / 12 ? 3 + Math.log2(1 + change) : change
        const score = state.score - penalty
        if (score > best) {
          best = score
          back = state
        }
      }
      states.push({ offset, back, score: strength + (back ? best : 0) })
    }
    previous = states
  }
  let state = previous.reduce((best, current) => current.score > best.score ? current : best)
  const selected = Array(beats.length)
  for (let i = beats.length - 1; i >= 0; i--) {
    selected[i] = [beats[i], state.offset]
    state = state.back
  }
  return selected
}

function matchPitches(scoreNotes, renderedByPitch, offsetAt) {
  const used = new Set()
  let previousBeat
  let projected
  return scoreNotes.map(([beat, pitch]) => {
    if (beat !== previousBeat) {
      previousBeat = beat
      projected = beat + offsetAt(beat)
      used.clear()
    }
    const notes = renderedByPitch.get(pitch) ?? []
    const first = lowerBound(notes, projected - BEAT_TOLERANCE)
    let closest = null
    for (let i = first; i < notes.length && notes[i][0] <= projected + BEAT_TOLERANCE; i++) {
      const note = notes[i]
      if (!used.has(note) && (!closest || Math.abs(note[0] - projected) < Math.abs(closest[0] - projected))) {
        closest = note
      }
    }
    if (closest) used.add(closest)
    return closest
  })
}

function fillNearbyMatches(scoreNotes, renderedByPitch, offsetAt, matches) {
  const result = [...matches]
  let start = 0
  while (start < scoreNotes.length) {
    let end = start + 1
    while (end < scoreNotes.length && scoreNotes[end][0] === scoreNotes[start][0]) end++

    const beat = scoreNotes[start][0]
    const projected = beat + offsetAt(beat)
    const used = new Set(result.slice(start, end).filter(Boolean))
    for (const tolerance of [1 / 12, 1 / 6, 1 / 3]) {
      for (let index = start; index < end; index++) {
        if (result[index]) continue
        const notes = renderedByPitch.get(scoreNotes[index][1]) ?? []
        const first = lowerBound(notes, projected - tolerance)
        let closest = null
        for (let candidate = first; candidate < notes.length && notes[candidate][0] <= projected + tolerance; candidate++) {
          const note = notes[candidate]
          if (!used.has(note) && (!closest || Math.abs(note[0] - projected) < Math.abs(closest[0] - projected))) {
            closest = note
          }
        }
        if (closest) {
          result[index] = closest
          used.add(closest)
        }
      }
    }
    start = end
  }
  return result
}

export function matchRenderedScoreNotes(scoreNotes, renderedNotes) {
  const renderedByPitch = new Map()
  for (const note of renderedNotes) {
    if (!renderedByPitch.has(note[1])) renderedByPitch.set(note[1], [])
    renderedByPitch.get(note[1]).push(note)
  }
  const exact = matchPitches(scoreNotes, renderedByPitch, () => 0)
  const exactCount = exact.filter(Boolean).length
  if (exactCount >= .98 * scoreNotes.length) {
    return { matches: exact, offset: 0, renderBeatAt: beat => beat }
  }

  // Repeats, pickup rests and grace notes can shift sections by different
  // amounts. Vote with nearby matching pitch and rhythm patterns so the
  // rendered onset for each repeated occurrence can point back to its page.
  const votes = patternVotes(scoreNotes, renderedNotes)
  const globalOffsets = offsetWeights(votes, 0, votes.length).slice(0, 4).map(([value]) => value)
  const offset = globalOffsets[0] ?? 0
  const beats = [...new Set(scoreNotes.map(note => note[0]))]
  const sourceOffsets = continuousOffsets(beats, votes, [...new Set([...globalOffsets, 0])])
  const offsetAt = beat => {
    const right = lowerBound(sourceOffsets, beat)
    const next = sourceOffsets[right]
    const previous = sourceOffsets[right - 1]
    if (!previous || (next && next[0] - beat < beat - previous[0])) return next[1]
    return previous[1]
  }
  const matches = matchPitches(scoreNotes, renderedByPitch, offsetAt)
  if (matches.filter(Boolean).length < exactCount) {
    return { matches: exact, offset: 0, renderBeatAt: beat => beat }
  }
  return {
    matches: fillNearbyMatches(scoreNotes, renderedByPitch, offsetAt, matches),
    offset,
    renderBeatAt: beat => beat + offsetAt(beat),
  }
}

export function alignMidiNotesToScore(scoreNotes, midiNotes) {
  const scoreOrder = scoreNotes
    .map((note, index) => ({ note, index }))
    .sort((left, right) => left.note[0] - right.note[0] || left.note[1] - right.note[1])
  const midiOrder = midiNotes
    .map((note, index) => ({ note, index }))
    .sort((left, right) => left.note.seconds - right.note.seconds || left.note.pitch - right.note.pitch)
  const columns = midiOrder.length + 1
  const scores = Array.from({ length: scoreOrder.length + 1 }, () => new Uint16Array(columns))
  const steps = Array.from({ length: scoreOrder.length + 1 }, () => new Uint8Array(columns))

  for (let scoreIndex = 1; scoreIndex <= scoreOrder.length; scoreIndex++) {
    for (let midiIndex = 1; midiIndex <= midiOrder.length; midiIndex++) {
      if (scoreOrder[scoreIndex - 1].note[1] === midiOrder[midiIndex - 1].note.pitch) {
        scores[scoreIndex][midiIndex] = scores[scoreIndex - 1][midiIndex - 1] + 1
        steps[scoreIndex][midiIndex] = 1
      } else if (scores[scoreIndex - 1][midiIndex] >= scores[scoreIndex][midiIndex - 1]) {
        scores[scoreIndex][midiIndex] = scores[scoreIndex - 1][midiIndex]
        steps[scoreIndex][midiIndex] = 2
      } else {
        scores[scoreIndex][midiIndex] = scores[scoreIndex][midiIndex - 1]
        steps[scoreIndex][midiIndex] = 3
      }
    }
  }

  const matches = []
  let scoreIndex = scoreOrder.length
  let midiIndex = midiOrder.length
  while (scoreIndex > 0 && midiIndex > 0) {
    const step = steps[scoreIndex][midiIndex]
    if (step === 1) {
      matches.push([scoreOrder[scoreIndex - 1].index, midiOrder[midiIndex - 1].index])
      scoreIndex--
      midiIndex--
    } else if (step === 2) {
      scoreIndex--
    } else {
      midiIndex--
    }
  }
  matches.reverse()
  return matches
}
