#!/usr/bin/env python3
"""Build one ScoreViewer-compatible note alignment sidecar per listening MIDI."""

from __future__ import annotations

import json
import csv
from bisect import bisect_left
from collections import Counter, defaultdict, deque
from pathlib import Path
from statistics import median

import mido


ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / 'study-data.json'
ASAP_ROOT = ROOT.parent / 'results' / 'pt_rendering_public_recipe_20261124' / 'asap-dataset-master'


def read_midi(path: Path) -> tuple[list[dict], int, float]:
    midi = mido.MidiFile(path)
    if midi.type == 2 or midi.ticks_per_beat <= 0:
        raise ValueError(f'Expected a synchronous MIDI with quarter-note ticks: {path}')

    tempos = {0: 500_000}
    raw_notes = []
    sequence = 0
    for track in midi.tracks:
        tick = 0
        active = defaultdict(deque)
        for message in track:
            tick += message.time
            if message.type == 'set_tempo':
                tempos[tick] = message.tempo
            elif message.type in {'note_on', 'note_off'} and message.channel != 9:
                key = (message.channel, message.note)
                if message.type == 'note_on' and message.velocity:
                    active[key].append((tick, message.velocity, sequence))
                    sequence += 1
                elif active[key]:
                    start, velocity, note_sequence = active[key].popleft()
                    raw_notes.append((start, message.note, tick, velocity, note_sequence))

    tempo_ticks = sorted(tempos)
    tempo_seconds = [0.0]
    for first, last, tempo in zip(tempo_ticks, tempo_ticks[1:], [tempos[t] for t in tempo_ticks]):
        tempo_seconds.append(
            tempo_seconds[-1] + mido.tick2second(last - first, midi.ticks_per_beat, tempo)
        )

    def seconds_at(tick: int) -> float:
        position = bisect_left(tempo_ticks, tick + 1) - 1
        return tempo_seconds[position] + mido.tick2second(
            tick - tempo_ticks[position], midi.ticks_per_beat, tempos[tempo_ticks[position]]
        )

    notes = [
        {
            'beat': start / midi.ticks_per_beat,
            'pitch': pitch,
            'start': seconds_at(start),
            'end': seconds_at(end),
            'velocity': velocity,
            'sequence': note_sequence,
        }
        for start, pitch, end, velocity, note_sequence in raw_notes
    ]
    # Match ScoreViewer's MIDI note ordering so alignment note indices stay
    # attached to the same note when simultaneous same-pitch notes overlap.
    notes.sort(key=lambda note: (note['start'], note['pitch'], note['end'], note['velocity']))
    return notes, midi.ticks_per_beat, midi.length


def align_mismatched_pitch(
    score_indices: list[int],
    performance_indices: list[int],
    score: list[dict],
    performance: list[dict],
) -> list[tuple[int, int]]:
    score_duration = max(score[-1]['start'], 1e-9)
    performance_duration = max(performance[-1]['start'], 1e-9)
    gap_cost = .65
    rows = len(score_indices) + 1
    columns = len(performance_indices) + 1
    costs = [[0.0] * columns for _ in range(rows)]
    steps = [bytearray(columns) for _ in range(rows)]

    for score_position in range(1, rows):
        costs[score_position][0] = score_position * gap_cost
        steps[score_position][0] = 1
    for performance_position in range(1, columns):
        costs[0][performance_position] = performance_position * gap_cost
        steps[0][performance_position] = 2

    for score_position in range(1, rows):
        score_note = score[score_indices[score_position - 1]]
        score_fraction = score_note['start'] / score_duration
        for performance_position in range(1, columns):
            performance_note = performance[performance_indices[performance_position - 1]]
            performance_fraction = performance_note['start'] / performance_duration
            match_cost = costs[score_position - 1][performance_position - 1] + 2 * abs(
                score_fraction - performance_fraction
            )
            skip_score = costs[score_position - 1][performance_position] + gap_cost
            skip_performance = costs[score_position][performance_position - 1] + gap_cost
            best = min(match_cost, skip_score, skip_performance)
            costs[score_position][performance_position] = best
            steps[score_position][performance_position] = (
                0 if match_cost == best else 1 if skip_score == best else 2
            )

    matches = []
    score_position = rows - 1
    performance_position = columns - 1
    while score_position or performance_position:
        step = steps[score_position][performance_position]
        if step == 0:
            matches.append((performance_indices[performance_position - 1], score_indices[score_position - 1]))
            score_position -= 1
            performance_position -= 1
        elif step == 1:
            score_position -= 1
        else:
            performance_position -= 1
    matches.reverse()
    return matches


def pitch_alignment(score: list[dict], performance: list[dict]) -> list[tuple[int, int]]:
    score_by_pitch = defaultdict(list)
    performance_by_pitch = defaultdict(list)
    for index, note in enumerate(score):
        score_by_pitch[note['pitch']].append(index)
    for index, note in enumerate(performance):
        performance_by_pitch[note['pitch']].append(index)

    mapping = []
    for pitch, performance_indices in performance_by_pitch.items():
        score_indices = score_by_pitch.get(pitch, [])
        if not score_indices:
            continue
        if len(score_indices) == len(performance_indices):
            mapping.extend(zip(performance_indices, score_indices))
            continue
        mapping.extend(align_mismatched_pitch(score_indices, performance_indices, score, performance))

    return sorted(mapping)


def increasing_anchors(score: list[dict], performance: list[dict], mapping):
    by_beat = defaultdict(list)
    for performance_index, score_index in mapping:
        by_beat[score[score_index]['beat']].append(performance[performance_index]['start'])
    candidates = sorted((beat, median(seconds)) for beat, seconds in by_beat.items())
    if len(candidates) < 2:
        return candidates

    tails = []
    tail_seconds = []
    predecessors = [None] * len(candidates)
    for index, (_, seconds) in enumerate(candidates):
        position = bisect_left(tail_seconds, seconds)
        if position:
            predecessors[index] = tails[position - 1]
        if position == len(tails):
            tails.append(index)
            tail_seconds.append(seconds)
        elif seconds < candidates[tails[position]][1]:
            tails[position] = index
            tail_seconds[position] = seconds

    result = []
    index = tails[-1]
    while index is not None:
        result.append(candidates[index])
        index = predecessors[index]
    result.reverse()
    return result


def sidecar(score: list[dict], performance: list[dict], duration: float):
    mapping = pitch_alignment(score, performance)
    has_pitch_count_mismatch = Counter(note['pitch'] for note in score) != Counter(
        note['pitch'] for note in performance
    )
    aligned_notes = [
        [
            round(performance[performance_index]['start'], 6),
            score_index,
            round(performance[performance_index]['end'], 6),
            performance[performance_index]['velocity'],
        ]
        for performance_index, score_index in mapping
    ]
    return {
        'kind': 'note',
        'mappingMethod': 'per-pitch-occurrence-order-with-dynamic-sequence-alignment'
        if has_pitch_count_mismatch else 'per-pitch-occurrence-order',
        'scoreNotes': [[round(note['beat'], 8), note['pitch']] for note in score],
        'notes': aligned_notes,
        'anchors': [
            [round(beat, 8), round(seconds, 6)]
            for beat, seconds in increasing_anchors(score, performance, mapping)
        ],
        'coverage': round(len(mapping) / len(performance), 6) if performance else 0,
        'duration': round(duration, 6),
    }


def asap_beats(path: Path) -> list[float]:
    beats = []
    with path.open(encoding='utf-8') as annotations:
        for line in annotations:
            fields = line.strip().split('\t')
            if len(fields) == 3 and fields[2].split(',', 1)[0] in {'b', 'db', 'bR'}:
                seconds = float(fields[0])
                if not beats or seconds > beats[-1]:
                    beats.append(seconds)
    return beats


def score_beat_converter(path: Path):
    midi = mido.MidiFile(path)
    tempo_changes = {0: 500_000}
    for track in midi.tracks:
        tick = 0
        for message in track:
            tick += message.time
            if message.type == 'set_tempo':
                tempo_changes[tick] = message.tempo

    tempo_ticks = sorted(tempo_changes)
    tempo_seconds = [0.0]
    tempos = [tempo_changes[tick] for tick in tempo_ticks]
    for first, last, tempo in zip(tempo_ticks, tempo_ticks[1:], tempos):
        tempo_seconds.append(
            tempo_seconds[-1] + mido.tick2second(last - first, midi.ticks_per_beat, tempo)
        )
    def beat_at(seconds: float) -> float:
        tempo_index = max(0, bisect_left(tempo_seconds, seconds + 1e-9) - 1)
        tick = tempo_ticks[tempo_index] + mido.second2tick(
            seconds - tempo_seconds[tempo_index], midi.ticks_per_beat, tempos[tempo_index]
        )
        return tick / midi.ticks_per_beat

    return beat_at


def asap_human_alignment(work: dict, score_path: Path, performance_path: Path, metadata_rows):
    row = next((item for item in metadata_rows if item['midi_score'] == work['work']), None)
    if row is None:
        return None

    score_source = ASAP_ROOT / row['midi_score']
    performance_source = ASAP_ROOT / row['midi_performance']
    performance_annotations = ASAP_ROOT / row['performance_annotations']
    score_annotations = ASAP_ROOT / row['midi_score_annotations']
    if not all(path.is_file() for path in (score_source, performance_source, performance_annotations, score_annotations)):
        return None
    if score_source.read_bytes() != score_path.read_bytes():
        return None

    asset_notes, _, duration = read_midi(performance_path)
    source_notes, _, _ = read_midi(performance_source)
    if len(asset_notes) != len(source_notes) or any(
        asset['pitch'] != source['pitch']
        or abs(asset['start'] - source['start']) > .002
        or abs(asset['end'] - source['end']) > .002
        for asset, source in zip(asset_notes, source_notes, strict=True)
    ):
        return None

    score_beat_at = score_beat_converter(score_source)
    score_beats = [score_beat_at(stamp) for stamp in asap_beats(score_annotations)]
    performance_beats = asap_beats(performance_annotations)
    if len(score_beats) != len(performance_beats) or len(score_beats) < 2:
        return None
    anchors = list(zip(score_beats, performance_beats, strict=True))
    if any(last[0] <= first[0] or last[1] < first[1] for first, last in zip(anchors, anchors[1:])):
        return None

    score = read_midi(score_source)[0]
    score_beats_only = [beat for beat, _ in anchors]
    performance_by_pitch = defaultdict(list)
    score_by_pitch = defaultdict(list)
    for index, note in enumerate(asset_notes):
        performance_by_pitch[note['pitch']].append(index)
    for index, note in enumerate(score):
        score_by_pitch[note['pitch']].append(index)

    note_mappings = []
    for pitch, score_indices in score_by_pitch.items():
        performance_indices = performance_by_pitch.get(pitch, [])
        candidate_cursor = 0
        for score_index in score_indices:
            note_beat = score[score_index]['beat']
            anchor_index = min(len(anchors) - 2, max(0, bisect_left(score_beats_only, note_beat + 1e-9) - 1))
            beat0, seconds0 = anchors[anchor_index]
            beat1, seconds1 = anchors[anchor_index + 1]
            expected = seconds0 + (note_beat - beat0) / (beat1 - beat0) * (seconds1 - seconds0)
            tolerance = min(.35, max(.075, (seconds1 - seconds0) * .33))
            while candidate_cursor < len(performance_indices):
                candidate = asset_notes[performance_indices[candidate_cursor]]
                if candidate['start'] >= expected - tolerance:
                    break
                candidate_cursor += 1
            choices = []
            cursor = candidate_cursor
            while cursor < len(performance_indices):
                performance_index = performance_indices[cursor]
                note = asset_notes[performance_index]
                if note['start'] > expected + tolerance:
                    break
                choices.append((abs(note['start'] - expected), cursor, performance_index))
                cursor += 1
            if choices:
                _, candidate_cursor, performance_index = min(choices)
                note_mappings.append((performance_index, score_index))
                candidate_cursor += 1

    notes = [
        [
            round(asset_notes[performance_index]['start'], 6),
            score_index,
            round(asset_notes[performance_index]['end'], 6),
            asset_notes[performance_index]['velocity'],
        ]
        for performance_index, score_index in note_mappings
    ]
    notes.sort(key=lambda note: note[0])
    return {
        'kind': 'inferred' if len(notes) >= .55 * len(score) else 'beat',
        'mappingMethod': 'ScoreViewer ASAP beat annotations',
        'scoreNotes': [[round(note['beat'], 8), note['pitch']] for note in score],
        'notes': notes,
        'anchors': [[round(beat, 8), round(seconds, 6)] for beat, seconds in anchors],
        'coverage': round(len(notes) / len(score), 6) if score else 0,
        'duration': round(duration, 6),
    }


def main() -> None:
    data = json.loads(CATALOG.read_text(encoding='utf-8'))
    asap_metadata = []
    if (ASAP_ROOT / 'metadata.csv').is_file():
        with (ASAP_ROOT / 'metadata.csv').open(encoding='utf-8-sig', newline='') as handle:
            asap_metadata = list(csv.DictReader(handle))
    for work in data['works']:
        score_path = ROOT / work['midiFiles']['Score MIDI']
        score, _, _ = read_midi(score_path)
        alignment_files = {}
        for method, midi_relative in work['midiFiles'].items():
            midi_path = ROOT / midi_relative
            performance, _, duration = read_midi(midi_path)
            alignment = sidecar(score, performance, duration)
            alignment_relative = str(midi_path.with_name(f'{midi_path.stem}.alignment.json').relative_to(ROOT))
            (ROOT / alignment_relative).write_text(
                json.dumps(alignment, separators=(',', ':')) + '\n', encoding='utf-8'
            )
            alignment_files[method] = alignment_relative
            if method == 'Human' and work['corpus'] == 'ASAP23' and asap_metadata:
                native_alignment = asap_human_alignment(work, score_path, midi_path, asap_metadata)
                if native_alignment is not None:
                    (ROOT / alignment_relative).write_text(
                        json.dumps(native_alignment, separators=(',', ':')) + '\n', encoding='utf-8'
                    )
        work['alignmentFiles'] = alignment_files

    CATALOG.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
