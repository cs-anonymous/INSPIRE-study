"""Compare performed excerpts on common quarter-note beats against their Human MIDI."""
import json
from pathlib import Path
import numpy as np


def evaluate(data, methods, start, end):
    # Index by shared score-note ID, including only attacks inside the excerpt.
    ref = data['Human']['scoreNotes']
    times, velocities = [], []
    for method in methods:
        a = data[method]
        assert a['scoreNotes'] == ref
        t = np.full(len(ref), np.nan)
        v = t.copy()
        for onset, i, _, vel in a['notes']:
            if i is not None and 0 <= i < len(ref):
                t[i], v[i] = onset, vel
        times.append(t)
        velocities.append(v)
    q = np.array([x[0] for x in ref])
    mask = (q>=start) & (q<end) & np.isfinite(times).all(axis=0)
    q = q[mask]-start
    ticks, idx = np.unique(q,return_inverse=True)
    edges = np.arange(int(end-start)+1)
    first = np.full((len(methods),len(ticks)),np.inf)
    for row,t in zip(first,times):
        np.minimum.at(row,idx,t[mask])
    intervals = np.diff([np.interp(edges,ticks,row,left=np.nan,right=np.nan) for row in first])
    ok = np.all(np.isfinite(intervals) & (intervals>0),axis=0)
    bpm = 60/intervals[:,ok]
    bins = q.astype(int)
    count = np.bincount(bins)
    vel = np.array([np.bincount(bins,weights=v[mask])[count>0]/count[count>0] for v in velocities])
    assert min(bpm.shape[1],vel.shape[1])>=8
    vals = np.stack([np.corrcoef(arr)[0,1:] for arr in (bpm,vel)],axis=1)
    assert np.isfinite(vals).all()
    ranks = 1+(vals>vals[methods.index('INSPIRE')-1]).sum(axis=0)
    return vals,ranks,[bpm.shape[1],vel.shape[1],len(q)]


def measure(work, methods):
    from prepare_alignments import read_midi
    data = json.loads(Path(work['excerptAlignmentPath']).read_text())
    for method in methods:
        side = data[method]
        clip = work['clips'][method]
        notes, _, duration = read_midi(Path(clip['midi']))
        assert abs(duration-clip['duration']) < .001
        for note in side['notes']:
            pitch = side['scoreNotes'][note[1]][1]
            match = min((n for n in notes if n['pitch']==pitch and n['velocity']==note[3]),
                        key=lambda n: abs(n['start']-note[0]))
            # Sidecar times precede export to the MIDI tick grid.
            assert abs(match['start']-note[0]) < .0003, (work['id'], method, note)
            note[0] = match['start']
    return evaluate(data, methods, 0, work['scoreEndBeat']-work['scoreStartBeat'])


if __name__ == '__main__':
    manifest = json.loads(Path('case-study/cases.json').read_text())
    for w in manifest['works']:
        vals, ranks, support = measure(w, manifest['methods'])
        print(w['id'], 'INSPIRE ranks', ranks, 'support', support)
        for method, (tempo, velocity) in zip(manifest['methods'][1:], vals):
            print(f'  {method:20} {tempo:.4f} {velocity:.4f}')
        if max(ranks)>2:
            raise SystemExit(f"{w['id']} fails the selection criterion")
